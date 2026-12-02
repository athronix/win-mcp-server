import { describe, expect, it, vi } from 'vitest';
import { CdpRuntime } from '../src/browser/runtime.js';
import {
  CdpClient,
  CdpError,
  targetIdOf,
  swapLoopbackHost,
  type CdpTarget,
  type WebSocketLike,
} from '../src/browser/cdp.js';
import { PageController, formatBrowserRef, parseBrowserRef, pickPageTarget } from '../src/browser/page.js';

/** 假 WebSocket：记录发出的帧，可主动推消息 */
class FakeSocket implements WebSocketLike {
  sent: string[] = [];
  closed = false;
  #handlers = new Map<string, ((payload: never) => void)[]>();

  addEventListener(event: 'open' | 'message' | 'close' | 'error', listener: (payload: never) => void): void {
    const list = this.#handlers.get(event) ?? [];
    list.push(listener);
    this.#handlers.set(event, list);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    for (const listener of this.#handlers.get('close') ?? []) listener(undefined as never);
  }

  emit(event: 'open' | 'message' | 'close' | 'error', payload?: unknown): void {
    for (const listener of this.#handlers.get(event) ?? []) listener(payload as never);
  }

  reply(payload: Record<string, unknown>): void {
    this.emit('message', { data: JSON.stringify(payload) });
  }

  lastFrame(): Record<string, unknown> {
    const frame = this.sent[this.sent.length - 1];
    return JSON.parse(frame ?? '{}') as Record<string, unknown>;
  }
}

describe('CDP 协议客户端', () => {
  it('CDP-001 请求带自增 id，响应按 id 匹配', async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    const pending = client.send('Runtime.evaluate', { expression: '1+1' });
    const frame = socket.lastFrame();
    expect(frame['method']).toBe('Runtime.evaluate');
    expect(typeof frame['id']).toBe('number');
    socket.reply({ id: frame['id'], result: { result: { value: 2 } } });
    await expect(pending).resolves.toEqual({ result: { value: 2 } });
  });

  it('CDP-002 sessionId 透传到帧里（flatten 模式）', async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    const pending = client.send('Page.navigate', { url: 'about:blank' }, { sessionId: 'S1' });
    expect(socket.lastFrame()['sessionId']).toBe('S1');
    socket.reply({ id: socket.lastFrame()['id'], result: {} });
    await pending;
  });

  it('CDP-003 CDP 错误码映射到 CdpError 并保留方法名', async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    const pending = client.send('Target.attachToTarget', {});
    socket.reply({ id: socket.lastFrame()['id'], error: { code: -32602, message: 'Invalid parameters' } });
    await expect(pending).rejects.toMatchObject({
      code: 'CDP_-32602',
      message: expect.stringContaining('Target.attachToTarget'),
    });
  });

  it('CDP-004 事件按 method 分发，sessionId 一并给到监听器', async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    const seen: unknown[] = [];
    client.on('Page.loadEventFired', (params, sessionId) => seen.push({ params, sessionId }));
    socket.emit('message', { data: JSON.stringify({ method: 'Page.loadEventFired', params: { timestamp: 1 }, sessionId: 'S1' }) });
    expect(seen).toEqual([{ params: { timestamp: 1 }, sessionId: 'S1' }]);
  });

  it('CDP-005 连接关闭时未完成调用全部 reject', async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    const pending = client.send('Page.enable', {});
    socket.close();
    await expect(pending).rejects.toMatchObject({ code: 'CDP_CLOSED' });
    expect(client.closed).toBe(true);
  });

  it('CDP-006 关闭后再发送直接拒绝', async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    client.close();
    await expect(client.send('Page.enable')).rejects.toMatchObject({ code: 'CDP_CLOSED' });
  });

  it('CDP-007 超时抛 CDP_TIMEOUT', async () => {
    vi.useFakeTimers();
    try {
      const socket = new FakeSocket();
      const client = new CdpClient(socket, 100);
      const pending = client.send('Page.enable');
      const assertion = expect(pending).rejects.toMatchObject({ code: 'CDP_TIMEOUT' });
      await vi.advanceTimersByTimeAsync(150);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('CDP-008 非法 JSON 帧被静默丢弃，不影响后续响应', async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    socket.emit('message', { data: 'not json' });
    const pending = client.send('Page.enable');
    socket.reply({ id: socket.lastFrame()['id'], result: { ok: true } });
    await expect(pending).resolves.toEqual({ ok: true });
  });
});

