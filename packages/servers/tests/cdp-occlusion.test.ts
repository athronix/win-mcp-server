import { describe, expect, it } from 'vitest';
import { PageController } from '../src/browser/page.js';
import type { CdpClient } from '../src/browser/cdp.js';

/**
 * 嵌套 iframe 的遮挡传递（CL-025）。
 *
 * 这里要固定的是**宿主 iframe 在谁的文档里**这件事：
 * A 站嵌 B 站、B 站又嵌 C 站时，C 的宿主 iframe 只存在于 B 的文档。
 * 如果遮挡检测只跑主文档，第二层永远"干净"，浮层盖住了也照点不误。
 */

const isHostScript = (expression: string): boolean => expression.includes("querySelectorAll('iframe')");
const isSnapshotScript = (expression: string): boolean => expression.includes('blockedFrames');
// ACT_SCRIPT 里也有 `reason: 'detached'`，必须靠独有的 `const payload` 区分
const isActScript = (expression: string): boolean => expression.includes('const payload');
const isResolveScript = (expression: string): boolean => expression.includes("reason: 'detached'");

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

  async send(
    method: string,
    params: Record<string, unknown> = {},
    options: { sessionId?: string } = {},
  ): Promise<unknown> {
    this.sent.push({ method, params, ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}) });
    if (method === 'Target.attachToTarget') return { sessionId: 'S1' };
    if (method === 'Target.setAutoAttach') return {};
    if (method === 'Target.getTargets') {
      return {
        targetInfos: [
          { type: 'page', targetId: 'T1' },
          { type: 'iframe', targetId: 'FB', url: 'http://b.test/' },
          { type: 'iframe', targetId: 'FC', url: 'http://c.test/' },
        ],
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

interface LayerOptions {
  /** 该层文档里的 iframe 宿主是否被浮层盖住 */
  covered?: boolean;
  coveredBy?: string;
  /** 该层快照里的节点；不传就是空文档 */
  nodes?: ReturnType<typeof node>[];
  /** 该层求值直接抛错（模拟父 frame 已 detach） */
  broken?: boolean;
}

/** 构造"主文档 -> B -> C"三层，可分别配置每层是否被遮挡 */
const buildPage = async (layers: { main: LayerOptions; b: LayerOptions }) => {
  const fake = new FakeCdp((sessionId, expression) => {
    const layer = sessionId === 'S1' ? layers.main : sessionId === 'S2' ? layers.b : undefined;
    if (isHostScript(expression)) {
      if (layer?.broken === true) throw new Error('session detached');
      if (sessionId === 'S3') return [];
      const src = sessionId === 'S1' ? 'http://b.test/' : 'http://c.test/';
      return [
        {
          index: 0,
          src,
          resolvedSrc: src,
          x: 0,
          y: 0,
          width: 800,
          height: 600,
          inViewport: true,
          covered: layer?.covered === true,
          coveredBy: layer?.covered === true ? (layer.coveredBy ?? 'div#veil') : null,
        },
      ];
    }
    if (isSnapshotScript(expression)) {
      return {
        nodes: layer?.nodes ?? (sessionId === 'S3' ? [node(0, 'Deep button')] : []),
        truncated: false,
        blockedFrames: 0,
        url: sessionId === 'S1' ? 'http://a.test/' : sessionId === 'S2' ? 'http://b.test/' : 'http://c.test/',
        title: 'x',
      };
    }
    if (isActScript(expression)) return { ok: true, via: 'element.click', value: '', text: '' };
    if (isResolveScript(expression)) return { ok: true, tag: 'button', id: 'deep', text: 'Deep button' };
    return { ok: true, via: 'element.click' };
  });

  const page = await PageController.attach(fake.asClient(), 'T1');
  // B 挂主文档，C 挂 B —— 第二层的 fromSessionId 是 S2，不是主 session
  fake.emit(
    'Target.attachedToTarget',
    { sessionId: 'S2', targetInfo: { type: 'iframe', targetId: 'FB', url: 'http://b.test/' } },
    'S1',
  );
  fake.emit(
    'Target.attachedToTarget',
    { sessionId: 'S3', targetInfo: { type: 'iframe', targetId: 'FC', url: 'http://c.test/' } },
    'S2',
  );
  return { fake, page };
};

describe('嵌套 iframe 遮挡（传递）', () => {
  it('OCC-001 两层都干净时不给节点加任何遮挡字段', async () => {
    const { page } = await buildPage({ main: {}, b: {} });
    const snap = await page.snapshot({ maxNodes: 100 });
    const deep = snap.nodes.find((item) => item.name === 'Deep button');
    expect(deep).toBeDefined();
    expect(deep?.hostCovered).toBeUndefined();
    expect(deep?.hostCoveredAt).toBeUndefined();
  });

  it('OCC-002 主文档浮层盖住外层 iframe → 内层节点也算被遮挡，且指明盖在外层', async () => {
    const { page } = await buildPage({ main: { covered: true, coveredBy: 'div#modal-mask' }, b: {} });
    const snap = await page.snapshot({ maxNodes: 100 });
    const deep = snap.nodes.find((item) => item.name === 'Deep button');
    expect(deep?.hostCovered).toBe(true);
    expect(deep?.hostCoveredBy).toBe('div#modal-mask');
    // 遮挡发生在 FB（外层），不是节点自己所在的 FC
    expect(deep?.hostCoveredAt).toBe('FB');
    expect(deep?.frame).toBe('FC');
  });

  it('OCC-003 只在内层文档里盖住内层 iframe → 同样检出（这一步以前完全失效）', async () => {
    const { page } = await buildPage({ main: {}, b: { covered: true, coveredBy: 'div#inner-veil' } });
    const snap = await page.snapshot({ maxNodes: 100 });
    const deep = snap.nodes.find((item) => item.name === 'Deep button');
    expect(deep?.hostCovered).toBe(true);
    expect(deep?.hostCoveredBy).toBe('div#inner-veil');
    expect(deep?.hostCoveredAt).toBe('FC');
  });

  it('OCC-004 遮挡检测按父 session 分组求值（宿主 iframe 在父 frame 的文档里）', async () => {
    const { fake, page } = await buildPage({ main: {}, b: { covered: true } });
    await page.snapshot({ maxNodes: 100 });
    const hostSessions = fake.sent
      .filter((item) => item.method === 'Runtime.evaluate' && isHostScript(String(item.params['expression'] ?? '')))
      .map((item) => item.sessionId);
    expect(hostSessions).toContain('S1');
    expect(hostSessions).toContain('S2');
  });

  it('OCC-005 外层被盖住时，对内层元素 click 返回 OCCLUDED 并说明是嵌套导致', async () => {
    const { page } = await buildPage({ main: { covered: true, coveredBy: 'div#modal-mask' }, b: {} });
    const snap = await page.snapshot({ maxNodes: 100 });
    const deep = snap.nodes.find((item) => item.name === 'Deep button');
    await expect(page.act(deep?.ref ?? '', 'click')).rejects.toMatchObject({ code: 'OCCLUDED' });
    await expect(page.act(deep?.ref ?? '', 'click')).rejects.toThrow(/嵌套/);
  });

  it('OCC-006 force=true 跳过嵌套遮挡检查', async () => {
    const { page } = await buildPage({ main: { covered: true }, b: {} });
    const snap = await page.snapshot({ maxNodes: 100 });
    const deep = snap.nodes.find((item) => item.name === 'Deep button');
    const outcome = await page.act(deep?.ref ?? '', 'click', { force: true });
    expect(String(outcome['via'])).toBe('element.click');
  });

  it('OCC-007 父 frame 求值失败时不误判为遮挡（判不了 ≠ 遮挡）', async () => {
    const { page } = await buildPage({ main: {}, b: { broken: true } });
    const snap = await page.snapshot({ maxNodes: 100 });
    const deep = snap.nodes.find((item) => item.name === 'Deep button');
    expect(deep?.hostCovered).toBeUndefined();
    const outcome = await page.act(deep?.ref ?? '', 'click');
    expect(String(outcome['via'])).toBe('element.click');
  });
});