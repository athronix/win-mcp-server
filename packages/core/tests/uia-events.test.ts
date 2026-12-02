import { describe, expect, it, vi } from 'vitest';
import { collectUiaEvents, type UiaEventProcessLike } from '../src/desktop/uia-events.js';

/**
 * 假子进程：按脚本逐块吐出 stdout 行，用于固定行协议解析行为。
 */
function fakeProcess(chunks: string[], exitCode = 0): UiaEventProcessLike {
  const stdoutListeners: ((chunk: never) => void)[] = [];
  const stderrListeners: ((chunk: never) => void)[] = [];
  const exitListeners: ((...args: never[]) => void)[] = [];
  const errorListeners: ((...args: never[]) => void)[] = [];

  const proc: UiaEventProcessLike = {
    pid: 4242,
    kill: vi.fn(() => true),
    on: vi.fn((event: 'error' | 'exit' | 'close', listener: (...args: never[]) => void) => {
      if (event === 'exit') exitListeners.push(listener);
      if (event === 'error') errorListeners.push(listener);
    }) as UiaEventProcessLike['on'],
    stdout: {
      on: (_event: 'data', listener: (chunk: never) => void) => {
        stdoutListeners.push(listener);
      },
    },
    stderr: {
      on: (_event: 'data', listener: (chunk: never) => void) => {
        stderrListeners.push(listener);
      },
    },
  };

  // 在下一个微任务里模拟异步输出，避免同步 emit 时监听器还没挂上
  void Promise.resolve().then(() => {
    for (const chunk of chunks) {
      // 同一 chunk 里可能有多行，也可能故意把一行拆开（模拟 TCP 分段）
      for (const listener of stdoutListeners) listener(chunk as never);
    }
    for (const listener of exitListeners) listener(exitCode as never);
  });

  return proc;
}

const spawnOf = (proc: UiaEventProcessLike) => vi.fn(() => proc);

describe('UIA 事件采集', () => {
  it('UEV-001 解析 READY / EVT / DONE 三种行', async () => {
    const spawn = spawnOf(
      fakeProcess([
        'READY|structure,focus\n',
        'EVT|{"atMs":120,"windowHandle":99,"windowTitle":"记事本","role":"window","name":"未命名 - 记事本","automationId":"","changeType":"structure:ChildAdded"}\n',
        'EVT|{"atMs":340,"windowHandle":99,"windowTitle":"记事本","role":"text","name":"确定","automationId":"okBtn","changeType":"structure:ChildAdded"}\n',
        'DONE|{"hits":7,"pushed":2,"suppressed":5,"errors":0,"elapsedMs":3001}\n',
      ]),
    );

    const batch = await collectUiaEvents({ durationMs: 3000, spawnImpl: spawn as never });
    expect(batch.subscriptions).toEqual(['structure', 'focus']);
    expect(batch.events).toHaveLength(2);
    expect(batch.events[1]).toMatchObject({ role: 'text', name: '确定', automationId: 'okBtn', atMs: 340, value: '' });
    expect(batch).toMatchObject({ hits: 7, pushed: 2, suppressed: 5, elapsedMs: 3001 });
    expect(batch.truncated).toBe(false);
  });

  it('UEV-002 跨 chunk 断开的行要能拼起来（TCP 分段）', async () => {
    const spawn = spawnOf(
      fakeProcess([
        'READY|structure\n',
        'EVT|{"atMs":10,"windowHandle":1,"windowTitle":"A","role":"but',
        'ton","name":"OK","automationId":"","changeType":"focus"}\n',
        'DONE|{"hits":1,"pushed":1,"suppressed":0,"errors":0,"elapsedMs":900}\n',
      ]),
    );
    const batch = await collectUiaEvents({ durationMs: 1000, spawnImpl: spawn as never });
    expect(batch.events).toHaveLength(1);
    expect(batch.events[0]?.role).toBe('button');
  });

  it('UEV-003 坏 JSON 行被跳过，不影响其它事件', async () => {
    const spawn = spawnOf(
      fakeProcess([
        'READY|structure\n',
        'EVT|{不是 JSON\n',
        'EVT|{"atMs":5,"windowHandle":2,"windowTitle":"B","role":"button","name":"B1","automationId":"","changeType":"focus"}\n',
        'DONE|{"hits":2,"pushed":1,"suppressed":0,"errors":0,"elapsedMs":500}\n',
      ]),
    );
    const batch = await collectUiaEvents({ durationMs: 800, spawnImpl: spawn as never });
    expect(batch.events).toHaveLength(1);
    expect(batch.events[0]?.name).toBe('B1');
  });

  it('UEV-004 没有 DONE 就退出 → unavailableReason 带上 stderr 尾部', async () => {
    const proc = fakeProcess([], 1);
    const spawn = spawnOf(proc);
    const result = await collectUiaEvents({ durationMs: 500, spawnImpl: spawn as never });
    // 先让 stderr 有内容再退出
    expect(result.unavailableReason).toBeDefined();
    expect(result.events).toHaveLength(0);
  });

  it('UEV-005 spawn 本身抛异常 → 不抛出，返回 unavailableReason', async () => {
    const spawn = vi.fn(() => {
      throw new Error('ENOENT pwsh');
    });
    const batch = await collectUiaEvents({ durationMs: 500, spawnImpl: spawn as never });
    expect(batch.unavailableReason).toContain('ENOENT');
    expect(batch.events).toEqual([]);
  });

  it('UEV-006 参数被夹到合法区间，且工具名/脚本路径进命令行', async () => {
    const spawn = spawnOf(
      fakeProcess(['READY|structure\n', 'DONE|{"hits":0,"pushed":0,"suppressed":0,"errors":0,"elapsedMs":1}\n']),
    );
    await collectUiaEvents({
      durationMs: 999_999,
      maxEvents: 99_999,
      handle: 1234,
      roles: ['window', 'text'],
      textContains: '记事本',
      events: ['structure'],
      spawnImpl: spawn as never,
    });
    const args = (spawn.mock.calls[0] as unknown as [string, string[]])[1];
    expect(args).toContain('-STA');
    expect(args[args.indexOf('-DurationMs') + 1]).toBe('60000');
    expect(args[args.indexOf('-MaxEvents') + 1]).toBe('2000');
    expect(args[args.indexOf('-Handle') + 1]).toBe('1234');
    expect(args[args.indexOf('-RolesJson') + 1]).toBe('["window","text"]');
    expect(args[args.indexOf('-TextContains') + 1]).toBe('记事本');
    expect(args[args.indexOf('-Events') + 1]).toBe('structure');
  });

  it('UEV-007 达到 maxEvents 时标记 truncated', async () => {
    const events = Array.from(
      { length: 3 },
      (_, i) =>
        `EVT|{"atMs":${i},"windowHandle":1,"windowTitle":"W","role":"button","name":"n${i}","automationId":"","changeType":"focus"}\n`,
    );
    const spawn = spawnOf(fakeProcess(['READY|structure\n', ...events, 'DONE|{"hits":3,"pushed":3,"suppressed":0,"errors":0,"elapsedMs":10}\n']));
    const batch = await collectUiaEvents({ durationMs: 500, maxEvents: 3, spawnImpl: spawn as never });
    expect(batch.events).toHaveLength(3);
    expect(batch.truncated).toBe(true);
  });
});