describe('CDP target 与回环主机', () => {
  it('CDP-009 targetIdOf 兼容 /json/list 的 id 与 Target.getTargets 的 targetId', () => {
    expect(targetIdOf({ id: 'A', type: 'page', title: '', url: '' })).toBe('A');
    expect(targetIdOf({ targetId: 'B', type: 'page', title: '', url: '' })).toBe('B');
    expect(targetIdOf({ type: 'page', title: '', url: '' })).toBe('');
  });

  it('CDP-010 pickPageTarget 跳过非 page 类型', () => {
    const targets: CdpTarget[] = [
      { targetId: '1', type: 'service_worker', title: '', url: '' },
      { targetId: '2', type: 'page', title: 't', url: 'u' },
    ];
    expect(targetIdOf(pickPageTarget(targets)!)).toBe('2');
    expect(pickPageTarget([{ targetId: '1', type: 'browser', title: '', url: '' }])).toBeNull();
  });

  it('CDP-011 回环主机名可互换（TUN 与 ::1 差异的兜底）', () => {
    expect(swapLoopbackHost('ws://127.0.0.1:9/x')).toBe('ws://localhost:9/x');
    expect(swapLoopbackHost('ws://localhost:9/x')).toBe('ws://127.0.0.1:9/x');
    expect(swapLoopbackHost('ws://example.com:9/x')).toBe('ws://example.com:9/x');
  });
});

