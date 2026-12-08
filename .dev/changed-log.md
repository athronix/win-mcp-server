# 已完成的变更记录

> 每个 CL 测试通过后从 `changing-log.md` 迁移至此，按时间倒序。

## CL-048 运维命令套件 winmcp-ctl（v0.36.0）

| 项 | 内容 |
|---|---|
| 新增 | bin/winmcp-ctl.mjs（12 命令路由）+ bin/ctl-shared.mjs（零依赖工具）+ docs/deploy/deploy.md |
| 命令 | install / uninstall / start / restart / stop / status / logs / token / env / url / update / help |
| 关键取舍 | 只管 HTTP 常驻；数据放 ~/.win-mcp（对齐 CL-047 的 .env 路径）；端口=base+序号；复用 CL-046 fail-closed |
| update | 只查不装；404 回退查 tags（项目用 tag 发版，Release 是后补的） |
| 实测 | 12 命令全部符合预期（含 token 掩码、日志 tail、tag 回退、死进程自愈）；测后清理 ~/.win-mcp |
| 顺带修 | verify-index 的 SEARCH_ROOTS 缺 bin → bin/ 文件登记被误报 dangling |

## CL-047 配置集中到 .env（v0.35.0）

| 项 | 内容 |
|---|---|
| 起因 | 用户要求把 WIN_MCP_* 变量放 .env，不要散落在系统 |
| 实现 | config/env.ts：查找顺序 WIN_MCP_ENV_FILE → cwd/.env → 项目根 → ~/.win-mcp/.env；**系统环境变量优先**；敏感键日志只报长度 |
| 实测 | A 只靠 .env：监听 18780、token 401/200 正常、未泄露；B 系统变量覆盖：监听 18781、日志写明被覆盖 |
| 配套 | .env.example（9 变量）+ gitignore 已有 .env + env.test.ts 9 条 + DEPLOYMENT 4.7 + feature-list §3.5 + README |
| 测试 | 442→451；TEST-CASES 重新生成 |
| 踩坑 | .env.example 的 Unicode 分隔线被替换成占位符；插入 4.7 后章节倒序 4.7→4.6→4.5，第一次重排脚本 slice 边界错导致重复两块 |

## CL-046 远端接入 + 修冒烟留僵尸（v0.34.0）

| 项 | 内容 |
|---|---|
| 起因 | 用户问"这个本机 mcp 可以远端配置吗" → 查代码发现 runner 硬编码只传 port/health，永远绑 localhost（实测 [::1]，LAN 访问 ECONNREFUSED） |
| 改动 | runner 透传 HOST/ALLOW_REMOTE/TOKEN；gateway 加 token 校验（/mcp 校验，/health 不校验）；绑非回环缺 token 拒绝启动（fail-closed） |
| 实测 | A 无 token→退出码1；B 有 token→监听 192.168.1.252，无/错 401、正确 200；C 默认→仍 ::1 |
| 顺带修 | CDP 冒烟 DevToolsActivePort 失败：launch 用 detached + 固定 profile，残留占目录。改独立 profile（保留 3 个）+ exit 钩子 + taskkill /T /F；连跑三次 14/14 |
| 测试 | gateway +3（GWY-007/008/009），439→442；TEST-CASES 重新生成 |
| 文档 | feature-list §3.4 改写 + §3.5 远程三方案；DEPLOYMENT-GUIDE 4.6 |

## CL-045 功能清单文档 + check 加 build（v0.33.0）

| 项 | 内容 |
|---|---|
| 新增 | docs/products/mcp-feature-list.md：1090 行 / 约 3.4 万字，73 tools + 18 prompts + 14 resources 逐项（功能/实现/场景/用法） |
| 补充 | §2 使用流程与三层引导：为何单个 server 只 13 个（73=6 个相加，实测 system 13 / browser 21）、三层引导模型（description→resources→prompts，均不强制）、一次完整会话的 8 步 trace、prompts vs resources 选择表、客户端支持度差异、SOP 为何有效、跨 server 不能组合什么 |
| 关键概念 | tools 是"做"、prompts 是"怎么做"、resources 是"别怎么做"；含 18+14 项的"什么时候用/怎么调" |
| 传输 | 实测 streamable HTTP：/health 全字段、POST /mcp initialize+tools/list 200、GET /mcp 405、未知路径 404；默认回环绑定、无鉴权、无状态 |
| 顺带修 | check 脚本不含 build → 改源码后冒烟跑旧 dist（dist VERSION 还 0.30.0，/health 报旧版本）。现 check 首步 npm run build |
| 校验 | 105 个标题与 npm run surface 的 73/18/14 一致；439 tests、冒烟全绿、3 门禁通过 |

## CL-044 修正误判：Git-Bash / winget 探测与执行（v0.32.0）

| 项 | 内容 |
|---|---|
| 起因 | 用户指出本机装了 Git（D 盘）与 winget（WindowsApps），而 CL-043 把"检测不到"写成环境问题 |
| 缺陷4a | Find-GitBash 候选只查 C 盘，从不读注册表 InstallPath → 改：注册表 → 从 git.exe 反推 → 扫 C:~F: → 最后 PATH |
| 缺陷4b | 脚本宿主在管道模式下调用原生程序拿不到输出（bash 空、winget 报"无法在管道中间运行文档"）；winget 还是 App Execution Alias → 新增 Invoke-NativeCapture（.NET Process 重定向），三处调用点全改；-lc 改 -c |
| 实测 | bashAvailable=true, bash 5.2.37, bash.invoke exitCode=0；winget available=true v1.29.380, search 返回 14 行真实结果 |
| 断言硬化 | 验收脚本改成硬校验：bashAvailable===true / winget available===true / search lines>0 |
| 教训 | "结构合法"不等于"内容正确"：bashAvailable:false 字段齐全不报错，我因此误判为环境问题 |

## CL-043 逐项验收 + 三个接缝缺陷修复（v0.31.0）

