/**
 * winmcp-ctl 共用工具：路径、状态、日志、.env 读写、进程
 *
 * 设计约束：
 * - 零依赖（只用 node: 内置模块），装到全局也不带 node_modules
 * - 数据目录与 CL-047 的 .env 查找路径一致：`~/.win-mcp/`
 *   （CL-047 里 runner 会读 `~/.win-mcp/.env`，所以 ctl 生成的配置对客户端也生效）
 * - 所有写操作都幂等；状态文件损坏时自愈而不是崩
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, openSync, closeSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(homedir(), '.win-mcp');
export const ENV_FILE = path.join(DATA_DIR, '.env');
export const STATE_FILE = path.join(DATA_DIR, 'state.json');
export const LOG_DIR = path.join(DATA_DIR, 'logs');

/** 六个 server 与默认端口偏移（base + index） */
export const SERVERS = ['system', 'shell', 'apps', 'resource', 'desktop', 'browser'];
export const DEFAULT_PORT_BASE = 18731;

export const SENSITIVE = new Set(['WIN_MCP_HTTP_TOKEN', 'WIN_MCP_AUDIT_SECRET']);

export function ensureDirs() {
  for (const dir of [DATA_DIR, LOG_DIR]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }
}

export function serverBin(server) {
  return path.join(ROOT, 'packages', 'servers', 'dist', server, 'bin.js');
}

export function serverLog(server) {
  return path.join(LOG_DIR, `${server}.log`);
}

// ---- .env

/** 与 packages/core 的 parseDotEnv 保持同样语义（这里独立实现，避免依赖构建产物） */
export function parseEnv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const body = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = body.indexOf('=');
    if (eq <= 0) continue;
    const key = body.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = body.slice(eq + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    } else {
      const hash = value.indexOf(' #');
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

export function readEnv() {
  if (!existsSync(ENV_FILE)) return {};
  try {
    return parseEnv(readFileSync(ENV_FILE, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * 写 .env：保留原有注释与顺序，只更新给定键，缺的追加到末尾。
 * 先写临时文件再 rename —— 中途崩了不会留半截配置。
 */
export function upsertEnv(updates) {
  ensureDirs();
  const lines = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  const pending = new Map(Object.entries(updates));
  const out = [];

  for (const line of lines) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line.trim());
    if (m !== null && pending.has(m[1])) {
      out.push(`${m[1]}=${pending.get(m[1])}`);
      pending.delete(m[1]);
    } else {
      out.push(line);
    }
  }
  if (pending.size > 0) {
    if (out.length > 0 && out[out.length - 1] !== '') out.push('');
    for (const [key, value] of pending) out.push(`${key}=${value}`);
  }
  const tmp = `${ENV_FILE}.tmp`;
  writeFileSync(tmp, out.join('\n').replace(/\n{3,}/g, '\n\n'), 'utf8');
  renameSync(tmp, ENV_FILE);
}

export function maskValue(key, value) {
  if (value === undefined || value === '') return '(空)';
  if (!SENSITIVE.has(key)) return value;
  if (value.length <= 8) return '*'.repeat(value.length);
  return `${value.slice(0, 4)}…${value.slice(-4)}（${String(value.length)} 字符）`;
}

export function randomToken(bytes = 32) {
  // 不用 crypto.randomBytes 的 hex 也行，但这里保证 64 字符
  return execFileSync(process.execPath, ['-e', `process.stdout.write(require('crypto').randomBytes(${String(bytes)}).toString('hex'))`], {
    encoding: 'utf8',
  }).trim();
}

// ---- 状态

export function readState() {
  if (!existsSync(STATE_FILE)) return { servers: {}, portBase: DEFAULT_PORT_BASE };
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    return {
      portBase: typeof parsed.portBase === 'number' ? parsed.portBase : DEFAULT_PORT_BASE,
      servers: typeof parsed.servers === 'object' && parsed.servers !== null ? parsed.servers : {},
    };
  } catch {
    return { servers: {}, portBase: DEFAULT_PORT_BASE };
  }
}

export function writeState(state) {
  ensureDirs();
  const tmp = `${STATE_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  renameSync(tmp, STATE_FILE);
}

// ---- 进程

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM 说明进程存在但没权限（仍然算活着）
    return error?.code === 'EPERM';
  }
}

/** Windows 上 SIGTERM 不可靠，直接用 taskkill 杀进程树；其它平台走 SIGTERM */
export function killTree(pid) {
  if (!isAlive(pid)) return true;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(pid, 'SIGTERM');
    }
    return true;
  } catch {
    return false;
  }
}

export async function waitUntil(predicate, timeoutMs = 15000, stepMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return false;
}

export async function probeHealth(port, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://localhost:${String(port)}/health`, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function tailFile(file, lines) {
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  return text.split(/\r?\n/).slice(-Math.max(lines + 1, 1));
}

export function fileSize(file) {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

export function openLogFd(file) {
  ensureDirs();
  return openSync(file, 'a');
}

export { closeSync };
export { readdirSync };
export { rmSync };