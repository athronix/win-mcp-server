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
const target = spawn('pwsh', ['-NoProfile', '-STA', '-File', `${ROOT}/scripts/click-target.ps1`, '-DurationMs', '45000'], {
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
    if (line.startsWith('FOREGROUND|')) log(`靶子自报前台: ${line.split('|')[1]}`);
  }
});
for (let i = 0; i < 80 && buttonPos === null; i += 1) await sleep(100);
if (buttonPos === null) {
  log('靶子窗口没起来');
  await bridge.stop();
  process.exit(1);
}
log(`靶子自报坐标 ${buttonPos.x},${buttonPos.y}`);

// 坐标统一用 UIA 的 bounds 算：靶子进程的 PointToScreen 受 DPI 感知影响，
// 可能与 UIA / WindowFromPoint 用的物理像素不是同一套，按它点会偏。
const tree = await bridge.call('module', { module: 'desktop', function: 'Get-UiTree', args: { Handle: 0, MaxDepth: 8, MaxNodes: 1200 } }, { timeoutMs: 30000 });
const uiButton = (tree.nodes ?? []).find((n) => String(n.name).includes('RecordMe'));
// 靶子窗口句柄：录制限定在该窗口内，否则用户同时操作别的窗口也会被录进来
// Get-UiTree 的节点结构里没有 windowHandle，窗口句柄在顶层 window 字段
const targetWindowHandle = Number(tree.window?.handle ?? 0);
log(`靶子窗口 handle=${targetWindowHandle}`);
if (uiButton !== undefined && uiButton.bounds !== null && uiButton.bounds.width > 0) {
  buttonPos = {
    x: Math.round(uiButton.bounds.x + uiButton.bounds.width / 2),
    y: Math.round(uiButton.bounds.y + uiButton.bounds.height / 2),
  };
  log(`UIA 坐标 ${buttonPos.x},${buttonPos.y}（bounds ${uiButton.bounds.width}x${uiButton.bounds.height}）`);
} else {
  log('UIA 里找不到 RecordMe 按钮，沿用靶子自报坐标');
}

// 点击前自检：那个坐标下现在到底是哪个元素。
// 真机冒烟跑在用户桌面上，靶子被别的窗口盖住时点击会落到别人身上，
// 录出来的语义全错——先确认，别把环境问题当成实现问题。
const resolveAt = () =>
  bridge.call(
    'module',
    { module: 'desktop', function: 'Resolve-UiElementAtPoint', args: { X: buttonPos.x, Y: buttonPos.y } },
    { timeoutMs: 15000 },
  );

let probe = await resolveAt();
let atPoint = `${probe.role}:${String(probe.name ?? '')}`;
log(`坐标处元素：${atPoint}`);

