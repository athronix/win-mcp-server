# 部署与运维（winmcp-ctl）

> v0.36.0 · 2026-12-08
> 适用：本机安装、启动、查看、停止、升级、卸载 **win-mcp-servers**
>
> 一句话：`winmcp-ctl` 是这套 MCP server 的"服务管理器"。
> **不需要它也能用**（客户端自己拉进程走 stdio）；需要它是因为你还要 HTTP 常驻、开机自启、看日志、管 token。

---

## 一、先决定：你要哪种运行方式

| 场景 | 方式 | 要不要 `install`/`start` |
|---|---|---|
| WorkBuddy / Claude Desktop / Cursor 这类本地客户端 | **stdio**（客户端拉起进程） | 不用。直接在客户端配命令即可 |
| 多个客户端共用同一套 server | **HTTP 常驻** | 要。`install` → `start` |
| 要从另一台机器连 | HTTP + token（或 SSH 隧道） | 要，且要配 `ALLOW_REMOTE` + `TOKEN` |
| 就想看日志/管 token/一键升级 | 都可以用 | 用，但不必 `start` |

**判断口诀**：只有"需要 server 一直活着、被多个消费者共享"时才 `start`。
单客户端本地用，配置里写一行 `node .../bin.js` 就够了。

---

## 二、前置条件

| 项 | 要求 | 检查 |
|---|---|---|
| Node.js | **≥ 20**（项目用内置 `fetch` / `node:test`） | `node -v` |
| PowerShell | **7+**（`pwsh`，6 个 server 的 PowerShell 桥依赖它） | `pwsh -v` |
| Windows | 10/11（`win-mcp` 本身就是 Windows 工具箱） | — |
| 网络 | 安装依赖需要；`update` 需要访问 GitHub | — |

`install` 会自动检查前两项，不满足直接报错并给安装命令。

---

## 三、快速开始（5 分钟）

```bash
cd D:\Users\towyq\Documents\Projects\win-mcp-servers

# 1) 安装（依赖 + 构建 + 生成 ~/.win-mcp/.env，自动随机 token 与审计密钥）
npm run ctl -- install

# 2) 启动（HTTP 常驻，6 个 server，端口 18731..18736）
npm run ctl -- start

# 3) 看状态
npm run ctl -- status

# 4) 拿客户端配置（含 token）
npm run ctl -- url --with-token
```

实测输出：

```
$ npm run ctl -- install
安装 win-mcp-servers
  ✓ 前置：node 22.23.4 / pwsh 7
  → npm run build …
  ✓ 构建产物就绪
  ✓ 写入配置：WIN_MCP_HTTP_PORT, WIN_MCP_HTTP_HOST, WIN_MCP_HTTP_ALLOW_REMOTE,
              WIN_MCP_HTTP_TOKEN, WIN_MCP_AUDIT_SECRET, WIN_MCP_AUDIT_FILE
    token 与审计密钥已随机生成（winmcp-ctl token / env list 查看）

$ npm run ctl -- start system
  ✓ system    pid 81536   http://localhost:18731/mcp
本次启动 1 个；日志 C:\Users\towyq\.win-mcp\logs

$ npm run ctl -- status
win-mcp-servers v0.36.0   数据目录 C:\Users\towyq\.win-mcp

server    pid    port   state    caps  audit
--------  -----  -----  -------  ----  -----
system    81536  18731  running  13    ok
shell     -      -      stopped  -     -
apps      -      -      stopped  -     -
resource  -      -      stopped  -     -
desktop   -      -      stopped  -     -
browser   -      -      stopped  -     -

1/6 运行中
自启任务：未注册
```

---

## 四、怎么调用 `winmcp-ctl`

三种都行，按你的习惯：

| 方式 | 命令 | 适合 |
|---|---|---|
| **npm script** | `npm run ctl -- status` | 在项目目录里，最省事 |
| 直接跑 | `node bin/winmcp-ctl.mjs status` | 脚本/计划任务里引用绝对路径 |
| **全局命令** | `npm link`（或 `npm i -g .`）后 `winmcp-ctl status` | 任何目录都能用 |

```bash
npm link            # 装一次，之后 winmcp-ctl <cmd> 全局可用
npm unlink -g win-mcp-servers   # 撤销
```

> `npm run ctl --` 中间那两个横线是 npm 的语法：把后面的参数透传给脚本。

---

## 五、命令参考

### 5.1 `install` — 安装

```bash
winmcp-ctl install [--autostart] [--skip-build] [--port-base N]
```

做四件事：

