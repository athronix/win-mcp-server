# 模块实现说明

> 版本 v0.25.0 · 2026-12-02
> 每个模块：**职责 / 关键实现 / 陷阱**。陷阱一栏都是真踩过的（对应 CL 文档里有细节）。
> 整体分层见 `ARCHITECTURE-overview.md`；能力清单见 `../04-peripherals/FUNCTION-SPEC.md`

## 一、`@win-mcp/core`（13 模块）

### contracts（零依赖类型层）

| 文件 | 职责 | 实现要点 | 陷阱 |
|---|---|---|---|
| `risk.ts` | L0-L3 与比较 | `rank()` 把字符串映射成数字，`maxRisk` 取大 | 新增等级必须同时改 `riskRank` 与 `isRiskLevel` |
| `errors.ts` | 31 个错误码（含 `FS_*` 5 个细分） | `makeError` / `isToolError` 用 `Symbol` 标记，避免与普通对象混淆 | 跨进程序列化会丢 Symbol 标记 —— 桥侧只能用 `code` 字符串 |
| `capability.ts` | `CapabilitySpec` / `Handler` | handler 返回 `{ data, effectState?, warnings? }` | handler 里抛 `ToolFailure` 会被 `toToolError` 保留码；抛普通 Error 会被降级成 `INTERNAL` |
| `envelope.ts` | 统一返回 | 三个工厂（成功 / 审批 / 错误） | 忘记带 `risk` 会让客户端看不到风险提示 |

### registry

`cap()` 归一化能力定义：ID 必须三段式、`risk` 必填、`handler` 必填。
`CapabilityRegistry` 只是 Map + 分组，**不做任何校验逻辑**（校验在 `cap()` 里，构造期就失败）。

### classify（判级）

`parser.ts` 优先用真 pwsh AST（`bridge/ast.ts`），失败回退保守规则（`fallbackParser`）。
14 条硬禁（`vocab.ts`）在任何时候都直接 blocked。

**陷阱**：AST 拿不到时（桥不可用）必须 fail-closed —— 早期版本回退到"允许"，被 CL-001 修掉。
**陷阱**：`$matches` 是 PowerShell 自动变量，同名局部变量会被覆盖（CL-011）。

### policy（拒绝优先）

`engine.ts` 的 7 步判定：命令形态 → 硬禁 → 路径白名单 → 目标保护 → 风险封顶 → 自定义规则 → 放行。
`3b/4b/4c` 是命令白名单、路径证据（`pathEvidence`）、HKLM 特判。

**陷阱**：路径前缀必须带分隔符比较（`C:\Users\ab` 不在 `C:\Users\a` 之内）——
朴素 `startsWith` 会误判（F-02）。

### approval（两阶段 + 哈希）

```
第一次调用：store.register(args) → 返回 approvalId（**不执行**）
第二次调用：store.consume(approvalId, args) → 命中则执行
```
`hashParams` 用 `canonicalJson`（键排序 + 剔除 undefined）保证稳定。
TTL 120s，一次性消费。

**陷阱**：`canonicalJson` 必须递归排序，否则 `{a,b}` 与 `{b,a}` 哈希不同 → 用户确认后重发反而失败。

### audit（HashChain）

每条记录 `hash = sha256(prevHash + canonical(entry))`；`verify(entries?)` 可校验任意前缀。
参数脱敏：键名命中 `/pass|token|secret|key/i` 的值替换为 `***`。

**落盘（CL-040）**：给了 `file` 才写 NDJSON；启动时读尾部 8KB 取最后一行续接 `seq`/`hash`；
写盘失败只置 `sinkBroken` 并诊断一次，不抛错（磁盘满不该拦业务）；`verifyFile()` 读全文件校验并回 `brokenAtSeq`。

**陷阱**：`entries()` 若返回内部数组，调用方 `push` 会破坏链 —— 必须返回拷贝（CL-001）。
**陷阱**：续接时 `seq` 必须基于文件最后一条，不能用内存长度 —— 否则重启后编号从 1 重来，链看着仍"合法"。

