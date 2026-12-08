#!/usr/bin/env node
/**
 * winmcp-ctl —— win-mcp-servers 的服务管理与运维命令
 *
 * 用法：winmcp-ctl <command> [options]    帮助：winmcp-ctl help
 *
 * 设计取舍：
 * - 只管 HTTP 常驻模式（stdio 模式由客户端拉起，ctl 不掺和）
 * - 配置写 ~/.win-mcp/.env（与 runner 的 .env 查找路径一致，客户端也能读到）
 * - 状态写 ~/.win-mcp/state.json（pid + 端口），进程死了能自愈
 * - 零依赖，装到全局也不带 node_modules
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, watch } from 'node:fs';
import path from 'node:path';
import {
  DATA_DIR,
  DEFAULT_PORT_BASE,
  ENV_FILE,
  LOG_DIR,
  ROOT,
  SERVERS,
  closeSync,
  ensureDirs,
  fileSize,
  isAlive,
  killTree,
  maskValue,
  openLogFd,
  probeHealth,
  randomToken,
  readEnv,
  readState,
  serverBin,
  serverLog,
  tailFile,
  upsertEnv,
  waitUntil,
  writeState,
} from './ctl-shared.mjs';

const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const TASK_NAME = 'WinMcpServers';
const REPO = 'athronix/win-mcp-server';

// ---- 输出

const useColor = process.stdout.isTTY === true && process.env.NO_COLOR === undefined;
const paint = (code, s) => (useColor ? `\u001b[${code}m${s}\u001b[0m` : s);
const c = {
  dim: (s) => paint('2', s),
  bold: (s) => paint('1', s),
  green: (s) => paint('32', s),
  red: (s) => paint('31', s),
  yellow: (s) => paint('33', s),
  cyan: (s) => paint('36', s),
};

const print = (line = '') => process.stdout.write(`${line}\n`);
const printErr = (line = '') => process.stderr.write(`${line}\n`);

function table(rows, headers) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i] ?? '').length)));
  const render = (cells) => cells.map((cell, i) => String(cell ?? '').padEnd(widths[i])).join('  ');
  print(c.dim(render(headers)));
  print(c.dim(widths.map((w) => '-'.repeat(w)).join('  ')));
  for (const row of rows) print(render(row));
}

function die(message, hint) {
  printErr(c.red(`错误：${message}`));
  if (hint !== undefined) printErr(c.dim(`提示：${hint}`));
  process.exit(1);
}

/** 同步执行并拿 stdout；失败抛错 */
function run(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

/** 同步执行并抛错语义化（用于探测类调用） */
function tryRun(command, args) {
  try {
    return run(command, args);
  } catch {
    return null;
  }
}

// ---- 参数

function parseArgs(argv) {
  const positional = [];
  const flags = new Map();
  for (const token of argv) {
    if (token.startsWith('--')) {
      const [key, value] = token.slice(2).split('=');
      flags.set(key, value ?? true);
    } else if (token.startsWith('-') && token.length === 2) {
      flags.set(token.slice(1), true);
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

const flag = (flags, name, fallback = false) => (flags.has(name) ? flags.get(name) : fallback);

function resolveTargets(positional) {
  if (positional.length === 0 || positional.includes('all')) return [...SERVERS];
  const bad = positional.filter((name) => !SERVERS.includes(name));
  if (bad.length > 0) die(`未知 server：${bad.join(', ')}`, `可选：${SERVERS.join(' / ')} 或 all`);
  return [...new Set(positional)];
}

const portFor = (portBase, server) => portBase + SERVERS.indexOf(server);

const autostartRegistered = () => process.platform === 'win32' && tryRun('schtasks', ['/Query', '/TN', TASK_NAME]) !== null;

// ---- help

function help() {
  print(c.bold('winmcp-ctl') + c.dim(` v${VERSION}`) + ' —— win-mcp-servers 服务管理与运维');
  print('');
  print(c.bold('安装与生命周期'));
  print('  install [--autostart] [--skip-build] [--port-base N]');
  print(c.dim('      前置检查（Node/pwsh）→ 构建 → 生成 ~/.win-mcp/.env → 可选开机自启'));
  print('  uninstall [--purge]');
  print(c.dim('      停进程 + 去自启；--purge 连数据目录（含 .env 与审计）一起删'));
  print('');
  print(c.bold('运行控制') + c.dim('（HTTP 常驻；stdio 模式由客户端拉起，不需要这些）'));
  print('  start [server...] [--port-base N]');
  print(c.dim('      后台启动（默认 6 个全起），端口 = portBase + 序号'));
  print('  stop [server...]');
  print('  restart [server...]');
  print('  status [--json]');
  print(c.dim('      进程 + 端口 + /health + 自启状态'));
  print('  logs [server] [-n 50] [-f]');
  print('');
  print(c.bold('配置与信息'));
  print('  token [--rotate] [--mask]');
  print(c.dim('      查看 bearer token；--rotate 换新的并写回 .env'));
  print('  env [list] | env get KEY [--show] | env set KEY=VALUE');
  print(c.dim('      查看/修改 ~/.win-mcp/.env（敏感项默认掩码）'));
  print('  url [--with-token]');
  print(c.dim('      打印每个 server 的 /mcp 与 /health；--with-token 给客户端片段'));
  print('  update [--json]');
  print(c.dim('      查 GitHub 最新 release 并与本地版本对比（只查不装）'));
  print('');
  print(c.bold('其它'));
  print('  help | version');
  print('');
  print(c.dim(`数据目录  ${DATA_DIR}`));
  print(c.dim(`配置文件  ${ENV_FILE}`));
  print(c.dim(`日志目录  ${LOG_DIR}`));
  print('');
  print(c.dim('示例：'));
  print(c.dim('  winmcp-ctl install --autostart'));
  print(c.dim('  winmcp-ctl start system browser'));
  print(c.dim('  winmcp-ctl logs system -n 100 -f'));
  print(c.dim('  winmcp-ctl update'));
}

// ---- install / uninstall

function checkPrereqs() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) die(`Node.js 版本过低（当前 ${process.versions.node}）`, '需要 >= 20');

  const raw = tryRun('pwsh', ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major']);
  const pwshMajor = raw === null ? 0 : Number(raw);
  if (!Number.isFinite(pwshMajor) || pwshMajor < 7) {
    die('未找到 PowerShell 7（pwsh）', '安装：winget install Microsoft.PowerShell');
  }
  return { node: process.versions.node, pwsh: pwshMajor };
}

function runStreaming(command, args) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    cwd: ROOT,
    windowsHide: true,
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) die(`${command} ${args.join(' ')} 失败（退出码 ${String(result.status)}）`);
}

function registerAutostart() {
  if (process.platform !== 'win32') {
    print(c.yellow('  !') + ' 非 Windows，跳过自启注册');
    return;
  }
  const script = path.join(ROOT, 'bin', 'winmcp-ctl.mjs');
  const target = `"${process.execPath}" "${script}" start`;
  const created = tryRun('schtasks', ['/Create', '/TN', TASK_NAME, '/SC', 'ONLOGON', '/TR', target, '/RL', 'LIMITED', '/F']);
  if (created !== null) {
    print(c.green('  ✓') + ` 已注册开机自启：计划任务 ${TASK_NAME}`);
    print(c.dim(`    删除：winmcp-ctl uninstall`));
  } else {
    print(c.yellow('  !') + ' 注册自启失败（可能缺少权限）');
    print(c.dim(`    手动：schtasks /Create /TN ${TASK_NAME} /SC ONLOGON /TR ${target} /F`));
  }
}

async function install({ flags }) {
  print(c.bold('安装 win-mcp-servers'));
  const prereq = checkPrereqs();
  print(c.green('  ✓') + ` 前置：node ${prereq.node} / pwsh ${String(prereq.pwsh)}`);

  const skipBuild = flag(flags, 'skip-build') === true;
  const distReady = SERVERS.every((server) => existsSync(serverBin(server)));

  if (!existsSync(path.join(ROOT, 'node_modules'))) {
    if (skipBuild) die('缺少 node_modules，但指定了 --skip-build');
    print('  → npm install …');
    runStreaming('npm', ['install']);
  }
  if (!skipBuild) {
    print('  → npm run build …');
    runStreaming('npm', ['run', 'build']);
  } else if (!distReady) {
    die('缺少 dist 产物，且指定了 --skip-build', '去掉 --skip-build 再试');
  } else {
    print(c.dim('  · 跳过构建（--skip-build）'));
  }
  print(c.green('  ✓') + ' 构建产物就绪');

  ensureDirs();
  const env = readEnv();
  const created = {};
  const portBase = Number(flag(flags, 'port-base', env.WIN_MCP_HTTP_PORT ?? DEFAULT_PORT_BASE));
  if (!Number.isFinite(portBase) || portBase <= 0) die(`端口基不合法：${String(portBase)}`);

  if (env.WIN_MCP_HTTP_PORT === undefined) created.WIN_MCP_HTTP_PORT = String(portBase);
  if (env.WIN_MCP_HTTP_HOST === undefined) created.WIN_MCP_HTTP_HOST = 'localhost';
  if (env.WIN_MCP_HTTP_ALLOW_REMOTE === undefined) created.WIN_MCP_HTTP_ALLOW_REMOTE = '0';
  if (env.WIN_MCP_HTTP_TOKEN === undefined) created.WIN_MCP_HTTP_TOKEN = randomToken(32);
  if (env.WIN_MCP_AUDIT_SECRET === undefined) created.WIN_MCP_AUDIT_SECRET = randomToken(32);
  if (env.WIN_MCP_AUDIT_FILE === undefined) created.WIN_MCP_AUDIT_FILE = path.join(DATA_DIR, 'audit.ndjson');

  if (Object.keys(created).length > 0) {
    upsertEnv(created);
    print(c.green('  ✓') + ` 写入配置：${Object.keys(created).join(', ')}`);
    print(c.dim('    token 与审计密钥已随机生成（winmcp-ctl token / env list 查看）'));
  } else {
    print(c.green('  ✓') + ' 配置已存在，未覆盖');
  }

  if (flag(flags, 'autostart') === true) registerAutostart();

  print('');
  print(c.bold('完成。下一步：'));
  print(`  ${c.cyan('winmcp-ctl start')}                 后台启动 6 个 server`);
  print(`  ${c.cyan('winmcp-ctl status')}                看运行状态`);
  print(`  ${c.cyan('winmcp-ctl url --with-token')}      拿客户端连接串`);
  print('');
  print(c.dim('只需要 stdio（客户端自己拉进程）时，不用 start；在客户端里配：'));
  print(c.dim(`  node ${path.join(ROOT, 'packages/servers/dist/system/bin.js')}`));
}

async function uninstall({ flags }) {
  print(c.bold('卸载 win-mcp-servers'));
  await stop({ positional: ['all'], flags: new Map() });

  if (process.platform === 'win32') {
    const removed = tryRun('schtasks', ['/Delete', '/TN', TASK_NAME, '/F']);
    print(removed !== null ? c.green('  ✓') + ` 已删除自启任务 ${TASK_NAME}` : c.dim('  · 没有自启任务需要删'));
  }

  if (flag(flags, 'purge') === true) {
    rmSync(DATA_DIR, { recursive: true, force: true });
    print(c.green('  ✓') + ` 已删除数据目录 ${DATA_DIR}（含 .env、审计、日志）`);
  } else {
    print(c.dim(`  · 保留数据目录 ${DATA_DIR}（要一起删加 --purge）`));
  }
  print('');
  print(c.dim('说明：本项目是本地 MCP server，没有注册系统服务；"卸载"= 停进程 + 去自启（+ 可选删数据）'));
}

// ---- start / stop / restart

async function start({ positional, flags }) {
  const targets = resolveTargets(positional);
  const env = readEnv();
  const portBase = Number(flag(flags, 'port-base', env.WIN_MCP_HTTP_PORT ?? DEFAULT_PORT_BASE));
  if (!Number.isFinite(portBase) || portBase <= 0) die(`端口基不合法：${String(portBase)}`);

  const host = env.WIN_MCP_HTTP_HOST ?? 'localhost';
  const token = env.WIN_MCP_HTTP_TOKEN ?? '';
  const allowRemote = (env.WIN_MCP_HTTP_ALLOW_REMOTE ?? '0') === '1';
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!isLoopback && (!allowRemote || token === '')) {
    die(`绑定 ${host} 需要 ALLOW_REMOTE=1 且 TOKEN 非空`, 'winmcp-ctl env set WIN_MCP_HTTP_ALLOW_REMOTE=1');
  }

  ensureDirs();
  const state = readState();
  state.portBase = portBase;
  let started = 0;

  for (const server of targets) {
    const bin = serverBin(server);
    if (!existsSync(bin)) die(`缺少 ${bin}`, '先跑 winmcp-ctl install');

    const existing = state.servers[server];
    if (existing !== undefined && isAlive(existing.pid)) {
      print(c.dim(`  · ${server.padEnd(9)} 已在运行（pid ${String(existing.pid)}，端口 ${String(existing.port)}）`));
      continue;
    }

    const port = portFor(portBase, server);
    const fd = openLogFd(serverLog(server));
    const child = spawn(process.execPath, [bin], {
      detached: true,
      stdio: ['ignore', fd, fd],
      cwd: ROOT,
      windowsHide: true,
      env: {
        ...process.env,
        WIN_MCP_HTTP_PORT: String(port),
        WIN_MCP_HTTP_HOST: host,
        WIN_MCP_HTTP_ALLOW_REMOTE: allowRemote ? '1' : '0',
        ...(token !== '' ? { WIN_MCP_HTTP_TOKEN: token } : {}),
      },
    });
    child.unref();
    closeSync(fd);

    const pid = child.pid ?? 0;
    state.servers[server] = { pid, port, host, startedAt: new Date().toISOString() };
    writeState(state);

    const ready = await waitUntil(async () => (await probeHealth(port)) !== null, 20000);
    if (ready) {
      started += 1;
      print(c.green('  ✓') + ` ${server.padEnd(9)} pid ${String(pid).padEnd(7)} http://${host}:${String(port)}/mcp`);
    } else {
      print(c.red('  ✗') + ` ${server.padEnd(9)} 20s 内 /health 未就绪`);
      print(c.dim(`    看日志：winmcp-ctl logs ${server} -n 30`));
    }
  }

  writeState(state);
  print('');
  print(c.dim(`本次启动 ${String(started)} 个；日志 ${LOG_DIR}`));
  print(c.dim('停止：winmcp-ctl stop             状态：winmcp-ctl status'));
}

