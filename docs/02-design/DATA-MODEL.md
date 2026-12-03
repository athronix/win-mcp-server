# 数据模型（DATA-MODEL）

> 版本 v0.29.0 · 2026-12-03 · DDD Phase 2.2.4
> 本项目没有数据库，状态分三类：**进程内存**（会话态）、**磁盘文件**（可恢复）、**审计流**（可校验）。
> 本文定义每种实体的字段、键、生命周期与并发约束。
>
> 接口层的形状见 `INTERFACE-DEFINITION.md`。

## 一、状态全景

```
┌─ 进程内存（重启即失） ────────────────────────────────┐
│  ApprovalRecord   PlanRecord   Recording   RefTable   │
│  Lease（桌面租约）  EffectLedger   AuditEntry[]        │
└───────────────────────────────────────────────────────┘
┌─ 磁盘（持久） ──────────┐  ┌─ 审计流（可选持久） ─────┐
│  tune snapshot JSON    │  │  audit.ndjson（append）  │
└────────────────────────┘  └──────────────────────────┘
```

**为什么会话态一律不落盘**：录制可能含密码、计划里是待执行的写操作。
落盘等于把"临时"变"永久"。审计是唯一例外，且默认关（见 §7）。

## 二、ApprovalRecord（审批凭证）

| 字段 | 类型 | 说明 |
|---|---|---|
| `approvalId` | `string` | 对外句柄 |
| `paramsHash` | `string` | `sha256(canonicalJson(params))` |
| `capabilityId` | `string` | 绑定的能力 |
| `risk` | `RiskLevel` | 登记时的判定风险 |
| `createdAt` | `number` | 登记时刻 |
| `expiresAt` | `number` | `createdAt + ttl`（默认 120s） |
| `consumed` | `boolean` | 一次性标记 |

**键**：`approvalId`。**索引**：`paramsHash`（同参数重发才能命中）。

**并发约束**：`consume()` 必须原子 —— 先置 `consumed` 再返回，否则两个并发请求会都通过。

**失效后果**：客户端需重新发起（同参数），系统状态未变。

## 三、PlanRecord（计划）

| 字段 | 类型 | 说明 |
|---|---|---|
| `planId` | `string` | `sha256(规范化计划内容)`，同内容同 id |
| `kind` | `'winget' \| 'tune' \| 'cleanup'` | 计划类型 |
| `status` | `'ready' \| 'blocked' \| 'no-changes'` | 三分支 |
| `changes` | `Array<{ target, from?, to }>` | 待变更项 |
| `blocked` | `Array<{ reason, detail }>` | 阻塞原因（status=blocked 时） |
| `createdAt` / `expiresAt` | `number` | TTL |

**为什么 planId 用内容哈希**：`plan` 与 `apply` 可能跨请求、跨连接，
内容哈希让"同一份计划"天然对齐，不需要服务端记住"上一次是谁生成的"。

**并发约束**：`apply` 消费后置为已用；同一 planId 二次 apply 报 `PLAN_NOT_FOUND`。

## 四、Recording（录制结果）

| 字段 | 类型 | 说明 |
|---|---|---|
| `recordingId` | `string` | 对外句柄（uuid） |
| `actions` | `RecordedAction[]` | 裁剪后的可重放动作 |
| `actionCount` | `number` | `actions.length` |
| `rawCount` | `number` | 裁剪前的事件数（含丢弃的） |
| `elapsedMs` | `number` | 录制时长 |
| `textSource` | `'uia-diff' \| 'keymap'` | 文本来源，决定重放保真度 |
| `sampleCount` | `number` | 焦点文本采样次数 |

`RecordedAction` 的形状：

```ts
{ atMs, kind: 'click'|'wheel'|'key'|'type'|'focus'|'delete',
  textSource?, text?, count?, truncated?, vk?, char?, point?, amount?,
  target?: { automationId?, role?, name? }, windowHandle?, windowTitle? }
```

**生命周期**：60 分钟 + LRU 20。**不做持久化**：录制默认不含文本，但开了 `captureText`
就可能含密码 —— 落盘风险高于收益。

**失效后果**：`NOT_FOUND`，需重新录制。

