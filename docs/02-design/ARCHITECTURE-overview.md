# 技术架构总览

> 版本 v0.25.0 · 2026-12-02
> 模块级实现细节见 `DESIGN-modules.md`；早前的选型记录见 `TECHNICAL-SOLUTION-core.md` / `-bridge.md`
> 本文回答"整体长什么样、一次调用怎么流、边界在哪"，不重复接口签名

## 一、分层

```
┌───────────────────────────────────────────────────────────────┐
│ MCP Client（WorkBuddy / Claude Code / Cursor）                 │
│   tools: 73 个                                                 │
│   resources: 2~3 个/server（SKILL.md 全文 + 能力清单 + 手册）     │
│   prompts: 3~4 个/server（SKILL.md 的 SOP 小节 → 流程模板）       │
└───────────────────────┬───────────────────────────────────────┘
                        │ stdio 或 streamable-HTTP（127.0.0.1）
┌───────────────────────▼───────────────────────────────────────┐
│ @win-mcp/core — 传输与治理（**库**，不是 server）                │
│                                                               │
│  transport/gateway.ts   registerTool 装饰 / toCallResult       │
│         │                /health / instructions 上限            │
│  approval/gate.ts       8 步编排：策略→分级→审批→执行→断言→审计   │
│         ├─ policy/engine.ts     拒绝优先（7 步 + 3b/4b/4c）      │
│         ├─ classify/            AST 判级（真 pwsh，可回退）       │
│         ├─ approval/store.ts    参数哈希 + TTL 120s + 一次性     │
│         ├─ guard/expect+ledger  expect[] 断言 / effect_state 账本 │
│         ├─ audit/chain.ts       HashChain + 脱敏                │
│         └─ taskmgr/semaphore    分类信号量（DESKTOP=1）           │
│  desktop/gate.ts        桌面门控（三档 + 租约 + 夺回）            │
└───────────────────────┬───────────────────────────────────────┘
                        │ bridge.call('Get-XXX', args)
┌───────────────────────▼───────────────────────────────────────┐
│ PowerShellBridge（NDJSON over stdio，常驻 pwsh 进程）           │
│   ps-bridge.ps1   ping / info / parse / invoke / module        │
│      ├─ 模块白名单（6 个 capability 模块，函数级白名单）           │
│      └─ 独立 runspace 受控执行 + 超时 Stop                     │
│  ps/modules/*.ps1  system / shell / apps / resource /          │
│                    desktop / desktop-uia / browser            │
└───────────────────────────────────────────────────────────────┘
                        │ 子进程（按需）
        ┌───────────────┼────────────────┬──────────────────┐
        ▼               ▼                ▼                  ▼
  consent-dialog   control-indicator  uia-event-agent   uia-record-agent
  （同意框）        （琥珀边框）        （UIA 事件代理）    （低级钩子录制）
```

设计意图：**Node 侧只做"要不要做、做完算不算成功"，PS 侧只做"怎么做"**。
判级、审批、审计、账本全在 Node（可单测、可注入时钟）；一切与 Windows API 打交道的
都在 PS/C#（用 `Add-Type` 内嵌 C#，不引第三方 DLL）。

## 二、进程与线程模型

| 进程 | 数量 | 生命周期 | 说明 |
|---|---|---|---|
| MCP server 进程（Node） | 每 server 一个 | 客户端会话 | 6 个 server 独立进程，各自一份 core |
| PowerShellBridge（pwsh） | 每 server 一个（懒启动） | 与 server 同寿 | 首次 `call` 时 spawn；崩溃自动重启一次 |
| consent-dialog | 每次 L2 需授权时 | 单次 | 独立进程，倒计时，退出码传结果（10/11/12/13） |
| control-indicator | 与租约同寿 | 租约期 | 琥珀色边缘，`WS_EX_TRANSPARENT｜NOACTIVATE` |
| uia-event-agent | 每次订阅 | 订阅期 | STA + `Application.Run()` 消息泵，行协议回传 `EVT｜` |
| uia-record-agent | 每次录制 | 录制期 | `WH_MOUSE_LL`/`WH_KEYBOARD_LL`，回调内只做微秒级 Win32 |

**为什么同意框和指示器要独立进程**：它们需要在自己的消息泵里跑，且不能在 UIA 卡住时
跟着卡死；独立进程还能保证"AI 卡住时用户仍能拒绝"。

**PS 桥是单 runspace 串行**（见 IP-3）：同一 server 内两个调用会排队。
跨 server 不互相阻塞（各自独立进程），这是"6 个 server 而不是 1 个"的一个实际收益。

## 三、一次调用的完整路径

以 `system.service.control { name:"wuauserv", action:"stop" }` 为例：

```
1. gateway        校验 zod schema，构造 args，取 gate
2. gate.ensure    policy.engine.evaluate() → 命中 deny？直接 POLICY_DENIED（不进审批）
3. gate           classify：真实 pwsh AST 判级 → L2
4. approval       无 approvalId → 只登记，返回 APPROVAL_REQUIRED（**系统状态未变**）
5. 用户确认后同参数重发 → hashParams 命中 → 消费凭证
6. taskmgr        取 SYSTEM 信号量（同类动作串行）
7. handler        call('Set-ServiceState', {...}) → 桥 → runspace → C# → Win32
8. 结果回读        status/title/visible 等再查一次
9. guard.expect   expect[] 断言（若声明）→ 不符则 effectState=unknown
10. audit         HashChain 追加（参数脱敏）
11. gateway       toCallResult → envelope（ok/risk/effectState/warnings）
```