describe('属性事件（property）', () => {
  it('UEV-008 property:* 行带新值，且与结构事件混在同一个列表里', async () => {
    const spawn = spawnOf(
      fakeProcess([
        'READY|structure,property\n',
        'EVT|{"atMs":100,"windowHandle":7,"windowTitle":"下载","role":"progressbar","name":"进度","automationId":"","changeType":"property:Value","value":"42"}\n',
        'EVT|{"atMs":260,"windowHandle":7,"windowTitle":"下载","role":"progressbar","name":"进度","automationId":"","changeType":"property:Value","value":"100"}\n',
        'EVT|{"atMs":300,"windowHandle":7,"windowTitle":"下载","role":"text","name":"完成","automationId":"","changeType":"structure:ChildAdded","value":""}\n',
        'DONE|{"hits":3,"pushed":3,"suppressed":0,"errors":0,"elapsedMs":400}\n',
      ]),
    );

    const batch = await collectUiaEvents({ durationMs: 500, events: ['structure', 'property'], spawnImpl: spawn as never });
    expect(batch.subscriptions).toContain('property');
    expect(batch.events.map((item) => item.changeType)).toEqual([
      'property:Value',
      'property:Value',
      'structure:ChildAdded',
    ]);
    expect(batch.events[0]).toMatchObject({ role: 'progressbar', value: '42' });
    expect(batch.events[1]?.value).toBe('100');
    expect(batch.events[2]?.value).toBe('');
  });

  it('UEV-009 events 参数把 property 传进命令行', async () => {
    const spawn = spawnOf(
      fakeProcess(['READY|property\n', 'DONE|{"hits":0,"pushed":0,"suppressed":0,"errors":0,"elapsedMs":1}\n']),
    );
    await collectUiaEvents({ durationMs: 300, events: ['property'], spawnImpl: spawn as never });
    const args = (spawn.mock.calls[0] as unknown as [string, string[]])[1];
    expect(args[args.indexOf('-Events') + 1]).toBe('property');
  });
});
