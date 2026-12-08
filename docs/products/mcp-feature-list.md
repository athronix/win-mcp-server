# win-mcp-servers 功能清单（MCP Feature List）

> 版本 v0.33.0 · 2026-12-04
> **73 个 tools / 18 个 prompts / 14 个 resources** —— 本文逐个说明"是什么、怎么实现、什么时候用、怎么调"
>
> 与其它文档的分工：
> - 本文 = **有什么、干什么、什么时候用**（选型与使用）
> - `docs/02-design/INTERFACE-DEFINITION.md` = 契约（envelope / 状态机 / 句柄 / 错误码分组）
> - `docs/04-peripherals/FUNCTION-SPEC.md` = 逐能力参数表（权威参数说明）
> - `skills/win-*/SKILL.md` + `HANDBOOK.md` = 通过 `win-mcp://` 暴露给 Agent 的运行期手册

---

## 一、这是什么

### 1.1 一句话

六个 MCP server，把**一台 Windows 机器**的操作暴露给 AI Agent：
看（系统/进程/网络/注册表/窗口/网页）、动（服务/进程/应用/调优/键鼠/浏览器），
每一步都过**分级 → 审批 → 审计**。

### 1.2 能力版图

| server | 职责 | tools | prompts | resources |
|---|---|---|---|---|
| `win-mcp-system` | 系统信息、服务、进程、事件日志、计划任务、注册表、启动项、网络、设置备份 | 13 | 3 | 2 |
| `win-mcp-shell` | PowerShell 预检与执行、Git-Bash 通道、环境探测 | 4 | 3 | 2 |
| `win-mcp-apps` | 已装清单、winget 搜索/装卸（计划式）、启动应用 | 8 | 3 | 2 |
| `win-mcp-resource` | 资源指标、卷空间、清理分析/执行、调优（可回滚） | 9 | 2 | 2 |
| `win-mcp-desktop` | 截图、窗口、剪贴板、UIA 语义树/动作/等待/事件、键鼠注入、录制回放、门控 | 18 | 4 | 3 |
| `win-mcp-browser` | 浏览器配置/书签、CDP（启动/附着/导航/快照/动作/帧/批量/上传下载/eval） | 21 | 3 | 3 |
| **合计** | | **73** | **18** | **14** |

### 1.3 三种暴露面的分工（先看这个）

这是最容易混淆的地方 —— 三者**不是**同一件事的三种写法：

| 面 | 本质 | 谁触发 | 什么时候用 |
|---|---|---|---|
| **tools** | **动作**。会改变状态或读取实时数据 | Agent 自己决定调用 | "我要做一件事 / 查一个当前值" |
| **prompts** | **流程**。一段写好的操作步骤（来自 SKILL.md 的 SOP 小节） | 用户或客户端显式选 | "这类任务我不知道该按什么顺序做" |
| **resources** | **知识**。手册全文、能力清单 | 客户端按需加载 | "我想先看边界和坑，再动手" |

一句话区分：

```
prompts 告诉你「怎么做」，resources 告诉你「别怎么做」，tools 才是「做」
```

> 完整的使用流程、三层引导模型、以及"什么时候用 prompts 什么时候用 resources"，见 **§2**。

**典型组合**：用户说"这台机器卡"→ Agent 取 `system-sop-1`（帮我看看机器状态）拿到排查顺序
→ 按顺序调 `system.info.get` / `resource.metrics.get` / `system.process.list`
→ 遇到不确定的边界时读 `win-mcp://handbooks/desktop`。

---

## 二、使用流程与三层引导

### 2.1 先纠正一个常见误解：73 不是"一次看到的"

**73 是 6 个 server 相加的结果，不是某一个 server 的 tools 数。**

```
win-mcp-system   13 ┐
win-mcp-shell     4 │
win-mcp-apps      8 ├── 6 个独立进程 = 6 个独立 MCP server
win-mcp-resource  9 │   每个只挂自己域的工具
win-mcp-desktop  18 │   客户端要连 6 次，才拼出 73
win-mcp-browser  21 ┘
```

实测（同时起两个 HTTP 端口）：

| server | `/health` 的 capabilities | `tools/list` | `prompts/list` | `resources/list` |
|---|---|---|---|---|
| `win-mcp-system`（:18740） | 13 | **13** | 3 | 2 |
| `win-mcp-browser`（:18741） | 21 | **21** | 3 | 3 |

所以"`POST /mcp tools/list` 只有 13 个"是**正确行为** —— 你连的是 system server。

**为什么拆成 6 个**：

| 理由 | 说明 |
|---|---|
| 策略隔离 | 桌面门控、路径白名单、命令黑名单各自独立，一个域的放宽不影响另一个 |
| 审计边界 | 每个 server 一条审计链，出问题能定位到域 |
| 启动成本 | 不用的时候不启动（browser 不连就不拉 CDP） |
| 故障隔离 | PowerShell 桥崩了只影响一个域 |

**代价**：没有跨域事务。`resource.cleanup.analyze` 给出的路径，不能直接喂给 `desktop` 的某个能力
"一起提交" —— 每个域的审批、租户、审计都是独立的。

**想要 73 个全看到**：在客户端里配 6 个 server 条目（每个一条 stdio 命令或一个 HTTP 端口），
客户端会并行连、合并展示。按需接入更常见 —— 只做网页自动化就只连 browser。

### 2.2 三层引导：三种面各自的"生效方式"

很多人以为 prompts / resources 会"自动指挥"Agent。**不会。** 它们都是文本，
区别只在**什么时候进入上下文**、**由谁触发**：

| 层 | 载体 | 谁触发 | 进入上下文的时机 | 约束强度 |
|---|---|---|---|---|
| **第 1 层** | tool 的 `description` + `annotations` | 客户端自动 | 每次 `tools/list`（常驻） | 弱：一段描述 |
| **第 2 层** | `resources`（SKILL.md / 能力清单 / 手册） | **Agent 主动** `resources/read` | 它觉得需要时 | 中：知识注入 |
| **第 3 层** | `prompts`（SOP） | 用户/客户端显式选，或 Agent 判断"这任务匹配某个 SOP" | 显式 `prompts/get` | 强：给了确定性步骤 |

```
┌─────────────────────────────────────────────────────────┐
│ 第 1 层（常驻）：tools/list 的 description                │
│   "服务控制（L2）。关键服务会被拒。"                       │
│   作用：告诉 Agent「有这个能力、大概干什么、风险几级」        │
└───────────────────────┬─────────────────────────────────┘
                        │ Agent 发现"这活儿我不熟"
                        ▼
┌─────────────────────────────────────────────────────────┐
│ 第 2 层（按需）：resources/read                           │
│   win-mcp://skills/system  → 能力速查 + SOP 目录 + 不要做  │
│   win-mcp://handbooks/desktop → 门控/ref/等待的真实坑      │
│   作用：把「领域知识 + 边界」塞进上下文                     │
└───────────────────────┬─────────────────────────────────┘
                        │ "知道有哪些步骤了，但顺序还不确定"
                        ▼
┌─────────────────────────────────────────────────────────┐
│ 第 3 层（显式）：prompts/get                              │
│   system-sop-1 → "1. info.get 2. metrics.get 3. ..."     │
│   作用：给确定性步骤（点名具体 tool + 判据 + 停止条件）      │
└─────────────────────────────────────────────────────────┘
```

**关键认知**：三层都不"强制"。真正强制的是 **L2/L3 审批**（系统层拦截）——
prompt 说"先查日志再重启"，Agent 也可能直接重启；但 `service.control` 会停在审批点，
用户能看到 impact 再决定。**软引导在前，硬拦截在后**。

### 2.3 一次完整会话（真实调用序列）

场景：用户说 **"这台机器最近很卡"**。

```
① 判断域
   "卡" → 系统资源问题 → win-mcp-system + win-mcp-resource
   （若涉及某个应用界面 → 再连 win-mcp-desktop）

② 拿流程（第 3 层）
   prompts/get { name: "system-sop-1", arguments: { target: "最近很卡" } }
   ← "1) system.info.get 看 OS/内存/运行时长
      2) resource.metrics.get 看 CPU/内存实时值
      3) system.process.list top=10 看谁在吃资源
      4) resource.disk.space 看是不是盘满了
      若 CPU 正常但内存吃紧 → 查启动项；若盘满 → 转 resource-sop-1
      本次目标：最近很卡"

③ 按步骤查（L0，直接跑）
   system.info.get {}                        → 内存 15.68GB / 可用 0.34GB
   resource.metrics.get {}                   → cpu 44% / mem 87%
   system.process.list { top: 10 }           → 前几名进程
   resource.disk.space {}                    → C: 99% / 可用 2.03GB

④ 形成判断
   内存吃紧 + C 盘 99% → 两个问题：先清盘（低风险、见效快）

⑤ 转域：连 win-mcp-resource，取 resource-sop-1
   分析（L0）→ 给用户看
   resource.cleanup.analyze {}               → totalMB: 3421，逐项列出
   "能清 3.4GB，主要是用户 temp 和浏览器缓存。要清吗？"

⑥ 执行（L2，必然停）
   resource.cleanup.execute { olderThanMinutes: 1440, maxDelete: 2000 }
   ← { ok: false, risk: "L2",
       approval: { approvalId: "apr_xxx", impact: [...],
                   resumeHint: "确认后以 __approvalId 重发完全相同的请求" },
       error: { code: "APPROVAL_REQUIRED" } }

⑦ 用户点同意 → 同参数 + 凭证重发
   resource.cleanup.execute { olderThanMinutes: 1440, maxDelete: 2000,
                              __approvalId: "apr_xxx" }
   ← { ok: true, data: { deleted: 1832, freedMB: 3390 }, effectState: "committed" }

⑧ 复查 + 汇报
   resource.disk.space {}                    → C: 95% / 可用 5.4GB
   "清了 3.4GB，C 盘从 99% 降到 95%。内存仍偏紧，要查启动项吗？"
```

