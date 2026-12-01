/**
 * CL-023 冒烟：录制 → 计划 → 重放（闭环）
 *
 * 用自己起的 WinForms 靶子做被测对象，全程本机。
 * 会移动鼠标点击靶子按钮（点完立即恢复原位）。
 */
import { spawn } from 'node:child_process';
import { writeSync } from 'node:fs';
import { PowerShellBridge } from '../packages/core/dist/index.js';
import { desktopCapabilities } from '../packages/servers/dist/desktop/capabilities.js';

const ROOT = 'D:/Users/towyq/Documents/Projects/win-mcp-servers';
const log = (m) => writeSync(1, `${m}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (id, label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail ? ` :: ${detail}` : ''}`);
};

// 冒烟里不弹同意框、不画边框
process.env['WIN_MCP_DESKTOP_CONSENT_SECONDS'] = '0';
process.env['WIN_MCP_DESKTOP_INDICATOR'] = '0';

const bridge = new PowerShellBridge({ onDiagnostic: () => undefined });
await bridge.start();

const specs = desktopCapabilities(bridge);
const handlerOf = (id) => {
  const spec = specs.find((item) => item.id === id);
  if (spec?.handler === undefined) throw new Error(`缺少能力 ${id}`);
  return spec.handler;
};
const ctx = (risk) => ({ traceId: `smoke-${Date.now()}`, risk });

// 靶子窗口：报告按钮坐标，并在关闭时报告点击数
const target = spawn('pwsh', ['-NoProfile', '-STA', '-File', `${ROOT}/scripts/click-target.ps1`, '-DurationMs', '26000'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
let buttonPos = null;
let clicksAtEnd = null;
target.stdout.on('data', (d) => {
  for (const line of String(d).split(/\r?\n/)) {
    if (line.startsWith('BUTTON|')) {
      const [, x, y] = line.split('|');
      buttonPos = { x: Number(x), y: Number(y) };
    }
    if (line.startsWith('CLICKS|')) clicksAtEnd = Number(line.split('|')[1]);
  }
});
for (let i = 0; i < 80 && buttonPos === null; i += 1) await sleep(100);
if (buttonPos === null) {
  log('靶子窗口没起来');
  await bridge.stop();
  process.exit(1);
}
log(`按钮坐标 ${buttonPos.x},${buttonPos.y}`);

const clickAt = async () => {
  const proc = spawn(
    'pwsh',
    ['-NoProfile', '-File', `${ROOT}/scripts/click-at.ps1`, '-X', String(buttonPos.x), '-Y', String(buttonPos.y)],
    { stdio: 'ignore' },
  );
  await new Promise((r) => proc.on('exit', r));
};

// ---------- 录制 ----------
const recordingPromise = handlerOf('desktop.recorder.capture')({ durationMs: 6000, captureText: false }, ctx('L2'));
await sleep(1800);
await clickAt();
await sleep(400);
await clickAt();
const recording = await recordingPromise;

const recData = recording.data;
log(`recording=${recData.recordingId} actions=${recData.actionCount} resolve=${recData.resolveCalls} avg=${recData.resolveAvgMs}ms`);
for (const a of recData.actions) {
  log(`  ${a.kind} ${a.target ? `-> ${a.target.role}:${a.target.name}` : `@${a.x},${a.y}`}`);
}

check('RR-01', '录制成功并拿到 recordingId', typeof recData.recordingId === 'string' && recData.recordingId.length > 8, recData.recordingId);
check('RR-02', '录到两次点击', recData.actions.filter((a) => a.kind === 'click').length === 2, `clicks=${recData.actions.filter((a) => a.kind === 'click').length}`);
const semantic = recData.actions.filter((a) => a.kind === 'click' && a.target !== null);
check('RR-03', '点击带 UIA 元素语义', semantic.length === 2, `semantic=${semantic.length}`);
check(
  'RR-04',
  '语义指向被点的按钮',
  semantic.every((a) => String(a.target?.name).includes('RecordMe')),
  semantic.map((a) => a.target?.name).join(' | '),
);
check('RR-05', '默认不记录输入内容', recData.captureText === false, String(recData.captureText));

// ---------- 计划（dryRun） ----------
const dry = await handlerOf('desktop.recorder.replay')({ recordingId: recData.recordingId, dryRun: true }, ctx('L2'));
const dryData = dry.data;
log(`dryRun total=${dryData.totals.total} executed=${dryData.totals.executed} failed=${dryData.totals.failed} degraded=${dryData.totals.degraded}`);
for (const r of dryData.results) log(`  #${r.index} ${r.kind} via=${r.via ?? '-'} ok=${r.ok}`);
check('RR-06', 'dryRun 不执行、只出计划', dryData.totals.dryRun === true);
check('RR-07', '计划里每步都能按语义定位（不降级到坐标）', dryData.totals.failed === 0 && dryData.totals.degraded === 0, `failed=${dryData.totals.failed} degraded=${dryData.totals.degraded}`);
check(
  'RR-08',
  '定位用的是 automationId 或 role+name',
  dryData.results.every((r) => r.via === 'automationId' || r.via === 'role+name'),
  dryData.results.map((r) => r.via).join(','),
);

// ---------- 真实重放 ----------
const beforeReplay = recData.actions.length;
const replay = await handlerOf('desktop.recorder.replay')({ recordingId: recData.recordingId }, ctx('L2'));
const replayData = replay.data;
log(`replay total=${replayData.totals.total} executed=${replayData.totals.executed} failed=${replayData.totals.failed} degraded=${replayData.totals.degraded}`);
check('RR-09', '重放执行完全部步骤且无失败', replayData.totals.failed === 0 && replayData.totals.executed === beforeReplay, `executed=${replayData.totals.executed}/${beforeReplay} failed=${replayData.totals.failed}`);

// 让靶子走到关闭点，读它自己的点击计数
await sleep(1200);
const kill = spawn('taskkill', ['/IM', 'notepad.exe', '/F'], { stdio: 'ignore' });
kill.on('exit', () => undefined);
await new Promise((r) => target.on('exit', r));

// 录制时点了 2 次，重放又点 2 次 → 应用侧应 >= 4
check('RR-10', '应用侧确实收到了重放的点击', (clicksAtEnd ?? 0) >= 4, `clicks=${String(clicksAtEnd)}`);

const list = await handlerOf('desktop.recorder.list')({}, ctx('L0'));
check('RR-11', '录制列表可查', Array.isArray(list.data.items) && list.data.items.length >= 1, `count=${list.data.items.length}`);

await bridge.stop();
log(`\n录制/重放冒烟结果：${pass}/${pass + fail} 通过`);
process.exit(fail === 0 ? 0 : 1);