# win-mcp-servers

Windows 系统 / 软件 / 浏览器 / 桌面 / 资源 / 命令通道 的 MCP server 套件。

**当前版本 v0.29.0：6 个业务 server 全部落地，共 73 项能力；skills 可经 MCP resources/prompts 发现，桌面调用走双道桥。**
本版做了**逐项验收**：73 个 tools + 18 个 prompts + 14 个 resources 全部走真实 MCP 协议（120 条断言），并修掉 4 个缺陷：
客户端最小环境致 `startup.list` 崩溃、策略层未归一化注册表路径、错误码被折叠成 `INTERNAL`、
Git-Bash / winget 探测与执行（本机明明装了却报不可用）。
发版说明见 `docs/05-delivery/RELEASE-v0.35.0.md`；功能清单见 `docs/products/mcp-feature-list.md`。

## 设计目标

让 AI Agent 安全地操作 Windows：默认只读、拒绝优先、写操作两阶段审批、全量审计、可回滚。

- **6 个对外 server + 1 个共享底座**（底座是库，不是第 7 个 server）
- 分级 **L0–L3** + 动态 AST 判级 → 决定"能不能执行 / 要不要审批 / 能否自动批准"
- **两阶段审批**：首次只登记 `approvalId`（系统状态不变），用户确认后同参数重发才执行
- 参数哈希绑定 + TTL + 一次性消费 → 防掉包、防重放
- HashChain 审计 + 参数脱敏 → 可追溯、可校验

设计来源：16 个开源项目的深度调研（见 `docs/01-investigation/PROJECT-OVERVIEW.md` 上游依据）。

## 快速开始

```bash
npm install
npm run build


# 运维：winmcp-ctl 管安装/启动/状态/日志/升级（见 docs/deploy/deploy.md）
npm run ctl -- help

# 配置：所有 WIN_MCP_* 变量放 .env（已 gitignore），不要散在系统环境变量里
cp .env.example .env
npm test                  # 451 条单元/集成测试（含真机 AST）
npm run verify:index      # 索引自检：版本一致 / 文件覆盖 / 测试条数 / 文档登记（10 项）
npm run verify:skills     # skills 自检：能力全覆盖 / 引用存在 / 分域完整 / 与 FUNCTION-SPEC 一致
npm run smoke             # 12 项分级/审批冒烟（真实 MCP 客户端）
npm run smoke:bridge      # 6 项 pwsh 桥 + AST
npm run smoke:desktop     # 18 项 UIA 语义树 / ref / 门控 / watch / batch
npm run smoke:cdp         # 20 项 CDP（headless，不联网）
npm run smoke:oopif       # 14 项跨站 iframe（headless，本地双栈 server）
npm run smoke:browser-fs  # 32 项嵌套 OOPIF + 上传校验 + 下载识别 + eval 护栏（headless）
npm run smoke:skills      # 8 项 resources/prompts 走真实协议（headless）
npm run smoke:api         # 11 项 73 能力元数据 + 23 个 L0 调用 + 注册表归一化（headless）
npm run surface           # 能力面清点（tools / prompts / resources）
npm run acceptance        # 逐项验收 120 断言（需真实桌面）
npm run smoke:lanes       # 6 项 桥分道（真机）
npm run smoke:uia-events  # 12 项 UIA 原生事件（真机，自己起关 notepad）
npm run smoke:plan        # 16 项 winget 计划 + 注册表备份回滚
npm run smoke:tune        # 12 项资源调优快照与回滚
npm run smoke:recorder    # 19 项录制 → 计划 → 重放 + 窗口/删除/中文文本（真机）

# 自动化检查分两档：
npm run check             # typecheck + 索引自检 + 单测 + 全部 headless 冒烟（任何时刻可跑，结果稳定）
npm run check:gui         # 真机 GUI 冒烟（会移动鼠标/依赖桌面状态，需相对干净的桌面）
```

