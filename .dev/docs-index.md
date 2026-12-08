# 文档索引

> 文档版本：v0.36.0 · 最后更新：2026-12-02
> 规则：文档是代码行为的唯一来源；代码与文档不符即缺陷（NFR-6）。
> 结构：按 DDD 七阶段组织。Phase 3（实现）与 Phase 5（迭代）不单独出文档，
> 由 `docs/changes/CL-*.md` 承载 —— 映射见对应小节。

## Phase 1 调研

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/01-investigation/PROJECT-OVERVIEW.md` | 项目概况、任务理解、变更目标、环境与上游资产 | v0.1.0 | ✅ |
| `docs/01-investigation/CONTEXT-ANALYSIS-cl002.md` | CL-002 现状、fallback 实测偏差、任务范围、目标 G1–G6、风险 | v0.2.0 | ✅ |
| `docs/01-investigation/CONTEXT-ANALYSIS-cl029.md` | CL-029 DDD 规范符合性现状：8 项偏差（D1–D8）、目标 G1–G8、执行策略 | v0.22.0 | ✅ |
| `docs/01-investigation/CONTEXT-ANALYSIS-cl034.md` | CL-034 全面 review：对照初心三条差距（F1-F3）、实现层发现（F4-F11）、文档缺口 | v0.25.0 | ✅ |

## Phase 2 设计

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/02-design/REQUIREMENT-v0.1.0.md` | FR-101..109、NFR-1..7、需求→测试追溯 | v0.1.0 | ✅ 已基线 |
| `docs/02-design/TECHNICAL-SOLUTION-core.md` | 选型、ADR-001..010、模块映射、接口签名、数据模型、实现逻辑、与本地项目差异 | v0.1.0 | ✅ 已基线（含实现回写） |
| `docs/02-design/TEST-PLAN-v0.1.0.md` | 测试策略、用例清单、通过标准、不可测项 | v0.1.0 | ✅ 已基线 |
| `docs/02-design/TECHNICAL-SOLUTION-bridge.md` | 桥协议、Node 接口、失败模型、路径证据贯通（§4.4） | v0.2.0 | ✅ 已基线 |
| `docs/02-design/TEST-PLAN-cl002.md` | 协议 6 + 桥 10 + 真机 12 + 冒烟 6 | v0.2.0 | ✅ 已基线 |
| `docs/02-design/ARCHITECTURE-overview.md` | 整体架构：分层图、进程/线程模型、一次调用 11 步、三层安全、状态归属、扩展点 | v0.25.0 | ✅ |
| `docs/02-design/DESIGN-modules.md` | 模块实现：13 core 模块 + 6 server + 12 PS 文件（职责/实现要点/陷阱） | v0.25.0 | ✅ |
| `docs/02-design/TEST-PLAN-v0.25.0.md` | 当前测试方案：6 层策略、编号域（CL-039 重写）、73 能力覆盖矩阵、通过标准 | v0.25.0 | ✅ |
| `docs/deploy/deploy.md` | 部署与运维：`winmcp-ctl` 12 命令（install/uninstall/start/restart/stop/status/logs/token/env/url/update/help）、两种运行模式辨析、排障 | v0.36.0 | ✅ |
| `docs/products/mcp-feature-list.md` | 功能清单：73 tools + 18 prompts + 14 resources 逐项说明（功能/技术方案/场景/用法）+ 传输模式对比 + 场景索引 | v0.33.0 | ✅ |
| `docs/02-design/MCP-COMPLIANCE.md` | MCP 规范性对照：15 条规范的符合/不采纳判定、注册表缺陷复盘、评测设计 | v0.31.0 | ✅ |
| `docs/02-design/INTERFACE-DEFINITION.md` | 接口定义：MCP 三面、envelope、10 个族契约、审批/门控状态机、句柄协议、31 码分组 | v0.31.0 | ✅ |
| `docs/02-design/DATA-MODEL.md` | 数据模型：7 类内存实体（字段/键/TTL/并发）、审计 NDJSON、脱敏规则 | v0.31.0 | ✅ |
| `docs/02-design/TEST-CASES.md` | 用例清单：451 条逐条（8 域分组，脚本生成） | v0.31.0 | ✅ |

## Phase 3 实现

> 不单独出实现文档。每个 CL 的实现细节（方案 / 实测 / 缺陷 / 边界）记在
> `docs/changes/CL-*.md`，代码行为以 `docs/02-design/` 为唯一来源。

| 承载文档 | 范围 |
|---|---|
| `docs/changes/CL-003.md` … `CL-048.md` | 41 份实现记录（详见下方 Phase 7 表） |