整条链路里：

- **prompt** 只在 ② 和 ⑤ 各用一次 —— 用来**确定顺序**，不是每步都读
- **resource** 在 ⑤ 之前可能读一次 `skills/resource`（确认"只清用户 temp"这条边界）
- **tools** 被调了 8 次
- **审批** 卡在 ⑥，这是唯一"硬停"

### 2.4 什么时候用 prompts，什么时候用 resources

| 你的处境 | 用 | 为什么 |
|---|---|---|
| "这任务我该按什么顺序做？" | **prompt** | SOP 给了步骤 + 判据 + 停止条件 |
| "我能做什么？有哪些能力？" | **resource**（`capabilities`） | 一份 JSON 列全，含风险等级 |
| "这么做会不会被拒？有什么坑？" | **resource**（`skills`/`handbooks`） | 手册里有"不要做"和真实踩坑 |
| "报错了，`USER_CONTROL` 是什么意思？" | **resource**（`handbooks/desktop`） | 错误码语义 + 该怎么反应 |
| 客户端有 `/` 命令或 skill 选择器 | **prompt** | 用户显式触发的标准入口 |
| Agent 自己判断"这像是一个标准流程" | **prompt** | 先 `prompts/list` 看名字匹配不匹配 |
| **客户端不支持 prompts** | **resource** | `skills/<server>` 里有同样的 SOP 正文 |

**一句话规则**：

```
不知道顺序 → prompt；不知道边界 → resource；已知做法 → 直接 tools
```

### 2.5 客户端的现实差异（为什么要两条通道）

| 客户端类型 | tools | prompts | resources | 实际靠什么引导 |
|---|---|---|---|---|
| WorkBuddy / Claude Desktop | ✅ | ✅（可显式选） | ✅ | 三者都用 |
| 多数 CLI / 自研客户端 | ✅ | ❌ | 部分 | 只有 description + resources |
| 只做 function calling 的框架 | ✅ | ❌ | ❌ | **只有 tool description** |

所以本项目**同一份 SOP 发布两次**：一次作为 `prompts`，一次原样留在 `resources` 的 SKILL.md 里。
不是冗余 —— 是适配不同客户端的支持度。**Agent 拿不到 prompts 时，读 SKILL.md 效果一样。**

这也是为什么 `SKILL.md` 的写法很"硬"（"必须/不要/出现 X 才继续"），
而不是泛泛的"建议先查询"—— 它要在没有 prompt 通道时独立承担引导职责。

### 2.6 prompts 为什么"能"引导 Agent

因为 SOP 不是建议，是**可执行规格**：

| 特征 | 例子 |
|---|---|
| **点名工具**（不是"查一下服务"） | `system.service.list { filter }` → 失败才 `eventlog.query` |
| **带判据** | "若 `startType` 是 `Disabled` → 先改启动类型，别急着重启" |
| **带停止条件** | "`USER_CONTROL` → 停下来问用户，不要重试" |
| **带降级路径** | "没有 bash → 退回 `shell.cmd.invoke`" |
| **工具名真实存在** | `verify:skills` 的 S2 会校验 SOP 里提到的每个工具都在实现里 |

反例（无效 SOP）："请检查系统状态并修复问题"—— Agent 只能靠猜，猜错就乱调工具。

### 2.7 编排的边界：谁能"组合"什么

| 能组合 | 怎么组合 |
|---|---|
| 同一 server 内多个 tools | 直接串（prompt 就是这么写的） |
| 跨 server 的 tools | Agent 自己串（客户端要同时连两个 server） |
| tools + prompts + resources | 同一连接内自由组合 |

| 不能组合 | 原因 |
|---|---|
| 跨 server 事务（一起成功/一起回滚） | 每个 server 独立进程、独立审批与审计 |
| 用一个 server 的 `approvalId` 去调另一个 | 凭证绑在各自进程的 `ApprovalStore` 里 |
| 让 prompt 自动执行 | prompt 只返回文本，执行仍是 Agent 的事 |

---

## 三、传输模式

### 3.1 stdio（默认）

不设任何环境变量时，server 用 stdio：一个进程、一根管道、NDJSON 请求/响应。

```bash
node packages/servers/dist/system/bin.js        # 直接跑，stderr 打日志，stdout 走协议
```

适合：**WorkBuddy / Claude Code / Cursor 这类本地客户端**。它们本来就以子进程方式拉起 server。

### 3.2 streamable HTTP（可选，实测可用）

设 `WIN_MCP_HTTP_PORT` 即切到单端口 HTTP：

```bash
WIN_MCP_HTTP_PORT=18731 node packages/servers/dist/system/bin.js
# [win-mcp-system] HTTP ready: http://localhost:18731/mcp (health: /health)
```

| 端点 | 方法 | 用途 |
|---|---|---|
| `/mcp` | POST | MCP 协议（streamable HTTP，**无状态**：每请求一个 transport，`enableJsonResponse: true`） |
| `/health` | GET | 运行状态：能力数、资源数、待审批数、审计链是否完整、桥状态、策略 |
| 其它路径 | — | 404 |
| `/mcp` GET | — | 405（本实现不提供服务端推送流） |

**实测输出**（v0.32.0，`WIN_MCP_HTTP_PORT=18731`）：

```json
GET /health →
{"ok":true,"name":"win-mcp-system","capabilities":13,"resources":2,"prompts":3,
 "pendingApprovals":0,"chainValid":true,"auditFile":null,"auditEntries":0,
 "bridge":{"running":true,"restarts":0},
 "policy":{"autoApprove":{"enabled":false,"maxRisk":"L2"},"maxRisk":"L1"}}

POST /mcp  {"method":"initialize"}  → 200 {"serverInfo":{"name":"win-mcp-system",...}}
POST /mcp  {"method":"tools/list"}  → 200 13 tools，首个 system.info.get
GET  /mcp  → 405 method_not_allowed
GET  /nope → 404 not_found
```

### 3.3 怎么选

| 场景 | 选 | 理由 |
|---|---|---|
| 本地客户端（WorkBuddy / Claude Code / Cursor） | **stdio** | 客户端自己拉进程，零配置、无端口占用 |
| 多个客户端复用同一个 server | **HTTP** | 一个进程挂多个消费者，省掉重复的 PowerShell 桥 |
| 需要给外部探活/监控 | **HTTP** | `/health` 可以直接被探针轮询 |
| 远程机器 | HTTP + 隧道（**不要** `allowRemote`） | 见下面的安全边界 |

### 3.4 安全边界（重要）

- **默认只绑 `localhost`**（实测监听 `[::1]:port`，从局域网 IP 访问 `ECONNREFUSED`）
- **绑非回环必须同时给 token**：`WIN_MCP_HTTP_ALLOW_REMOTE=1` + `WIN_MCP_HTTP_TOKEN=<随机串>`，缺一个就**拒绝启动**（`REMOTE_BIND_REQUIRES_TOKEN`，fail-closed）
- **`/health` 不校验 token**（只返回计数，供探针）；`/mcp` 校验 `Authorization: Bearer <token>`，不匹配返回 401
- **无状态会话**：不维护 `mcp-session-id`，所以**审批凭证不能跨请求复用**（`approvalId` 本来就绑 120s TTL + 参数哈希）
- **没有 TLS**：远程使用优先 SSH 隧道 / Tailscale，不要把明文端口暴露到公网

### 3.5 远程接入（三种方案）

| 方案 | 配置 | 安全性 | 适用 |
|---|---|---|---|
| **SSH 隧道**（推荐） | 本机保持 `localhost`；`ssh -L 18731:localhost:18731 <host>` | 高：隧道自带加密与认证，MCP 端口不外露 | 跨机器调试、临时远程 |
| **Tailscale / WireGuard + token** | `WIN_MCP_HTTP_HOST=<tailscale-ip>`、`ALLOW_REMOTE=1`、`TOKEN=<随机串>` | 中高：私有网络 + token | 固定设备长期接入 |
| **反向代理 + 鉴权** | 反代（Caddy/Nginx）加 HTTPS 与鉴权，后端 `localhost` | 高：TLS 与认证都在反代 | 需要域名与多用户 |

**直接绑 `0.0.0.0` 是最差选择** —— 即使有 token，明文 HTTP 也会在链路上泄露凭证。
**这些变量放哪**：写进 `.env`（`cp .env.example .env`），不要散在系统环境变量里。
加载顺序 `WIN_MCP_ENV_FILE` → `<cwd>/.env` → 项目根 → `~/.win-mcp/.env`，**系统环境变量优先**（临时覆盖仍有效）。
`.env` 已 gitignore；`WIN_MCP_HTTP_TOKEN` / `WIN_MCP_AUDIT_SECRET` 在日志里只报长度。详见 `DEPLOYMENT-GUIDE.md` 4.7。


