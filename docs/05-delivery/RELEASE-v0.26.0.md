# RELEASE v0.26.0

> Phase 7 交付 · 2026-12-02
> 本版做掉 IP-1（P0，skills 的协议出口）与 IP-4（eval 内容护栏）。
> 一句话：**Agent 现在能通过 MCP 协议发现"该怎么做、不该怎么做"了。**

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.26.0` |
| 上一版 | `0.25.0`（review & proposal） |
| Git tag | `v0.26.0` |
| 包版本 | `win-mcp-servers@0.26.0` / `@win-mcp/core@0.26.0` / `@win-mcp/servers@0.26.0` |
| 变更类型 | feat（新增 resources/prompts 暴露面 + eval 护栏） |

## 二、CL-035：skills 以 MCP prompts / resources 暴露（IP-1）

同一份 `SKILL.md` 现在同时对客户端暴露三种形态，**都不手写**：

| 形态 | 地址 | 内容 |
|---|---|---|
| resource | `win-mcp://skills/<server>` | 手册全文（markdown） |
| resource | `win-mcp://capabilities` | 能力清单 JSON（id/risk/destructive/domain） |
| prompt | `<server>-sop-<n>` | 手册里每个 `### ` 小节 → 可调用模板，带 `target` 参数 |

启动日志会明说：

```
[win-mcp-system] skills 暴露：2 个 resource / 3 个 prompt
```

找不到 skills 目录时只挂能力清单，**tools 完全不受影响**。

## 三、CL-036：eval 内容护栏（IP-4）

`browser.cdp.eval` 早已是 L3（review 里说 L2 是误判，本版已纠正）。真正缺的是内容校验：

新增 7 类敏感 API 拦截（cookie / storage / network / dynamic-code / dynamic-import /
credentials / form-dump），命中即 `POLICY_DENIED` 并指出类别与片段，需 `allowSensitive: true` 放行。
返回值超 8KB 截断。

**不误伤**：`document.title`、`innerText`、`querySelectorAll("a").length`、变量名 `fetchCount` 全部放行。

## 四、质量门禁（发版前实测）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm test` | **424 passed / 33 files**（+19：skills-surface 11 + eval-guard 8） |
| `verify:docs` | 45/45 |
| `verify:index` | 10/10 |
| `verify:skills` | 4/4 |
| headless 冒烟 | 12/12 · 6/6 · 20/20 · 14/14 · 32/32 · **8/8（新增 smoke:skills）** |
| GUI 冒烟 | 18/18 · 12/12 · 19/19 · 16/16 · 12/12 |

## 五、升级注意

1. **新增 resources / prompts**：`resources/list` 会多出 2 项，`prompts/list` 多出 3~4 项。
   只实现 tools 的客户端不受影响。
2. **`/health` 多了两个字段**：`resources` / `prompts` 计数。
3. **eval 行为变了**：以前随便写，现在命中敏感 API 会被拒；需要时传 `allowSensitive: true`。
4. **skills 目录依赖运行时位置**：从入口脚本向上找 6 层内的 `skills/`。
   用打包产物部署时如果 skills 不在附近，只会少掉手册（tools 正常），且日志会说明。

## 六、下一步

剩余 backlog（IP-2 能力层冒烟 / IP-3 桥并发 / IP-5 CI / IP-6~10）见
`docs/03-verification/IMPROVEMENT-PROPOSALS-v0.25.0.md`。
本版完成后，**P0 已清零**，剩余为 P1-P3 工程债。

## 七、发版清单

- [x] CL-035 / CL-036 记录
- [x] 新增 `transport/skills.ts`、`browser/eval-guard.ts`
- [x] 新增 `smoke-skills.mjs`（8 项）并进 `check`
- [x] 5 大索引同步 + `.dev/README.md`
- [x] 版本号：`package.json` ×3 + `bin.ts` + 4 个索引头部
- [x] 原子提交：`feat(CL-035/036): skills 协议出口 + eval 内容护栏 (v0.26.0)`
- [x] tag `v0.26.0`
- [x] 推送 GitHub + Gitee（含 tag）