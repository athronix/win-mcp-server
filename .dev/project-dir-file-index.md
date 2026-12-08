# 项目目录与文件索引

> 最后更新：2026-12-02 · 版本 v0.36.0
> 维护规则：任何源文件/脚本/测试/文档的新增或删除，必须在本文件登记（DDD 原则 5）。
> 校验方式：逐目录 `ls` 与本文条目比对，条目数与 `vitest` 输出必须一致。

## 根目录

| 路径 | 说明 |
|---|---|
| `package.json` | npm workspaces 根配置；scripts：build / typecheck / test / smoke×11 / verify:docs / check / check:gui |
| `package-lock.json` | workspace 锁文件 |
| `tsconfig.base.json` | 共享 TS 编译选项（strict + noUncheckedIndexedAccess） |
| `vitest.config.ts` | 测试配置（覆盖 packages/*/tests） |
| `README.md` | 对外项目说明（版本、能力表、快速开始、安全模型、路线图） |
| `.gitignore` | node_modules / dist / coverage / .env |
| `.dev/` | DDD 六索引（本文件 + docs-index + project-dev-status + changed-log + changing-log + README） |
| `docs/` | DDD 文档：01-investigation / 02-design / 03-verification / 04-peripherals / 05-delivery / changes |
| `packages/core/` | `@win-mcp/core` 共享底座（库，不是第 7 个 server） |
| `packages/servers/` | `@win-mcp/servers`：6 个业务 server，各自独立 bin 入口 |
| `bin/` | 运维命令（`winmcp-ctl` 入口 + 共用工具） |
| `scripts/` | 冒烟脚本（11 个 .mjs）+ 冒烟用靶子/工具（4 个 .ps1） |
| `skills/` | 6 个场景手册（CL-009 交付物） |
| `.env.example` | 9 个 WIN_MCP_* 变量的模板（.env 本身已 gitignore） | CL-047 |
| `evaluations/win-mcp-system.xml` | MCP 能力评测 10 题（只读、稳定、可验证；mcp-builder Phase 4） | CL-042 |
| `examples/` | 演示 server 与客户端接入配置 |

## `packages/core/src/`（13 模块 + 入口）

### contracts（零依赖类型层）

| 文件 | 职责 | 需求 |
|---|---|---|
| `contracts/risk.ts` | RiskLevel、rank、比较 | FR-102 |
| `contracts/errors.ts` | 31 个错误码（含 5 个 `FS_*` 细分）+ `makeError`/`isToolError` | FR-109 / CL-040 |
| `contracts/capability.ts` | Domain/CapabilitySpec/Capability/Handler/EffectState | FR-101 |
| `contracts/envelope.ts` | 统一返回、ApprovalPayload、三个 envelope 工厂 | FR-109 |
| `contracts/index.ts` | 汇总导出 | — |

### 治理链

| 文件 | 职责 | 需求 |
|---|---|---|
| `registry/cap.ts` | `cap()` 归一化、ID 校验、分组、`InvalidCapabilityIdError` | FR-101 |
| `registry/registry.ts` | `CapabilityRegistry` | FR-101 |
| `classify/vocab.ts` | L0-L3 词表、14 条硬禁 | FR-102 |
| `classify/parser.ts` | `CommandParser` + 保守 fallback（含 dynamicCalls） | FR-102 |
| `classify/command.ts` | `analyzeCommand()` 判级主流程 | FR-102 |
| `policy/glob.ts` | glob / 路径抽取 / 命令识别 | FR-103 |
| `policy/defaults.ts` | 默认红线 + `mergePolicy`（数组并集） | FR-103 |
| `config/env.ts` | `.env` 集中配置（CL-047）：查找优先级、解析、不覆盖系统值、日志脱敏 | CL-047 |
| `policy/registry-path.ts` | 注册表路径归一化（策略侧，与 PS 侧规则一致；CL-043） | CL-043 |
| `policy/engine.ts` | `PolicyEngine.evaluate()`（7 步 + 3b/4b/4c） | FR-103 |
| `approval/hash.ts` | `canonicalJson` + `hashParams` | FR-104 |
| `approval/store.ts` | 审批表、TTL、一次性消费 | FR-104 |
| `approval/policy-control.ts` | 防自我放权判定 | FR-104 |
| `approval/gate.ts` | 8 步编排（`run` / `runPolicyControl`） | FR-104 |
| `audit/chain.ts` | HashChain、脱敏、`verify(entries?)`、可选落盘 + `verifyFile()` | FR-105 / CL-040 |
| `guard/expect.ts` | `expect[]` 断言求值（≤16 条） | FR-106 |
| `guard/ledger.ts` | effect_state 账本、禁盲重试 | FR-106 |
| `taskmgr/semaphore.ts` | 分类信号量（DESKTOP=1 等） | FR-107 |
| `transport/skills.ts` | skills 的 MCP 暴露面：resource（手册全文/能力清单）+ prompt（SOP 小节）生成（CL-035） |
| `transport/gateway.ts` | 工具注册、`toCallResult`、stdio/HTTP、`PolicyControlProvider` | FR-108 |
| `util/ids.ts` | traceId / approvalId / actionId | — |

### 桥与计划

| 文件 | 职责 | 需求 |
|---|---|---|
| `bridge/protocol.ts` | NDJSON 请求编码、响应容错解析 | CL-002 |
| `bridge/bridge.ts` | `PowerShellBridge`（spawn / 分帧 / 超时 / 重启 / 回退） | CL-002 |
| `bridge/ast.ts` | `parseWithBridge` / `analyzeCommandWithBridge` / `createBridgeClassifier` | CL-002 |
| `bridge/lane-router.ts` | 桥分道：按函数名路由到独立进程，慢道不阻塞主道（CL-038） |
| `bridge/errors.ts` | `BridgeError` 与桥错误码映射（`bridgeErrorToCode`） | CL-002 |
| `plan/store.ts` | planId 规范化指纹 + 一次性 + TTL + LRU（CL-013） | CL-013 |

### 桌面域（CL-011 ~ CL-026）

| 文件 | 职责 | CL |
|---|---|---|
| `desktop/ref.ts` | `@u<N>:e<M>` ref 解析与快照表 | CL-011 |
| `desktop/io.ts` | 桌面状态读取/写入的最小接口（可注入，测试不必起桥） | CL-011 |
| `desktop/gate.ts` | 三档门控、租约、夺回判定（STEAL_IDLE_MS / OWN_GRACE_MS） | CL-011 / CL-015 |
| `desktop/consent.ts` | 独立进程倒计时同意框（退出码 10/11/12/13） | CL-011 |
| `desktop/indicator.ts` | 琥珀边缘指示器（`WIN_MCP_DESKTOP_INDICATOR=0` 可关） | CL-015 |
| `desktop/control-policy.ts` | CONTROL_TABLE（direct/possible/other），未登记 fail-closed；`desktop.ui.focused` 归 other | CL-011 / CL-031 |
| `desktop/uia-events.ts` | UIA 事件行协议解析、property 快速路径 | CL-017 / CL-020 / CL-021 |
| `desktop/recorder.ts` | 录制裁剪：`foldActions` / `diffText` / `deriveEdits` / `RecordingStore`；差分模式编辑键去重、delete 步 | CL-023 / CL-026 / CL-030 |
| `core/src/index.ts` | 包公开 API | — |

## `packages/core/ps/`（PowerShell 侧）

| 文件 | 职责 |
|---|---|
| `ps-bridge.ps1` | NDJSON 主循环；`ping/info/parse/invoke/module`；官方 AST 解析；独立 runspace 受控执行 + 超时 Stop（全英文输出，兼容 PS 5.1 编码）；模块函数白名单 |
| `modules/system.ps1` | 18 个函数（13 个对外能力：概览/服务/进程/事件日志/任务/注册表读写/启动项/网络/备份恢复） |
| `modules/shell.ps1` | Git-Bash 探测与 `bash -lc` 受控执行 |
| `modules/apps.ps1` | winget 查询/计划/应用/已装精确检测、启动应用 |
| `modules/resource.ps1` | 指标/卷空间/清理分析/临时文件清理/调优目录/快照/回滚 |
| `modules/desktop.ps1` | 截图/窗口枚举/窗口控制/`Focus-Window`（AttachThreadInput + 回读验证）/剪贴板/门控状态 |
| `modules/desktop-uia.ps1` | UIA 语义树、ref 解析、动作执行、键鼠注入（`SendInput` 送 Unicode 单元）、等待、watch、坐标反查、`Get-UiFocusedText` |
| `modules/browser.ps1` | 浏览器配置/书签/打开 URL（CDP 部分在 Node 侧） |
| `consent-dialog.ps1` | 门控同意框（独立进程，倒计时，退出码约定） |
| `control-indicator.ps1` | 琥珀边缘指示器（`WS_EX_TRANSPARENT｜NOACTIVATE｜TOOLWINDOW`） |
| `uia-event-agent.ps1` | STA + `Application.Run()` 事件代理；行协议 `READY｜` / `EVT｜` / `DONE｜` |
| `uia-record-agent.ps1` | 低级钩子录制代理；只记坐标 + `WindowFromPoint`，语义由 Node 侧异步反查 |

## `packages/core/tests/`（22 文件 / 280 条）

| 文件 | 条数 | 覆盖 |
|---|---|---|
| `registry.test.ts` | 10 | R-01..R-10 |
| `classify.test.ts` | 23 | C-01..C-23 |
| `policy.test.ts` | 24 | P-01..P-24（含 pathEvidence） |
| `approval.test.ts` | 13 | A-01..A-13 |
| `audit.test.ts` | 6 | U-01..U-06 |
| `guard.test.ts` | 9 | G-01..G-09 |
| `semaphore.test.ts` | 5 | S-01..S-05 |
| `gate.test.ts` | 16 | T-01..T-16 |
| `gateway.test.ts` | 9 | G-T1..G-T6 |
| `protocol.test.ts` | 6 | P-01..P-06（NDJSON） |
| `bridge.test.ts` | 10 | B-01..B-10（假进程） |
| `ast-bridge.test.ts` | 12 | R-01..R-12（真机 pwsh） |
| `desktop-gate.test.ts` | 27 | 门控三档 / 租约 / 夺回 / 策略表 |
| `desktop-policy.test.ts` | 12 | CONTROL_TABLE 分类与 fail-closed |
| `desktop-indicator.test.ts` | 10 | 指示器生命周期（失败不影响门控） |
| `plan.test.ts` | 14 | planId 指纹 / 一次性 / TTL / LRU |
| `uia-events.test.ts` | 9 | 事件行协议 / property 快速路径 |
| `env.test.ts` | 9 | `.env` 解析 / 不覆盖系统值 / 敏感键脱敏（CL-047） |
| `audit-file.test.ts` | 7 | 审计落盘：续接 / 篡改定位 / 降级 / 尾部损坏（CL-040） |
| `lane-router.test.ts` | 6 | 桥分道路由 / 懒启动 / 并发不阻塞 / 桌面分道规则（CL-038） |
| `skills-surface.test.ts` | 13 | SOP 解析 / 目录加载 / 能力清单 / 注册（CL-035） |
| `recorder.test.ts` | 30 | 折叠聚合 / focus 插入 / 文本差分 / 删除段（delete） |

## `packages/servers/src/`（7 目录 21 文件）

| 文件 | 能力数 | 职责 |
|---|---|---|
| `system/capabilities.ts` + `system/bin.ts` | 13 | 概览/服务/进程/事件日志/任务/注册表/启动项/网络/设置备份 |
| `shell/capabilities.ts` + `shell/bash-classify.ts` + `shell/bin.ts` | 4 | Git-Bash 受控执行 + bash 危险语法分级 |
| `apps/capabilities.ts` + `apps/plan.ts` + `apps/bin.ts` | 8 | winget 查询/计划/应用、应用清单、启动应用 |
| `resource/capabilities.ts` + `resource/bin.ts` | 9 | 指标/卷空间/清理分析/清理/调优目录/计划/应用/回滚/快照 |
| `desktop/capabilities.ts` + `desktop/bin.ts` | 18 | 截图/窗口/剪贴板/UIA 快照/act/wait/watch/events/batch/input/control/recorder |
| `browser/capabilities.ts` + `browser/bin.ts` | 21 | 配置/书签/打开 URL/CDP（status/launch/attach/navigate/snapshot/act/wait/frames/batch/screenshot/tabs/eval/upload/download/downloads/tab.close） |
| `browser/cdp.ts` | — | CDP 连接（`swapLoopbackHost` / `connectEndpoint` / `fetchVersion` / `targetIdOf`） |
| `browser/page.ts` | — | PageController：快照合并 / OOPIF / 遮挡传递 / act / wait / upload |
| `browser/runtime.ts` | — | 浏览器生命周期、tab 管理、下载监听与完成判定 |
| `browser/eval-guard.ts` | — | eval 脚本内容护栏：7 类敏感 API 检测（CL-036） |
| `browser/fs.ts` | — |（上传路径/内容/容器策略，拒绝码为 `FS_*` 系列） | 上传路径+内容策略（大小/可执行/RTLO 伪装/白名单/zip 中央目录扫描）、下载结果识别、文件头嗅探 |
| `shared/errors.ts` | — | `guard()` / `toToolError()` / ToolFailure 直通 |
| `shared/runner.ts` | — | 能力 → 桥调用的统一封装 |
| `servers/src/index.ts` | — | `@win-mcp/servers` 包公开 API（6 个 server 的能力工厂 + runServer） |

## `packages/servers/tests/`（14 文件 / 171 条）

| 文件 | 条数 | 覆盖 |
|---|---|---|
| `system.test.ts` | 7 | system 能力参数与错误映射 |
| `shell.test.ts` | 17 | bash 分级 / 硬禁 / 执行路径 |
| `apps-plan.test.ts` | 16 | winget 计划三分支（blocked/no-changes/ready） |
| `apps-resource.test.ts` | 9 | 应用清单 + 资源目录 |
| `resource-tune.test.ts` | 11 | 调优计划 / 快照 / 回滚顺序 |
| `desktop-batch.test.ts` | 5 | 批量动作与停止条件 |
| `desktop-browser.test.ts` | 9 | 桌面/浏览器能力表与风险等级 |
| `desktop-watch.test.ts` | 6 | 跨请求 watch 生命周期 |
| `cdp.test.ts` | 28 | CDP 客户端 / ref / 断言 / 快照脚本 |
| `cdp-oopif.test.ts` | 9 | OOPIF 附着 / 父子关系 / 子树摘除 |
| `cdp-occlusion.test.ts` | 7 | 嵌套遮挡按父 session 分组 + 传递 |
| `cdp-upload.test.ts` | 10 | 上传 session 路由 / objectId 链路 |
| `browser-eval-guard.test.ts` | 8 | eval 敏感 API 拦截 / 误伤边界 / 扫描上限（CL-036） |
| `browser-fs.test.ts` | 29 | 路径策略 + 内容校验 + 压缩包/RTLO 扫描 + 下载识别 |

## `bin/`（1 个命令 + 1 个共用模块）

| 文件 | 用途 | 引入 |
|---|---|---|
| `bin/winmcp-ctl.mjs` | `winmcp-ctl` 入口：install/uninstall/start/stop/restart/status/logs/token/env/url/update/help 路由 + 输出格式化 | CL-048 |
| `bin/ctl-shared.mjs` | ctl 共用：路径（`~/.win-mcp/`）、state.json、日志 tail、`.env` 读写（tmp+rename）、进程（isAlive / taskkill 树）、`/health` 探测 | CL-048 |
## `scripts/`

| 文件 | 用途 |
|---|---|
| `smoke.mjs` | P0 12 项冒烟（真实 MCP stdio 客户端 + HTTP `/health`） |
| `smoke-bridge.mjs` | 6 项桥冒烟（真机 pwsh + gate 贯通） |
| `smoke-cdp.mjs` | 20 项 CDP（headless，不联网） |
| `smoke-oopif.mjs` | 14 项跨站 iframe（本地双栈 server，含遮挡） |
| `smoke-browser-fs.mjs` | 30 项嵌套 OOPIF + 上传内容校验 + 下载识别（headless） |
| `smoke-desktop.mjs` | 18 项 UIA 语义树 / ref / 门控 / watch / batch（真机） |
| `smoke-uia-events.mjs` | 12 项 UIA 原生事件（真机） |
| `smoke-recorder.mjs` | 14 项录制 → 计划 → 重放 + 窗口切换/文本差分（真机） |
| `smoke-plan.mjs` | 16 项 winget 计划 + 注册表备份回滚（真机） |
| `smoke-tune.mjs` | 12 项资源调优快照与回滚（真机） |
| `verify-doc-api.mjs` | 45 个关键 API 文档-代码一致性门禁 |
| `verify-index.mjs` | 索引自检门禁：六索引齐全 / 版本一致 / 文件覆盖 / 引用存在 / 测试条数 / 文档登记（BL-4） |
| `list-surface.mjs` | 能力面清点：逐 server 列 tools/prompts/resources（验收清单阶段） | CL-043 |
| `acceptance/system.mjs` | 验收：win-system 14 项（含审批前置与状态未变） | CL-043 |
| `acceptance/shell-apps-resource.mjs` | 验收：shell/apps/resource 23 项 | CL-043 |
| `acceptance/desktop-browser.mjs` | 验收：desktop/browser 39 项 | CL-043 |
| `acceptance/guidance.mjs` | 验收：18 prompt + 14 resource（业务指引） | CL-043 |
| `smoke-api.mjs` | 9 项：73 项元数据契约 + 23 个 L0 能力调用契约（CL-037） |
| `smoke-lanes.mjs` | 6 项：桥分道真机验证（懒启动 / 路由正确 / 并发可用，CL-038） |
| `smoke-skills.mjs` | 8 项：resources/list/read + prompts/list/get 走真实协议（CL-035） |
| `verify-skills.mjs` | skills 一致性门禁：能力全覆盖 / 引用存在 / 分域完整 / FUNCTION-SPEC 与实现一致（CL-034） |
| `click-target.ps1` | 冒烟靶子窗口（按钮 + 输入框 + 强制前台 + 可指定标题/位置） |
| `click-at.ps1` | 在指定坐标注入一次点击（外部进程，用于录制/GUI 冒烟） |
| `focus-target.ps1` | 按标题抢前台（AttachThreadInput） |
| `value-target.ps1` | 值变化靶子（属性事件冒烟用） |

## `skills/`

| 文件 | 用途 |
|---|---|
| `skills/win-system/SKILL.md` | 系统查询/服务控制 SOP + 不要做什么 |
| `skills/win-shell/SKILL.md` | 命令通道分级与安全边界 |
| `skills/win-apps/SKILL.md` | winget 计划/应用流程 |
| `skills/win-resource/SKILL.md` | 磁盘/清理/调优回滚 SOP |
| `skills/win-desktop/SKILL.md` | UIA 快照/动作/门控/录制 SOP |
| `skills/win-desktop/HANDBOOK.md` | 深度手册：门控租约 / ref 策略 / 等待三件套 / 录制四边界 / IME（CL-040） |
| `skills/win-browser/HANDBOOK.md` | 深度手册：连接方式 / target 坑 / ref 生命周期 / OOPIF / 上传三闸 / eval 边界（CL-040） |
| `skills/win-browser/SKILL.md` | CDP 快照/动作/iframe/上传下载 SOP |

## `examples/`

| 文件 | 用途 |
|---|---|
| `demo-server.mjs` | 5 能力演示 server（stdio / `--http <port>` / `--ps` 真 AST；全部模拟，不写真实系统） |
| `client-config.json` | stdio 与 HTTP 客户端配置示例 |
| `clients/mcp.json` | 6 server 的客户端接入配置（WorkBuddy / Claude Code / Cursor） |
| `clients/README.md` | 接入步骤与排障 |

## `docs/`

| 文件 | 阶段 | 状态 |
|---|---|---|
| `01-investigation/PROJECT-OVERVIEW.md` | Phase 1 | ✅ |
| `01-investigation/CONTEXT-ANALYSIS-cl002.md` | Phase 1（CL-002） | ✅ |
| `01-investigation/CONTEXT-ANALYSIS-cl029.md` | Phase 1（CL-029 DDD 规范化） | ✅ |
| `01-investigation/CONTEXT-ANALYSIS-cl034.md` | Phase 1（CL-034 全面 review：F1-F11 + 文档缺口） | ✅ |
| `02-design/REQUIREMENT-v0.1.0.md` | Phase 2.1 | ✅ |
| `02-design/TECHNICAL-SOLUTION-core.md` | Phase 2.2 | ✅ |
| `02-design/TECHNICAL-SOLUTION-bridge.md` | Phase 2.2（CL-002） | ✅ |
| `02-design/TEST-PLAN-v0.1.0.md` | Phase 2.3 | ✅ |
| `02-design/TEST-PLAN-cl002.md` | Phase 2.3（CL-002） | ✅ |
| `02-design/TEST-PLAN-v0.25.0.md` | Phase 2.3（当前全量：6 层策略 + 73 能力矩阵） | ✅ |
| `02-design/ARCHITECTURE-overview.md` | Phase 2.2（整体架构：分层/进程模型/调用链/安全链） | ✅ |
| `02-design/DESIGN-modules.md` | Phase 2.2（17 模块 + 6 server + PS 侧实现与陷阱） | ✅ |
| `deploy/deploy.md` | 部署与运维：install/start/status/logs/token/env/url/update/uninstall + 排障 | ✅ |
| `products/mcp-feature-list.md` | 产品功能清单：73 tools + 18 prompts + 14 resources 逐项（功能/实现/场景/用法）+ 传输模式 + 选型 | ✅ |
| `02-design/MCP-COMPLIANCE.md` | Phase 2.2（mcp-builder 15 条规范逐项对照 + 不采纳理由 + 评测说明） | ✅ |
| `02-design/INTERFACE-DEFINITION.md` | Phase 2.2.5（MCP 三面契约 / envelope / 族契约 / 状态机 / 句柄 / 错误码分组） | ✅ |
| `02-design/DATA-MODEL.md` | Phase 2.2.4（7 类内存实体 / 审计 NDJSON / 脱敏规则 / 并发策略） | ✅ |
| `02-design/TEST-CASES.md` | Phase 2.3（439 条用例逐条清单，脚本生成） | ✅ |
| `03-verification/TEST-REPORT-v0.1.0.md` | Phase 4 | ✅ |
| `03-verification/TEST-REPORT-cl002.md` | Phase 4（CL-002） | ✅ |
| `03-verification/TEST-REPORT-v0.21.0.md` | Phase 4（v0.21.0 基线） | ✅ |
| `03-verification/TEST-REPORT-v0.25.0.md` | Phase 4（**已被 v0.28.0 取代**，保留为历史） | ✅ |
| `03-verification/TEST-REPORT-v0.28.0.md` | Phase 4（**当前基线**：439 测试 + 102 headless + 77 GUI） | ✅ |
| `03-verification/ACCEPTANCE-REPORT-v0.31.0.md` | 逐项验收报告：73 tools + 18 prompts + 14 resources（120 断言）+ 3 个接缝缺陷 | ✅ |
| `03-verification/IMPROVEMENT-PROPOSALS-v0.25.0.md` | Phase 4/5（10 条改进建议 IP-1..IP-10） | ✅ |
| `05-delivery/RELEASE-v0.23.0.md` | Phase 7（版本级发版说明） | ✅ |
| `05-delivery/RELEASE-v0.24.0.md` | Phase 7（版本级发版说明） | ✅ |
| `05-delivery/RELEASE-v0.25.0.md` | Phase 7（review & proposal 版） | ✅ |
| `05-delivery/RELEASE-v0.26.0.md` | Phase 7（skills 协议出口 + eval 护栏） | ✅ |
| `05-delivery/RELEASE-v0.27.0.md` | Phase 7（能力层冒烟 + 桥分道） | ✅ |
| `05-delivery/RELEASE-v0.28.0.md` | Phase 7（门禁 + 编号 + CI + 错误码 + 审计 + 手册） | ✅ |
| `05-delivery/RELEASE-v0.29.0.md` | Phase 7（文档债清偿：六类回写） | ✅ |
| `05-delivery/RELEASE-v0.30.0.md` | Phase 7（MCP 规范自查：注册表归一化 + 评测） | ✅ |
| `05-delivery/RELEASE-v0.31.0.md` | Phase 7（逐项验收 + 接缝修复） | ✅ |
| `05-delivery/RELEASE-v0.32.0.md` | Phase 7（Git-Bash / winget 排查修复） | ✅ |
| `05-delivery/RELEASE-v0.33.0.md` | Phase 7（功能清单文档） | ✅ |
| `05-delivery/RELEASE-v0.34.0.md` | Phase 7（远端接入） | ✅ |
| `05-delivery/RELEASE-v0.35.0.md` | Phase 7（配置集中到 .env） | ✅ |
| `05-delivery/RELEASE-v0.36.0.md` | Phase 7（运维命令套件） | ✅ |
| `04-peripherals/DEPLOYMENT-GUIDE.md` | Phase 6 | ✅ |
| `04-peripherals/PRODUCT-MANUAL.md` | Phase 6（产品说明书） | ✅ |
| `04-peripherals/FUNCTION-SPEC.md` | Phase 6（73 项能力规格，唯一清单） | ✅ |
| `04-peripherals/USER-GUIDE.md` | Phase 6 | ✅ |
| `05-delivery/RELEASE-v0.22.0.md` | Phase 7（版本级发版说明） | ✅ |
| `changes/CL-003.md` … `CL-027-028.md` | Phase 7（按 CL 的实现记录） | ✅ |
| `changes/CL-029.md` | Phase 7（DDD 索引规范化） | ✅ |
| `changes/CL-030.md` / `CL-031.md` / `CL-032.md` | Phase 7（backlog 清理：删除语义 / 焦点读取 / 上传扫描） | ✅ |
| `changes/CL-033.md` | Phase 7（索引自检自动化） | ✅ |
| `changes/CL-034.md` | Phase 7（全面 review + 六类文档 + skills 全覆盖） | ✅ |
| `changes/CL-035.md` | Phase 7（skills 以 prompts/resources 暴露） | ✅ |
| `changes/CL-036.md` | Phase 7（eval 内容护栏） | ✅ |
| `changes/CL-037-038.md` | Phase 7（能力层契约冒烟 + 桥分道） | ✅ |
| `changes/CL-039.md` | Phase 7（门禁 I3 精确化 + 用例编号统一 + CI） | ✅ |
| `changes/CL-040.md` | Phase 7（错误码细分 + 审计落盘 + 深度手册） | ✅ |
| `changes/CL-041.md` | Phase 7（六类文档回写 + DDD 缺项补齐，代码零改动） | ✅ |
| `changes/CL-042.md` | Phase 7（mcp-builder 规范自查：注册表归一化 + 评测） | ✅ |
| `changes/CL-043.md` | Phase 7（逐项验收 + 三个接缝缺陷修复） | ✅ |
| `changes/CL-044.md` | Phase 7（修正误判：Git-Bash / winget 探测与执行） | ✅ |
| `changes/CL-045.md` | Phase 7（功能清单 mcp-feature-list + 使用流程章节） | ✅ |
| `changes/CL-046.md` | Phase 7（远端接入：host/allowRemote/token，fail-closed） | ✅ |
| `changes/CL-047.md` | Phase 7（配置集中到 .env） | ✅ |
| `changes/CL-048.md` | Phase 7（运维命令套件 winmcp-ctl + deploy.md） | ✅ |

## 索引自检（每次提交前）

```bash
# 1. 测试条数：索引里的数字必须等于这里
npx vitest run --reporter=basic | tail -3
# 2. 源文件覆盖：下面三个 ls 的每一项都要能在本文件找到
ls packages/core/src/*/ packages/servers/src/*/ packages/core/ps/modules/
# 3. 版本一致
grep -n '"version"' package.json packages/*/package.json; grep -n "VERSION =" packages/servers/src/browser/bin.ts
# 4. 文档-代码 API 对齐
npm run verify:docs
```