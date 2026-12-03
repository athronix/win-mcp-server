# 改进建议方案 v0.25.0

> Phase 4/5 · 2026-12-02 · 依据 `TEST-REPORT-v0.25.0.md` 与 `CONTEXT-ANALYSIS-cl034.md`
> **本版只给方案不实施**（除 skills 补全与门禁外，运行时代码未改）。
> 每条含：问题、证据、影响、方案、验收。优先级：P0 阻塞初心 / P1 显著风险 / P2 工程债 / P3 优化。

---

## 实施状态（v0.28.0 收尾）

**10 条 IP 全部落地。** 本文保留原始分析与方案（作为决策记录），每条标题后的状态即最终结果。

| 编号 | 主题 | 状态 | 版本 / CL |
|---|---|---|---|
| IP-1 | prompts/resources 暴露 skills | ✅ 已完成 | v0.26.0 / CL-035 |
| IP-2 | 能力层契约冒烟 | ✅ 已完成 | v0.27.0 / CL-037 |
| IP-3 | PS 桥并发隔离 | ✅ 已完成（分道方案） | v0.27.0 / CL-038 |
| IP-4 | eval 内容护栏 | ✅ 已完成（提级为误判，实际早已 L3） | v0.26.0 / CL-036 |
| IP-5 | CI | ✅ 已完成 | v0.28.0 / CL-039 |
| IP-6 | 错误码细分 | ✅ 已完成（26 → 31） | v0.28.0 / CL-040 |
| IP-7 | 审计落盘 | ✅ 已完成（默认关） | v0.28.0 / CL-040 |
| IP-8 | 门禁 I3 精确化 | ✅ 已完成 | v0.28.0 / CL-039 |
| IP-9 | 用例编号统一 | ✅ 已完成（430 条 0 冲突） | v0.28.0 / CL-039 |
| IP-10 | SOP 深度手册 | ✅ 已完成（两份 HANDBOOK） | v0.28.0 / CL-040 |

> 剩下的不是"待做"，而是明确边界：真机 IME 人工验证、录制删除的位置精确性、压缩包递归扫描 ——
> 三条都写在各 CL 文档的「边界」小节里，写进文档比写进代码更合适。

---
## IP-1（P0）skills 未经 MCP prompts / resources 暴露 — ✅ v0.26.0 / CL-035

**问题**
初心的原话是"mcp-skills 以 mcp-prompts / resource 形式提供"。当前
`packages/core/src/transport/gateway.ts` 只有 `registerCapabilityTools`，
**0 处** `registerPrompt` / `registerResource`。`skills/*/SKILL.md` 只是仓库里的 Markdown，
要靠用户手工复制到 `~/.workbuddy/skills/`。

**证据**
```bash
grep -n "prompt\|resource" packages/core/src/transport/gateway.ts   # 无匹配
ls skills/*/SKILL.md                                                # 6 份，纯文件
```

**影响**
- Agent 连上 server 后只知道有 73 个 tool，不知道**什么时候该用哪个、什么时候不能用**
  （`FUNCTION-SPEC` 里的"不要做"一栏，Agent 看不到）
- 每接一个新客户端（WorkBuddy / Claude Code / Cursor / 自研）都要手工拷 6 份文件
- skills 与实现的一致性只能靠仓库内门禁（`verify:skills`）保证，运行时无感知

**方案（建议分三步）**

1. **resources：把 SKILL.md 作为只读资源暴露**
   - `resource://win-mcp/skills/win-desktop` → markdown 全文
   - `resource://win-mcp/spec/functions` → `FUNCTION-SPEC.md` 的能力表（可由代码生成，与实现零漂移）
   - 在 `gateway.ts` 加 `registerSkillResources(server, { dir })`，各 `bin.ts` 传自己的 skills 目录
   - 收益：客户端 `resources/list` 就能发现手册；不需落地文件

2. **prompts：把 SOP 变成可调用模板**
   - 每个 server 注册 2–3 个 prompt，如 `win-desktop:cleanup-disk`、
     `win-browser:fill-form`、`win-system:diagnose-service`
   - prompt 内容 = 前置检查 → 工具序列 → 每步的风险提示（从 SKILL.md 的 SOP 段抽取）
   - 用户/Agent 用 `prompts/get` 拿到完整步骤，不必靠模型自己编排

