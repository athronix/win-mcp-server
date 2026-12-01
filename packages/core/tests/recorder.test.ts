import { describe, expect, it } from 'vitest';
import { RecordingStore, foldActions, type RecordingResult } from '../src/desktop/recorder.js';

const rawKey = (atMs: number, char: string, vk = 65) => ({ atMs, kind: 'key', vk, char });
const rawClick = (atMs: number, x = 10, y = 20) => ({
  atMs,
  kind: 'click',
  x,
  y,
  button: 'left',
  target: { role: 'button', name: 'OK', automationId: 'ok' },
});

describe('foldActions：把原始钩子事件折成可重放动作', () => {
  it('R-01 连续字符聚合成一个 type', () => {
    const actions = foldActions(
      [rawKey(0, 'a'), rawKey(80, 'b'), rawKey(160, 'c')],
      true,
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ kind: 'type', text: 'abc' });
  });

  it('R-02 间隔超过 1.5 秒就断开成两个 type', () => {
    const actions = foldActions([rawKey(0, 'a'), rawKey(2000, 'b')], true);
    expect(actions).toHaveLength(2);
    expect(actions.map((item) => item.text)).toEqual(['a', 'b']);
  });

  it('R-03 点击会打断正在累积的文本', () => {
    const actions = foldActions([rawKey(0, 'a'), rawClick(100), rawKey(200, 'b')], true);
    expect(actions.map((item) => item.kind)).toEqual(['type', 'click', 'type']);
    expect(actions[0]?.text).toBe('a');
    expect(actions[2]?.text).toBe('b');
  });

  it('R-04 captureText=false 时不聚合，每个按键各记一条（不含内容）', () => {
    const actions = foldActions([rawKey(0, 'a'), rawKey(80, 'b')], false);
    expect(actions).toHaveLength(2);
    expect(actions.every((item) => item.kind === 'key')).toBe(true);
    expect(actions.every((item) => item.text === undefined)).toBe(true);
  });

  it('R-05 特殊键即便开了 captureText 也单独成 key（char 为空）', () => {
    const actions = foldActions([rawKey(0, 'a'), rawKey(100, '', 13), rawKey(200, 'b')], true);
    expect(actions.map((item) => item.kind)).toEqual(['type', 'key', 'type']);
    expect(actions[1]?.vk).toBe(13);
  });

  it('R-06 点击保留元素语义与窗口归属', () => {
    const actions = foldActions(
      [
        {
          atMs: 10,
          kind: 'click',
          x: 5,
          y: 6,
          button: 'right',
          target: { role: 'button', name: 'OK', automationId: 'ok' },
          windowHandle: 99,
          windowTitle: '标题',
          resolveMs: 120,
        },
      ],
      false,
    );
    expect(actions[0]).toMatchObject({
      kind: 'click',
      x: 5,
      y: 6,
      button: 'right',
      windowHandle: 99,
      windowTitle: '标题',
      resolveMs: 120,
      target: { role: 'button', name: 'OK', automationId: 'ok' },
    });
  });

  it('R-07 滚轮带上增量', () => {
    const actions = foldActions([{ atMs: 1, kind: 'wheel', x: 3, y: 4, delta: -120 }], false);
    expect(actions[0]).toMatchObject({ kind: 'wheel', delta: -120 });
  });
});

describe('RecordingStore：内存存储 + TTL + LRU', () => {
  const makeResult = (id: string, actionCount = 1): RecordingResult => ({
    recordingId: id,
    actions: [],
    actionCount,
    rawCount: actionCount,
    dropped: 0,
    elapsedMs: 100,
    resolveCalls: 0,
    resolveAvgMs: 0,
    captureText: false,
    installed: 'mouse=ok',
  });

  it('R-08 存取一致', () => {
    const store = new RecordingStore();
    store.add(makeResult('r-1'));
    expect(store.get('r-1')?.recordingId).toBe('r-1');
    expect(store.get('missing')).toBeNull();
  });

  it('R-09 TTL 过期后取不到', () => {
    let now = 1000;
    const store = new RecordingStore({ ttlMs: 5000, now: () => now });
    store.add(makeResult('r-1')); // expiresAt = 6000
    now = 5999;
    expect(store.list()).toHaveLength(1);
    now = 7000;
    expect(store.get('r-1')).toBeNull();
  });

  it('R-10 取用会续期（正在用的录制不该过期）', () => {
    let now = 1000;
    const store = new RecordingStore({ ttlMs: 5000, now: () => now });
    store.add(makeResult('r-1'));
    now = 5500;
    expect(store.get('r-1')).not.toBeNull();
    now = 9000;
    // 距上次取用还有 3500ms，仍在 TTL 内
    expect(store.get('r-1')).not.toBeNull();
  });

  it('R-11 超过上限时淘汰最旧的', () => {
    const store = new RecordingStore({ limit: 2 });
    store.add(makeResult('r-1'));
    store.add(makeResult('r-2'));
    store.add(makeResult('r-3'));
    expect(store.get('r-1')).toBeNull();
    expect(store.get('r-2')).not.toBeNull();
    expect(store.get('r-3')).not.toBeNull();
  });

  it('R-12 list 返回概要而不是完整动作（避免大对象被反复序列化）', () => {
    const store = new RecordingStore();
    store.add(makeResult('r-1', 7));
    const listed = store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ recordingId: 'r-1', actionCount: 7 });
    expect(listed[0]).not.toHaveProperty('actions');
  });

  it('R-13 remove 可显式删除', () => {
    const store = new RecordingStore();
    store.add(makeResult('r-1'));
    expect(store.remove('r-1')).toBe(true);
    expect(store.get('r-1')).toBeNull();
  });
});