## Phase 4 验证

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/03-verification/TEST-REPORT-v0.1.0.md` | 106 单测 + 12 冒烟结果、覆盖率、缺陷修正、遗留风险 | v0.1.0 | ✅ |
| `docs/03-verification/TEST-REPORT-cl002.md` | 139 测试 + 6 桥冒烟、bridge 覆盖率 84.4%、4 个缺陷、与 fallback 对比 | v0.2.0 | ✅ |
| `docs/03-verification/TEST-REPORT-v0.21.0.md` | v0.21.0 基线：393 测试、5+5 冒烟、12 项历史缺陷 | v0.21.0 | ✅ |
| `docs/03-verification/TEST-REPORT-v0.25.0.md` | **当前基线**：405 测试 + 5+5 冒烟（564 断言）、73 能力覆盖矩阵、14 项 B 档明细 | v0.25.0 | ✅ |
| `docs/03-verification/TEST-REPORT-v0.28.0.md` | **当前基线**：451 测试 / 102 headless / 77 GUI + 门禁拦截记录 | v0.28.0 | ✅ |
| `docs/03-verification/ACCEPTANCE-REPORT-v0.31.0.md` | 逐项验收：73 tools + 18 prompts + 14 resources（120 断言）+ 3 个接缝缺陷与修复 | v0.31.0 | ✅ |
| `docs/03-verification/IMPROVEMENT-PROPOSALS-v0.25.0.md` | 10 条改进建议（**全部已完成**，顶部有实施状态表；正文保留原始分析与方案） | v0.25.0 | ✅ |

## Phase 5 迭代

> 本项目的"迭代"以 CL 为单位推进：每个 CL 的"踩坑 / 缺陷修正 / 边界"小节即迭代记录。
> 不存在独立的 ISSUE-ANALYSIS 文档（问题都在 CL 内闭环）。

| 承载文档 | 数量 |
|---|---|
| `docs/changes/*.md` 的「踩坑」「缺陷」「边界」小节 | 41 份 |

## Phase 6 配套

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/04-peripherals/DEPLOYMENT-GUIDE.md` | 安装、stdio/HTTP 接入、策略配置、排障、生产检查清单 | v0.1.0 | ✅ |
| `docs/04-peripherals/USER-GUIDE.md` | 能力清单、审批交互、风险等级、错误码、隐私与限制 | v0.1.0 | ✅ |
| `docs/04-peripherals/PRODUCT-MANUAL.md` | 产品说明书：定位/用户/四条原则/能力版图/典型工作流/边界/roadmap | v0.25.0 | ✅ |
| `docs/04-peripherals/FUNCTION-SPEC.md` | 产品功能规格：73 项能力逐条（ID/风险/破坏性/参数/覆盖）+ 返回结构 | v0.25.0 | ✅ |

## Phase 7 交付

### 版本级

| 文档 | 说明 | 状态 |
|---|---|---|
| `docs/05-delivery/RELEASE-v0.22.0.md` | 发版说明：版本矩阵、能力清单（72 项）、质量门禁、升级注意、已知边界 | ✅ |
| `docs/05-delivery/RELEASE-v0.23.0.md` | 发版说明：backlog 清理版（73 项能力 / 405 测试 / 三项修复） | ✅ |
| `docs/05-delivery/RELEASE-v0.24.0.md` | 发版说明：索引自检门禁版（新增 verify:index） | ✅ |
| `docs/05-delivery/RELEASE-v0.25.0.md` | 发版说明：review & proposal 版（六类文档 + skills 73/73） | ✅ |
| `docs/05-delivery/RELEASE-v0.26.0.md` | 发版说明：IP-1 + IP-4（skills 协议出口 + eval 护栏） | ✅ |
| `docs/05-delivery/RELEASE-v0.27.0.md` | 发版说明：IP-2 + IP-3（能力层冒烟 + 桥分道） | ✅ |
| `docs/05-delivery/RELEASE-v0.28.0.md` | 发版说明：IP-5~10（门禁/编号/CI/错误码/审计/手册） | ✅ |
| `docs/05-delivery/RELEASE-v0.29.0.md` | 发版说明：文档债清偿（六类回写 + DDD 缺项） | ✅ |
| `docs/05-delivery/RELEASE-v0.30.0.md` | 发版说明：MCP 规范自查（注册表修复 + 评测） | ✅ |
| `docs/05-delivery/RELEASE-v0.31.0.md` | 发版说明：逐项验收 + 接缝修复 | ✅ |
| `docs/05-delivery/RELEASE-v0.32.0.md` | 发版说明：Git-Bash / winget 修复 | ✅ |
| `docs/05-delivery/RELEASE-v0.33.0.md` | 发版说明：功能清单文档 | ✅ |
| `docs/05-delivery/RELEASE-v0.34.0.md` | 发版说明：远端接入 | ✅ |
| `docs/05-delivery/RELEASE-v0.35.0.md` | 发版说明：配置集中到 .env | ✅ |
| `docs/05-delivery/RELEASE-v0.36.0.md` | 发版说明：运维命令套件 winmcp-ctl | ✅ |

### CL 级

| 文档 | 说明 | 状态 |
|---|---|---|
| `docs/changes/CL-003.md` | win-system 合并版记录（方案/实测/缺陷/遗留） | ✅ |
| `docs/changes/CL-004.md` | win-shell 合并版记录（bash 分级/两个策略缺口修复） | ✅ |
| `docs/changes/CL-005-006.md` | apps + resource 合并版记录（含与架构设计的偏差） | ✅ |
| `docs/changes/CL-007-008.md` | desktop + browser 合并版记录（URL 误判修复） | ✅ |
| `docs/changes/CL-009-010.md` | Skill bundle 与接入包 | ✅ |
| `docs/changes/CL-011.md` | UIA 语义树 / 键鼠 / 桌面门控（含 Electron 结论） | ✅ |
| `docs/changes/CL-012.md` | CDP 通道（协议/ref/断言/踩坑/边界） | ✅ |
| `docs/changes/CL-013.md` | planId 三分支 + backupId 逆序恢复 | ✅ |
| `docs/changes/CL-014.md` | 调优目录 / 快照 / 一键回滚 | ✅ |
| `docs/changes/CL-015.md` | 等待机制（两层扫描）+ 门控指示器 | ✅ |
| `docs/changes/CL-016.md` | CDP attach / 服务调优项 / 精确已装检测 | ✅ |
| `docs/changes/CL-017.md` | 跨请求 watch + UIA 事件订阅负结果 | ✅ |
| `docs/changes/CL-018.md` | 遮挡检查 / 批量动作 / 同源 iframe（含查证表） | ✅ |
| `docs/changes/CL-019.md` | 跨站 iframe（OOPIF）三个实测结论 + 边界 | ✅ |
| `docs/changes/CL-020.md` | UIA 原生事件（含 CL-017 更正） | ✅ |
| `docs/changes/CL-021.md` | UIA 属性事件 | ✅ |
| `docs/changes/CL-022.md` | 跨 frame 遮挡检测 | ✅ |
| `docs/changes/CL-023.md` | 操作录制与语义重放 | ✅ |
| `docs/changes/CL-024.md` | 嵌套 OOPIF + 文件上传下载（B+ 路径策略） | ✅ |
| `docs/changes/CL-025.md` | 嵌套 iframe 遮挡传递（按父 session 分组 + hostCoveredAt） | ✅ |
| `docs/changes/CL-026.md` | 录制窗口切换 + IME 文本差分（focus 步 / uia-diff） | ✅ |
| `docs/changes/CL-027-028.md` | 上传内容校验（大小/可执行/伪装）+ 下载结果识别（下到登录页） | ✅ |
| `docs/changes/CL-029.md` | DDD 索引与文档规范化（本 CL，无代码变更） | ✅ |
| `docs/changes/CL-030.md` | 录制回放的删除语义（delete 步 / 编辑键去重） | ✅ |
| `docs/changes/CL-031.md` | 焦点元素读取 + 非 ASCII 输入修复（SendInput） | ✅ |
| `docs/changes/CL-032.md` | 上传内容扫描（RTLO / 压缩包可执行 / 宏） | ✅ |
| `docs/changes/CL-033.md` | 索引自检自动化（6 类 10 项 + 负向验证） | ✅ |
| `docs/changes/CL-034.md` | 全面 review：六类文档 + skills 全覆盖 + verify:skills 门禁 | ✅ |
| `docs/changes/CL-035.md` | skills 以 MCP prompts/resources 暴露（resource 全文 + 能力清单 + SOP prompt） | ✅ |
| `docs/changes/CL-036.md` | eval 内容护栏（7 类敏感 API + 返回值截断） | ✅ |
| `docs/changes/CL-037-038.md` | 能力层契约冒烟（73 元数据 + 23 调用）+ 桥分道（lane 懒启动） | ✅ |
| `docs/changes/CL-039.md` | 门禁 I3 精确化（同名要求路径）+ 430 条用例编号统一 + CI | ✅ |
| `docs/changes/CL-040.md` | 错误码 26→31（`FS_*`）+ 审计落盘（默认关）+ 两份深度手册 | ✅ |
| `docs/changes/CL-048.md` | 运维命令套件 winmcp-ctl：12 命令 + ~/.win-mcp 状态管理 + update 查 GitHub release（tag 回退） | ✅ |
| `docs/changes/CL-047.md` | 配置集中到 .env：查找优先级、系统变量优先、敏感项日志脱敏、9 条测试 | ✅ |
| `docs/changes/CL-046.md` | 远端接入：可配 host + Bearer token（fail-closed），含三场景实测 | ✅ |
| `docs/changes/CL-045.md` | 功能清单 mcp-feature-list（73+18+14 逐项）+ 使用流程与三层引导 | ✅ |
| `docs/changes/CL-044.md` | 修正误判：Git-Bash 探测（注册表/反推/扫盘）+ 原生程序输出捕获（.NET Process） | ✅ |
| `docs/changes/CL-043.md` | 逐项验收 + 修复：客户端最小环境 / 策略路径归一化 / 错误码折叠 | ✅ |
| `docs/changes/CL-042.md` | mcp-builder 规范自查：注册表路径归一化（静默 exists:false 缺陷）+ 10 题评测 | ✅ |
| `docs/changes/CL-041.md` | 六类文档回写（11 处过时表述）+ DDD 缺项补齐（接口/数据模型/用例清单） | ✅ |

> CL-001 / CL-002 无独立文件：其内容由 `TEST-REPORT-v0.1.0.md`（底座 106 测试）
> 与 `TEST-REPORT-cl002.md`（桥 139 测试）承载。

## 仓库根

| 文档 | 说明 |
|---|---|
| `README.md` | 项目定位、快速开始、能力表、安全模型、路线图、文档导航 |

## 上游参考（仓库外，只读）

| 文档 | 说明 |
|---|---|
| `deep-research/win-mcp-skill-plugin/win-mcp-skill-16-proj-review.md` | 16 项目深度调研 + 架构设计（本项目设计依据） |
| `deep-research/win-mcp-skill-plugin/Windows-MCP-Servers_6类基线选型与README核验.md` | 6 类基线选型 |

## 变更记录

| 日期 | 文档 | 变更 |
|---|---|---|
| 2026-11-26 | 全部 | 初版建立（CL-001） |
| 2026-11-26 | TECHNICAL-SOLUTION-core.md | 实现回写：`ParsedCommand.dynamicCalls`、`ExecuteFn` 上下文、`verify(entries?)`、consume reason、gateway §3.3.11、3b 命令白名单、gate 步骤 0 |
| 2026-11-26 | TECHNICAL-SOLUTION-core.md | CL-002：`PolicyRequest.pathEvidence`（命令型参数改用 AST 证据） |
| 2026-11-26 | 新增 bridge 三份文档 | CL-002：CONTEXT-ANALYSIS / TECHNICAL-SOLUTION-bridge / TEST-PLAN / TEST-REPORT |
| 2026-12-01 | 新增 `05-delivery/` | CL-029：补 Phase 7 版本级交付物（RELEASE-v0.22.0） |
| 2026-12-01 | 新增 `TEST-REPORT-v0.21.0.md` | CL-029：补当前质量基线（393 测试 / 5 类 headless + 5 类 GUI 冒烟） |
| 2026-12-01 | 本文件 | CL-029：补 Phase 3 / Phase 5 映射小节；Phase 7 拆版本级/CL 级；补 CL-001/002 归属说明 |
| 2026-12-01 | 新增 CL-030/031/032 + RELEASE-v0.23.0 | 清理剩余 backlog：录制删除语义、焦点元素读取与中文输入修复、上传内容扫描 |
| 2026-12-01 | 新增 CL-033 + RELEASE-v0.24.0 | 索引自检自动化：6 类 10 项门禁进 check，负向验证 5/5 |
| 2026-12-02 | 新增 CL-039/040 + RELEASE-v0.28.0 | 门禁精确化 + 编号统一 + CI；错误码细分 + 审计落盘 + 深度手册（6 条 IP 合并一版） |
| 2026-12-02 | 新增 CL-037-038 + RELEASE-v0.27.0 | IP-2 能力层契约冒烟 + IP-3 桥分道 |
| 2026-12-02 | 新增 CL-035/036 + RELEASE-v0.26.0 | IP-1 skills 协议出口 + IP-4 eval 内容护栏 |
| 2026-12-02 | 新增 6 类文档 + CL-034 | 全面 review：产品/功能/架构/模块实现/测试方案/验证报告/改进建议，skills 补到 73/73 | 2026-12-08 | 新增 CL-048 + RELEASE-v0.36.0 | 运维命令套件 winmcp-ctl（12 命令）+ docs/deploy/deploy.md |
| 2026-12-08 | 新增 CL-047 + RELEASE-v0.35.0 | 配置集中到 .env（查找优先级/系统变量优先/日志脱敏） |
| 2026-12-08 | 新增 CL-045/046 + RELEASE-v0.33/34.0 | 功能清单（73+18+14 逐项 + 三层引导）；远端接入（host/token，缺 token 拒绝启动） |
|