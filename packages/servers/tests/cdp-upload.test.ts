import { describe, expect, it, vi } from 'vitest';
import { PageController, formatBrowserRef } from '../src/browser/page.js';
import type { CdpClient } from '../src/browser/cdp.js';

/**
 * 上传路径的单元测试：重点固定两件事
 *  1. ref → objectId → setFileInputFiles 的**session 路由**（OOPIF 里也要对）
 *  2. CDP 拒绝非 file input 时，错误码要转成 INVALID_PARAMS 而不是漏成 CDP_xxx
 */
class FakeCdp {
  readonly sent: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  readonly #listeners = new Map<string, ((params: Record<string, unknown>, sessionId?: string) => void)[]>();
  #setFilesError: string | null;
  #evaluate: (sessionId: string, expression: string, byValue: boolean) => unknown;

  constructor(options: { setFilesError?: string; evaluate?: (sessionId: string, expression: string, byValue: boolean) => unknown } = {}) {
    this.#setFilesError = options.setFilesError ?? null;
    this.#evaluate =
      options.evaluate ??
      ((sessionId, expression, byValue) => {
        if (expression.includes('__wmcGen')) {
          return sessionId === 'S1'
            ? {
                nodes: [
                  { ref: 0, role: 'button', name: 'outer', depth: 0, states: [], actions: ['click'], value: '', bounds: null, tag: 'button', id: 'o' },
                ],
                truncated: false,
                blockedFrames: 0,
                url: 'u',
                title: 't',
              }
            : {
                nodes: [
                  { ref: 0, role: 'textbox', name: 'pick', depth: 0, states: [], actions: [], value: '', bounds: null, tag: 'input', id: 'f' },
                ],
                truncated: false,
                blockedFrames: 0,
                url: 'u2',
                title: 't2',
              };
        }
        if (!byValue && expression.includes('__wmcRefs[')) return { objectId: `obj-${sessionId}` };
        if (expression.includes('el.files')) return { count: 1, names: ['a.txt'] };
        return {};
      });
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
      return { frameTree: { frame: { id: 'MAIN', url: 'http://a/', securityOrigin: 'http://a' }, childFrames: [] } };
    }
    if (method === 'DOM.enable') return {};
    if (method === 'DOM.setFileInputFiles') {
      if (this.#setFilesError !== null) throw new Error(this.#setFilesError);
      return {};
    }
    if (method === 'Runtime.evaluate') {
      const byValue = params['returnByValue'] !== false;
      const value = this.#evaluate(options.sessionId ?? '', String(params['expression'] ?? ''), byValue);
      // returnByValue:false 时真实 CDP 把句柄放在 result.objectId，不是 result.value
      if (!byValue && value !== null && typeof value === 'object' && 'objectId' in (value as object)) {
        return { result: value };
      }
      return { result: { value } };
    }
    return {};
  }

  asClient(): CdpClient {
    return this as unknown as CdpClient;
  }
}

const attachOopif = (fake: FakeCdp): void => {
  fake.emit(
    'Target.attachedToTarget',
    { sessionId: 'OOPIF1', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } },
    'S1',
  );
};