实测（`WIN_MCP_HTTP_HOST=192.168.1.252`）：

```
场景 A  非回环 + 无 token     → 退出码 1，REMOTE_BIND_REQUIRES_TOKEN，无监听
场景 B  非回环 + token        → 监听 192.168.1.252:18771
        无 token / 错 token   → 401 unauthorized
        正确 token            → 200
        GET /health           → 200（不校验）
场景 C  不设 HOST（默认）      → 仍监听 [::1]
```

---

## 四、共同契约（73 个 tool 都遵守）

### 4.1 返回包装

```ts
{
  ok: boolean,
  data?: unknown,
  risk: 'L0' | 'L1' | 'L2' | 'L3',
  effectState?: 'committed' | 'unknown' | 'rolled-back',
  applied?: unknown,
  warnings?: string[],
  error?: { code: ErrorCode, message: string, details?: object }
}
```

### 4.2 风险等级与审批

| 等级 | 含义 | 默认行为 |
|---|---|---|
| **L0** | 只读，无副作用 | 直接执行 |
| **L1** | 低风险写入（剪贴板、启动应用、打开网址） | 直接执行 |
| **L2** | 改变系统状态（服务、进程、注册表、安装、调优、键鼠） | **首次调用只登记审批凭证**，用户确认后同参数 + `__approvalId` 重发 |
| **L3** | 改策略 / 页面任意代码 | 强制人工确认，`autoApprove` 也不放行 |

审批凭证：`sha256(canonicalJson(params))` 绑定，TTL 120s，一次性。
**改一个字符就失效**（`APPROVAL_MISMATCH`）。

### 4.3 错误码（34 个，按语义分组）

| 组 | 码 |
|---|---|
| 审批 | `APPROVAL_REQUIRED`（不是错误，`isError:false`） `APPROVAL_MISMATCH` |
| 策略 | `POLICY_DENIED` `ADMIN_REQUIRED` `COMMAND_BLOCKED` |
| 预检 | `PREFLIGHT_UNAVAILABLE` `PREFLIGHT_FAILED` `INVALID_SYNTAX` |
| 桌面 | `STALE_REF` `AMBIGUOUS_TARGET` `OCCLUDED` `CONTROL_DENIED` `USER_CONTROL`（不是故障） |
| 计划 | `PLAN_NOT_FOUND` `PLAN_EXPIRED` `PLAN_MISMATCH` `PLAN_BLOCKED` `NO_CHANGES` |
| 文件 | `FS_NOT_FOUND` `FS_SYMLINK` `FS_OUT_OF_SCOPE` `FS_TOO_LARGE` `FS_TYPE_REJECTED` |
| 依赖缺失 | `BASH_NOT_FOUND` `WINGET_NOT_FOUND` |
| 通用 | `BACKUP_NOT_FOUND` `NOT_FOUND` `TIMEOUT` `UNKNOWN_CAPABILITY` `INVALID_PARAMS` `PROVIDER_UNAVAILABLE` `EFFECT_UNKNOWN` `GUARD_ASSERTION_FAILED` `INTERNAL` |

---

## 五、tools（73 个）

### 5.0 读法

每项四段：

- **功能** —— 它做什么
- **实现** —— 落在哪个 PowerShell 函数 / 哪条协议（便于排查）
- **场景** —— 真实会用到它的时刻
- **用法** —— 最小调用示例 + 返回要点

参数里 `*` 表示必填。

---

### 5.1 win-system（13 项）

#### `system.info.get` · 系统概览 · L0
- **功能**：OS 版本、CPU、内存、机型、运行时长、当前会话是否提权。
- **实现**：`Get-SystemOverview`（CIM `Win32_OperatingSystem` / `Win32_ComputerSystem` / `Win32_Processor`），约 2–4 秒。
- **场景**：任何排障的第一步；判断"要不要提权"；给用户报环境事实。
- **用法**：`system.info.get {}` → `{ hostname, os, build, cpuCores, cpuLogical, memoryTotalGB, memoryFreeGB, uptimeHours, elevated, psVersion }`。

#### `system.service.list` · 服务列表 · L0
- **功能**：按名称/显示名过滤服务，返回状态与启动类型。
- **实现**：`Get-ServiceList`（`Get-Service` + `Win32_Service` 补充 `StartMode`）。
- **场景**：确认某服务是否在跑；排查"服务起不来"；找占用端口的服务。
- **用法**：`{ filter: "wuauserv", maxItems: 5 }` → `{ items: [{ name, displayName, status, startType }], filtered: true }`。

#### `system.service.control` · 服务控制 · L2
- **功能**：启动/停止/重启/设为自动或手动。
- **实现**：`Invoke-ServiceAction`；关键服务（RpcSs、WinDefend 等）在策略层被拒。
- **场景**：修 Windows Update、修打印服务、重启卡住的服务。
- **用法**：`{ name: "wuauserv", action: "restart" }` → 首次返回 `APPROVAL_REQUIRED` + `approvalId`；确认后带 `__approvalId` 重发。

#### `system.process.list` · 进程列表 · L0
- **功能**：按 CPU / 内存排序的进程快照。
- **实现**：`Get-ProcessList`（`Get-Process` + `Win32_PerfFormattedData` 取 CPU%）。
- **场景**：找吃 CPU 的进程；确认某程序是否在跑；配合 `terminate`。
- **用法**：`{ top: 10, filter: "chrome" }` → `{ items: [{ id, name, cpuPercent, memoryMB }] }`。

#### `system.process.terminate` · 结束进程 · L2
- **功能**：按 pid 或名字结束进程，可选 `force`。
- **实现**：`Stop-ProcessItem`；系统关键进程在保护名单内，直接 `POLICY_DENIED`。
- **场景**：结束卡死的程序；清理测试残留进程。
- **用法**：`{ name: "notepad", force: true }` → 走审批；返回 `{ terminated: true, effectState: "committed" }`。

#### `system.eventlog.query` · 事件日志 · L0
- **功能**：查 System / Application 日志，可按级别过滤。
- **实现**：`Get-EventLogEntries`（`Get-WinEvent`，默认最近 50 条）。
- **场景**：查"为什么自动重启"；找服务崩溃记录；定位蓝屏前的错误。
- **用法**：`{ logName: "System", level: "Error", maxEvents: 20 }` → `{ items: [{ id, level, timeCreated, provider, message }] }`。

#### `system.task.list` · 计划任务 · L0
- **功能**：列出计划任务及其状态、上次/下次运行。
- **实现**：`Get-ScheduledTaskList`（`Get-ScheduledTask` + `Get-ScheduledTaskInfo`）。
- **场景**：查"谁每天半夜跑东西"；确认更新任务状态。
- **用法**：`{ filter: "Update", maxItems: 10 }` → `{ items: [{ name, state, lastRun, nextRun }] }`。

#### `system.registry.read` · 读注册表 · L0
- **功能**：读一个键值，或不给 `name` 时列出该键全部值。
- **实现**：`Get-RegistryValue`；路径先归一化（`HKLM` / `HKLM:` / `HKEY_LOCAL_MACHINE` 都接受）。
- **场景**：查安装路径、版本号、启动项配置、系统策略。
- **用法**：`{ path: "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", name: "ProductName" }` → `{ exists, value, type }`；键不存在 `reason=KEY_NOT_FOUND`，值不存在 `reason=VALUE_NOT_FOUND`（两者不同）。

#### `system.registry.write` · 写注册表 · L2
- **功能**：写 String / DWord / QWord / ExpandString / MultiString。
- **实现**：`Set-RegistryValue`；值类型不在白名单直接 `UNSUPPORTED_TYPE`；写入范围受策略限制（默认 HKCU 全量）。
- **场景**：改用户级设置；修被改坏的键（先 `system.backup`）。
- **用法**：`{ path: "HKCU\\Software\\X", name: "Flag", value: 1, type: "dword" }` → 走审批。

#### `system.startup.list` · 启动项 · L0
- **功能**：HKCU/HKLM 的 Run 键 + 两个启动文件夹里的自启项。
- **实现**：`Get-StartupItems`（读 Run 键值 + 扫 `%APPDATA%` / `%ProgramData%` 的 Startup 目录）。
- **场景**：查"开机为什么慢"；确认某软件是否自启。
- **用法**：`system.startup.list {}` → `{ items: [{ source, name, command }] }`。

#### `system.network.get` · 网络配置 · L0
- **功能**：网卡、IP、网关、DNS、监听端口概要。
- **实现**：`Get-NetworkConfig`（`Get-NetIPConfiguration` + `Get-NetTCPConnection`）。
- **场景**：查本机 IP；排查"连不上"；确认端口是否被占。
- **用法**：`system.network.get {}` → `{ adapters: [{ name, ipv4, gateway, dns }], listening: [...] }`。

#### `system.backup.list` · 设置备份列表 · L0
- **功能**：列出设置备份及其时间、条目数。
- **实现**：`Get-SettingsBackups`（扫备份目录的 JSON）。
- **场景**：动手改设置前先看有没有可回退的点。
- **用法**：`{ maxItems: 5 }` → `{ items: [{ backupId, createdAt, itemCount }] }`。

