# 产品功能规格：73 项能力

> 版本 v0.25.0 · 2026-12-02 · 依据 `packages/servers/src/*/capabilities.ts` 实际实现生成
> 产品视角见 `PRODUCT-MANUAL.md`；**本文是能力的唯一清单**，新增/删除能力必须同步这里
> （`npm run verify:skills` 会校验 skills 与本表的一致性，`verify:index` 校验条数）

## 一、怎么读这张表

| 列 | 含义 |
|---|---|
| 能力 ID | MCP tool 名，`<域>.<对象>.<动作>` 三段式 |
| 风险 | L0 只读直放 · L1 低危（记录即可）· L2 写入（两阶段审批）· L3 强制人工确认（不受 autoApprove 影响） |
| 破坏性 | 是否会改变系统状态。标"是"的能力一律 `destructive: true`，失误代价不可忽略 |
| 主要参数 | 输入 schema 的顶层字段（详细签名见源码 `inputSchema`） |
| 覆盖 | 该能力 ID 在自动化里的出现位置：`单测` / `冒烟` / `—`（未单独覆盖，见测试报告 §4） |

## 二、统一返回结构

所有能力返回同一个 envelope（`packages/core/src/contracts/envelope.ts`）：

```ts
{
  ok: boolean,
  data: unknown,                 // 能力自己的结果
  risk: 'L0'|'L1'|'L2'|'L3',
  effectState?: 'committed'|'unknown'|'rolled-back',
  applied?: unknown,             // 计划类能力的实际应用内容
  warnings?: string[],           // 不阻断但必须让调用方知道的事
  error?: { code, message, details? }
}
```

三条约定：

- **`effectState`**：写入类必须给。`unknown` 表示"可能做了也可能没做"（例如超时），
  调用方**不应盲目重试**（`guard/ledger.ts` 会记录并拦截）
- **`warnings`**：不做成败判断，但影响正确性的事（如"下载到的可能是登录页"）
- **`error.code`**：34 个错误码（`FS_*` 文件系统细分、`BASH_NOT_FOUND` / `WINGET_NOT_FOUND` 依赖缺失），**不要匹配文案**（文案随系统语言变）

### 文件系统类错误码（CL-040）

上传/下载路径相关的失败过去都塞在 `INVALID_PARAMS` / `POLICY_DENIED` 里，调用方只能匹配中文文案。现在按原因细分：

| 码 | 触发 | 恢复方式 |
|---|---|---|
| `FS_NOT_FOUND` | 文件不存在 / 读不到信息 | 检查路径 |
| `FS_SYMLINK` | 是符号链接 | 给真实文件路径 |
| `FS_OUT_OF_SCOPE` | 在默认目录之外 | `allowOutsideDefault: true` |
| `FS_TOO_LARGE` | 单文件 / 合计超过上限 | 调 `maxFileBytes` / `maxTotalBytes` |
| `FS_TYPE_REJECTED` | 扩展名不允许 / 可执行内容 / RTLO 伪装名 | `allowExecutable: true` 或换文件 |
| `BASH_NOT_FOUND` | Git-Bash 未安装或不在 PATH | 装 Git for Windows，或用 `shell.cmd.invoke` |
| `WINGET_NOT_FOUND` | winget 不可用（未装 App Installer） | 装 App Installer；装卸类能力不可用 |

## 三、能力清单

### win-system（13 项）

> 系统信息、服务、进程、事件日志、任务计划、注册表、启动项、网络、设置备份