describe('页面控制器（假客户端）', () => {
  function makeClient(responses: Record<string, unknown>): CdpClient {
    const stub = {
      send: vi.fn(async (method: string) => responses[method]),
      on: vi.fn(),
      closed: false,
    };
    return stub as unknown as CdpClient;
  }

  it('CDP-012 attach 后开启 Page/Runtime 域', async () => {
    const send = vi.fn(async (method: string) => (method === 'Target.attachToTarget' ? { sessionId: 'S1' } : {}));
    const client = { send, on: vi.fn(), closed: false } as unknown as CdpClient;
    const page = await PageController.attach(client, 'T1');
    expect(page.sessionId).toBe('S1');
    expect(send.mock.calls.map((call) => call[0])).toEqual([
      'Target.attachToTarget',
      'Page.enable',
      'Runtime.enable',
      // CL-019：page session 上开 autoAttach，跨站 iframe 才会以独立 target 冒出来
      'Target.setAutoAttach',
    ]);
  });

  it('CDP-013 snapshot 把页内下标包装成 @b<N>:e<M>', async () => {
    const client = makeClient({
      'Target.attachToTarget': { sessionId: 'S1' },
      'Runtime.evaluate': {
        result: {
          value: {
            nodes: [
              { ref: 0, role: 'button', name: 'OK', depth: 0, states: [], actions: ['click'], value: '', bounds: null, tag: 'button', id: '' },
            ],
            truncated: false,
            url: 'https://example.com',
            title: 'Example',
          },
        },
      },
    });
    const page = await PageController.attach(client, 'T1');
    const snapshot = await page.snapshot();
    expect(snapshot.nodes[0]?.ref).toBe(formatBrowserRef(1, 0));
    expect(snapshot.url).toBe('https://example.com');
  });

  it('CDP-014 跨快照 ref 直接 STALE_REF（不会照着旧下标乱点）', async () => {
    const client = makeClient({
      'Target.attachToTarget': { sessionId: 'S1' },
      'Runtime.evaluate': {
        result: { value: { nodes: [], truncated: false, url: 'https://a', title: 'a' } },
      },
    });
    const page = await PageController.attach(client, 'T1');
    await page.snapshot();
    await page.snapshot();
    await expect(page.act(formatBrowserRef(1, 0), 'click')).rejects.toMatchObject({ code: 'STALE_REF' });
  });

  it('CDP-015 裸 ref 被拒为 INVALID_PARAMS', async () => {
    const client = makeClient({ 'Target.attachToTarget': { sessionId: 'S1' } });
    const page = await PageController.attach(client, 'T1');
    await page.snapshot();
    await expect(page.act('@e0', 'click')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('CDP-016 元素已从 DOM 移除 → STALE_REF', async () => {
    const send = vi.fn(async (method: string) => {
      if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
      if (method === 'Runtime.evaluate') return { result: { value: { ok: false, reason: 'detached' } } };
      return {};
    });
    const page = await PageController.attach({ send, on: vi.fn(), closed: false } as unknown as CdpClient, 'T1');
    await page.snapshot();
    await expect(page.act(formatBrowserRef(1, 0), 'click')).rejects.toMatchObject({ code: 'STALE_REF' });
  });

  it('CDP-017 动作前断言失败 → GUARD_ASSERTION_FAILED，且不执行动作', async () => {
    const calls: string[] = [];
    let evaluateCount = 0;
    const send = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
      if (method === 'Runtime.evaluate') {
        evaluateCount += 1;
        const expression = String(params['expression'] ?? '');
        calls.push(expression.slice(0, 80));
        if (expression.includes('const conditions')) {
          return { result: { value: { ok: false, failures: ['e1: 文本不含 "x"'] } } };
        }
        if (expression.includes('__wmcGen')) {
          return {
            result: {
              value: {
                nodes: [
                  { ref: 0, role: 'button', name: 'A', depth: 0, states: [], actions: ['click'], value: '', bounds: null, tag: 'button', id: 'a' },
                  { ref: 1, role: 'text', name: 'B', depth: 0, states: [], actions: [], value: '', bounds: null, tag: 'span', id: 'b' },
                ],
                truncated: false,
                url: 'u',
                title: 't',
              },
            },
          };
        }
        return { result: { value: { ok: true, nodes: [], url: 'u', title: 't' } } };
      }
      return {};
    });
    const page = await PageController.attach({ send, on: vi.fn(), closed: false } as unknown as CdpClient, 'T1');
    await page.snapshot();
    const before = evaluateCount;
    await expect(
      page.act(formatBrowserRef(1, 0), 'click', { expect: [{ ref: formatBrowserRef(1, 1), text: 'x' }] }),
    ).rejects.toMatchObject({ code: 'GUARD_ASSERTION_FAILED' });
    // 断言脚本执行后立即失败，不应再跑解析/动作脚本
    expect(evaluateCount - before).toBe(1);
    expect(calls.some((call) => call.includes('const conditions'))).toBe(true);
  });

  it('CDP-018b wait 把条件编进页内脚本，并在超时时返回 matched=false', async () => {
    const expressions: string[] = [];
    const send = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
      if (method === 'Runtime.evaluate') {
        const expression = String(params['expression'] ?? '');
        expressions.push(expression);
        if (expression.includes('const deadline')) {
          return { result: { value: { matched: false, waitedMs: 900, reason: 'timeout' } } };
        }
        return { result: { value: { nodes: [], truncated: false, url: 'u', title: 't' } } };
      }
      return {};
    });
    const page = await PageController.attach({ send, on: vi.fn(), closed: false } as unknown as CdpClient, 'T1');
    const result = await page.wait({ selector: '#result', text: '已完成', timeoutMs: 900, pollMs: 100 });
    expect(result).toMatchObject({ matched: false, reason: 'timeout' });
    const script = expressions.find((item) => item.includes('const deadline')) ?? '';
    expect(script).toContain('#result');
    expect(script).toContain('已完成');
    expect(script).toContain('900');
  });

  it('CDP-019c wait 缺少全部条件 → INVALID_PARAMS（不白等 10 秒）', async () => {
    const client = makeClient({ 'Target.attachToTarget': { sessionId: 'S1' } });
    const page = await PageController.attach(client, 'T1');
    await expect(page.wait({})).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('CDP-020 expect 里的 ref 属于旧快照 → STALE_REF', async () => {
    const client = makeClient({ 'Target.attachToTarget': { sessionId: 'S1' } });
    const page = await PageController.attach(client, 'T1');
    await page.snapshot();
    await expect(
      page.act(formatBrowserRef(1, 0), 'click', { expect: [{ ref: formatBrowserRef(9, 0), exists: true }] }),
    ).rejects.toMatchObject({ code: 'STALE_REF' });
  });
});

describe('浏览器 ref 解析', () => {
  it('CDP-021 @b<N>:e<M> 解析与格式化互逆', () => {
    expect(parseBrowserRef(formatBrowserRef(4, 7))).toEqual({ snapshotId: 4, index: 7 });
  });

  it('CDP-022 其它形式一律 null', () => {
    for (const value of ['@e1', '@b1', 'b1:e1', '@s1:e0', '', '@b1:eX']) {
      expect(parseBrowserRef(value)).toBeNull();
    }
  });

  it('CDP-023 CdpError 保留可读错误码', () => {
    const error = new CdpError('STALE_REF', '旧快照');
    expect(error.code).toBe('STALE_REF');
    expect(error.name).toBe('CdpError');
  });
});

describe('attach 到已有调试端口', () => {
  it('CDP-024 端口不可达 → PROVIDER_UNAVAILABLE 且提示排查方向', async () => {
    const runtime = new CdpRuntime({ connectTimeoutMs: 1_000 });
    await expect(runtime.attach(9)).rejects.toMatchObject({
      code: 'CDP_UNAVAILABLE',
      message: expect.stringContaining('--remote-debugging-port=9'),
    });
  });
});

describe('动作前置检查（遮挡/可见/禁用）', () => {
  function makePage(actResult: unknown) {
    const expressions: string[] = [];
    const send = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
      if (method === 'Runtime.evaluate') {
        const expression = String(params['expression'] ?? '');
        expressions.push(expression);
        if (expression.includes('const declared')) return { result: { value: actResult } };
        if (expression.includes('__wmcGen')) {
          return {
            result: {
              value: {
                nodes: [
                  { ref: 0, role: 'button', name: 'Covered', depth: 0, states: [], actions: ['click'], value: '', bounds: null, tag: 'button', id: 'covered' },
                ],
                truncated: false,
                url: 'u',
                title: 't',
              },
            },
          };
        }
        if (expression.includes('__wmcRefs')) {
          return { result: { value: { ok: true, tag: 'button', text: 'OK' } } };
        }
        return { result: { value: { nodes: [], truncated: false, url: 'u', title: 't' } } };
      }
      return {};
    });
    const client = { send, on: vi.fn(), closed: false } as unknown as CdpClient;
    return { PageController, client, expressions };
  }

  it('CDP-025 点击被覆盖 → OCCLUDED，错误消息给出遮挡元素与两种出路', async () => {
    const { client } = makePage({ ok: false, reason: 'occluded', occluder: 'div#overlay' });
    const page = await PageController.attach(client, 'T1');
    await page.snapshot();
    await expect(page.act(formatBrowserRef(1, 0), 'click')).rejects.toMatchObject({
      code: 'OCCLUDED',
      message: expect.stringContaining('div#overlay'),
    });
  });

  it('CDP-026 force=true 跳过检查（脚本里 force 常量变 true）', async () => {
    const { client, expressions } = makePage({ ok: true, via: 'element.click' });
    const page = await PageController.attach(client, 'T1');
    await page.snapshot();
    await page.act(formatBrowserRef(1, 0), 'click', { force: true });
    const script = expressions.find((item) => item.includes('const declared')) ?? '';
    expect(script).toContain('const force = true');
    expect(script).toContain('elementFromPoint');
  });

  it('CDP-027 hidden / disabled 映射为 INVALID_PARAMS（不是 OCCLUDED）', async () => {
    for (const reason of ['hidden', 'disabled']) {
      const { client } = makePage({ ok: false, reason, message: '不可操作' });
      const page = await PageController.attach(client, 'T1');
      await page.snapshot();
      await expect(page.act(formatBrowserRef(1, 0), 'click')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
  });

  it('CDP-028 快照披露跨域 iframe 数量', async () => {
    const send = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
      if (method === 'Runtime.evaluate') {
        return {
          result: { value: { nodes: [], truncated: false, blockedFrames: 2, url: 'https://a', title: 'a' } },
        };
      }
      return {};
    });
    const page = await PageController.attach({ send, on: vi.fn(), closed: false } as unknown as CdpClient, 'T1');
    const snapshot = await page.snapshot();
    expect(snapshot.blockedFrames).toBe(2);
  });
});