#### `system.backup.restore` · 恢复设置备份 · L2
- **功能**：按 `backupId` 恢复一组设置（注册表/服务启动类型等）。
- **实现**：`Restore-SettingsBackup`；逆序回滚，逐项校验。
- **场景**：改坏了要退回；实验性调优后想还原。
- **用法**：`{ backupId: "..." }` → 走审批；返回 `{ restored: n, effectState }`。

---

### 5.2 win-shell（4 项）

> 这一组的关键不是"能执行命令"，而是**执行前先判级**。

#### `shell.env.info` · Shell 环境 · L0
- **功能**：PowerShell 版本/是否提权/pid、Git-Bash 路径与版本、平台。
- **实现**：`Get-ShellInfo`；bash 探测走注册表 → 从 `git.exe` 反推 → 扫盘 → PATH（CL-044 修过 D 盘漏检）。
- **场景**：执行任何命令前先确认环境；判断"有没有 bash 可用"。
- **用法**：`shell.env.info {}` → `{ psVersion, elevated, bashAvailable, bashPath, bashVersion }`。

#### `shell.cmd.analyze` · 命令预检 · L0
- **功能**：解析 PowerShell 命令，给出风险等级、匹配到的命令、涉及路径、解析错误。
- **实现**：真 AST（`[Parser]::ParseInput`）+ 命令分类表 + 危险模式正则；**不执行**。
- **场景**：不确定一条命令危不危险；执行前给用户看影响。
- **用法**：`{ command: "Get-ChildItem C:\\" }` → `{ risk: "L0", commands: ["get-childitem"], paths: ["C:\\"], riskReasons, parseErrors: [] }`。

#### `shell.cmd.invoke` · 执行 PowerShell · L1（动态可升 L2/L3）
- **功能**：受控执行 PowerShell 命令，返回 stdout/stderr/exitCode。
- **实现**：`invoke` op，独立 runspace + 超时；**先经 `analyze` 判级**，命中硬禁直接 `COMMAND_BLOCKED`（不进审批），动态调用（`& $var`）无法静态判定一律拒。
- **场景**：前面 73 个能力没覆盖的临时操作；查冷门信息。
- **用法**：`{ command: "Get-ChildItem C:\\Windows\\Temp | Measure-Object", timeoutMs: 30000 }` → `{ output, exitCode, truncated }`。

#### `shell.bash.invoke` · Git-Bash · L1
- **功能**：用 Git-Bash 执行一条 `bash -c` 命令。
- **实现**：`Invoke-BashCommand` → `Invoke-NativeCapture`（.NET Process 重定向，避免管道宿主拿不到输出）；`-c` 不走 login profile。
- **场景**：跑 shell 脚本；用 Unix 工具（grep/sed/awk）；跨平台脚本验证。
- **用法**：`{ command: "echo $SHELL; uname -s" }` → `{ output, errors, exitCode, bashPath }`；没装 bash 时 `BASH_NOT_FOUND`。

---

### 5.3 win-apps（8 项）

> winget 系列默认走**计划式**（先 plan 再 apply），因为装卸是不可逆的重操作。

#### `apps.list.installed` · 已装应用 · L0
- **功能**：从注册表 Uninstall 键读已装软件（名称/版本/发布者/安装日期/大小）。
- **实现**：`Get-InstalledApps`（HKLM + HKCU + WOW6432Node 三处 Uninstall 键合并）。
- **场景**：查装了什么版本；找可卸载的软件；资产盘点。
- **用法**：`{ filter: "git", maxItems: 10 }` → `{ items: [{ name, version, publisher, installDate, estimatedSizeMB }] }`。

#### `apps.winget.info` · winget 可用性 · L0
- **功能**：winget 是否可用、版本、可执行路径。
- **实现**：`Get-WingetInfo`；先 `Get-Command`，失败则查 `%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe`（App Execution Alias）与 `Program Files\WindowsApps\Microsoft.DesktopAppInstaller_*`。
- **场景**：装卸前先确认；排查"为什么装卸能力全报不可用"。
- **用法**：`apps.winget.info {}` → `{ available, version, path, lastError? }`。

#### `apps.winget.search` · 搜索包 · L0
- **功能**：按关键字搜 winget 源，返回名称/ID/版本/源。
- **实现**：`Invoke-WingetAction search`（`winget search --accept-source-agreements`）。
- **场景**：确认包 ID（装卸必须用精确 ID）；找替代品。
- **用法**：`{ query: "7zip" }` → `{ exitCode: 0, lines: [...] }`（原始表格行，未结构化 —— 因为 winget 输出不稳定，硬解析更脆弱）。

#### `apps.winget.install` · 安装 · L2
- **功能**：按 ID 静默安装。
- **实现**：`Invoke-WingetAction install`（`--id ... -e --silent --accept-package-agreements`）。
- **场景**：补装工具链；批量装机。
- **用法**：`{ id: "7zip.7zip" }` → 走审批；返回 `{ exitCode, lines, ok }`。

#### `apps.winget.uninstall` · 卸载 · L2
- **功能**：按 ID 卸载。
- **实现**：同 `uninstall` 分支。
- **场景**：清理不需要的软件。
- **用法**：`{ id: "7zip.7zip" }` → 走审批。

#### `apps.app.launch` · 启动应用 · L1
- **功能**：按命令名启动应用（先 PATH，再按文件路径）。
- **实现**：`Start-Application`；绝对路径若命中路径黑名单会被拒。
- **场景**：打开记事本/浏览器/代码编辑器；继续 GUI 流程。
- **用法**：`{ name: "notepad", arguments: "" }` → `{ launched: true, pid }`；找不到 `NOT_FOUND`。

#### `apps.winget.plan` · 装卸计划 · L1
- **功能**：给出一份"要装/要卸什么"的计划，含 blocked / noChanges / unverified。
- **实现**：`Get-WingetInstalledState` 先探测已装状态 → 生成 `planId`（内容哈希）+ 5 分钟过期。
- **场景**：**推荐入口**。先看计划再决定要不要 apply；把"会动什么"展示给用户。
- **用法**：`{ operation: "install", ids: ["7zip.7zip"] }` → `{ planId, expiresAt, plan: { status, summary, changes, blockers, requiresAdministrator } }`。

#### `apps.winget.apply` · 执行计划 · L2
- **功能**：按 `planId` 执行装卸，`keys/ids` 必须与计划一致。
- **实现**：`planId` 校验（内容哈希）+ `confirm: true` 强制；不一致 `PLAN_MISMATCH`。
- **场景**：用户确认计划后执行。
- **用法**：`{ planId, operation: "install", ids: ["7zip.7zip"], confirm: true }` → 走审批 → `{ applied, effectState }`。

---

### 5.4 win-resource（9 项）

#### `resource.metrics.get` · 资源指标 · L0
- **功能**：CPU / 内存 / 磁盘 IO / 网络吞吐的当前值。
- **实现**：`Get-ResourceMetrics`（性能计数器 + `Win32_OperatingSystem`）。
- **场景**：判断"机器卡不卡"；调优前后对比。
- **用法**：`resource.metrics.get {}` → `{ cpuPercent, memoryPercent, memoryFreeGB, disks: [...], net: [...] }`。

#### `resource.disk.space` · 卷空间 · L0
- **功能**：每个卷的容量、可用、使用率、健康状态。
- **实现**：`Get-VolumeSpace`（`Get-Volume` + `Get-CimInstance Win32_LogicalDisk`）。
- **场景**：C 盘满了；选清理目标；装大软件前检查空间。
- **用法**：`resource.disk.space {}` → `{ items: [{ drive, label, fileSystem, sizeGB, freeGB, usedPercent, health }] }`。

#### `resource.cleanup.analyze` · 清理分析 · L0
- **功能**：摸清可清理的地方（临时文件、缓存、日志、回收站），给大小与条目数。**不删任何东西**。
- **实现**：`Get-CleanupAnalysis`（逐目录统计，跳过被占用文件）。
- **场景**：清理前先看能省多少；判断值不值得清。
- **用法**：`resource.cleanup.analyze {}` → `{ items: [{ path, sizeMB, fileCount }], totalMB }`。

#### `resource.cleanup.execute` · 执行清理 · L2
- **功能**：删用户临时文件，可按"早于 N 分钟"和"最多删多少个"限制。
- **实现**：`Clear-UserTempFiles`；只碰用户 temp，不碰系统目录与被占用文件。
- **场景**：确认分析结果后真的清。
- **用法**：`{ olderThanMinutes: 1440, maxDelete: 2000 }` → 走审批；返回 `{ deleted, freedMB }`；无可清时 `NO_CHANGES`。

#### `resource.tune.catalog` · 调优目录 · L0
- **功能**：列出所有可调项（ID、当前值、可选值、是否需要提权）。
- **实现**：`Get-TuningCatalog`（内置目录 + 读当前系统值）。
- **场景**：看能调什么；确认某 key 是否支持。
- **用法**：`resource.tune.catalog {}` → `{ items: [{ key, name, current, options, requiresAdmin }] }`。

