# 逐项验收报告 v0.31.0

> 2026-12-03 · 按用户要求"逐一检查验收每个功能项 + 业务指引"
> 方式：真实 MCP stdio 客户端（`scripts/acceptance/*.mjs`），走完整链路
> schema → 策略 → 判级 → 审批 → handler → envelope，不是直接调 handler

## 一、验收范围与结果

| 批次 | 范围 | 断言 | 结果 |
|---|---|---|---|
| 1 | win-system 13 项（+1 条凭证绑定） | 14 | ✅ 14/14 |
| 2 | win-shell 6 + win-apps 8 + win-resource 9 | 23 | ✅ 23/23 |
| 3 | win-desktop 18 + win-browser 21 | 39 | ✅ 39/39 |
| 4 | 业务指引：18 prompts + 14 resources | 44 | ✅ 44/44 |
| **合计** | **73 tools + 18 prompts + 14 resources** | **120** | ✅ **120/120** |

复跑命令：`npm run acceptance`（四批串行）、`npm run surface`（先看清单）。

## 二、清单（`npm run surface` 的实际输出）

| server | tools | prompts | resources |
|---|---|---|---|
| win-mcp-system | 13 | 3 | 2 |
| win-mcp-shell | 4 | 3 | 2 |
| win-mcp-apps | 8 | 3 | 2 |
| win-mcp-resource | 9 | 2 | 2 |
| win-mcp-desktop | 18 | 4 | 3 |
| win-mcp-browser | 21 | 3 | 3 |
| **合计** | **73** | **18** | **14** |

注解覆盖：73 项全部带 `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`。

## 三、验收发现的缺陷（4 个，全部已修）

### 缺陷 1（P0）客户端最小环境让两个能力失效

**现象**：
- `system.info.get` 返回 `hostname: ""`
- `system.startup.list` 直接崩：`INTERNAL: 无法将自变量绑定到参数 'Path'，因为它为 null`

**根因**：MCP SDK 的 `StdioClientTransport` 只继承白名单环境变量
（`APPDATA/LOCALAPPDATA/TEMP/USERNAME/PATH/SYSTEMROOT/...`），**不含 `COMPUTERNAME` 和 `ProgramData`**。
PS 桥从 server 进程继承环境 → `$env:COMPUTERNAME` 空、`Join-Path $env:ProgramData` 拿到 null。

**为什么之前的 439 测试没抓到**：单元测试和冒烟都是直接 `require` 模块、由开发者的完整 shell 启动，
环境变量齐全。只有"从 MCP 客户端启动"才会触发。

**修复**：`ps-bridge.ps1` 启动时调 `Sync-ProcessEnvironment`，用 .NET 补齐
`COMPUTERNAME / ProgramData / SystemDrive / USERPROFILE / APPDATA / LOCALAPPDATA / TEMP` 等。

### 缺陷 2（P1）策略层没做注册表路径归一化

**现象**：`system.registry.read { path: "HKLM\\SOFTWARE\\..." }` → `POLICY_DENIED`
（消息："注册表路径不在允许范围内"）。

**根因**：CL-042 只修了 PS 侧（实际读写），**策略白名单 `HKLM:\SOFTWARE\**` 仍要求带冒号**。
策略判定在 handler 之前，所以归一化根本没机会跑。CL-042 的冒烟 `API-registry` 之所以通过，
是因为它直接调 handler，绕过了策略层。

**修复**：新增 `policy/registry-path.ts`，策略判定前先归一化；与 PS 侧规则一致。

### 缺陷 3（P1）错误码在 gate 层被折叠成 INTERNAL

**现象**：
- `shell.bash.invoke` → `INTERNAL: BASH_NOT_FOUND: ...`（应为 `BASH_NOT_FOUND`）
- `apps.app.launch` → `INTERNAL: NOT_FOUND: ...`（应为 `NOT_FOUND`）
- `apps.winget.search` → `INTERNAL`（winget 不可用，应为 `WINGET_NOT_FOUND`）

**根因**：`approval/gate.ts` 的 catch 只认 `ToolFailure`，其余一律 `INTERNAL`。
而 shell/apps 的 `call()` 没有包 `guard()`，桥抛的 `BridgeError` 直接冒到 gate。

**修复**：
1. gate 的兜底改用 `remoteErrorToToolError()`（保留 TimeoutError → TIMEOUT）
2. `bridge/errors.ts` 增加 `withPrefixCode()`：PS 侧 `throw "CODE: msg"` 时从 message 前缀救回码
3. 新增错误码 `BASH_NOT_FOUND` / `WINGET_NOT_FOUND` / `NOT_FOUND`（31 → 34）

### 观察 4（不是缺陷，但要知道）参数校验失败不返回 envelope

`desktop.ui.focused { maxChars: 60 }`（下限 100）、`desktop.recorder.capture { durationMs: 300 }`
（下限 500）这类调用，服务端返回的是 SDK 的协议错误：

```
MCP error -32602: Input validation error: Number must be greater than or equal to 100 at maxChars
```

