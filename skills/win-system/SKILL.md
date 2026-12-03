---
name: win-system
description: Windows 系统操作（概览/服务/进程/事件日志/任务计划/注册表/启动项/网络/设置备份）。只读 L0 直放，写操作 L2 审批。
tags: [windows, system, mcp, services, registry]
triggers:
  - 系统信息 / 机器配置
  - 服务启动停止 / 进程结束
  - 注册表读写
  - 事件日志 / 蓝屏排查
  - 启动项 / 开机自启
  - 网络配置 / DNS
  - 系统设置备份与还原
requirements: [win-mcp-system]
risk: L0-L3
---

# win-system 场景手册

## 能力速查（13 项 · 按实现生成）

| 工具 | 风险 | 说明 |
|---|---|---|
| `system.info.get` | L0 | 读取 OS 版本、CPU、内存、机型、运行时长与当前会话是否提权（只读 L0）。 |
| `system.service.list` | L0 | 列出 Windows 服务（名称/显示名/状态/启动类型），支持按名称模糊过滤（只读 L0）。 |
| `system.service.control` | L2 | 启动/停止/重启服务（L2，需人工审批）。 |
| `system.process.list` | L0 | 按 CPU 时间倒序列出进程（PID/名称/内存/线程/路径），支持名称过滤（只读 L0）。 |
| `system.process.terminate` | L2 | 结束指定进程（L2，需审批）。 |
| `system.eventlog.query` | L0 | 读取事件日志（只读 L0）。 |
| `system.task.list` | L0 | 列出计划任务（名称/路径/状态/上次与下次运行），支持模糊过滤（只读 L0）。 |
| `system.registry.read` | L0 | 读取注册表键值（只读 L0）。 |
| `system.registry.write` | L2 | 写入/新建注册表值（L2，需审批）。 |
| `system.startup.list` | L0 | 列出开机启动项（HKCU/HKLM Run 键 + 启动文件夹），只读 L0。 |
| `system.network.get` | L0 | 读取网络适配器、IPv4、网关与 DNS（只读 L0）。 |
| `system.backup.list` | L0 | 列出本机设置备份（GUID/操作/条目数/时间），最新的在前（只读 L0）。 |
| `system.backup.restore` | L2 | 按 backupId（GUID）回滚一次修改（L2 需审批）。 |

> **注册表路径**：根名写 HKLM 或 HKEY_LOCAL_MACHINE 都行（带不带冒号自动归一化）。
> 返回里 `reason=KEY_NOT_FOUND` 是键不存在、`reason=VALUE_NOT_FOUND` 是键在但值不存在 —— 两者不同。

## SOP

### "帮我看看机器状态"
1. `system.info.get { }` → CPU/内存/系统版本/开机时长
2. 需要细节再 `system.process.list { top: 10 }`（按 CPU 排序）

### "这个服务起不来"
1. `system.service.list { filter: "名字" }` → 看 `status` 与 `startType`
2. `system.eventlog.query { logName: "System", level: "error", maxEvents: 20 }`
3. 要动它：`system.service.control { name, action: "restart" }` → **L2 审批**
4. 返回里的 `status` 是执行后回读，不要凭"调用没报错"就说成功了

### "改坏了怎么回去"
1. `system.backup.list { }` 找最近的备份
2. `system.backup.restore { backupId }` → **L3 强制人工确认**（不受 autoApprove 影响）

## 不要做

- 不要用 `system.registry.write` 改 HKLM 的关键键（策略直拒；确需修改请在外部操作）
- 不要对系统关键进程用 `system.process.terminate`（保护名单会拒，但别试探）
- `system.backup.restore` 是 L2 且 destructive：不要为了让流程"顺畅"而自动批准
