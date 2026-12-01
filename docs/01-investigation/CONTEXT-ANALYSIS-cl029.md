# CONTEXT-ANALYSIS-cl029：DDD 规范符合性现状

> Phase 1 调研 · CL-029 · 2026-12-01
> 结论：**代码与测试已稳定（v0.21.0，393 测试全绿），但 DDD 的"索引即真相"已经失真**。
> 六个索引中，`.dev/README.md` 停在 v0.1.0、`project-dir-file-index.md` 漏掉约 60% 的实际模块、
> `project-dev-status.md` 的 Phase 4 数字停在 139，交付阶段（Phase 7）缺发版说明。
> 这不是"补文档"的问题 —— 按 DDD 原则 5（索引即时同步）与原则 7（文档逻辑一致性），
> 索引失真意味着**后续任何按索引作出的判断都会错**，必须先修索引再谈新增功能。

## 一、调研方法

| 维度 | 手段 | 产出 |
|---|---|---|
| 索引现状 | 逐个读取 `.dev/` 6 个文件 | 6 份原始内容 |
| 实际结构 | `ls packages/*/src` / `ps` / `scripts` / `skills` / `examples` | 真实文件清单 |
| 测试规模 | 逐文件 `grep -cE "^\s+it\("` + `vitest run` | 31 文件 393 条，与索引标称值比对 |
| 版本一致性 | `package.json` / `bin.ts` / `README.md` / 索引 | 4 处版本号比对 |
| 提交约定 | `git log --oneline -6` | 近 3 个 CL 为单提交，CL-024 及更早为双提交 |

## 二、偏差清单

### D1 `.dev/README.md` 停在 v0.1.0（严重）

| 项 | 索引写的 | 实际 |
|---|---|---|
| 当前版本 | v0.1.0（底座） | v0.21.0 |
| 形态 | 6 server + 1 底座 | 同左，但 6 个 server 已全部落地（配置/基线写"待接入"） |
| 命令 | 5 条（build/test/smoke/dev） | 17 条（含 11 个冒烟、`check` / `check:gui` 两档、`verify:docs`） |
| 目录约定 | 只到 `docs/04-peripherals` | 缺 `packages/servers`、`packages/core/ps`、`skills/`、`docs/changes`、`scripts` |
| 提交约定 | "feat + docs 两次提交" | 近 3 个 CL（025/026/027-028）实际是**单提交** |

影响：新会话按 `.dev/README.md` 理解项目会得到"底座刚做完"的错误图景，直接违背 DDD 的
"索引即真相"。**注意 `.dev/README.md` 不参与常规原子变更流程**（DDD 明文），所以它烂得更久。

### D2 `project-dir-file-index.md` 漏掉约 60% 实际模块（严重）

已登记 vs 实际：

| 范围 | 已登记 | 实际 | 缺 |
|---|---|---|---|
| `packages/core/src/` | 26 个文件 | 14 目录 + `index.ts` | 缺 `desktop/`（8 文件）、`plan/`（1 文件）整块 |
| `packages/core/ps/` | 3 个 | 9 个 | 缺 `desktop.ps1`、`desktop-uia.ps1`、`apps.ps1`、`browser.ps1`、`resource.ps1`、`consent-dialog.ps1`、`control-indicator.ps1`、`uia-event-agent.ps1`、`uia-record-agent.ps1` 中的 6 个 |
| `packages/servers/src/` | **0** | 7 目录 26 文件 | 整块缺失（6 server + shared） |
| `packages/core/tests/` | 12 文件 / 标"139 条" | 18 文件 / 234 条 | 缺 6 文件（desktop-*/plan/recorder/uia-events），条数过期 |
| `packages/servers/tests/` | **0** | 13 文件 / 159 条 | 整块缺失 |
| `skills/` | **0** | 6 个 `SKILL.md` | 整块缺失（CL-009 的交付物） |
| `scripts/` | 8 个 mjs | 11 mjs + 4 ps1 | 缺 `click-at/click-target/focus-target/value-target.ps1` |
| `examples/` | 2 | 3（含 `clients/`） | 缺 `clients/mcp.json`、`clients/README.md` |

影响：文件索引是"改动前先看这里"的入口。缺一整块 `packages/servers/src`，等于让后续任何
"这个能力在哪实现"的问题都要重新 grep 一遍。

### D3 `project-dev-status.md` 数字失真 + Backlog 残渣（中）

- **Phase 4 写"139 测试"**：这是 v0.2.0（CL-002）时的数字，当前 393。质量基线表里又是
  正确的 393 —— 同一份文档内自相矛盾。
- **Backlog 表 8 行里 3 行是占位 `—`**，另 5 行（CL-006..010）早已完成。真实 backlog 是
  3 条（真机 IME 验证 / 录制不重放删除 / 上传不做病毒扫描），表里一条都没有。
