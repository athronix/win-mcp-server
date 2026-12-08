# DEPLOYMENT-GUIDE — 安装与接入

> 版本 v0.1.0 · 适用：底座 `@win-mcp/core` 与基于它构建的 server

## 1. 环境要求

| 项 | 要求 |
|---|---|
| OS | Windows 10/11（底座本身跨平台可测，业务 server 需 Windows） |
| Node | ≥ 22 |
| 端口 | HTTP 模式默认自选（示例 8765）；**仅回环** |

## 2. 安装与构建

```bash
git clone <repo> && cd win-mcp-servers
npm install
npm run build
npm test && npm run smoke      # 可选：验证环境
```

产物：`packages/core/dist/index.js` + `.d.ts`。

## 3. 客户端接入

### 3.1 stdio（推荐本地使用）

```json
{
  "mcpServers": {
    "win-mcp": {
      "command": "node",
      "args": ["D:/Users/towyq/Documents/Projects/win-mcp-servers/examples/demo-server.mjs"],
      "env": {}
    }
  }
}
```

- Claude Desktop：`%APPDATA%\Claude\claude_desktop_config.json`
- Cursor：`.cursor/mcp.json`（项目级）或全局设置
- WorkBuddy：连接器/自定义 MCP 中粘贴同等结构

### 3.2 streamable-HTTP（多客户端/长驻）

```bash
node examples/demo-server.mjs --http 8765
curl http://localhost:8765/health
```

客户端 URL：`http://localhost:8765/mcp`

> **务必用 `localhost` 而非 `127.0.0.1`**：本机若启用 NekoBox TUN 模式，裸 IPv4 回环可能被拦截；
> `localhost` 解析到 `::1` 更稳。

### 3.3 远程访问（不推荐）

默认拒绝非回环绑定（`NON_LOOPBACK_BIND`）。确需远程时须显式 `allowRemote: true` 并自行加鉴权层（反向代理 + Token），**底座不内置远程鉴权**。

## 4. 运行期配置

### 4.1 策略基线（必须按环境调整）

默认 `pathAllowlist` 只有 `C:\Users\**`、`C:\Temp\**`、`C:\tmp\**`、`D:\Data\**`。
**如果你的工作目录不在其中（例如 `D:\Users\...`），写操作会被 `pathAllowlist:miss` 拒绝。**
这是刻意的安全默认，请显式加白：

```ts
import { DEFAULT_POLICY, mergePolicy, PolicyEngine } from '@win-mcp/core';

const policy = new PolicyEngine(
  mergePolicy(DEFAULT_POLICY, {
    pathAllowlist: ['D:\\Users\\**'],   // 与默认并集，不会删除默认项
  }),
);
```

> 数组字段一律**并集**：用户配置无法删除默认红线（`mergePolicy` 保证）。

### 4.2 自动批准（默认关闭）

```ts
mergePolicy(DEFAULT_POLICY, { autoApprove: { enabled: true, maxRisk: 'L2' } })
```

- 只放行"风险 ≤ maxRisk"的操作，且**仅跳过人工确认**
- 黑名单、路径白名单、进程保护、风险封顶仍全部生效
- 策略放权类操作（`policyControl`）永远绕过自动批准

### 4.3 审计密钥与落盘

```ts
new AuditChain({
  secret: process.env.WIN_MCP_AUDIT_SECRET,
  file: process.env.WIN_MCP_AUDIT_FILE,   // 可选：给了才落盘
})
```

固定 secret 用于 HMAC 链校验，防止低成本篡改。变更 secret 会使历史链无法校验（需保留旧值做迁移）。

**落盘（CL-040，默认关）**：

| 项 | 说明 |
|---|---|
| 开关 | `WIN_MCP_AUDIT_FILE=<路径>`，不给则只在内存 |
| 格式 | NDJSON，一行一条，append-only |
| 重启 | 从尾部最后一条续接 `seq` / `hash`，跨进程链不断 |
| 失败 | 写盘失败只降级为内存并打一条诊断，**不拦业务** |
| 校验 | `verifyFile()` 读全文件校验；`/health` 的 `auditFile` 显示当前路径 |

> **为什么默认关**：脱敏后的参数仍然是业务痕迹（谁在什么时候动了哪个服务），
> 落盘等于把"临时"变"永久"。需要留痕的部署要显式开启，并按公司合规要求管理该文件
> （保留期、访问控制、备份）。

### 4.4 skills 暴露面

server 启动时会从入口脚本向上找 `skills/` 目录（最多 6 层）：

- 找到 → 注册 `win-mcp://skills/<server>`（手册全文）、`win-mcp://capabilities`（能力清单）、
  有 `HANDBOOK.md` 时额外 `win-mcp://handbooks/<server>`，并把 SOP 小节注册成 prompt
- 找不到 → 只挂能力清单，**tools 完全不受影响**；启动日志会说明

日志里能看到实际数量：`[win-mcp-system] skills 暴露：2 个 resource / 3 个 prompt`。

### 4.5 桌面桥分道（CL-038）

desktop server 默认启用两条 PowerShell 道（`main` / `uia`），首次用到 UIA 时才起第二个进程
（多约 80MB）。`/health` 的 `bridge.lanes` 能看到每条道的 `running/pending/restarts`。
不想付这个代价可从 `desktop/bin.ts` 去掉 `lanes` 配置（功能不变，回到串行）。

### 4.6 远程接入（CL-046）

默认只绑回环。要从另一台机器连，有三种做法（安全性递减）：

