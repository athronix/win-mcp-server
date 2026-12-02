# CONTEXT-ANALYSIS-cl034：全面 Review 与文档体系补齐

> Phase 1 调研 · CL-034 · 2026-12-02
> 触发：按项目初心（"一整套让 AI Agent 高效管理 Windows 的 MCP server，含 tools 与以
> prompts/resource 形式提供的 skills"）全面审视产品、架构与实现，补齐六类文档，
> 并做一次完整验证。

## 一、调研方法与口径

| 维度 | 手段 | 数据 |
|---|---|---|
| 能力清单 | 解析 6 个 `capabilities.ts` 的 `id/name/risk/destructive/inputSchema` | 73 项，L0 34 / L1 12 / L2 25 / L3 2 |
| skills 覆盖 | 提取 `skills/*/SKILL.md` 里反引号包裹的工具 ID，与能力清单求差 | 覆盖 37/73 = **51%** |
| 测试覆盖 | 每个能力 ID 在 `packages/*/tests` 与 `scripts/smoke*.mjs` 中的出现次数 | 26 项无单测提及、43 项无冒烟提及、**14 项两者皆无** |
| 协议面 | 检索 `gateway.ts` 的 `prompts` / `resources` 注册 | **0 处** |
| 进程模型 | 读 6 个 `bin.ts` + `bridge.ts` | 每 server 进程一份 PowerShellBridge |
| 文档盘 | `find docs -name "*.md"` + 分类 | 43 份，缺产品/功能/架构/模块实现/测试方案四类 |

## 二、对照初心的三条差距

### F1（P0）skills 未经 MCP prompts / resources 暴露

初心的原话是"以 mcp-prompts / resource 形式提供"。当前实现里：

```
packages/core/src/transport/gateway.ts
  └─ registerCapabilityTools()   ← 只有 tools
```

`McpServer` 从未调用 `registerPrompt` / `registerResource`。`skills/*/SKILL.md` 只是仓库里的
Markdown，要靠用户手工复制到 Agent 的 skills 目录（WorkBuddy 的 `~/.workbuddy/skills/`）。

后果：
- Agent 连上 server 后**不知道自己有哪些能力**（tools 列表能给，但"怎么组合、什么时候别用"给不了）
- 每接一个新客户端都要手工拷 6 份文件
- skills 与实现的一致性**没有任何机制保证**（F2 就是这么烂掉的）

### F2（P0）skills 内容停留在 CL-009，覆盖只有 51%

| skill | 文档列出 | 实现 | 缺 |
|---|---|---|---|
| win-system | 11 | 13 | `backup.list` / `backup.restore` |
| win-shell | 4（含 1 处跨域引用） | 4 | — |
| win-apps | 6 | 8 | `winget.plan` / `winget.apply`（CL-013 的核心能力） |
| win-resource | 6（含 2 处跨域引用） | 9 | `tune.catalog/plan/apply/rollback/snapshots` 全部 |
| win-desktop | 5 | 18 | **UIA 语义树、键鼠、门控、事件、录制回放 13 项全部** |
| win-browser | 5 | 21 | **CDP 通道 16 项全部** |

缺的正好是最需要指引的部分。`win-desktop` 的开头甚至写着"不含 UIA 元素定位与键鼠注入" ——
这句话现在是错的（CL-011 之后 UIA 是核心）。

### F3（P1）测试层次不统一，能力层在部分链路上没被端到端覆盖

抽查两个冒烟：

| 冒烟 | 调用方式 | 覆盖到哪一层 |
|---|---|---|
| `smoke-recorder.mjs` | `handlerOf('desktop.recorder.capture')` | 能力层（schema / 门控 / 错误映射）✓ |
| `smoke-cdp.mjs` | `new CdpRuntime()` 直接调 | 实现层（算法 / CDP 协议） |
| `smoke-desktop.mjs` | `bridge.call('module', {...})` | PS 模块函数层 |

也就是说 `browser.cdp.*` 的参数校验、`effectState`、`warnings` 组装在冒烟里**没有跑过**。
单测 `cdp.test.ts`（28 条）测的也是 runtime，不是 capability handler。

## 三、实现层发现（按严重度）

