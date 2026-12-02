---
name: win-shell
description: PowerShell 与 Git-Bash 命令通道。动态 L0-L3 分级，L2+ 需审批，14 条硬禁命令直接拒绝。
tags: [windows, shell, powershell, bash, mcp]
triggers:
  - 执行命令 / 跑脚本
  - PowerShell / pwsh
  - bash / git-bash
  - 命令预检 / 风险确认
requirements: [win-mcp-shell]
risk: L0-L3
---

# win-shell 场景手册

## 能力速查（4 项 · 按实现生成）

| 工具 | 风险 | 说明 |
|---|---|---|
| `shell.env.info` | L0 | 返回 PowerShell 版本、是否提权、Git-Bash 路径与版本（只读 L0）。 |
| `shell.cmd.analyze` | L0 | 用官方 AST 预检 PowerShell 命令并返回分级（L0-L3）、语法错误（含行列）、解析出的命令与路径。 |
| `shell.cmd.invoke` | L1 |  |
| `shell.bash.invoke` | L1 |  |

## SOP

### 先预检，再执行
1. `shell.cmd.analyze { command }` → 拿到 `risk` 与 `reasons`（只读，L0）
2. 风险可接受再 `shell.cmd.invoke { command }`（按判级走审批）

### bash 场景
`shell.bash.invoke { command }` —— 走 Git-Bash，分级规则比 PowerShell 更保守
（管道、重定向、`$()` 都会被计入风险）。

### 环境探测
`shell.env.info { }` → pwsh 版本、Git-Bash 路径、PATH 摘要

## 不要做

- 不要用 base64 / `Invoke-Expression` 之类包装命令绕过判级（会被识别并拒绝，且是审计重点）
- 不要拼用户输入进命令字符串（没有转义保护，属于注入）
- `bash -lc` 会加载用户 profile，PATH 可能与你预期不同
