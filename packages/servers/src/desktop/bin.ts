#!/usr/bin/env node
import { runServer } from '../shared/runner.js';
import { desktopLaneOf } from '@win-mcp/core';
import { desktopCapabilities } from './capabilities.js';

const VERSION = '0.33.0';

const INSTRUCTIONS = [
  'win-mcp-desktop：桌面操作（截图 / 窗口 / 剪贴板 / UIA 语义树 / 受控键鼠 / 桌面门控）。',
  '桌面自动化的标准循环：desktop.ui.snapshot 拿带 ref 的语义树 → desktop.ui.act 按 ref 操作 → 读返回的 readback 验证 → UI 变化后重新快照。',
  'ref 形如 @s3:e12，只在生成它的快照内有效；裸 @e8 会被拒绝。跨快照使用会返回 STALE_REF，双胞胎元素会返回 AMBIGUOUS_TARGET —— 两者都应重新快照，不要猜。',
  '优先用语义动作（click 会先试 invoke/toggle/selection 控件模式），只有无控件模式时才回退物理鼠标；allowMouseFallback=false 可强制语义路径。',
  'desktop.ui.act 与 desktop.input.send 为 L2：首次返回 APPROVAL_REQUIRED，需用户确认后原样重发并带 __approvalId。',
  '两者还受桌面门控约束：按策略（relaxed/balanced/strict）可能弹倒计时对话框征求控制权。用户移动鼠标即夺回控制，后续调用返回 USER_CONTROL —— 这是正常语义，不是故障，别重试，先确认是否继续。',
  'denied 时返回 CONTROL_DENIED。无人值守场景由 WIN_MCP_DESKTOP_CONSENT_SECONDS=0 关闭弹窗（默认 10 秒）。',
  'desktop.control.policy 是 L3 强制人工审批：放宽门控等于允许 AI 静默干扰用户，不要代用户决定。',
  '别用反复快照来"等"：desktop.ui.wait 在服务端等条件成立（text/role/automationId，含 disappear），命中直接给你可用 ref，超时抛 TIMEOUT。',
  '门控租约生效期间屏幕边缘会出现琥珀色指示器（WIN_MCP_DESKTOP_INDICATOR=0 可关闭）；它只是提示，不拦截任何操作。',
  '要等很久（下载/编译/长任务）用 desktop.ui.watch：arm 一次记条件，之后反复 status 查（不受 60 秒请求上限约束），命中返回可用 ref 并自动移除。',
  'desktop.ui.watch 的 handle=-1 表示整个桌面，扫描量远大于单窗口；能拿到具体窗口句柄就别用 -1。',
  '本 server 的等待是"按需重查"而非事件推送（.NET UIA 事件在本机不回调，已实测），但语义等效且不会卡死。',
  '多步操作用 desktop.ui.batch（≤20 步，act/input/wait/snapshot，stopOnError 默认 true）：不是事务，已完成步骤不回滚。',
  '要看"这段时间界面发生了什么"用 desktop.ui.events（真实 UIA 事件，结构+焦点+property）：它能抓到存活几百毫秒的 toast/提示条，轮询会漏。代价是约 2 秒子进程启动开销，durationMs 别低于 1 秒。只等某个条件成立仍用 watch/wait。',
  '等"进度条到 100%"这类必须用 desktop.ui.events 的 events:["property"]——进度变化不产生结构事件，纯结构订阅看不到。property 回调量大，建议配合 roles 或 textContains 收窄。',
  '要复刻一套重复操作（填表、批处理）用 desktop.recorder.capture 录制 → desktop.recorder.replay 重放。重放按 (automationId 或 role+name) 在当前 UI 里找元素，所以窗口位置变了也能对上；先 dryRun=true 看计划能不能全对上。',
  '录制默认不记输入字符（captureText=false）；开启后屏幕上所有键盘输入含密码都会进结果，必须事先征得用户同意。录制结果只在内存，60 分钟不用就过期。',
  '截屏返回 PNG 文件路径（在 %TEMP% 下），不是 base64。',
].join('');

await runServer({
  name: 'win-mcp-desktop',
  version: VERSION,
  instructions: INSTRUCTIONS,
  buildCapabilities: ({ bridge }) => desktopCapabilities(bridge),
  // CL-037：UIA / 输入注入走独立进程，慢调用不阻塞主道（窗口/截图/剪贴板）
  lanes: { laneOf: desktopLaneOf },
});