| 编号 | 问题 | 证据 | 影响 |
|---|---|---|---|
| F4 | 14 项能力无任何自动化覆盖 | `system.process.list`、`eventlog.query`、`task.list`、`startup.list`、`network.get`、`apps.app.launch`、`browser.url.open`、`cdp.status/attach/batch/wait/screenshot/tabs`、`tab.close` | 改了参数或返回结构没人发现 |
| F5 | PS 桥单 runspace 串行 | `ps-bridge.ps1` 一个 `Invoke-CommandInRunspace` 循环 | UIA 查询卡 3 秒会挡住同进程的服务查询；6 个 server 各起一份桥，跨 server 并发不受影响，但同 server 内会 |
| F6 | `browser.cdp.eval` 风险等级偏低 | `capabilities.ts` 标 L2 + `destructive: true` | 在页面上下文执行任意 JS ≈ 窃取登录态 / 绕过同源；实际风险接近 L3 |
| F7 | 错误码粒度粗 | 17 个码里 `INVALID_PARAMS` 同时用于「路径不存在」「文件过大」「类型不符」「含控制符」 | 调用方无法按码分支，只能解析文案（而文案随语言变） |
| F8 | 无 CI | 仓库无 `.github/workflows` | `check` 全靠本地自觉 |
| F9 | 无 `CHANGELOG.md` | 只有 `.dev/changed-log.md`（内部） | 外部使用者看不到版本变化 |
| F10 | `package.json` 无 `engines` | 未声明 Node ≥ 22 | 低版本 Node 直接报错而非明确提示 |
| F11 | 端口/实例假设硬编码 | 6 个 bin 各自 stdio；HTTP 模式需手动指定端口 | 无「一键起全部」入口 |

## 四、文档缺口（本次要补的六类）

| 类别 | 现状 | 缺口 |
|---|---|---|
| 产品文档 | 无 | 定位、目标用户、场景、价值、能力矩阵、roadmap |
| 产品功能文档 | 无 | 73 项能力的输入/输出/失败/边界 |
| 技术架构文档 | 有 core/bridge 技术方案，无整体架构 | 分层图、进程/线程模型、数据流、安全链、扩展点 |
| 模块实现文档 | 无 | 13 个 core 模块 + 6 个 server + PS 侧的职责与陷阱 |
| 测试方案与用例 | 有 v0.1.0 / cl002 两份（停在 139 测试） | 覆盖 73 能力的分层策略与用例矩阵 |
| 验证报告 + 问题建议 | 有 TEST-REPORT-v0.21.0（393 测试） | 本次完整验证 + 缺陷与建议方案 |

## 五、本次范围与不做的事

**做**：
1. 补齐六类文档（本 CL 的主体）
2. 补齐 6 份 SKILL.md 的工具表（37 → 73 全覆盖），保留 SOP 精选
3. 新增 `scripts/verify-skills.mjs`：skills 里提到的工具必须真实存在、且每个能力至少在某个 skill 出现
4. 跑完整验证（headless 全量 + GUI 全量），记录问题
5. 给出改进建议方案（不实施，除文档/skills/门禁外不动运行时代码）

**不做**（写成建议，留给后续 CL）：
- MCP prompts/resources 实现（需 Phase 2 设计：prompt 粒度、resource URI 方案、按需加载）
- 桥按域拆分 / 并发隔离
- 错误码细分
- CI 配置

理由：本版本定位是 `review & proposal`，代码改动面控制为"文档 + skills + 校验脚本"，
把结构性改动连同方案一起交给下一轮决策。

## 六、验收口径

| 编号 | 目标 | 验收 |
|---|---|---|
| G1 | 六类文档齐备且基于真实实现 | 每份文档引用真实文件/能力 ID/数字 |
| G2 | skills 覆盖 73/73 | `verify:skills` 报告 0 缺口 |
| G3 | 完整验证有数据 | 405+ 测试、10 类冒烟、覆盖矩阵 |
| G4 | 问题清单可执行 | 每条含证据/影响/建议方案/优先级 |
| G5 | DDD 规范通过 | `verify:index` 10/10 + 新文档全登记 |
| G6 | 发版 | v0.25.0 + tag + 双远端 |