#### `resource.tune.plan` · 调优计划 · L1
- **功能**：按 keys 生成计划 + **自动创建回滚快照**。
- **实现**：`Get-TuningCatalog` + `New-TuningSnapshot`；未知 key 进 blockers。
- **场景**：调优前预览；确认哪些项会被改。
- **用法**：`{ keys: ["visual-effects"] }` → `{ planId, plan: { status, changes, blockers, snapshotId, requiresAdministrator } }`。

#### `resource.tune.apply` · 执行调优 · L2
- **功能**：按 `planId` 应用，逐项记录 before/after 并回读校验。
- **实现**：`Invoke-TuningApply`；无权限项跳过并标 `ADMIN_REQUIRED`。
- **场景**：用户确认后执行。
- **用法**：`{ planId, keys, confirm: true }` → 走审批 → `{ applied: [{ key, before, after, verified }] }`。

#### `resource.tune.rollback` · 回滚调优 · L2
- **功能**：按 `snapshotId` 恢复调优前状态。
- **实现**：`Restore-TuningSnapshot`；**逆序回滚**。
- **场景**：调完发现副作用；实验性调优后还原。
- **用法**：`{ snapshotId }` → 走审批 → `{ restored: n }`。

#### `resource.tune.snapshots` · 快照列表 · L0
- **功能**：列出已有调优快照（时间、条目数、路径）。
- **实现**：`Get-TuningSnapshots`（扫快照目录）。
- **场景**：找该回滚到哪个点。
- **用法**：`{ maxItems: 10 }` → `{ items: [{ snapshotId, createdAt, itemCount }] }`。

### 5.5 win-desktop（18 项）

> 这一组是"看屏幕、动鼠标"的域。**优先级顺序**：语义动作（UIA）> 键鼠注入 > 坐标点击。
> 门控与租约的细节见 `skills/win-desktop/HANDBOOK.md`。

#### `desktop.screen.capture` · 全屏截图 · L0
- **功能**：截取整个虚拟屏幕（多显示器合并），可限制宽度降采样。
- **实现**：`Get-ScreenCapture`（GDI `BitBlt` → PNG 落盘）。
- **场景**：让 Agent "看一眼现在屏幕什么样"；GUI 操作的兜底观察手段。
- **用法**：`{ maxWidth: 1280 }` → `{ path, width, height, bytes }`。

#### `desktop.window.list` · 窗口枚举 · L0
- **功能**：列出顶层窗口（句柄、标题、类名、进程、是否前台、矩形）。
- **实现**：`Get-WindowList`（`EnumWindows` + `GetWindowText` + `GetWindowThreadProcessId`）。
- **场景**：找目标窗口句柄（后续 `snapshot`/`control` 都要 handle）；确认应用是否开着。
- **用法**：`{ filter: "记事本", maxItems: 20 }` → `{ windows: [{ handle, title, processName, isForeground, rect }] }`。

#### `desktop.window.control` · 窗口控制 · L2
- **功能**：最小化/最大化/还原/置前/关闭/移动/改尺寸。
- **实现**：`Set-WindowState`（`ShowWindow` / `SetWindowPos` / `SetForegroundWindow` + `AttachThreadInput` 绕过前台锁）。
- **场景**：把窗口摆好再操作；关掉弹窗；切到前台。
- **用法**：`{ handle: 12345, action: "maximize" }` → 走审批。

#### `desktop.clipboard.get` · 读剪贴板 · L0
- **功能**：读文本（非文本内容返回类型提示）。
- **实现**：`Get-ClipboardContent`。
- **场景**：取用户刚复制的内容；验证上一步 `copy` 是否生效。
- **用法**：`desktop.clipboard.get {}` → `{ text, length }`。

#### `desktop.clipboard.set` · 写剪贴板 · L1
- **功能**：写入文本。
- **实现**：`Set-ClipboardContent`；返回里带 `verifiedLength`（回读校验）。
- **场景**：把 Agent 生成的内容交给用户粘贴；跨应用传参。
- **用法**：`{ text: "..." }` → `{ set: true, length, verifiedLength }`。

#### `desktop.ui.snapshot` · UIA 语义树 · L0
- **功能**：取某窗口（或桌面）的 UIA 元素树，每个元素给稳定 `ref`（如 `@u3:e12`）。
- **实现**：`Get-UiTree`（`UIAutomationClient` TreeWalker，支持深度/节点数限制、离屏过滤、按名字过滤）。
- **场景**：**一切 GUI 操作的前置**。拿到 ref 才能 `act`；看界面有哪些控件。
- **用法**：`{ handle: 12345, maxDepth: 8, maxNodes: 200 }` → `{ nodes: [{ ref, role, name, automationId, enabled, value }], truncated }`。

#### `desktop.ui.focused` · 焦点元素 · L1
- **功能**：读当前有焦点的控件及其文本（可截断）。
- **实现**：`Get-UiFocusedText`（`GetFocusedElement` + TextPattern/ValuePattern）。
- **场景**：确认输入真的进了目标框；读取用户正在编辑的内容。
- **用法**：`{ maxChars: 200 }` → `{ role, name, text }`。

#### `desktop.ui.act` · 语义动作 · L2
- **功能**：对 ref 执行 click / invoke / setValue / getText / getValue / focus / toggle / select / expand / collapse。
- **实现**：`Invoke-UiAction`；优先 UIA 控件模式，缺模式时回退鼠标点击（`allowMouseFallback`）。
- **场景**：点按钮、填输入框、读表格单元格、勾选复选框。
- **用法**：`{ ref: "@u3:e12", action: "setValue", text: "hello" }` → `{ via: "uia-value", resolved: "live", readback: {...} }`。
  - `STALE_REF` → 重新 snapshot；`OCCLUDED` → 有浮层盖住；`AMBIGUOUS_TARGET` → 双胞胎元素需更精确的 name。

#### `desktop.input.send` · 键鼠注入 · L2
- **功能**：按键 / 组合键 / 输入文本 / 单击 / 双击 / 拖拽 / 滚轮。
- **实现**：`Send-UiInput`（`SendInput` 的 Unicode 通道 + `SetCursorPos`）。
- **场景**：自绘控件拿不到 UIA 模式时；拖拽；全局快捷键。
- **用法**：`{ action: "chord", chord: "ctrl+shift+t" }` / `{ action: "type", text: "中文也能打" }` / `{ action: "drag", x: 100, y: 100, toX: 300, toY: 200 }`。

#### `desktop.ui.batch` · 批量动作 · L2
- **功能**：一串动作串行执行（act / input / wait / snapshot 混合）。
- **实现**：`steps` 逐条路由到 `Invoke-UiAction` / `Send-UiInput` / `Wait-UiCondition` / `Get-UiTree`。
- **场景**：填一张表单；多步点击；减少往返。
- **用法**：`{ steps: [{ kind: "act", ref: "@u3:e1", action: "setValue", text: "x" }, { kind: "act", ref: "@u3:e2", action: "click" }], stopOnError: true }`。
  - **不是事务**：失败不回滚已执行的步骤。

#### `desktop.ui.wait` · 等待条件 · L0
- **功能**：等元素出现/消失/文本匹配，命中时直接给可用 ref。
- **实现**：`Wait-UiCondition`（服务端轮询 UIA 树）。
- **场景**：等对话框弹出来；等加载动画消失；等某个文字出现。
- **用法**：`{ handle: 12345, text: "完成", timeoutMs: 10000 }` → `{ hit: true, elapsedMs, ref }`；超时 `TIMEOUT`。

#### `desktop.ui.events` · 短期事件流 · L0
- **功能**：一段时间内（约 1–60 秒）UIA 发生的事件：元素出现/消失/文本变化/属性变化。
- **实现**：`AddAutomationEventHandler` + 子进程收集（能抓到存活几百毫秒的 toast，轮询必漏）。
- **场景**：抓一闪而过的提示；确认"点了之后到底发生了什么"；等进度条到 100%。
- **用法**：`{ durationMs: 5000, events: ["structure", "property"] }` → `{ events: [{ kind, role, name, value, atMs }] }`。

#### `desktop.ui.watch` · 跨请求等待 · L0
- **功能**：注册一个后台监听条件，之后反复查状态（分钟级）。
- **实现**：`Start-UiWatch` / `Get-UiWatchStatus` / `Get-UiWatchList` / `Stop-UiWatch`，`action` 路由。
- **场景**：等一个跑几分钟的安装程序；长任务期间不占用一次调用。
- **用法**：`{ action: "arm", text: "安装完成", handle: 12345, ttlMinutes: 30 }` → `{ watchId }`；之后 `{ action: "status", watchId }`。

#### `desktop.recorder.capture` · 录制操作 · L2
- **功能**：录一段时间的键鼠动作，裁剪成可重放的 `actions`。
- **实现**：`Resolve-UiElementAtPoint` + `Get-UiFocusedText` 给每个点击补目标元素；文本差分还原输入。
- **场景**：把人的一次操作变成可重放脚本；采样本机流程。
- **用法**：`{ durationMs: 8000, handle: 12345, captureText: false }` → `{ recordingId, actionCount, rawCount }`。
  - `captureText: true` **会记录屏幕上所有键盘输入，包括密码** —— 必须事先征得同意。

