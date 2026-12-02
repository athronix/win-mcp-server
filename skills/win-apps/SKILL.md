---
name: win-apps
description: 软件管理（已安装清单、winget 查询/安装/卸载、计划式安装、启动应用）。安装/卸载走 L2 审批。
tags: [windows, apps, winget, mcp]
triggers:
  - 装了哪些软件 / 应用清单
  - 安装软件 / 卸载软件
  - winget
  - 启动应用
requirements: [win-mcp-apps]
risk: L0-L2
---

# win-apps 场景手册

## 能力速查（8 项 · 按实现生成）

| 工具 | 风险 | 说明 |
|---|---|---|
| `apps.list.installed` | L0 | 从注册表 Uninstall 键（HKLM 64/32 + HKCU）汇总已安装应用：名称/版本/发布者/安装日期/卸载命令（只读 L0）。 |
| `apps.winget.info` | L0 | 检查 winget 是否可用及版本（只读 L0）。 |
| `apps.winget.search` | L0 | 用 winget 搜索软件包（只读 L0，自动接受源协议）。 |
| `apps.winget.install` | L2 | winget 安装（L2，需审批）。 |
| `apps.winget.uninstall` | L2 | winget 卸载（L2，需审批）。 |
| `apps.app.launch` | L1 | 按命令名启动应用（L1）：先按 PATH 解析，再按现有文件路径解析。 |
| `apps.winget.plan` | L1 | 预览安装/卸载计划并返回 planId（L1，不做任何变更）。 |
| `apps.winget.apply` | L2 | 按 planId 执行 apps.winget.plan 生成的计划（L2 需审批）。 |

## SOP

### 装一个软件（计划式，推荐）
1. `apps.winget.search { query: "7zip" }` → 拿准确 package id
2. `apps.winget.plan { package: "7zip.7zip" }` → 三选一：
   - `blocked`：已装同版本 / 有冲突 → 别硬装
   - `no-changes`：无需动作
   - `ready`：拿到 `planId`
3. 用户确认后 `apps.winget.apply { planId }` → **L2 审批** → 回读版本

### 卸载
`apps.winget.uninstall { package }` → L2；卸载前先用 `apps.winget.info` 确认是哪个包

### 清单与启动
`apps.list.installed { }`（含注册表与 Store 应用）、`apps.app.launch { name }`

## 不要做

- 不要跳过 `plan` 直接 `install` —— plan 的 blocked 分支能提前拦住"装了也白装"
- 不要用 winget 装系统组件（.NET/VCRuntime 用系统更新通道更稳）
- `apps.app.launch` 只是启动，不保证窗口就绪；需要等窗口请用 `desktop.window.list` 轮询
