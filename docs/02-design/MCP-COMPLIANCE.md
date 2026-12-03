# MCP 规范性对照（mcp-builder）

> 版本 v0.30.0 · 2026-12-03 · 依据 `mcp-builder` skill 的规范逐条核查
> 检查对象：73 项能力、6 个 server、`@win-mcp/core` 的传输与治理层

## 一、符合项

| 规范条目 | 本项目的做法 | 证据 |
|---|---|---|
| **Server 命名**（前缀 + 语义名） | `win-mcp-system` / `-shell` / `-apps` / `-resource` / `-desktop` / `-browser` | 6 个 `bin.ts` |
| **Tool 命名**（一致前缀、动作导向） | 三段式 `<域>.<对象>.<动作>`（`system.service.control`），比规范的"前缀+动作"更严格，`registry/cap.ts` 强制校验 | `assertCapabilityId` |
| **Tool description** | 每项含"做什么 + 风险 + 边界 + 何时别用" | 73 项，中位 185 字节 |
| **Input schema** | zod，全部字段有 `.describe()`；约束用 `min/max` | `capabilities.ts` |
| **Tool annotations** | 四项齐全（`readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`），默认值由风险等级推导，可显式覆盖 | `registry/cap.ts` `normalizeAnnotations`，52/52 齐全 |
| **structuredContent** | 统一 envelope（`ok/risk/data/effectState/warnings/error`） | `transport/gateway.ts` `toCallResult` |
| **错误在 result 内**（非协议错误） | 一律 `isError: true` + `error.code`；审批用 `isError: false` | 同上 |
| **错误消息可操作** | 每个非预期错误带"怎么继续"（如"带 `allowOutsideDefault: true` 重试"） | 见 `browser/fs.ts` 各分支 |
| **分页 / 结果裁剪** | list 类支持 `maxItems` / `top` / `filter`，返回 `truncated` 标记 | `FUNCTION-SPEC` 参数列 |
| **Transport** | stdio（默认）+ streamable HTTP（`WIN_MCP_HTTP_PORT`，含 `/health`） | `gateway.ts` `startStdio` / `startHttp` |
| **DNS rebinding 防护** | HTTP 只接受回环 Host（`localhost/127.0.0.1/::1`） | `LOOPBACK_HOSTS` |
| **测试** | 439 单元/集成 + 102 headless 冒烟 + 77 真机 GUI | `TEST-REPORT-v0.28.0.md` |
| **文档** | 六类 + 接口/数据模型/用例清单 | `docs/` |
| **Evaluation**（Phase 4） | **本版新增** 10 题只读评测 | `evaluations/win-mcp-system.xml` |

## 二、本次修复的偏差

### 2.1 P1：注册表路径写法不兼容（可用性缺陷）

```ts
// 修复前
registry.read({ path: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion', name: 'ProductName' })
→ { exists: false }        ← 键明明存在

registry.read({ path: 'HKLM:\\SOFTWARE\\...', ... })
→ { exists: true, value: 'Windows 10 Home China' }
```

**问题**：只有 PowerShell provider 形式（带冒号）能读。Agent 自然会写 `HKLM\...`（Regedit 风格）
或 `HKEY_LOCAL_MACHINE\...`，两者都**静默返回 `exists:false`** —— 看起来像"键不存在"，
Agent 会据此下错误结论。这违反规范的 **Actionable Error Messages** 与 **Input Validation**。

**修复**（`ps/modules/system.ps1`）：

- 新增 `ConvertTo-RegistryProviderPath`：把 `HKLM` / `HKLM:` / `HKEY_LOCAL_MACHINE` /
  `HKEY_LOCAL_MACHINE:` 四种根名统一归一化成 `HKLM:\...`
- 返回里区分失败原因：`reason=KEY_NOT_FOUND`（键不存在）vs `reason=VALUE_NOT_FOUND`（键在但值不存在）
- 能力描述与 `path` 参数说明写明"两种根名都接受"
- 冒烟新增 `API-registry`：四种写法 × 读同一个值，全部必须成功；`API-registry-reason`：两种 reason 必须可区分

### 2.2 P2：技能文档与实现不符

`skills/win-system/SKILL.md` 写"`system.backup.restore` 是 L3"，实际是 **L2 + destructive**。
`verify:skills` 只校验"工具存在"，查不了风险等级 —— 已改正，并把这条差异写进 CL-042。

## 三、有意不做的

| 规范条目 | 为什么不采纳 |
|---|---|
| **`outputSchema`** | 73 个能力的 `data` 结构各异，声明只能用 `z.unknown()`（等于没声明）。更关键：SDK 在声明 `outputSchema` 后以 `structuredContent` 为主返回，可能改变现有 `content` 行为。本项目 envelope 已是稳定 wrapper，客户端读它即可 |
| **返回 Markdown**（`response_format`） | 本项目的消费者是 Agent 而非人；JSON 更利于程序化判断（`ok` / `risk` / `effectState`）。人的可读性由 `content` 里的文本块承担 |
| **description 精简** | 平均 262 字节、最长 1080 字节，确实比"一句话概括"长。这是**有意取舍**：Windows 操作的坑（门控夺回、审批两阶段、STALE_REF）不写进描述，Agent 会在运行时踩。体量可控（`tools/list` 全量约 19KB），且换来了准确的边界判断 |
| **聚合入口（一个进程挂 73 个 tool）** | 会让审批/门控/审计状态跨域共享，审计边界变模糊。见 `ARCHITECTURE-overview.md` §7 |

## 四、评测（Phase 4）

`evaluations/win-mcp-system.xml`，10 题：

| 类型 | 题 | 测什么 |
|---|---|---|
| 硬件事实 | 制造商型号、核数差、内存量、卷容量 | 结构化字段的读取与取值 |
| 跨结果计算 | 逻辑核 − 物理核、两卷使用率比较 | 多字段/多卷的筛选与计算 |
| 概念映射（歧义） | "负责 Windows 更新的服务" → `wuauserv` | 概念到实现名的映射 |
| 歧义陷阱 | Git 版本（会同时匹配 GitHub CLI） | 结果集里的精确筛选 |
| 资源发现 | 能力清单里 destructive 数量 | `win-mcp://capabilities` |
| 手册理解 | SOP 小节数、"不要做"条数 | `win-mcp://skills/win-system` |

**答案已逐条实测**（用 L0 能力真跑），并做了稳定性筛选：不问题进程数、不问剩余空间、
不数事件条数 —— 那些每次都会变。

**局限（如实说）**：答案与具体部署耦合（主机名、安装软件、系统语言）。
换机器后需要重新标定。这本身是有意义的信号 —— 它会暴露"某处假设了特定环境"。

## 五、复查方式

```bash
npm run check          # 439 测试 + 7 类 headless 冒烟（含 API-registry）
npm run verify:skills  # skills 与能力一致性
node scripts/smoke-api.mjs   # 73 项元数据契约（含注解与风险分布断言）
```

注解覆盖率与风险分布由 `API-02`（34/12/25/2）与元数据契约（`API-01`）守住。

## 六、结论

对照 mcp-builder 的 15 条核心规范：**12 条符合、3 条有意不采纳（均已说明理由）**。
本次修掉 1 个 P1 可用性缺陷（注册表路径）与 1 处文档失实，补上了唯一完全缺失的
Phase 4（评测）。

真正有价值的不是"勾完清单"，而是 2.1 那个发现：**一个静默的 `exists:false`
让 Agent 得出"注册表键不存在"的错误结论** —— 这种缺陷用测试很难抓（返回结构合法），
只有按规范追问"Agent 拿到这个结果会怎么想"才会暴露。