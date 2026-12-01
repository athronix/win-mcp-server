# RELEASE v0.22.0

> Phase 7 交付 · 2026-12-01
> 本版是**文档规范化版本**：运行时代码与 v0.21.0 完全一致（0 行行为变更），
> 变更集中在 DDD 索引、文档结构与发版说明。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.22.0` |
| 上一版 | `0.21.0`（CL-027/028 上传内容校验 + 下载识别） |
| Git tag | `v0.22.0` |
| 包版本 | `win-mcp-servers@0.22.0` / `@win-mcp/core@0.22.0` / `@win-mcp/servers@0.22.0` |
| 运行时 | Node.js ≥ 22、PowerShell 7（`pwsh`）、Chromium 内核浏览器（Edge/Chrome） |
| 变更类型 | docs（无运行时行为变更） |

## 二、本版变更（CL-029）

| 编号 | 问题 | 处置 |
|---|---|---|
| D1 | `.dev/README.md` 停在 v0.1.0（命令 5 条、形态"待接入"、提交约定过时） | 重写为 v0.22.0 现状 |
| D2 | 文件索引漏掉约 60% 模块（servers/src 整块、desktop/plan、6 个 ps 脚本、13 个 server 测试、4 个靶子脚本、skills/） | 全量重写，补 `索引自检` 命令块 |
| D3 | 开发状态 Phase 4 写 139 测试（实际 393）；Backlog 3 行占位 + 5 行已完成；风险表停在 CL-004 | 数字对齐、Backlog 换成 4 条真实项、补 3 条环境类风险 |
| D4 | 文档索引缺 Phase 3/5 映射；Phase 7 缺版本级交付物 | 补 Phase 3/5 小节、拆版本级/CL 级、补 CL-001/002 归属 |
| D5 | 缺"当前基线"测试报告 | 新增 `TEST-REPORT-v0.21.0.md` |
| D6 | 根 README 版本行过期、路线图缺 CL-025~029 | 修版本行、补路线图、补文档导航 |
| D7 | 无版本级发版说明 | 新增本文件 |
| D8 | 索引失真无自动门禁 | 记录为 BL-4（不在本版实现） |

详细调研见 `docs/01-investigation/CONTEXT-ANALYSIS-cl029.md`，实现记录见 `docs/changes/CL-029.md`。

## 三、能力清单（72 项 · 与 v0.21.0 一致）

| server | 入口 | 能力数 | 能力域 |
|---|---|---|---|
| `win-system` | `packages/servers/dist/system/bin.js` | 13 | 概览 / 服务 / 进程 / 事件日志 / 任务 / 注册表读写 / 启动项 / 网络 / 设置备份恢复 |
| `win-shell` | `packages/servers/dist/shell/bin.js` | 4 | Git-Bash 受控执行 + bash 危险语法分级 |
| `win-apps` | `packages/servers/dist/apps/bin.js` | 8 | winget 查询 / 计划 / 应用 / 已装精确检测 / 启动应用 |
| `win-resource` | `packages/servers/dist/resource/bin.js` | 9 | 指标 / 卷空间 / 清理分析 / 清理 / 调优目录 / 计划 / 应用 / 回滚 / 快照 |
| `win-desktop` | `packages/servers/dist/desktop/bin.js` | 17 | 截图 / 窗口 / 剪贴板 / UIA 快照 / act / wait / watch / events / batch / input / control / recorder |
| `win-browser` | `packages/servers/dist/browser/bin.js` | 21 | 配置 / 书签 / 打开 URL / CDP（launch/attach/navigate/snapshot/act/wait/frames/batch/screenshot/tabs/eval/upload/download/downloads/tab.close） |

风险分级：L0 只读直放；L1 只读需记录；L2 写操作走审批；L3 强制人工确认（不受 `autoApprove` 影响）。

## 四、质量门禁（发版前实测）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error（strict + noUncheckedIndexedAccess） |
| `npm test` | **393 passed / 31 files / 0 skip** |
| `npm run smoke` | 12/12 |
| `npm run smoke:bridge` | 6/6 |
| `npm run smoke:cdp` | 20/20 |
| `npm run smoke:oopif` | 14/14 |
| `npm run smoke:browser-fs` | 30/30 |
| `npm run verify:docs` | 45/45 |
| `npm run check` | 全绿（上述 auto 项串行） |
| `npm run check:gui` | 上次实测全绿（desktop 18 / uia-events 12 / recorder 14 / plan 16 / tune 12），需干净桌面 |

完整数据见 `docs/03-verification/TEST-REPORT-v0.21.0.md`。

## 五、升级注意

1. **无代码变更**：从 v0.21.0 升级无需重新配置，`git pull` 即可。
2. **文档位置变了**：新增 `docs/05-delivery/`；`docs/changes/` 增至 23 份。按旧路径找文档的脚本需更新。
3. **索引是新的入口**：`.dev/project-dir-file-index.md` 现在覆盖全部源文件，改动前先查这里，不要从 grep 开始。
4. **门控默认 `balanced`**：直接输入类能力（`desktop.ui.act` / `input.send` 的 click/type/press/drag）需要租约；脚本化调用请设 `WIN_MCP_DESKTOP_CONSENT_SECONDS=0` 或先 `desktop.control.state` 确认。
5. **上传/下载策略是默认拒绝制**：可执行文件、>50 MiB 单文件、越界路径都需要显式开关，见 `docs/04-peripherals/USER-GUIDE.md`。

## 六、已知边界（沿用 v0.21.0）

| 边界 | 说明 |
|---|---|
| 真机 IME 会话未验证 | 文本还原链路已测（`uia-diff`），真实输入法候选窗/组字中间态未实测（BL-1） |
| 录制不重放删除 | 只重放插入；`Backspace` 作为按键重放（BL-2） |
| 上传不做内容扫描 | 只判可执行/过大/格式不符（BL-3） |
| 索引无自动校验 | 数字靠人工维护（BL-4） |
| OOPIF 遮挡只判宿主中心点 | 部分遮挡（露 1px）不报 |
| 提权未实现 | `runAsAdmin` 只判级 |

## 七、发版清单

- [x] 代码与文档一致性核对（`verify:docs` 45/45）
- [x] 5 大索引同步（`project-dir-file-index` / `docs-index` / `project-dev-status` / `changed-log` / `changing-log`）
- [x] `.dev/README.md` 更新为当前版本（DDD 规定它不参与常规同步，本版显式更新）
- [x] 版本号：`package.json` ×3 + `packages/servers/src/browser/bin.ts`
- [x] 原子提交：`docs(CL-029): DDD 索引与文档规范化 (v0.22.0)`
- [x] tag `v0.22.0`
- [x] 推送 GitHub（origin）+ Gitee（gitee），含 tag