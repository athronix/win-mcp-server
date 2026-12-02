import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 操作录制（CL-023）。
 *
 * 为什么用低级钩子而不是 UIA 事件：UIA 只告诉你"元素出现了/焦点变了"，
 * 它**不知道用户点了什么**。要记录"点了哪个按钮"，只能拿鼠标坐标，
 * 再用 `AutomationElement.FromPoint` 反查该坐标下的元素语义。
 *
 * 隐私：默认不记录输入的字符（`captureText=false`），只记"在此元素发生了输入"。
 * 开启后屏幕上一切键盘输入（含密码）都会进入录制结果，调用方必须先告知用户。
 */
export interface RecordedTarget {
  role: string;
  name: string;
  automationId: string;
}

export interface RecordedAction {
  atMs: number;
  /**
   * focus：把某个窗口置前。
   *
   * 录制时一旦前台窗口发生变化就插一条 —— 跨应用流程（先点浏览器再点编辑器）
   * 重放时如果不先切窗口，按键会落到"重放那一刻恰好在前台"的窗口里。
   */
  kind: 'click' | 'wheel' | 'key' | 'type' | 'focus' | 'delete';
  /**
   * kind=delete 时要按几次 Backspace。
   *
   * 为什么需要它：录制里"选中一段再输入"在文本差分看来是
   * `removed: "abc", inserted: "xyz"`。只重放 inserted 的话结果是 `abcxyz` ——
   * 这是 CL-026 留下的真实缺陷。删除段必须先退格再打字。
   */
  count?: number;
  /** delete 步被上限截断（原文删除长度超过 200） */
  truncated?: boolean;
  x?: number;
  y?: number;
  button?: 'left' | 'right';
  delta?: number;
  vk?: number;
  shift?: boolean;
  /** kind=type 时是聚合后的文本 */
  text?: string;
  /**
   * 文本是怎么来的：
   * - `uia-diff`：轮询焦点元素的值取差集，IME 组字（中文/日文/韩文）也能拿到
   * - `keymap`：钩子的 vkCode 映射成 ASCII（只对英文有效）
   */
  textSource?: 'keymap' | 'uia-diff';
  target?: RecordedTarget | null;
  /** 动作发生时鼠标所在的顶层窗口（target 为 null 时也有） */
  windowHandle?: number;
  windowTitle?: string;
  /** 后台线程反查元素语义花的毫秒数（不影响用户输入） */
  resolveMs?: number;
}

/** 一次"焦点元素文本"采样 */
export interface TextSample {
  /** 相对录制开始的毫秒数 */
  atMs: number;
  /** 元素身份（窗口 + role + automationId/name），不同元素的值不能互相 diff */
  key: string;
  value: string;
  windowHandle?: number;
  windowTitle?: string;
}

/** 两次采样之间发生的文本变化 */
export interface TextEdit {
  atMs: number;
  key: string;
  inserted: string;
  removed: string;
  windowHandle?: number;
  windowTitle?: string;
}

export interface RecordingResult {
  recordingId: string;
  actions: RecordedAction[];
  /** 动作数（聚合后） */
  actionCount: number;
  /** 原始钩子事件数 */
  rawCount: number;
  dropped: number;
  elapsedMs: number;
  /** 反查元素语义的调用次数 */
  resolveCalls: number;
  resolveAvgMs: number;
  captureText: boolean;
  /** 本次录制的文本来源（uia-diff 才支持 IME 组字） */
  textSource: 'none' | 'keymap' | 'uia-diff';
  /** 焦点文本采样次数（开启 captureText 时才有） */
  sampleCount: number;
  /** 从采样里推出的文本编辑次数 */
  editCount: number;
  /** 钩子安装状态，如 `mouse=ok keyboard=ok` */
  installed: string;
  unavailableReason?: string;
}

interface RawAction {
  atMs: number;
  kind: string;
  x?: number;
  y?: number;
  button?: string;
  delta?: number;
  vk?: number;
  shift?: boolean;
  char?: string;
  target?: RecordedTarget | null;
  windowHandle?: number;
  windowTitle?: string;
  resolveMs?: number;
}

export interface RecorderProcessLike {
  pid?: number;
  kill(signal?: string): boolean;
  on(event: 'error' | 'exit' | 'close', listener: (...args: never[]) => void): void;
  stdout?: { on(event: 'data', listener: (chunk: never) => void): void } | null;
  stderr?: { on(event: 'data', listener: (chunk: never) => void): void } | null;
}

