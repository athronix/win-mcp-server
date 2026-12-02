# 项目开发状态

> 版本：v0.24.0 · 更新：2026-12-01 · 当前 CL：无（CL-033 已完成）

## 总体进度

| 阶段 | 状态 | 说明 |
|---|---|---|
| Phase 1 调研 | ✅ | PROJECT-OVERVIEW、CONTEXT-ANALYSIS-cl002、CONTEXT-ANALYSIS-cl029 |
| Phase 2 设计 | ✅ | core / bridge 技术方案、两份测试方案 |
| Phase 3 实现 | ✅ | 底座 13 模块 + 网关 + PS 桥 + 6 个业务 server（73 项能力） |
| Phase 4 验证 | ✅ | **405 测试 / 31 文件** + 5 类 headless 冒烟 + 5 类真机 GUI 冒烟 |
| Phase 5 迭代 | ✅ | CL-001..CL-033 共 33 个变更，问题均在 CL 内闭环 |
| Phase 6 配套 | ✅ | 部署/用户指南 + 6 个 Skill + 客户端接入包 |
| Phase 7 交付 | ✅ | 6 索引同步 + 原子提交 + 版本级发版说明 |

## 里程碑

| 里程碑 | 内容 | 状态 |
|---|---|---|
| M0 | DDD 基线文档与六索引 | ✅ |
| M1 | contracts/registry/classify/policy | ✅ |
| M2 | approval/audit/guard/taskmgr | ✅ |
| M3 | MCP 网关 stdio + HTTP | ✅ |
| M4 | 单测全绿 + 冒烟 12/12 | ✅ |
| M5 | 配套文档 + 索引同步 + 提交 | ✅ |
| M6 | PowerShell 桥 + 真 AST（CL-002） | ✅ |
| M7 | win-system 第一个业务 server（CL-003） | ✅ |
| M8 | win-shell 双命令通道（CL-004） | ✅ |
| M9 | win-apps + win-resource（CL-005/006） | ✅ |
| M10 | win-desktop + win-browser（CL-007/008） | ✅ |
| M11 | 6 Skill bundle + 接入包（CL-009/010） | ✅ |
| M12 | win-desktop UIA + 键鼠 + 门控（CL-011） | ✅ |
| M13 | win-browser CDP 通道（CL-012） | ✅ |
| M14 | 计划与回滚（CL-013） | ✅ |
| M15 | 资源调优快照与回滚（CL-014） | ✅ |
| M16 | 等待机制 + 门控指示器（CL-015） | ✅ |
| M17 | attach / 服务调优 / 精确已装检测（CL-016） | ✅ |
| M18 | 跨请求 watch + 事件负结果归档（CL-017） | ✅ |
| M19 | 遮挡检查 / 批量动作 / 同源 iframe（CL-018） | ✅ |
| M20 | 跨站 iframe OOPIF（CL-019） | ✅ |
| M21 | UIA 原生事件（CL-020） | ✅ |
| M22 | 属性事件 / 跨 frame 遮挡 / 录制回放（CL-021~023） | ✅ |
| M23 | 嵌套 OOPIF + 浏览器文件上传下载（CL-024） | ✅ |
| M24 | 嵌套 iframe 遮挡传递 + hostCoveredAt（CL-025） | ✅ |
| M25 | 录制窗口切换 + IME 文本差分（CL-026） | ✅ |
| M26 | 上传内容校验 + 下载结果识别（CL-027/028） | ✅ |
| M27 | DDD 索引与文档规范化（CL-029） | ✅ |
| M28 | 录制删除语义 + 焦点读取/中文输入 + 上传扫描（CL-030~032） | ✅ |
| M29 | 索引自检自动化（CL-033，6 类 10 项进 check） | ✅ |

## 质量基线（当前）

| 指标 | 值 | 门禁命令 |
|---|---|---|
| 单元/集成测试 | **405 passed / 31 files / 0 skip** | `npm test` |
| 底座冒烟 | 12/12 | `npm run smoke` |
| 桥冒烟 | 6/6 | `npm run smoke:bridge` |
| CDP 冒烟 | 20/20 | `npm run smoke:cdp` |
| OOPIF 冒烟 | 14/14 | `npm run smoke:oopif` |
| 浏览器文件冒烟 | 30/30 | `npm run smoke:browser-fs` |
| 真机 GUI 冒烟 | desktop 18 / uia-events 12 / recorder 19 / plan 16 / tune 12 | `npm run check:gui` |
| 类型检查 | 0 error（strict + noUncheckedIndexedAccess） | `npm run typecheck` |
| 关键 API 文档一致性 | 45/45 | `npm run verify:docs` |
| 索引自检 | 10/10 | `npm run verify:index` |
| 核心模块覆盖率 | classify 93.5% · policy 96.9% · approval 92.2% · audit 96.8% · bridge 84.4% · guard 92.0% · taskmgr 100% | `npx vitest run --coverage` |

> headless 门禁（`npm run check`）= typecheck + 测试 + 5 类 headless 冒烟，任何时刻可跑、结果稳定。
> 真机 GUI 冒烟不在自动门禁内：会移动鼠标、依赖桌面安静，用户正在操作时结果会漂。

## Backlog（按优先级）

| 项 | 内容 | 优先级 | 类型 |
|---|---|---|---|
| BL-1 | 真机 IME 会话人工验证（候选窗 / 组字中间态；提交结果的链路已自动化覆盖） | P3 | 验证缺口 |
| ~~BL-4~~ | 索引自检自动化 —— **已完成（CL-033）** | — | 工程债 |
| BL-5 | 删除位置精确性（当前只按次数退格，光标跳到中间删除会删错位置） | P3 | 功能边界 |
| BL-6 | 上传压缩包递归扫描（只判最外层条目） | P3 | 功能边界 |

## 已知风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| runspace `Stop()` 不打断同步死循环 | 桥可能卡死 | Node 侧超时杀进程兜底（已实现） |
| 默认路径白名单不含 `D:\Users\**` | 写操作被 `pathAllowlist:miss` 拒绝 | 部署指南 4.1 要求显式加白 |
| 单进程审批状态 | 多实例不共享凭证 | 设计限定单进程网关 |
| 错误消息随系统语言 | 文案匹配不可靠 | 只依赖错误码，不匹配文案 |
| `runAsAdmin` 仅判级 | 尚未真正提权 | 需要提权时由用户在外部以管理员启动 |
| 门控把外部进程注入判成"用户夺回" | 脚本化冒烟/自动化易触发 `USER_CONTROL` | 注入后等 >900ms（`OWN_GRACE_MS`）再发门控能力；或走 `consentSeconds=0` |
| UIA 读属性遇无响应窗口会挂 | 采样/反查可能卡数百 ms | property 事件只读 eventArgs；采样串行且跳过重叠 tick |
| 遮挡只判宿主 iframe 矩形中心 | 部分遮挡（只露 1px）不报 | 已知边界，文档化在 CL-025 |
| 索引数字靠人工维护 | 易失真（本 CL 的动因） | BL-4：加自动化索引自检 |
| 差分录制依赖 UIA 能读到值 | 自绘控件/终端退化成按键回放 | 结果里 `textSource=keymap` 明示 |
| 录制删除只按次数退格 | 光标跳到中间删除时会删错位置 | CL-030 边界；BL-5 记录 |