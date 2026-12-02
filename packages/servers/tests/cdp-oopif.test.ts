import { describe, expect, it, vi } from 'vitest';
import { PageController, formatBrowserRef } from '../src/browser/page.js';
import type { CdpClient } from '../src/browser/cdp.js';

/**
 * 跨站 iframe（OOPIF）测试用的假 CDP 客户端。
 *
 * 关键点：真实环境里 OOPIF 是通过 `Target.attachedToTarget` 事件"冒"出来的，
 * 而事件带两个 session 语义完全不同的字段：
 *   - 事件参数里的 `sessionId`   = **新 target** 的 session
 *   - 回调第二个参数             = **事件来源** session（哪个 session 收到了它）
 * 搞混这两个就会把别的 tab 的 iframe 也接管进来，所以测试要专门固定这一点。
 */
class FakeCdp {
  readonly sent: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  readonly #listeners = new Map<string, ((params: Record<string, unknown>, sessionId?: string) => void)[]>();
  #evaluate: (sessionId: string, expression: string) => unknown;

  constructor(evaluate: (sessionId: string, expression: string) => unknown) {
    this.#evaluate = evaluate;
  }

  on(method: string, listener: (params: Record<string, unknown>, sessionId?: string) => void): void {
    const list = this.#listeners.get(method) ?? [];
    list.push(listener);
    this.#listeners.set(method, list);
  }