| 项 | 内容 |
|---|---|
| 范围 | 73 tools + 18 prompts + 14 resources，**120 条断言全通过**（走真实 MCP 协议，非直调 handler） |
| 缺陷1 (P0) | 客户端只继承白名单环境变量（无 COMPUTERNAME / ProgramData）→ info.get 的 hostname 空、startup.list 直接崩。修：ps-bridge 启动时用 .NET 补齐 |
| 缺陷2 (P1) | 策略白名单要求带冒号， 被 POLICY_DENIED（CL-042 只修了 PS 侧）。修：policy/registry-path.ts |
| 缺陷3 (P1) | gate 只认 ToolFailure，其余折叠成 INTERNAL → BASH_NOT_FOUND / NOT_FOUND / WINGET_NOT_FOUND 全丢。修：改 remoteErrorToToolError + withPrefixCode + 3 个新码 |
| 观察 | 参数校验失败返回协议错误（无 envelope），是 SDK 行为，已在 FUNCTION-SPEC 标参数下限 |
| 我的断言错了 6 次 | format c: 判 L2（不是 blocked）、winget 不可用、data: URL 被策略拒、url.open 是 L1 直接执行、bookmark 路径越界、planId min(8) |
| 验证 | 验收 120/120；439 tests；冒烟 12·6·20·14·32·9·11；docs 45/45、index 10/10、skills 4/4 |
| 新增入口 | npm run surface（清单）、npm run acceptance（四批） |

## CL-042 按 mcp-builder 规范自查（v0.30.0）

| 项 | 内容 |
|---|---|
| 发现（P1） | registry.read 只认带冒号的 provider 形式；Agent 自然写的 HKLM\... / HKEY_LOCAL_MACHINE\... **静默返回 exists:false** → Agent 会误判"键不存在" |
| 修复 | ConvertTo-RegistryProviderPath 归一化四种根名；失败区分 KEY_NOT_FOUND / VALUE_NOT_FOUND；描述与参数说明更新 |
| 缺口 | Phase 4 评测完全缺失 → 新增 evaluations/win-mcp-system.xml（10 题只读、答案实测、避开会变的量） |
| 对照 | docs/02-design/MCP-COMPLIANCE.md：15 条规范 → 12 符合 / 3 有意不采纳（outputSchema、Markdown 返回、description 精简） |
| 顺带修 | SKILL.md 说 system.backup.restore 是 L3，实际 L2 + destructive |
| 踩坑 | 归一化正则少一层转义；第一版漏了"长名+冒号"，被 API-registry 的四写法断言当场抓出 |
| 验证 | smoke:api 9→11；439 tests；docs 45/45、index 10/10、skills 4/4；annotations 52/52 |

## CL-041 六类文档回写 + DDD 缺项补齐（v0.29.0）

| 项 | 内容 |
|---|---|
| 问题 | v0.26~v0.28 只同步了 CL 文档与 5 索引，**六类正文停在 v0.25.0**：架构图写"prompts/resources 尚未实现"、模块文档写"17 个错误码"、报告里 10 条 IP 全"待决策" |
| 回写 | 8 份：ARCHITECTURE（架构图 + §5 状态表 + §7 重写为已解决/仍存在）、DESIGN-modules（4 个新模块 + 代码规模 128 文件）、FUNCTION-SPEC（31 码 + FS_* 表）、PRODUCT-MANUAL（路线图）、USER-GUIDE（错误码 10→25）、DEPLOYMENT-GUIDE（+落盘/暴露面/分道三节）、TEST-REPORT-v0.25（标记被取代 + IP 状态）、IMPROVEMENT-PROPOSALS（+实施状态总表） |
| 补齐 | 3 份规范文档：INTERFACE-DEFINITION（MCP 三面 + envelope + 10 个族契约 + 状态机 + 句柄 + 31 码分组）、DATA-MODEL（7 类内存实体 + 审计 NDJSON + 脱敏 + 并发）、TEST-CASES（439 条逐条清单，脚本生成） |
| 顺带修 | v0.28 同步脚本的错位：file-index/docs-index 把 RELEASE-v0.28 的登记写成了 v0.29（描述是 v0.28 内容），拆成两行；根 README 版本停在 0.27 → 0.29；dev-status 补 M33/M34/M35、Phase5 计数 41 |
| 教训 | **索引同步 ≠ 文档同步**：索引查得了"文件在不在、数字对不对"，查不了"这句话还是不是真的" |
| 验证 | 439 tests / 35 文件不变（代码零改动）；docs 45/45、index 10/10、skills 4/4；过时表述扫描 0 命中 |

## CL-039 / CL-040 门禁精确化 + 编号统一 + CI + 错误码 + 审计落盘 + 手册（v0.28.0）

IP-5/6/7/8/9/10 一次做完，10 条 IP 全部落地。

| CL | 内容 | 关键点 |
|---|---|---|
| CL-039 | IP-8 / IP-9 / IP-5 | ① I3 改路径级（重名文件需写 `system/bin.ts` 这种），负向验证 4/4；② 430 条用例编号统一为 `域缩写-三位`，0 冲突；③ `.github/workflows/check.yml`（不跑 GUI 冒烟） |
| CL-040 | IP-6 / IP-7 / IP-10 | ① 错误码 26→31（`FS_NOT_FOUND/SYMLINK/OUT_OF_SCOPE/TOO_LARGE/TYPE_REJECTED`）；② 审计可选落盘（默认关、重启续接、失败降级、`verifyFile`）；③ 两份 HANDBOOK 经 `win-mcp://handbooks/*` 暴露 |

| 项 | 结果 |
|---|---|
| 测试 | 430 → **439**（35 文件）；audit-file 7 + skills-surface +2 |
| 冒烟 | 全部通过；browser-fs 的 5 处错误码断言更新为 `FS_*` |
| 踩坑 | bash 两次吃掉 `node -e` 里的模板字符串（写坏 TS）→ 改用独立 .mjs 脚本 |
| 踩坑 | 负向验证锚点不唯一（N-7 被索引里的自检命令文案顶替）→ 换只出现一次的锚点 |