| 方案 | 命令/配置 | 说明 |
|---|---|---|
| SSH 隧道（推荐） | `ssh -L 18731:localhost:18731 user@host` | 服务端保持默认，隧道负责加密与认证 |
| Tailscale + token | 见下 | 私有网络内直连，必须带 token |
| 反代 + HTTPS | Caddy/Nginx 反代到 localhost | TLS 与鉴权在反代层 |

**Tailscale / 内网直连的完整配置**：

```bash
# 1) 生成 token（32 字节随机）
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 2) 写进 .env（推荐，见 4.7），而不是散在系统环境变量里
#    WIN_MCP_HTTP_PORT=18731
#    WIN_MCP_HTTP_HOST=100.x.y.z
#    WIN_MCP_HTTP_ALLOW_REMOTE=1
#    WIN_MCP_HTTP_TOKEN=<上面生成的串>

# 3) 启动（.env 自动加载）
node packages/servers/dist/system/bin.js
```

**fail-closed 规则**：绑非回环时，`ALLOW_REMOTE=1` 与 `TOKEN` 缺任何一个都会**拒绝启动**并报 `REMOTE_BIND_REQUIRES_TOKEN`。
理由：这个端口能把整台机器交出去（服务控制、进程结束、注册表写入、键鼠注入），"反正内网"不是安全边界。

**客户端的连接串**：

```json
{ "url": "http://100.x.y.z:18731/mcp", "headers": { "Authorization": "Bearer <token>" } }
```

**`/health` 不校验 token**（给探针用，只返回计数）。要确认服务活着又不暴露凭证：`curl http://100.x.y.z:18731/health`。

### 4.7 集中配置（.env）

`WIN_MCP_*` 变量统一放 `.env`，不再散落在系统环境变量里（CL-047）。

**放哪**（找到第一个就用，不叠加）：

| 位置 | 何时用 |
|---|---|
| `WIN_MCP_ENV_FILE=<路径>` | 显式指定，调试用 |
| `<当前目录>/.env` | 手工在项目目录里起进程 |
| 项目根 `/.env` | 开发态（脚本自动向上找） |
| `~/.win-mcp/.env` | **推荐**：客户端从任意目录启动 server 也能读到 |

**怎么开始**：

```bash
cp .env.example .env      # 或 Windows: copy .env.example .env
# 编辑 .env，至少设 WIN_MCP_HTTP_TOKEN / WIN_MCP_AUDIT_SECRET
node packages/servers/dist/system/bin.js
```

启动日志会说明加载情况（**不打印值**）：

```
[win-mcp-system] env: 已加载 D:\...\.env（WIN_MCP_HTTP_PORT, WIN_MCP_HTTP_TOKEN(已设置, 64 字符)）
[win-mcp-system] env: 被系统环境变量覆盖（保持系统值）：WIN_MCP_HTTP_PORT
```

**优先级：系统环境变量 > `.env`**。所以临时覆盖不需要改文件：

```bash
WIN_MCP_HTTP_PORT=18888 node packages/servers/dist/system/bin.js   # 只这一次生效
```

**安全**：

- `.env` 已在 `.gitignore`（连同 `.env.local`）；模板用 `.env.example`
- `.env` 里的 `WIN_MCP_HTTP_TOKEN` / `WIN_MCP_AUDIT_SECRET` 是敏感项，日志只报长度
- 不要把 `.env` 贴进聊天记录、提交进仓库、或写进命令行（会进 shell 历史）
- Windows 上可另加 ACL：`icacls .env /inheritance:r /grant:r "%USERNAME%:F"`

## 5. 排障

| 现象 | 原因 | 处理 |
|---|---|---|
| 工具直接执行、没弹审批卡 | `autoApprove` 开启且风险 ≤ 上限 | 查返回 `autoApproved:true`；关掉 autoApprove |
| 返回 `POLICY_DENIED` 而非审批 | 命中黑名单/白名单/进程保护/封顶 | 看 `error.details.rule`；不要试图用审批绕过 |
| `APPROVAL_REQUIRED` 但界面没卡 | 宿主未按 `instructions` 弹卡 | 检查客户端是否把 `isError:false` 的结果当失败隐藏 |
| 重发后 `APPROVAL_MISMATCH` | 参数被改写 / ID 已消费 / 超时 | 对比首次与重发的 `arguments`（除 `__approvalId`） |
| 重发仍 `APPROVAL_REQUIRED` | `__approvalId` 放在了顶层而非 `arguments` | 确认字段位置 |
| 写操作报 `pathAllowlist:miss` | 目标不在默认白名单 | 按 4.1 加白 |
| `INSTRUCTIONS_TOO_LONG` | instructions > 4096 字节 | 精简行为契约文案 |
| HTTP 连不上 | 用了 `127.0.0.1` 且本机 TUN 拦截 | 改 `localhost`；或检查端口占用 |

## 6. 升级与回滚

- 版本号遵循 `0.x`：接口可能变动，升级前跑 `npm run check`
- 审计日志与 `secret` 绑定，升级不清空；如需迁移用 `AuditChain.verify(entries)` 校验后导入
- 回滚：`git checkout <tag> && npm ci && npm run build`

## 7. 生产检查清单

- [ ] `pathAllowlist` 已按实际工作目录配置（最小范围）
- [ ] `autoApprove` 保持关闭，或上限不高于 L2
- [ ] 审计 secret 从环境变量注入，不写死在代码
- [ ] HTTP 模式仅回环；远程访问有独立鉴权
- [ ] `npm run check` 全绿
- [ ] 每次上线前用 `docs/03-verification/TEST-REPORT-v0.1.0.md` 的 12 项冒烟复验