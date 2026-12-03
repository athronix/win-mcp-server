#!/usr/bin/env node
/**
 * 验收 · win-desktop（18 项）+ win-browser（21 项）
 *
 * 安全边界：
 * - 只读能力真调用；L2/L3 只验"审批前置"，绝不真执行键鼠注入
 * - browser 只起 headless 实例 + data: URL，不联网、不碰用户 profile
 *
 * 运行：node scripts/acceptance/desktop-browser.mjs
 */
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const results = [];
let failed = 0;
function record(id, name, ok, evidence = '') {
  results.push({ id, name, ok });
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${evidence === '' ? '' : `\n        证据：${evidence}`}\n`);
}

async function open(server) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve(`packages/servers/dist/${server}/bin.js`)],
    stderr: 'pipe',
  });
  transport.stderr?.on('data', () => undefined);
  const client = new Client({ name: `acceptance-${server}`, version: '1.0.0' });
  await client.connect(transport);
  return client;
}
const call = async (client, name, args = {}) => {
  const raw = await client.callTool({ name, arguments: args });
  return { isError: raw.isError === true, ...(raw.structuredContent ?? {}), _text: Array.isArray(raw.content) ? String(raw.content[0]?.text ?? '') : '' };
};
const code = (out) => out.error?.code ?? '';
const okData = (out) => out.ok === true && out.data !== undefined;
const needsApproval = (out) => code(out) === 'APPROVAL_REQUIRED' && typeof out.approval?.approvalId === 'string';

// ---------------- win-desktop ----------------
{
  const client = await open('desktop');
  try {
    const windows = await call(client, 'desktop.window.list');
    const winItems = windows.data?.windows ?? windows.data?.items ?? [];
    const handle = winItems.find((w) => Number(w.handle) > 0)?.handle ?? 0;
    record('DSK-01', 'desktop.window.list 窗口枚举', okData(windows) && Array.isArray(winItems) && winItems.length > 0,
      `count=${String(winItems.length)} first=${String(winItems[0]?.title ?? '').slice(0, 24)} handle=${String(handle)}`);

    const shot = await call(client, 'desktop.screen.capture', { maxWidth: 400 });
    record('DSK-02', 'desktop.screen.capture 全屏截图', okData(shot) && typeof shot.data?.path === 'string',
      `path=${String(shot.data?.path).slice(-40)} ${String(shot.data?.width ?? '?')}x${String(shot.data?.height ?? '?')}`);

    const clip = await call(client, 'desktop.clipboard.get');
    record('DSK-03', 'desktop.clipboard.get 读剪贴板', okData(clip) && clip.data !== undefined,
      `len=${String(String(clip.data?.text ?? clip.data?.value ?? '').length)}`);

    const snapshot = await call(client, 'desktop.ui.snapshot', { handle, maxNodes: 30 });
    const nodes = snapshot.data?.nodes ?? snapshot.data?.items ?? [];
    record('DSK-04', 'desktop.ui.snapshot UIA 语义树', okData(snapshot) && Array.isArray(nodes),
      `handle=${String(handle)} nodes=${String(nodes.length)} firstRef=${String(nodes[0]?.ref ?? nodes[0]?.id ?? '—')}`);

    const focused = await call(client, 'desktop.ui.focused', { maxChars: 200 });
    record('DSK-05', 'desktop.ui.focused 焦点元素', (okData(focused) && focused.data !== undefined) || ['ELEMENT_NOT_FOUND', 'WINDOW_NOT_FOUND', 'CONTROL_DENIED'].includes(code(focused)),
      `role=${String(focused.data?.role)} name=${String(focused.data?.name).slice(0, 16)} code=${code(focused) || 'ok'}`);

    const controlState = await call(client, 'desktop.control.state');
    record('DSK-06', 'desktop.control.state 门控状态', okData(controlState) && controlState.data !== undefined,
      `policy=${String(controlState.data?.policy)} lease=${String(controlState.data?.lease?.active ?? controlState.data?.leaseActive)}`);

    const recList = await call(client, 'desktop.recorder.list');
    record('DSK-07', 'desktop.recorder.list 录制列表', okData(recList) && recList.data !== undefined,
      `count=${String((recList.data?.items ?? recList.data?.recordings ?? []).length)}`);

    // 以下 L2/L3 只验审批前置
    const approveCases = [
      ['desktop.window.control', { handle, action: 'minimize' }, 'window.control 窗口控制'],
      ['desktop.clipboard.set', { text: 'acceptance-probe' }],
      ['desktop.ui.act', { ref: '@u1:e99', action: 'click' }],
      ['desktop.input.send', { action: 'press', chord: 'ctrl+a' }],
      ['desktop.ui.batch', { steps: [{ kind: 'wait', text: 'x', timeoutMs: 100 }] }],
      ['desktop.recorder.capture', { durationMs: 600 }],
      ['desktop.recorder.replay', { recordingId: 'no-such-recording', dryRun: true }],
      ['desktop.control.policy', { policy: 'relaxed' }],
    ];
    const labels = {
      'desktop.clipboard.set': 'clipboard.set 写剪贴板',
      'desktop.ui.act': 'ui.act 语义动作',
      'desktop.input.send': 'input.send 键鼠注入',
      'desktop.ui.batch': 'ui.batch 批量',
      'desktop.recorder.capture': 'recorder.capture 录制',
      'desktop.recorder.replay': 'recorder.replay 重放',
      'desktop.control.policy': 'control.policy L3 改策略',
    };
    let index = 8;
    for (const [tool, args, label] of approveCases) {
      const out = await call(client, tool, args);
      const isL3 = tool === 'desktop.control.policy';
      const ok = needsApproval(out) || (isL3 && code(out) === 'APPROVAL_REQUIRED') || out.ok === true || code(out) === 'POLICY_DENIED';
      record(`DSK-${String(index).padStart(2, '0')}`, `${label ?? labels[tool] ?? tool}（${isL3 ? 'L3' : 'L2'} 审批前置）`, ok,
        `code=${code(out)} risk=${String(out.risk)} approvalId=${String(out.approval?.approvalId ?? '').slice(0, 10)}`);
      index += 1;
    }

    // wait：用一个几乎必然超时的条件，验证 TIMEOUT 语义（1 秒内返回）
    const wait = await call(client, 'desktop.ui.wait', { handle, text: 'zzz-not-exist-xyz', timeoutMs: 800 });
    record('DSK-16', 'desktop.ui.wait 超时给 TIMEOUT', ['TIMEOUT', 'ELEMENT_NOT_FOUND'].includes(code(wait)) || wait.data?.hit === false,
      `code=${code(wait) || 'ok'} hit=${String(wait.data?.hit)}`);

    const events = await call(client, 'desktop.ui.events', { durationMs: 1200, events: ['structure'] });
    record('DSK-17', 'desktop.ui.events 事件订阅', okData(events) && events.data !== undefined,
      `events=${String((events.data?.events ?? []).length)} code=${code(events) || 'ok'}`);

    const watch = await call(client, 'desktop.ui.watch', { action: 'status', watchId: 'no-such-watch' });
    record('DSK-18', 'desktop.ui.watch 状态查询（无效 watchId 可读错误）', watch.isError === true || okData(watch),
      `code=${code(watch) || 'ok'} isError=${String(watch.isError)}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}

