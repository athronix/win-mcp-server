# 接口定义（INTERFACE-DEFINITION）

> 版本 v0.29.0 · 2026-12-03 · DDD Phase 2.2.5
> 本文定义**所有对外契约**：MCP 三个面（tools / resources / prompts）、统一返回包装、
> 审批与门控的状态机、计划与录制的句柄协议、错误码。
>
> 逐能力的参数清单在 `../04-peripherals/FUNCTION-SPEC.md`；本文给的是**族契约**——
> 同类能力返回什么形状、失败什么码，比重复 73 遍签名更有用。

## 一、MCP 三个面

| 面 | 数量 | 谁消费 | 是否影响状态 |
|---|---|---|---|
| tools | 73 | Agent 按需调用 | 是（写入类要审批） |
| resources | 2~3 / server | 客户端按需加载 | 否（只读） |
| prompts | 3~4 / server | Agent 取标准流程 | 否（只读） |

### 1.1 resources

| URI | 类型 | 内容 |
|---|---|---|
| `win-mcp://skills/<server>` | text/markdown | `skills/win-<server>/SKILL.md` 全文（能力速查 + SOP + 不要做） |
| `win-mcp://capabilities` | application/json | 本 server 的能力清单（`total` / `byRisk` / `capabilities[]`） |
| `win-mcp://handbooks/<server>` | text/markdown | `HANDBOOK.md`（仅 browser / desktop 有） |

能力清单 JSON 的条目形状：

```json
{ "id": "system.info.get", "name": "系统概览", "risk": "L0", "destructive": false, "domain": "system" }
```

**不含参数 schema** —— 参数在 `tools/list` 里已有，重复一遍会漂。

### 1.2 prompts

名字形如 `<server>-sop-<n>`（如 `win-system-sop-2`），来自 SKILL.md 的 `### ` 小节。

| 字段 | 值 |
|---|---|
| 参数 | `target?: string`（本次目标，注入到正文末尾） |
| 返回 | `messages: [{ role: "user", content: { type: "text", text } }]` |
| 正文结构 | 角色说明 + 步骤（原文）+ `本次目标：<target>` |

**不是模板引擎**：prompt 内容在注册时从手册现算，手册改了 prompt 跟着变。

## 二、统一返回包装（envelope）

所有 tool 的 `structuredContent` 都是这个形状：

```ts
{
  ok: boolean,
  data?: unknown,                                  // 成功时的结果
  risk: 'L0' | 'L1' | 'L2' | 'L3',                 // 本次调用的判定风险
  effectState?: 'committed' | 'unknown' | 'rolled-back',
  applied?: unknown,                               // 计划类：实际应用的内容
  warnings?: string[],                             // 不阻断但必须让调用方知道
  error?: { code: ErrorCode, message: string, details?: Record<string, unknown> }
}
```

三条硬约定：

| 约定 | 含义 | 违反的后果 |
|---|---|---|
| `effectState` 写入类必须给 | `unknown` = 可能做了也可能没做 | 调用方盲目重试会重复执行 |
| `warnings` 不做成败判断 | 只影响"要不要看" | 漏掉会导致误判（如下到登录页） |
| `error.code` 是唯一分支依据 | 文案随系统语言变 | 匹配文案的代码会失效 |

## 三、族契约（按返回形状分组）

| 族 | 能力 | `data` 形状 | 失败码 |
|---|---|---|---|
| **list** | `*.list` | `{ items|windows|tabs|entries: T[], total?: number, truncated?: boolean }` | `PROVIDER_UNAVAILABLE` / `TIMEOUT` |
| **get** | `*.get` / `*.status` | 单对象（字段随对象而定） | `PROVIDER_UNAVAILABLE` |
| **act** | `*.act` / `*.control` | `{ via: string, resolved?: 'live'|'reidentified', readback?: Record<string, unknown> }` | `STALE_REF` / `AMBIGUOUS_TARGET` / `OCCLUDED` / `WINDOW_NOT_FOUND` |
| **snapshot** | `ui.snapshot` / `cdp.snapshot` | `{ nodes: T[], window?: {...}, truncated?: boolean }` | `WINDOW_NOT_FOUND` / `PROVIDER_UNAVAILABLE` |
| **wait** | `*.wait` / `*.watch` | `{ hit: boolean, elapsedMs: number, ref?: string }` | `TIMEOUT` |
| **plan** | `*.plan` | `{ planId, status: 'ready'|'blocked'|'no-changes', changes: [], blocked?: [] }` | `PLAN_BLOCKED` |
| **apply** | `*.apply` / `*.execute` | `{ applied: [...], effectState }` | `PLAN_NOT_FOUND` / `PLAN_EXPIRED` / `PLAN_MISMATCH` / `NO_CHANGES` |
| **file** | `cdp.upload` / `cdp.download` | `{ files: [...], totalBytes, warnings }` | `FS_*` 系列 |
| **recorder** | `recorder.*` | `{ recordingId, actions: [...], actionCount }` | `NOT_FOUND`（录制过期） |
| **eval** | `cdp.eval` | 脚本返回值，>8KB 时 `{ truncated, size, preview }` | `POLICY_DENIED`（命中敏感 API）/ `CDP_EVAL_FAILED` |