1. 检查 Node ≥ 20、`pwsh` ≥ 7
2. `npm install` + `npm run build`（`--skip-build` 跳过，要求 `dist` 已存在）
3. 建 `~/.win-mcp/`，生成 `.env`（**已存在则不覆盖**）：
   - `WIN_MCP_HTTP_PORT`（默认 18731）
   - `WIN_MCP_HTTP_HOST=localhost`
   - `WIN_MCP_HTTP_ALLOW_REMOTE=0`
   - `WIN_MCP_HTTP_TOKEN`（随机 64 字符）
   - `WIN_MCP_AUDIT_SECRET`（随机 64 字符）
   - `WIN_MCP_AUDIT_FILE=~/.win-mcp/audit.ndjson`
4. `--autostart` 时注册 Windows 计划任务 `WinMcpServers`（登录自启 `winmcp-ctl start`）

> `.env` 写在**用户目录**而不是项目目录：`runner` 的查找顺序里
> `~/.win-mcp/.env` 是最后一级，客户端从任意 cwd 启动 server 都能读到它。

### 5.2 `uninstall` — 卸载

```bash
winmcp-ctl uninstall [--purge]
```

- 停掉所有 server
- 删除自启任务 `WinMcpServers`
- 默认**保留** `~/.win-mcp/`（`.env`、审计、日志）；`--purge` 一起删

> 本项目是**本地 MCP server**，没有注册 Windows 服务。
> 所以"卸载"= 停进程 + 去自启（+ 可选删数据），不会在系统里留服务项。

### 5.3 `start` — 后台启动

```bash
winmcp-ctl start [server...] [--port-base N]
winmcp-ctl start                 # 6 个全起
winmcp-ctl start system browser  # 只起这两个
```

- 端口 = `portBase + 序号`（system=base+0 … browser=base+5）
- 进程 **detached** 后台运行，stdout/stderr 落到 `~/.win-mcp/logs/<server>.log`
- 启动后等 `/health` 就绪（最多 20s），成功打 `✓`，失败打 `✗` 并提示看日志
- 已在跑的会跳过（幂等）
- 状态写 `~/.win-mcp/state.json`（pid + 端口）

绑定非回环时会**先检查 fail-closed 条件**：

```
错误：绑定 192.168.1.252 需要 ALLOW_REMOTE=1 且 TOKEN 非空
```

### 5.4 `stop` — 停止

```bash
winmcp-ctl stop [server...]
winmcp-ctl stop          # 全停
```

Windows 上用 `taskkill /T /F` 杀进程树（PowerShell 桥会起子进程，只杀主进程会留孤儿）。
进程已死时顺手清理 `state.json`。

### 5.5 `restart` — 重启

```bash
winmcp-ctl restart [server...]
```

等价于 `stop` + `start`。**改了 `.env` 之后必须重启才生效**（不做热加载）。

### 5.6 `status` — 状态

```bash
winmcp-ctl status [--json]
```

| 列 | 含义 |
|---|---|
| `pid` | 进程号；`-` 表示没有记录 |
| `port` | 分配到的端口 |
| `state` | `running` / `no-health`（进程在但 `/health` 不通）/ `dead`（进程没了）/ `stopped` |
| `caps` | `/health` 报告的能力数（system=13、browser=21 …） |
| `audit` | 审计链是否完整（`ok` / `broken`） |

`--json` 给脚本用。

### 5.7 `logs` — 日志

```bash
winmcp-ctl logs [server] [-n 50] [-f]
```

```bash
winmcp-ctl logs system -n 100      # 最近 100 行
winmcp-ctl logs browser -f         # 跟随（Ctrl+C 退出）
```

日志文件：`~/.win-mcp/logs/<server>.log`。用 `-f` 时只输出新增内容。

典型内容：

```
[win-mcp-system] env: 已加载 C:\Users\you\.win-mcp\.env（WIN_MCP_HTTP_PORT, WIN_MCP_HTTP_TOKEN(已设置, 64 字符)）
[win-mcp-system] HTTP ready: http://localhost:18731/mcp (health: /health)
```

### 5.8 `token` — 查看 / 轮换

```bash
winmcp-ctl token            # 明文（要复制到客户端时用）
winmcp-ctl token --mask     # 只显示首尾（共享屏幕时用）
winmcp-ctl token --rotate   # 生成新的，写回 .env
```

> `--rotate` 之后**运行中的 server 还在用旧 token**，需要 `winmcp-ctl restart`。

### 5.9 `env` — 配置读写

```bash
winmcp-ctl env list                          # 全部（敏感项掩码）
winmcp-ctl env get WIN_MCP_HTTP_PORT         # 单键（敏感项掩码）
winmcp-ctl env get WIN_MCP_HTTP_TOKEN --show # 敏感项明文
winmcp-ctl env set WIN_MCP_DESKTOP_INDICATOR=1
```