| 能力 ID | 名称 | 风险 | 破坏性 | 主要参数 | 覆盖 |
|---|---|---|---|---|---|
| `system.info.get` | 系统概览 | L0 | 否 | — | 冒烟 |
| `system.service.list` | 服务列表 | L0 | 否 | filter, maxItems | — |
| `system.service.control` | 服务控制 | L2 | 是 | name, action | 冒烟 |
| `system.process.list` | 进程列表 | L0 | 否 | top, filter | — |
| `system.process.terminate` | 结束进程 | L2 | 是 | id, name, force | — |
| `system.eventlog.query` | 事件日志查询 | L0 | 否 | logName, level, maxEvents | — |
| `system.task.list` | 任务计划列表 | L0 | 否 | filter, maxItems | — |
| `system.registry.read` | 读注册表 | L0 | 否 | path, name | — |
| `system.registry.write` | 写注册表 | L2 | 是 | path, name, value | 冒烟 |
| `system.startup.list` | 启动项列表 | L0 | 否 | — | — |
| `system.network.get` | 网络配置 | L0 | 否 | — | — |
| `system.backup.list` | 备份列表 | L0 | 否 | maxItems | 冒烟 |
| `system.backup.restore` | 回滚设置备份 | L2 | 是 | backupId | 冒烟 |

### win-shell（4 项）

> 命令通道（bash / cmd）与静态分级

| 能力 ID | 名称 | 风险 | 破坏性 | 主要参数 | 覆盖 |
|---|---|---|---|---|---|
| `shell.env.info` | Shell 环境信息 | L0 | 否 | — | — |
| `shell.cmd.analyze` | 命令预检 | L0 | 否 | command | — |
| `shell.cmd.invoke` | 执行 PowerShell 命令 | L1 | 是 | command, runAsAdmin, timeoutMs | 冒烟 |
| `shell.bash.invoke` | 执行 Git-Bash 命令 | L1 | 是 | command, timeoutMs | — |

### win-apps（8 项）

> 应用清单、winget 查询/安装/卸载、计划式安装

| 能力 ID | 名称 | 风险 | 破坏性 | 主要参数 | 覆盖 |
|---|---|---|---|---|---|
| `apps.list.installed` | 已安装应用 | L0 | 否 | filter, maxItems | — |
| `apps.winget.info` | winget 环境 | L0 | 否 | — | — |
| `apps.winget.search` | 搜索软件包 | L0 | 否 | query | — |
| `apps.winget.install` | 安装软件包 | L2 | 是 | id | — |
| `apps.winget.uninstall` | 卸载软件包 | L2 | 是 | id | — |
| `apps.app.launch` | 启动应用 | L1 | 否 | name, arguments | — |
| `apps.winget.plan` | 生成 winget 计划 | L1 | 否 | operation, ids | 冒烟 |
| `apps.winget.apply` | 执行 winget 计划 | L2 | 是 | planId, operation, ids, confirm | 冒烟 |

### win-resource（9 项）

> 资源指标、磁盘、清理、调优目录与快照回滚

| 能力 ID | 名称 | 风险 | 破坏性 | 主要参数 | 覆盖 |
|---|---|---|---|---|---|
| `resource.metrics.get` | 资源指标 | L0 | 否 | — | — |
| `resource.disk.space` | 磁盘空间 | L0 | 否 | — | — |
| `resource.cleanup.analyze` | 清理分析 | L0 | 否 | — | — |
| `resource.cleanup.execute` | 清理用户临时文件 | L2 | 是 | maxDelete | — |
| `resource.tune.catalog` | 调优目录 | L0 | 否 | — | 冒烟 |
| `resource.tune.plan` | 生成调优计划（含快照） | L1 | 否 | keys | 冒烟 |
| `resource.tune.apply` | 执行调优计划 | L2 | 是 | planId, keys, confirm | 冒烟 |
| `resource.tune.rollback` | 一键回滚调优 | L2 | 是 | snapshotId | 冒烟 |
| `resource.tune.snapshots` | 调优快照列表 | L0 | 否 | maxItems | 冒烟 |

### win-desktop（18 项）

> 截屏、窗口、剪贴板、UIA 语义树与键鼠、门控、事件、录制回放

