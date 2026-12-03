# win-mcp-servers — 开发说明

> 本文件说明"怎么在这仓库里干活"。它**不参与常规原子变更流程**（DDD 规定），
> 只在项目信息变化时更新；因此如果它与 `.dev/project-dev-status.md` 冲突，以后者为准。

## 项目信息

| 项 | 值 |
|---|---|
| 项目名 | win-mcp-servers |
| 定位 | Windows 系统 / 软件 / 浏览器 / 桌面 / 资源 / 命令通道 的 MCP server 套件 |
| 形态 | 6 个对外 MCP server（`win-system/shell/apps/resource/desktop/browser`）+ 1 个共享底座 `@win-mcp/core` |
| 能力总数 | 73 项（13 / 4 / 8 / 9 / 18 / 21） |
| 当前版本 | **v0.32.0**（验收 120 断言 + 4 个缺陷修复，含 Git-Bash/winget 探测） |
| 仓库 | `D:/Users/towyq/Documents/Projects/win-mcp-servers` |
| 上游设计 | `deep-research/win-mcp-skill-plugin/win-mcp-skill-16-proj-review.md` 第 3 章 |
| 技术栈 | TypeScript 5 + Node 22 + `@modelcontextprotocol/sdk` + zod + vitest + PowerShell 7 |
| 开发规范 | ddd-skill（七阶段 + 六索引）、plan-first（任务树） |

## 开发流程（DDD 七阶段）

```
Phase 1 调研 → Phase 2 设计（需求/技术方案/测试方案）→ Phase 3 实现（测试先行）
→ Phase 4 验证 → Phase 5 迭代（失败才进入）→ Phase 6 配套 → Phase 7 交付
```

**硬性前置（原则 7）**：任何代码变更前，逻辑必须已写入 `docs/02-design/`（或 CL 文档的设计小节）；
文档与代码冲突时先改文档。没有文档化的逻辑不许写代码。

## 原子变更流程

1. 在 `.dev/changing-log.md` 登记 CL（含范围、涉及文件、验收）
2. 改文档 → 写测试（红）→ 写实现（绿）→ 跑 `npm run check`
3. 5 大索引同步：
   - `.dev/project-dir-file-index.md`（新增/删除文件）
   - `.dev/docs-index.md`（新增文档、Phase 7 表）
   - `.dev/project-dev-status.md`（版本、里程碑、质量基线）
   - `.dev/changed-log.md`（从 changing-log 迁移）
   - `.dev/changing-log.md`（清空 + 更新"仍待补"）