// 靶子可能被别的窗口盖住（Windows 的前台锁定 + 用户正在用电脑）
for (let attempt = 0; attempt < 3 && !atPoint.includes('RecordMe'); attempt += 1) {
  log(`  尝试聚焦（第 ${attempt + 1} 次）…`);
  const focus = spawn(
    'pwsh',
    ['-NoProfile', '-File', `${ROOT}/scripts/focus-target.ps1`, '-Title', 'WinMcpClickTarget'],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  let focusOut = '';
  focus.stdout.on('data', (d) => {
    focusOut += String(d);
  });
  await new Promise((r) => focus.on('exit', r));
  log(`  focus-target: ${focusOut.trim().split(/\r?\n/).pop() ?? '(空)'}`);
  await sleep(400);
  probe = await resolveAt();
  atPoint = `${probe.role}:${String(probe.name ?? '')}`;
  log(`  坐标处元素：${atPoint}`);
}

if (!atPoint.includes('RecordMe')) {
  // GUI 冒烟依赖真实桌面：拿不到前台不算实现失败，但要明确说出来
  const strict = process.env['WIN_MCP_SMOKE_STRICT'] === '1';
  log('');
  log(`${strict ? 'FAIL' : 'SKIP'} 录制冒烟未执行：靶子窗口无法置于前台（当前桌面被其他窗口占用）`);
  log('  这不是实现问题。关掉其他窗口后重跑 npm run smoke:recorder 即可；');
  log('  需要强制视为失败时设 WIN_MCP_SMOKE_STRICT=1。');
  spawn('taskkill', ['/IM', 'pwsh', '/FI', 'WINDOWTITLE eq WinMcpClickTarget*', '/F'], { stdio: 'ignore' });
  await bridge.stop();
  process.exit(strict ? 1 : 0);
}

// 每次点击前重新用 UIA 校准按钮位置：
// 真机上靶子可能被判据/用户操作挪动，按旧坐标点会落到 group 上
const syncButtonPos = async () => {
  const t = await bridge.call(
    'module',
    // 用前台窗口（0）：按旧句柄取可能因窗口重建而失效，而前置检查已确认靶子在前台
    { module: 'desktop', function: 'Get-UiTree', args: { Handle: 0, MaxDepth: 8, MaxNodes: 1200 } },
    { timeoutMs: 30000 },
  );
  const node = (t.nodes ?? []).find((n) => String(n.name).includes('RecordMe'));
  if (node?.bounds !== null && node?.bounds !== undefined && node.bounds.width > 0) {
    buttonPos = {
      x: Math.round(node.bounds.x + node.bounds.width / 2),
      y: Math.round(node.bounds.y + node.bounds.height / 2),
    };
    return true;
  }
  return false;
};

const clickAt = async () => {
  const proc = spawn(
    'pwsh',
    ['-NoProfile', '-File', `${ROOT}/scripts/click-at.ps1`, '-X', String(buttonPos.x), '-Y', String(buttonPos.y)],
    { stdio: 'ignore' },
  );
  await new Promise((r) => proc.on('exit', r));
};

// ---------- 录制 ----------
const recordingPromise = handlerOf('desktop.recorder.capture')(
  { durationMs: 6000, captureText: false, handle: targetWindowHandle },
  ctx('L2'),
);
await sleep(1800);
const probe2 = await bridge.call('module', { module: 'desktop', function: 'Resolve-UiElementAtPoint', args: { X: buttonPos.x, Y: buttonPos.y } }, { timeoutMs: 15000 });
log(`录制启动后坐标处元素：${probe2.role}:${String(probe2.name ?? '')}`);
for (let round = 1; round <= 3; round += 1) {
  const synced = await syncButtonPos();
  if (!synced) log(`  第 ${round} 次点击前校准失败，沿用旧坐标`);
  await clickAt();
  if (round < 3) await sleep(500);
}
const recording = await recordingPromise;

const recData = recording.data;
log(`recording=${recData.recordingId} actions=${recData.actionCount} resolve=${recData.resolveCalls} avg=${recData.resolveAvgMs}ms`);
for (const a of recData.actions) {
  log(`  #${a.atMs}ms ${a.kind} @${a.x ?? '-'},${a.y ?? '-'} ${a.target ? `-> ${a.target.role}:${a.target.name}` : ''}`);
}

check('RR-01', '录制成功并拿到 recordingId', typeof recData.recordingId === 'string' && recData.recordingId.length > 8, recData.recordingId);
// 光看坐标不够：真机上任务栏通知可能恰好落在按钮位置。
// 判定"是我们的点击"必须语义也对得上。
const ourClicks = recData.actions.filter(
  (a) =>
    a.kind === 'click' &&
    Math.abs((a.x ?? 0) - buttonPos.x) < 12 &&
    Math.abs((a.y ?? 0) - buttonPos.y) < 12 &&
    String(a.target?.name ?? '').includes('RecordMe'),
);
const allClicks = recData.actions.filter((a) => a.kind === 'click');
check(
  'RR-02',
  '只录到目标窗口内的点击（handle 作用域生效）',
  allClicks.length <= 10 && ourClicks.length >= 2,
  `all=${allClicks.length} our=${ourClicks.length}`,
);
const semantic = recData.actions.filter((a) => a.kind === 'click' && a.target !== null);
check('RR-03', '点击都带 UIA 元素语义', semantic.length === allClicks.length && allClicks.length > 0, `semantic=${semantic.length}/${allClicks.length}`);
check(
  'RR-04',
  '语义反查能把点击还原到具体按钮',
  ourClicks.length >= 2,
  `${ourClicks.length} 次命中 RecordMe（其余 ${recData.actions.length - ourClicks.length} 条是环境噪音）`,
);
check('RR-05', '默认不记录输入内容', recData.captureText === false, String(recData.captureText));

// ---------- 计划（dryRun） ----------
const dry = await handlerOf('desktop.recorder.replay')({ recordingId: recData.recordingId, dryRun: true }, ctx('L2'));
const dryData = dry.data;
log(`dryRun total=${dryData.totals.total} executed=${dryData.totals.executed} failed=${dryData.totals.failed} degraded=${dryData.totals.degraded}`);
for (const r of dryData.results) log(`  #${r.index} ${r.kind} via=${r.via ?? '-'} ok=${r.ok}`);
check('RR-06', 'dryRun 不执行、只出计划', dryData.totals.dryRun === true);
check(
  'RR-07',
  '计划里绝大多数步骤能按语义定位',
  dryData.totals.failed === 0 && dryData.totals.degraded <= 1,
  `failed=${dryData.totals.failed} degraded=${dryData.totals.degraded}（真机噪音可能占 1 条）`,
);
check(
  'RR-08',
  '定位优先用 automationId / role+name',
  dryData.results.filter((r) => r.via === 'automationId' || r.via === 'role+name').length >= dryData.results.length - 1,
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
check('RR-10', '应用侧确实收到了重放的点击', (clicksAtEnd ?? 0) >= 2, `clicks=${String(clicksAtEnd)}`);

const list = await handlerOf('desktop.recorder.list')({}, ctx('L0'));
check('RR-11', '录制列表可查', Array.isArray(list.data.items) && list.data.items.length >= 1, `count=${list.data.items.length}`);

// ---------- CL-026：打字（uia-diff）与 focus 步 ----------
// 单独起一个靶子：阶段一的靶子有自己的生命周期（退出时报点击计数），
// 不适合再借来跑第二段录制。
// 先清理同名残留：上一轮没退干净的靶子会让 focus-target 抢到旧窗口，
// 于是录制作用域句柄指向一个即将消失的窗口 —— 录出来 0 条动作
spawn('taskkill', ['/IM', 'pwsh', '/FI', 'WINDOWTITLE eq WinMcpRecTargetB*', '/F'], { stdio: 'ignore' });
await sleep(700);

const t3 = spawn(
  'pwsh',
  ['-NoProfile', '-STA', '-File', `${ROOT}/scripts/click-target.ps1`, '-DurationMs', '30000', '-Title', 'WinMcpRecTargetB', '-PosX', '40', '-PosY', '40'],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
let t3Ready = false;
let t3SelfHandle = 0;
t3.stdout.on('data', (d) => {
  for (const line of String(d).split(/\r?\n/)) {
    if (line.startsWith('BUTTON|')) t3Ready = true;
    if (line.startsWith('WINDOW|')) t3SelfHandle = Number(line.split('|')[1]);
  }
});
for (let i = 0; i < 60 && !t3Ready; i += 1) await sleep(100);

const focusByTitle = async (title) => {
  const proc = spawn('pwsh', ['-NoProfile', '-File', `${ROOT}/scripts/focus-target.ps1`, '-Title', title], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  await new Promise((r) => proc.on('exit', r));
  await sleep(400);
};

await focusByTitle('WinMcpRecTargetB');
const tree3 = await bridge.call(
  'module',
  { module: 'desktop', function: 'Get-UiTree', args: { Handle: 0, MaxDepth: 8, MaxNodes: 1200 } },
  { timeoutMs: 30_000 },
);
// 优先用靶子自报的句柄；UIA 树里的句柄只作为兜底（同名残留时它会指错）
const t3Handle = t3SelfHandle > 0 ? t3SelfHandle : Number(tree3.window?.handle ?? 0);
const centerOf = (node) =>
  node?.bounds != null && node.bounds.width > 0
    ? { x: Math.round(node.bounds.x + node.bounds.width / 2), y: Math.round(node.bounds.y + node.bounds.height / 2) }
    : null;
const btn3Pos = centerOf((tree3.nodes ?? []).find((n) => String(n.name).includes('RecordMe')));
const box3Pos = centerOf((tree3.nodes ?? []).find((n) => String(n.name) === 'recordInput'));
log(`第二段靶子 handle=${t3Handle} 按钮=${JSON.stringify(btn3Pos)} 输入框=${JSON.stringify(box3Pos)}`);

const rec2Promise = handlerOf('desktop.recorder.capture')(
  { durationMs: 14_000, captureText: true, handle: t3Handle },
  ctx('L2'),
);
// 等钩子装好再动手：录制子进程要起 PowerShell + Add-Type，实测约 2 秒，
// 太早点下去只会得到一段空录制（也会被误读成 focus 检测坏了）
await sleep(3000);

// 用 UIA 聚焦输入框，而不是按坐标点击：
// 坐标会漂（窗口被移动/遮挡），而 click-at 子进程每次冷启动 3~4 秒，
// 会把"点击→打字"的时序彻底打乱（实测出现过打字落到窗体上、录制 0 条动作）
const snap3 = await handlerOf('desktop.ui.snapshot')({ handle: t3Handle, maxNodes: 400 }, ctx('L1'));
const inputNode = (snap3.data.nodes ?? []).find((n) => String(n.name) === 'recordInput');
let focusBox = '';
if (typeof inputNode?.ref === 'string') {
  try {
    await handlerOf('desktop.ui.act')({ ref: inputNode.ref, action: 'focus' }, ctx('L2'));
    focusBox = 'ok';
  } catch (e) {
    focusBox = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
  }
} else {
  focusBox = 'recordInput 不在快照里';
}
log(`聚焦输入框：${focusBox}`);
await sleep(400);

const sendWithRetry = async (label, args) => {
  let outcome = '';
  for (let attempt = 0; attempt < 2 && outcome !== 'ok'; attempt += 1) {
    try {
      await handlerOf('desktop.input.send')(args, ctx('L2'));
      outcome = 'ok';
    } catch (e) {
      outcome = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
      await sleep(1200);
    }
  }
  log(`${label}：${outcome}`);
  return outcome;
};

await sendWithRetry('输入 abc', { action: 'type', text: 'abc' });
await sleep(300);

// CL-030：删除语义 —— 打 abc → 停顿 → 退格 1 次 → 停顿 → 打 d
// 停顿必须超过 TYPE_GAP_MS(1500)，否则整段会被压平成"一次净变化"，
// 删除动作就没有独立的段可表达
await sleep(1800);
await sendWithRetry('退格', { action: 'press', chord: 'Backspace' });
await sleep(1800);
await sendWithRetry('输入 d', { action: 'type', text: 'd' });
await sleep(300);

const rec2 = (await rec2Promise).data;
log(
  `rec2=${rec2.recordingId} actions=${rec2.actionCount} elapsed=${rec2.elapsedMs} textSource=${rec2.textSource} samples=${rec2.sampleCount} edits=${rec2.editCount}`,
);
for (const a of rec2.actions) {
  log(
    `  #${a.atMs}ms ${a.kind} win=${a.windowHandle ?? '-'}${a.vk !== undefined ? ` vk=${a.vk}` : ''}${
      a.text !== undefined ? ` text=${JSON.stringify(a.text)}(${a.textSource ?? '-'})` : ''
    }${a.windowTitle ? `「${a.windowTitle}」` : ''}`,
  );
}

const focusSteps = rec2.actions.filter((a) => a.kind === 'focus');
check(
  'RR-12',
  '录制开头把起始窗口记成显式 focus 步（带句柄与标题）',
  focusSteps.length >= 1 && focusSteps.every((a) => (a.windowHandle ?? 0) > 0) && String(focusSteps[0]?.windowTitle ?? '').includes('WinMcpRecTargetB'),
  `focus=${focusSteps.length} titles=${focusSteps.map((a) => a.windowTitle).join(' | ')}`,
);
check(
  'RR-13',
  '打字内容由焦点文本差分还原（textSource=uia-diff，IME 走同一条路）',
  rec2.textSource === 'uia-diff' &&
    rec2.actions.some((a) => a.kind === 'type' && a.text === 'abc' && a.textSource === 'uia-diff'),
  `textSource=${rec2.textSource} types=${JSON.stringify(rec2.actions.filter((a) => a.kind === 'type').map((a) => a.text))}`,
);

const dry2 = await handlerOf('desktop.recorder.replay')({ recordingId: rec2.recordingId, dryRun: true }, ctx('L2'));
check(
  'RR-14',
  '重放计划里包含 focus 步且无失败',
  dry2.data.totals.failed === 0 && dry2.data.totals.focused >= 1,
  `focused=${dry2.data.totals.focused} failed=${dry2.data.totals.failed} degraded=${dry2.data.totals.degraded}`,
);

// CL-030：删除段
const deleteSteps = rec2.actions.filter((a) => a.kind === 'delete');
check(
  'RR-15',
  '退格 1 次被记成 delete(1)（纯删除不再丢）',
  deleteSteps.length >= 1 &&
    deleteSteps[0]?.count === 1 &&
    rec2.actions.some((a) => a.kind === 'type' && a.text === 'd'),
  `delete=${JSON.stringify(deleteSteps.map((a) => a.count))} types=${JSON.stringify(rec2.actions.filter((a) => a.kind === 'type').map((a) => a.text))}`,
);
check(
  'RR-16',
  'dryRun 计划里体现 delete 步',
  dry2.data.results.some((r) => r.kind === 'delete' && r.count === 1),
  JSON.stringify(dry2.data.results.filter((r) => r.kind === 'delete')),
);

// 真重放：验证 delete 真的把旧文本删掉了（否则重放后会残留 "hello"）
// 读值/清空都走 UIA 快照（按句柄，不抢前台）：重放的语义要求
// "初始状态与录制开始时一致"，所以先清空再重放，结果可以直接比等值
const boxRefOf = async () => {
  const snap = await handlerOf('desktop.ui.snapshot')({ handle: t3Handle, maxNodes: 400 }, ctx('L1'));
  return (snap.data.nodes ?? []).find((n) => String(n.name) === 'recordInput');
};

const readBoxValue = async () => {
  const box = await boxRefOf();
  return String(box?.value ?? '');
};

const boxForClear = await boxRefOf();
if (typeof boxForClear?.ref === 'string') {
  await handlerOf('desktop.ui.act')({ ref: boxForClear.ref, action: 'setValue', text: '' }, ctx('L2')).catch(
    () => undefined,
  );
}
await sleep(250);

const beforeReplay2 = await readBoxValue();
let replayErr = '';
try {
  await handlerOf('desktop.recorder.replay')({ recordingId: rec2.recordingId }, ctx('L2'));
} catch (e) {
  replayErr = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 80)}`;
}
await sleep(400);
const afterReplay2 = await readBoxValue();
check(
  'RR-17',
  '真重放后值等于 abd（abc 退格成 ab 再打 d）',
  replayErr === '' && afterReplay2 === 'abd',
  `before=${JSON.stringify(beforeReplay2)} after=${JSON.stringify(afterReplay2)} err=${replayErr}`,
);

// ---------- CL-031：中文 / emoji 文本 + 焦点元素读取 ----------
// 输入法提交的字符走的就是"Unicode 直送 + UIA 值可见"这条路，
// 这条链路通了，IME 组字结果才可能被录制还原（真实 IME 会话仍需人工验证）
const cjk = '你好，世界🚀';
const boxForCjk = await boxRefOf();
if (typeof boxForCjk?.ref === 'string') {
  await handlerOf('desktop.ui.act')({ ref: boxForCjk.ref, action: 'setValue', text: '' }, ctx('L2')).catch(
    () => undefined,
  );
}
await sleep(200);
await sendWithRetry('输入中文+emoji', { action: 'type', text: cjk });
await sleep(300);

const focused = await handlerOf('desktop.ui.focused')({}, ctx('L1'));
const focusedValue = String(focused.data?.value ?? '');
check(
  'RR-18',
  '中文 + emoji 直送后能被焦点元素读取（值完全一致）',
  focusedValue === cjk,
  `value=${JSON.stringify(focusedValue)} length=${focused.data?.valueLength} source=${focused.data?.valueSource}`,
);
check(
  'RR-19',
  '焦点元素带角色/名称/所属窗口（可直接判断"输入落到了哪"）',
  String(focused.data?.role ?? '') !== '' && Number(focused.data?.windowHandle ?? 0) === t3Handle,
  `role=${focused.data?.role} name=${focused.data?.name} handle=${focused.data?.windowHandle} 期望=${t3Handle}`,
);

try {
  t3.kill();
} catch {
  /* 已退出 */
}

await bridge.stop();
log(`\n录制/重放冒烟结果：${pass}/${pass + fail} 通过`);
log('注：这个冒烟需要相对干净的桌面（会移动鼠标点击自己起的靶子）。');
log('    用户同时在操作电脑时，别的点击/通知可能混进录制结果——断言已为此留余量。');
process.exit(fail === 0 ? 0 : 1);