跑一个演示 server（不执行任何真实系统写操作）：

```bash
node examples/demo-server.mjs               # stdio（内置保守 fallback 解析）
node examples/demo-server.mjs --ps          # stdio + 真 PowerShell AST
node examples/demo-server.mjs --http 8765   # HTTP + /health
```

**`--ps` 会启动常驻 pwsh 桥**（`ps/ps-bridge.ps1`），用于官方 AST 解析与受控执行；
桥启动失败会自动回退 fallback，并在 stderr 说明原因。

## 已实现的 server

| server | 入口（stdio） | 能力数 | 状态 |
|---|---|---|---|
| `win-system` | `node packages/servers/dist/system/bin.js` | 13 | ✅ v0.10.0（含备份回滚） |
| `win-shell` | `node packages/servers/dist/shell/bin.js` | 4 | ✅ v0.4.0 |
| `win-apps` | `node packages/servers/dist/apps/bin.js` | 8 | ✅ v0.10.0（plan/apply） |
| `win-resource` | `node packages/servers/dist/resource/bin.js` | 9 | ✅ v0.11.0（含调优回滚） |
| `win-desktop` | `node packages/servers/dist/desktop/bin.js` | 18 | ✅ v0.23.0（UIA + 键鼠 + 门控 + wait/watch/batch/events/录制回放 + 焦点元素读取） |
| `win-browser` | `node packages/servers/dist/browser/bin.js` | 21 | ✅ v0.21.0（书签 + CDP + 嵌套 OOPIF + 遮挡传递 + 上传内容校验 + 下载识别） |

system 能力：`system.info.get`、`service.list/control`、`process.list/terminate`、`eventlog.query`、`task.list`、`registry.read/write`、`startup.list`、`network.get`。
只读全部 L0 直放；服务控制/结束进程/写注册表为 L2，走审批；受保护进程与 HKLM 写由策略直拒。

## 架构

```
MCP Client (WorkBuddy / Claude Code / Cursor)
        │  stdio 或 streamable-HTTP（回环）
        ▼
┌──────────────────────────────────────────────┐
│ @win-mcp/core（单实例，6 server 共用）        │
│ contracts → registry → classify → policy     │
│   → approval（两阶段 + 三分支归一）           │
│   → audit（HashChain） / guard / taskmgr      │
│   → transport（MCP 网关）                     │
└──────────────────────────────────────────────┘
```

| 包/目录 | 说明 |
|---|---|
| `packages/core/src/contracts` | 风险等级、错误码、能力模型、统一 envelope |
| `packages/core/src/classify` | L0–L3 词表、14 条硬禁、AST 判级（可注入） |
| `packages/core/src/bridge` | PowerShell 常驻桥（NDJSON）、真 AST 解析、受控执行 |
| `packages/core/ps/ps-bridge.ps1` | 桥脚本：`ping/info/parse/invoke` |
| `packages/core/src/policy` | glob、默认红线、拒绝优先 7 步判定 |
| `packages/core/src/approval` | 参数哈希、审批表、防自我放权、8 步编排 |
| `packages/core/src/audit` | HashChain + 脱敏 + 校验 |
| `packages/core/src/guard` | `expect[]` 断言 + `effect_state` 账本 |
| `packages/core/src/transport` | `registerTool` 装饰、stdio/HTTP、`/health` |
| `packages/core/src/desktop` | 桌面门控（三档 + 租约 + 夺回）/ 同意框 / 琥珀指示器 / 控制表 / UIA 事件 / 录制裁剪 |
| `packages/core/src/plan` | planId 规范化指纹 + 一次性 + TTL + LRU |
| `packages/core/ps/` | 桥主循环、6 个能力模块、同意框、指示器、UIA 事件代理、录制代理 |
| `packages/servers/src/` | 6 个 server 的能力层（72 项）+ `shared`（guard / 错误映射 / 桥调用） |

## 安全模型（不可协商）

