# 文档索引

> 文档版本：v0.21.0 · 最后更新：2026-12-01
> 规则：文档是代码行为的唯一来源；代码与文档不符即缺陷（NFR-6）。

## Phase 1 调研

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/01-investigation/PROJECT-OVERVIEW.md` | 项目概况、任务理解、变更目标、环境与上游资产 | v0.1.0 | ✅ |
| `docs/01-investigation/CONTEXT-ANALYSIS-cl002.md` | CL-002 现状、fallback 实测偏差、任务范围、目标 G1–G6、风险 | v0.2.0 | ✅ |

## Phase 2 设计

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/02-design/REQUIREMENT-v0.1.0.md` | FR-101..109、NFR-1..7、需求→测试追溯 | v0.1.0 | ✅ 已基线 |
| `docs/02-design/TECHNICAL-SOLUTION-core.md` | 选型、ADR-001..010、模块映射、接口签名、数据模型、实现逻辑、与本地项目差异 | v0.1.0 | ✅ 已基线（含实现回写） |
| `docs/02-design/TEST-PLAN-v0.1.0.md` | 测试策略、用例清单、通过标准、不可测项 | v0.1.0 | ✅ 已基线 |
| `docs/02-design/TECHNICAL-SOLUTION-bridge.md` | 桥协议、Node 接口、失败模型、路径证据贯通（§4.4） | v0.2.0 | ✅ 已基线 |
| `docs/02-design/TEST-PLAN-cl002.md` | 协议 6 + 桥 10 + 真机 12 + 冒烟 6 | v0.2.0 | ✅ 已基线 |

## Phase 4 验证

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/03-verification/TEST-REPORT-v0.1.0.md` | 106 单测 + 12 冒烟结果、覆盖率、缺陷修正、遗留风险 | v0.1.0 | ✅ |
| `docs/03-verification/TEST-REPORT-cl002.md` | 139 测试 + 6 桥冒烟、bridge 覆盖率 84.4%、4 个缺陷、与 fallback 对比 | v0.2.0 | ✅ |

## Phase 6 配套

| 文档 | 说明 | 版本 | 状态 |
|---|---|---|---|
| `docs/04-peripherals/DEPLOYMENT-GUIDE.md` | 安装、stdio/HTTP 接入、策略配置、排障、生产检查清单 | v0.1.0 | ✅ |
| `docs/04-peripherals/USER-GUIDE.md` | 能力清单、审批交互、风险等级、错误码、隐私与限制 | v0.1.0 | ✅ |

## Phase 7 交付（按 CL）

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

## 仓库根

| 文档 | 说明 |
|---|---|
| `README.md` | 项目定位、快速开始、安全模型、路线图 |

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