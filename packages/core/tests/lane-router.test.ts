import { describe, expect, it } from 'vitest';
import { BridgeLaneRouter, desktopLaneOf } from '../src/bridge/lane-router.js';
import type { BridgeInfo, BridgeStatus, PowerShellBridge } from '../src/bridge/bridge.js';

/** 假桥：记录被调用的 lane 与 op，按 delay 模拟慢调用 */
function fakeBridge(name: string, delayMs = 0) {
  const calls: { op: string; params: Record<string, unknown> }[] = [];
  let running = false;
  const info: BridgeInfo = { version: '7.6.0', edition: 'Core', elevated: false, pid: 1 } as BridgeInfo;
  const bridge = {
    name,
    calls,
    async start() {
      running = true;
      return info;
    },
    async stop() {
      running = false;
    },
    get status(): BridgeStatus {
      return { running, pending: 0, restarts: 0 } as BridgeStatus;
    },
    async call<T>(op: string, params: Record<string, unknown> = {}) {
      calls.push({ op, params });
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return { lane: name, op } as T;
    },
  };
  return bridge as unknown as PowerShellBridge & { name: string; calls: typeof calls };
}

describe('桥分道路由（CL-037）', () => {
  it('LAN-001 不同函数名路由到不同 lane，各自只收到自己的调用', async () => {
    const created: Record<string, ReturnType<typeof fakeBridge>> = {};
    const router = new BridgeLaneRouter({
      factory: () => {
        const name = `lane-${String(Object.keys(created).length)}`;
        const bridge = fakeBridge(name);
        created[name] = bridge;
        return bridge;
      },
      laneOf: (_op, params) => (String(params['function'] ?? '').startsWith('Get-Ui') ? 'uia' : 'main'),
    });
    await router.start();
    await router.call('module', { function: 'Get-UiTree' });
    await router.call('module', { function: 'Get-WindowList' });
    const byLane = Object.values(created).map((bridge) => bridge.calls.map((call) => call.params['function']));
    expect(byLane).toEqual([['Get-WindowList'], ['Get-UiTree']]);
  });

  it('LAN-002 慢 lane 不阻塞快 lane（并发时快调用先返回）', async () => {
    let index = 0;
    const router = new BridgeLaneRouter({
      factory: () => {
        index += 1;
        // 第一条（main）慢，第二条（uia）快 —— 验证"各走各的进程"
        return fakeBridge(`lane-${String(index)}`, index === 1 ? 250 : 20);
      },
      laneOf: (_op, params) => (String(params['function'] ?? '').startsWith('Get-Ui') ? 'uia' : 'main'),
    });
    await router.start();

    const order: string[] = [];
    const slow = router.call('module', { function: 'Get-WindowList' }).then(() => order.push('main'));
    const fast = router.call('module', { function: 'Get-UiTree' }).then(() => order.push('uia'));
    await Promise.all([slow, fast]);
    expect(order).toEqual(['uia', 'main']);
  });

  it('LAN-003 lane 懒启动：没调用过的 lane 不创建', async () => {
    let created = 0;
    const router = new BridgeLaneRouter({
      factory: () => {
        created += 1;
        return fakeBridge(`lane-${String(created)}`);
      },
      laneOf: () => 'main',
    });
    await router.start();
    expect(created).toBe(1);
    await router.call('module', {});
    expect(created).toBe(1);
  });

  it('LAN-004 status 汇总各 lane（running/restarts/pending 相加）', async () => {
    let index = 0;
    const router = new BridgeLaneRouter({
      factory: () => {
        index += 1;
        return fakeBridge(`lane-${String(index)}`);
      },
      laneOf: (_op, params) => (String(params['function'] ?? '') === 'slow' ? 'uia' : 'main'),
    });
    await router.start();
    await router.call('module', { function: 'slow' });
    const status = router.status;
    expect(status.running).toBe(true);
    expect(status.lanes.map((item) => item.lane).sort()).toEqual(['main', 'uia']);
    expect(status.lanes.every((item) => item.running)).toBe(true);
  });

  it('LAN-005 stop 会停掉所有已创建的 lane', async () => {
    const bridges: { stopCalls: number; stop: () => Promise<void> }[] = [];
    const router = new BridgeLaneRouter({
      factory: () => {
        const bridge = fakeBridge('x');
        const original = bridge.stop.bind(bridge);
        let stopCalls = 0;
        bridge.stop = async () => {
          stopCalls += 1;
          await original();
        };
        bridges.push({ get stopCalls() { return stopCalls; }, stop: bridge.stop });
        return bridge;
      },
      laneOf: (_op, params) => (String(params['function'] ?? '') === 'slow' ? 'uia' : 'main'),
    });
    await router.start();
    await router.call('module', { function: 'slow' });
    await router.stop();
    expect(bridges).toHaveLength(2);
    expect(bridges.every((item) => item.stopCalls === 1)).toBe(true);
  });

  it('LAN-006 桌面分道规则：UIA/输入走 uia，窗口/截图走 main', () => {
    expect(desktopLaneOf('module', { function: 'Get-UiTree' })).toBe('uia');
    expect(desktopLaneOf('module', { function: 'Invoke-UiAction' })).toBe('uia');
    expect(desktopLaneOf('module', { function: 'Send-UnicodeText' })).toBe('uia');
    expect(desktopLaneOf('module', { function: 'Get-WindowList' })).toBe('main');
    expect(desktopLaneOf('module', { function: 'Capture-Screen' })).toBe('main');
    expect(desktopLaneOf('module', { function: 'Get-ClipboardText' })).toBe('main');
    expect(desktopLaneOf('module', {})).toBe('main');
  });
});