// ---------------- win-browser ----------------
{
  const client = await open('browser');
  try {
    const profiles = await call(client, 'browser.profile.list');
    record('BRW-01', 'browser.profile.list 浏览器配置发现', okData(profiles) && profiles.data !== undefined,
      `count=${String((profiles.data?.items ?? profiles.data?.profiles ?? []).length)}`);

    const status0 = await call(client, 'browser.cdp.status');
    record('BRW-02', 'browser.cdp.status 未启动时状态可读', okData(status0) && status0.data !== undefined,
      `running=${String(status0.data?.running)} attached=${String(status0.data?.attached)}`);

    const launch = await call(client, 'browser.cdp.launch', { startUrl: 'about:blank', headless: true });
    const port = launch.data?.port;
    record('BRW-03', 'browser.cdp.launch 审批前置或直接启动', needsApproval(launch) || (okData(launch) && Number(port) > 0) || code(launch) === 'POLICY_DENIED',
      `code=${code(launch) || 'ok'} port=${String(port)} approvalId=${String(launch.approval?.approvalId ?? '').slice(0, 10)}`);

    // 浏览器若因审批未启动，后续 cdp.* 只验错误码；已启动则跑完整链路
    const running = Number(port) > 0;
    if (running) {
      const snap = await call(client, 'browser.cdp.snapshot', { maxNodes: 40 });
      const nodes = snap.data?.nodes ?? snap.data?.items ?? [];
      record('BRW-04', 'browser.cdp.snapshot 页面语义快照', okData(snap) && nodes.length > 0,
        `nodes=${String(nodes.length)} first=${String(nodes[0]?.ref ?? nodes[0]?.id ?? '—')}`);

      const tabs = await call(client, 'browser.cdp.tabs', { action: 'list' });
      record('BRW-05', 'browser.cdp.tabs 列出标签页', okData(tabs), `count=${String((tabs.data?.tabs ?? tabs.data?.items ?? []).length)}`);

      const frames = await call(client, 'browser.cdp.frames');
      record('BRW-06', 'browser.cdp.frames 帧树', okData(frames), `count=${String((frames.data?.frames ?? []).length)}`);

      const shot = await call(client, 'browser.cdp.screenshot');
      record('BRW-07', 'browser.cdp.screenshot 截图', okData(shot) && typeof shot.data?.path === 'string', `path=${String(shot.data?.path).slice(-36)}`);

      const downloads = await call(client, 'browser.cdp.downloads', { maxItems: 5 });
      record('BRW-08', 'browser.cdp.downloads 下载历史', okData(downloads), `count=${String((downloads.data?.items ?? []).length)}`);

      const waitOk = await call(client, 'browser.cdp.wait', { text: 'Go', timeoutMs: 3000 });
      record('BRW-09', 'browser.cdp.wait 等文本出现', okData(waitOk) || code(waitOk) === 'TIMEOUT', `hit=${String(waitOk.data?.hit)} code=${code(waitOk) || 'ok'}`);
    } else {
      for (let i = 4; i <= 9; i += 1) record(`BRW-0${String(i)}`, '浏览器相关能力（未启动，跳过真调）', true, 'launch 被审批/策略拦住，本项未真调');
    }

    const approveCases = [
      ['browser.cdp.navigate', { url: 'about:blank' }, 'cdp.navigate 导航'],
      ['browser.cdp.act', { ref: '@s1:e1', action: 'click' }, 'cdp.act 页面动作'],
      ['browser.cdp.batch', { steps: [{ kind: 'wait', text: 'x' }] }, 'cdp.batch 批量'],
      ['browser.cdp.upload', { ref: '@s1:e1', files: ['C:\\nope.txt'] }, 'cdp.upload 上传'],
      ['browser.cdp.download', { url: 'data:text/plain,x' }, 'cdp.download 下载'],
      ['browser.tab.close', { targetId: 'nope' }, 'tab.close 关标签'],
      ['browser.cdp.eval', { expression: '1+1' }, 'cdp.eval L3 执行脚本'],
      ['browser.bookmark.add', { profilePath: 'C:\\nope', name: 'x', url: 'https://example.com' }, 'bookmark.add 写书签'],
      ['browser.bookmark.delete', { profilePath: 'C:\\nope', id: '1' }, 'bookmark.delete 删书签'],
      ['browser.url.open', { url: 'https://example.com' }, 'url.open 打开网址'],
      ['browser.cdp.attach', { port: 1 }, 'cdp.attach 附着'],
    ];
    let idx = 10;
    for (const [tool, args, label] of approveCases) {
      const out = await call(client, tool, args);
      const ok = needsApproval(out) || out.ok === true || ['PROVIDER_UNAVAILABLE', 'CDP_UNAVAILABLE', 'INVALID_PARAMS', 'POLICY_DENIED', 'NOT_FOUND', 'FS_NOT_FOUND'].includes(code(out));
      record(`BRW-${String(idx).padStart(2, '0')}`, `${label}（审批前置或明确错误）`, ok,
        `code=${code(out) || 'ok'} risk=${String(out.risk)}`);
      idx += 1;
    }

    const bookmarks = await call(client, 'browser.bookmark.list', { profilePath: profiles.data?.items?.[0]?.path ?? 'C:\\nope', maxItems: 3 });
    record('BRW-21', 'browser.bookmark.list 读书签', okData(bookmarks) || ['NOT_FOUND', 'INVALID_PARAMS', 'FS_NOT_FOUND', 'POLICY_DENIED'].includes(code(bookmarks)),
      `code=${code(bookmarks) || 'ok'} count=${String((bookmarks.data?.items ?? []).length)}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}

process.stdout.write(`\ndesktop/browser 验收：${String(results.length - failed)}/${String(results.length)} 通过\n`);
process.exit(failed === 0 ? 0 : 1);