---
name: win-resource
description: 资源与存储（CPU/内存/磁盘指标、清理分析与执行、调优目录/快照/回滚）。
tags: [windows, resource, disk, cleanup, performance, mcp]
triggers:
  - 磁盘满了 / 空间不足
  - CPU 高 / 内存高
  - 清理垃圾 / 临时文件
  - 性能调优 / 回滚
requirements: [win-mcp-resource]
risk: L0-L2
---

# win-resource 场景手册

## 能力速查（9 项 · 按实现生成）

| 工具 | 风险 | 说明 |
|---|---|---|
| `resource.metrics.get` | L0 | 采样 CPU 使用率、内存总量/可用/使用率、进程数、GPU 名称与驱动版本（只读 L0）。 |
| `resource.disk.space` | L0 | 列出各卷的容量/可用空间/使用率/健康状态（只读 L0）。 |
| `resource.cleanup.analyze` | L0 | 统计用户 TEMP 与系统 TEMP 的占用大小与文件数（只读 L0，不删除）。 |
| `resource.cleanup.execute` | L2 | 删除当前用户 TEMP 目录下的文件（L2，需审批）。 |
| `resource.tune.catalog` | L0 | 列出可用调优项（key/说明/是否需要管理员/当前值/本会话是否可应用），只读 L0。 |
| `resource.tune.plan` | L1 | 为选中的 key 建立快照并返回 planId（L1）。 |
| `resource.tune.apply` | L2 | 按 planId 应用调优（L2 需审批）。 |
| `resource.tune.rollback` | L2 | 按 snapshotId 逆序回滚一次调优（L2 需审批）。 |
| `resource.tune.snapshots` | L0 | 列出调优快照（GUID/操作/条目数/时间）与"首次基线"快照（latest，只在第一次生成时写入），只读 L0。 |

## SOP

### "C 盘满了"
1. `resource.disk.space { }` → 各卷可用空间
2. `resource.cleanup.analyze { }` → 按目录聚合的可回收量（**只读**）
3. 让用户勾选要清的项 → `resource.cleanup.execute { targets: [...] }` → L2

### 调优（可回滚）
1. `resource.tune.catalog { }` → 声明式调优项（服务启动类型、视觉效果等）
2. `resource.tune.plan { items: [...] }` → planId + 每项的影响
3. `resource.tune.apply { planId }` → L2（自动先做快照）
4. 出问题：`resource.tune.rollback { snapshotId }`（**逆序**撤销）

## 不要做

- 不要跳过 analyze 直接 execute（等于盲删）
- `resource.cleanup.execute` 只删你明确列出的 targets，不要"顺手清一下下载目录"
- 回滚必须用对应快照；跨快照回滚会打架
