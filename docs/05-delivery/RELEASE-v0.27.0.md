# RELEASE v0.27.0

> Phase 7 交付 · 2026-12-02
> 本版做掉 IP-2（能力层契约冒烟）与 IP-3（桥分道）。至此 **IP-1..IP-4 全部落地**。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.27.0` |
| 上一版 | `0.26.0`（skills 协议出口 + eval 护栏） |
| Git tag | `v0.27.0` |
| 包版本 | `win-mcp-servers@0.27.0` / `@win-mcp/core@0.27.0` / `@win-mcp/servers@0.27.0` |
| 变更类型 | feat（新增冒烟 + 桥分道路由） |

## 二、CL-037：能力层契约冒烟（IP-2）

新增 `scripts/smoke-api.mjs`（9 项，进 `check`）：

| 半 | 覆盖 | 断言 |
|---|---|---|
| 元数据契约 | **73 项** | 三段式 ID / 前缀与目录一致 / risk 合法 / L2-L3 必 destructive / name+description 非空 / handler 与 schema 存在 / ID 唯一 |
| 调用契约 | **23 个 L0 能力** | 返回必须带 `data`；失败码必须在白名单（出现 `UNKNOWN`/`INTERNAL` 即失败） |

L2/L3 不真调（会写系统），只验元数据 —— 这个取舍写进了 TEST-PLAN，避免"以为全测了"。

**覆盖变化**：能力层此前是 0 项覆盖，现在元数据 73/73、调用 23 项。

## 三、CL-038：桥分道（IP-3）

`ps-bridge.ps1` 是单 runspace 串行 —— desktop server 里一个慢 UIA 查询会堵住窗口查询。
新增 `BridgeLaneRouter`：

```
desktop server
  ├─ main：窗口枚举 / 截图 / 剪贴板 / 门控（快）
  └─ uia ：Get-Ui* / Invoke-Ui* / Find-Ui* / Wait-Ui* / Set-Ui* / Send-*（慢，直接操纵界面）
```

- 按**函数名**路由（调用形态统一是 `call('module', { function, args })`）
- **懒启动**：只有真用到 UIA 才付第二个进程的代价
- 不做队列/优先级（会让返回顺序不可预测，排障更难）
- 只有 desktop 启用；其他 server 保持单桥（收益不抵复杂度）

`desktop/bin.ts` 只加了一行 `lanes: { laneOf: desktopLaneOf }`。

## 四、质量门禁（发版前实测）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm test` | **430 passed / 34 files**（+6） |
| `verify:docs` | 45/45 |
| `verify:index` | 10/10 |
| `verify:skills` | 4/4 |
| headless 冒烟 | 12/12 · 6/6 · 20/20 · 14/14 · 32/32 · 8/8 · **9/9（新增 api）** |
| 新增 `smoke:lanes` | 6/6（真机，未进 check —— 依赖桌面窗口） |
| GUI 冒烟 | 18/18 · 12/12 · 19/19 · 16/16 · 12/12 |

## 五、升级注意

1. **desktop server 会多一个进程**：第一次用 UIA 能力时起第二个 PowerShell（~80MB），
   之后常驻。不想付这个代价可以改 `bin.ts` 去掉 `lanes`（功能不变，只是回到串行）。
2. **`/health` 的 `bridge` 多带 `lanes`**：数组形式，每项 `{lane, running, pending, restarts}`。
3. **分道模式不能与桥判级同用**：desktop 本来不用 AST 判级，若有人给它加
   `useBridgeClassifier` 会直接退出并报"配置错误"。
4. **`npm run smoke:api` 需要能起 PowerShell**：它真会调用 23 个只读能力。

## 六、IP 进度

| 编号 | 状态 |
|---|---|
| IP-1 skills 协议出口 | ✅ v0.26.0 |
| IP-2 能力层冒烟 | ✅ 本版 |
| IP-3 桥分道 | ✅ 本版 |
| IP-4 eval 内容护栏 | ✅ v0.26.0 |
| IP-5 CI | 待做（0.5 天） |
| IP-6~10 | 待做（错误码细分 / 审计落盘 / index I3 / 用例编号 / SOP 深度） |

## 七、发版清单

- [x] CL-037-038 记录
- [x] 新增 `bridge/lane-router.ts` + `lane-router.test.ts`（6 条）
- [x] 新增 `smoke-api.mjs`（9 项，进 check）+ `smoke-lanes.mjs`（6 项，真机）
- [x] runner 支持 `lanes`；desktop 启用；`/health` 带 lane 状态
- [x] 5 大索引同步
- [x] 版本号：`package.json` ×3 + `bin.ts` + 4 个索引头部
- [x] 原子提交：`feat(CL-037/038): 能力层契约冒烟 + 桥分道 (v0.27.0)`
- [x] tag `v0.27.0`
- [x] 推送 GitHub + Gitee（含 tag）