1. 硬禁命令、语法错误、预检不可用 → **进审批链之前** fail-closed
2. 黑名单/进程保护/风险封顶被拒 → 审批无法绕过
3. `autoApprove` 只跳过人工确认，不绕过任何红线，且默认关闭
4. 策略放权（`policyControl`）→ 强制 L3 审批，绕过 `autoApprove`
5. 审批凭证一次性、TTL 120s、与 `能力ID + 全部参数` 哈希绑定
6. 密码/密钥不进 LLM 上下文，审计中脱敏为 `***`

## 路线图

| 阶段 | 内容 | 状态 |
|---|---|---|
| v0.1.0 | 底座：分级/策略/审批/审计/守卫/并发/网关 | ✅ |
| CL-002 | PowerShell 常驻桥 + 真 AST 解析注入 | ✅ |
| CL-003 | `win-system`（注册表/服务/进程/事件日志） | ✅ |
| CL-004 | `win-shell`（命令通道 + Git-Bash adapter） | ✅ |
| CL-005 | `win-apps`（winget + 应用清单） | ✅ |
| CL-006 | `win-resource`（指标 + 磁盘 + 清理） | ✅ |
| CL-007 | `win-desktop`（截图/窗口/剪贴板） | ✅ |
| CL-008 | `win-browser`（书签 + 打开 URL） | ✅ |
| CL-009/010 | 6 个 Skill bundle + 客户端接入包 | ✅ |
| CL-011 | `win-desktop`：UIA 语义树 + 受控键鼠 + 桌面门控 | ✅ |
| CL-012 | `win-browser`：CDP 通道（导航/快照/动作/断言/截图/tabs） | ✅ |
| CL-013 | 计划与回滚：planId 三分支 + backupId 逆序恢复 | ✅ |
| CL-014 | 资源调优：声明式目录 + 快照 + 一键回滚 | ✅ |
| CL-015 | 等待机制（UIA / CDP）+ 门控视觉指示器 | ✅ |
| CL-016 | CDP attach 复用登录态 + 服务类调优项 + winget 精确已装检测 | ✅ |
| CL-017 | 跨请求 watch（arm/status）+ 移除会卡死的事件/渲染宿主探测 | ✅ |
| CL-018 | 动作前置检查（遮挡）+ 批量动作 + 同源 iframe | ✅ |
| CL-019 | 跨站 iframe（OOPIF）：独立 session + 全局 ref 映射 | ✅ |
| CL-020 | UIA 原生事件（`Application.Run()` 消息泵 + 行协议） | ✅ |
| CL-021 | UIA 属性事件（等"进度到 100%"） | ✅ |
| CL-022 | 跨 frame 遮挡检测（宿主 iframe 被浮层盖住） | ✅ |
| CL-023 | 操作录制与语义重放（低级钩子 + 异步反查） | ✅ |
| CL-024 | 嵌套 OOPIF + 浏览器文件上传/下载（B+ 路径策略）+ 录制作用域 | ✅ |
| CL-025 | 嵌套 iframe 遮挡传递（按父 session 分组 + `hostCoveredAt`） | ✅ |
| CL-026 | 录制补全：窗口切换 `focus` 步 + IME 组字文本差分 | ✅ |
| CL-027/028 | 上传内容校验（大小/可执行/伪装）+ 下载结果识别（下到登录页） | ✅ |
| CL-029 | DDD 索引与文档规范化（6 索引重写 + 基线报告 + 发版说明） | ✅ |
| CL-030 | 录制回放的删除语义（delete 步 + 差分模式编辑键去重） | ✅ |
| CL-031 | 焦点元素读取 + 非 ASCII 输入修复（keybd_event → SendInput） | ✅ |
| CL-032 | 上传内容扫描（RTLO 伪装 / 压缩包内可执行 / 文档宏） | ✅ |
| CL-033 | 索引自检自动化（6 类 10 项门禁，进 `check`） | ✅ |
| CL-034 | 全面 review：六类文档 + skills 73/73 + verify:skills 门禁 | ✅ |
| CL-035 | skills 以 MCP prompts/resources 暴露（IP-1，P0） | ✅ |
| CL-036 | eval 内容护栏：7 类敏感 API + 返回截断（IP-4） | ✅ |
| CL-037/038 | 能力层契约冒烟（IP-2）+ 桥分道（IP-3） | ✅ |
| CL-039 | 门禁 I3 精确化 + 430 条用例编号统一 + CI（IP-8/9/5） | ✅ |
| CL-040 | 错误码 26→31 + 审计落盘 + 两份深度手册（IP-6/7/10） | ✅ |
| CL-041 | 六类文档回写 + INTERFACE-DEFINITION / DATA-MODEL / TEST-CASES（文档债清偿） | ✅ |
| CL-042 | mcp-builder 规范自查：注册表归一化 + 10 题评测 + 合规对照 | ✅ |
| CL-043 | 逐项验收 73 tools + 32 指引 + 3 个接缝缺陷修复 | ✅ |
| CL-044 | 修正误判：Git-Bash / winget 探测与原生程序输出捕获 | ✅ |