写入用"临时文件 + rename"，中途崩了不会留半截配置；**保留原有注释与顺序**。

改完记得 `winmcp-ctl restart`。

### 5.10 `url` — 端点地址

```bash
winmcp-ctl url                # 表格：每 server 的 /mcp、/health、状态
winmcp-ctl url --with-token   # 附客户端 JSON 片段（含 Bearer）
```

`--with-token` 输出片段：

```json
{
  "mcpServers": {
    "win-mcp-system": {
      "type": "http",
      "url": "http://localhost:18731/mcp",
      "headers": { "Authorization": "Bearer 829e…ff04" }
    }
  }
}
```

（6 个 server 都会列出来，不需要的删掉即可。）

### 5.11 `update` — 查最新版本

```bash
winmcp-ctl update [--json]
```

**只查不装**。逻辑：

1. 查 GitHub `releases/latest`
2. 没有 Release 时**回退查 tags**（本项目一直用 tag 发版，Release 是后补的）
3. 与 `package.json` 版本比较，给出升级命令

实测（当前仓库还没建 Release，走 tag 回退）：

```
$ npm run ctl -- update
检查更新   athronix/win-mcp-server
  本地版本：0.36.0
  → 查询 GitHub 最新 release …
  远端最新：0.36.0

  ✓ 已是最新（0.36.0）
  详情：https://github.com/athronix/win-mcp-server/releases
```

有新版本时：

```
  ↑ 有新版本：0.35.0 → 0.36.0

  升级：
    git -C "D:\...\win-mcp-servers" pull --ff-only
    npm install && npm run build
    winmcp-ctl restart
```

网络受限（代理/墙）时给明确提示，不会静默失败：

```
  ✗ 请求失败（fetch failed）

网络受限时先设代理再重跑：
  set HTTPS_PROXY=http://127.0.0.1:2080        (cmd)
  $env:HTTPS_PROXY="http://127.0.0.1:2080"     (powershell)
或直接看：https://github.com/athronix/win-mcp-server/releases
```

### 5.12 `help` / `version`

```bash
winmcp-ctl help      # 全部命令
winmcp-ctl version   # 当前版本
```

---

## 六、配置管理

### 6.1 配置文件在哪

```
~/.win-mcp/                     ← Windows: C:\Users\<you>\.win-mcp\
├── .env                        配置（ctl 与 runner 共用）
├── state.json                  运行状态（pid + 端口）
├── audit.ndjson                审计链（逐行哈希）
└── logs/
    ├── system.log
    ├── shell.log
    └── ...
```

### 6.2 谁能读到它

`runner` 的 `.env` 查找顺序：

```
WIN_MCP_ENV_FILE → <cwd>/.env → 项目根/.env → ~/.win-mcp/.env
```

`winmcp-ctl` 写的是**最后一级**（用户级），所以：

- 从项目目录跑 server 也能读到
- 从任意目录被客户端拉起也能读到
- **系统环境变量优先级更高**（临时覆盖仍然有效）

### 6.3 安全

| 项 | 做法 |
|---|---|
| `.env` 进 git？ | 项目根的 `.env` 已 gitignore；`~/.win-mcp/.env` 在用户目录，不在仓库里 |
| 日志会泄露 token 吗 | 不会。`runner` 只打印键名与长度：`WIN_MCP_HTTP_TOKEN(已设置, 64 字符)` |
| `env list` / `token` 会显示 token 吗 | 默认掩码 `829e…ff04（64 字符）`；`token` 默认明文（要复制），`--mask` 只显首尾 |
| 建议加固 | `icacls "%USERPROFILE%\.win-mcp\.env" /inheritance:r /grant:r "%USERNAME%:F"` |

---

## 七、开机自启

```bash
winmcp-ctl install --autostart
```

创建一个登录时触发的计划任务：

| 项 | 值 |
|---|---|
| 名称 | `WinMcpServers` |
| 触发 | `ONLOGON` |
| 动作 | `<node.exe> <项目>/bin/winmcp-ctl.mjs start` |
| 权限 | `LIMITED`（不要求管理员） |

取消：`winmcp-ctl uninstall`，或 `schtasks /Delete /TN WinMcpServers /F`。

> 有些安全软件/沙箱会拦 `schtasks`，此时 `install --autostart` 会打一行 `!` 提示并给出等价的手动命令，
> 不影响其他功能。

---

## 八、升级

### 8.1 查版本

```bash
winmcp-ctl update
```

### 8.2 三步升级

```bash
git -C <项目目录> pull --ff-only
npm install && npm run build
winmcp-ctl restart
```

> 为什么不让 `update` 自动升级：`git pull` + `npm install` 会动工作区与依赖树，
> 一旦有本地改动或依赖冲突，自动化的失败信息很难看懂。**手动三步 + 自己决定**更稳。

