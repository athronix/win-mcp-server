import { describe, expect, it } from 'vitest';
import {
  RecordingStore,
  deriveEdits,
  diffText,
  foldActions,
  type RecordingResult,
} from '../src/desktop/recorder.js';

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
  it('REC-001 连续字符聚合成一个 type', () => {
    const actions = foldActions(
      [rawKey(0, 'a'), rawKey(80, 'b'), rawKey(160, 'c')],
      true,
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ kind: 'type', text: 'abc' });
  });

  it('REC-002 间隔超过 1.5 秒就断开成两个 type', () => {
    const actions = foldActions([rawKey(0, 'a'), rawKey(2000, 'b')], true);
    expect(actions).toHaveLength(2);
    expect(actions.map((item) => item.text)).toEqual(['a', 'b']);
  });

  it('REC-003 点击会打断正在累积的文本', () => {
    const actions = foldActions([rawKey(0, 'a'), rawClick(100), rawKey(200, 'b')], true);
    expect(actions.map((item) => item.kind)).toEqual(['type', 'click', 'type']);
    expect(actions[0]?.text).toBe('a');
    expect(actions[2]?.text).toBe('b');
  });

  it('REC-004 captureText=false 时不聚合，每个按键各记一条（不含内容）', () => {
    const actions = foldActions([rawKey(0, 'a'), rawKey(80, 'b')], false);
    expect(actions).toHaveLength(2);
    expect(actions.every((item) => item.kind === 'key')).toBe(true);
    expect(actions.every((item) => item.text === undefined)).toBe(true);
  });

  it('REC-005 特殊键即便开了 captureText 也单独成 key（char 为空）', () => {
    const actions = foldActions([rawKey(0, 'a'), rawKey(100, '', 13), rawKey(200, 'b')], true);
    expect(actions.map((item) => item.kind)).toEqual(['type', 'key', 'type']);
    expect(actions[1]?.vk).toBe(13);
  });

  it('REC-006 点击保留元素语义与窗口归属（前面自动补一条 focus）', () => {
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
    // 窗口句柄变化先插 focus：重放不切窗口的话，这次点击会落在别的窗口上
    expect(actions.map((item) => item.kind)).toEqual(['focus', 'click']);
    expect(actions[0]).toMatchObject({ kind: 'focus', windowHandle: 99, windowTitle: '标题' });
    expect(actions[1]).toMatchObject({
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

  it('REC-007 滚轮带上增量', () => {
    const actions = foldActions([{ atMs: 1, kind: 'wheel', x: 3, y: 4, delta: -120 }], false);
    expect(actions[0]).toMatchObject({ kind: 'wheel', delta: -120 });
  });

  it('REC-008 窗口切换会插 focus（同一窗口连续动作不重复插）', () => {
    const actions = foldActions(
      [
        { atMs: 10, kind: 'click', x: 1, y: 1, button: 'left', windowHandle: 100, windowTitle: 'A' },
        { atMs: 60, kind: 'click', x: 2, y: 2, button: 'left', windowHandle: 100, windowTitle: 'A' },
        { atMs: 200, kind: 'click', x: 3, y: 3, button: 'left', windowHandle: 200, windowTitle: 'B' },
      ],
      false,
    );
    expect(actions.map((item) => item.kind)).toEqual(['focus', 'click', 'click', 'focus', 'click']);
    expect(actions[0]?.windowHandle).toBe(100);
    expect(actions[3]?.windowHandle).toBe(200);
    expect(actions[3]?.windowTitle).toBe('B');
  });

  it('REC-009 拿不到窗口句柄时不臆造 focus', () => {
    const actions = foldActions([rawClick(0), rawClick(50)], false);
    expect(actions.every((item) => item.kind === 'click')).toBe(true);
  });
});

describe('IME 组字：焦点文本采样 + 差分', () => {
  const sample = (atMs: number, value: string, key = '1:edit:search') => ({ atMs, key, value, windowHandle: 1 });

  it('REC-010 diffText 用前缀/后缀夹逼，组字替换能还原成"插入了什么"', () => {
    expect(diffText('', '你')).toEqual({ inserted: '你', removed: '' });
    expect(diffText('ni', '你')).toEqual({ inserted: '你', removed: 'ni' });
    expect(diffText('ab', 'ab')).toBeNull();
    expect(diffText('abc', 'abd')).toEqual({ inserted: 'd', removed: 'c' });
    expect(diffText('hello', 'heo')).toEqual({ inserted: '', removed: 'll' });
  });

  it('REC-011 deriveEdits 按"连续输入段"取差：组字过程只留最终结果，不同元素互不干扰', () => {
    const edits = deriveEdits([
      sample(10, ''),
      sample(40, 'n'),
      sample(70, 'ni'),
      sample(100, '你'),
      sample(130, '你', '2:edit:other'),
      sample(160, '你好', '2:edit:other'),
    ]);
    // 第一个元素：段首 "" -> 段尾 "你"（不是 n、i、你 三条）
    // 第二个元素：段首 "你" -> 段尾 "你好"
    expect(edits.map((item) => item.inserted)).toEqual(['你', '好']);
    expect(edits[0]?.key).toBe('1:edit:search');
    expect(edits[1]?.key).toBe('2:edit:other');
  });

  it('REC-012b 停顿超过 1.5 秒会切成两段输入', () => {
    const edits = deriveEdits([sample(0, ''), sample(100, 'abc'), sample(3000, 'abcdef')]);
    expect(edits.map((item) => item.inserted)).toEqual(['abc', 'def']);
  });

  it('REC-013c 稠密采样（每 120ms）下停顿仍能切段（切段依据是"值变化时刻"，不是采样时刻）', () => {
    // 打 abc → 停 1.8s → 退格 1 次 → 停 1.8s → 打 d，采样每 120ms 一次
    const dense: { atMs: number; key: string; value: string; windowHandle?: number }[] = [];
    const push = (from: number, to: number, value: string) => {
      for (let t = from; t <= to; t += 120) dense.push({ atMs: t, key: 'k', value, windowHandle: 1 });
    };
    push(0, 600, '');
    push(720, 1200, 'abc');
    push(1320, 3000, 'abc'); // 停顿期间值不变
    push(3120, 3300, 'ab');
    push(3420, 4800, 'ab');
    push(4920, 5160, 'abd');
    const edits = deriveEdits(dense);
    expect(edits.map((item) => ({ i: item.inserted, r: item.removed }))).toEqual([
      { i: 'abc', r: '' },
      { i: '', r: 'c' },
      { i: 'd', r: '' },
    ]);
  });

  it('REC-014 有采样结果时用 uia-diff 文本，ASCII 字符键不再单独成步（特殊键保留）', () => {
    const actions = foldActions(
      [
        rawKey(0, 'n', 78),
        rawKey(60, 'i', 73),
        rawKey(120, '', 9), // Tab：不改变文本，必须保留
      ],
      true,
      { edits: [{ atMs: 130, key: 'k', inserted: '你好', removed: 'ni', windowHandle: 1 }] },
    );
    const kinds = actions.filter((item) => item.kind !== 'focus').map((item) => item.kind);
    // 组字过程 removed="ni"：先删 2 个字符再打"你好"，否则结果是 "ni你好"
    expect(kinds).toEqual(['key', 'delete', 'type']);
    const typed = actions.find((item) => item.kind === 'type');
    expect(typed).toMatchObject({ text: '你好', textSource: 'uia-diff', windowHandle: 1 });
    expect(actions.find((item) => item.kind === 'key')?.vk).toBe(9);
  });

  it('REC-015 没有采样结果时退回 keymap（英文仍可用）', () => {
    const actions = foldActions([rawKey(0, 'a'), rawKey(40, 'b')], true, { edits: [] });
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ kind: 'type', text: 'ab', textSource: 'keymap' });
  });

  it('REC-016 采样时间戳与钩子时间戳合并后按时间重排', () => {
    const actions = foldActions(
      [
        rawClick(100, 5, 5),
        rawKey(400, '', 9),
      ],
      true,
      { edits: [{ atMs: 200, key: 'k', inserted: 'X', removed: '' }] },
    );
    const body = actions.filter((item) => item.kind !== 'focus');
    expect(body.map((item) => item.kind)).toEqual(['click', 'type', 'key']);
    expect(body.map((item) => item.atMs)).toEqual([100, 200, 400]);
  });

  it('REC-017 纯删除也产出 edit（否则重放少删一次）', () => {
    const edits = deriveEdits([sample(0, 'abc'), sample(50, 'ab')]);
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ inserted: '', removed: 'c' });
  });

  it('REC-018b 纯删除 → 只生成 delete 步，不产生空 type', () => {
    const actions = foldActions([], true, { edits: [{ atMs: 10, key: 'k', inserted: '', removed: 'c' }] });
    expect(actions.map((item) => item.kind)).toEqual(['delete']);
    expect(actions[0]?.count).toBe(1);
  });

  it('REC-019 替换（先删后插）生成 delete + type，顺序正确', () => {
    const actions = foldActions([], true, {
      edits: [{ atMs: 100, key: 'k', inserted: 'xyz', removed: 'abc', windowHandle: 1 }],
    });
    const body = actions.filter((item) => item.kind !== 'focus');
    expect(body.map((item) => item.kind)).toEqual(['delete', 'type']);
    expect(body[0]).toMatchObject({ kind: 'delete', count: 3, textSource: 'uia-diff' });
    expect(body[1]).toMatchObject({ kind: 'type', text: 'xyz', textSource: 'uia-diff' });
  });

  it('REC-020 纯插入不产生多余 delete 步', () => {
    const actions = foldActions([], true, { edits: [{ atMs: 10, key: 'k', inserted: 'hi', removed: '' }] });
    expect(actions.map((item) => item.kind)).toEqual(['type']);
  });

  it('REC-021 删除段超过 200 截断并标 truncated', () => {
    const actions = foldActions([], true, {
      edits: [{ atMs: 10, key: 'k', inserted: 'x', removed: 'a'.repeat(260) }],
    });
    const del = actions.find((item) => item.kind === 'delete');
    expect(del).toMatchObject({ kind: 'delete', count: 200, truncated: true });
  });

  it('REC-022 差分模式下 Backspace/Delete/Enter 不再单独成 key 步（避免双重删除/双换行）', () => {
    const actions = foldActions(
      [
        rawKey(0, 'a', 65),
        rawKey(100, '', 8), // Backspace
        rawKey(200, '', 13), // Enter
      ],
      true,
      { edits: [{ atMs: 150, key: 'k', inserted: '', removed: 'a', windowHandle: 1 }] },
    );
    const body = actions.filter((item) => item.kind !== 'focus');
    expect(body.map((item) => item.kind)).toEqual(['delete']);
    expect(body[0]?.count).toBe(1);
  });

  it('REC-023 非差分模式仍保留 Backspace（keymap 路径靠它删除）', () => {
    const actions = foldActions([rawKey(0, 'a', 65), rawKey(100, '', 8)], true, { edits: [] });
    const body = actions.filter((item) => item.kind !== 'focus');
    expect(body.map((item) => item.kind)).toEqual(['type', 'key']);
    expect(body[1]?.vk).toBe(8);
  });

  it('REC-024 真实"全选替换"链路：采样 → 差分 → delete+type', () => {
    const edits = deriveEdits([sample(0, 'abc'), sample(100, 'xyz')]);
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ inserted: 'xyz', removed: 'abc' });
    const actions = foldActions([], true, { edits });
    const body = actions.filter((item) => item.kind !== 'focus');
    expect(body.map((item) => item.kind)).toEqual(['delete', 'type']);
    expect(body[0]?.count).toBe(3);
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
    textSource: 'none',
    sampleCount: 0,
    editCount: 0,
    installed: 'mouse=ok',
  });

  it('REC-025 存取一致', () => {
    const store = new RecordingStore();
    store.add(makeResult('r-1'));
    expect(store.get('r-1')?.recordingId).toBe('r-1');
    expect(store.get('missing')).toBeNull();
  });

  it('REC-026 TTL 过期后取不到', () => {
    let now = 1000;
    const store = new RecordingStore({ ttlMs: 5000, now: () => now });
    store.add(makeResult('r-1')); // expiresAt = 6000
    now = 5999;
    expect(store.list()).toHaveLength(1);
    now = 7000;
    expect(store.get('r-1')).toBeNull();
  });

  it('REC-027 取用会续期（正在用的录制不该过期）', () => {
    let now = 1000;
    const store = new RecordingStore({ ttlMs: 5000, now: () => now });
    store.add(makeResult('r-1'));
    now = 5500;
    expect(store.get('r-1')).not.toBeNull();
    now = 9000;
    // 距上次取用还有 3500ms，仍在 TTL 内
    expect(store.get('r-1')).not.toBeNull();
  });

  it('REC-028 超过上限时淘汰最旧的', () => {
    const store = new RecordingStore({ limit: 2 });
    store.add(makeResult('r-1'));
    store.add(makeResult('r-2'));
    store.add(makeResult('r-3'));
    expect(store.get('r-1')).toBeNull();
    expect(store.get('r-2')).not.toBeNull();
    expect(store.get('r-3')).not.toBeNull();
  });

  it('REC-029 list 返回概要而不是完整动作（避免大对象被反复序列化）', () => {
    const store = new RecordingStore();
    store.add(makeResult('r-1', 7));
    const listed = store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ recordingId: 'r-1', actionCount: 7 });
    expect(listed[0]).not.toHaveProperty('actions');
  });

  it('REC-030 remove 可显式删除', () => {
    const store = new RecordingStore();
    store.add(makeResult('r-1'));
    expect(store.remove('r-1')).toBe(true);
    expect(store.get('r-1')).toBeNull();
  });
});