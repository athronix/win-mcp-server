# RELEASE v0.36.0

> 2026-12-08 · 运维命令套件 `winmcp-ctl`（12 个命令）+ `docs/deploy/deploy.md`

## 一、一句话

`winmcp-ctl` 管这套 MCP server 的装、启、停、看、升级、卸。
**不需要它也能用**——客户端走 stdio 时它不参与；需要它是为了 HTTP 常驻、开机自启、日志与 token 管理。

## 二、12 个命令

```bash
winmcp-ctl install [--autostart] [--skip-build] [--port-base N]
winmcp-ctl uninstall [--purge]
winmcp-ctl start [server...] [--port-base N]
winmcp-ctl stop [server...]
winmcp-ctl restart [server...]
winmcp-ctl status [--json]
winmcp-ctl logs [server] [-n 50] [-f]
winmcp-ctl token [--mask|--rotate]
winmcp-ctl env [list|get KEY [--show]|set KEY=VALUE]
winmcp-ctl url [--with-token]
winmcp-ctl update [--json]      # 查 GitHub release（404 回退 tags），只查不装
winmcp-ctl help | version
```

三种调用方式：`npm run ctl -- <cmd>` / `node bin/winmcp-ctl.mjs <cmd>` / `npm link` 后 `winmcp-ctl <cmd>`。

## 三、关键设计

| 决策 | 理由 |
|---|---|
| **只管 HTTP 常驻** | stdio 由客户端拉进程，ctl 去管会互相打架 |
| 数据放 `~/.win-mcp/` | 与 CL-047 的 `.env` 查找路径对齐，客户端从任意 cwd 都能读到 ctl 生成的配置 |
| 端口 = `base + 序号` | 6 个 server 各占一个：18731…18736；`--port-base` 整体平移 |
| 复用 CL-046 fail-closed | 绑非回环但缺 `ALLOW_REMOTE`/`TOKEN` → `start` 直接拒绝 |
| `update` 只查不装 | `git pull` + `npm install` 会动工作区，失败信息难懂；人自己决定 |
| `update` 404 回退 tags | 本项目一直用 tag 发版，只查 release 会永远 404 |

## 四、实测

```
install --skip-build  → 前置 ok、配置 6 个键写入
start system          → pid 81536, http://localhost:18731/mcp
status                → running / caps 13 / audit ok
logs system -n 4      → [win-mcp-system] HTTP ready: ...
token --mask          → 829e…ff04（64 字符）
url                   → 6 个端点 + 状态
update                → 远端最新 0.36.0，✓ 已是最新（走 tag 回退）
stop / restart / stop all / uninstall  → 全部符合预期
```

测试后已清理 `~/.win-mcp/`。

## 五、新增文件

| 文件 | 说明 |
|---|---|
| `bin/winmcp-ctl.mjs` | 入口 + 12 命令路由（~700 行，零依赖） |
| `bin/ctl-shared.mjs` | 路径/状态/日志/`.env` 读写/进程（~230 行） |
| `docs/deploy/deploy.md` | 部署与运维手册（命令参考、两种模式、排障、速查表） |
| `package.json` | `bin` 字段 + `scripts.ctl` |

## 六、质量门禁

| 项 | 结果 |
|---|---|
| 12 命令真机实测 | 全部通过（含 fail-closed、幂等 start、死进程自愈、tag 回退） |
| `verify:index` | 10/10 |
| `npm test` | 451（未改动 server 代码） |
| 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 · 11（不受影响） |

## 七、升级注意

1. **`install` 会写 `~/.win-mcp/.env`**：已有则不覆盖；token/审计密钥只在首次生成
2. **端口语义变了**：以前 `WIN_MCP_HTTP_PORT` 是"单 server 的端口"，现在当作**基值**，
   6 个 server 依次 `+0…+5`
3. **自启是计划任务**（`WinMcpServers`，"登录时"触发），不是 Windows 服务
4. **`schtasks` 可能被安全软件拦**：此时自启注册会打 `!` 提示并给手动命令，其他功能不受影响

## 八、发版清单

- [x] `bin/winmcp-ctl.mjs` + `bin/ctl-shared.mjs`
- [x] `package.json`：`bin` + `scripts.ctl`
- [x] `docs/deploy/deploy.md`
- [x] `CL-048.md` + 本发版说明
- [x] 5 大索引同步（新增 `bin/`、`docs/deploy/` 登记）+ 版本号
- [x] 12 命令真机实测
- [x] tag `v0.36.0` + 双远端