export type RecorderSpawn = (
  command: string,
  args: readonly string[],
  options: Record<string, unknown>,
) => RecorderProcessLike;

export interface CaptureOptions {
  durationMs?: number;
  captureText?: boolean;
  captureKeyboard?: boolean;
  maxActions?: number;
  /**
   * 只录这个窗口内的输入（句柄）；0 或省略 = 全桌面。
   *
   * 强烈建议传：录制是全桌面的，用户一边录一边正常用电脑时，
   * 别的窗口的点击和打字也会被录进去，重放时会重演这些无关操作。
   */
  handle?: number;
  /**
   * 坐标 -> 元素语义。钩子进程只记坐标（回调必须微秒级返回），
   * 语义反查在这里异步补上。
   *
   * 不传就只留坐标：录制仍可用，但重放只能按坐标点，换个窗口位置就错位。
   */
  resolveTarget?: (x: number, y: number) => Promise<RecordedTarget | null>;
  /**
   * 焦点元素文本采样（只在 captureText=true 时调用）。
   *
   * 输入法的组字结果永远不会经过低级键盘钩子，只能靠"轮询焦点元素的值 + 取差集"
   * 还原。不传就退化成 keymap（只对英文有效）。
   */
  sampleText?: () => Promise<FocusSampleInput | null>;
  /** 采样间隔，默认 120ms。太小会压 UIA，太大会把两次输入合并成一段 */
  sampleIntervalMs?: number;
  command?: string;
  scriptPath?: string;
  spawnImpl?: RecorderSpawn;
}

/** capabilities 层把 `Get-UiFocusedText` 的结果映射成这个形状 */
export interface FocusSampleInput {
  elementKey: string;
  value: string;
  windowHandle?: number;
  windowTitle?: string;
}

function defaultScriptPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', 'ps', 'uia-record-agent.ps1');
}

/** 连续字符聚合的断点：超过这个间隔就当成新的输入 */
const TYPE_GAP_MS = 1500;

/**
 * 会产生"文本效果"的编辑键。
 *
 * uia-diff 生效时这些键的效果**已经体现在移除/插入的文本里**，再单独重放一次
 * 就是双重执行 —— 实测得到 "abc" + Backspace(键) + Backspace(delete 步) = "a"。
 * 所以这类键在差分模式下必须丢弃，由 delete / type 步统一表达。
 */
const EDITING_VKS: ReadonlySet<number> = new Set([
  8, // Backspace
  46, // Delete
  13, // Enter（多行框里会插入换行，同样被差分捕获）
]);

/**
 * 单步退格上限。
 *
 * 上限不是为了省事：真实录制里"全选删除整篇文档"会得到 removed 上千字符，
 * 逐步退格既慢又可能在重放时把别处内容删掉（焦点跑偏）。超过上限就截断并标
 * `truncated`，让调用方知道这步只做了一部分。
 */
const MAX_DELETE_STEP = 200;

/**
 * 纯文本差分：返回 prev -> next 的插入/删除片段。
 *
 * 用公共前缀 + 公共后缀夹逼，不做真正的 LCS —— 录制只需要"这次多了什么"，
 * 而输入法组字的表现正好是 `n` -> `ni` -> `你`：夹逼后 inserted=`你`、removed=`ni`，
 * 重放只按 inserted 打字就对了。
 */
export function diffText(prev: string, next: string): { inserted: string; removed: string } | null {
  if (prev === next) return null;
  const shortest = Math.min(prev.length, next.length);
  let start = 0;
  while (start < shortest && prev[start] === next[start]) start += 1;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
    endPrev -= 1;
    endNext -= 1;
  }
  return { inserted: next.slice(start, endNext), removed: prev.slice(start, endPrev) };
}

/**
 * 把焦点文本采样序列变成"文本编辑事件"。
 *
 * 为什么需要它：低级键盘钩子只看到 vkCode，输入法把按键吃掉后组出的汉字
 * 永远不会经过钩子（vkCode 变成 229）。轮询焦点元素的值再取差集，是唯一
 * 能在不注入 DLL 的前提下拿到组字结果的办法。
 *
 * 按"连续输入段"取差，而不是逐次采样取差：输入法组字的过程是
 * `""` -> `n` -> `ni` -> `你`，逐次取差会得到 `n`、`i`、`你`（重放就变成
 * 先打 ni 再打"你"）。把 1.5 秒内的连续变化合成一段，只取段首与段尾的差，
 * 结果就是用户真正想输入的内容。
 */