4. 一次原子提交：`feat(CL-XXX): <改动> (vX.Y.Z)`，随后 `git tag -a vX.Y.Z`
   - 版本号要改 **3 个 package.json + 6 个 packages/servers/src/*/bin.ts 的 VERSION**（6 个 server 版本号必须一致，否则客户端看到的版本对不上）
5. 推双远端：`origin`（GitHub）+ `gitee`

> 提交形态：CL-025 起统一为**单提交**（实现 + 文档 + 索引）。更早的 CL-004~024 是
> `feat` + `docs` 双提交，属历史形态，不必回改。

## 命令

```bash
npm install                  # 安装 workspace 依赖
npm run build                # tsc 构建（core + servers）
npm run typecheck            # 严格类型检查（0 error 是门禁）
npm test                     # 439 条单元/集成测试

# headless 冒烟（任何时刻可跑，结果稳定）
npm run smoke                # 12 项：分级/审批/审计/HTTP health
npm run smoke:bridge         # 6 项：真机 pwsh + AST
npm run smoke:cdp            # 20 项：CDP 导航/快照/act/tabs
npm run smoke:oopif          # 14 项：跨站 iframe + 遮挡
npm run smoke:browser-fs     # 32 项：嵌套 OOPIF + 上传校验 + 下载识别 + eval 护栏
npm run smoke:skills         # 8 项：resources/prompts 走真实协议
npm run smoke:api            # 11 项：73 能力元数据 + 23 个 L0 调用 + 注册表归一化
npm run smoke:lanes          # 6 项：桥分道（真机）
npm run surface              # 能力面清点：tools/prompts/resources
npm run acceptance           # 逐项验收：73 tools + 18 prompts + 14 resources（需真实桌面）

# 真机 GUI 冒烟（会移动鼠标，需相对干净的桌面）
npm run smoke:desktop        # 18 项：UIA 语义树/ref/门控/watch/batch
npm run smoke:uia-events     # 12 项：UIA 原生事件
npm run smoke:recorder       # 14 项：录制→计划→重放
npm run smoke:plan           # 16 项：winget 计划 + 注册表备份
npm run smoke:tune           # 12 项：调优快照回滚

npm run verify:docs          # 45 个关键 API 的文档-代码一致性
npm run verify:index         # 索引自检（版本/覆盖/条数/文档登记，10 项）
npm run verify:skills        # skills 一致性（覆盖/引用/分域/FUNCTION-SPEC，4 项）
npm run check                # 合并前门禁：typecheck + 索引/skills 自检 + test + 全部 headless 冒烟
npm run check:gui            # 发布前人工复核：全部 GUI 冒烟
```

## 目录约定

| 目录 | 用途 |
|---|---|
| `packages/core/src/contracts` | 类型/错误码/envelope（零依赖） |
| `packages/core/src/{classify,policy,approval,audit,guard,taskmgr,registry,transport}` | 治理链（纯逻辑，可注入时钟/ID） |
| `packages/core/src/bridge` | PowerShell 常驻桥（NDJSON）+ 真 AST |
| `packages/core/src/desktop` | 桌面色：门控 / 同意框 / 指示器 / 控制表 / UIA 事件 / 录制裁剪 |
| `packages/core/src/plan` | planId 指纹与一次性存储 |
| `packages/core/ps` | PowerShell 侧：桥主循环、模块、同意框、指示器、UIA 事件/录制代理 |
| `packages/servers/src/<server>` | 6 个业务 server 的能力层 + bin 入口 |
| `packages/servers/src/shared` | `guard` / `toToolError` / 桥调用封装 |
| `packages/*/tests` | 单元 + 集成（共 35 文件 439 条） |
| `scripts` | 11 个冒烟脚本 + 4 个靶子/工具脚本 |
| `skills/<server>` | 6 个场景手册 + 2 份深度手册（HANDBOOK，经 `win-mcp://handbooks/*` 暴露） |
| `examples` | 演示 server + 客户端接入配置 |
| `docs/01-investigation` | Phase 1 调研 |
| `docs/02-design` | Phase 2 设计（代码唯一行为来源） |
| `docs/03-verification` | Phase 4 测试报告 |
| `docs/04-peripherals` | Phase 6 部署/用户手册/产品说明书/功能规格 |
| `docs/05-delivery` | Phase 7 版本级发版说明 |
| `docs/changes` | Phase 3/5/7：按 CL 的实现记录 |
| `.dev` | 六索引 |

## 索引维护规则（最容易烂的地方）

| 索引 | 什么时候必须改 | 常见错误 |
|---|---|---|
| `project-dir-file-index.md` | 新增/删除任何源文件、脚本、测试、文档 | 只加代码文件，忘了 tests/scripts |
| `docs-index.md` | 新增文档、CL 记录 | 忘记在 Phase 7 表加一行 |
| `project-dev-status.md` | 每完成一步 | 数字（测试数）不更新 |
| `changed-log.md` | 测试通过后从 changing 迁移 | 迁移了但没删 changing 里的条目 |
| `changing-log.md` | 变更开始 + 结束时 | 忘了更新"仍待补" |

**提交前自检**：

```bash
npx vitest run --reporter=basic | tail -3      # 索引里的测试数必须等于这里
ls packages/core/src/*/ packages/servers/src/*/ packages/core/ps/modules/   # 与索引比对
grep -n '"version"' package.json packages/*/package.json                    # 版本一致
npm run verify:docs                                                          # 45/45
```

## 安全红线（不可协商）

1. 硬禁命令/语法错误/预检不可用 → **进审批链之前** fail-closed
2. 黑名单拒绝不可通过审批绕过；`autoApprove` 不绕任何红线
3. 审批凭证一次性、TTL 120s、与 `capId + 全部参数` 哈希绑定
4. 策略放权必须 `forceApproval`（覆盖 autoApprove）
5. 密码/密钥不进 LLM 上下文与审计明文
6. 上传可执行文件、>50 MiB 单文件、越界路径 → 默认拒绝，需显式开关