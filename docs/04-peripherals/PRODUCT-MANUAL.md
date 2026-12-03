# 产品说明书：win-mcp-servers

> 版本 v0.25.0 · 2026-12-02 · 面向产品/使用方，不含实现细节
> 技术视角见 `docs/02-design/ARCHITECTURE-overview.md`；逐能力规格见 `FUNCTION-SPEC.md`

## 一、这是什么

一套运行在本机的 MCP server 套件，让 AI Agent 能**安全地管理 Windows 机器**：
查系统、管服务与进程、装软件、清磁盘、操作桌面、驱动浏览器。

它不是"给 AI 一个能执行任何命令的 shell"，而是一组**带风险分级、两阶段审批与审计**
的工具接口 —— 每个动作在做之前就知道它有多危险、要不要人确认、做完能不能回滚。

## 二、解决什么问题

| 场景 | 没有它 | 有它 |
|---|---|---|
| "把 Windows Update 服务停了" | 给 Agent 一个 shell，一句 `net stop wuauserv`，没有审批、没有审计、出错也看不出 | `system.service.control` 走 L2 审批，审批凭证与参数哈希绑定，结果带服务状态回读 |
| "帮我装一下 7-Zip" | 直接跑 `winget install`，失败原因不可读 | `apps.winget.plan` 先出计划（blocked / no-changes / ready 三分支），确认后 `apply` |
| "把这堆临时文件清了" | `rm -rf` 级别的风险 | `resource.cleanup.analyze` 只读分析 → 分级建议 → 确认后 `cleanup.execute` |
| "在网页上填个表单" | 让模型截图 + 估坐标，动不动点错 | `browser.cdp.snapshot` 给带 ref 的语义树 → `act` 按 ref 操作，遮挡会提前报错 |
| "把刚才的操作再来一遍" | 无法复用 | `desktop.recorder.capture` 录一段 → `replay` 按语义重放（窗口位置变了也不怕） |

## 三、给谁用

| 角色 | 用它的方式 |
|---|---|
| **AI Agent 使用者**（WorkBuddy / Claude Code / Cursor） | 配好 MCP server，用自然语言下指令；危险动作会被要求确认 |
| **Agent 开发者** | 通过 73 个工具组合出工作流；拿 `skills/*/SKILL.md` 作为 Agent 的行为指引 |
| **IT / 运维** | 把它当成"受审计的远程操作面板"，所有动作走审批 + 哈希链审计 |
| **安全评审** | 看 `docs/02-design/` 的策略表、门控模型与拒绝矩阵 |

## 四、能力版图（73 项 · 6 个 server）

```
win-system   13  ████████████  系统/服务/进程/日志/任务/注册表/启动项/网络/备份
win-shell     4  ████          命令通道（bash/cmd）+ 静态分级
win-apps      8  ████████      应用清单 / winget / 计划式安装
win-resource  9  █████████     指标/磁盘/清理/调优快照回滚
win-desktop  18  ██████████████████  截屏/窗口/剪贴板/UIA/键鼠/门控/事件/录制回放
win-browser  21  █████████████████████ 配置/书签/CDP 自动化/上传下载
```

按风险分布：**L0 只读 34 项（47%）· L1 低危 12 项（16%）· L2 写入 25 项（34%）· L3 强制确认 2 项（3%）**。

> L3 的两项是 `desktop.control.policy`（改门控策略，等于放权）与 `system.backup.restore`
> （回滚系统设置）。它们**不受 `autoApprove` 影响**，必须人工确认。

## 五、四条产品原则

**1. 默认只读，写入要问**
47% 的能力是 L0 只读直放；每个写入动作有明确风险等级，L2 走两阶段审批
（首次调用只登记 `approvalId`，系统状态不变；用户确认后同参数重发才执行）。

**2. 拒绝发生在执行之前**
硬禁命令、语法错误、预检不可用 → 在进审批链**之前** fail-closed。
黑名单拒绝无法通过审批绕过，`autoApprove` 不绕任何红线。

**3. 用户随时能夺回**
桌面控制走租约制：用户移动鼠标即视为接管，下一次操作需要重新授权。
门控只是协调，不是独占 —— 产品不承诺"AI 独占你的鼠标"。

**4. 每个动作留痕**
所有调用进 HashChain 审计（参数脱敏），可 `verify` 校验链是否被改写。