| 能力 ID | 名称 | 风险 | 破坏性 | 主要参数 | 覆盖 |
|---|---|---|---|---|---|
| `desktop.screen.capture` | 截屏 | L0 | 否 | maxWidth | — |
| `desktop.window.list` | 窗口列表 | L0 | 否 | filter, maxItems | — |
| `desktop.window.control` | 窗口控制 | L2 | 是 | handle | — |
| `desktop.clipboard.get` | 读剪贴板 | L0 | 否 | — | — |
| `desktop.clipboard.set` | 写剪贴板 | L1 | 否 | text | — |
| `desktop.ui.snapshot` | UIA 语义树快照 | L0 | 否 | handle, maxDepth, maxNodes, includeOffscreen, filter | 冒烟 |
| `desktop.ui.focused` | 读取焦点元素 | L1 | 否 | maxChars | 冒烟 |
| `desktop.ui.act` | 按 ref 操作元素 | L2 | 是 | ref, text | 冒烟 |
| `desktop.input.send` | 键盘鼠标注入 | L2 | 是 | action, chord, text, x, y, toX, toY, button, delta | 冒烟 |
| `desktop.ui.batch` | 批量桌面动作 | L2 | 是 | stopOnError | 冒烟 |
| `desktop.ui.wait` | 等待 UI 条件 | L0 | 否 | handle, text, role, automationId, disappear, timeoutMs, pollMs, maxNodes, maxDepth | — |
| `desktop.ui.events` | 采集 UIA 原生事件 | L0 | 否 | durationMs, handle, roles, textContains, maxEvents | — |
| `desktop.ui.watch` | 跨请求等待（arm/status） | L0 | 否 | action, watchId, handle, text, role, automationId, disappear, maxNodes, maxDepth, ttlMinutes | — |
| `desktop.recorder.capture` | 录制用户操作 | L2 | 是 | durationMs, captureText, captureKeyboard, maxActions | 冒烟 |
| `desktop.recorder.list` | 录制列表 | L0 | 否 | — | 冒烟 |
| `desktop.recorder.replay` | 重放录制 | L2 | 是 | recordingId, dryRun, stopOnError | 冒烟 |
| `desktop.control.state` | 桌面控制状态 | L0 | 否 | — | — |
| `desktop.control.policy` | 设置桌面门控策略 | L3 | 是 | policy | — |

### win-browser（21 项）

> 浏览器配置/书签/打开 URL、CDP 页面自动化、文件上传下载

| 能力 ID | 名称 | 风险 | 破坏性 | 主要参数 | 覆盖 |
|---|---|---|---|---|---|
| `browser.profile.list` | 浏览器配置文件 | L0 | 否 | — | — |
| `browser.bookmark.list` | 书签列表 | L0 | 否 | profilePath, filter, maxItems | — |
| `browser.bookmark.add` | 添加书签 | L2 | 是 | profilePath, name, url | — |
| `browser.bookmark.delete` | 删除书签 | L2 | 是 | profilePath, id, url | — |
| `browser.url.open` | 打开网页 | L1 | 否 | url | — |
| `browser.cdp.status` | CDP 连接状态 | L0 | 否 | — | — |
| `browser.cdp.launch` | 启动调试浏览器 | L2 | 是 | startUrl, headless, userDataDir | 冒烟 |
| `browser.cdp.attach` | 附着到已有调试端口 | L1 | 否 | port | — |
| `browser.cdp.navigate` | 导航 | L2 | 是 | url | 冒烟 |
| `browser.cdp.snapshot` | DOM 语义快照 | L1 | 否 | maxNodes, maxDepth | 冒烟 |
| `browser.cdp.act` | 按 ref 操作页面元素 | L2 | 是 | ref, action, text | 冒烟 |
| `browser.cdp.frames` | frame 列表 | L0 | 否 | — | 冒烟 |
| `browser.cdp.batch` | 批量动作 | L2 | 是 | stopOnError | — |
| `browser.cdp.upload` | 上传文件到 file input | L2 | 是 | ref, files | 冒烟 |
| `browser.cdp.download` | 触发并等待下载 | L2 | 是 | ref, url, downloadPath, allowOutsideDefault, timeoutMs | 冒烟 |
| `browser.cdp.downloads` | 下载目录列表 | L0 | 否 | path, allowOutsideDefault, maxItems | 冒烟 |
| `browser.cdp.wait` | 等待页面条件 | L1 | 否 | selector, text, urlContains, timeoutMs, pollMs, withSnapshot | — |
| `browser.cdp.screenshot` | 页面截图 | L0 | 否 | — | — |
| `browser.cdp.tabs` | 标签页管理 | L1 | 否 | action, targetId, url | — |
| `browser.tab.close` | 关闭标签页 | L2 | 是 | targetId | — |
| `browser.cdp.eval` | 执行页面脚本 | L3 | 是 | expression | 冒烟 |