#### `desktop.recorder.list` · 录制列表 · L0
- **功能**：列出内存中的录制（时间、动作数、是否含文本）。
- **实现**：`RecordingStore`（60 分钟 + LRU 20）。
- **场景**：找回刚才那次录制；确认已过期。
- **用法**：`desktop.recorder.list {}` → `{ items: [{ recordingId, createdAt, actionCount, textSource }] }`。

#### `desktop.recorder.replay` · 重放 · L2
- **功能**：重放录制，支持 `dryRun` 预演。
- **实现**：`Focus-Window`（切窗口并回读校验）→ 逐步 `Invoke-UiAction` / `Send-UiInput`。
- **场景**：重复性 GUI 操作自动化；验证录制是否可用。
- **用法**：`{ recordingId, dryRun: true }` 先看能不能全对上 → `{ recordingId, stopOnError: false }` 真跑。

#### `desktop.control.state` · 门控状态 · L0
- **功能**：当前门控档位、租约是否有效、前台窗口、最近一次决策原因。
- **实现**：`Get-ControlState`。
- **场景**：被 `CONTROL_DENIED` / `USER_CONTROL` 拦住时先看状态；确认租约还在不在。
- **用法**：`desktop.control.state {}` → `{ policy, lease: { active, expiresAt }, foreground, lastDecision }`。

#### `desktop.control.policy` · 改门控策略 · L3
- **功能**：切换 relaxed / balanced / strict。
- **实现**：策略自管理 provider；**L3 强制人工确认**（防自我放权）。
- **场景**：批量 GUI 自动化前临时放宽；生产机上收紧。
- **用法**：`{ policy: "relaxed" }` → 必须人工确认；返回 `{ policy, previous }`。

---

### 5.6 win-browser（21 项）

> 两条路：**书签/配置**走文件系统（不需要浏览器在跑）；**页面操作**走 CDP（需要调试端口）。
> 多 tab / iframe / 上传下载的坑见 `skills/win-browser/HANDBOOK.md`。

#### `browser.profile.list` · 浏览器配置发现 · L0
- **功能**：找到本机 Chrome / Edge 的 profile 目录与名称。
- **实现**：`Get-BrowserProfiles`（扫 `%LOCALAPPDATA%` 下的 User Data 结构）。
- **场景**：书签操作前先拿 `profilePath`；确认用户用的是哪个 profile。
- **用法**：`browser.profile.list {}` → `{ items: [{ browser, name, path, isDefault }] }`。

#### `browser.bookmark.list` · 读书签 · L0
- **功能**：读某 profile 的书签树（可过滤）。
- **实现**：`Get-Bookmarks`（解析 `Bookmarks` JSON；路径受白名单限制）。
- **场景**：查"收藏的那个页面在哪"；整理书签前的盘点。
- **用法**：`{ profilePath: "C:\\Users\\x\\AppData\\Local\\Google\\Chrome\\User Data\\Default", filter: "docs", maxItems: 20 }`。

#### `browser.bookmark.add` · 加书签 · L2
- **功能**：向指定文件夹加一条书签。
- **实现**：`Add-Bookmark`（读改写 JSON，先备份）。
- **场景**：把 Agent 找到的资料存进书签栏。
- **用法**：`{ profilePath, name: "MCP 规范", url: "https://modelcontextprotocol.io" }` → 走审批。

#### `browser.bookmark.delete` · 删书签 · L2
- **功能**：按 id 或 url 删一条书签。
- **实现**：`Remove-Bookmark`。
- **场景**：清理失效链接。
- **用法**：`{ profilePath, url: "https://..." }` → 走审批。

#### `browser.url.open` · 打开网址 · L1
- **功能**：用系统默认浏览器打开 URL。
- **实现**：`Open-Url`（`Start-Process`）；协议白名单（http/https 等）。
- **场景**：把结果"给用户看"；在真实浏览器里开页面（不走 CDP）。
- **用法**：`{ url: "https://example.com" }` → `{ opened: true }`。

#### `browser.cdp.status` · CDP 状态 · L0
- **功能**：当前有没有连上浏览器、端口、浏览器版本。
- **实现**：读运行时状态 + `fetchVersion`。
- **场景**：每次页面操作前确认连接；排查 `CDP_UNAVAILABLE`。
- **用法**：`browser.cdp.status {}` → `{ attached, port, browser, webSocketDebuggerUrl }`。

#### `browser.cdp.launch` · 启动浏览器 · L2
- **功能**：起一个带调试端口的浏览器实例（可 headless、可指定 userDataDir）。
- **实现**：spawn + 等 `DevToolsActivePort`；独立 profile 时无登录态。
- **场景**：干净环境跑测试；不想碰用户日常 profile。
- **用法**：`{ headless: true }` → 走审批 → `{ port, pid, webSocketDebuggerUrl }`。

#### `browser.cdp.attach` · 附着已有浏览器 · L1
- **功能**：连到已开的调试端口。
- **实现**：`connectEndpoint` + `Target.getTargets`。
- **场景**：**复用登录态**（最常见）。前提：浏览器带 `--remote-debugging-port` 启动且没有已在运行的实例。
- **用法**：`{ port: 9222 }` → `{ attached: true, browser }`；端口没有 DevTools 时 `PROVIDER_UNAVAILABLE`。

#### `browser.cdp.navigate` · 导航 · L2
- **功能**：当前 tab 跳到 URL。
- **实现**：`Page.navigate` + 等 `load`/`domContentLoaded`。
- **场景**：打开目标页面。
- **用法**：`{ url: "https://example.com" }` → 走审批 → `{ url, title, status }`。

#### `browser.cdp.snapshot` · 页面语义快照 · L1
- **功能**：抽取可交互元素与文本，给每个元素稳定 `ref`（`@s1:e3`）。
- **实现**：`Accessibility.getFullAXTree` + DOM 合并，跨 OOPIF 递归。
- **场景**：**页面操作的前置**；看清页面有哪些按钮/输入框/文本。
- **用法**：`{ maxNodes: 200 }` → `{ nodes: [{ ref, role, name, value, disabled }], truncated }`。

#### `browser.cdp.act` · 页面动作 · L2
- **功能**：click / fill / getText / getValue / select / check / hover / press / scroll 等。
- **实现**：`DOM.resolveNode` + `Runtime.callFunctionOn`（真实事件链）；`expect` 可带断言。
- **场景**：点链接、填表单、取值、勾选。
- **用法**：`{ ref: "@s1:e3", action: "click" }` → 走审批 → `{ via, resolved, readback }`。
  - `STALE_REF` → 重新 snapshot；`force: true` 可跳过可点击性检查（有风险）。

#### `browser.cdp.frames` · 帧树 · L0
- **功能**：列出页面所有 frame（含跨站 OOPIF）及层级。
- **实现**：`Page.getFrameTree` + `Target.setAutoAttach` 递归。
- **场景**：元素在 iframe 里找不到时；确认嵌套了几层。
- **用法**：`browser.cdp.frames {}` → `{ frames: [{ frameId, url, parentId, isOopif }] }`。

#### `browser.cdp.batch` · 页面批量动作 · L2
- **功能**：一串 act / wait / snapshot 串行执行。
- **实现**：步骤路由；`stopOnError` 控制是否中断。
- **场景**：多步表单；减少往返。
- **用法**：`{ steps: [{ kind: "act", ref: "@s1:e1", action: "fill", text: "x" }, { kind: "wait", text: "成功" }] }`。**不是事务**。

#### `browser.cdp.upload` · 上传文件 · L2
- **功能**：给 `<input type=file>` 或拖拽区塞文件。
- **实现**：`DOM.setFileInputFiles`；路径过三道闸（越界 / 类型 / 尺寸）。
- **场景**：提交附件；测试上传流程。
- **用法**：`{ ref: "@s1:e9", files: ["C:\\Users\\x\\Desktop\\a.pdf"] }` → 走审批。
  - 越界 `FS_OUT_OF_SCOPE`（带 `allowOutsideDefault`）；可执行/伪装名 `FS_TYPE_REJECTED`；超限 `FS_TOO_LARGE`。

#### `browser.cdp.download` · 下载 · L2
- **功能**：点链接或按 URL 下载文件到指定目录。
- **实现**：`Browser.setDownloadBehavior` + `downloadWillBegin`/`downloadProgress` 双事件 + 文件头嗅探。
- **场景**：下载报表/附件；验证导出功能。
- **用法**：`{ url: "https://example.com/a.csv", downloadPath: "C:\\Temp" }` → 走审批 → `{ path, kind, suspicious }`。
  - `suspicious: true` 通常是下到了登录页（内容是 HTML 但扩展名不是 .html）。

#### `browser.cdp.downloads` · 下载历史 · L0
- **功能**：列下载记录与完成状态。
- **实现**：读运行时下载表 + 目标目录。
- **场景**：确认下载完成没；找文件落哪了。
- **用法**：`{ maxItems: 10 }` → `{ items: [{ url, path, state, bytes, kind }] }`。

#### `browser.cdp.wait` · 等页面条件 · L1
- **功能**：等 selector / 文本 / URL 包含，可顺带回快照。
- **实现**：`Runtime.evaluate` 轮询（服务端控制间隔）。
- **场景**：等加载完成；等异步渲染；等跳转。
- **用法**：`{ text: "保存成功", timeoutMs: 10000, withSnapshot: true }` → `{ hit, elapsedMs, refs? }`。

