/**
 * 桥的分道（lane）路由（CL-037 / IP-3）
 *
 * 问题：`ps-bridge.ps1` 是**单 runspace 串行**。同一个 server 进程里，一个 3 秒的 UIA
 * 查询会把紧随其后的服务查询一起堵住 —— 因为它们排在同一个桥里。
 *
 * 修法：给桥分道。慢且不可预测的调用（UIA / 输入注入）走独立 pwsh 进程，
 * 其余走主道。路由按"函数名"判定，因为 Node 侧调用形态统一是
 * `call('module', { module, function, args })`，函数名是最可靠的分类依据。
 *
 * 刻意不做的事：
 * - 不做队列/优先级（会让"哪个先返回"变得不可预测，排障更难）
 * - 不预启动所有 lane（懒启动，只有真的用到 UIA 才付第二个 pwsh 的代价）
 */
import type { BridgeInfo, BridgeStatus, PowerShellBridge } from './bridge.js';

export interface LaneRouterOptions {
  /** 造桥的工厂（每个 lane 一份，互不共享状态） */
  factory: () => PowerShellBridge;
  /** 按调用内容决定走哪条道 */
  laneOf: (op: string, params: Record<string, unknown>) => string;
  /** 默认道名（未命中任何规则时） */
  defaultLane?: string;
  onDiagnostic?: (lane: string, line: string) => void;
}

export interface LaneStatus {
  lane: string;
  running: boolean;
  pending: number;
  restarts: number;
}

export class BridgeLaneRouter {
  readonly #lanes = new Map<string, PowerShellBridge>();
  readonly #factory: () => PowerShellBridge;
  readonly #laneOf: (op: string, params: Record<string, unknown>) => string;
  readonly #defaultLane: string;
  readonly #onDiagnostic: ((lane: string, line: string) => void) | undefined;
  #started = false;

  constructor(options: LaneRouterOptions) {
    this.#factory = options.factory;
    this.#laneOf = options.laneOf;
    this.#defaultLane = options.defaultLane ?? 'main';
    this.#onDiagnostic = options.onDiagnostic;
  }

  /** 当前已创建的 lane（含未启动的） */
  get lanes(): string[] {
    return [...this.#lanes.keys()];
  }

  #bridgeFor(lane: string): PowerShellBridge {
    const existing = this.#lanes.get(lane);
    if (existing !== undefined) return existing;
    // 诊断回调由 factory 在构造时挂上（每份桥各自的 stderr），这里只负责缓存
    const created = this.#factory();
    this.#lanes.set(lane, created);
    return created;
  }

  /** 启动默认道（其余懒启动）；返回默认道的信息，供启动日志使用 */
  async start(): Promise<BridgeInfo> {
    const main = this.#bridgeFor(this.#defaultLane);
    this.#started = true;
    const info = await main.start();
    if (this.#onDiagnostic !== undefined) this.#onDiagnostic(this.#defaultLane, `pwsh ${info.version}`);
    return info;
  }

  /** 按调用内容路由；目标道首次使用时会自动起桥 */
  async call<T = unknown>(op: string, params: Record<string, unknown> = {}, opts: { timeoutMs?: number } = {}): Promise<T> {
    const lane = this.#laneOf(op, params);
    const bridge = this.#bridgeFor(lane);
    if (!bridge.status.running) {
      const info = await bridge.start();
      this.#onDiagnostic?.(lane, `lane ready (pwsh ${info.version})`);
    }
    return bridge.call<T>(op, params, opts);
  }

  get status(): BridgeStatus & { lanes: LaneStatus[] } {
    const lanes: LaneStatus[] = [...this.#lanes.entries()].map(([lane, bridge]) => ({
      lane,
      running: bridge.status.running,
      pending: bridge.status.pending,
      restarts: bridge.status.restarts,
    }));
    const running = lanes.some((item) => item.running);
    const restarts = lanes.reduce((sum, item) => sum + item.restarts, 0);
    const pending = lanes.reduce((sum, item) => sum + item.pending, 0);
    const main = this.#lanes.get(this.#defaultLane)?.status;
    return {
      running,
      ...(main?.info !== undefined ? { info: main.info } : {}),
      pending,
      restarts,
      lanes,
    } as BridgeStatus & { lanes: LaneStatus[] };
  }

  async stop(): Promise<void> {
    this.#started = false;
    await Promise.all([...this.#lanes.values()].map((bridge) => bridge.stop().catch(() => undefined)));
  }

  /** 重启所有已创建的 lane（桥自愈用） */
  async restart(): Promise<void> {
    await Promise.all([...this.#lanes.values()].map((bridge) => bridge.stop().catch(() => undefined)));
    if (this.#started) await this.start();
  }
}

/** 桌面域的分道规则：UIA / 输入注入走独立道（它们慢且不可预测） */
// 只把直接操纵界面且可能很慢的放 uia 道：UIA 查询/动作 + 键鼠注入。
// 窗口枚举、截图、剪贴板都很快，留在主道（多一条道就多一份进程开销）。
export const DESKTOP_UIA_PATTERN = /^(Get-Ui|Invoke-Ui|Find-Ui|Wait-Ui|Set-Ui|Send-)/;

export function desktopLaneOf(_op: string, params: Record<string, unknown>): string {
  const fn = typeof params['function'] === 'string' ? params['function'] : '';
  return DESKTOP_UIA_PATTERN.test(fn) ? 'uia' : 'main';
}