# 测试验证报告 v0.25.0

> Phase 4 · 2026-12-02 · 执行人：CL-034 · 对应测试方案 `docs/02-design/TEST-PLAN-v0.25.0.md`
>
> ⚠ **本报告已被 `TEST-REPORT-v0.28.0.md` 取代**（405 → 439 测试，且 §6 的 10 条 IP 已全部实施）。
> 保留它是因为"当时的完整验证过程"本身是记录——尤其是那些后来被修掉的缺陷。
> 上一份基线：`TEST-REPORT-v0.21.0.md`（393 测试）

## 一、执行汇总

| 层 | 项 | 结果 |
|---|---|---|
| T1-T3 单元/集成 | 405 用例 / 31 文件 / 0 skip | ✅ 全绿 |
| T4 headless 冒烟 | 12 + 6 + 20 + 14 + 30 = 82 | ✅ 82/82 |
| T5 GUI 冒烟 | 18 + 12 + 19 + 16 + 12 = 77 | ✅ 77/77 |
| T6 一致性门禁 | docs 45/45 · index 待登记 · skills 4/4 | 见 §5 |
| 类型检查 | 0 error（strict + noUncheckedIndexedAccess） | ✅ |

明细：

| 冒烟 | 项数 | 结果 | 覆盖 |
|---|---|---|---|
| `smoke.mjs` | 12 | 12/12 | 分级 / 审批 / 审计链 / HTTP health |
| `smoke-bridge.mjs` | 6 | 6/6 | 真 pwsh + AST + gate 贯通 |
| `smoke-cdp.mjs` | 20 | 20/20 | 导航/快照/act/断言/tabs/eval |
| `smoke-oopif.mjs` | 14 | 14/14 | 跨站 iframe / 宿主遮挡 / force |
| `smoke-browser-fs.mjs` | 30 | 30/30 | 嵌套 OOPIF / 遮挡传递 / 上传校验 / 下载识别 |
| `smoke-desktop.mjs` | 18 | 18/18 | UIA 树 / ref / 门控 / wait / watch / batch |
| `smoke-uia-events.mjs` | 12 | 12/12 | 结构 / 焦点 / property 事件 |
| `smoke-recorder.mjs` | 19 | 19/19 | 录制→重放 + focus 步 + delete 步 + 中文/emoji |
| `smoke-plan.mjs` | 16 | 16/16 | winget 计划三分支 + 注册表备份回滚 |
| `smoke-tune.mjs` | 12 | 12/12 | 调优快照 / 应用 / 逆序回滚 |

**总计 564 次断言通过，0 失败。**

## 二、用例分布

| 域 | 文件 | 用例 |
|---|---|---|
| 治理链（registry/classify/policy/approval/audit/guard/taskmgr/gate/gateway） | 9 | 112 |
| 桥与计划（protocol/bridge/ast/plan） | 4 | 42 |
| 桌面域（gate/policy/indicator/uia-events/recorder） | 5 | 88 |
| 业务 server 能力层 | 8 | 80 |
| 浏览器（CDP/OOPIF/遮挡/上传/文件策略） | 5 | 83 |
| **合计** | **31** | **405** |

## 三、本次新增/修复的验证

| 项 | 说明 |
|---|---|
| `verify:skills`（新增） | 73 项能力全覆盖校验，S1-S4 全绿 |
| `verify:index`（CL-033） | 6 类 10 项；本次因新文档未登记而失败 → 登记后复跑通过（见 §5） |
| RR-18/RR-19（CL-031） | 中文 + emoji 直送后值完全一致；焦点元素带窗口归属 |
| RR-15~17（CL-030） | delete 步 + 真重放后等于 `abd` |

## 四、能力覆盖矩阵（73 项）

口径：能力 ID 是否在单测/冒烟里出现，**A** 有专属断言、**B** 仅同族间接覆盖、**C** 完全无覆盖。

- **A 档 59 项**：有针对性断言
- **B 档 14 项**：只有同族覆盖，明细如下
- **C 档 0 项**