## 四、按场景的组合建议

### 系统排障

```
system.info.get → system.service.list → system.eventlog.query
                → system.process.list（按 CPU/内存排序）
```
只读四连，全是 L0，可以放心让 Agent 自己跑。

### 软件安装（可预判、可回滚）

```
apps.winget.search → apps.winget.plan → （用户确认）→ apps.winget.apply
                                          └─ 失败时：system.backup.list → backup.restore
```
`plan` 的三分支（`blocked` / `no-changes` / `ready`）是核心：**不要跳过 plan 直接 install**。

### 磁盘清理（先分析后动手）

```
resource.cleanup.analyze → （用户勾选）→ resource.cleanup.execute
```
`analyze` 只读且给分级建议；`execute` 是 L2，必须带明确的 `targets`。

### 桌面自动化（语义优先，坐标兜底）

```
desktop.window.list → desktop.ui.snapshot → desktop.ui.act { ref }
                                          └─ 元素找不到时才用 desktop.input.send { x,y }
```
用 ref 的收益：窗口移动、分辨率变化都不影响；坐标点击只在自绘控件上兜底。

### 网页自动化

```
browser.cdp.launch | attach → navigate → snapshot → act → wait → screenshot
```
`attach` 复用用户已登录的浏览器（CL-016），`launch` 起独立实例。
多 tab 用 `tabs` / `tab.close`；跨站 iframe 由 `frames` 自动附着，无需手工处理。

### 录制回放

```
desktop.recorder.capture（限 handle！）→ recorder.replay { dryRun: true } → recorder.replay
```
`dryRun` 会告诉你每一步能不能按语义对上，避免"以为能重放，实际点错地方"。

## 五、风险与审批矩阵

| 风险 | 数量 | 谁把关 | 典型能力 |
|---|---|---|---|
| L0 | 34 | 无人（直放） | 所有 `*.list` / `*.get` / `snapshot` / `analyze` |
| L1 | 12 | 记录 | `clipboard.set`、`url.open`、`ui.focused`、`recorder.capture` |
| L2 | 25 | 两阶段审批（参数哈希 + TTL 120s + 一次性） | 服务控制、结束进程、写注册表、键鼠注入、下载、上传 |
| L3 | 2 | **强制人工**（`forceApproval`，绕过 autoApprove） | `desktop.control.policy`、`system.backup.restore` |

> 门控（`desktop.control.*`）是**第二道闸**：即使能力审批通过，若用户正在操作桌面，
> 直接输入类能力仍会要求租约（`USER_CONTROL`）。

## 六、能力演进规则

新增或修改能力时：

1. 先在 `docs/04-peripherals/FUNCTION-SPEC.md`（本文件）登记，再改代码（DDD 原则 7）
2. 在 `packages/core/src/desktop/control-policy.ts` 登记控制分类（desktop 域）
3. 更新对应 `skills/<server>/SKILL.md` 的工具表（`verify:skills` 强制）
4. 在 `.dev/project-dir-file-index.md` 更新能力数
5. 加测试：至少一条能力层用例（schema 默认值 / 错误映射 / effectState）