describe('page.upload', () => {
  it('UPL-001 非当前快照的 ref → STALE_REF', async () => {
    const fake = new FakeCdp();
    const page = await PageController.attach(fake.asClient(), 'T1');
    await page.snapshot({ maxNodes: 100 });
    await expect(page.upload(formatBrowserRef(99, 0), ['C:/a.txt'])).rejects.toMatchObject({ code: 'STALE_REF' });
  });

  it('UPL-002 ref 在当前快照里没有条目 → STALE_REF', async () => {
    const fake = new FakeCdp();
    const page = await PageController.attach(fake.asClient(), 'T1');
    await page.snapshot({ maxNodes: 100 });
    await expect(page.upload(formatBrowserRef(1, 7), ['C:/a.txt'])).rejects.toMatchObject({ code: 'STALE_REF' });
  });

  it('UPL-003 正常上传会先 DOM.enable，再用 returnByValue=false 拿 objectId', async () => {
    const fake = new FakeCdp();
    const page = await PageController.attach(fake.asClient(), 'T1');
    await page.snapshot({ maxNodes: 100 });

    const out = await page.upload(formatBrowserRef(1, 0), ['C:/tmp/a.txt']);
    expect(out).toMatchObject({ count: 1, names: ['a.txt'], frame: '' });

    const enable = fake.sent.find((item) => item.method === 'DOM.enable');
    expect(enable?.sessionId).toBe('S1');

    const evalCall = fake.sent.find(
      (item) => item.method === 'Runtime.evaluate' && item.params['returnByValue'] === false,
    );
    expect(evalCall).toBeDefined();

    const setFiles = fake.sent.find((item) => item.method === 'DOM.setFileInputFiles');
    expect(setFiles?.sessionId).toBe('S1');
    expect(setFiles?.params).toMatchObject({ files: ['C:/tmp/a.txt'], objectId: 'obj-S1' });
  });

  it('UPL-004 OOPIF 里的 file input 用 OOPIF 的 session 与 localIndex', async () => {
    const fake = new FakeCdp();
    const page = await PageController.attach(fake.asClient(), 'T1');
    attachOopif(fake);
    const snap = await page.snapshot({ maxNodes: 100 });
    // 全局序号 1 = OOPIF 里的第一个节点（主文档只有 1 个）
    const oopifRef = snap.nodes[1]?.ref ?? '';
    expect(oopifRef).toBe(formatBrowserRef(1, 1));

    const out = await page.upload(oopifRef, ['C:/tmp/a.txt']);
    expect(out.frame).toBe('FRAME_B');

    const setFiles = fake.sent.find((item) => item.method === 'DOM.setFileInputFiles');
    expect(setFiles?.sessionId).toBe('OOPIF1');

    const evalCall = fake.sent.find(
      (item) =>
        item.method === 'Runtime.evaluate' &&
        item.params['returnByValue'] === false &&
        item.sessionId === 'OOPIF1',
    );
    // OOPIF 内的 localIndex 必须是 0
    expect(String(evalCall?.params['expression'] ?? '')).toContain('__wmcRefs[0]');
  });

  it('UPL-005 CDP 报"不是 file input" → 转成 INVALID_PARAMS 并说明原因', async () => {
    const fake = new FakeCdp({ setFilesError: 'DOM.setFileInputFiles: Node is not a file input element' });
    const page = await PageController.attach(fake.asClient(), 'T1');
    await page.snapshot({ maxNodes: 100 });
    await expect(page.upload(formatBrowserRef(1, 0), ['C:/tmp/a.txt'])).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
      message: expect.stringContaining('file input'),
    });
  });

  it('UPL-006 回读数量与请求不一致时如实返回（不假装成功）', async () => {
    const fake = new FakeCdp({
      evaluate: (sessionId, expression, byValue) => {
        if (expression.includes('__wmcGen')) {
          return {
            nodes: [{ ref: 0, role: 'textbox', name: 'pick', depth: 0, states: [], actions: [], value: '', bounds: null, tag: 'input', id: 'f' }],
            truncated: false,
            blockedFrames: 0,
            url: 'u',
            title: 't',
          };
        }
        if (!byValue && expression.includes('__wmcRefs[')) return { objectId: 'obj' };
        // 页面把 files 清空了
        if (expression.includes('el.files')) return { count: 0, names: [] };
        return {};
      },
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    await page.snapshot({ maxNodes: 100 });
    const out = await page.upload(formatBrowserRef(1, 0), ['C:/tmp/a.txt']);
    expect(out.count).toBe(0);
    expect(out.names).toEqual([]);
  });

  it('UPL-007 空 files → INVALID_PARAMS，不发任何 CDP 调用', async () => {
    const fake = new FakeCdp();
    const page = await PageController.attach(fake.asClient(), 'T1');
    await page.snapshot({ maxNodes: 100 });
    const before = fake.sent.length;
    await expect(page.upload(formatBrowserRef(1, 0), [])).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fake.sent.length).toBe(before);
  });
});

describe('嵌套 OOPIF 附着', () => {
  it('UPL-008 第二层（父是 OOPIF）也会被接管，并记录父 session', async () => {
    const fake = new FakeCdp({
      evaluate: (sessionId, expression) => {
        if (!expression.includes('__wmcGen')) return {};
        return {
          nodes: [{ ref: 0, role: 'button', name: `n-${sessionId}`, depth: 0, states: [], actions: [], value: '', bounds: null, tag: 'button', id: '' }],
          truncated: false,
          blockedFrames: 0,
          url: `http://${sessionId}/`,
          title: sessionId,
        };
      },
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit('Target.attachedToTarget', { sessionId: 'OOPIF_A', targetInfo: { type: 'iframe', targetId: 'FRAME_A', url: 'http://a/' } }, 'S1');
    // 第二层：事件来源是第一层的 session
    fake.emit('Target.attachedToTarget', { sessionId: 'OOPIF_B', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } }, 'OOPIF_A');

    const snap = await page.snapshot({ maxNodes: 100 });
    expect(snap.oopifFrames).toBe(2);
    expect(snap.nodes.map((item) => item.name)).toEqual(['n-S1', 'n-OOPIF_A', 'n-OOPIF_B']);
  });

  it('UPL-009 未知来源 session 的子 target 不接管', async () => {
    const fake = new FakeCdp();
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit('Target.attachedToTarget', { sessionId: 'STRANGER', targetInfo: { type: 'iframe', targetId: 'FRAME_X', url: 'http://x/' } }, 'S_OTHER');
    const snap = await page.snapshot({ maxNodes: 100 });
    expect(snap.oopifFrames).toBe(0);
  });

  it('UPL-010 父 frame 断开时，整棵子树一起摘掉', async () => {
    const fake = new FakeCdp({
      evaluate: (sessionId, expression) => {
        if (!expression.includes('__wmcGen')) return {};
        return {
          nodes: [{ ref: 0, role: 'button', name: `n-${sessionId}`, depth: 0, states: [], actions: [], value: '', bounds: null, tag: 'button', id: '' }],
          truncated: false,
          blockedFrames: 0,
          url: 'u',
          title: 't',
        };
      },
    });
    const page = await PageController.attach(fake.asClient(), 'T1');
    fake.emit('Target.attachedToTarget', { sessionId: 'OOPIF_A', targetInfo: { type: 'iframe', targetId: 'FRAME_A', url: 'http://a/' } }, 'S1');
    fake.emit('Target.attachedToTarget', { sessionId: 'OOPIF_B', targetInfo: { type: 'iframe', targetId: 'FRAME_B', url: 'http://b/' } }, 'OOPIF_A');
    expect((await page.snapshot({ maxNodes: 100 })).oopifFrames).toBe(2);

    fake.emit('Target.detachedFromTarget', { sessionId: 'OOPIF_A' }, 'S1');
    const after = await page.snapshot({ maxNodes: 100 });
    expect(after.oopifFrames).toBe(0);
    expect(after.nodes.map((item) => item.name)).toEqual(['n-S1']);
  });
});