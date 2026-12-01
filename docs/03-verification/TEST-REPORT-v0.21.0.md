# TEST-REPORT v0.21.0（当前质量基线）

> Phase 4 验证 · 2026-12-01 · 对应代码版本 v0.21.0
> 说明：本报告替代"逐 CL 零散验证"，回答一个问题 —— **这个仓库现在的质量水位是什么**。
> 前两份报告（`TEST-REPORT-v0.1.0.md` 106 条 / `TEST-REPORT-cl002.md` 139 条）保留为历史节点。

## 一、测试规模

| 包 | 文件 | 用例 | 备注 |
|---|---|---|---|
| `packages/core` | 18 | 234 | 纯逻辑 + 真机 pwsh（`ast-bridge.test.ts` 12 条） |
| `packages/servers` | 13 | 159 | 6 server 能力层 + CDP/页面/文件策略 |
| **合计** | **31** | **393** | 0 skip |

用例分布（按域）：

| 域 | 文件 | 用例 |
|---|---|---|
| 治理链（contracts/registry/classify/policy/approval/audit/guard/taskmgr/transport） | 9 | 112 |
| 桥与计划（protocol/bridge/ast/plan） | 4 | 42 |
| 桌面域（gate/policy/indicator/uia-events/recorder） | 5 | 80 |
| 业务 server（system/shell/apps/resource/desktop 能力层） | 8 | 80 |
| 浏览器自动化（CDP/OOPIF/遮挡/上传/文件策略） | 5 | 79 |

## 二、冒烟矩阵

### headless（进 `npm run check` 门禁，任何时刻可跑）

| 冒烟 | 项数 | 结果 | 覆盖 |
|---|---|---|---|
| `smoke.mjs` | 12 | 12/12 | 分级 / 审批 / 审计链 / HTTP `/health` |
| `smoke-bridge.mjs` | 6 | 6/6 | 真机 pwsh + AST 解析 + gate 贯通 |
| `smoke-cdp.mjs` | 20 | 20/20 | 导航 / 快照 / act / 断言 / tabs / eval |
| `smoke-oopif.mjs` | 14 | 14/14 | 跨站 iframe / 宿主遮挡 / force 绕过 |
| `smoke-browser-fs.mjs` | 30 | 30/30 | 嵌套 OOPIF / 遮挡传递 / 上传内容校验 / 下载识别 |

### 真机 GUI（`npm run check:gui`，需相对干净桌面）

| 冒烟 | 项数 | 最近结果 | 覆盖 |
|---|---|---|---|
| `smoke-desktop.mjs` | 18 | 18/18 | UIA 语义树 / ref / 门控 / wait / watch / batch |
| `smoke-uia-events.mjs` | 12 | 12/12 | 结构 / 焦点 / property 事件 |
| `smoke-recorder.mjs` | 14 | 14/14 | 录制 → 计划 → 重放 + 窗口 focus + IME 文本差分 |
| `smoke-plan.mjs` | 16 | 16/16 | winget 计划三分支 + 注册表备份回滚 |
| `smoke-tune.mjs` | 12 | 12/12 | 调优快照 / 应用 / 回滚 |

> GUI 冒烟遇"靶子抢不到前台"时按 SKIP 处理并打印原因（`WIN_MCP_SMOKE_STRICT=1` 可改为 FAIL）。
> 这不是实现问题，是桌面被占用 —— 与 `USER_CONTROL` 同源。

## 三、其它门禁

| 门禁 | 结果 | 说明 |
|---|---|---|
| `npm run typecheck` | 0 error | strict + noUncheckedIndexedAccess |
| `npm run verify:docs` | 45/45 | 关键 API 的文档-代码一致性 |
| 构建 | 成功 | tsc 输出 `packages/*/dist` |
| 覆盖率（历史值，未重跑） | classify 93.5% / policy 96.9% / approval 92.2% / audit 96.8% / bridge 84.4% / guard 92.0% / taskmgr 100% | 见 TEST-REPORT-cl002；最近未重跑，作为下界参考 |

## 四、被测试固定住的历史缺陷（抽样 12 条）

这些是本仓库真实踩过、并且已经变成回归用例的坑 —— 也是测试存在的主要理由。

| # | 缺陷 | 表现 | 固定方式 | CL |
|---|---|---|---|---|
| 1 | 空命令/动态调用未标 `blocked` | 硬禁命令漏过策略 | 末尾统一 `blockReasons → blocked` | 001 |
| 2 | 审计 `entries()` 浅拷贝可被外部改写 | 审计链可被污染 | `structuredClone` + 链校验 | 001 |
| 3 | 工具参数被 zod strip | 能力收到缺字段 | schema `.passthrough()` | 001 |
| 4 | `policyControl` 无法经 MCP 调用 | 策略改不了 | 网关分支 + Provider | 001 |
| 5 | `pathAllowlist` 前缀陷阱 | `C:\Users\ab` 判成 `C:\Users\a` 之内 | 带分隔符比较（F-02/F-03） | 003 |
| 6 | URL 被误判为路径 | 浏览器能力被路径策略拦 | 命令/URL 识别分离 | 008 |
| 7 | `ToolFailure` 被过错误映射降级成 INTERNAL | 上层拿不到真实错误码 | 先判 `isToolFailure` | 012 |
| 8 | `Rect.Empty` 的 `-Infinity` 强转 Int32 | UIA 快照偶发崩溃 | 先判 NaN/Infinity | 011 |
| 9 | `$matches` 撞 PowerShell 自动变量 | 语义反查结果错乱 | 改名 `$hits` | 011 |
| 10 | `Application.DoEvents()` 不派发 UIA 事件 | 事件一条收不到 | 改 `Application.Run()`（更正 CL-017） | 020 |
| 11 | `/json/list` 的 id 与 `getTargets` 的 targetId 混用 | attach 必失败 | `targetIdOf()` 统一 | 016 |
| 12 | 冒烟里 `name.includes()` 先命中 body | 点错元素、语义全错 | 用 role + 精确 name | 024 |

## 五、不可测 / 未覆盖

| 项 | 原因 | 影响 |
|---|---|---|
| 真实 IME 会话（中文输入法候选窗、组字中间态） | 需要人工在输入法下操作，无法稳定自动化 | `uia-diff` 只验证了"值变化→文本"这条链路 |
| 真实登录态下载 | 需要账号 | 用"HTML 冒充文件"模拟，已覆盖识别逻辑 |
| 提权（`runAsAdmin`） | 未实现真正提权 | 能力只判级 |
| 多进程审批凭证共享 | 设计限定单进程 | 多实例部署需各自审批 |
| OOPIF 四层以上 | 冒烟只造了三层 | 递归 autoAttach 有 8 层保护，未压测 |

## 六、结论

- 393 条用例 + 5 类 headless 冒烟全部通过，`npm run check` 可作为合并前门禁。
- 真机 GUI 冒烟全部通过，但依赖桌面状态，只能作为发布前人工复核项。
- 主要风险集中在"环境相关"（门控夺回、UIA 无响应窗口、桌面被占用），不是逻辑缺陷。
- 索引与文档的失真问题已在 CL-029 修复；自动化索引自检列为 BL-4。