## 五、RefTable（UIA/CDP 快照引用）

| 字段 | 说明 |
|---|---|
| `snapshotId` | 递增整数（`@u3`、`@s3`） |
| `nodes` | `Map<refIndex, Element>` |
| `kind` | `'uia' \| 'cdp'` |

**保留策略**：最近 8 份快照，超出后最旧的整份失效（其 ref 全部 `STALE_REF`）。

**为什么不按单条淘汰**：ref 之间有引用关系（父/子），按条淘汰会留下悬空引用。

## 六、Lease（桌面租约）

| 字段 | 说明 |
|---|---|
| `expiresAt` | 默认 5 分钟 |
| `holder` | 固定 `'agent'`（预留多 agent 扩展） |
| `releasedAt` | 用户夺回时刻 |

**夺回判定**：`idleMs < 600` 且 `距我方上次输入 > 900` → 视为用户接管（`OWN_GRACE_MS`）。
已知副作用：**外部进程注入的点击也会被判成用户夺回**（见 CL-026 踩坑）。

## 七、AuditEntry（审计记录）

### 7.1 内存 + 可选落盘

| 字段 | 说明 |
|---|---|
| `seq` | 单调递增（落盘时跨进程续接） |
| `ts` | 毫秒时间戳 |
| `traceId` | 调用链 id |
| `capabilityId` / `risk` | 能力与判定风险 |
| `paramsHash` | 参数哈希（不存原文） |
| `outcome` | `denied` / `approval_required` / `approval_mismatch` / `auto_approved` / `executed` / `failed` |
| `paramsRedacted` | 脱敏后的参数 |
| `prevHash` / `hash` | HMAC-SHA256 链 |

`hash = HMAC(secret, prevHash + "\0" + canonicalJson(正文))`

### 7.2 脱敏规则

| 规则 | 说明 |
|---|---|
| 敏感键 | `/password\|passwd\|secret\|token\|apikey\|api_key\|credential\|cookie\|authorization\|private_key/i` → `***` |
| 长字符串 | 超 200 字符截断并标 `…[truncated N]` |
| 深度 | 超 8 层 → `[depth-limit]` |

### 7.3 落盘格式（NDJSON）

```json
{"seq":1,"ts":1733...,"traceId":"...","capabilityId":"system.info.get","risk":"L0","paramsHash":"...","outcome":"executed","paramsRedacted":{},"prevHash":"genesis","hash":"..."}
```

- 一行一条，append-only
- 启动时读尾部 8KB 取最后一行，用其 `seq`/`hash` 作为起点（跨进程不断链）
- 写盘失败 → `sinkBroken=true` + 一条诊断，**不抛错**
- `verifyFile()` 逐行校验，返回 `{ valid, entries, brokenAtSeq }`

**不存**：调用栈、返回值、原始参数（只存哈希 + 脱敏副本）。

## 八、EffectLedger（效果账本）

| 字段 | 说明 |
|---|---|
| `key` | `capabilityId + paramsHash` |
| `state` | `'committed' \| 'unknown'` |
| `at` | 记录时刻 |

**用途**：`effectState=unknown` 的调用记入账本，同参数重试被拒 → 防止"以为没做，其实做了"。

## 九、TuneSnapshot（调优快照，磁盘）

```json
{ "snapshotId": "...", "createdAt": 1733..., "items": [ { "id": "...", "before": {...}, "after": {...} } ] }
```

**回滚必须逆序**：后应用先撤销，否则服务依赖会打架（CL-014）。

## 十、并发与一致性

| 资源 | 并发策略 |
|---|---|
| 桌面动作（键鼠/截图） | 信号量 `DESKTOP=1`（互斥，两个 Agent 同时点鼠标结果不可预测） |
| 系统写入 | 分类信号量（同类串行） |
| 浏览器 | `BROWSER=N`（可并发，tab 级隔离） |
| 桥 | 单 runspace 串行；desktop 分道后 UIA 与主道并行 |
| 审批/计划/录制表 | 单进程内存，JS 单线程天然串行 |

**跨进程一致性**：不做。6 个 server 各自独立，不共享状态 —— 这也是"审批凭证不可跨进程"的原因。