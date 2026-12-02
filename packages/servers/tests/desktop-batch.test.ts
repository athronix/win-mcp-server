import { describe, expect, it, vi } from 'vitest';
import type { PowerShellBridge } from '@win-mcp/core';
import { desktopCapabilities } from '../src/desktop/capabilities.js';

// 测试里既不要弹同意对话框，也不要画琥珀边框
process.env['WIN_MCP_DESKTOP_CONSENT_SECONDS'] = '0';
process.env['WIN_MCP_DESKTOP_INDICATOR'] = '0';

/** 假桥：按函数名返回预置结果（数组按调用顺序消费） */
function fakeBridge(responses: Record<string, unknown[] | unknown>) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const counters = new Map<string, number>();

  const bridge = {
    call: vi.fn(async (_op: string, payload: { function: string; args: Record<string, unknown> }) => {
      if (payload.function === 'Get-ControlState') {
        return { policy: 'balanced', idleMs: 600000, interactive: true, foreground: null };
      }
      calls.push({ fn: payload.function, args: payload.args });
      const value = responses[payload.function];
      if (value === undefined) throw new Error(`unexpected ${payload.function}`);
      if (Array.isArray(value)) {
        const index = counters.get(payload.function) ?? 0;
        counters.set(payload.function, index + 1);
        const item = value[Math.min(index, value.length - 1)];
        if (item instanceof Error) throw item;
        return item;
      }
      if (value instanceof Error) throw value;
      return value;
    }),
  } as unknown as PowerShellBridge;
  return { bridge, calls };
}

function handlerOf(specs: ReturnType<typeof desktopCapabilities>, id: string) {
  const spec = specs.find((item) => item.id === id);
  if (spec?.handler === undefined) throw new Error(`missing ${id}`);
  return spec.handler;
}

const L2 = { traceId: 't', risk: 'L2' as const };

describe('desktop.ui.batch', () => {
  it('DBT-001 顺序执行多步并汇总 totals', async () => {
    const { bridge, calls } = fakeBridge({
      'Invoke-UiAction': [{ ref: '@s1:e0', via: 'invoke-pattern' }, { ref: '@s1:e1', via: 'value-pattern' }],
      'Send-UiInput': { action: 'press', sent: true },
    });
    const specs = desktopCapabilities(bridge);
    const out = (await handlerOf(specs, 'desktop.ui.batch')(
      {
        steps: [
          { kind: 'act', ref: '@s1:e0', action: 'click' },
          { kind: 'input', action: 'press', chord: 'Ctrl+A' },
          { kind: 'act', ref: '@s1:e1', action: 'setValue', text: 'x' },
        ],
      },
      L2,
    )) as { data: { totals: { executed: number; failed: number; stopped: boolean }; results: { ok: boolean }[] }; effectState: string };

    expect(out.data.totals).toMatchObject({ executed: 3, failed: 0, stopped: false });
    expect(out.data.results.every((item) => item.ok)).toBe(true);
    expect(out.effectState).toBe('committed');
    expect(calls.map((c) => c.fn)).toEqual(['Invoke-UiAction', 'Send-UiInput', 'Invoke-UiAction']);
  });

  it('DBT-002 stopOnError=true（默认）首步失败即停', async () => {
    const error = Object.assign(new Error('STALE_REF: 元素已消失'), { code: 'STALE_REF' });
    const { bridge, calls } = fakeBridge({
      'Invoke-UiAction': [error, { ref: '@s1:e1', via: 'invoke-pattern' }],
    });
    const specs = desktopCapabilities(bridge);
    const out = (await handlerOf(specs, 'desktop.ui.batch')(
      {
        steps: [
          { kind: 'act', ref: '@s1:e0', action: 'click' },
          { kind: 'act', ref: '@s1:e1', action: 'click' },
        ],
      },
      L2,
    )) as { data: { totals: { executed: number; failed: number; stopped: boolean }; results: { code?: string }[] }; effectState: string; warnings?: string[] };

    expect(out.data.totals).toMatchObject({ executed: 1, failed: 1, stopped: true });
    expect(out.data.results[0]?.code).toBe('STALE_REF');
    expect(out.effectState).toBe('unknown');
    expect(out.warnings?.[0]).toContain('先快照确认');
    expect(calls).toHaveLength(1);
  });

  it('DBT-003 stopOnError=false 继续执行后续步骤', async () => {
    const error = Object.assign(new Error('STALE_REF: 元素已消失'), { code: 'STALE_REF' });
    const { bridge, calls } = fakeBridge({
      'Invoke-UiAction': [error, { ref: '@s1:e1', via: 'invoke-pattern' }],
    });
    const specs = desktopCapabilities(bridge);
    const out = (await handlerOf(specs, 'desktop.ui.batch')(
      {
        stopOnError: false,
        steps: [
          { kind: 'act', ref: '@s1:e0', action: 'click' },
          { kind: 'act', ref: '@s1:e1', action: 'click' },
        ],
      },
      L2,
    )) as { data: { totals: { executed: number; failed: number; stopped: boolean } } };

    expect(out.data.totals).toMatchObject({ executed: 2, failed: 1, stopped: false });
    expect(calls).toHaveLength(2);
  });

  it('DBT-004 未知 kind 记为失败并给出错误码', async () => {
    const { bridge } = fakeBridge({});
    const specs = desktopCapabilities(bridge);
    const out = (await handlerOf(specs, 'desktop.ui.batch')(
      { steps: [{ kind: 'teleport' }] },
      L2,
    )) as { data: { results: { code?: string }[] } };
    expect(out.data.results[0]?.code).toBe('INVALID_PARAMS');
  });

  it('DBT-005 wait 步骤返回命中的 ref；snapshot 步骤返回 snapshotId', async () => {
    const { bridge } = fakeBridge({
      'Wait-UiCondition': { matched: true, ref: '@s2:e3', waitedMs: 12, polls: 1 },
      'Get-UiTree': { snapshotId: 2, nodeCount: 40 },
    });
    const specs = desktopCapabilities(bridge);
    const out = (await handlerOf(specs, 'desktop.ui.batch')(
      {
        steps: [
          { kind: 'wait', text: 'OK', timeoutMs: 2000 },
          { kind: 'snapshot', maxNodes: 100 },
        ],
      },
      L2,
    )) as { data: { results: { ref?: string; snapshotId?: number }[] } };

    expect(out.data.results[0]?.ref).toBe('@s2:e3');
    expect(out.data.results[1]?.snapshotId).toBe(2);
  });
});