### guard（断言 + 账本）

`expect.ts`：能力可声明 ≤16 条断言（如"服务状态应为 stopped"），执行后回读校验。
`ledger.ts`：`effectState=unknown` 的调用记入账本，同参数重试会被拒（防止"以为没做，其实做了"）。

### taskmgr（信号量）

按分类限流：`DESKTOP=1`（键鼠/截图互斥）、`SYSTEM=N`、`BROWSER=N`。
**为什么桌面必须是 1**：两个 Agent 同时点鼠标，结果不可预测。

### transport（网关）

`registerCapabilityTools` 把每个能力注册成 MCP tool；`toCallResult` 转 envelope；
`startStdio` / `startHttp`（含 `/health`）；`instructions` 有 8KB 上限（超了客户端会截断）。

`skills.ts`（CL-035）负责把 SKILL.md 暴露成 resource/prompt：

| 函数 | 职责 | 陷阱 |
|---|---|---|
| `parseSopPrompts` | 抽 `## SOP` 下的 `### ` 小节 → prompt | 只认 `### `，更深的列表属于步骤内容 |
| `resolveSkillsRoot` | 从入口脚本向上找 `skills/`（最多 6 层） | 找不到只降级（少手册），不让 server 起不来 |
| `registerSkillSurface` | 注册手册/能力清单/深度手册 + N 个 prompt | server 名是 `win-mcp-system`，要取最后一段得 `system` |

**陷阱**：zod schema 默认会 strip 未声明字段，导致能力收不到参数 —— 必须 `.passthrough()`（CL-001）。
**陷阱**：`prompts`/`resources` 由 `transport/skills.ts` 注册（CL-035），手册缺失时只挂能力清单 —— 不要让它抛错，否则 tools 也起不来。

### bridge（PS 常驻桥）

`protocol.ts`：NDJSON 一行一条，`{id, type, params}` → `{id, ok, data}`。
`bridge.ts`：spawn + 分帧 + 超时 + 崩溃重启；`ast.ts` 把判级委托给 PS 的官方 AST。

`lane-router.ts`（CL-038）按函数名把调用分到独立进程：`BridgeLaneRouter` 实现与桥同形的
`call/start/stop/status`，desktop 用 `desktopLaneOf` 把 UIA/输入划到 `uia` 道。

**陷阱**：分道模式不能与桥判级同用（classifier 要 `parse`，router 不提供）—— runner 会在启动时直接退出。
**陷阱**：PowerShell 5.1 读无 BOM 的 UTF-8 会按 ANSI 解释 → 所有 `.ps1` 只写 ASCII 注释（见各文件头）。
**陷阱**：`runspace.Stop()` 打不断同步死循环，只能靠 Node 侧超时杀进程。

### plan（计划存储）

`planId = sha256(规范化后的计划内容)`，一次性 + TTL + LRU。
同一份计划重复生成得到同一个 id —— 这让"计划→确认→应用"能跨请求对上。

### desktop（桌面色）

| 文件 | 职责 | 陷阱 |
|---|---|---|
| `ref.ts` | `@u3:e12` ref 解析 | 快照只保留最近 8 份，旧 ref 会 `STALE_REF` |
| `io.ts` | 门控 IO 抽象（可注入） | 测试必须注入，不能真读桌面 |
| `gate.ts` | 三档策略 + 租约 + 夺回 | 夺回判定用 `idleMs < 600 && 距我方输入 > 900`；**外部进程注入的点击会被判成用户夺回**（CL-026 踩过） |
| `consent.ts` | 倒计时同意框 | 退出码 10=同意 / 11=拒绝 / 12=超时 / 13=不可用，不要按文案判 |
| `indicator.ts` | 琥珀边框 | 创建失败必须不影响门控（装饰性） |
| `control-policy.ts` | 控制分类表 | 未登记能力按 `direct`（fail-closed），新增能力必须登记 |
| `uia-events.ts` | UIA 事件行协议 | `property` 事件只读 eventArgs，别回查元素（会挂） |
| `recorder.ts` | 录制裁剪 | 见下 |