#### `browser.cdp.screenshot` · 页面截图 · L0
- **功能**：截当前 tab（可视区或全页）。
- **实现**：`Page.captureScreenshot`（可 `captureBeyondViewport`）。
- **场景**：留证据；给用户看效果；视觉回归。
- **用法**：`browser.cdp.screenshot {}` → `{ path, width, height }`。

#### `browser.cdp.tabs` · 标签页管理 · L1
- **功能**：list / new / select / close。
- **实现**：`Target.getTargets` / `Target.createTarget` / `Target.activateTarget`。
- **场景**：多 tab 流程；点开的新窗口要切过去；清理多余 tab。
- **用法**：`{ action: "list" }` → `{ tabs: [{ targetId, url, title, active }] }`；`{ action: "new", url }`。

#### `browser.tab.close` · 关标签 · L2
- **功能**：按 targetId 关 tab。
- **实现**：`Target.closeTarget`。
- **场景**：收尾清理；关掉误开的弹窗。
- **用法**：`{ targetId }` → 走审批。关掉当前 tab 后焦点不确定，下一步先 `tabs list`。

#### `browser.cdp.eval` · 执行页面脚本 · L3
- **功能**：在页面上下文执行 JS 表达式并返回结果。
- **实现**：`Runtime.evaluate`；**内容护栏**拦 7 类敏感 API（cookie/storage/network/dynamic-code/dynamic-import/credentials/form-dump），需 `allowSensitive: true`；返回值 >8KB 截断。
- **场景**：批量提取结构化数据（一次拿完比 20 次 `act` 快）；调页面内部状态。
- **用法**：`{ expression: "document.querySelectorAll('a').length" }` → 人工确认 → `{ value }`。
  - **优先别用它**：取文本用 `act { action: "getText" }`，取值用 `getValue`。

## 六、prompts（18 个）

### 6.1 它们是什么

**从 `SKILL.md` 的 `## SOP` 小节自动拆出来的流程模板**。
每个 prompt = 一段"这类任务该按什么顺序做、每步查什么、什么情况停下来"。

命名：`<server>-sop-<n>`（如 `system-sop-1`）。

**调用方式**（MCP 协议）：

```json
{"method":"prompts/get","params":{"name":"system-sop-1","arguments":{"target":"这台机器最近很卡"}}}
→ {"messages":[{"role":"user","content":{"type":"text","text":"<SOP 正文 + 本次目标：这台机器最近很卡>"}}]}
```

`target` 是唯一参数：把"这次要处理的对象"注入到步骤末尾。
不传也能用（就是一份通用步骤）。

**它不是模板引擎**：内容在注册时从手册现算，改了 SKILL.md 就会跟着变。

### 6.2 逐个说明

#### `system-sop-1` · 帮我看看机器状态
- **引导什么**：`system.info.get` → `resource.metrics.get` → `system.process.list` → 判断"是资源问题还是硬件/系统问题"。
- **什么时候用**：用户说"卡 / 慢 / 不知道怎么了"，没给具体目标。
- **怎么用**：`target` 填用户原话（如"开机后 5 分钟特别卡"），Agent 会带着这个上下文按顺序查。

#### `system-sop-2` · 这个服务起不来
- **引导什么**：`system.service.list` 看状态与启动类型 → `system.eventlog.query` 找错误 → `system.service.control` 重启（L2，走审批）→ 复查。
- **什么时候用**：某个服务 Stopped 或启动失败。
- **怎么用**：`target` 填服务名（如 `wuauserv`）。**不要**在没查日志前就重启 —— SOP 里明确要求先看事件。

#### `system-sop-3` · 改坏了怎么回去
- **引导什么**：`system.backup.list` 找可回退点 → `system.backup.restore`（L2）→ 复查被改的项。
- **什么时候用**：刚改了注册表/服务/启动项，出问题了。
- **怎么用**：`target` 填"改了什么"（如"改了 wuauserv 启动类型"），Agent 会先确认有没有对应备份再动手。

#### `shell-sop-1` · 先预检，再执行
- **引导什么**：`shell.cmd.analyze` 看等级与路径 → 给用户看影响 → `shell.cmd.invoke` 执行 → 核对 exitCode。
- **什么时候用**：要跑一条不确定危险性的 PowerShell 命令。
- **怎么用**：`target` 填命令本身或意图。**这是 shell 域的默认入口**。

#### `shell-sop-2` · bash 场景
- **引导什么**：`shell.env.info` 确认 `bashAvailable` → `shell.bash.invoke` 跑命令 → 读 `exitCode` 而非只看 output。
- **什么时候用**：要用 Unix 工具（grep/sed/awk）或跑 `.sh` 脚本。
- **怎么用**：`target` 填要 bash 做的事。bash 缺失时 SOP 会让你退回 `shell.cmd.invoke`。

#### `shell-sop-3` · 环境探测
- **引导什么**：`shell.env.info` → 判断提权状态、pwsh 版本、bash 可用性 → 决定后续走哪条路。
- **什么时候用**：接手一台陌生机器；前一步莫名失败。
- **怎么用**：无需 target，直接取。

#### `apps-sop-1` · 装一个软件（计划式，推荐）
- **引导什么**：`apps.winget.info` → `apps.winget.search` 拿精确 ID → `apps.winget.plan` 出计划 → 给用户看 → `apps.winget.apply`（L2）。
- **什么时候用**：要装东西。**不要直接 `install`** —— SOP 强制先 plan。
- **怎么用**：`target` 填软件名（如"7-Zip"）。

#### `apps-sop-2` · 卸载
- **引导什么**：`apps.list.installed` 确认装了 → `apps.winget.plan { operation: "uninstall" }` → `apply`。
- **什么时候用**：清理软件。
- **怎么用**：`target` 填软件名；SOP 要求先确认"是不是用户真要卸的那个"（同名/多版本常见）。

#### `apps-sop-3` · 清单与启动
- **引导什么**：`apps.list.installed` 盘点 → `apps.app.launch` 启动（L1）。
- **什么时候用**：问"装了什么"；要打开某个已装应用。
- **怎么用**：`target` 填软件名或"清单"。

#### `resource-sop-1` · C 盘满了
- **引导什么**：`resource.disk.space` 确认 → `resource.cleanup.analyze` 看能清多少 → `resource.cleanup.execute`（L2，带 `olderThanMinutes` / `maxDelete` 限制）→ 复查空间。
- **什么时候用**：磁盘告急。
- **怎么用**：`target` 填盘符或"系统盘"。SOP 强调**先分析再执行**，且只清用户 temp。

#### `resource-sop-2` · 调优（可回滚）
- **引导什么**：`resource.tune.catalog` 看能调什么 → `resource.tune.plan` 出计划（**自动建快照**）→ `apply`（L2）→ 不满意 `rollback`。
- **什么时候用**：想改视觉效果/服务策略等可调项。
- **怎么用**：`target` 填想优化的方向（如"游戏性能"）。

#### `desktop-sop-1` · 桌面自动化（语义优先）
- **引导什么**：`desktop.window.list` 拿 handle → `ui.snapshot` 拿 ref → `ui.act`（优先 UIA 模式）→ 失败才退 `input.send`。
- **什么时候用**：操作 GUI 应用。
- **怎么用**：`target` 填应用名与目标（如"记事本，写一段话并保存"）。

#### `desktop-sop-2` · 等 UI 出现
- **引导什么**：`ui.wait`（几十秒）或 `ui.watch`（分钟级）或 `ui.events`（抓瞬时）三选一。
- **什么时候用**：点了按钮要等结果；有进度条/弹窗。
- **怎么用**：`target` 填"等什么"（如"等'安装完成'出现"）。SOP 明确**不要用反复 snapshot 轮询**。

#### `desktop-sop-3` · 录制回放
- **引导什么**：`recorder.capture`（先问用户能否录文本）→ `recorder.list` 确认 → `recorder.replay { dryRun: true }` 预演 → 真跑。
- **什么时候用**：把人工操作变成可重复脚本。
- **怎么用**：`target` 填要录的流程。SOP 要求**先 dryRun**。

#### `desktop-sop-4` · 门控
- **引导什么**：`control.state` 看档位与租约 → 被 `USER_CONTROL` 拦住时**停下来问用户**，而不是重试。
- **什么时候用**：遇到 `CONTROL_DENIED` / `USER_CONTROL`；要批量自动化前评估门控。
- **怎么用**：`target` 填当前要做的操作。

#### `browser-sop-1` · 页面自动化主流程
- **引导什么**：`cdp.status` → `attach`（复用登录态）或 `launch` → `navigate` → `snapshot` → `act` → 失败时按错误码分支（`STALE_REF` 重快照）。
- **什么时候用**：网页操作的主力流程。
- **怎么用**：`target` 填目标 URL 与要做的事。

#### `browser-sop-2` · 多 tab 与 iframe
- **引导什么**：`cdp.tabs { action: "list" }` → 必要时 `new`/`select` → `cdp.frames` 看层级 → 在正确 frame 里 `snapshot`/`act`。
- **什么时候用**：点链接开了新 tab；元素在 iframe 里找不到。
- **怎么用**：`target` 填场景（如"点开详情页在新 tab 里取标题"）。