## 文档

| 文档 | 内容 |
|---|---|
| `docs/01-investigation/PROJECT-OVERVIEW.md` | 背景、任务理解、验收目标 |
| `docs/02-design/REQUIREMENT-v0.1.0.md` | FR/NFR 需求基线 |
| `docs/02-design/TECHNICAL-SOLUTION-core.md` | **代码唯一行为来源**（接口签名/数据模型/实现逻辑） |
| `docs/03-verification/TEST-REPORT-v0.28.0.md` | 质量基线快照（439 测试 + 102 headless + 77 GUI，v0.28.0；当前 451 见 TEST-CASES） |
| `docs/02-design/INTERFACE-DEFINITION.md` | 接口契约（envelope / 族契约 / 状态机 / 句柄 / 错误码） |
| `docs/02-design/DATA-MODEL.md` | 数据模型（内存实体 / 审计 NDJSON / 并发策略） |
| `docs/02-design/TEST-CASES.md` | 451 条用例逐条清单 |
| `docs/02-design/MCP-COMPLIANCE.md` | mcp-builder 规范逐条对照（含不采纳理由） |
| `evaluations/win-mcp-system.xml` | MCP 能力评测 10 题（只读/稳定/可验证） |
| `docs/04-peripherals/PRODUCT-MANUAL.md` | 产品说明书（定位/用户/原则/工作流/边界/roadmap） |
| `docs/04-peripherals/FUNCTION-SPEC.md` | **73 项能力唯一清单**（ID/风险/参数/覆盖） |
| `docs/02-design/ARCHITECTURE-overview.md` | 整体架构（分层/进程模型/调用链/安全链） |
| `docs/02-design/DESIGN-modules.md` | 模块实现（13 模块 + 6 server + PS 侧陷阱） |
| `docs/03-verification/IMPROVEMENT-PROPOSALS-v0.25.0.md` | 10 条改进建议（IP-1 P0 起） |
| `docs/04-peripherals/DEPLOYMENT-GUIDE.md` | 接入配置与排障 |
| `docs/04-peripherals/USER-GUIDE.md` | 能力清单与审批交互 |
| `docs/05-delivery/RELEASE-v0.22.0.md` | 版本矩阵、能力清单、门禁结果、升级注意 |
| `docs/changes/CL-*.md` | 23 份按 CL 的实现记录（方案 / 踩坑 / 边界） |
| `.dev/project-dir-file-index.md` | 全量文件索引（改动前先查这里） |
| `skills/<server>/SKILL.md` | 6 个场景手册（能力速查 + SOP + 不要做） |
| `examples/clients/mcp.json` | 6 server 的客户端接入配置 |

## 许可

私有项目（`private: true`），未发布到 npm。