3. **能力清单资源（机器可读）**
   - `resource://win-mcp/capabilities` → JSON：73 项的 `id/risk/destructive/params`
   - 与 `cap()` 的 registry 同源，**不手写**（避免第二真相源）

**工作量**：resources ~0.5 天（含测试），prompts ~1 天（内容抽取 + 6 个 server 注册），
能力清单资源 ~0.5 天。合计 **2 天**。

**验收**
- `resources/list` 能看到 6 个 skill + 1 个能力清单
- `prompts/list` 每个 server ≥2 个
- 新增 `smoke-prompts.mjs`：list/get 通；resource 内容与文件一致（哈希比对）

**风险**：MCP 的 `prompts` 需要客户端支持（部分客户端只实现 tools）。所以
**resources 优先，prompts 次之**；两者都不影响现有 tools。

---

## IP-2（P1）测试层次不统一：CDP 冒烟测 runtime 不测能力层 — ✅ v0.27.0 / CL-037

**问题**
`smoke-cdp.mjs` 直接 `new CdpRuntime()`，`smoke-desktop.mjs` 直接 `bridge.call('module', ...)`
—— 绕过了 capability handler。于是这些能力的 **schema 默认值、参数映射、`effectState`、
`warnings` 组装**在自动化里从未被执行。

**证据**
```bash
grep -c "handlerOf(" scripts/smoke-cdp.mjs      # 0
grep -oE "handlerOf\('[a-z.]+'\)" scripts/smoke-desktop.mjs | sort -u   # 仅 desktop.ui.batch
```
对照 `smoke-recorder.mjs`：全部走 `handlerOf('desktop.recorder.capture')` 等能力层。

**影响**
`browser.cdp.*` 的 5 项（status/attach/batch/wait/screenshot）+ tabs/tab.close
只有实现层覆盖；改 `inputSchema` 默认值、改 `warnings` 文案都不会被发现。

**方案**
1. 每个 server 增加一份**能力层冒烟**（不是替代现有冒烟）：
   `smoke-cdp-api.mjs` / `smoke-desktop-api.mjs` / `smoke-system-api.mjs`
2. 每个能力至少一条"最小调用"：只验 schema 接受 + 返回 envelope 结构 + `risk` 字段
   （不验业务正确性，那由实现层冒烟负责）
3. 在 `TEST-PLAN` 里把两层职责写清：**能力层验契约，实现层验算法**

**工作量**：~1.5 天（73 项里 40 项需要新用例，其余已有）。

**验收**：能力层冒烟覆盖 73/73，`TEST-REPORT` 的 B/C 档归零。

---

## IP-3（P1）PS 桥单 runspace 串行，长任务阻塞同 server 其他调用 — ✅ v0.27.0 / CL-038

**问题**
`ps-bridge.ps1` 用一个 runspace 串行执行 `invoke`/`module`。同 server 内，
一个 3 秒的 UIA 查询会挡住紧随其后的服务查询。

**证据**
`ps-bridge.ps1` 的 `Invoke-CommandInRunspace` 是单循环；实测 `smoke-desktop` 里
UIA 快照 300–800ms 期间，同进程的 `call` 全部排队。

**影响**
- 桌面自动化场景下，Agent 的"并行探测"（快照 + 读剪贴板）实际是串行的
- 响应时间不可预期，容易触发客户端超时

**方案（两档，按需选）**
- **A 档（低成本）**：`call()` 支持 `priority` 参数，短查询进优先队列；
  或对 >2s 的操作加"心跳"让客户端看到进度（MCP 无流式，需降级为"先返回 taskId"）
- **B 档（推荐）**：按域拆桥 —— `desktop` 域单独一份 pwsh（UIA 卡住不影响 system）；
  代价是每 server 多一个进程（~80MB）
- **C 档（长期）**：桥内改为"命令队列 + 双 runspace 轮转"，需要处理 PS 侧的共享状态