关键设计：**第 4 步只登记不执行**。这是"AI 不能自作主张写系统"的物理保证 ——
它需要两次调用才能生效，而中间那次人工确认不在 MCP 协议里（走客户端 UI）。

## 四、三层安全机制（职责不重叠）

| 层 | 文件 | 拦什么 | 绕过方式 |
|---|---|---|---|
| **策略** | `policy/engine.ts` + `policy/defaults.ts` | 硬禁命令、路径白名单、HKLM 写、受保护进程 | 无（deny 不可被审批覆盖） |
| **审批** | `approval/gate.ts` + `store.ts` | L2 及以上写入 | 参数哈希绑定，改一个字符即失效 |
| **门控** | `desktop/gate.ts` + `control-policy.ts` | 直接输入类动作（点鼠标、打字） | 用户移动鼠标即夺回；租约 5 分钟 |

补充三道小闸：
- `classify`：语法错误 / 桥不可用 → fail-closed（在审批之前）
- `guard/ledger`：`effectState=unknown` 的调用禁止盲目重试
- `approval/policy-control.ts`：改门控策略自身要 L3 + 防自我放权

## 五、状态放在哪

| 状态 | 位置 | 生命周期 | 丢了会怎样 |
|---|---|---|---|
| 审批凭证 | 内存 `ApprovalStore` | TTL 120s | 重发一次即可 |
| 桌面租约 | 内存 `DesktopControlGate` | 5 分钟 / 用户夺回 | 重新授权 |
| 计划（planId） | 内存 `plan/store.ts` | TTL + LRU | 重新出计划 |
| 录制结果 | 内存 `RecordingStore` | 60 分钟 + LRU 20 | 重新录制 |
| UIA 快照 ref | 内存 `ref.ts` | 每快照递增（保留 8 个） | 重新 snapshot |
| 审计链 | 内存 + **可选 NDJSON**（`WIN_MCP_AUDIT_FILE`） | 进程期 / 落盘后持久 | 未落盘：退出即丢；落盘：重启从尾部续接（`verifyFile()` 可校验全文件） |
| 调优快照 | 磁盘 JSON | 持久 | 可手工恢复 |

> **会话状态一律在内存**，只有审计可以落盘（CL-040）。理由：录制可能含密码、
> 计划可能含待执行的写操作，落盘会把"临时"变成"永久"。代价是进程重启后
> 前端拿到的 `approvalId` / `planId` / `recordingId` 全失效 —— 重发即可。
>
> 审计落盘默认**关**，是显式的合规选择（`WIN_MCP_AUDIT_FILE`），且写盘失败只降级不抛错：
> 磁盘满不该把业务操作全拦下来。

## 六、扩展点

**新增一个能力**（同 server）：
1. `FUNCTION-SPEC.md` 登记 → 2. `capabilities.ts` 加 spec → 3. PS 侧加函数并进白名单
→ 4. `control-policy.ts` 登记（desktop 域）→ 5. `skills/*/SKILL.md` 补一行 → 6. 加测试

**新增一个 server**：
1. `packages/servers/src/<name>/{capabilities,bin}.ts` → 2. `ps/modules/<name>.ps1` + 白名单
→ 3. `skills/<name>/SKILL.md` → 4. 能力数同步 3 处索引 → 5. `examples/clients/mcp.json`

**换执行后端**（例如 PS 换 Rust）：实现 `ControlIo` / `ExecuteFn` 两个注入点即可，
判级、审批、审计都不依赖 PowerShell 的具体形态。

## 七、架构约束的现状

### 已在 v0.26.0 ~ v0.28.0 解决

| 原约束 | 曾经的表现 | 现在 |
|---|---|---|
| prompts/resources 未实现 | Agent 只看得到 tools 列表，拿不到 SOP 与"别做什么" | **CL-035**：`win-mcp://skills/<server>`、`win-mcp://capabilities`、`win-mcp://handbooks/<server>` + `<server>-sop-<n>` |
| PS 桥单 runspace 阻塞 | UIA 卡 3s 会挡住同 server 的窗口查询 | **CL-038**：`BridgeLaneRouter` 分道（desktop 的 uia 道独立进程，懒启动） |
| 错误码粒度粗 | `INVALID_PARAMS` 承载 6 种语义 | **CL-040**：拆出 `FS_*` 5 个（26 → 31） |
| 审计不落盘 | 进程退出即丢 | **CL-040**：可选 NDJSON（`WIN_MCP_AUDIT_FILE`，默认关）+ 重启续接 + `verifyFile()` |
| 无 CI | 全靠本地自觉 | **CL-039**：`.github/workflows/check.yml` |
| eval 内容无校验 | L3 只保证"人点了同意" | **CL-036**：7 类敏感 API 拦截 + 8KB 截断 |

### 仍然存在的边界

| 边界 | 表现 | 为什么不改 |
|---|---|---|
| 6 个 server = 6 份 core + 6 个 PowerShell 进程 | 内存 ~6×(Node 40MB + 80MB)；首次调用慢 | 换"聚合入口"会把 73 个 tool 塞进一个进程，审批/门控状态共享反而更难审计（IP-6 提过，未采纳） |
| 全部会话状态在内存 | 进程重启后 `approvalId`/`planId`/`recordingId` 全失效 | 录制可能含密码、审计可能含敏感参数，落盘会把"临时"变"永久"；审计是唯一可选落盘的 |
| 分道后跨道不保证顺序 | 同时发 UIA 与窗口操作，谁先完成不确定 | 这是分道的本意；要顺序就串行调用 |
| `INVALID_PARAMS` 在非文件能力里仍有混合语义 | 如 `ui.act` 的 ref 格式错误 | 需要逐能力梳理，收益低于成本（CL-040 已把最高频的上传路径拆清） |