async function stop({ positional }) {
  const targets = resolveTargets(positional);
  const state = readState();
  let stopped = 0;
  for (const server of targets) {
    const entry = state.servers[server];
    if (entry === undefined) {
      print(c.dim(`  · ${server.padEnd(9)} 未在运行`));
      continue;
    }
    if (isAlive(entry.pid)) {
      killTree(entry.pid);
      stopped += 1;
      print(c.green('  ✓') + ` ${server.padEnd(9)} 已停止（pid ${String(entry.pid)}）`);
    } else {
      print(c.dim(`  · ${server.padEnd(9)} 进程已不存在，清理状态`));
    }
    delete state.servers[server];
    writeState(state);
  }
  if (stopped === 0) print(c.dim('没有需要停止的进程'));
  return stopped;
}

async function restart({ positional, flags }) {
  const targets = resolveTargets(positional);
  await stop({ positional: targets });
  await start({ positional: targets, flags });
}

// ---- status / logs

async function status({ flags }) {
  const state = readState();
  const rows = [];
  for (const server of SERVERS) {
    const entry = state.servers[server];
    if (entry === undefined) {
      rows.push([server, '-', '-', 'stopped', '-', '-']);
      continue;
    }
    const alive = isAlive(entry.pid);
    const health = alive ? await probeHealth(entry.port) : null;
    rows.push([
      server,
      String(entry.pid),
      String(entry.port),
      alive ? (health !== null ? c.green('running') : c.yellow('no-health')) : c.red('dead'),
      health !== null ? String(health.capabilities ?? '?') : '-',
      health !== null ? (health.chainValid === true ? 'ok' : 'broken') : '-',
    ]);
  }

  const plain = rows.map((r) => ({ ...r, state: r[3].replace(/\u001b\[\d+m/g, '') }));

  if (flag(flags, 'json') === true) {
    print(JSON.stringify({
      version: VERSION,
      dataDir: DATA_DIR,
      autostart: autostartRegistered(),
      servers: plain.map((r) => ({ server: r[0], pid: r[1], port: r[2], state: r.state, capabilities: r[4], audit: r[5] })),
    }, null, 2));
    return;
  }

  print(c.bold(`win-mcp-servers v${VERSION}`) + c.dim(`   数据目录 ${DATA_DIR}`));
  print('');
  table(rows, ['server', 'pid', 'port', 'state', 'caps', 'audit']);
  print('');
  const running = plain.filter((r) => r.state === 'running').length;
  print(c.dim(`${String(running)}/${String(SERVERS.length)} 运行中`) + (running === 0 ? c.dim('    启动：winmcp-ctl start') : ''));
  print(c.dim(`自启任务：${autostartRegistered() ? `已注册（${TASK_NAME}）` : '未注册'}`));
}

async function logs({ positional, flags }) {
  const server = positional[0] ?? 'system';
  if (!SERVERS.includes(server)) die(`未知 server：${server}`, `可选：${SERVERS.join(' / ')}`);
  const file = serverLog(server);
  const count = Number(flag(flags, 'n', 50));
  const follow = flag(flags, 'f') === true;

  if (!existsSync(file)) {
    print(c.dim(`${file} 还不存在（该 server 没启动过？）`));
    return;
  }

  const content = tailFile(file, count).filter((line, i, arr) => !(i === arr.length - 1 && line === ''));
  for (const line of content) print(line);

  if (follow) {
    print(c.dim('--- 跟随中（Ctrl+C 退出）---'));
    const { readFileSync: read } = await import('node:fs');
    let offset = fileSize(file);
    const watcher = watch(file, () => {
      const size = fileSize(file);
      if (size <= offset) return;
      process.stdout.write(read(file).subarray(offset).toString('utf8'));
      offset = size;
    });
    process.on('SIGINT', () => {
      watcher.close();
      process.exit(0);
    });
  }
}

// ---- token / env / url

async function token({ flags }) {
  const env = readEnv();
  if (flag(flags, 'rotate') === true) {
    const next = randomToken(32);
    upsertEnv({ WIN_MCP_HTTP_TOKEN: next });
    print(c.green('  ✓') + ' 已生成新 token 并写回 .env');
    print('');
    print(next);
    print('');
    print(c.yellow('  !') + ' 运行中的 server 仍用旧 token：winmcp-ctl restart 后生效');
    return;
  }

  const value = env.WIN_MCP_HTTP_TOKEN ?? '';
  if (value === '') {
    print(c.yellow('未配置 WIN_MCP_HTTP_TOKEN'));
    print(c.dim('生成：winmcp-ctl token --rotate'));
    return;
  }
  if (flag(flags, 'mask') === true) {
    print(maskValue('WIN_MCP_HTTP_TOKEN', value));
    return;
  }
  print(value);
  print('');
  print(c.dim('客户端：Authorization: Bearer <上面这串>'));
  print(c.dim('共享屏幕时用 --mask 只显示首尾'));
}

async function envCommand({ positional, flags }) {
  const sub = positional[0] ?? 'list';

  if (sub === 'list') {
    const env = readEnv();
    const keys = Object.keys(env).sort();
    if (keys.length === 0) {
      print(c.dim(`${ENV_FILE} 还是空的（先跑 winmcp-ctl install）`));
      return;
    }
    print(c.bold(ENV_FILE));
    print('');
    table(keys.map((key) => [key, maskValue(key, env[key])]), ['key', 'value']);
    return;
  }

  if (sub === 'get') {
    const key = positional[1];
    if (key === undefined) die('用法：winmcp-ctl env get KEY');
    const env = readEnv();
    if (env[key] === undefined) die(`未设置 ${key}`);
    print(flag(flags, 'show') === true ? env[key] : maskValue(key, env[key]));
    return;
  }

  if (sub === 'set') {
    const assignment = positional[1];
    if (assignment === undefined || !assignment.includes('=')) {
      die('用法：winmcp-ctl env set KEY=VALUE', '例：winmcp-ctl env set WIN_MCP_DESKTOP_INDICATOR=1');
    }
    const eq = assignment.indexOf('=');
    const key = assignment.slice(0, eq).trim();
    const value = assignment.slice(eq + 1);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) die(`键名不合法：${key}`);
    upsertEnv({ [key]: value });
    print(c.green('  ✓') + ` 已写入 ${key}=${maskValue(key, value)}`);
    print(c.dim('  改完需要 winmcp-ctl restart 生效'));
    return;
  }

  die(`未知子命令：env ${sub}`, '可用：env list / env get KEY / env set KEY=VALUE');
}