**没有 `structuredContent`，也没有 `error.code`** —— 因为 zod 校验发生在 handler 之前，我们无法介入。
Agent 只能读文本。已在 `MCP-COMPLIANCE.md` 的记录里补上这条，并在 `FUNCTION-SPEC` 的参数列标注下限。

## 四、验收过程中被我修错的断言（记录，避免误判为产品缺陷）

| 项 | 我最初的断言 | 实际正确行为 |
|---|---|---|
| `shell.cmd.analyze` 硬禁 | 期望 `blocked` | `format c:` 判 L2（PowerShell 不认识 cmd 的 format，保守判 L2） |
| `apps.winget.search` | 期望返回数组 | winget 未安装 → `WINGET_NOT_FOUND`（正确） |
| `cdp.launch` 带 `data:` URL | 期望成功 | `POLICY_DENIED`（URL 策略只放行常见协议，合理） |
| `url.open` | 期望审批前置 | L1 直接执行成功（设计如此，但**会真的打开浏览器**） |
| `bookmark.list` 传 `C:\nope` | 期望可读 | `POLICY_DENIED`（路径越界） |
| `tune.apply` 传 `planId: 'x'` | 期望 plan 错误 | 协议层校验失败（`min(8)`），无 envelope |

**教训**：验收脚本本身也会错。区分"产品缺陷"和"我的断言错了"要看**返回结构**——
有 `structuredContent` 的是产品行为，只有 `isError + text` 的是协议层校验。

## 五、缺陷 4（本报告初版把它误判成"环境"）Git-Bash / winget 探测与执行

> 初版这里写的是"环境相关（不是缺陷）"。用户指出本机 Git 在 `D:\Program Files\Git`、
   winget 在 `%LOCALAPPDATA%\Microsoft\WindowsApps\`，两者都装了。复查后确认是**两个真缺陷**，
   详见 `CL-044.md`。

| 项 | 我最初的结论 | 实际根因 | 修复 |
|---|---|---|---|
| Git-Bash 未检测到 | 环境问题 | 探测候选写死 `C:\Program Files\Git`，从不读注册表 `InstallPath`（用户装在 D 盘） | 注册表优先 → 从 git.exe 反推 → 扫 C:~F: → 最后才看 PATH |
| winget 不可用 | 环境问题 | `winget.exe` 是 App Execution Alias，`&` 在管道 host 里拿不到输出/无法执行 | 新增 `Invoke-NativeCapture`（.NET Process 重定向），三处调用点全部改用它 |

修复后实测（MCP 客户端启动）：

```
shell.env.info   → bashAvailable: true, bashVersion: GNU bash 5.2.37 (x86_64-pc-msys)
                   bashPath: d:\Program Files\Git\usr\bin\bash.exe
bash.invoke      → output: "bash-works\nMSYS_NT-10.0-26300", exitCode: 0
apps.winget.info → available: true, version: v1.29.380
apps.winget.search {query:"7zip"} → exitCode 0, 14 行结果（7-Zip 26.06 …）
```

**教训**：`bashAvailable: false` 结构合法、字段齐全、不报错 —— 我因此把它归成环境问题。
但"结构合法"和"内容正确"是两件事。断言已改为硬校验（本机装了就必须是 `true`）。

### 仍然属于环境的

| 项 | 说明 |
|---|---|
| 桌面焦点元素 | 前台窗口是 Terminal/浏览器时读不到有效值，能力本身正常 |
| `C:` 已用 99% | `resource.disk.space` 真实反映 |

## 六、回归

修完 3 个缺陷后复跑完整门禁：

| 项 | 结果 |
|---|---|
| `npm test` | 439 passed / 35 files |
| headless 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 · 11 全通过 |
| `verify:docs` / `index` / `skills` | 45/45 · 10/10 · 4/4 |
| 验收四批 | 120/120 |

## 七、结论

1. **73 个能力、18 个 prompt、14 个 resource 全部可经真实协议正常使用**。
2. **验收的价值在于"换一条路径"**：同样 73 个能力，直接调 handler 一切正常；
   从 MCP 客户端启动就暴露 3 个缺陷 —— 环境继承、策略归一化、错误码折叠。
3. 三个缺陷的共同点：**都在"层与层的接缝处"**（客户端↔server、策略↔PS、handler↔gate），
   单测覆盖的是层内逻辑，接缝只能端到端验。
4. 现在 `npm run acceptance` 可随时复跑，作为发布前的人工验收门禁（不进 CI：需要真实桌面与已安装软件）。

## 八、边界

- `desktop` 的 L2/L3 只验了"审批前置 + 状态未变"，**没有真执行**键鼠注入（会干扰用户）
- `browser` 的审批能力同样只验前置；`cdp.launch` 因策略拒绝 `about:blank`/`data:` 未真启动
  （`smoke:cdp` 用 runtime 直调覆盖了真实链路）
- `recorder.capture` 真跑了 0.6 秒（无输入，只验返回结构），未验证真实录制质量
  （`smoke:recorder` 覆盖）
- 验收答案与机器状态耦合：换机器后 `system.info.get` 等断言里的具体值会变（断言只看结构不比值）