**工作量**：A 0.5 天 / B 1 天 / C 3 天。

**验收**：`smoke-desktop` 增加一条"并发两调用，总耗时 < 单次最长 × 1.5"。

---

## IP-4（P1）`browser.cdp.eval` 风险等级偏低 — ✅ v0.26.0 / CL-036

**问题**
`browser.cdp.eval` 标 L2 + `destructive: true`，但它在页面上下文执行**任意 JS**：
可读 `document.cookie`、`localStorage`（含 token）、发同源请求、绕过前端校验。

**证据**
`packages/servers/src/browser/capabilities.ts` 的 eval 定义；`page.eval()` 直接 `Runtime.evaluate`。

**影响**
在 attach 模式（复用用户已登录浏览器，CL-016）下，一次 eval 即可导出登录态。
这与"L2 写入操作"的风险量级不匹配 —— L2 是"改一个设置"，eval 是"可能拿到账号"。

**方案**
1. 风险等级提到 **L3**（强制人工确认，不受 `autoApprove` 影响）
2. 加**脚本白名单/黑名单**：拒绝含 `cookie|localStorage|sessionStorage|fetch|XMLHttpRequest|import(`
   的脚本，除非显式 `allowSensitive: true`
3. 返回值截断（当前 8KB）+ 对疑似凭据的字符串打码
4. `attach` 模式下默认禁用 eval（需 `allowOnAttached: true`）

**工作量**：~1 天（含测试）。**验收**：新增 4 条单测（拒绝敏感 API / 允许白名单 / attach 默认禁 / 截断）。

---

## IP-5（P1）无 CI — ✅ v0.28.0 / CL-039

**问题**
仓库无 `.github/workflows`。`npm run check` 全靠本地自觉；`docs/` 改动没人跑门禁。

**方案**
```yaml
# .github/workflows/check.yml（Windows runner）
- npm ci && npm run build
- npm run typecheck
- npm run verify:index && npm run verify:skills && npm run verify:docs
- npm test
- npm run smoke && npm run smoke:cdp && npm run smoke:browser-fs
# GUI 冒烟不上 CI（需要真实桌面），改为发布前人工 checklist
```

**工作量**：0.5 天。**验收**：PR 上能看到 4 个必需检查；GUI 用例标注"仅本地"。

---

## IP-6（P2）错误码粒度粗 — ✅ v0.28.0 / CL-040

**问题**
`INVALID_PARAMS` 同时承载：路径不存在 / 文件过大 / 类型不符 / 含控制符 / 参数缺失。
调用方无法按码分支，只能匹配文案（而文案随系统语言变）。

**证据**
`browser/fs.ts` 里 6 处 `code: 'INVALID_PARAMS'`，语义分别是"不存在/非文件/链接/过大/白名单/控制符"。

**方案**
引入二级码（保留一级兼容）：
```
POLICY_DENIED / FS_OUT_OF_SCOPE / FS_TOO_LARGE / FS_TYPE_REJECTED /
FS_DECEPTIVE_NAME / FS_EXECUTABLE / INVALID_PARAMS（仅缺参/非法值）
```
`ToolFailure.code` 增加 `subCode` 字段；`error.details.kind` 已有先例。

**工作量**：1 天（涉及 17 个码的映射表 + 调用方文档）。**验收**：`FUNCTION-SPEC` 里每个能力的
失败码列全；单测按 subCode 断言。

---

## IP-7（P2）审计链不落盘 — ✅ v0.28.0 / CL-040

**问题**
`AuditChain` 只在内存。进程退出即丢 —— 而"可审计"是产品四大原则之一。

**方案**
- 可选 append-only 文件（NDJSON），路径 `%LOCALAPPDATA%\win-mcp\audit\<server>-<date>.jsonl`
- 写入时同步 `fs.appendFileSync`（保证顺序），失败降级为内存并 `warnings`
- 启动时读尾行恢复 `prevHash`（链连续性）
- 提供 `audit.verify` 能力（读取文件并校验链）

**权衡**：落盘意味着敏感参数（即使脱敏）会留在磁盘。建议**默认关闭**，用环境变量开启，
并在 `DEPLOYMENT-GUIDE` 里写清合规影响。