## 四、审批契约（两阶段）

```
第 1 次调用：handler 不执行，登记凭证
  ← { ok: false, error: { code: 'APPROVAL_REQUIRED' }, details: { approvalId, impact, preview, expiresAt } }
用户确认
第 2 次调用：同参数 + __approvalId
  → 执行，返回正常 envelope
```

| 规则 | 值 |
|---|---|
| 凭证键 | `sha256(canonicalJson(params))` —— 改一个字符即失效 |
| TTL | 120s（`approvalTimeoutMs`） |
| 一次性 | 消费即失效，重复使用报 `APPROVAL_MISMATCH` |
| 绕过 | 无。`autoApprove` 只影响**是否要人工确认**，不跳过参数校验与策略 |

**L3 例外**：`forceApproval` 的能力（`desktop.control.policy`、`system.backup.restore`）
即使 `autoApprove` 也要求人工确认。

## 五、门控状态机（桌面）

```
                  ┌────────────┐
   调用 ─────────► │ 评估门控    │
                  └─────┬──────┘
        ┌───────────────┼────────────────┐
        ▼               ▼                ▼
   relaxed/有租约   需要征求          用户正在操作
        │               │                │
        ▼               ▼                ▼
    执行          consent 对话框    USER_CONTROL（拒绝）
                        │
            ┌───────────┼───────────┐
            ▼           ▼           ▼
         同意        拒绝/超时    不可用
            │           │           │
            ▼           ▼           ▼
        执行       CONTROL_DENIED  按策略放行/拒绝
```

| 状态 | 含义 | 调用方该做什么 |
|---|---|---|
| 无租约 | 首次直接输入 | 会弹同意框（balanced） |
| 有租约 | 5 分钟内有效 | 直接执行 |
| `USER_CONTROL` | 用户移动鼠标/敲键（含**外部进程注入**） | 别重试，问用户 |
| `CONTROL_DENIED` | strict 档或用户拒绝 | 说明意图再试 |

租约/会话状态全在内存，进程重启即失效。

## 六、句柄协议

| 句柄 | 生成方 | 有效期 | 失效码 |
|---|---|---|---|
| `approvalId` | `ApprovalStore` | 120s | `APPROVAL_MISMATCH` |
| `planId` | `plan/store.ts` | TTL + LRU | `PLAN_NOT_FOUND` / `PLAN_EXPIRED` |
| `recordingId` | `RecordingStore` | 60 分钟 + LRU 20 | `NOT_FOUND` |
| `ref`（`@u3:e12`） | 快照 | 最近 8 份快照内 | `STALE_REF` |
| `snapshotId`（调优） | 磁盘 | 持久 | — |

**共同点**：句柄都不透明、不跨进程、不可猜。跨快照/跨进程使用一律报错而不是"尽力匹配"。

## 七、错误码（31 个，按语义分组）

| 组 | 码 |
|---|---|
| 审批 | `APPROVAL_REQUIRED` `APPROVAL_MISMATCH` |
| 策略 | `POLICY_DENIED` `ADMIN_REQUIRED` `COMMAND_BLOCKED` |
| 预检 | `PREFLIGHT_UNAVAILABLE` `PREFLIGHT_FAILED` `INVALID_SYNTAX` |
| 桌面 | `STALE_REF` `AMBIGUOUS_TARGET` `OCCLUDED` `CONTROL_DENIED` `USER_CONTROL` |
| 计划 | `PLAN_NOT_FOUND` `PLAN_EXPIRED` `PLAN_MISMATCH` `PLAN_BLOCKED` `NO_CHANGES` |
| 备份 | `BACKUP_NOT_FOUND` |
| 文件 | `FS_NOT_FOUND` `FS_SYMLINK` `FS_OUT_OF_SCOPE` `FS_TOO_LARGE` `FS_TYPE_REJECTED` |
| 通用 | `TIMEOUT` `UNKNOWN_CAPABILITY` `INVALID_PARAMS` `PROVIDER_UNAVAILABLE` `EFFECT_UNKNOWN` `GUARD_ASSERTION_FAILED` `INTERNAL` |

`INVALID_PARAMS` 只留"缺参 / 值非法"，文件系统类一律用 `FS_*`（CL-040）。

## 八、兼容性约定

| 变更 | 是否破坏兼容 | 处理 |
|---|---|---|
| 新增能力 | 否 | 只增 `tools/list` |
| 新增可选参数 | 否 | 旧调用不受影响 |
| 新增错误码 | **是**（若调用方穷举） | 文档标"新增码"，按组归并处理 |
| 改返回字段名 | 是 | 走大版本，或加新字段并保留旧字段一个版本 |
| 改风险等级 | 是 | 必须写进 RELEASE 的"升级注意" |
| 改默认值 | 是 | 同上 |