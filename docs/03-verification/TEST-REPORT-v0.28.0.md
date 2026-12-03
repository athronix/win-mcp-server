# 测试验证报告 v0.28.0

> Phase 4 · 2026-12-03 · 当前质量基线（取代 `TEST-REPORT-v0.25.0.md`）
> 测试方案见 `docs/02-design/TEST-PLAN-v0.25.0.md`，用例清单见 `docs/02-design/TEST-CASES.md`
> 本报告覆盖 v0.25.0 → v0.28.0 的全部变更（CL-035 ~ CL-041）

## 一、当前基线

| 层 | 项 | 结果 |
|---|---|---|
| T1-T3 单元/集成 | **439 用例 / 35 文件 / 0 skip** | ✅ 全绿 |
| T4 headless 冒烟 | 12 + 6 + 20 + 14 + 32 + 9 + 9 = **102** | ✅ 102/102 |
| T5 真机 GUI 冒烟 | 18 + 12 + 19 + 16 + 12 = **77** | ✅ 77/77 |
| T5b 桥分道真机 | 6 | ✅ 6/6 |
| T6 一致性门禁 | docs 45/45 · index 10/10 · skills 4/4 | ✅ |
| 类型检查 | 0 error（strict + `noUncheckedIndexedAccess`） | ✅ |

明细：

| 冒烟 | 项数 | 覆盖 |
|---|---|---|
| `smoke.mjs` | 12 | 分级 / 审批 / 审计链 / HTTP health |
| `smoke-bridge.mjs` | 6 | 真 AST + gate 贯通 |
| `smoke-cdp.mjs` | 20 | 导航/快照/act/tabs/eval |
| `smoke-oopif.mjs` | 14 | 跨站 iframe / 宿主遮挡 |
| `smoke-browser-fs.mjs` | 32 | 嵌套 OOPIF / 上传三闸 / 下载识别 / **eval 护栏** |
| `smoke-skills.mjs` | 9 | resources/prompts 走真实协议（**新增**） |
| `smoke-api.mjs` | 9 | 73 项元数据 + 23 个 L0 调用契约（**新增**） |
| `smoke-lanes.mjs` | 6 | 桥分道：懒启动 / 路由 / 并发（**新增**，真机） |
| GUI ×5 | 77 | desktop / uia-events / recorder / plan / tune |

## 二、相对 v0.25.0 的变化

| 指标 | v0.25.0 | v0.28.0 | 变化 |
|---|---|---|---|
| 单元/集成 | 405 | **439** | +34 |
| 测试文件 | 31 | 35 | +4（skills-surface / lane-router / audit-file / eval-guard） |
| headless 冒烟 | 82 | **102** | +20（skills 9 + api 9 + browser-fs +2） |
| 能力层覆盖 | 元数据 0 / 调用 0 | 元数据 **73** / 调用 **23** | IP-2 |
| 门禁 | 2 类 | 3 类（+skills） | — |
| 错误码 | 26 | 31 | +5 `FS_*` |

## 三、CL-035 ~ CL-041 的验证落点

| CL | 主题 | 验证手段 |
|---|---|---|
| CL-035 | skills 以 prompts/resources 暴露 | `skills-surface` 13 条 + `smoke:skills` 9 项 |
| CL-036 | eval 内容护栏 | `browser-eval-guard` 8 条 + `smoke-browser-fs` BF-31/32 |
| CL-037 | 能力层契约冒烟 | `smoke:api` 9 项（73 元数据 + 23 调用） |
| CL-038 | 桥分道 | `lane-router` 6 条 + `smoke:lanes` 6 项（真机） |
| CL-039 | 门禁精确化 / 编号统一 / CI | 索引负向验证 4/4 + 编号唯一性 430/430 |
| CL-040 | 错误码 / 审计落盘 / 手册 | `audit-file` 7 条 + 6 处断言更新 + `verify:skills` 纳入手册 |
| CL-041 | 文档同步（本次） | 只改文档，测试数字不变 |

## 四、门禁在本次系列中的实际拦截

| 时间 | 门禁 | 抓到什么 |
|---|---|---|
| CL-034 | verify:index I3/I6a | `verify-skills.mjs` 未登记 + 6 份新文档未登记 |
| CL-034 | verify:skills S2 | SOP 里 7 处工具简称（`cdp.eval` 等） |
| CL-035 | verify:index I2/I6 | 包升 0.26 但索引还是 0.25；CL-035 文档未登记 |
| CL-037 | verify:index I3 | 改了 lane 规则但没重建，冒烟跑旧 dist（LN-03 误报） |
| CL-040 | verify:skills S2 | 手册里的 `reportexe.pdf` 被当成工具 ID |
| CL-040 | 冒烟 | 5 处错误码断言仍用旧码（`POLICY_DENIED`） |

**这些不是"意外"，是门禁按设计工作。**

## 五、10 条 IP 的收尾状态

全部完成。逐条见 `IMPROVEMENT-PROPOSALS-v0.25.0.md` 的"实施状态"表。

## 六、剩余边界（不再作为待办）

| 项 | 说明 | 为什么不做 |
|---|---|---|
| 真机 IME 人工验证 | 候选窗 / 组字中间态 | 提交结果链路已自动化（中文 + emoji 冒烟）；候选窗交互必须人操作 |
| 录制删除的位置精确性 | 只按次数退格 | 要记录光标位置需读 `SelectionPattern`，多数控件不实现；收益低于成本 |
| 压缩包递归扫描 | 只判最外层条目 | 递归深度与耗时不可控；外层告警已能提示风险 |
| 6 server 合并为单进程 | 内存/启动开销 | 会让审批/门控状态共享，审计边界变模糊 |
| L2/L3 能力的参数映射端到端 | smoke:api 只验元数据 | 真调会写系统；需沙箱机 |

## 七、结论

1. **质量门禁稳定**：439 + 102 + 77 次断言全绿，无 flaky（GUI 在桌面干净时稳定）。
2. **能力层从 0 覆盖到 73 元数据 + 23 调用**，最大盲区已消。
3. **门禁体系在 6 个版本里拦下 6 次真错**，包括我自己写的错。
4. **没有待做工程债**；剩余 5 条都是明确取舍的边界，写在各自 CL 文档里。