#### `browser-sop-3` · 上传下载
- **引导什么**：上传：`cdp.upload`（路径三闸，越界要 `allowOutsideDefault`）→ 确认 `readback`；下载：`cdp.download` → 看 `suspicious` → `cdp.downloads` 复查。
- **什么时候用**：提交附件；导出报表。
- **怎么用**：`target` 填文件路径或下载目标。

---

## 七、resources（14 个）

### 7.1 三类 URI

| URI 模式 | 数量 | 内容 | 类型 |
|---|---|---|---|
| `win-mcp://skills/<server>` | 6 | `skills/win-<server>/SKILL.md` 全文：能力速查 + SOP + **不要做** | text/markdown |
| `win-mcp://capabilities` | 6 | 本 server 的能力清单（`total` / `byRisk` / `capabilities[]`） | application/json |
| `win-mcp://handbooks/<server>` | 2 | `HANDBOOK.md`：取舍与踩坑（比 SKILL.md 细） | text/markdown |

> 为什么每个 server 都有一份 `capabilities`：客户端通常只加载**当前 server** 的资源，
> 能不能自己发现"这台机器上有哪些能力"，取决于这份清单在不在。

### 7.2 逐个说明

#### `win-mcp://skills/system` · win-system 手册（约 1.6 KB）
- **内容**：13 个能力速查表、3 个 SOP、3 条"不要做"（别改 HKLM 关键键、别试探系统进程、restore 是 L2+destructive）。
- **什么时候读**：第一次用 system 域；准备改注册表/服务前。
- **为什么读**：里面有"哪些操作会被直接拒"，比踩一遍错再回看省时间。

#### `win-mcp://capabilities`（system，13 项）
- **内容**：`{ total: 13, byRisk: {...}, capabilities: [{ id, name, risk, destructive, domain }] }`
- **什么时候读**：想批量确认"有没有某个能力"；按风险筛（如"哪些是 L0"）。
- **注意**：**不含参数 schema**（那在 `tools/list` 里，重复会漂）。

#### `win-mcp://skills/shell` · win-shell 手册
- **内容**：4 个能力、3 个 SOP、"先 analyze 再 invoke"的硬规则。
- **什么时候读**：要跑命令前；不确定某条命令会不会被拒。
- **为什么读**：判级器拒的是**动态调用**（`& $var`）和硬禁模式，手册里列了典型踩法。

#### `win-mcp://capabilities`（shell，4 项）
- 同结构，4 条。

#### `win-mcp://skills/apps` · win-apps 手册
- **内容**：8 个能力、3 个 SOP（计划式安装是默认）、"不要直接 install"。
- **什么时候读**：装卸软件前。
- **为什么读**：winget 的 ID 必须精确（`7zip.7zip`），手册给了找 ID 的路子。

#### `win-mcp://capabilities`（apps，8 项）
- 同结构，8 条。

#### `win-mcp://skills/resource` · win-resource 手册
- **内容**：9 个能力、2 个 SOP（C 盘满了 / 调优可回滚）。
- **什么时候读**：清理与调优前。
- **为什么读**：说明"清理只碰用户 temp"、"调优自动建快照"这两条边界。

#### `win-mcp://capabilities`（resource，9 项）
- 同结构，9 条。

#### `win-mcp://skills/desktop` · win-desktop 手册（约 2.8 KB）
- **内容**：18 个能力速查、4 个 SOP、门控三档、"语义动作优先"。
- **什么时候读**：第一次做 GUI 自动化。
- **为什么读**：ref 生命周期、`USER_CONTROL` 不是故障 —— 这两条不读就会反复踩。

#### `win-mcp://handbooks/desktop` · win-desktop 深度手册（约 4.2 KB）
- **内容**：门控与租约的真实坑（外部注入也会被判"用户夺回"）、ref 策略、等待三件套怎么选、
  录制四个边界、中文输入与 IME、双道桥影响、错误码速查。
- **什么时候读**：SKILL.md 不够用时；遇到 `CONTROL_DENIED` / 等待超时 / 录制错位。
- **为什么读**：这些是"知道就一句话，不知道要踩半天"的经验。

#### `win-mcp://capabilities`（desktop，18 项）
- 同结构，18 条（含 `destructive` 标记，便于判断哪些会走审批）。

#### `win-mcp://skills/browser` · win-browser 手册（约 2.9 KB）
- **内容**：21 个能力速查、3 个 SOP、`attach` vs `launch` 的选择。
- **什么时候读**：第一次做网页自动化。
- **为什么读**：`attach` 需要"先彻底退出浏览器"这个前提，不读会白折腾。

#### `win-mcp://handbooks/browser` · win-browser 深度手册（约 3.8 KB）
- **内容**：三种连接方式对比、target/targetId 的坑、ref 生命周期、OOPIF 三层与遮挡传递、
  上传三道闸、下载 `suspicious`、等待方式对比、eval 边界。
- **什么时候读**：多 tab / iframe / 上传下载出问题时。
- **为什么读**：`/json/list` 的 `id` 与 `Target.getTargets` 的 `targetId` **不是同一个** —— 这个坑值一整页。

#### `win-mcp://capabilities`（browser，21 项）
- 同结构，21 条。

---

## 八、场景索引（我想做 X）

| 我想… | 先读 | 用哪些 tool | 配套 prompt |
|---|---|---|---|
| 看看这台机器什么配置 | `skills/system` | `system.info.get` | `system-sop-1` |
| 机器很卡，找原因 | `handbooks/desktop` 不需要；`skills/resource` | `resource.metrics.get` → `system.process.list` → `resource.disk.space` | `system-sop-1` |
| 某服务起不来 | `skills/system` | `system.service.list` → `system.eventlog.query` → `service.control` | `system-sop-2` |
| 改坏了想回退 | `skills/system` | `system.backup.list` → `backup.restore` | `system-sop-3` |
| 跑一条不确定的命令 | `skills/shell` | `shell.cmd.analyze` → `cmd.invoke` | `shell-sop-1` |
| 跑 shell 脚本 | `skills/shell` | `shell.env.info` → `bash.invoke` | `shell-sop-2` |
| 装/卸软件 | `skills/apps` | `winget.info` → `search` → `plan` → `apply` | `apps-sop-1/2` |
| 清理 C 盘 | `skills/resource` | `disk.space` → `cleanup.analyze` → `cleanup.execute` | `resource-sop-1` |
| 调优并保证能回滚 | `skills/resource` | `tune.catalog` → `plan` → `apply` → `rollback` | `resource-sop-2` |
| 操作某个 Windows 应用 | `handbooks/desktop` | `window.list` → `ui.snapshot` → `ui.act` | `desktop-sop-1` |
| 等加载/等弹窗 | `handbooks/desktop` | `ui.wait` / `ui.watch` / `ui.events` | `desktop-sop-2` |
| 把一次人工操作变成脚本 | `handbooks/desktop` | `recorder.capture` → `replay { dryRun }` | `desktop-sop-3` |
| 网页抓数据/填表单 | `handbooks/browser` | `cdp.status` → `attach` → `navigate` → `snapshot` → `act` | `browser-sop-1` |
| 新 tab / iframe 里找不到元素 | `handbooks/browser` | `cdp.tabs` / `cdp.frames` | `browser-sop-2` |
| 上传附件 / 导出报表 | `handbooks/browser` | `cdp.upload` / `cdp.download` / `cdp.downloads` | `browser-sop-3` |
| 想知道有哪些能力 | `capabilities`（任一 server） | — | — |

---

## 九、限制与边界

| 限制 | 影响 | 规避 |
|---|---|---|
| **L2 需要人工确认** | 自动化流程会被审批打断 | 仅测试环境可开 `autoApprove`（≤L2），生产环境保持关闭 |
| **L3 永远人工** | `cdp.eval`、`control.policy` 无法全自动 | 用 `act { action: "getText" }` 替代 eval |
| **GUI 依赖前台桌面** | 锁屏/RDP 断开时 UIA 与截图会失败 | 保持会话活动；或用 headless 浏览器走 CDP |
| **录制默认不记文本** | 重放时输入内容丢失 | 需要文本时 `captureText: true`，但必须先征得用户同意 |
| **参数校验失败不返回 envelope** | 拿不到 `error.code`，只有文本 | 按 `FUNCTION-SPEC` 的参数下限传值 |
| **winget/bash 依赖本机安装** | 未装时返回 `WINGET_NOT_FOUND` / `BASH_NOT_FOUND` | `shell.env.info` / `apps.winget.info` 先探 |
| **审批凭证不跨进程** | 重启 server 后旧 `approvalId` 失效 | 重新发起同参数调用 |
| **HTTP 模式无鉴权** | 只适合回环或隧道 | 不要 `allowRemote`；用 SSH 隧道 |
| **6 个 server 各自独立** | 能力不能跨 server 共享状态 | 按域选 server，别指望跨域事务 |

---

## 十、怎么验证这份清单

```bash
npm run surface      # 真实协议列出 6 个 server 的 tools / prompts / resources
npm run acceptance   # 逐项验收（120 条断言，需真实桌面）
npm test             # 451 条单元/集成
npm run check        # 全部门禁
```

清单里的数字（73 / 18 / 14）与 `npm run surface` 的输出一致；
不一致时以 `surface` 为准，并说明文档该更新了。
