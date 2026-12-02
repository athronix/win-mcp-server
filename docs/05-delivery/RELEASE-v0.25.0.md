# RELEASE v0.25.0

> Phase 7 交付 · 2026-12-02
> **review & proposal 版本**：补齐六类文档、修好 skills 覆盖、给出 10 条改进建议。
> **运行时代码零改动**（除 skills 与校验脚本），无行为变更。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.25.0` |
| 上一版 | `0.24.0`（索引自检自动化） |
| Git tag | `v0.25.0` |
| 包版本 | `win-mcp-servers@0.25.0` / `@win-mcp/core@0.25.0` / `@win-mcp/servers@0.25.0` |
| 变更类型 | docs + chore（文档体系 + skills 补全 + 新门禁） |

## 二、本版交付

### 2.1 六类文档（8 份）

| 类别 | 文档 |
|---|---|
| 产品文档 | `docs/04-peripherals/PRODUCT-MANUAL.md` |
| 产品功能文档 | `docs/04-peripherals/FUNCTION-SPEC.md`（73 项逐条） |
| 技术架构文档 | `docs/02-design/ARCHITECTURE-overview.md` |
| 模块实现文档 | `docs/02-design/DESIGN-modules.md`（13 模块 + 6 server + 12 PS 文件） |
| 测试方案 | `docs/02-design/TEST-PLAN-v0.25.0.md` |
| 验证报告 | `docs/03-verification/TEST-REPORT-v0.25.0.md` |
| 问题建议 | `docs/03-verification/IMPROVEMENT-PROPOSALS-v0.25.0.md` |
| 调研 | `docs/01-investigation/CONTEXT-ANALYSIS-cl034.md` |

### 2.2 skills 覆盖 37/73 → 73/73

6 份 SKILL.md 的能力速查表按实现重新生成，修正失效描述与跨域误引用。
`desktop` 从 5 项补到 18 项、`browser` 从 5 项补到 21 项 —— 补的正是 UIA 与 CDP 这两块。

### 2.3 新门禁 `verify:skills`

4 项（S1 覆盖 / S2 引用存在 / S3 分域完整 / S4 FUNCTION-SPEC 与实现一致），进 `npm run check`。

## 三、Review 结论（一句话版）

> **"能让 Agent 做事"已经做到了；"让 Agent 知道该怎么做、不该怎么做"还差一个协议出口。**

初心的"以 mcp-prompts / resource 形式提供 skills"**完全未实现**（`gateway.ts` 里 0 处注册），
这是 P0 缺口 IP-1。其余 9 条为 P1-P3 的工程债与优化。

## 四、质量门禁（发版前实测）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm test` | 405 passed / 31 files / 0 skip |
| `verify:docs` | 45/45 |
| `verify:index` | 10/10 |
| `verify:skills` | 4/4（73 项全覆盖） |
| headless 冒烟 | 12/12 · 6/6 · 20/20 · 14/14 · 30/30 |
| GUI 冒烟 | 18/18 · 12/12 · 19/19 · 16/16 · 12/12 |

**564 次断言通过，0 失败。**

## 五、升级注意

1. **无运行时变更**：`git pull` 即可。
2. **skills 已重写**：如果之前把 `skills/*/SKILL.md` 拷到 Agent 目录，需要**重新拷贝**
   （旧版缺 36 项能力，且 `win-desktop` 有失效描述）。
3. **新增 `verify:skills`**：CI 里若跑 `npm run check` 会自动带上。
4. **`FUNCTION-SPEC.md` 是能力唯一清单**：新增能力必须同步，否则门禁失败。

## 六、下一步建议（详见 IMPROVEMENT-PROPOSALS）

建议 v0.26.0 只做三件（合计 ~3.5 天）：

| 编号 | 内容 | 为什么先做 |
|---|---|---|
| IP-1 | skills 以 MCP prompts/resources 暴露 | P0，初心缺口；不做等于产品只交付一半 |
| IP-4 | `browser.cdp.eval` 提到 L3 + 敏感 API 拦截 | 安全等级错配，成本低 |
| IP-5 | CI | 让后续所有改动有护栏 |

## 七、发版清单

- [x] 六类文档 + 调研 + CL-034 记录
- [x] skills 6 份重写（73/73 覆盖）
- [x] `scripts/verify-skills.mjs` + npm script + 进 `check`
- [x] 5 大索引同步 + `.dev/README.md`
- [x] 版本号：`package.json` ×3 + `bin.ts` + 4 个索引头部
- [x] 原子提交：`docs(CL-034): 全面 review + 六类文档 + skills 全覆盖 (v0.25.0)`
- [x] tag `v0.25.0`
- [x] 推送 GitHub + Gitee（含 tag）