export function deriveEdits(samples: readonly TextSample[]): TextEdit[] {
  interface Run {
    startValue: string;
    lastValue: string;
    /** 值**最后一次变化**的时刻（不是最后一次采样的时刻） */
    lastChangedAtMs: number;
    windowHandle?: number;
    windowTitle?: string;
  }
  const runs = new Map<string, Run>();
  const edits: TextEdit[] = [];

  const flush = (key: string, run: Run): void => {
    const diff = diffText(run.startValue, run.lastValue);
    if (diff === null) return;
    // 纯删除也要产出：用户按退格删掉的内容必须能被重放
    if (diff.inserted.length === 0 && diff.removed.length === 0) return;
    edits.push({
      atMs: run.lastChangedAtMs,
      key,
      inserted: diff.inserted,
      removed: diff.removed,
      ...(run.windowHandle !== undefined ? { windowHandle: run.windowHandle } : {}),
      ...(run.windowTitle !== undefined && run.windowTitle.length > 0 ? { windowTitle: run.windowTitle } : {}),
    });
  };

  for (const sample of samples) {
    const run = runs.get(sample.key);
    if (run === undefined) {
      runs.set(sample.key, {
        startValue: sample.value,
        lastValue: sample.value,
        lastChangedAtMs: sample.atMs,
        ...(sample.windowHandle !== undefined ? { windowHandle: sample.windowHandle } : {}),
        ...(sample.windowTitle !== undefined ? { windowTitle: sample.windowTitle } : {}),
      });
      continue;
    }
    // 采样是每 ~120ms 一次，值没变的样本不能用来判断"停顿"，
    // 否则任何输入都会被当成连续一段（CL-026 的切段条件就是这么失效的）
    if (sample.value === run.lastValue) {
      if (sample.windowHandle !== undefined) run.windowHandle = sample.windowHandle;
      if (sample.windowTitle !== undefined) run.windowTitle = sample.windowTitle;
      continue;
    }
    if (sample.atMs - run.lastChangedAtMs > TYPE_GAP_MS) {
      // 距离上次"真正变化"已经超过断点：上一段结账，这一段的起点是变化前的值
      flush(sample.key, run);
      run.startValue = run.lastValue;
    }
    run.lastValue = sample.value;
    run.lastChangedAtMs = sample.atMs;
    if (sample.windowHandle !== undefined) run.windowHandle = sample.windowHandle;
    if (sample.windowTitle !== undefined) run.windowTitle = sample.windowTitle;
  }

  for (const [key, run] of runs) flush(key, run);
  edits.sort((left, right) => left.atMs - right.atMs);
  return edits;
}

/**
 * 前台窗口变化的地方插一条 focus 动作。
 *
 * 重放顺序照抄录制顺序，所以"先切窗口再操作"这件事必须显式变成一步。
 * 只有拿到句柄的动作才能作为锚点；句柄为 0（反查不出窗口）时不动。
 */
function insertFocusSteps(events: readonly RecordedAction[]): RecordedAction[] {
  const out: RecordedAction[] = [];
  let current = 0;
  for (const event of events) {
    const handle = event.windowHandle ?? 0;
    if (handle > 0 && handle !== current) {
      out.push({
        atMs: event.atMs,
        kind: 'focus',
        windowHandle: handle,
        ...(event.windowTitle !== undefined && event.windowTitle.length > 0
          ? { windowTitle: event.windowTitle }
          : {}),
      });
      current = handle;
    }
    out.push(event);
  }
  return out;
}

/**
 * 把原始钩子事件折叠成可重放的动作。
 *
 * 为什么聚合：逐字符记录一次点击会得到"按下 a、按下 b、按下 c"三条，
 * 重放时逐个发按键既慢又容易丢焦点。折叠成 `type { text: "abc" }` 更贴近意图。
 *
 * `edits` 非空时**只信 edits 的文本**：钩子映射出来的 ASCII 是"按键"而不是
 * "结果"，输入法场景下两者完全不一致（按了 n、i，结果是"你"）。此时字符键
 * 不再单独产出动作，控制键（Enter/Tab/Backspace…）仍然保留 —— 它们产生的是
 * 行为而不是文本。
 */
