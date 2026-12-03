# RELEASE v0.29.0

> Phase 7 交付 · 2026-12-03
> 本版是**文档债清偿版**：把 v0.26.0 ~ v0.28.0 的实现变更回写到六类正文文档，
> 并按 ddd-skill 规范补三份缺项。**代码零改动**，测试数字不变。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.29.0` |
| 上一版 | `0.28.0`（IP-5~10 落地） |
| Git tag | `v0.29.0` |
| 变更类型 | docs（六类文档回写 + DDD 缺项补齐） |

## 二、为什么需要这一版

v0.26~v0.28 每版都同步了 CL 文档、RELEASE 和 5 个索引，但**六类正文停在了 v0.25.0**：

- 架构图还写着"prompts/resources 尚未实现"
- 模块文档还写"17 个错误码"（实际 31）、"persist 未注册"
- 产品路线图的"下一步"还是"待决策 IP-1"
- 测试报告里 10 条 IP 全是"待决策"

索引能查"文件在不在、数字对不对"，查不了"这句话还是不是真的"。

## 三、六类文档回写

| 文档 | 关键修正 |
|---|---|
| 产品文档 `PRODUCT-MANUAL.md` | 路线图补 v0.26/27/28；"下一步：无待做工程债" |
| 功能文档 `FUNCTION-SPEC.md` | 31 个错误码 + `FS_*` 明细（触发/恢复方式） |
| 架构文档 `ARCHITECTURE-overview.md` | 架构图加 resources/prompts；状态表更新审计落盘；§7 重写为"已解决 6 条 / 仍存在 4 条" |
| 模块实现 `DESIGN-modules.md` | 补 `skills.ts` / `lane-router.ts` / `eval-guard.ts` / 审计落盘；代码规模 128 文件 ≈26 900 行 |
| 测试方案 `TEST-PLAN-v0.25.0.md` | 编号域重写（CL-039 已改）+ 旧编号对照说明 |
| 验证报告 `TEST-REPORT-v0.28.0.md`（新） | 当前基线：439 测试 / 102 headless / 77 GUI |
| 问题建议 `IMPROVEMENT-PROPOSALS-v0.25.0.md` | 顶部"实施状态"表 + 10 条标题标 ✅ 版本/CL |
| 配套 `USER-GUIDE` / `DEPLOYMENT-GUIDE` | 错误码表 10 → 25；新增审计落盘 / skills 暴露面 / 桥分道三节 |

## 四、DDD 规范缺项补齐（3 份新文档）

| 新文档 | 内容 |
|---|---|
| `docs/02-design/INTERFACE-DEFINITION.md` | MCP 三面契约、envelope、**10 个族契约**（list/get/act/snapshot/wait/plan/apply/file/recorder/eval 的返回形状与失败码）、审批与门控状态机、句柄协议、31 码分组、兼容性约定 |
| `docs/02-design/DATA-MODEL.md` | 7 类内存实体（字段/键/TTL/并发约束/失效后果）、审计 NDJSON 格式与脱敏规则、调优快照格式、并发策略表 |
| `docs/02-design/TEST-CASES.md` | **439 条用例逐条清单**（从测试文件生成，8 个域分组） |

映射说明见 CL-041 §2.2：DDD 规范里的 `DESIGN-COMPONENT` / `TEST-PLAN-SYSTEM|MODULE|E2E|REGRESSION`
在本项目合并进现有文档，不新建空壳。

## 五、质量门禁

| 门禁 | 结果 |
|---|---|
| `verify:index` | 10/10（新文档全登记） |
| `verify:skills` | 4/4 |
| `verify:docs` | 45/45 |
| `npm test` | 439 passed / 35 files（零改动） |
| 过时表述扫描 | 六类文档中 `尚未实现` / `至今未注册` / `17 个错误码` 均 0 命中 |

## 六、升级注意

1. **无代码变更**：`git pull` 即可。
2. **文档结构调整**：`TEST-REPORT-v0.25.0.md` 已标记被 `v0.28.0` 取代；
   新读者从 `docs/03-verification/TEST-REPORT-v0.28.0.md` 开始。
3. **新增三份规范文档**：接口/数据模型/用例清单，建议接入新人 onboarding 路径。

## 七、发版清单

- [x] 六类文档回写（8 份）
- [x] DDD 缺项补齐（INTERFACE-DEFINITION / DATA-MODEL / TEST-CASES）
- [x] CL-041 记录
- [x] 5 大索引同步
- [x] 版本号：3 个 `package.json` + 6 个 `bin.ts` + 4 个索引头部
- [x] tag `v0.29.0` + 双远端