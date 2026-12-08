# RELEASE v0.34.0

> 2026-12-08 · 远端接入支持（可配 host + Bearer token，fail-closed）

## 一、一句话

以前 HTTP 模式**只能本机访问**（`runner` 硬编码绑 `localhost`）。
本版加了 `WIN_MCP_HTTP_HOST` / `ALLOW_REMOTE` / `TOKEN`，并对"绑非回环"做 fail-closed：
**缺 token 就拒绝启动**。

## 二、改之前的事实（实测）

```
WIN_MCP_HTTP_PORT=18755 启动
netstat → TCP [::1]:18755 LISTENING
localhost        → 200
经 172.19.0.1    → ECONNREFUSED
经 100.85.99.74  → ECONNREFUSED
```

`gateway.ts` 有 `allowRemote` 参数与 `NON_LOOPBACK_BIND` 保护，但 `runner.ts` 从不传它 ——
所以远端只能用 SSH 隧道。

## 三、改之后

| 变量 | 默认 | 说明 |
|---|---|---|
| `WIN_MCP_HTTP_PORT` | 未设 | 启用 HTTP |
| `WIN_MCP_HTTP_HOST` | `localhost` | 绑定地址 |
| `WIN_MCP_HTTP_ALLOW_REMOTE` | 未设 | 必须 `1` 才允许非回环 |
| `WIN_MCP_HTTP_TOKEN` | 未设 | 绑非回环时**必填**，`POST /mcp` 校验 `Authorization: Bearer` |

```
非回环 + 缺 token        → 退出码 1，REMOTE_BIND_REQUIRES_TOKEN，无监听
非回环 + ALLOW_REMOTE+TOKEN → 监听 192.168.1.252:18771，无/错 token 401，正确 200
不设 HOST（默认）          → 仍监听 [::1]
```

`/health` 不校验 token（只返回计数，给探针用）。

## 四、三种远程方案

| 方案 | 安全性 | 适用 |
|---|---|---|
| **SSH 隧道**（推荐） | 高（隧道加密+认证，端口不外露） | 跨机器调试 |
| Tailscale + token | 中高（私有网 + token） | 固定设备长期接入 |
| 反代 + HTTPS | 高（TLS/鉴权在反代） | 域名/多用户 |

**直接绑 `0.0.0.0` 是最差选择** —— 无 TLS 时 token 会在链路上被看到。

## 四之二、顺带修：冒烟留僵尸浏览器

`check` 跑 CDP 冒烟时报 `DevToolsActivePort 未出现` —— 根因是 `launchBrowser` 用
`detached` 启动、profile 又是固定路径，脚本中途抛错时残留的 Edge 占着 profile。

修：**每次 launch 用独立 profile**（`browser-profiles/p-<ts>-<rand>`，保留最近 3 个）
+ 退出钩子尽力清理 + 冒烟收尾改 `taskkill /T /F`。连跑三次 oopif 均 14/14。

**用户可见影响**：`browser.cdp.launch` 不再复用同一个 profile 目录。
这符合它原本的语义（独立实例、无登录态）；要复用登录态请用 `cdp.attach`。
## 五、质量门禁

| 项 | 结果 |
|---|---|
| `npm test` | **442 passed**（+3：GWY-007/008/009） |
| headless 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 · 11 |
| `verify:docs` / `index` / `skills` | 45/45 · 10/10 · 4/4 |
| 远端三场景实测 | 全部符合预期 |

## 六、升级注意

1. **默认行为不变**：不设 `WIN_MCP_HTTP_HOST` 仍只绑回环
2. **绑非回环的启动方式变了**：以前不可能（会忽略），现在必须有 `ALLOW_REMOTE=1` + `TOKEN`，否则进程直接退出
3. **`/health` 仍无鉴权**：会泄露能力数量与桥状态
4. **token 是明文传输**：只在隧道/私有网场景有意义

## 七、没做的

**"远端改配置"没做。** 本版只做"远端连接"。可热加载的配置文件要先回答
"谁能改、改完谁审计、改策略本身要不要审批"—— 现在 `control.policy` 已经是 L3，
加配置文件会让同样的问题再来一次。详见 `CL-046.md` §八。

## 八、发版清单

- [x] `runner.ts` 透传 host / allowRemote / token + fail-closed
- [x] `gateway.ts` 加 `token` 选项与 401 分支（`/health` 除外）
- [x] `gateway.test.ts` +3 条（442）
- [x] `TEST-CASES.md` 重新生成（442）
- [x] `mcp-feature-list.md` §3.4 改写 + §3.5 远程接入
- [x] `DEPLOYMENT-GUIDE.md` 4.6 远程接入
- [x] 5 大索引同步 + 版本号
- [x] tag `v0.34.0` + 双远端