  emit(method: string, params: Record<string, unknown>, fromSessionId?: string): void {
    for (const listener of this.#listeners.get(method) ?? []) listener(params, fromSessionId);
  }

  async send(method: string, params: Record<string, unknown> = {}, options: { sessionId?: string } = {}): Promise<unknown> {
    this.sent.push({ method, params, ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}) });
    if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
    if (method === 'Target.setAutoAttach') return {};
    if (method === 'Target.getTargets') return { targetInfos: [{ type: 'page', targetId: 'T1' }] };
    if (method === 'Page.getFrameTree') {
      return {
        frameTree: {
          frame: { id: 'MAIN', url: 'http://a/', securityOrigin: 'http://a' },
          childFrames: [],
        },
      };
    }
    if (method === 'Runtime.evaluate') {
      return { result: { value: this.#evaluate(options.sessionId ?? '', String(params['expression'] ?? '')) } };
    }
    return {};
  }

  asClient(): CdpClient {
    return this as unknown as CdpClient;
  }
}

const node = (ref: number, name: string) => ({
  ref,
  role: 'button',
  name,
  depth: 0,
  states: [],
  actions: ['click'],
  value: '',
  bounds: null,
  tag: 'button',
  id: name,
});

describe('跨站 iframe（OOPIF）', () => {
  it('OOP-001 只在 page session 上开 autoAttach，且带 flatten', async () => {
    const fake = new FakeCdp(() => ({}));
    await PageController.attach(fake.asClient(), 'T1');
    const auto = fake.sent.find((item) => item.method === 'Target.setAutoAttach');
    expect(auto).toBeDefined();
    expect(auto?.sessionId).toBe('S1');
    expect(auto?.params).toMatchObject({ autoAttach: true, flatten: true });
  });

  it('OOP-002 attachedToTarget 合并进快照，节点带 frame 标注', async () => {
    const fake = new FakeCdp((sessionId, expression) => {
      if (!expression.includes('__wmcGen')) return {};
      return sessionId === 'S1'
        ? { nodes: [node(0, 'outer')], truncated: false, blockedFrames: 1, url: 'http://a/', title: 'A' }
        : { nodes: [node(0, 'inner')], truncated: false, blockedFrames: 0, url: 'http://b/', title: 'B' };
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    // 模拟 page session 收到子 target（第 3 个参数才是"来源"）
    fake.emit(
      'Target.attachedToTarget',
      { sessionId: 'OOPIF1', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } },
      'S1',
    );

    const snap = await page.snapshot({ maxNodes: 100 });
    expect(snap.nodeCount).toBe(2);
    expect(snap.oopifFrames).toBe(1);
    // 跨域那一个已经由 OOPIF 接管，不该再算 blocked
    expect(snap.blockedFrames).toBe(0);
    expect(snap.nodes[1]?.name).toBe('inner');
    expect(snap.nodes[1]?.frame).toBe('FRAME_B');
    expect(snap.nodes[0]?.frame).toBe('');
  });

  it('OOP-003 别的 tab 的 iframe 事件不接管', async () => {
    const fake = new FakeCdp((sessionId, expression) =>
      !expression.includes('__wmcGen')
        ? {}
        : sessionId === 'S1'
          ? { nodes: [node(0, 'outer')], truncated: false, blockedFrames: 0, url: 'u', title: 't' }
          : { nodes: [node(0, 'foreign')], truncated: false, blockedFrames: 0, url: 'u2', title: 't2' },
    );
    const page = await PageController.attach(fake.asClient(), 'T1');
    // 来源 session 是 S2（另一个 tab），必须忽略
    fake.emit(
      'Target.attachedToTarget',
      { sessionId: 'OOPIF_OTHER', targetInfo: { type: 'iframe', targetId: 'FRAME_X', url: 'http://c/' } },
      'S2',
    );
    const snap = await page.snapshot({ maxNodes: 100 });
    expect(snap.nodes.map((item) => item.name)).toEqual(['outer']);
    expect(snap.oopifFrames).toBe(0);
  });

  it('OOP-004 非 iframe 类型的子 target（service_worker）不接管', async () => {
    const fake = new FakeCdp(() => ({ nodes: [], truncated: false, blockedFrames: 0, url: 'u', title: 't' }));
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit(
      'Target.attachedToTarget',
      { sessionId: 'SW1', targetInfo: { type: 'service_worker', targetId: 'SW' } },
      'S1',
    );
    const snap = await page.snapshot({ maxNodes: 100 });
    expect(snap.oopifFrames).toBe(0);
  });

  it('OOP-005 act 把 ref 路由到正确的 session 与 localIndex', async () => {
    const seen: { sessionId: string; expression: string }[] = [];
    const fake = new FakeCdp((sessionId, expression) => {
      seen.push({ sessionId, expression });
      if (expression.includes('__wmcGen')) {
        return sessionId === 'S1'
          ? { nodes: [node(0, 'outer'), node(1, 'outer2')], truncated: false, blockedFrames: 0, url: 'u', title: 't' }
          : { nodes: [node(0, 'inner')], truncated: false, blockedFrames: 0, url: 'u2', title: 't2' };
      }
      if (expression.includes('const declared')) return { ok: true, via: 'element.click' };
      return { ok: true, tag: 'button', text: 'inner' };
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit(
      'Target.attachedToTarget',
      { sessionId: 'OOPIF1', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } },
      'S1',
    );
    const snap = await page.snapshot({ maxNodes: 100 });
    // 全局序号 2 = OOPIF 里的第一个节点
    const innerRef = snap.nodes[2]?.ref ?? '';
    expect(innerRef).toBe(formatBrowserRef(1, 2));

    const outcome = await page.act(innerRef, 'click');
    expect(outcome['frame']).toBe('FRAME_B');

    const resolveCall = seen.filter((item) => item.expression.includes('const refs = window.__wmcRefs'));
    const inOopif = resolveCall.filter((item) => item.sessionId === 'OOPIF1');
    expect(inOopif.length).toBeGreaterThan(0);
    // OOPIF 内的 localIndex 必须是 0（各自 window 的 refs 下标）
    expect(inOopif[inOopif.length - 1]?.expression).toContain('refs[0]');
  });

  it('OOP-006 导航后 OOPIF 映射清空，旧 ref 变 STALE_REF', async () => {
    const fake = new FakeCdp((sessionId, expression) => {
      if (!expression.includes('__wmcGen')) {
        if (expression.includes('location.href')) return { url: 'http://a/', title: 'A' };
        return {};
      }
      return sessionId === 'S1'
        ? { nodes: [node(0, 'outer')], truncated: false, blockedFrames: 0, url: 'http://a/', title: 'A' }
        : { nodes: [node(0, 'inner')], truncated: false, blockedFrames: 0, url: 'http://b/', title: 'B' };
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit(
      'Target.attachedToTarget',
      { sessionId: 'OOPIF1', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } },
      'S1',
    );
    const snap = await page.snapshot({ maxNodes: 100 });
    const innerRef = snap.nodes[1]?.ref ?? '';

    await page.navigate('http://a/next', 300);
    await expect(page.act(innerRef, 'click')).rejects.toMatchObject({ code: 'STALE_REF' });
  });

  it('OOP-007 detachedFromTarget 移除对应 frame 映射', async () => {
    const fake = new FakeCdp((sessionId, expression) => {
      if (!expression.includes('__wmcGen')) return {};
      return sessionId === 'S1'
        ? { nodes: [node(0, 'outer')], truncated: false, blockedFrames: 0, url: 'u', title: 't' }
        : { nodes: [node(0, 'inner')], truncated: false, blockedFrames: 0, url: 'u2', title: 't2' };
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit(
      'Target.attachedToTarget',
      { sessionId: 'OOPIF1', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } },
      'S1',
    );
    expect((await page.snapshot({ maxNodes: 100 })).oopifFrames).toBe(1);

    fake.emit('Target.detachedFromTarget', { sessionId: 'OOPIF1' }, 'S1');
    const after = await page.snapshot({ maxNodes: 100 });
    expect(after.oopifFrames).toBe(0);
    expect(after.nodeCount).toBe(1);
  });

  it('OOP-008 frames() 合并同进程树与 iframe target 两个来源', async () => {
    const fake = new FakeCdp((sessionId, expression) => {
      if (expression.includes('__wmcGen')) {
        return { nodes: [], truncated: false, blockedFrames: 0, url: 'http://a/', title: 'A' };
      }
      if (expression.includes('location.origin')) return 'http://a';
      return {};
    });
    // getTargets 里出现一个 iframe target
    const original = fake.send.bind(fake);
    fake.send = async (method: string, params: Record<string, unknown> = {}, options: { sessionId?: string } = {}) => {
      if (method === 'Target.getTargets') {
        fake.sent.push({ method, params });
        return { targetInfos: [{ type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' }] };
      }
      return original(method, params, options);
    };

    const page = await PageController.attach(fake.asClient(), 'T1');
    const frames = await page.frames();
    expect(frames).toHaveLength(2);
    const oopif = frames.find((item) => item.frameId === 'FRAME_B');
    expect(oopif).toMatchObject({ sameOrigin: false, oopif: false, operable: false });
  });

  it('OOP-009 OOPIF 求值失败 → blockedFrames 计数且不再重试', async () => {
    let oopifCalls = 0;
    const fake = new FakeCdp((sessionId, expression) => {
      if (!expression.includes('__wmcGen')) return {};
      if (sessionId === 'OOPIF1') {
        oopifCalls += 1;
        throw new Error('渲染进程崩溃');
      }
      return { nodes: [node(0, 'outer')], truncated: false, blockedFrames: 0, url: 'u', title: 't' };
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit(
      'Target.attachedToTarget',
      { sessionId: 'OOPIF1', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } },
      'S1',
    );
    const first = await page.snapshot({ maxNodes: 100 });
    expect(first.blockedFrames).toBe(1);
    expect(first.oopifFrames).toBe(0);

    const callsAfterFirst = oopifCalls;
    await page.snapshot({ maxNodes: 100 });
    expect(oopifCalls).toBe(callsAfterFirst);
  });
});