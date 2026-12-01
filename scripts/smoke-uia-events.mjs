/**
 * CL-020 冒烟：UIA 原生事件采集
 *
 * 需要真实界面变化才能验证，所以脚本会自己起/关 notepad。
 * 全程本机，不联网。每次采集有约 2 秒子进程启动开销（STA + Add-Type 编译），
 * 所以这个冒烟比其它冒烟慢一些，属预期。
 */
import { spawn } from 'node:child_process';
import { writeSync } from 'node:fs';
import { collectUiaEvents } from '../packages/core/dist/desktop/uia-events.js';

const log = (m) => writeSync(1, `${m}\n`);
let pass = 0;
let fail = 0;
const check = (id, label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail ? ` :: ${detail}` : ''}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const killNotepad = () => spawn('taskkill', ['/IM', 'notepad.exe', '/F'], { stdio: 'ignore' });
const startNotepad = () => spawn('notepad.exe', [], { detached: true, stdio: 'ignore' }).unref();

killNotepad();
await sleep(600);

// ---------- 基础采集：启动 notepad 制造结构变化 ----------
const collecting = collectUiaEvents({ durationMs: 6000, maxEvents: 300, events: ['structure', 'focus'] });
await sleep(2200);
log('启动 notepad（监听已就绪）');
startNotepad();
await sleep(1500);
killNotepad();
await sleep(300);
const batch = await collecting;

log(
  `hits=${batch.hits} pushed=${batch.pushed} suppressed=${batch.suppressed} errors=${batch.errors} elapsed=${batch.elapsedMs}ms subs=${batch.subscriptions.join(',')}`,
);
check('EV-01', '事件源订阅成功', batch.subscriptions.includes('structure'), batch.subscriptions.join(','));
check('EV-02', 'UIA 原始推送 > 0（事件真的回调了）', batch.hits > 0, `hits=${batch.hits}`);
check('EV-03', '回传了结构化事件', batch.events.length > 0, `count=${batch.events.length}`);

const notepadEvents = batch.events.filter((e) => /notepad|记事本/i.test(e.windowTitle) || /notepad|记事本/i.test(e.name));
check('EV-04', '捕获到 notepad 相关事件', notepadEvents.length > 0, `count=${notepadEvents.length}`);

const withHandle = batch.events.filter((e) => e.windowHandle > 0);
check(
  'EV-05',
  '事件带窗口归属（定位"哪个窗口变了"）',
  withHandle.length > 0,
  `withHandle=${withHandle.length}/${batch.events.length}`,
);

const ordered = batch.events.every((e, i) => i === 0 || e.atMs >= batch.events[i - 1].atMs);
check(
  'EV-06',
  '事件带相对时间且单调递增',
  ordered && batch.events.length > 0,
  `first=${batch.events[0]?.atMs} last=${batch.events[batch.events.length - 1]?.atMs}`,
);

if (notepadEvents.length > 0) {
  const sample = notepadEvents[0];
  log(`  样例: at=${sample.atMs}ms role=${sample.role} change=${sample.changeType} name=${sample.name.slice(0, 40)}`);
}

// ---------- role 过滤：用本次真实出现过的 role 去过滤 ----------
const seenRoles = [...new Set(batch.events.map((e) => e.role))];
const targetRole = seenRoles.find((role) => role !== 'window') ?? seenRoles[0] ?? 'window';
const roleScoped = collectUiaEvents({ durationMs: 3500, roles: [targetRole], maxEvents: 60, events: ['structure'] });
await sleep(2200);
startNotepad();
await sleep(1200);
killNotepad();
await sleep(300);
const roleBatch = await roleScoped;
const onlyThatRole = roleBatch.events.every((e) => e.role === targetRole);
check(
  'EV-07',
  `roles 过滤生效（只报 ${targetRole}）`,
  onlyThatRole && roleBatch.events.length > 0,
  `count=${roleBatch.events.length} roles=${[...new Set(roleBatch.events.map((e) => e.role))].join(',') || 'none'}`,
);

// ---------- handle 过滤：不存在的句柄必须一条都不报 ----------
const bogus = await collectUiaEvents({ durationMs: 2500, handle: 999_999, maxEvents: 30, events: ['structure'] });
check('EV-08', 'handle 指向不存在窗口时返回空（过滤真的生效）', bogus.events.length === 0, `count=${bogus.events.length} hits=${bogus.hits}`);

// ---------- property 事件：进度条/标签的值变化 ----------
// 这是等"进度到 100%"唯一的可靠手段——这类变化不产生结构事件。
killNotepad();
// 用 valueContains 筛掉全桌面噪音（企业微信/时钟一直在变），只看靶子进度
const propCollect = collectUiaEvents({ durationMs: 8000, events: ['property'], maxEvents: 200, valueContains: 'progress' });
await sleep(2400);
const valueTarget = spawn(
  'pwsh',
  [
    '-NoProfile',
    '-STA',
    '-File',
    'D:/Users/towyq/Documents/Projects/win-mcp-servers/scripts/value-target.ps1',
    '-DurationMs',
    '4500',
  ],
  { stdio: ['ignore', 'pipe', 'ignore'] },
);
await new Promise((resolve) => valueTarget.on('exit', resolve));
const propBatch = await propCollect;

const propEvents = propBatch.events.filter((e) => e.changeType.startsWith('property:'));
const withValue = propEvents.filter((e) => e.value.length > 0);
check('EV-10', 'property 事件源订阅成功', propBatch.subscriptions.includes('property'), propBatch.subscriptions.join(','));
check(
  'EV-11',
  '捕获到属性变化且带新值（等进度的关键）',
  propEvents.length > 0 && withValue.length > 0,
  `property=${propEvents.length} withValue=${withValue.length} kinds=${[...new Set(propEvents.map((e) => e.changeType))].slice(0, 4).join(',')}`,
);

const progressValues = propEvents.filter((e) => /progress:\s*\d+/i.test(e.value) || /progress:\s*\d+/i.test(e.name));
check(
  'EV-12',
  '真实进度值变化被逐个捕获（轮询必漏的那类）',
  progressValues.length >= 2,
  progressValues.slice(0, 3).map((e) => `${e.changeType}=${e.value || e.name}`).join(' | ') || 'none',
);

// ---------- 不可用路径 ----------
const broken = await collectUiaEvents({ durationMs: 500, scriptPath: 'D:/definitely-not-here.ps1' });
check(
  'EV-09',
  '子进程起不来时返回 unavailableReason 而不是抛未捕获异常',
  broken.unavailableReason !== undefined,
  String(broken.unavailableReason).slice(0, 90),
);

killNotepad();
log(`\nUIA 事件冒烟结果：${pass}/${pass + fail} 通过`);
process.exit(fail === 0 ? 0 : 1);