# RELEASE v0.24.0

> Phase 7 交付 · 2026-12-01
> 本版做掉最后一条工程债 BL-4：把"索引一致性"从人工检查变成门禁。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.24.0` |
| 上一版 | `0.23.0`（backlog 清理：删除语义 / 焦点读取与中文输入 / 上传扫描） |
| Git tag | `v0.24.0` |
| 包版本 | `win-mcp-servers@0.24.0` / `@win-mcp/core@0.24.0` / `@win-mcp/servers@0.24.0` |
| 运行时 | Node.js ≥ 22、PowerShell 7（`pwsh`）、Chromium 内核浏览器 |
| 变更类型 | chore（工具链）+ docs，无运行时行为变更 |

## 二、本版变更：索引自检门禁

新增 `scripts/verify-index.mjs` + `npm run verify:index`，6 类 10 项：

| 编号 | 检查 | 抓到过什么（真实事件） |
|---|---|---|
| I1 | 六索引齐全 | — |
| I2 | 版本一致（3 包 + bin + 4 索引头部） | 本次升 v0.24.0 时立刻报 `.dev` 还是 0.23.0 |
| I3 | 源文件覆盖（src/ps/tests/scripts/skills/examples） | 本次报 `verify-index.mjs` 自身未登记 |
| I4 | 索引引用存在 | 本次报 41 处误报 → 改成 basename 兜底；仍能抓真错（N-3） |
| I5a-d | 测试条数（逐文件 / 分组 / 总数） | CL-029 的"139 vs 393"那类失真 |
| I6a-b | 文档登记与引用 | 本次报 `CL-033.md` 未登记、`RELEASE-v0.24.0.md` 尚未创建 |

**接入位置**：`npm run check` 的第二位（`typecheck` 之后、`test` 之前），耗时 ~150ms。
索引错了不用等 40 秒测试跑完。

## 三、门禁有效性验证（负向测试）

只跑全绿不算验证。做了 5 个负向用例，全部按预期失败并恢复：

| 用例 | 制造的错误 | 结果 |
|---|---|---|
| N-1 | `recorder.test.ts` 条数 30 → 31 | I5b FAIL ✓ |
| N-2 | docs-index 版本 → v9.9.9 | I2 FAIL ✓ |
| N-3 | `verify-index.mjs` → `verify-index-typo.mjs` | I4 FAIL ✓ |
| N-4 | `405 passed / 31 files` → `405 passed / 30 files` | I5d FAIL ✓ |
| N-5 | 恢复后 | 10/10 全绿 ✓ |

## 四、质量门禁（发版前实测）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm run verify:index` | **10/10**（新增） |
| `npm test` | 405 passed / 31 files / 0 skip |
| `npm run smoke` 等 5 类 headless | 12/12 + 6/6 + 20/20 + 14/14 + 30/30 |
| `npm run verify:docs` | 45/45 |

## 五、升级注意

1. **无运行时变更**：`git pull` 即可，不需要重装依赖。
2. **CI 加一步**：建议在流水线里跑 `npm run verify:index`（或直接用 `npm run check`）。
3. **新增文件要登记**：任何新增源文件/脚本/测试/文档如果不进 `.dev/project-dir-file-index.md`，
   `check` 会直接失败 —— 这是有意的（CL-029 的根因就是"整块没登记"）。
4. **改测试要同步条数**：索引里每个测试文件的条数必须等于静态 `it(` 计数。

## 六、已知边界（自检脚本自身）

| 边界 | 说明 |
|---|---|
| 只查数字/路径/版本，不查语义 | 描述写错发现不了 |
| 静态计数 | 若将来用循环动态生成用例会失真 |
| 文档按 basename 匹配 | 不同目录的同名文档会漏判 |
| 不校验表格结构 | 格式坏但数字对仍能过 |

## 七、backlog 现状

| 项 | 状态 |
|---|---|
| BL-1 真机 IME 人工验证 | 保留（需人操作输入法） |
| BL-4 索引自检自动化 | **本版完成** |
| BL-5 删除位置精确性 | 保留（明确边界） |
| BL-6 压缩包递归扫描 | 保留（明确边界） |

剩下的都是"写进文档比写进代码更合适"的边界项，没有待做工程债。

## 八、发版清单

- [x] CL-033 文档 + 负向验证记录
- [x] 5 大索引同步 + `.dev/README.md` 命令块
- [x] 版本号：`package.json` ×3 + `bin.ts` + 4 个索引头部
- [x] 原子提交：`chore(CL-033): 索引自检自动化 (v0.24.0)`
- [x] tag `v0.24.0`
- [x] 推送 GitHub + Gitee（含 tag）