## 六、典型工作流

### 清理磁盘（3 步，前两步只读）

```
1. resource.cleanup.analyze { }              → 分级建议（可回收 X GB，按目录）
2. 用户确认要清哪些
3. resource.cleanup.execute { targets:[...] } → L2 审批 → 实际删除
```

### 装一个软件（计划式，可预判）

```
1. apps.winget.plan    { package: "7zip.7zip" }  → blocked / no-changes / ready
2. （ready 时）apps.winget.apply { planId }      → L2 审批 → 安装 → 回读版本
3. 失败可用 system.backup.restore 回滚相关设置（如 PATH）
```

### 网页自动化（语义化，不靠坐标）

```
1. browser.cdp.launch { }                         → 起 headless/headed 实例
2. browser.cdp.navigate { url }
3. browser.cdp.snapshot { }                        → 带 ref 的语义树（@u3:e12）
4. browser.cdp.act { ref, action: "click" }        → 遮挡会提前报 OCCLUDED
5. browser.cdp.wait { for: "text", value: "完成" } → 等结果
```

### 录一段操作再重放

```
1. desktop.recorder.capture { durationMs: 15000, handle: <窗口> }
   → focus / click / type / delete 序列（文本由焦点元素差分还原）
2. desktop.recorder.replay  { recordingId, dryRun: true } → 先看能不能对上
3. desktop.recorder.replay  { recordingId }               → 按语义执行
```

## 七、边界（明确不做的）

| 不做 | 原因 |
|---|---|
| 不是远程管理平台 | 只在本机跑，不开放网络接入；远程请用 RDP/SSH |
| 不保证独占桌面 | 门控是协调机制，用户随时能接管 |
| 不做病毒扫描 | 上传只判"可执行/过大/伪装"，不扫内容 |
| 不替代备份系统 | `system.backup` 只备份本 products 会改的注册表键与调优项 |
| 不驱动非 Chromium 浏览器 | CDP 只对 Edge/Chrome 生效 |
| 不做跨机编排 | 单机单用户；多机请分别部署 |

## 八、路线图

| 版本 | 主题 | 状态 |
|---|---|---|
| v0.1.0 | 底座：分级 / 策略 / 审批 / 审计 / 守卫 / 并发 / 网关 | ✅ |
| v0.2.0 | PowerShell 常驻桥 + 真 AST 判级 | ✅ |
| v0.3.0 ~ v0.10.0 | 6 个业务 server 逐个落地（system/shell/apps/resource/desktop/browser） | ✅ |
| v0.11.0 ~ v0.14.0 | UIA 语义树 + 键鼠 + 桌面门控；CDP 通道；计划与回滚 | ✅ |
| v0.15.0 ~ v0.18.0 | 等待机制 / watch / 遮挡检查 / 跨站 iframe / 上传下载 | ✅ |
| v0.19.0 ~ v0.21.0 | 嵌套遮挡传递 / 录制回放（窗口切换 + IME）/ 上传下载内容校验 | ✅ |
| v0.22.0 | DDD 索引规范化 | ✅ |
| v0.23.0 | 录制删除语义 / 焦点读取与中文输入修复 / 上传内容扫描 | ✅ |
| v0.24.0 | 索引自检自动化 | ✅ |
| v0.25.0 | 全面 review + 六类文档齐备 + skills 全覆盖 | ✅ |
| v0.26.0 | skills 以 MCP prompts/resources 暴露；eval 内容护栏 | ✅ |
| v0.27.0 | 能力层契约冒烟；桌面桥分道 | ✅ |
| **v0.28.0** | **门禁精确化 + 用例编号统一 + CI + 错误码细分 + 审计落盘 + 深度手册** | ✅ 本版 |
| 下一步 | 无待做工程债；剩余为明确边界（见 `IMPROVEMENT-PROPOSALS` 收尾） | — |

## 九、怎么开始

```bash
# 1. 构建
npm install && npm run build

# 2. 接一个 server（以 desktop 为例，stdio）
node packages/servers/dist/desktop/bin.js
```

客户端配置见 `examples/clients/mcp.json`，接入与排障见 `docs/04-peripherals/DEPLOYMENT-GUIDE.md`，
能力细节见 `docs/04-peripherals/USER-GUIDE.md` 与 `FUNCTION-SPEC.md`。