**recorder.ts 是这一层最复杂的**，四个函数各有陷阱：

| 函数 | 做什么 | 陷阱 |
|---|---|---|
| `foldActions` | 原始钩子事件 → 可重放动作 | 差分模式必须丢弃 `EDITING_VKS{8,46,13}`，否则 Backspace 双重删除（CL-030） |
| `diffText` | 前缀/后缀夹逼求插入/删除 | 不用 LCS：组字是"替换"，LCS 会得出更碎的结果 |
| `deriveEdits` | 采样序列 → 文本编辑段 | 切段必须按"值最后一次变化时刻"，按采样间隔永不成立（CL-030） |
| `insertFocusSteps` | 句柄变化处插 focus | 只有拿得到句柄的动作才能当锚点 |

## 二、`packages/servers`（6 server + shared）

### shared

`errors.ts`：`guard()` 统一捕获并转 `ToolFailure`；`toToolError` 先判 `ToolFailure` 再降级
（否则真实错误码会被吞成 `INTERNAL`，CL-012 踩过）。
`runner.ts`：能力 → 桥调用的薄封装。

### system（13 项）

`ps/modules/system.ps1` 18 个函数。服务控制走 `Set-Service` / `sc.exe` 双路径，进程结束前校验保护名单。
**陷阱**：`Win32_Service` 查询慢，用 `Get-Service` + `CimInstance` 混用时字段名不同。

### shell（4 项）

`bash-classify.ts` 对 bash 命令做独立分级（与 PowerShell 判级不同：管道、重定向、`$()` 都要看）。
`shell.cmd.invoke` 走 `cmd /c`，`shell.bash.invoke` 走 Git-Bash。

**陷阱**：`bash -lc` 会加载用户 profile，可能改变 PATH → 行为随用户环境漂移（已文档化）。

### apps（8 项）

`plan.ts` 出三分支：`blocked`（已装且同版本 / 有冲突）、`no-changes`、`ready`。
`apply` 接 planId，执行后回读版本。

**陷阱**：winget 的 `--accept-source-agreements` 不加会卡在交互提示（已在实现里固定加）。

### resource（9 项）

`cleanup.analyze` 只读扫描（按目录聚合体积），`execute` 只删 `targets` 里明确列出的路径。
`tune.*` 是声明式目录（`Get-TuningCatalog`）+ 快照 + 逆序回滚。

**陷阱**：回滚必须逆序（后做的先撤），否则服务依赖会打架（CL-014）。

### desktop（18 项）

`capabilities.ts` 是 6 个里最大的（约 1100 行），按能力域分节：截屏/窗口/剪贴板 → UIA → 输入 → 等待/事件/watch → 批量 → 录制 → 门控。

**关键实现**：
- `desktop.ui.snapshot` 把 UIA 树拍平成带 `depth` 的数组，ref 用 `@u<n>:e<m>`
- `desktop.ui.act` 优先 UIA 模式（invoke/toggle/value），无模式才回退鼠标
- `desktop.input.send` 的 `type` 用 `SendInput`（16 位 wScan）—— `keybd_event` 的 8 位 bScan
  会把中文拆成乱码（CL-031 修的）
- `desktop.recorder.*` 把裁剪逻辑放在 core（可单测），PS 侧只负责钩子

### browser（21 项）

`cdp.ts`（连接/发现）、`page.ts`（页面控制器：快照/act/wait/upload）、`runtime.ts`（生命周期/tab/下载）、
`fs.ts`（上传下载的文件策略）。

**关键实现**：
- 快照在页面里注入 `SNAPSHOT_SCRIPT`，返回可交互元素 + 遮挡信息
- OOPIF（跨站 iframe）：`Target.setAutoAttach` 递归附着，`parentSessionId` 串成树
- 遮挡传递：沿 parent chain 从最外层往里查，外层被盖则内层标 `hostCoveredAt`
- 上传：`DOM.setFileInputFiles` 需要 `objectId`，且要处理 iframe 里的 input
- 下载：`Browser.setDownloadBehavior` + `downloadWillBegin`/`downloadProgress` 双事件
- `eval-guard.ts`（CL-036）：7 类敏感 API（cookie/storage/network/dynamic-code/dynamic-import/credentials/form-dump）
  命中即 `POLICY_DENIED`，需 `allowSensitive`；返回值 >8KB 截断。**它不是沙箱**，只把"顺手写一句 fetch"变成"必须表明意图"