- **已知风险表 6 条停在 CL-004 时代**，缺 CL-011 之后新增的真实风险（门控把外部注入判成
  用户夺回、UIA 在无响应窗口上会挂、OOPIF 三层以上遮挡只判到宿主中心点等）。

### D4 `docs-index.md` 缺 Phase 3 / Phase 5，Phase 7 缺版本级文档（中）

- 七阶段里 Phase 3（实现）与 Phase 5（迭代）没有任何文档条目 —— 实际上这两个阶段由 26 份
  `docs/changes/CL-*.md` 承载，索引没写这层映射，导致"是不是漏了阶段"无法自证。
- Phase 7 只有 CL 级记录，缺 DDD 要求的版本级交付物（`VERSION-BUILD` / 发版说明）。
- `docs/changes/` 从 CL-003 起，CL-001/002 无独立文件（其内容在
  `TEST-REPORT-v0.1.0.md` / `TEST-REPORT-cl002.md` 里），索引未说明。

### D5 Phase 4 缺"当前基线"报告（中）

`TEST-REPORT-v0.1.0.md` / `TEST-REPORT-cl002.md` 分别停在 106 / 139 测试。
之后 25 个 CL 的验证只散落在各 CL 文档的"验证"小节，没有一份能回答
"现在这个仓库的质量基线是什么"。DDD Phase 4 要求测试报告文档化，这里断了档。

### D6 根 `README.md` 三处过期（中）

- 第 5 行："当前版本 v0.1.0：底座已可用，6 个业务 server 待接入" —— 6 个 server 早已全部交付。
- 路线图：只到 CL-024，缺 CL-025~028。
- 文档表：缺 `docs/changes/`（26 份实现记录），读者找不到"每个 CL 到底改了什么"。

### D7 版本号四处未统一（轻）

CL-029 之前为 `0.21.0`（根 + 2 包 + `bin.ts`），一致性 OK；但规范化本身产生的文档结构变更
需要一次版本推进，否则 tag 无法表达"这一版是索引修复"。

### D8 无自动化索引一致性门禁（中，本 CL 不解决）

`verify:docs` 只校验 45 个关键 API 的文档-代码对齐，**不校验索引里写的数字/文件是否存在**。
D2/D3 这类失真只能靠人工发现。本次先把规范写进 `.dev/README.md`，把"索引自检"列为后续 CL。

## 三、目标状态（本次验收口径）

| 编号 | 目标 | 验收方式 |
|---|---|---|
| G1 | 6 个索引的版本号统一为 v0.22.0 | `grep -r "v0.2[12]" .dev/` 无 v0.21 残留 |
| G2 | 文件索引覆盖 100% 源文件（`packages/**/src`、`ps`、`tests`、`scripts`、`skills`、`examples`） | 逐目录比对 `ls` 与索引行 |
| G3 | 测试条数与 `vitest` 输出一致（31 文件 / 393 条） | 索引数字 == 实际运行结果 |
| G4 | Backlog 表只保留真实未完成项（3 条）+ 已完成项移出 | 人工核对 |
| G5 | Phase 3/5 在文档索引中有明确映射（由 CL 文档承载） | docs-index 有对应小节 |
| G6 | 存在版本级交付文档（`docs/05-delivery/RELEASE-v0.22.0.md`） | 文件存在且含版本/能力/门禁 |
| G7 | 存在当前基线测试报告（`TEST-REPORT-v0.21.0.md`） | 文件存在且数字与运行结果一致 |
| G8 | 根 README 与 `.dev/README.md` 的版本/形态/命令与代码一致 | 逐行核对 |

## 四、执行策略

本次是**纯文档规范化**，不修改任何运行时代码：

1. 先写本调研（Phase 1）→ 再写 `docs/changes/CL-029.md`（Phase 7 记录）
2. 重写 `.dev/project-dir-file-index.md`（G2/G3）→ 必须先把 `ls` 结果与测试统计对齐，再落笔
3. 更新 `docs-index.md`（G5/G6）、`project-dev-status.md`（G3/G4）
4. 新增 `TEST-REPORT-v0.21.0.md`（G7）、`RELEASE-v0.22.0.md`（G6）
5. 重写 `.dev/README.md`（G1/G8）、修根 README（G8）
6. 版本 0.22.0 → `npm run check` + `verify:docs` 复验 → 单次提交（对齐近 3 个 CL 的提交模式）→ tag

按原则 7（文档逻辑一致性）：本 CL **没有代码逻辑变更**，因此不存在"文档未覆盖的新逻辑"；
反向核对改为"索引条目 vs 实际文件"的机械比对，见第 3 节验收方式。