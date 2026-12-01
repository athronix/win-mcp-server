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
  kind: 'click' | 'wheel' | 'key' | 'type';
  x?: number;
  y?: number;
  button?: 'left' | 'right';
  delta?: number;
  vk?: number;
  shift?: boolean;
  /** kind=type 时是聚合后的文本 */
  text?: string;
  target?: RecordedTarget | null;
  /** 动作发生时鼠标所在的顶层窗口（target 为 null 时也有） */
  windowHandle?: number;
  windowTitle?: string;
  /** 后台线程反查元素语义花的毫秒数（不影响用户输入） */
  resolveMs?: number;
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
  command?: string;
  scriptPath?: string;
  spawnImpl?: RecorderSpawn;
}

function defaultScriptPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', 'ps', 'uia-record-agent.ps1');
}

/** 连续字符聚合的断点：超过这个间隔就当成新的输入 */
const TYPE_GAP_MS = 1500;

/**
 * 把原始钩子事件折叠成可重放的动作。
 *
 * 为什么聚合：逐字符记录一次点击会得到"按下 a、按下 b、按下 c"三条，
 * 重放时逐个发按键既慢又容易丢焦点。折叠成 `type { text: "abc" }` 更贴近意图。
 */
export function foldActions(raw: readonly RawAction[], captureText: boolean): RecordedAction[] {
  const out: RecordedAction[] = [];
  let pending: { atMs: number; chars: string[] } | null = null;

  const flush = (): void => {
    if (pending === null) return;
    out.push({ atMs: pending.atMs, kind: 'type', text: pending.chars.join('') });
    pending = null;
  };

  for (const item of raw) {
    if (item.kind === 'key') {
      const char = item.char ?? '';
      if (!captureText || char.length === 0) {
        // 没开文本捕获，或这是特殊键（Enter/Tab/方向键）：单独记一个按键
        flush();
        out.push({
          atMs: item.atMs,
          kind: 'key',
          ...(typeof item.vk === 'number' ? { vk: item.vk } : {}),
          ...(item.shift === true ? { shift: true } : {}),
        });
        continue;
      }
      if (pending !== null && item.atMs - pending.atMs > TYPE_GAP_MS) flush();
      if (pending === null) pending = { atMs: item.atMs, chars: [] };
      pending.chars.push(char);
      // 更新"最后活动时间"用于判断断点
      pending.atMs = pending.atMs;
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
  return out;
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

    const finish = (reason?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {
        // 已退出
      }
      void resolveChain.then(() => {
        const actions = foldActions(raw, captureText);
        resolve({
          ...empty,
          actions,
          actionCount: actions.length,
          rawCount: raw.length,
          dropped,
          elapsedMs,
          resolveCalls: resolveCount,
          resolveAvgMs: resolveCount > 0 ? Math.round(resolveAvgMs / resolveCount) : 0,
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