**陷阱**：`/json/list` 返回的 `id` 与 `Target.getTargets` 的 `targetId` 不是一回事（CL-016）。
**陷阱**：DevToolsActivePort 文件残留会让下次连接跑到旧实例（CL-012）。

## 三、`packages/core/ps`（PowerShell 侧 12 文件）

| 文件 | 职责 | 陷阱 |
|---|---|---|
| `ps-bridge.ps1` | 主循环 + AST + 模块白名单 + runspace | 只写 ASCII 注释；模块函数用点源加载（函数作用域拿不到导出） |
| `modules/system.ps1` | 18 函数 | `Get-ChildItem` 结果 `Add` 到 ArrayList 时 `[void]` 吞返回值 |
| `modules/shell.ps1` | Git-Bash 探测 + 执行 | 探测要缓存，每次扫盘太慢 |
| `modules/apps.ps1` | winget 5 函数 | winget 输出是本地化文本，只能靠退出码 + 正则宽松匹配 |
| `modules/resource.ps1` | 16 函数 | 磁盘/清理要处理长路径与权限拒绝 |
| `modules/desktop.ps1` | 窗口/截图/剪贴板/`Focus-Window` | `SetForegroundWindow` 受前台锁定，必须 `AttachThreadInput` + 回读验证 |
| `modules/desktop-uia.ps1` | 39 函数：UIA 树/ref/动作/输入/等待/watch/焦点文本 | `Rect.Empty` 的 `-Infinity` 强转 Int32 会崩（先判 NaN/Infinity） |
| `modules/browser.ps1` | 配置/书签/打开 URL | 书签解析要兼容 Chrome/Edge 的 JSON 差异 |
| `consent-dialog.ps1` | 同意框 | 退出码约定，不要按输出文案判 |
| `control-indicator.ps1` | 琥珀边框 | 点击穿透必须 `WS_EX_TRANSPARENT｜NOACTIVATE` |
| `uia-event-agent.ps1` | 事件代理 | `DoEvents()` 不派发 UIA 事件，必须 `Application.Run()`（CL-020 更正了 CL-017） |
| `uia-record-agent.ps1` | 低级钩子 | 回调内绝不能调 UIA（>100ms 会被系统卸钩子）；`vkCode 0/231` 是字符事件要过滤 |

## 四、模块间的三条硬约定

1. **core 不 import servers**：依赖单向。servers 可以 import core 的任何模块。
2. **PS 模块函数必须在 `ps-bridge.ps1` 白名单里**：否则 `FUNCTION_NOT_ALLOWED`。
3. **能力 ID 三段式且域前缀与目录一致**：`registry/cap()` 强制校验。

## 五、代码规模（实测 `wc -l`，v0.28.0）

| 区域 | 文件 | 行数 |
|---|---|---|
| `packages/core/src` | 39 | 5916 |
| `packages/servers/src` | 22 | 6126（`desktop/capabilities.ts` 单文件 1150+） |
| `packages/core/ps` | 12 | 5097 |
| `packages/core/tests` + `packages/servers/tests` | 35 | 6292 |
| `scripts` | 20 | 3506 |
| **合计** | **128** | **≈26 900** |

测试代码 / 实现代码 ≈ 0.52（6292 / 12039，不含 scripts）。
Node 侧（5916 + 6126）与 PowerShell 侧（5097）大致 2:1 ——
判级/审批/审计的复杂度**不在它该在的地方（PS）而在 Node**，这是有意的可测性设计：
Windows API 调用只是薄薄一层，所有"要不要做、做完算不算成功"都在可单测的一侧。
