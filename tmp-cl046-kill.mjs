// 修：按 profile 路径杀进程（Edge 启动器先退出，按 pid 杀不到真正的浏览器进程）
import { readFileSync, writeFileSync } from 'node:fs';

const p = 'packages/servers/src/browser/cdp.ts';
let t = readFileSync(p, 'utf8');
const eol = t.includes('\r\n') ? '\r\n' : '\n';
const J = (lines) => lines.join(eol);

if (t.includes('killByProfile')) {
  console.log('already patched');
  process.exit(0);
}

// 替换 killProcessTree 的实现：pid 不可靠 → 按命令行里的 profile 路径匹配
const oldFn = J([
  'function killProcessTree(pid: number): void {',
  '  try {',
  "    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });",
  '  } catch {',
  '    // 已经退出',
  '  }',
  '}',
]);

const newFn = J([
  '/**',
  ' * 按 profile 路径杀掉所有相关浏览器进程。',
  ' *',
  ' * 为什么不用 pid：Edge 的启动器进程会很快退出（把活儿交给子进程），等到清理时',
  ' * 那个 pid 早就不存在了，taskkill /T 什么也杀不到，profile 却被真正的浏览器进程占着 ——',
  ' * 下一次 launch 就卡在 "DevToolsActivePort 未出现"（CL-046 实测）。',
  ' * 按命令行里的 --user-data-dir 匹配，才能连子进程一起收干净。',
  ' */',
  'function killByProfile(profileDir: string): void {',
  "  const escaped = profileDir.replace(/'/g, \"''\");",
  '  const script = [',
  "    \"Get-CimInstance Win32_Process -Filter \\\"Name='msedge.exe' OR Name='chrome.exe'\\\"\",",
  "    `| Where-Object { $_.CommandLine -like '*${escaped}*' }`,",
  '    '| ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,',
  '  ].join(\' \');',
  "  try {",
  "    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {",
  "      stdio: 'ignore',",
  '      windowsHide: true,',
  '      timeout: 15000,',
  '    });',
  '  } catch {',
  '    // 没有匹配进程，或 powershell 不可用 —— 都不该让退出流程失败',
  '  }',
  '  try {',
  "    rmSync(`${profileDir}${require('node:path').sep}DevToolsActivePort`, { force: true });",
  '  } catch {',
  '    // 无所谓',
  '  }',
  '}',
]);

if (!t.includes(oldFn)) {
  console.log('MISS killProcessTree');
  process.exit(1);
}
t = t.replace(oldFn, newFn);

// exit hook 改为按 profile 清理
t = t.replace(
  J([
    "  process.once('exit', () => {",
    '    for (const pid of launchedPids) killProcessTree(pid);',
    '  });',
  ]),
  J([
    "  process.once('exit', () => {",
    '    for (const dir of launchedProfiles) killByProfile(dir);',
    '  });',
  ]),
);

// 记录 profile 目录而不是 pid
t = t.replace(
  J([
    'const launchedPids = new Set<number>();',
  ]),
  J([
    '/** 启动过的 profile 目录（退出时按它清理进程树） */',
    'const launchedProfiles = new Set<string>();',
  ]),
);

t = t.replace(
  J([
    '  if (pid > 0) {',
    '    launchedPids.add(pid);',
    '    ensureExitHook();',
    '  }',
  ]),
  J([
    '  if (pid > 0) {',
    '    launchedProfiles.add(userDataDir);',
    '    ensureExitHook();',
    '  }',
  ]),
);

writeFileSync(p, t);
console.log('patched:', t.includes('killByProfile'), 'profiles set:', t.includes('launchedProfiles'));