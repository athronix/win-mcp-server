---
name: win-browser
description: 浏览器：配置/书签/打开 URL + CDP 页面自动化（导航/快照/动作/多 tab/OOPIF/上传下载/截图）。
tags: [windows, browser, cdp, bookmarks, chrome, edge, mcp]
triggers:
  - 书签 / 收藏夹
  - 打开网页
  - 网页点击 / 填表 / 抓内容
  - 多标签页
  - 文件上传 / 下载
  - 网页截图
requirements: [win-mcp-browser]
risk: L0-L2
---

# win-browser 场景手册

## 能力速查（21 项 · 按实现生成）

| 工具 | 风险 | 说明 |
|---|---|---|
| `browser.profile.list` | L0 | 列出本机 Chrome / Edge 的用户配置文件及其 Bookmarks 文件路径（只读 L0）。 |
| `browser.bookmark.list` | L0 | 读取指定配置的书签（书签栏/其它/移动端同步），返回扁平列表（id/名称/URL/所在文件夹），支持模糊过滤（只读 L0）。 |
| `browser.bookmark.add` | L2 | 向书签栏添加一个书签（L2，需审批；写入前自动备份到 %LOCALAPPDATA%\\win-mcp\\backups）。 |
| `browser.bookmark.delete` | L2 | 按 id 或 url 删除书签（L2，需审批；写入前自动备份）。 |
| `browser.url.open` | L1 | 用默认浏览器打开 http/https URL（L1）。 |
| `browser.cdp.status` | L0 | 查询调试实例是否在线、浏览器版本、可操作 target 列表与当前是否已附着页面（只读 L0）。 |
| `browser.cdp.launch` | L2 | 用独立 profile 启动 Edge/Chrome 并开放 CDP（L2 需审批）。 |
| `browser.cdp.attach` | L1 | 连接到用户自己启动的调试实例（--remote-debugging-port），从而复用真实登录态与本机 profile（L1）。 |
| `browser.cdp.navigate` | L2 | 让当前页面导航到指定 URL 并等待 load（L2 需审批）。 |
| `browser.cdp.snapshot` | L1 | 把当前页面折叠成带 ref 的语义节点列表（role/name/value/states/actions/bounds）。 |
| `browser.cdp.act` | L2 | 对快照 ref 执行 click/setValue/focus/scrollIntoView/getText/selectOption/subm… |
| `browser.cdp.frames` | L0 | 列出页面 frame 树（frameId/父 id/url/是否同源/是否 OOPIF/是否可操作），只读 L0。 |
| `browser.cdp.batch` | L2 | 一次调用按顺序执行多步（≤20 步），减少往返（L2 需审批）。 |
| `browser.cdp.upload` | L2 | 把本地文件塞进页面上的 `<input type=file>`（L2 需审批）。 |
| `browser.cdp.download` | L2 | 点击页面元素（或导航到下载地址）并等待下载完成（L2 需审批）。 |
| `browser.cdp.downloads` | L0 | 列出下载目录里的文件（按修改时间倒序），只读 L0。 |
| `browser.cdp.wait` | L1 | 在页面内等待条件成立（selector / 文本 / URL 片段），服务端阻塞到超时（L1）。 |
| `browser.cdp.screenshot` | L0 | 截取当前视口为 PNG 存到 %TEMP%，返回路径与字节数（只读 L0）。 |
| `browser.cdp.tabs` | L1 | 列出/切换/新建标签页（L1）。 |
| `browser.tab.close` | L2 | 关闭指定标签页（L2 需审批）。 |
| `browser.cdp.eval` | L3 | 在页面上下文执行任意 JS 并取回返回值（L3 强制人工审批）。 |

## SOP

### 页面自动化主流程
1. `browser.cdp.launch { headless?: false }` 起实例，或 `browser.cdp.attach` 复用已登录的浏览器
2. `browser.cdp.navigate { url }`
3. `browser.cdp.snapshot { }` → 带 ref 的语义树（含遮挡标记）
4. `browser.cdp.act { ref, action: "click" | "fill" | "select" }`
5. `browser.cdp.wait { for: "text" | "url", value }` → 等结果
6. `browser.cdp.screenshot { }` 留证据

### 多 tab 与 iframe
- `browser.cdp.tabs` 列表 / `browser.tab.close`
- 跨站 iframe（OOPIF）由 `browser.cdp.frames` 自动附着，ref 全局唯一，无需手工切 session
- 批量动作：`browser.cdp.batch { steps: [...] }`（任一步失败即停）

### 上传下载
- `browser.cdp.upload { ref, files }` → 默认拒可执行文件、>50MiB、越界路径；压缩包内含 exe 或宏会告警
- `browser.cdp.download { ref | url }` → 完成后检查 `suspicious`（true = 下到的可能是登录页）
- `browser.cdp.downloads` 查历史

## 不要做

- 不要用 `browser.cdp.eval` 图省事：它在页面上下文执行任意 JS，等同拿到登录态（风险接近 L3，见 IP-5）
- 不要跳过 snapshot 直接猜 ref（ref 只在本次快照有效）
- 下载"成功"不等于拿到了文件：看 `suspicious` 和 `kind`
- 登录态相关操作优先 `attach` 用户自己的浏览器，别在 `launch` 的新实例里重新登录