## CL-037 / CL-038 能力层契约冒烟 + 桥分道（v0.27.0）

| CL | 内容 | 关键点 |
|---|---|---|
| CL-037 | IP-2 能力层契约冒烟 | 73 项元数据（三段式/risk/L2-L3 必 destructive/desc/handler/schema/唯一）+ 23 个 L0 真调（成功必有 data，失败码须在白名单）；L2/L3 不真调 |
| CL-038 | IP-3 桥分道 | `BridgeLaneRouter`：按函数名路由，UIA/输入走 uia 道、窗口/截图/剪贴板留主道；懒启动；不做队列（顺序不可预测难排障）；仅 desktop 启用 |

| 项 | 结果 |
|---|---|
| 测试 | 424 → **430**（34 文件）；lane-router 6 条 |
| 冒烟 | 新增 smoke:api 9/9（进 check）、smoke:lanes 6/6（真机，不进 check） |
| 附带修正 | 6 个 bin.ts 的 VERSION 长期不一致（0.4~0.17），统一到 0.27.0 并写进发版流程 |
| 回归 | smoke-desktop 18/18（分道未破坏 desktop 既有链路） |

## CL-035 / CL-036 skills 协议出口 + eval 内容护栏（v0.26.0）

| CL | 内容 | 关键点 |
|---|---|---|
| CL-035 | IP-1（P0）skills 以 MCP prompts/resources 暴露 | 同一份 SKILL.md 出三形态：`win-mcp://skills/<server>`（全文）、`win-mcp://capabilities`（清单 JSON）、`<server>-sop-<n>`（SOP 小节→prompt）。prompt 内容从手册现算，不手写 |
| CL-036 | IP-4 eval 内容护栏 | 7 类敏感 API（cookie/storage/network/dynamic-code/dynamic-import/credentials/form-dump）命中即 POLICY_DENIED，需 allowSensitive；返回值 >8KB 截断；不误伤 document.title 与变量名 |

| 项 | 结果 |
|---|---|
| 测试 | 405 → **424**（33 文件）；skills-surface 11 + eval-guard 8 |
| 冒烟 | browser-fs 30→**32**；新增 smoke:skills **8/8** |
| 纠正 | review 说 eval 是 L2 —— **误判**，实际早已 L3；真缺口是内容校验 |
| 新 bug | `slice(0, options.maxScan)` 在 undefined 时等于扫全文（E-07 抓出） |

## CL-034 全面 Review：六类文档齐备 + skills 全覆盖（v0.25.0）

| 项 | 内容 |
|---|---|
| 定位 | review & proposal：运行时代码零改动（除 skills 与校验脚本） |
| 对照初心 | F1 「skills 以 prompts/resources 提供」完全未实现（gateway 0 处注册）；F2 skills 覆盖仅 37/73 且缺 UIA/CDP 全部；F3 测试层次不统一（CDP 冒烟测 runtime 不测能力层） |
| 六类文档 | PRODUCT-MANUAL / FUNCTION-SPEC（73 项，代码解析生成）/ ARCHITECTURE-overview / DESIGN-modules / TEST-PLAN-v0.25.0 / TEST-REPORT-v0.25.0 / IMPROVEMENT-PROPOSALS-v0.25.0 |
| skills | 6 份重写：37/73 → **73/73**（desktop 5→18、browser 5→21），修正「不含 UIA」失效描述 |
| 新门禁 | `verify:skills` 4 项（S1 覆盖 / S2 引用存在 / S3 分域完整 / S4 FUNCTION-SPEC 一致），进 check |
| 验证 | 405 tests / 31 files；headless 82 项；GUI 77 项；共 564 次断言 0 失败；verify:docs 45/45、index 10/10、skills 4/4 |
| 门禁实战 | 本次拦下 3 次真错：verify-skills 未登记、6 份新文档未登记、SOP 里 7 处工具简称 |
| 发现的问题 | 10 条 IP：IP-1 P0（prompts/resources）、IP-2（能力层覆盖）、IP-4（cdp.eval 等级）、IP-5（无 CI）… 详见建议文档 |
| 顺带修复 | `bridge/errors.ts` 从未登记进文件索引（verify:index 的 I3 basename 匹配盲区）→ 已补登记并记为 IP-8 |

## CL-033 索引自检自动化（v0.24.0）

