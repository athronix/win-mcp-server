#!/usr/bin/env node
import { runServer } from '../shared/runner.js';
import { browserCapabilities } from './capabilities.js';

const VERSION = '0.21.0';

const INSTRUCTIONS = [
  'win-mcp-browser：浏览器操作。两条通道别混用：书签走 Bookmarks 文件（browser.bookmark.*），页面操作走 CDP（browser.cdp.*）。',
  '页面自动化标准循环：browser.cdp.launch → browser.cdp.snapshot 拿 @b<N>:e<M> ref → browser.cdp.act 操作 → 读 readback 或重新快照验证。',
  'CDP 默认用独立 profile（%LOCALAPPDATA%\\win-mcp\\browser-profile）：没有你的登录态与扩展，但也不会污染日常浏览器。',
  '要复用真实登录态：让用户先彻底退出浏览器，再以 --remote-debugging-port=<port> 启动，然后 browser.cdp.attach { port }。已有实例在跑时调试端口不会打开，这是最常见的踩坑点。',
  'ref 只对本次快照有效；导航或框架重建后必须重新快照，否则返回 STALE_REF。动作前的 expect 是字面断言（≤16 条），页面已变就失败而不是硬点。',
  'launch/navigate/act/tab.close 为 L2：首次返回 APPROVAL_REQUIRED，需用户确认后原样重发并带 __approvalId。browser.cdp.eval 是 L3，必须人工审批。',
  '导航 load 超时不等于失败（SPA 可能仍在加载）：先 snapshot 看实际状态，不要盲目重试导航。',
  '等待不要靠反复快照：browser.cdp.wait 支持 selector / text / urlContains，命中后附一份新快照（ref 可直接用），超时抛 TIMEOUT。',
  '动作前有前置检查（可见/启用/未被遮挡）：被遮挡返回 OCCLUDED 而不是假装点成功了；确认要冒险才用 force=true。',
  '同源 iframe 的元素已在 snapshot 里内联展开；**跨站 iframe（OOPIF）也已支持**——它们以独立 target 自动附着，快照会合并其节点（带 frame 字段），ref 可直接 act。browser.cdp.frames 的 operable 字段标明哪些 frame 能操作。',
  'OOPIF 支持嵌套（跨站里再套跨站）：每一层各自附着，frames() 的 parentId 是真实父 frame，深层元素照样能按 ref 操作。',
  '上传文件用 browser.cdp.upload：默认目录（用户目录 / 临时目录）内直接传，默认目录之外要带 allowOutsideDefault: true——这不是沙箱，是防止模型自作主张读用户没提到的位置。',
  '下载用 browser.cdp.download：默认落到 %LOCALAPPDATA%\\win-mcp\\downloads，改目录且越界时同样需要 allowOutsideDefault: true。返回 started=false 表示这段时间内根本没产生下载（多半点错了元素）；timedOut=true 表示还在下，稍后用 browser.cdp.downloads 再查。',
  '遮挡检测只在元素所属文档内判定：主文档的浮层盖住整个 iframe 时检测不到，表现为"点击成功但页面无反应"，需要先 snapshot 看遮挡。',
  '多步操作用 browser.cdp.batch（≤20 步，stopOnError 默认 true）。它不是事务：已完成的步骤不回滚。',
  '书签通道：先 browser.profile.list 拿 profilePath，再 bookmark.list/add/delete。修改前必须让用户关闭浏览器，否则浏览器退出会用内存状态覆盖 Bookmarks 文件。',
  '目标若是 Electron 桌面程序而非浏览器：UIA 通常拿不到语义树（desktop.ui.snapshot 会在 warnings 里说明），改用 CDP 连它的调试端口，不要硬啃 UIA。',
].join('');

await runServer({
  name: 'win-mcp-browser',
  version: VERSION,
  instructions: INSTRUCTIONS,
  buildCapabilities: ({ bridge }) => browserCapabilities(bridge),
});