### 8.3 跨版本注意

- **v0.34.0**：`browser.cdp.launch` 不再复用同一 profile 目录（改用独立目录）
- **v0.35.0**：配置改用 `.env`（系统环境变量仍优先）
- **v0.36.0**：新增 `winmcp-ctl`；端口改为 `base + 序号`（以前一个 `WIN_MCP_HTTP_PORT` 只跑一个 server）

---

## 九、排障

### 9.1 `start` 后 `state=no-health`

进程在但 `/health` 不通。

```bash
winmcp-ctl logs <server> -n 50
```

常见原因：

| 现象 | 原因 | 处理 |
|---|---|---|
| 日志停在 `pwsh …` | PowerShell 桥没起来 | `pwsh -v` 检查；或杀残留 `pwsh` 进程 |
| `EADDRINUSE` | 端口被占 | `winmcp-ctl start --port-base 18900` |
| `REMOTE_BIND_REQUIRES_TOKEN` | 绑了非回环但没给 token | `env set WIN_MCP_HTTP_ALLOW_REMOTE=1` + `token --rotate` |
| 什么都没有 | 进程刚起就崩 | `node packages/servers/dist/<server>/bin.js` 前台跑一次看报错 |

### 9.2 `state=dead`

`state.json` 里的 pid 已不存在（被任务管理器杀了 / 机器重启过）。
`stop` 会自愈清理；直接 `start` 也行（会覆盖记录）。

### 9.3 端口被占

```bash
netstat -ano | findstr :18731        # 看谁占了
winmcp-ctl start --port-base 18900   # 或者换一段
```

注意：换了 `--port-base` 后，客户端里配的 URL 也要跟着改（`winmcp-ctl url` 会按新基算）。

### 9.4 `update` 请求失败

先确认代理：

```bash
set HTTPS_PROXY=http://127.0.0.1:2080
```

或者直接看 `https://github.com/athronix/win-mcp-server/releases`。
GitHub API 对未认证请求限流 60 次/小时，403 时等一会儿。

### 9.5 自启没生效

```bash
schtasks /Query /TN WinMcpServers /V /FO LIST   # 看任务状态
winmcp-ctl logs system -n 30                     # 看自启时有没有起来
```

计划任务默认在**用户登录后**触发；如果机器只用远程桌面/无人值守，考虑改成 `ONSTART`（需要管理员）。

### 9.6 清空重来

```bash
winmcp-ctl stop
winmcp-ctl uninstall --purge     # 连 ~/.win-mcp 一起删
winmcp-ctl install
```

---

## 十、和客户端的关系（别搞混）

```
┌──────────────────┐        stdio（客户端拉起进程）        ┌─────────────────┐
│ WorkBuddy /      │ ─────────────────────────────────────▶ │ node bin.js     │
│ Claude Desktop   │                                         │ （6 个进程之一） │
└──────────────────┘                                         └─────────────────┘

┌──────────────────┐        HTTP（ctl 常驻，多客户端共享）    ┌─────────────────┐
│ 任意 MCP 客户端   │ ─────────────────────────────────────▶ │ winmcp-ctl start │
│ （含远程）        │   http://host:port/mcp + Bearer token   │ 6 个后台进程     │
└──────────────────┘                                         └─────────────────┘
```

- **stdio 模式**：`ctl` 不参与。客户端配置里写 `node <项目>/packages/servers/dist/<server>/bin.js`
- **HTTP 模式**：`ctl` 负责起停与端口；客户端只需 URL + token（`winmcp-ctl url --with-token` 直接给）
- 同一台机器上两种模式**可以并存**（互不影响：stdio 用管道，HTTP 用端口）

细节见 `docs/products/mcp-feature-list.md` §2（三层引导）与 §3（传输模式）。

---

## 十一、命令速查

| 命令 | 作用 |
|---|---|
| `install` | 检查前置 + 构建 + 生成 `.env` |
| `install --autostart` | 再加开机自启 |
| `uninstall` | 停进程 + 去自启（保留数据） |
| `uninstall --purge` | 连 `~/.win-mcp` 一起删 |
| `start [server...]` | 后台启动（默认全起） |
| `stop [server...]` | 停止 |
| `restart [server...]` | 重启（改配置后必用） |
| `status [--json]` | 进程/端口/health/审计 |
| `logs <server> [-n N] [-f]` | 看日志 |
| `token [--mask\|--rotate]` | 查看/轮换 bearer token |
| `env list\|get\|set` | 读写 `.env` |
| `url [--with-token]` | 端点地址 / 客户端片段 |
| `update [--json]` | 查 GitHub 最新版本（只查不装） |
| `help` / `version` | 帮助 / 版本 |