| 项 | 内容 |
|---|---|
| 动因 | CL-029 修完索引失真后仍靠人工核（而且我写新索引时又错了 3 个数字）——能机械判的不该靠人记 |
| 产物 | `scripts/verify-index.mjs` + `npm run verify:index`，6 类 10 项：六索引齐全 / 版本一致 / 文件覆盖 / 引用存在 / 测试条数(逐文件+分组+总数) / 文档登记 |
| 接入 | 进 `npm run check` 第二位（typecheck 之后、test 之前），~150ms；索引错了不用等 40s 测试 |
| 设计取舍 | 不跑 vitest（静态数 it( 计数）；裸文件名按 basename 兜底（否则 41 处误报）；跳过示例/通配/省略号引用 |
| 有效性 | 负向验证 5/5：条数写错→I5b、版本写错→I2、引用不存在→I4、总数写错→I5d、恢复后回绿 |
| 实战 | 本版升 v0.24.0 时门禁立刻抓到「索引还是 0.23.0」「CL-033.md 未登记」「RELEASE-v0.24.0 尚未创建」 |
| 验证 | verify:index 10/10；405 tests / 31 files；5 类 headless 冒烟全绿；verify:docs 45/45 |

## CL-030 / CL-031 / CL-032 清空 DDD backlog（v0.23.0）

三件事合并为一版：都是 v0.22.0 之前列在 backlog 里的未完成项。

| CL | 内容 | 关键点 |
|---|---|---|
| CL-030 | 录制回放删除语义 | 新增 `delete` 步（按 removed 长度退格，上限 200）+ press 支持 repeat；修三个真 bug：纯删除被丢弃、切段条件用采样间隔（永不成立）、差分模式 Backspace 双重执行 |
| CL-031 | 焦点元素读取 + 非 ASCII 输入修复 | 新能力 `desktop.ui.focused`(L1)；**中文输入一直是坏的** —— keybd_event 的 bScan 只有 8 位，非 ASCII 被拆成高低字节乱码，改 SendInput 的 16 位 wScan |
| CL-032 | 上传内容扫描 | RTLO/双向控制符文件名拒绝；zip 中央目录扫描（内嵌可执行 / VBA 宏）只告警；不递归、不扫毒 |

| 项 | 结果 |
|---|---|
| 测试 | 393 → **405**（31 文件）；recorder 22→30、browser-fs 25→29 |
| 冒烟 | smoke:recorder 14 → **19/19**；smoke:browser-fs 30/30 回归 |
| 能力数 | 72 → **73**（desktop 17→18） |
| 教训 | CL-026 的 IME 验证只打了 ASCII `hello`，等于没验证中文；**验证选错样本等于没验证** |

## CL-029 DDD 索引与文档规范化（v0.22.0）

| 项 | 内容 |
|---|---|
| 性质 | 纯文档：无运行时行为变更，代码与 v0.21.0 一致 |
| 动因 | 索引失真：.dev/README 停在 v0.1.0；文件索引漏 servers/src(21)/skills(6)/servers-tests(13)/desktop+plan/4 个靶子脚本；状态文档 Phase 4 写 139（实为 393）、Backlog 有占位行；docs-index 缺 Phase 3/5 映射；根 README 版本行过期 |
| 产物 | 重写 4 个索引 + 根 README；新增 CONTEXT-ANALYSIS-cl029、TEST-REPORT-v0.21.0、RELEASE-v0.22.0、CL-029 |
| 关键决策 | Phase 3/5 不另造文档，索引里声明由 23 份 CL 文档承载（避免第二真相源）；索引自检写成可执行命令块，自动化留给 BL-4 |
| 教训 | 首版索引数字也写错了（26→21 文件、26→23 份记录、治理链 118→112 条），靠逐文件 grep + wc 回头核对才抓出 —— 能机械判的别靠人记 |
| 验证 | typecheck 0 error；393 tests / 31 files；12/12 + 6/6 + 20/20 + 14/14 + 30/30；verify:docs 45/45 |

## CL-027 / CL-028 上传内容校验 + 下载结果识别（v0.21.0）

| 项 | 内容 |
|---|---|
| 上传校验 | 四层：路径 → 默认目录 → 大小（单文件 50MiB / 合计 200MiB）→ 类型（可执行类需 allowExecutable）；另支持 allowedExtensions 白名单 |
| 关键判据 | 可执行性以**文件头**（MZ/ELF）为准，扩展名只用来决定是否提醒——改名 setup.exe→notes.txt 绕过不了 |
| 其它 | 符号链接直接拒；空文件放行但告警；批量中一个不合格整批拒；返回每个文件 size/ext/kind |
| 下载识别 | completed 后读文件头：内容是 HTML 但扩展名不是 → suspicious + "先在页面登录再重试"；0 字节 / canceled（.crdownload 残留）单独说明；真下 .html 不误报 |
| 踩坑 | 冒烟新段落插在遮挡检查之前，而 BF-29 用 download({url}) 会真导航 → 后续检查全跑在登录页上；顺序敏感的脚本只能往末尾插 |
| 验证 | 393 tests / 31 files（browser-fs 25 条）；smoke:browser-fs 30/30（新增 BF-24..BF-30） |

## CL-026 录制补全：窗口切换 + IME 组字（v0.20.0）

| 项 | 内容 |
|---|---|
| 修的问题 | ① 跨应用流程重放会打进"重放那一刻的前台窗口"；② 输入法打出的汉字一个也录不到 |
| 窗口切换 | 键盘事件补 `windowHandle`/`windowTitle`；折叠时在句柄变化处插 `focus` 步；重放用 `Focus-Window`（AttachThreadInput 抢前台 + 回读验证） |
| IME 组字 | 钩子拿不到（vkCode 是 231 VK_PACKET）；改为轮询 `Get-UiFocusedText` + 按"连续输入段"取差，密码框不采样 |
| 新增字段 | `textSource: uia-diff|keymap`、`sampleCount`/`editCount`、replay 的 `totals.focused`/`focusFailures`、参数 `focusWindows` |
| 关键取舍 | 有采样结果时丢弃钩子映射的 ASCII 字符键（代表"按键"而非"结果"），控制键仍保留 |
| 踩坑 | ① UIA TreeWalker 找顶层窗口每次 3 秒 → 改 Win32 GetAncestor（采样 3 次/10s → 85 次/10s）；② 过滤 vkCode==0 无效，实际是 231；③ 两个 TopMost 窗口重叠导致句柄全错；④ 外部进程注入点击被门控判成用户夺回 |
| 验证 | 380 tests / 31 files（recorder 新增 8 条）；smoke:recorder 14/14（新增 RR-12..RR-14） |

## CL-025 嵌套 iframe 的遮挡传递（v0.19.0）

| 项 | 内容 |
|---|---|
| 修的问题 | `hostCovered` 只对第一层 OOPIF 生效；第二层宿主 iframe 在主文档里根本找不到 |
| 根因 | 遮挡检测只在主文档跑 `FRAME_HOST_SCRIPT`；C 的宿主 iframe 住在 B 的文档里 |
| 改法 | `#frameHostStates` 按 `parentSessionId` 分组、逐组在对应文档求值（`used` 集合也改为每组独立） |
| 传递语义 | 新增 `#occlusionOf`：沿 parent chain 走到主文档，从最外层往里查，外层被盖住内层一并不可达 |
| 新增字段 | 快照节点加 `hostCoveredAt`（遮挡实际发生在哪一层 frameId 前 8 位）；`act` 错误文案区分"自己这层被盖"与"外层被盖导致嵌套不可达" |
| 关键取舍 | 父 frame 求值失败时**整组跳过**：判不了 ≠ 遮挡，宁可漏报也不阻断动作 |
| 踩坑 | 把外层 iframe 从 300×150 改到 600×400 后，兄弟 `<button>` 被 inline 基线拉到 y=500 掉出窗口 → `elementFromPoint` 返回 null → 误报 OCCLUDED；`display:block` 即解 |
| 验证 | 371 tests / 31 files（新增 `cdp-occlusion.test.ts` 7 条）；smoke:browser-fs 23/23；smoke:oopif 14/14 |

## CL-024 嵌套 OOPIF + 文件上传/下载（v0.18.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `browser.cdp.upload`(L2) / `download`(L2) / `downloads`(L0)；browser 域共 21 个 |
| 新模块 | `servers/browser/fs.ts`（路径策略）、`page.upload`、`runtime.download/listDownloads` |
| 嵌套 OOPIF | `fromSessionId` 就是父级；之前当过滤条件丢掉 → 改为接受已知 session + 递归开 autoAttach；detach 时整棵子树摘除 |
| 路径策略 | B+：默认目录（用户目录/临时目录、%LOCALAPPDATA%\win-mcp\downloads）放行，越界需 `allowOutsideDefault`；比较必须带分隔符（防 C://Users//ab 判成 C://Users//a 之内） |
| 关键设计 | 上传用 objectId 而非 nodeId（跟随 session，OOPIF 也能用）；下载分两段判定（先等 willBegin 再等 completed），三种结果分开表达 |
| 录制作用域 | 补 `handle` 参数（钩子按窗口过滤，键盘按前台窗口）：不传是全桌面，会把用户无关操作也录进去 |
| 踩坑 | 冒烟里 `name.includes()` 先命中 body（body 的 name 含整页文本）导致点错元素 |
| 冒烟分档 | `check` 只跑 headless（稳定）；`check:gui` 跑真机 GUI 冒烟 |
| 验证 | 364 tests / 30 files；smoke:browser-fs 14/14 |

## CL-021 UIA 属性事件（v0.17.0）

| 项 | 内容 |
|---|---|
| 能力扩展 | `desktop.ui.events` 的 `events` 增加 `property` |
| 订阅属性 | Value / RangeValue / Name / IsEnabled / IsOffscreen / ToggleState（6 个） |
| 关键设计 | 属性名归一化（`AutomationElementIdentifiers.NameProperty` → `Name`）；property 走**独立快速路径**（不读 sender 属性，见下） |
| 关键约束 | property 回调线程不是消息泵线程，读 `element.Current.*` 会永久挂住整条派发线程 → 只报 changeType+value，无元素语义，筛选用 `valueContains` |
| 踩坑 | 脚本侧直接调 `AddAutomationPropertyChangedEventHandler` 传数组不会展开 params → 订阅成功但永不触发（改到 C# 内调用） |
| 验证 | smoke:uia-events 12/12（progress 10→20→30 逐个捕获，property=17） |

## CL-022 跨 frame 遮挡检测（v0.17.0）

| 项 | 内容 |
|---|---|
| 新增字段 | 快照节点 `hostCovered` / `hostCoveredBy`；`OCCLUDED` 覆盖跨 frame 场景 |
| 关键设计 | 父文档对 iframe 中心点做 `elementFromPoint`；只在物理点击类动作时检查 |
| 修复缺陷 | `targetInfo.url` 常为空导致 src 匹配永远失败 → `Target.getTargets` 回填 + 顺序兜底 |
| 边界 | 只查宿主整体遮挡与中心点；嵌套多层只看第一层 |
| 验证 | smoke:oopif OF-11~14 |

## CL-023 操作录制与语义重放（v0.17.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `desktop.recorder.capture`(L2) / `replay`(L2) / `list`(L0)；desktop 域共 17 个 |
| 新模块 | core `desktop/recorder.ts`、ps `uia-record-agent.ps1`、`desktop-uia.ps1` 增 `Resolve-UiElementAtPoint` |
| 关键设计 | 钩子回调只做 Win32（<1ms），元素语义由 Node 侧异步反查（129ms 平均，不影响输入） |
| 踩坑 | 回调里直接 FromPoint 要 100ms+ 且丢事件；C# 后台线程不可行（`System.Threading.Thread` CS0234，`lock` 缺 Monitor） |
| 隐私 | 默认不记字符；结果只在内存、60 分钟过期；按 captureText 带 warning |
| 重放 | 定位优先级 automationId > role+name > name 包含 > 坐标兜底（标 degraded） |
| 验证 | 329→342 测试；smoke:recorder 11/11（录制 2 次 → 重放 2 次 → 应用侧计数 4） |

## CL-019 跨站 iframe（OOPIF）（v0.16.0）

| 项 | 内容 |
|---|---|
| 新增能力 | 无新增（`browser.cdp.snapshot/act/wait/frames` 语义扩展） |
| 关键设计 | autoAttach 必须在 **page session** 上开；`Page.getFrameTree` 看不到 OOPIF，要靠 `Target.getTargets`；ref 合并成全局序号 + `#refMap` 透明路由 |
| 修复缺陷 | `Page.getFrameTree` 判断 OOPIF 永远为 0；settle 逻辑失效 |
| 边界 | 跨 frame 遮挡检测不完整（elementFromPoint 只在所属文档内）；跨 frame depth 不成树 |
| 验证 | 327 测试 / 27 文件；smoke:oopif 10/10 |

## CL-020 UIA 原生事件（v0.16.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `desktop.ui.events`(L0)；desktop 域共 14 个 |
| 新模块 | `core/desktop/uia-events.ts`、`ps/uia-event-agent.ps1` |
| 关键发现 | `DoEvents()` 不是消息循环，`Application.Run()` 才是（推翻 CL-017 的负结果） |
| 踩坑 | Add-Type 覆盖默认引用集（Console CS0103 / Dictionary CS0246）→ 改零依赖实现；焦点事件 sender 常为 null；任务栏按钮无 Window 祖先 |
| 验证 | smoke:uia-events 9/9（hits=76 pushed=25 suppressed=13） |

## CL-018 动作前置检查 + 批量动作 + 同源 iframe（v0.15.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `desktop.ui.batch`(L2) / `browser.cdp.batch`(L2) / `browser.cdp.frames`(L0)；desktop 13、browser 18 |
| 新增错误码 | `OCCLUDED`（点击点被覆盖，明确失败而非谎报成功） |
| 参考来源 | agent-browser（遮挡即失败）、FlaUI-MCP `windows_batch`、BrowserSkill `bsk_plan`、playwright-mcp（frame） |
| 关键设计 | 五项动作前置检查；批量首败即停/非事务/整批共享一次门控；同源 iframe 内联 + 跨域计数披露 |
| 修复缺陷 | `ToolFailure` 在错误映射里被降级为 INTERNAL；冒烟选窗口与指示器环境变量两处脆弱 |
| 验证 | 311 测试 / 27 文件；smoke:cdp 20/20（CD-16~20）、smoke:desktop 18/18（DS-18） |

## CL-017 跨请求 watch + 事件订阅负结果（v0.14.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `desktop.ui.watch`(L0, arm/status/cancel/list)；desktop 域共 12 个 |
| PS 新增 | `Start-UiWatch` / `Get-UiWatchStatus` / `Stop-UiWatch` / `Get-UiWatchList` / `Find-UiQuick` / `Get-UiOwnerWindowHandle` |
| 关键设计 | arm 只记条件不阻塞；status 轻量扫描；命中自动移除 + 在所属窗口内出 ref；TTL 30min / 容量 32 |
| 负结果 | UIA 事件订阅（进程内、独立 STA 进程、scriptblock→C# 计数器委托）四种组合 hits 全为 0，已放弃并记录证据 |
| 删除代码 | Electron 的 MSAA 请求 + 以渲染宿主为根 FindAll（实测卡数十秒且返回 0 个子节点） |
| 修复缺陷 | `Get-UiTree -Handle -1` 走进 Chromium settle，用垃圾句柄遍历（RootElement.NativeWindowHandle 指向 csrss），7 节点且可能挂死 |
| 验证 | 302 测试 / 26 文件；smoke:desktop 17/17（DS-15/16/17） |

## CL-016 三个小缺口补齐（v0.13.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `browser.cdp.attach`(L1)；browser 域共 16 个 |
| 调优目录 | 5 → 6 项，新增 `service.diagtrack-manual`（服务 StartMode，需管理员） |
| 已装检测 | `Get-WingetInstalledState` 新增 `exact` 模式（逐个 `winget list --id -e`），ids>10 降级 `bulk` |
| 关键设计 | attach 走"用户自己开调试端口"的正路；判定同时看退出码与 No-installed 文案（含本地化） |
| 验证 | 296 测试 / 25 文件；smoke:plan 16/16（PL-08/09）、smoke:tune 12/12（TN-11/12） |

## CL-015 等待机制与门控指示器（v0.12.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `desktop.ui.wait`(L0) / `browser.cdp.wait`(L1) |
| 新模块 | `core/desktop/indicator.ts`、`ps/control-indicator.ps1`、PS `Find-UiElementFast` + `Wait-UiCondition` |
| 参考来源 | agent-desktop `wait` + `cursor-overlay`、CursorTouch 琥珀边缘指示器 |
| 关键设计 | 两层扫描（轻量早退 + 命中后一次完整快照出 ref）；指示器点击穿透/不抢焦点/纯装饰 |
| 性能 | 命中 4835ms → 86ms（同一窗口同一条件） |
| 修复缺陷 | `desktop.ui.wait` 未登记门控表（被 D-01 覆盖断言抓住，会误判 direct） |
| 验证 | 295 测试 / 25 文件；smoke:desktop 14/14、smoke:cdp 15/15 |

## CL-014 资源调优：声明式目录 + 快照 + 一键回滚（v0.11.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `resource.tune.catalog`(L0) / `tune.plan`(L1) / `tune.apply`(L2) / `tune.rollback`(L2) / `tune.snapshots`(L0) |
| PS 新增 | `Get-TuningCatalog` / `New-TuningSnapshot` / `Invoke-TuningApply` / `Restore-TuningSnapshot` / `Get-TuningSnapshots` |
| 参考来源 | agentic-workstation-optimizer（快照 schema、only-first-baseline、null 精确还原） |
| 关键设计 | 目录硬编码 5 项（不接受任意写入）；快照在首次修改前落盘；逆序回滚；未提权项标 ADMIN_REQUIRED 不静默跳 |
| 修复缺陷 | 未知 key 时仍建快照导致抛错，plan 拿不到结构化 blockers |
| 验证 | 283 测试 / 22 文件；smoke:tune 10/10（真实 HKCU 往返，回滚后值复原） |

## CL-013 计划与回滚：planId 三分支 + backupId 逆序恢复（v0.10.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `apps.winget.plan`(L1) / `apps.winget.apply`(L2) / `system.backup.list`(L0) / `system.backup.restore`(L2) |
| 新模块 | core `plan/store.ts`（规范化指纹 + 一次性 + TTL + LRU）、servers `apps/plan.ts`（三分支纯函数） |
| PS 新增 | `New-SettingsBackup` / `Restore-SettingsBackup` / `Get-SettingsBackups` / `Get-WingetInstalledState` |
| 参考来源 | winutil-cn plans.mjs + worker-core.ps1（GUID-only / 逆序恢复 / 精确还原不存在） |
| 关键设计 | PLAN_MISMATCH 不消耗计划；blocked 整份拒绝；no-changes 不算失败；备份只接受 GUID |
| 修复缺陷 | system 域 handler 未走 guard 导致领域错误码退化成 INTERNAL |
| 验证 | 272 测试 / 21 文件；smoke:plan 14/14（真实 winget + 真实注册表往返） |

## CL-012 win-browser：CDP 通道（v0.9.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `browser.cdp.status/launch/navigate/snapshot/act/screenshot/tabs/eval` + `browser.tab.close`（browser 域共 14 个） |
| 新模块 | servers `browser/{cdp,page,runtime}.ts`、`shared/errors.ts` |
| 参考来源 | agent-browser（ref + 重取快照）、BrowserSkill（expect 断言 / 不盲重试）、chrome-devtools-mcp（CDP 域） |
| 关键设计 | 端口 0 + DevToolsActivePort 读回；启动前删残留端口文件；就绪需 /json/version 真可达；回环主机名双试 |
| 修复缺陷 | `/json/list` 的 id 与 `Target.getTargets` 的 targetId 混用导致 attach Invalid parameters；快照空返回崩溃 |
| 验证 | 242 测试 / 19 文件；smoke:cdp 13/13（headless Edge）；smoke:desktop 11/11；底座 12/12、桥 6/6 |

## CL-011 win-desktop：UIA 语义树 + 受控键鼠 + 桌面门控（v0.8.0）

| 项 | 内容 |
|---|---|
| 新增能力 | `desktop.ui.snapshot`(L0) / `desktop.ui.act`(L2) / `desktop.input.send`(L2) / `desktop.control.state`(L0) / `desktop.control.policy`(L3) |
| 新模块 | core `desktop/{control-policy,consent,gate,io,ref}.ts`、`bridge/errors.ts`；ps `modules/desktop-uia.ps1`、`ps/consent-dialog.ps1` |
| 参考来源 | CursorTouch 门控三档+倒计时同意；agent-desktop ref 语义+Chromium settle；FlaUI-MCP 语义树渲染+模式降级 |
| 关键设计 | 未登记能力按 direct（fail closed）；控制状态查询永免检；对话框挂起 → CONTROL_DENIED（与上游故意不同） |
| 修复缺陷 | ArrayList.Add 返回值污染递归、Rect.Empty 的 -Infinity 强转崩溃、`$matches` 撞自动变量、门控/审批顺序 |
| 验证 | 221 测试 / 18 文件；smoke:desktop 11/11 真机；底座 12/12、桥 6/6 无回归 |

## CL-004 win-shell（v0.4.0）

| 项 | 内容 |
|---|---|
| 状态 | ✅ 完成（2026-11-26） |
| 类型 | feat（最高危 server） |

### 交付

- `packages/core/ps/modules/shell.ps1`：`Get-ShellInfo`（Git-Bash 探测）、`Invoke-BashCommand`（`AddScript`+`AddArgument` 避免拼接注入 + 超时 Kill）
- `packages/servers/src/shell/bash-classify.ts`：bash 词表分级 + 9 条硬禁
- `packages/servers/src/shell/capabilities.ts`：4 能力 + `createShellClassifier`（bash / runAdmin / 真 AST 三路）
- `packages/servers/src/shell/bin.ts`
- core 增强：`CapabilitySpec.analysisOnly`、`PolicyRequest.analysisOnly`、`expandEnvVars()` + `PolicyEngine` 可注入 env
- `docs/changes/CL-004.md`

### 验证

| 关卡 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm test` | **163 passed / 14 files** |
| 真机 | analyze(iex)=blocked L3 / invoke(iex)=COMMAND_BLOCKED 无 approvalId / invoke(1+1)=2 / Remove-Item $env:TEMP=APPROVAL_REQUIRED / runAsAdmin=ADMIN_REQUIRED / bash echo=ok |

### 缺陷修正（策略缺口）

1. 预检能力被命令黑名单误拦 → 新增 `analysisOnly` 豁免（仅限无副作用能力）
2. `$env:TEMP` 未展开致白名单误拒 → `expandEnvVars` + env 注入
3. 能力 ID 两段式非法 → 统一三段式

---

## CL-003 win-system（v0.3.0）

| 项 | 内容 |
|---|---|
| 状态 | ✅ 完成（2026-11-26） |
| 类型 | feat（第一个业务 server） |

### 交付

- 桥新增 `op=module`（双层白名单：module + function），脚本作用域 dot-source
- `packages/core/ps/modules/system.ps1`：11 个函数（概览/服务/进程/事件日志/任务/注册表读+写带备份/启动项/网络）
- `packages/servers`：`@win-mcp/servers` 包（ADR-011：同包 6 bin）
  - `src/shared/runner.ts` 统一运行器
  - `src/system/capabilities.ts`（11 能力）+ `src/system/bin.ts`
- `docs/changes/CL-003.md`（合并版 DDD 记录）

### 验证

| 关卡 | 结果 |
|---|---|
| `npm run typecheck` | 0 error（core + servers） |
| `npm test` | **146 passed / 13 files** |
| 真机 | info/service.list/registry.read 返回真实数据；service.control → APPROVAL_REQUIRED；lsass 与 HKLM 写 → POLICY_DENIED |

### 缺陷修正

1. hashtable 字面量内不能写 `try/catch`（5 处改为先算变量）
2. 函数内 dot-source 导致模块函数作用域丢失（改为主循环加载）

---

## CL-002 PowerShell 常驻桥 + 真 AST 解析（v0.2.0）

| 项 | 内容 |
|---|---|
| 状态 | ✅ 完成（2026-11-26） |
| 类型 | feat（新增 bridge 模块） |
| 关联需求 | G1–G6（CONTEXT-ANALYSIS-cl002 §4） |

### 交付内容

**代码**
- `packages/core/ps/ps-bridge.ps1`：NDJSON 请求循环（`ping/info/parse/invoke`）、官方 AST 解析、独立 runspace 受控执行 + 超时 Stop
- `packages/core/src/bridge/protocol.ts`：请求编码、响应容错解析
- `packages/core/src/bridge/bridge.ts`：`PowerShellBridge`（spawn、分帧、id 匹配、超时、崩溃重启、pwsh→powershell 回退、可注入 spawn）
- `packages/core/src/bridge/ast.ts`：`parseWithBridge` / `analyzeCommandWithBridge` / `createBridgeClassifier` / `bridgeErrorToCode`
- `packages/core/src/policy/engine.ts`：新增 `PolicyRequest.pathEvidence`（命令型参数改用 AST 证据）
- `packages/core/src/approval/gate.ts`：`DynamicClassification.paths` → `pathEvidence` 贯通
- `examples/demo-server.mjs`：`--ps` 开关启用真 AST

**测试**
- `tests/protocol.test.ts`（6）、`tests/bridge.test.ts`（10，假进程）、`tests/ast-bridge.test.ts`（12，真机）
- `scripts/smoke-bridge.mjs`（6 项）
- `policy.test.ts` +3、`gate.test.ts` +2（路径证据回归）

**文档**
- `docs/01-investigation/CONTEXT-ANALYSIS-cl002.md`
- `docs/02-design/TECHNICAL-SOLUTION-bridge.md`（含 §4.4 路径证据贯通）
- `docs/02-design/TEST-PLAN-cl002.md`
- `docs/03-verification/TEST-REPORT-cl002.md`
- `TECHNICAL-SOLUTION-core.md`：`PolicyRequest.pathEvidence`
- `README.md`：`--ps` 用法、路线图

### 验证结果

| 关卡 | 结果 |
|---|---|
| `npm run build` / `typecheck` | ✅ 0 error |
| `npm test` | **139 passed / 12 files / 0 skip** |
| `npm run smoke` | 12/12（无回归） |
| `npm run smoke:bridge` | **6/6** |
| `npm run verify:docs` | 45 个关键 API 对齐 |
| bridge 覆盖率 | 84.38% |

### 实现中修正的缺陷

1. `$errors` 与 PowerShell 自动变量 `$Error` 冲突 → 改名 `$errorList`
2. PowerShell 7.6 的 `@($list[object])` 抛 "Argument types do not match" → 改 `.ToArray()`
3. `StrictMode 2` 下访问不存在的 PSCustomObject 属性抛错 → StrictMode 1 + `PSObject.Properties` 安全读取
4. **纯注释命令被 `POLICY_DENIED`** → `pathEvidence` 贯通（分级与策略共用同一份事实）

### 已知遗留

见 `docs/03-verification/TEST-REPORT-cl002.md` §7（死循环无法 Stop、执行结果未结构化、会话状态不保留、错误消息本地化、runAsAdmin 仅判级）。

---

## CL-001 底座 `@win-mcp/core` v0.1.0

| 项 | 内容 |
|---|---|
| 状态 | ✅ 完成（2026-11-26） |
| 类型 | feat（新项目首版） |
| 关联需求 | FR-101 ~ FR-109、NFR-1 ~ NFR-7 |

### 交付内容

**文档（先于代码）**
- `docs/01-investigation/PROJECT-OVERVIEW.md`
- `docs/02-design/REQUIREMENT-v0.1.0.md`
- `docs/02-design/TECHNICAL-SOLUTION-core.md`
- `docs/02-design/TEST-PLAN-v0.1.0.md`
- `docs/03-verification/TEST-REPORT-v0.1.0.md`
- `docs/04-peripherals/DEPLOYMENT-GUIDE.md`、`USER-GUIDE.md`

**代码（`packages/core/src`）**
- contracts：`risk.ts` / `errors.ts` / `capability.ts` / `envelope.ts` / `index.ts`
- registry：`cap.ts` / `registry.ts`
- classify：`vocab.ts` / `parser.ts` / `command.ts`
- policy：`glob.ts` / `defaults.ts` / `engine.ts`
- approval：`hash.ts` / `store.ts` / `policy-control.ts` / `gate.ts`
- audit：`chain.ts`
- guard：`expect.ts` / `ledger.ts`
- taskmgr：`semaphore.ts`
- transport：`gateway.ts`
- util：`ids.ts`；`index.ts`

**测试与工具**
- `packages/core/tests/*.test.ts`（9 文件 / **106 条**）
- `scripts/smoke.mjs`（12 项冒烟）
- `scripts/verify-doc-api.mjs`（37 个关键 API 文档-代码一致性）
- `examples/demo-server.mjs`、`examples/client-config.json`

**工程**
- `package.json`（workspaces）、`tsconfig.base.json`、`packages/core/tsconfig.json`、`vitest.config.ts`、`.gitignore`、`README.md`

### 验证结果

| 关卡 | 结果 |
|---|---|
| `npm run typecheck` | 0 error（strict + noUncheckedIndexedAccess） |
| `npm run build` | 成功 |
| `npm test` | **106 passed / 9 files，0 skip** |
| `npm run smoke` | **12/12** |
| `npm run verify:docs` | 37 个关键 API 对齐 |
| 核心模块覆盖率 | classify 93.5% / policy 97.3% / approval 91.0% / audit 96.8% / guard 92.0% / taskmgr 100% |

### 实现中修正的缺陷

1. 空命令/动态调用未标 `blocked` → 末尾统一 `blockReasons.length>0 → blocked`
2. 审计 `entries()` 浅拷贝可被外部改写 → `structuredClone`
3. 工具参数被 zod strip → schema `.passthrough()`
4. `policyControl` 能力无法经 MCP 调用 → 网关分支 + `PolicyControlProvider`

### 已知遗留

见 `docs/03-verification/TEST-REPORT-v0.1.0.md` 第 7 节（真 AST 未接、真实系统写未验证、HTTP 分支仅冒烟覆盖等）。