export function foldActions(
  raw: readonly RawAction[],
  captureText: boolean,
  options: { edits?: readonly TextEdit[] } = {},
): RecordedAction[] {
  const edits = options.edits ?? [];
  const preferEdits = captureText && edits.length > 0;
  const out: RecordedAction[] = [];
  let pending: { atMs: number; chars: string[]; windowHandle?: number; windowTitle?: string } | null = null;

  const flush = (): void => {
    if (pending === null) return;
    out.push({
      atMs: pending.atMs,
      kind: 'type',
      text: pending.chars.join(''),
      textSource: 'keymap',
      ...(pending.windowHandle !== undefined ? { windowHandle: pending.windowHandle } : {}),
      ...(pending.windowTitle !== undefined && pending.windowTitle.length > 0
        ? { windowTitle: pending.windowTitle }
        : {}),
    });
    pending = null;
  };

  for (const item of raw) {
    if (item.kind === 'key') {
      // 差分模式下先丢掉"文本编辑键"：它们的效果已由 delete/type 步表达
      if (preferEdits && typeof item.vk === 'number' && EDITING_VKS.has(item.vk)) continue;
      const char = item.char ?? '';
      if (!captureText || char.length === 0) {
        // 没开文本捕获 / 特殊键（Enter/Tab/Backspace…）：单独记一个按键
        flush();
        out.push({
          atMs: item.atMs,
          kind: 'key',
          ...(typeof item.vk === 'number' ? { vk: item.vk } : {}),
          ...(item.shift === true ? { shift: true } : {}),
          ...(typeof item.windowHandle === 'number' ? { windowHandle: item.windowHandle } : {}),
          ...(typeof item.windowTitle === 'string' && item.windowTitle.length > 0
            ? { windowTitle: item.windowTitle }
            : {}),
        });
        continue;
      }
      // 文本已由采样（uia-diff）负责：字符键不再单独成步，否则会重复打字
      if (preferEdits) continue;
      if (pending !== null && item.atMs - pending.atMs > TYPE_GAP_MS) flush();
      if (pending === null) {
        pending = { atMs: item.atMs, chars: [] };
      }
      pending.chars.push(char);
      if (pending.windowHandle === undefined && typeof item.windowHandle === 'number') {
        pending.windowHandle = item.windowHandle;
        if (typeof item.windowTitle === 'string') pending.windowTitle = item.windowTitle;
      }
      continue;
    }

    flush();
    const action: RecordedAction = { atMs: item.atMs, kind: item.kind as RecordedAction['kind'] };
    if (typeof item.x === 'number') action.x = item.x;
    if (typeof item.y === 'number') action.y = item.y;
    if (item.button === 'left' || item.button === 'right') action.button = item.button;
    if (typeof item.delta === 'number') action.delta = item.delta;
    if (item.target !== undefined) action.target = item.target;
    if (typeof item.windowHandle === 'number') action.windowHandle = item.windowHandle;
    if (typeof item.windowTitle === 'string') action.windowTitle = item.windowTitle;
    if (typeof item.resolveMs === 'number') action.resolveMs = item.resolveMs;
    out.push(action);
  }

  flush();

  if (preferEdits) {
    for (const edit of edits) {
      // 先删后打：差分是"前缀/后缀夹逼"，removed 与 inserted 在同一位置，
      // 且通常紧贴光标左侧 —— 退格 removed 长度次正好回到插入点
      if (edit.removed.length > 0) {
        out.push({
          atMs: edit.atMs,
          kind: 'delete',
          count: Math.min(edit.removed.length, MAX_DELETE_STEP),
          textSource: 'uia-diff',
          ...(edit.removed.length > MAX_DELETE_STEP ? { truncated: true } : {}),
          ...(edit.windowHandle !== undefined ? { windowHandle: edit.windowHandle } : {}),
          ...(edit.windowTitle !== undefined ? { windowTitle: edit.windowTitle } : {}),
        });
      }
      if (edit.inserted.length > 0) {
        out.push({
          atMs: edit.atMs,
          kind: 'type',
          text: edit.inserted,
          textSource: 'uia-diff',
          ...(edit.windowHandle !== undefined ? { windowHandle: edit.windowHandle } : {}),
          ...(edit.windowTitle !== undefined ? { windowTitle: edit.windowTitle } : {}),
        });
      }
    }
    // 采样时间戳和钩子时间戳来自两个时钟，合并后要按时间重排
    out.sort((left, right) => left.atMs - right.atMs);
  }

  return insertFocusSteps(out);
}

