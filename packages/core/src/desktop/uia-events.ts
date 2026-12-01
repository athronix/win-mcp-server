import { spawn as nodeSpawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * UIA 原生事件采集（CL-020）。
 *
 * 为什么单独一个进程：UIA 客户端事件要求线程上有**真正的 Windows 消息泵**。
 * 桥的主线程是 MTA 且不在跑消息循环，实测四种进程内方案全部拿不到回调。
 * 这里 spawn 一个 `pwsh -STA` 子进程跑 `Application.Run()`，事件通过
 * stdout 行协议回传。
 *
 * 与 `desktop.ui.watch` 的分工：
 *  - watch 适合"等到某条件成立"（异步、跨请求、可以等几十分钟）
 *  - 本能力适合"观察一段时间内发生了什么"（捕获存活几百毫秒的瞬态元素、
 *    看变化顺序、排查"点了为什么没反应"）—— 这是轮询**结构上做不到**的
 */
export interface UiaEvent {
  /** 相对订阅开始的毫秒数 */
  atMs: number;
  windowHandle: number;
  windowTitle: string;
  role: string;
  name: string;
  automationId: string;
  /** `structure:ChildAdded` / `structure:ChildRemoved` / `focus` / `property:Value` 等 */
  changeType: string;
  /** 属性事件的**新值**（`property:*` 才有意义），其余为空 */
  value: string;
  /**
   * 该事件没有元素语义（property 事件恒为 true）。
   *
   * 原因：property 回调线程不是消息泵线程，对它读 `element.Current.*` 遇到
   * 无响应窗口会永久挂住整条派发线程。所以 property 只带 changeType + value，
   * 没有 windowHandle/role/name —— 这也意味着 handle / roles / textContains
   * 过滤对它不生效，要筛只能用 `valueContains`。
   */
  noElement?: boolean;
}

export interface UiaEventBatch {
  events: UiaEvent[];
  /** UIA 推送过来的原始事件数（含被过滤/节流掉的） */
  hits: number;
  /** 实际回传的事件数 */
  pushed: number;
  /** 被 120ms 节流丢弃的重复数 */
  suppressed: number;
  errors: number;
  elapsedMs: number;
  /** 成功订阅的事件源：structure / focus */
  subscriptions: string[];
  /** 达到 maxEvents 提前截断 */
  truncated: boolean;
  /** 子进程不可用时的说明（此时 events 为空） */
  unavailableReason?: string;
}

export interface UiaEventProcessLike {
  pid?: number;
  kill(signal?: string): boolean;
  on(event: 'error' | 'exit' | 'close', listener: (...args: never[]) => void): void;
  stdout?: { on(event: 'data', listener: (chunk: never) => void): void } | null;
  stderr?: { on(event: 'data', listener: (chunk: never) => void): void } | null;
}

export type UiaEventSpawn = (
  command: string,
  args: readonly string[],
  options: Record<string, unknown>,
) => UiaEventProcessLike;

export interface CollectUiaEventsOptions {
  /** 观察时长，默认 3000ms（100..60000） */
  durationMs?: number;
  /** 只看这个窗口内的事件；0 = 全部（含跨进程） */
  handle?: number;
  /** 只看这些角色（button/textbox/window…） */
  roles?: readonly string[];
  /** 名称必须包含该子串（不区分大小写） */
  textContains?: string;
  /**
   * 属性值必须包含该子串（不区分大小写）。
   *
   * 这是筛选 property 事件的唯一手段：那类事件没有 name 可过滤。
   * 例：等进度条时传 `valueContains: "%"` 或 `"100"`。
   */
  valueContains?: string;
  /** 最多回传条数，默认 200 */
  maxEvents?: number;
  /**
   * 订阅哪些事件源，默认 structure + focus。
   *
   * `property` 是唯一能可靠捕获"进度条走到 100%"/"按钮从禁用变可用"的方式——
   * 这些变化不产生结构事件。代价是回调量大，建议配合 `roles` / `textContains` 收窄。
   */
  events?: readonly ('structure' | 'focus' | 'property')[];
  command?: string;
  scriptPath?: string;
  spawnImpl?: UiaEventSpawn;
}

function defaultScriptPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', 'ps', 'uia-event-agent.ps1');
}