async function url({ flags }) {
  const state = readState();
  const env = readEnv();
  const host = env.WIN_MCP_HTTP_HOST ?? 'localhost';
  const token = env.WIN_MCP_HTTP_TOKEN ?? '';
  const portBase = state.portBase ?? DEFAULT_PORT_BASE;

  print(c.bold('MCP 端点') + c.dim(`   host=${host}`));
  print('');
  const rows = SERVERS.map((server) => {
    const entry = state.servers[server];
    const port = entry?.port !== undefined ? entry.port : portFor(portBase, server);
    const stateText = entry === undefined ? 'stopped' : isAlive(entry.pid) ? 'running' : 'dead';
    return [server, `http://${host}:${String(port)}/mcp`, `http://${host}:${String(port)}/health`, stateText];
  });
  table(rows, ['server', 'mcp', 'health', 'state']);
  print('');

  if (flag(flags, 'with-token') !== true) {
    print(c.dim('要带 token 的客户端配置：winmcp-ctl url --with-token'));
    return;
  }
  if (token === '') {
    print(c.yellow('没有配置 token（绑回环时可以不设）'));
    return;
  }

  const servers = {};
  for (const server of SERVERS) {
    const port = portFor(portBase, server);
    servers[`win-mcp-${server}`] = {
      type: 'http',
      url: `http://${host}:${String(port)}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    };
  }
  print(c.bold('客户端配置片段（按需删掉不用的 server）：'));
  print(JSON.stringify({ mcpServers: servers }, null, 2));
}

// ---- update

function compareVersions(a, b) {
  const norm = (v) => v.replace(/^v/, '').split('.').map((n) => Number(n) || 0);
  const left = norm(a);
  const right = norm(b);
  for (let i = 0; i < 3; i += 1) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

async function update({ flags }) {
  print(c.bold('检查更新') + c.dim(`   ${REPO}`));
  print(`  本地版本：${VERSION}`);
  print('  → 查询 GitHub 最新 release …');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let payload = null;
  let failure = '';
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': `winmcp-ctl/${VERSION}` },
      signal: controller.signal,
    });
    if (res.status === 404) {
      // 没建 Release 时回退到 tags —— 本项目一直用 tag 发版，Release 是后补的
      const tagRes = await fetch(`https://api.github.com/repos/${REPO}/tags?per_page=1`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': `winmcp-ctl/${VERSION}` },
        signal: controller.signal,
      });
      if (tagRes.ok) {
        const tags = await tagRes.json();
        const first = Array.isArray(tags) && tags.length > 0 ? tags[0] : null;
        if (first !== null) {
          payload = {
            tag_name: first.name,
            published_at: '',
            body: '（来自 git tag，仓库尚未创建 Release，因此没有更新说明）',
            html_url: `https://github.com/${REPO}/releases`,
            fromTag: true,
          };
        } else {
          failure = '仓库既没有 release 也没有 tag';
        }
      } else {
        failure = '仓库还没有 release（或仓库地址不对）';
      }
    } else if (res.status === 403) failure = 'GitHub API 限流（403），稍后再试';
    else if (!res.ok) failure = `GitHub 返回 ${String(res.status)}`;
    else payload = await res.json();
  } catch (error) {
    failure = `请求失败（${error instanceof Error ? error.message.slice(0, 60) : String(error)}）`;
  } finally {
    clearTimeout(timer);
  }

  if (payload === null) {
    print(c.red('  ✗ ') + failure);
    print('');
    print(c.dim('网络受限时先设代理再重跑：'));
    print(c.dim('  set HTTPS_PROXY=http://127.0.0.1:2080        (cmd)'));
    print(c.dim('  $env:HTTPS_PROXY="http://127.0.0.1:2080"     (powershell)'));
    print(c.dim(`或直接看：https://github.com/${REPO}/releases`));
    process.exitCode = 1;
    return;
  }

  const latest = String(payload.tag_name ?? payload.name ?? '').replace(/^v/, '');
  const publishedAt = String(payload.published_at ?? '').slice(0, 10);
  const notes = String(payload.body ?? '').trim();
  const cmp = compareVersions(latest, VERSION);

  if (flag(flags, 'json') === true) {
    print(JSON.stringify({
      current: VERSION,
      latest,
      publishedAt,
      url: payload.html_url,
      updateAvailable: cmp > 0,
    }, null, 2));
    return;
  }

  print(`  远端最新：${latest}${publishedAt === '' ? '' : c.dim(`（${publishedAt} 发布）`)}`);
  print('');

  if (cmp > 0) {
    print(c.yellow(`  ↑ 有新版本：${VERSION} → ${latest}`));
    print('');
    print(c.bold('  升级：'));
    print(`    git -C "${ROOT}" pull --ff-only`);
    print('    npm install && npm run build');
    print('    winmcp-ctl restart');
    if (notes !== '') {
      print('');
      print(c.bold('  更新说明：'));
      for (const line of notes.split('\n').slice(0, 20)) print(c.dim(`    ${line}`));
    }
    print('');
    print(c.dim(`  详情：${String(payload.html_url ?? '')}`));
    return;
  }

  if (cmp === 0) {
    print(c.green(`  ✓ 已是最新（${latest}）`));
  } else {
    print(c.cyan(`  ↓ 本地 ${VERSION} 比远端 release ${latest} 还新（开发态？）`));
  }
  print(c.dim(`  详情：${String(payload.html_url ?? '')}`));
}

// ---- 路由

const commands = {
  install,
  uninstall,
  start,
  stop,
  restart,
  status,
  logs,
  token,
  env: envCommand,
  url,
  update,
};

async function main() {
  const argv = process.argv.slice(2);
  const head = argv[0];

  if (head === undefined || head === 'help' || head === '--help' || head === '-h') {
    help();
    return;
  }
  if (head === 'version' || head === '--version' || head === '-v') {
    print(VERSION);
    return;
  }

  const handler = commands[head];
  if (handler === undefined) {
    printErr(c.red(`未知命令：${head}`));
    printErr(c.dim(`可用：${Object.keys(commands).join(' / ')} / help`));
    process.exit(1);
  }

  const { positional, flags } = parseArgs(argv.slice(1));
  await handler({ positional, flags });
}

main().catch((error) => {
  printErr(c.red(`未处理异常：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`));
  process.exit(1);
});