export async function captureRecording(options: CaptureOptions = {}): Promise<RecordingResult> {
  const durationMs = Math.min(Math.max(options.durationMs ?? 10_000, 500), 60_000);
  const captureText = options.captureText === true;
  const captureKeyboard = options.captureKeyboard !== false;
  const maxActions = Math.min(Math.max(options.maxActions ?? 500, 1), 2_000);
  const resolveTarget = options.resolveTarget;
  const handle = options.handle ?? 0;
  const recordingId = randomUUID();

  const scriptPath = options.scriptPath ?? defaultScriptPath();
  const command = options.command ?? 'pwsh';
  const spawnImpl = options.spawnImpl ?? (nodeSpawn as unknown as RecorderSpawn);

  const args = [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-STA',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
    '-DurationMs',
    String(durationMs),
    // [bool] 参数只接受布尔值或数字；传字符串 "false" 会直接报参数转换失败
    '-CaptureText',
    captureText ? '1' : '0',
    '-CaptureKeyboard',
    captureKeyboard ? '1' : '0',
    '-MaxActions',
    String(maxActions),
    '-Handle',
    String(handle),
  ];

  const empty: RecordingResult = {
    recordingId,
    actions: [],
    actionCount: 0,
    rawCount: 0,
    dropped: 0,
    elapsedMs: 0,
    resolveCalls: 0,
    resolveAvgMs: 0,
    captureText,
    textSource: captureText ? 'keymap' : 'none',
    sampleCount: 0,
    editCount: 0,
    installed: '',
  };

  const hardTimeoutMs = durationMs + 10_000;

  return new Promise<RecordingResult>((resolve) => {
    let child: RecorderProcessLike;
    try {
      child = spawnImpl(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      resolve({
        ...empty,
        unavailableReason: `无法启动录制进程：${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }

    const raw: RawAction[] = [];
    let installed = '';
    let dropped = 0;
    let elapsedMs = 0;
    let resolveAvgMs = 0;
    let stderr = '';
    let buffer = '';
    let settled = false;
    // 反查串行执行：并发调 bridge 没有收益，反而会把 UIA 查询堆在一起
    let resolveChain: Promise<void> = Promise.resolve();
    let resolveCount = 0;

    // 焦点文本采样（IME 组字）。串行采样：上一次还没回来就跳过这次 tick，
    // 否则 UIA 查询会堆积，反而拖慢每一次采样。
    const samples: TextSample[] = [];
    const sampleText = options.sampleText;
    const sampleIntervalMs = Math.min(Math.max(options.sampleIntervalMs ?? 120, 40), 1_000);
    const spawnAt = Date.now();
    let sampling = false;
    const sampleTimer =
      captureText && sampleText !== undefined
        ? setInterval(() => {
            if (settled || sampling) return;
            sampling = true;
            void Promise.resolve()
              .then(() => sampleText())
              .then((sample) => {
                if (sample === null || settled) return;
                samples.push({
                  atMs: Date.now() - spawnAt,
                  key: sample.elementKey,
                  value: sample.value,
                  ...(sample.windowHandle !== undefined ? { windowHandle: sample.windowHandle } : {}),
                  ...(sample.windowTitle !== undefined ? { windowTitle: sample.windowTitle } : {}),
                });
              })
              .catch(() => undefined)
              .finally(() => {
                sampling = false;
              });
          }, sampleIntervalMs)
        : undefined;
    if (sampleTimer !== undefined && typeof sampleTimer.unref === 'function') sampleTimer.unref();

    const finish = (reason?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (sampleTimer !== undefined) clearInterval(sampleTimer);
      try {
        child.kill('SIGTERM');
      } catch {
        // 已退出
      }
      void resolveChain.then(() => {
        const edits = deriveEdits(samples);
        const actions = foldActions(raw, captureText, { edits });
        resolve({
          ...empty,
          actions,
          actionCount: actions.length,
          rawCount: raw.length,
          dropped,
          elapsedMs,
          resolveCalls: resolveCount,
          resolveAvgMs: resolveCount > 0 ? Math.round(resolveAvgMs / resolveCount) : 0,
          textSource: captureText ? (edits.length > 0 ? 'uia-diff' : 'keymap') : 'none',
          sampleCount: samples.length,
          editCount: edits.length,
          installed,
          ...(reason !== undefined ? { unavailableReason: reason } : {}),
        });
      });
    };

    const timer = setTimeout(() => finish('录制窗口超时未收到 DONE（子进程可能卡住，已强制结束）'), hardTimeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    const consume = (chunk: string): void => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('READY|')) {
          const parts = line.slice(6).split('|');
          installed = parts[0] ?? '';
          continue;
        }
        if (line.startsWith('ACT|')) {
          try {
            const parsed = JSON.parse(line.slice(4)) as RawAction;
            raw.push(parsed);
            // 点击/滚轮才需要元素语义；按键不需要（键盘输入落到当前焦点）
            if (
              resolveTarget !== undefined &&
              (parsed.kind === 'click' || parsed.kind === 'wheel') &&
              typeof parsed.x === 'number' &&
              typeof parsed.y === 'number'
            ) {
              const captured = parsed;
              resolveChain = resolveChain.then(async () => {
                const began = Date.now();
                try {
                  const target = await resolveTarget(captured.x as number, captured.y as number);
                  captured.target = target;
                } catch {
                  captured.target = null;
                }
                const cost = Date.now() - began;
                resolveCount += 1;
                resolveAvgMs += cost;
              });
            }
          } catch {
            // 坏行跳过
          }
          continue;
        }
        if (line.startsWith('DONE|')) {
          try {
            const stats = JSON.parse(line.slice(5)) as Record<string, unknown>;
            dropped = typeof stats['dropped'] === 'number' ? stats['dropped'] : 0;
            elapsedMs = typeof stats['elapsedMs'] === 'number' ? stats['elapsedMs'] : 0;
            // 反查耗时由本进程统计，子进程只报原始输入计数
            if (typeof stats['installed'] === 'string' && stats['installed'] !== '') installed = stats['installed'];
          } catch {
            // 统计行坏了不影响动作本身
          }
          finish();
          return;
        }
        if (line.startsWith('ERR|')) stderr += `${line.slice(4)}\n`;
      }
    };

    child.stdout?.on('data', (chunk: never) => {
      consume(String(chunk));
    });
    child.stderr?.on('data', (chunk: never) => {
      stderr += String(chunk);
    });
    child.on('error', (error: never) => {
      finish(`录制进程出错：${String(error)}`);
    });
    child.on('exit', () => {
      finish(
        settled
          ? undefined
          : `录制进程提前退出${stderr.trim().length > 0 ? `：${stderr.trim().split('\n').slice(-2).join(' / ').slice(0, 300)}` : ''}`,
      );
    });
  });
}

/**
 * 录制结果存储：内存 + LRU + TTL。
 *
 * 为什么不落盘：录制内容可能含敏感输入（开了 captureText 时），
 * 写盘会让"临时录制"变成"永久留存"。需要长期保存应由调用方自己导出。
 */
export class RecordingStore {
  readonly #items = new Map<string, { result: RecordingResult; expiresAt: number }>();
  readonly #limit: number;
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor(options: { limit?: number; ttlMs?: number; now?: () => number } = {}) {
    this.#limit = options.limit ?? 20;
    this.#ttlMs = options.ttlMs ?? 60 * 60 * 1000;
    this.#now = options.now ?? (() => Date.now());
  }

  add(result: RecordingResult): void {
    this.#purge();
    while (this.#items.size >= this.#limit) {
      const oldest = this.#items.keys().next();
      if (oldest.done === true) break;
      this.#items.delete(oldest.value);
    }
    this.#items.set(result.recordingId, { result, expiresAt: this.#now() + this.#ttlMs });
  }

  get(recordingId: string): RecordingResult | null {
    this.#purge();
    const hit = this.#items.get(recordingId);
    if (hit === undefined) return null;
    // 取用即视为活跃：刷新 TTL
    hit.expiresAt = this.#now() + this.#ttlMs;
    return hit.result;
  }

  list(): { recordingId: string; actionCount: number; elapsedMs: number; captureText: boolean; expiresAt: string }[] {
    this.#purge();
    return [...this.#items.values()].map((entry) => ({
      recordingId: entry.result.recordingId,
      actionCount: entry.result.actionCount,
      elapsedMs: entry.result.elapsedMs,
      captureText: entry.result.captureText,
      expiresAt: new Date(entry.expiresAt).toISOString(),
    }));
  }

  remove(recordingId: string): boolean {
    return this.#items.delete(recordingId);
  }

  #purge(): void {
    const now = this.#now();
    for (const [key, entry] of this.#items) {
      if (entry.expiresAt <= now) this.#items.delete(key);
    }
  }
}