**工作量**：1.5 天。**验收**：重启后 `verify` 能延续；篡改中间一行能被检出。

---

## IP-8（P2）`verify:index` 的 I3 盲区（已发现实例） — ✅ v0.28.0 / CL-039

**问题**
I3 用 **basename** 匹配索引文本。同名文件会互相掩盖：
本版就发现 `packages/core/src/bridge/errors.ts` **从未登记**，但因为 `errors.ts`
在索引里出现过（`contracts/errors.ts`、`shared/errors.ts`），检查照样通过。

**方案**
1. I3 改为按**相对路径**匹配：索引里必须出现 `bridge/errors.ts`（或完整路径）
2. 对确实只写 basename 的表格，允许"目录前缀 + basename"的宽松匹配
3. 增加 I3b：索引里列的每个路径前缀目录必须存在（防止整目录改名后仍通过）

**工作量**：0.5 天。**验收**：人为把 `bridge/errors.ts` 从索引删掉，I3 必须 FAIL。

> 本版的处置：已把该文件补登记；I3 的改进留给后续（记录在此）。

---

## IP-9（P3）测试用例编号域冲突 — ✅ v0.28.0 / CL-039

**问题**
`P-01` 同时是 policy 第 1 条与 protocol 第 1 条；`R-01` 同时是 registry 与 ast-bridge。
跨文件引用（报告、CL 文档）必须带文件名，否则歧义。

**方案**
统一为 `<域前缀>-<三位>`：`POL-001`、`PROTO-001`、`REG-001`、`AST-001`、`REC-001`…
迁移时保留旧编号映射表一个版本。

**工作量**：1 天（31 个文件，机械替换 + 逐一核对）。**验收**：`grep -oE "[A-Z]{2,5}-[0-9]{3}"`
全局无重复。

---

## IP-10（P2）skills 的 SOP 深度不足（本版部分完成） — ✅ v0.28.0 / CL-040

**问题**
本版把 6 份 SKILL.md 的工具表从 37/73 补到 73/73（按实现生成），但 **SOP 段仍是精选**：
CDP 的多 tab/iframe、UIA 的等待策略、录制回放的边界，都只有一两句。

**方案**
- 给 `win-browser` 与 `win-desktop` 各写一份**深度手册**（`HANDBOOK-*.md`），
  作为 resource 暴露（配合 IP-1），SKILL.md 只留入口与 3 个高频 SOP
- 手册内容来自各 CL 文档的"踩坑"小节 —— 那些是最贵的一手经验

**工作量**：1.5 天（两份手册）。**验收**：`verify:skills` 增加"每个 server 至少 1 份手册"检查。

---

## 优先级汇总

| 编号 | 级别 | 主题 | 工作量 | 建议顺序 |
|---|---|---|---|---|
| IP-1 | **P0** | prompts/resources 暴露 skills | 2 天 | **1** |
| IP-2 | P1 | 能力层冒烟补齐 | 1.5 天 | 2 |
| IP-4 | P1 | `cdp.eval` 提级 + 敏感 API 拦截 | 1 天 | 3（安全） |
| IP-5 | P1 | CI | 0.5 天 | 4 |
| IP-3 | P1 | 桥并发隔离 | 1–3 天 | 5 |
| IP-8 | P2 | verify:index I3 精确化 | 0.5 天 | 6 |
| IP-10 | P2 | 深度手册 | 1.5 天 | 7 |
| IP-6 | P2 | 错误码细分 | 1 天 | 8 |
| IP-7 | P2 | 审计落盘（默认关） | 1.5 天 | 9 |
| IP-9 | P3 | 用例编号统一 | 1 天 | 10 |

**建议下一版（v0.26.0）只做 IP-1 + IP-4 + IP-5**：
- IP-1 是初心缺口，不做等于产品只交付了一半
- IP-4 是安全等级错配，成本低
- IP-5 让后续所有改动有护栏

合计约 3.5 天，一次性把"能力可被发现 + 危险操作被正确拦 + 变更被校验"三件事补齐。