| B 档能力 | 现有覆盖来源 | 缺口 |
|---|---|---|
| `system.process.list` | `smoke.mjs` 只验审批链，未验 `top/filter` 语义 | 分页/排序参数无断言 |
| `system.eventlog.query` | 无 | `level` 取值映射、条数上限 |
| `system.task.list` | 无 | 空结果 / filter 匹配 |
| `system.startup.list` | 无 | 注册表与启动文件夹两路合并 |
| `system.network.get` | 无 | 多网卡时结构 |
| `system.backup.list` | `smoke-plan` 间接用到 | 空列表结构 |
| `apps.app.launch` | 无 | 失败态（exe 不存在） |
| `browser.url.open` | 无 | 默认浏览器选择 |
| `browser.cdp.status` | `smoke-cdp` 调 runtime 而非能力层 | 能力层 schema |
| `browser.cdp.attach` | 同上 | attach 失败时的错误码 |
| `browser.cdp.batch` | 同上 | 中途失败是否停 |
| `browser.cdp.wait` | 同上 | 超时语义（返回 vs 抛） |
| `browser.cdp.screenshot` | 同上 | 全页 vs 视口 |
| `browser.cdp.tabs` | 同上 | 多 tab 顺序 / 空列表 |
| `browser.tab.close` | 同上 | 关当前 tab 后焦点归属 |

> 这 14 项不是"没人管"，而是**只测了内部实现、没测能力层**（IP-2）。
> 其中 5 个 `browser.cdp.*` 的风险更具体：schema 默认值、`effectState`、`warnings` 组装
> 在冒烟里完全没跑过。

## 五、一致性门禁

| 门禁 | 首次 | 登记后 | 说明 |
|---|---|---|---|
| `verify:docs` | 45/45 | 45/45 | API 文档-代码对齐 |
| `verify:index` | **8/10** | 10/10 | 首次失败：`scripts/verify-skills.mjs` 未登记 + 6 份新文档未登记 → 正是它的设计目的 |
| `verify:skills` | 3/4 → 4/4 | 4/4 | 首次失败：SOP 里用了 `cdp.eval` 等简称（未带域前缀）→ 已改为全名 |

**门禁在本次 review 中真实生效了三次**（索引 2 次、skills 1 次），这是它存在的意义。

## 六、发现的问题（详见 `IMPROVEMENT-PROPOSALS-v0.25.0.md`）

| 编号 | 级别 | 问题 | 状态 |
|---|---|---|---|
| IP-1 | **P0** | 初心的"skills 以 prompts/resources 提供"完全未实现 | ✅ 已修（CL-035） |
| IP-2 | P1 | 测试层次不统一：CDP 冒烟测 runtime 不测能力层 | ✅ 已修（CL-037） |
| IP-3 | P1 | PS 桥单 runspace 串行，长任务阻塞同 server 其他调用 | ✅ 已修（CL-038） |
| IP-4 | P1 | eval 风险等级（实为误判，早已 L3）；缺内容校验 | ✅ 已修（CL-036） |
| IP-5 | P1 | 无 CI，门禁全靠本地自觉 | ✅ 已修（CL-039） |
| IP-6 | P2 | 错误码粒度粗 | ✅ 已修（CL-040） |
| IP-7 | P2 | 审计链不落盘 | ✅ 已修（CL-040） |
| IP-8 | P2 | `verify:index` 的 I3 用 basename 匹配 | ✅ 已修（CL-039） |
| IP-9 | P3 | 测试用例编号域冲突 | ✅ 已修（CL-039） |
| IP-10 | P2 | skills 的 SOP 深度不足 | ✅ 已修（CL-040） |

**本次直接修复的**：
- skills 覆盖率 37/73 → **73/73**（表格按实现重新生成，修正了"不含 UIA"这类失效描述）
- `bridge/errors.ts` 补登记进文件索引（IP-8 的实例）

## 七、与上一基线对比

| 指标 | v0.21.0 | v0.25.0 | 变化 |
|---|---|---|---|
| 单元/集成 | 393 | 405 | +12（CL-030~032） |
| 能力数 | 72 | 73 | +1（`desktop.ui.focused`） |
| 门禁项 | 2（docs/index） | 3（+skills） | +1 |
| skills 覆盖 | 37/73 (51%) | 73/73 (100%) | +36 项 |
| 文档数 | 43 | 49 | +6（六类文档） |

## 八、结论

1. **代码质量稳定**：564 次断言全绿，无回归、无 flaky（GUI 冒烟在桌面干净时稳定）。
2. **最大风险不在代码，在"Agent 拿不到指引"**：IP-1 让 73 个工具的能力边界只存在于仓库文件里。
3. **测试的薄弱点是"能力层"而非"实现层"**：CDP 的 20 条冒烟证明了协议正确，但没证明
   能力定义的默认值/错误映射正确（IP-2）。
4. **门禁体系已验证有效**：本次三次拦截都是真实错误，不是误报。