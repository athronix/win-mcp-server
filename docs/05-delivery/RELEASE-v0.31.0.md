# RELEASE v0.31.0

> Phase 7 交付 · 2026-12-03
> 本版做了**逐项验收**：73 个 tools + 18 个 prompts + 14 个 resources，
> 全部走真实 MCP 协议。抓到并修掉 3 个"接缝"缺陷。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.31.0` |
| 上一版 | `0.30.0`（mcp-builder 规范自查） |
| Git tag | `v0.31.0` |
| 变更类型 | fix（3 个接缝缺陷）+ test（验收套件） |

## 二、验收结果

| 批次 | 范围 | 断言 | 结果 |
|---|---|---|---|
| 1 | win-system 13 项 | 14 | ✅ |
| 2 | shell 4 + apps 8 + resource 9 | 23 | ✅ |
| 3 | desktop 18 + browser 21 | 39 | ✅ |
| 4 | 18 prompts + 14 resources | 44 | ✅ |
| **合计** | **73 + 18 + 14** | **120** | ✅ **120/120** |

复跑：`npm run surface`（清单）、`npm run acceptance`（四批）。

## 三、修掉的三个缺陷（都在层与层的接缝）

### 1（P0）客户端最小环境 → 两个能力失效

`system.info.get` 的 `hostname` 为空、`system.startup.list` 直接崩（`Join-Path $env:ProgramData` 拿到 null）。

MCP SDK 只继承白名单环境变量，**不含 `COMPUTERNAME` / `ProgramData`**。439 个测试和 102 条冒烟全绿，
因为它们由开发者的完整 shell 启动 —— 这类缺陷只有"从 MCP 客户端启动"才暴露。

修：PS 桥启动时用 .NET 补齐缺失变量（`Sync-ProcessEnvironment`）。

### 2（P1）策略层没归一化注册表路径

`registry.read { path: "HKLM\SOFTWARE\..." }` → `POLICY_DENIED`。CL-042 只修了 PS 侧，
策略白名单仍要求带冒号，而策略判定在 handler 之前。

修：新增 `policy/registry-path.ts`，策略判定前归一化。

### 3（P1）错误码被 gate 折叠成 INTERNAL

`BASH_NOT_FOUND` / `NOT_FOUND` / `WINGET_NOT_FOUND` 全变成 `INTERNAL` ——
调用方只能匹配中文文案。

修：gate 兜底改用 `remoteErrorToToolError()`；`bridge/errors.ts` 从 `"CODE: msg"` 前缀救回码；
新增 3 个码（31 → 34）。

## 四、质量门禁

| 门禁 | 结果 |
|---|---|
| `npm test` | 439 passed / 35 files |
| headless 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 · 11 全通过 |
| `verify:docs` / `index` / `skills` | 45/45 · 10/10 · 4/4 |
| 验收套件 | 120/120 |

## 五、升级注意

1. **错误码变多**：`BASH_NOT_FOUND` / `WINGET_NOT_FOUND` / `NOT_FOUND`。以前这些场景返回 `INTERNAL`，
   按 `INTERNAL` 分支的调用方要更新。
2. **注册表路径现在四种写法都认**（`HKLM` / `HKLM:` / `HKEY_LOCAL_MACHINE` / `HKEY_LOCAL_MACHINE:`），
   策略层和 PS 层一致。
3. **PS 子进程的环境不再依赖客户端**：`COMPUTERNAME` 等由桥自己补齐。
4. **参数校验失败仍是协议错误**（无 envelope）：这是 SDK 行为，`FUNCTION-SPEC` 已标注参数下限。

## 六、环境相关（不是缺陷）

本机：Git-Bash 未检测到（`shell.bash.invoke` 返回 `BASH_NOT_FOUND`，`shell.cmd.invoke` 正常）；
winget 未安装（装卸类返回 `WINGET_NOT_FOUND`，`apps.list.installed` 正常）。
验收断言已按"正确报告不可用"处理，换机器后需重新标定。

## 七、发版清单

- [x] `Sync-ProcessEnvironment`（ps-bridge）
- [x] `policy/registry-path.ts` + engine 接入
- [x] gate 兜底改 `remoteErrorToToolError` + `withPrefixCode`
- [x] 3 个新错误码 + `FUNCTION-SPEC` 更新
- [x] 验收套件 4 个脚本 + `list-surface.mjs` + npm 入口
- [x] `ACCEPTANCE-REPORT-v0.31.0.md` + `CL-043.md`
- [x] 5 大索引同步
- [x] 版本号：3 个 `package.json` + 6 个 `bin.ts` + 4 个索引头部
- [x] tag `v0.31.0` + 双远端