function parseEventLine(line: string): UiaEvent | null {
  const raw = line.slice(4);
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      atMs: typeof parsed['atMs'] === 'number' ? parsed['atMs'] : 0,
      windowHandle: typeof parsed['windowHandle'] === 'number' ? parsed['windowHandle'] : 0,
      windowTitle: String(parsed['windowTitle'] ?? ''),
      role: String(parsed['role'] ?? 'generic'),
      name: String(parsed['name'] ?? ''),
      automationId: String(parsed['automationId'] ?? ''),
      changeType: String(parsed['changeType'] ?? 'unknown'),
      value: String(parsed['value'] ?? ''),
      ...(parsed['noElement'] === true ? { noElement: true } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * 订阅 UIA 事件 durationMs，返回这段时间内匹配的事件。
 *
 * 关键约束（实测）：
 *  - 必须 `-STA`：PowerShell 7 默认 MTA，MTA 线程上 UIA 事件不回调；
 *  - `waitForDebuggerOnStart` 之类的坑不存在，但进程启动 + Add-Type 编译约需 1.5-2.5s，
 *    所以 durationMs 太小时几乎全是启动开销 —— 低于 1s 的观察窗口基本没意义。
 */
export async function collectUiaEvents(options: CollectUiaEventsOptions = {}): Promise<UiaEventBatch> {
  const durationMs = Math.min(Math.max(options.durationMs ?? 3000, 100), 60_000);
  const maxEvents = Math.min(Math.max(options.maxEvents ?? 200, 1), 2_000);
  const handle = options.handle ?? 0;
  const roles = [...(options.roles ?? [])];
  const events = [...(options.events ?? ['structure', 'focus'])];

  const valueContains = (options.valueContains ?? '').toLowerCase();
  const scriptPath = options.scriptPath ?? defaultScriptPath();
  const command = options.command ?? 'pwsh';
  const spawnImpl = options.spawnImpl ?? (nodeSpawn as unknown as UiaEventSpawn);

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
    '-Handle',
    String(handle),
    '-RolesJson',
    JSON.stringify(roles),
    '-TextContains',
    options.textContains ?? '',
    '-MaxEvents',
    String(maxEvents),
    '-Events',
    events.join(','),
  ];

  const empty: UiaEventBatch = {
    events: [],
    hits: 0,
    pushed: 0,
    suppressed: 0,
    errors: 0,
    elapsedMs: 0,
    subscriptions: [],
    truncated: false,
  };

  // 进程启动 + Add-Type 编译 + 观察窗口，再多给 8 秒余量做兜底
  const hardTimeoutMs = durationMs + 8_000 + 5_000;

  return new Promise<UiaEventBatch>((resolve) => {
    let child: UiaEventProcessLike;
    try {
      child = spawnImpl(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      resolve({
        ...empty,
        unavailableReason: `无法启动事件监听进程：${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }

    const collected: UiaEvent[] = [];
    const subscriptions: string[] = [];
    let hits = 0;
    let pushed = 0;
    let suppressed = 0;
    let errors = 0;
    let elapsedMs = 0;
    let stderr = '';
    let buffer = '';
    let settled = false;

    const finish = (reason?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {
        // 已退出
      }
      resolve({
        events: collected,
        hits,
        pushed: pushed || collected.length,
        suppressed,
        errors,
        elapsedMs,
        subscriptions,
        truncated: collected.length >= maxEvents,
        ...(reason !== undefined ? { unavailableReason: reason } : {}),
      });
    };

    const timer = setTimeout(() => finish('观察窗口超时未收到 DONE（子进程可能卡住，已强制结束）'), hardTimeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    const consume = (chunk: string): void => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('READY|')) {
          for (const item of line.slice(6).split(',')) {
            if (item.trim().length > 0) subscriptions.push(item.trim());
          }
          continue;
        }
        if (line.startsWith('EVT|')) {
          const parsed = parseEventLine(line);
          if (parsed === null) continue;
          // property 事件没有 name 可过滤，只能按 value 筛
          if (valueContains.length > 0 && !parsed.value.toLowerCase().includes(valueContains)) continue;
          collected.push(parsed);
          continue;
        }
        if (line.startsWith('DONE|')) {
          try {
            const stats = JSON.parse(line.slice(5)) as Record<string, unknown>;
            hits = typeof stats['hits'] === 'number' ? stats['hits'] : hits;
            pushed = typeof stats['pushed'] === 'number' ? stats['pushed'] : pushed;
            suppressed = typeof stats['suppressed'] === 'number' ? stats['suppressed'] : suppressed;
            errors = typeof stats['errors'] === 'number' ? stats['errors'] : errors;
            elapsedMs = typeof stats['elapsedMs'] === 'number' ? stats['elapsedMs'] : elapsedMs;
          } catch {
            // 统计行坏了不影响事件本身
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
      finish(`监听进程出错：${String(error)}`);
    });
    child.on('exit', () => {
      // 没有 DONE 就退出：多半是 PowerShell 编译失败或 STA 不可用
      finish(
        settled
          ? undefined
          : `监听进程提前退出${stderr.trim().length > 0 ? `：${stderr.trim().split('\n').slice(-2).join(' / ').slice(0, 300)}` : ''}`,
      );
    });
  });
}