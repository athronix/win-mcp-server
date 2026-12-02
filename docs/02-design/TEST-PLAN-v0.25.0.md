# 测试方案与用例 v0.25.0

> Phase 2.3 · 2026-12-02 · 覆盖 73 项能力 + 6 个 server + 治理链
> 早前版本见 `TEST-PLAN-v0.1.0.md`（底座 106 用例）/ `TEST-PLAN-cl002.md`（桥 139 用例）
> 本方案是**当前全量**策略；执行结果见 `docs/03-verification/TEST-REPORT-v0.25.0.md`

## 一、分层策略

| 层 | 名称 | 范围 | 执行方式 | 门禁 |
|---|---|---|---|---|
| T1 | 单元 | core 纯逻辑（判级/策略/审批/审计/守卫/门控/录制裁剪） | `npm test` | ✅ `check` |
| T2 | 集成 | 桥协议、真 AST（真机 pwsh）、计划存储 | `npm test` | ✅ `check` |
| T3 | 能力层 | servers 的 schema / 参数映射 / 错误映射 / effectState | `npm test` | ✅ `check` |
| T4 | headless 冒烟 | 端到端走 MCP 能力层或 runtime，不需要干净桌面 | `smoke*` ×5 | ✅ `check` |
| T5 | 真机 GUI 冒烟 | 键鼠 / UIA / 录制 / 计划 / 调优，需要干净桌面 | `check:gui` | 人工触发 |
| T6 | 一致性门禁 | 文档 ↔ 代码、索引 ↔ 实际、skills ↔ 能力 | `verify:docs` / `verify:index` / `verify:skills` | ✅ `check` |

分层原则：**能在 T1 断言的绝不留到 T4**。桌面类能力因为依赖真实窗口，只能靠 T5 兜底，
但它们的"裁剪逻辑"（`recorder.ts`）和"控制分类"（`control-policy.ts`）都在 T1 覆盖。

## 二、用例编号域

| 前缀 | 域 | 文件 |
|---|---|---|
| R / C / P / A / U / G / S / T | registry / classify / policy / approval / audit / guard / semaphore / gate | `packages/core/tests/*` |
| B | 桥协议与真 AST | `bridge.test.ts` / `ast-bridge.test.ts` |
| F | 文件策略（上传下发） | `browser-fs.test.ts` |
| R-17x / R-2x | 录制裁剪 | `recorder.test.ts` |
| D | 能力定义与策略表 | `desktop-browser.test.ts` |
| CDP / OOPIF / OCC / UP | CDP 协议 / 跨站 / 遮挡 / 上传 | `packages/servers/tests/*` |
| RR | 录制回放真机 | `smoke-recorder.mjs` |
| BF | 浏览器文件与嵌套 | `smoke-browser-fs.mjs` |
| I | 索引自检 | `verify-index.mjs` |
| SK | skills 一致性 | `verify-skills.mjs` |

> ⚠ **已知问题**：编号域有冲突 —— `P-01` 同时出现在 `policy.test.ts` 与 `protocol.test.ts`，
> `R-01` 同时出现在 `registry.test.ts` 与 `ast-bridge.test.ts`。跨文件引用时必须带文件名。
> 建议（IP-9）：改成 `<域前缀>-<三位序号>`（POL-001 / PROTO-001）。

## 三、按能力的覆盖矩阵

73 项能力按覆盖程度分三档：

| 档 | 判据 | 数量 | 说明 |
|---|---|---|---|
| A 有专属断言 | 单测或冒烟里出现该能力 ID 且有针对性断言 | 59 | 改参数/返回会被发现 |
| B 同族覆盖 | 只被同族用例间接覆盖（如所有 `*.list` 共用一条参数用例） | 14 | 见 TEST-REPORT §4 |
| C 无覆盖 | 既无单测也无冒烟提及 | 0 | 本版通过 skills 校验补齐了"至少被登记"，但没有行为覆盖 |

三档的明细与逐能力判定见 `TEST-REPORT-v0.25.0.md` §4。

## 四、本次新增的验证项

### V1 skills ↔ 能力一致性（`verify:skills`，新增）

校验三件事：
1. `skills/*/SKILL.md` 里提到的每个工具 ID 都真实存在（防止文档写过时能力）
2. 每个能力至少在某个 skill 里出现（防止 Agent 拿不到指引）
3. 每个 server 的 skill 覆盖自己域的全部能力，且不出现别的域的能力
   （跨域引用单独列，作为"提示"而非"错误"）

背景：CL-034 前 skills 覆盖只有 37/73 = 51%，且缺的正好是最复杂的部分（CDP 16 项、UIA/录制 13 项）。

### V2 索引自检（`verify:index`，CL-033 已有）

6 类 10 项，本版继续跑。已知盲区：I3 用 basename 匹配，同名文件（多个 `index.ts`）
会互相掩盖 —— 本版就靠人工发现了 `bridge/errors.ts` 漏登记（IP-8）。

### V3 文档-代码一致性（`verify:docs`，已有）

45 个关键 API 必须在设计文档里有签名说明。

## 五、通过标准

| 项 | 标准 |
|---|---|
| T1-T3 | 405 用例全绿，0 skip |
| T4 | 5 类 headless 冒烟全部通过（12/6/20/14/30） |
| T5 | 5 类 GUI 冒烟全部通过（18/12/19/16/12），允许因桌面被占用 SKIP |
| T6 | `verify:docs` 45/45、`verify:index` 10/10、`verify:skills` 0 缺口 |
| 文档 | 六类文档齐备且数字与实际一致 |

## 六、不可测与环境依赖

| 项 | 原因 | 替代手段 |
|---|---|---|
| 真实 IME 会话（候选窗/组字中间态） | 需人工操作输入法 | 用 Unicode 直送覆盖"提交结果"链路（RR-18） |
| 真实登录态下载 | 需账号 | 用 HTML 冒充文件模拟（BF-29） |
| 提权（`runAsAdmin`） | 未实现真正提权 | 只判级，文档化 |
| 多进程审批凭证共享 | 设计限定单进程 | 文档化 |
| OOPIF 四层以上 | 冒烟只造三层 | 递归有 8 层保护，未压测 |
| winget 真实安装 | 会改用户机器 | `smoke-plan` 只跑计划分支 + 注册表备份回滚 |

## 七、执行顺序（`npm run check`）

```
typecheck → verify:index → verify:skills → test(405) → verify:docs
→ smoke(12) → smoke:bridge(6) → smoke:cdp(20) → smoke:oopif(14) → smoke:browser-fs(30)
```
GUI 另跑：`npm run check:gui`（desktop 18 / uia-events 12 / recorder 19 / plan 16 / tune 12）