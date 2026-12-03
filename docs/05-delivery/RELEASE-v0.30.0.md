# RELEASE v0.30.0

> Phase 7 交付 · 2026-12-03
> 本版按 `mcp-builder` 规范做了一次系统性自查：12 条符合、3 条有意不采纳、修补 1 个 P1 可用性缺陷，
> 并补上唯一完全缺失的 Phase 4（评测）。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.30.0` |
| 上一版 | `0.29.0`（文档债清偿） |
| Git tag | `v0.30.0` |
| 变更类型 | fix（注册表路径）+ feat（评测）+ docs（合规对照） |

## 二、修复：注册表路径写法（P1）

```ts
registry.read({ path: 'HKLM\\SOFTWARE\\...', name: 'ProductName' })        // 修复前 exists:false
registry.read({ path: 'HKEY_LOCAL_MACHINE\\SOFTWARE\\...', ... })          // 修复前 exists:false
```

Agent 自然会写这两种形式，结果都**静默返回 `exists:false`** —— 它不报错、字段齐全，
但会让 Agent 得出"注册表键不存在"的错误结论。测试也抓不到（结构合法）。

修复后四种根名写法（`HKLM` / `HKLM:` / `HKEY_LOCAL_MACHINE` / `HKEY_LOCAL_MACHINE:`）全部归一化，
并把失败原因区分成：

| 返回 | 含义 |
|---|---|
| `reason=KEY_NOT_FOUND` | 键不存在 |
| `reason=VALUE_NOT_FOUND` | 键存在，值不存在 |

## 三、新增：能力评测（Phase 4）

`evaluations/win-mcp-system.xml`，10 题只读评测，答案逐条实测：

| 类型 | 例子 |
|---|---|
| 硬件事实 | 制造商与型号（`LENOVO 21JKA01KCD`） |
| 跨结果计算 | 逻辑核 − 物理核（`20 − 14 = 6`）、两卷使用率比较 |
| 概念映射 | "负责 Windows 更新的服务" → `wuauserv` → `Windows 更新` |
| 歧义陷阱 | Git 版本（结果集里同时有 GitHub CLI） |
| 资源发现 | 能力清单里 destructive 数量（`4`） |
| 手册理解 | SOP 小节数（`3`）、"不要做"条数（`3`） |

刻意避开会变的量（进程数、剩余空间、事件条数），保证可重复。

## 四、对照结论

15 条核心规范：**12 条符合**（含四项 annotations 52/52 齐全、三段式命名比规范更严）、
**3 条有意不采纳**（`outputSchema` / Markdown 返回 / description 精简，理由见 `MCP-COMPLIANCE.md` §3）。

顺带修一处文档失实：`skills/win-system/SKILL.md` 说 `system.backup.restore` 是 L3，实际 **L2 + destructive**。

## 五、质量门禁

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm test` | 439 passed / 35 files |
| `smoke:api` | **11/11**（+2 注册表用例） |
| 其余 headless 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 全通过 |
| `verify:docs` / `index` / `skills` | 45/45 · 10/10 · 4/4 |

## 六、升级注意

1. **注册表路径写法放宽**：以前必须 `HKLM:\...`，现在四种都行。已有调用不受影响。
2. **新增 `reason` 字段**：`registry.read` 失败时会带 `reason`。按 `exists` 判断的调用方不受影响。
3. **评测文件与机器耦合**：`evaluations/win-mcp-system.xml` 的答案按当前开发机标定，换机器需重新核对。

## 七、发版清单

- [x] `ConvertTo-RegistryProviderPath` + 两种 `reason`
- [x] 能力描述与 `path` 参数说明更新
- [x] `smoke:api` 加 2 条（四种写法 / 两种 reason）
- [x] `evaluations/win-mcp-system.xml`（10 题）
- [x] `docs/02-design/MCP-COMPLIANCE.md`（逐条对照 + 不采纳理由）
- [x] skill 描述修正（backup.restore 风险等级）
- [x] 5 大索引同步
- [x] 版本号：3 个 `package.json` + 6 个 `bin.ts` + 4 个索引头部
- [x] tag `v0.30.0` + 双远端