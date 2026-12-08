# 测试用例清单（TEST-CASES）

> 版本 v0.35.0 · 2026-12-08 · DDD Phase 2.3
> 由测试文件自动生成（`it('<编号> <标题>')`），与 `npm test` 的用例一一对应。
> 编号规则见 `TEST-PLAN-v0.25.0.md` §2；分组理由（为什么这样分）见 §3。
> 真机冒烟的用例（`RR`/`BF`/`SK`/`API`/`LN`）不在本表 —— 它们需要干净桌面，清单在各自脚本里。

## core · 治理链（115 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `REG-001` | 三段式 ID 合法 | `registry.test.ts` |
| `REG-002` | 缺段非法 | `registry.test.ts` |
| `REG-003` | 未知域非法 | `registry.test.ts` |
| `REG-004` | 大写与空格非法 | `registry.test.ts` |
| `REG-005` | 默认值归一 | `registry.test.ts` |
| `REG-006` | destructivePath 附加命令黑名单兜底 | `registry.test.ts` |
| `REG-007` | 重复注册抛错 | `registry.test.ts` |
| `REG-008` | 按域分组 | `registry.test.ts` |
| `REG-009` | L0 自动推导 readOnlyHint | `registry.test.ts` |
| `REG-010` | 静态 risk 与 readOnly 冲突即失败 | `registry.test.ts` |
| `CLS-001` | 只读命令 L0 | `classify.test.ts` |
| `CLS-002` | 用户域写命令 L1 | `classify.test.ts` |
| `CLS-003` | 越界写升级 L2 | `classify.test.ts` |
| `CLS-004` | 无明确路径的写升级 L2 | `classify.test.ts` |
| `CLS-005` | 破坏性命令 L2 | `classify.test.ts` |
| `CLS-006` | 高危命令 L3 | `classify.test.ts` |
| `CLS-007` | stop-/restart- 前缀规则 L3 | `classify.test.ts` |
| `CLS-008` | 未知命令按 L2 保守处理 | `classify.test.ts` |
| `CLS-009` | 机器级注册表路径升 L2 | `classify.test.ts` |
| `CLS-010` | 硬禁 iex | `classify.test.ts` |
| `CLS-011` | 硬禁 -enc 外壳 | `classify.test.ts` |
| `CLS-012` | 硬禁 DownloadString | `classify.test.ts` |
| `CLS-013` | 硬禁 exit | `classify.test.ts` |
| `CLS-014` | 提权 + 写 → L3 | `classify.test.ts` |
| `CLS-015` | 提权 + 只读 → 至少 L2 | `classify.test.ts` |
| `CLS-016` | 语法错误 fail-closed 为 L3 | `classify.test.ts` |
| `CLS-017` | 超长命令被拒 | `classify.test.ts` |
| `CLS-018` | 空命令被拒 | `classify.test.ts` |
| `CLS-019` | 多命令取最大风险 | `classify.test.ts` |
| `CLS-020` | 可注入 AST 解析器 | `classify.test.ts` |
| `CLS-021` | 用户域判定 | `classify.test.ts` |
| `CLS-022` | 解析器异常按 L3 拒绝 | `classify.test.ts` |
| `CLS-023` | 动态调用被拒 | `classify.test.ts` |
| `POL-001` | ** 跨分隔符 | `policy.test.ts` |
| `POL-002` | * 不跨分隔符 | `policy.test.ts` |
| `POL-003` | 目录自身匹配（补尾分隔符） | `policy.test.ts` |
| `POL-004` | 大小写不敏感 | `policy.test.ts` |
| `POL-005` | 路径黑名单拒绝优先（不是审批） | `policy.test.ts` |
| `POL-006` | 命令黑名单 | `policy.test.ts` |
| `POL-007` | 命令内嵌路径受路径策略约束 | `policy.test.ts` |
| `POL-008` | 注册表写默认仅 HKCU | `policy.test.ts` |
| `POL-009` | 注册表读允许 HKLM\\SOFTWARE | `policy.test.ts` |
| `POL-010` | 受保护进程禁止操作 | `policy.test.ts` |
| `POL-011` | 风险封顶仅在显式声明 maxRisk 时生效 | `policy.test.ts` |
| `POL-012` | L2 未批准需审批 | `policy.test.ts` |
| `POL-013` | autoApprove 默认关闭 | `policy.test.ts` |
| `POL-014` | autoApprove 只放行 <= 配置上限 | `policy.test.ts` |
| `POL-015` | forceApproval 覆盖 autoApprove | `policy.test.ts` |
| `POL-016` | 数组并集：用户无法删除红线 | `policy.test.ts` |
| `POL-017` | 非法能力 ID 直接拒绝 | `policy.test.ts` |
| `POL-018` | 命令白名单启用时未命中即拒绝 | `policy.test.ts` |
| `POL-019` | 路径白名单命中用户区放行 | `policy.test.ts` |
| `POL-020` | 路径白名单外拒绝 | `policy.test.ts` |
| `POL-021` | 提供 pathEvidence 时命令原文路径不参与判定（注释场景不误拒） | `policy.test.ts` |
| `POL-022` | pathEvidence 命中黑名单仍然拒绝 | `policy.test.ts` |
| `POL-023` | URL 参数不参与文件路径策略 | `policy.test.ts` |
| `POL-024` | 显式路径参数不受 pathEvidence 影响 | `policy.test.ts` |
| `APR-001` | canonical 与键序无关 | `approval.test.ts` |
| `APR-002` | 嵌套结构稳定 | `approval.test.ts` |
| `APR-003` | 创建 pending | `approval.test.ts` |
| `APR-004` | 同能力同参消费成功 | `approval.test.ts` |
| `APR-005` | 能力 ID 不符即作废 | `approval.test.ts` |
| `APR-006` | 参数变化即掉包 | `approval.test.ts` |
| `APR-007` | 凭证一次性 | `approval.test.ts` |
| `APR-008` | TTL 过期作废 | `approval.test.ts` |
| `APR-009` | sweep 清理过期条目 | `approval.test.ts` |
| `APR-010` | 放权判定为 loosen → L3 + forceApproval | `approval.test.ts` |
| `APR-011` | 收紧判定为 tighten → L1 | `approval.test.ts` |
| `APR-012` | 不变判定 | `approval.test.ts` |
| `APR-013` | L2 → L3 属放权 | `approval.test.ts` |
| `AUD-001` | 追加并串联 prevHash | `audit.test.ts` |
| `AUD-002` | 链校验通过 | `audit.test.ts` |
| `AUD-003` | 篡改可检出并定位 | `audit.test.ts` |
| `AUD-004` | 敏感参数脱敏且长串截断 | `audit.test.ts` |
| `AUD-005` | entries 返回副本，不暴露内部状态 | `audit.test.ts` |
| `AUD-006` | 可按 traceId 检索 | `audit.test.ts` |
| `GRD-001` | equals 通过 | `guard.test.ts` |
| `GRD-002` | equals 失败带 path/expected/actual | `guard.test.ts` |
| `GRD-003` | exists | `guard.test.ts` |
| `GRD-004` | contains 支持字符串与数组 | `guard.test.ts` |
| `GRD-005` | 超过 16 条拒绝（模型输入不可信） | `guard.test.ts` |
| `GRD-006` | unknown 阻断同目标重试 | `guard.test.ts` |
| `GRD-007` | resolve 后允许重试 | `guard.test.ts` |
| `GRD-008` | 其它目标未核销不影响本目标 | `guard.test.ts` |
| `GRD-009` | 重复 actionId 拒绝 | `guard.test.ts` |
| `SEM-001` | DESKTOP 互斥 | `semaphore.test.ts` |
| `SEM-002` | SHELL 上限 3 | `semaphore.test.ts` |
| `SEM-003` | 等待超时抛 TIMEOUT | `semaphore.test.ts` |
| `SEM-004` | release 幂等 | `semaphore.test.ts` |
| `SEM-005` | stats 反映排队与上限 | `semaphore.test.ts` |
| `GAT-001` | L0 直放，不产生审批 | `gate.test.ts` |
| `GAT-002` | L2 首次拦截：不执行、返回 approvalId | `gate.test.ts` |
| `GAT-003` | 原样重发成功执行 | `gate.test.ts` |
| `GAT-004` | 改参数即掉包 | `gate.test.ts` |
| `GAT-005` | 凭证一次性（二次使用失败） | `gate.test.ts` |
| `GAT-006` | 硬禁在进审批链前失败，不返回 approvalId | `gate.test.ts` |
| `GAT-007` | 策略拒绝不入审批（黑名单不可审批绕过） | `gate.test.ts` |
| `GAT-008` | 放权强制审批，即使 autoApprove 已开启 | `gate.test.ts` |
| `GAT-009` | 全流程后审计链完整 | `gate.test.ts` |
| `GAT-010` | effectState 透传 | `gate.test.ts` |
| `GAT-011` | policyControl 能力禁止走普通执行路径 | `gate.test.ts` |
| `GAT-012` | 动态能力缺少判级器时 fail-closed | `gate.test.ts` |
| `GAT-013` | 执行异常记为 failed 且链完整 | `gate.test.ts` |
| `GAT-014` | TIMEOUT 错误码识别 | `gate.test.ts` |
| `GAT-015` | 动态判级提供空路径证据时，命令文本里的路径不触发策略拒绝 | `gate.test.ts` |
| `GAT-016` | 动态判级提供命中的路径证据时仍被策略拒绝 | `gate.test.ts` |
| `GWY-001` | 审批请求不置 isError（否则宿主会隐藏审批卡） | `gateway.test.ts` |
| `GWY-002` | 策略拒绝置 isError=true | `gateway.test.ts` |
| `GWY-003` | 成功结果无 isError 且 structuredContent 完整 | `gateway.test.ts` |
| `GWY-004` | instructions 超长即拒绝启动 | `gateway.test.ts` |
| `GWY-005` | 正常构造 McpServer | `gateway.test.ts` |
| `GWY-006` | 非回环绑定被拒绝 | `gateway.test.ts` |
| `GWY-007` | allowRemote=true 时允许绑非回环地址 | `gateway.test.ts` |
| `GWY-008` | 设了 token 时 /mcp 缺少 Authorization 返回 401 | `gateway.test.ts` |
| `GWY-009` | 带正确 token 可进入 /mcp，带错的仍是 401 | `gateway.test.ts` |

## core · 桥与计划（42 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `PRO-001` | 编码为单行 JSON + 换行 | `protocol.test.ts` |
| `PRO-002` | 解析成功响应 | `protocol.test.ts` |
| `PRO-003` | 解析失败响应（含 details） | `protocol.test.ts` |
| `PRO-004` | 非协议内容一律返回 undefined（横幅/空行/半行 JSON） | `protocol.test.ts` |
| `PRO-005` | 结构不合法的响应被拒 | `protocol.test.ts` |
| `PRO-006` | id 为 null 的失败响应可解析（服务端无法定位请求） | `protocol.test.ts` |
| `BRG-001` | start 返回 info 并完成 ping/info 握手 | `bridge.test.ts` |
| `BRG-002` | call 通过 id 匹配响应 | `bridge.test.ts` |
| `BRG-003` | 请求超时抛 TIMEOUT 且清理 pending | `bridge.test.ts` |
| `BRG-004` | 桥退出时 pending 全部失败 | `bridge.test.ts` |
| `BRG-005` | 非协议行被忽略，不影响正常请求 | `bridge.test.ts` |
| `BRG-006` | 远端 ok:false 转 BRIDGE_REMOTE | `bridge.test.ts` |
| `BRG-007` | pwsh 缺失时回退 powershell | `bridge.test.ts` |
| `BRG-008` | 两种可执行文件都不可用 → BRIDGE_UNAVAILABLE | `bridge.test.ts` |
| `BRG-009` | stop 之后 call 抛 BRIDGE_UNAVAILABLE | `bridge.test.ts` |
| `BRG-010` | 迟到响应被丢弃，不产生未处理异常 | `bridge.test.ts` |
| `AST-001` | info 返回版本与提权状态 | `ast-bridge.test.ts` |
| `AST-002` | 语法错误带行列号 | `ast-bridge.test.ts` |
| `AST-003` | 注释与 here-string 不被当作命令（修复 fallback 误升） | `ast-bridge.test.ts` |
| `AST-004` | 双引号路径被采集（ExpandableString） | `ast-bridge.test.ts` |
| `AST-005` | 动态调用被识别 | `ast-bridge.test.ts` |
| `AST-006` | 真 AST 判级：破坏性命令 L2 | `ast-bridge.test.ts` |
| `AST-007` | 真 AST 判级：纯注释 L0（fallback 会误判 L2） | `ast-bridge.test.ts` |
| `AST-008` | classifier 对硬禁命令返回 COMMAND_BLOCKED | `ast-bridge.test.ts` |
| `AST-009` | 桥未启动时 classifier fail-closed 为 PREFLIGHT_UNAVAILABLE | `ast-bridge.test.ts` |
| `AST-010` | 提权只读命令升到至少 L2 | `ast-bridge.test.ts` |
| `AST-011` | 注释命令经 classifier 返回空路径证据（供 policy 使用） | `ast-bridge.test.ts` |
| `AST-012` | 真实路径命令经 classifier 返回路径证据 | `ast-bridge.test.ts` |
| `PLN-001` | add 生成 planId 与过期时间 | `plan.test.ts` |
| `PLN-002` | 相同参数消费成功并返回计划 | `plan.test.ts` |
| `PLN-003` | 一次性：第二次消费 PLAN_NOT_FOUND | `plan.test.ts` |
| `PLN-004` | 参数被改动 → PLAN_MISMATCH，且不消耗计划 | `plan.test.ts` |
| `PLN-005` | 参数 key 顺序不同但语义相同 → 允许（规范化指纹） | `plan.test.ts` |
| `PLN-006` | 操作名不一致 → PLAN_MISMATCH | `plan.test.ts` |
| `PLN-007` | 过期 → PLAN_EXPIRED 并清理 | `plan.test.ts` |
| `PLN-008` | 空 planId → PLAN_NOT_FOUND（带可执行提示） | `plan.test.ts` |
| `PLN-009` | 超出容量时淘汰最旧的 | `plan.test.ts` |
| `PLN-010` | prune 清掉过期项，clear 清空 | `plan.test.ts` |
| `PLN-011` | 默认 ttl 是 5 分钟 | `plan.test.ts` |
| `PLN-012` | 计划对象原样返回（不深拷贝也不改写） | `plan.test.ts` |
| `PLN-013` | 未使用的 planId 不影响其它计划 | `plan.test.ts` |
| `PLN-014` | 时间来源可注入（便于确定性测试） | `plan.test.ts` |

## core · 桌面域（88 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `DGT-001` | 退出码映射：10/11/12/13 | `desktop-gate.test.ts` |
| `DGT-002` | 崩溃/异常退出码一律 unavailable（fail closed） | `desktop-gate.test.ts` |
| `DGT-003` | seconds=0 不弹窗直接放行 | `desktop-gate.test.ts` |
| `DGT-004` | 对话框以独立进程启动且不共享 stdio | `desktop-gate.test.ts` |
| `DGT-005` | 用户拒绝 → deny | `desktop-gate.test.ts` |
| `DGT-006` | 倒计时无应答 → timeout（自动放行） | `desktop-gate.test.ts` |
| `DGT-007` | 启动失败 → unavailable | `desktop-gate.test.ts` |
| `DGT-008` | 对话框挂起（超过 seconds+grace）→ unavailable，不是 timeout | `desktop-gate.test.ts` |
| `DGT-009` | 固定 runner 便于测试与无人值守 | `desktop-gate.test.ts` |
| `DGT-010` | other 类不受门控，不触发同意 | `desktop-gate.test.ts` |
| `DGT-011` | balanced 下 direct 需要同意并建立租约 | `desktop-gate.test.ts` |
| `DGT-012` | 租约有效期内不再重复弹窗 | `desktop-gate.test.ts` |
| `DGT-013` | 用户拒绝 → CONTROL_DENIED 且不建立租约 | `desktop-gate.test.ts` |
| `DGT-014` | 对话框不可用 → CONTROL_DENIED（fail closed） | `desktop-gate.test.ts` |
| `DGT-015` | 无交互会话时提示可关闭弹窗 | `desktop-gate.test.ts` |
| `DGT-016` | 倒计时无应答建立租约但标记 consent=timeout | `desktop-gate.test.ts` |
| `DGT-017` | 用户夺回控制 → USER_CONTROL 且租约撤销 | `desktop-gate.test.ts` |
| `DGT-018` | 租约空闲超时后重新征求同意 | `desktop-gate.test.ts` |
| `DGT-019` | release 后重新需要同意 | `desktop-gate.test.ts` |
| `DGT-020` | setPolicy 写入并返回前后值；非法值被拒 | `desktop-gate.test.ts` |
| `DGT-021` | status 披露策略、租约剩余与解释性说明 | `desktop-gate.test.ts` |
| `DGT-022` | run 在成功后刷新租约活动时间，避免把自己输入误判为夺回 | `desktop-gate.test.ts` |
| `DGT-023` | 合法 ref 解析出快照与序号 | `desktop-gate.test.ts` |
| `DGT-024` | 裸 ref / 空值 / 非字符串被拒 | `desktop-gate.test.ts` |
| `DGT-025` | formatRef 与 parseRef 互逆 | `desktop-gate.test.ts` |
| `DGT-026` | isRef 只认完整形式 | `desktop-gate.test.ts` |
| `DGT-027` | refHint 点出裸 ref 的缺快照 id 问题 | `desktop-gate.test.ts` |
| `DPL-001` | 直接输入类归为 direct | `desktop-policy.test.ts` |
| `DPL-002` | 只读类归为 other | `desktop-policy.test.ts` |
| `DPL-003` | mode 细分生效：close 是 possible，activate 是 direct | `desktop-policy.test.ts` |
| `DPL-004` | 未登记能力按 direct 处理（fail closed） | `desktop-policy.test.ts` |
| `DPL-005` | mode 未登记时用 fallback | `desktop-policy.test.ts` |
| `DPL-006` | relaxed 只拦 direct | `desktop-policy.test.ts` |
| `DPL-007` | balanced 拦 direct + possible | `desktop-policy.test.ts` |
| `DPL-008` | strict 除免检能力外一律拦 | `desktop-policy.test.ts` |
| `DPL-009` | 免检能力在任何策略下都不拦，避免查状态本身要授权 | `desktop-policy.test.ts` |
| `DPL-010` | 未登记能力在 strict 之外也要求门控 | `desktop-policy.test.ts` |
| `DPL-011` | 策略值校验 | `desktop-policy.test.ts` |
| `DPL-012` | 覆盖检查能报出未登记能力 | `desktop-policy.test.ts` |
| `DIN-001` | show 以独立进程启动，参数含秒数与脚本路径 | `desktop-indicator.test.ts` |
| `DIN-002` | 秒数至少 1（避免 0 让覆盖层立刻消失） | `desktop-indicator.test.ts` |
| `DIN-003` | hide 会 kill 且 active 归位 | `desktop-indicator.test.ts` |
| `DIN-004` | 重复 show 会先释放上一个进程（不叠加覆盖层） | `desktop-indicator.test.ts` |
| `DIN-005` | disabled 时不 spawn | `desktop-indicator.test.ts` |
| `DIN-006` | 启动异常只上报，不抛出（指示器是装饰） | `desktop-indicator.test.ts` |
| `DIN-007` | noop 实现满足接口 | `desktop-indicator.test.ts` |
| `DIN-008` | 取得租约时点亮指示器，release 时熄灭 | `desktop-indicator.test.ts` |
| `DIN-009` | 用户夺回时熄灭指示器 | `desktop-indicator.test.ts` |
| `DIN-010` | 租约空闲超时也熄灭 | `desktop-indicator.test.ts` |
| `UEV-001` | 解析 READY / EVT / DONE 三种行 | `uia-events.test.ts` |
| `UEV-002` | 跨 chunk 断开的行要能拼起来（TCP 分段） | `uia-events.test.ts` |
| `UEV-003` | 坏 JSON 行被跳过，不影响其它事件 | `uia-events.test.ts` |
| `UEV-004` | 没有 DONE 就退出 → unavailableReason 带上 stderr 尾部 | `uia-events.test.ts` |
| `UEV-005` | spawn 本身抛异常 → 不抛出，返回 unavailableReason | `uia-events.test.ts` |
| `UEV-006` | 参数被夹到合法区间，且工具名/脚本路径进命令行 | `uia-events.test.ts` |
| `UEV-007` | 达到 maxEvents 时标记 truncated | `uia-events.test.ts` |
| `UEV-008` | property:* 行带新值，且与结构事件混在同一个列表里 | `uia-events.test.ts` |
| `UEV-009` | events 参数把 property 传进命令行 | `uia-events.test.ts` |
| `REC-001` | 连续字符聚合成一个 type | `recorder.test.ts` |
| `REC-002` | 间隔超过 1.5 秒就断开成两个 type | `recorder.test.ts` |
| `REC-003` | 点击会打断正在累积的文本 | `recorder.test.ts` |
| `REC-004` | captureText=false 时不聚合，每个按键各记一条（不含内容） | `recorder.test.ts` |
| `REC-005` | 特殊键即便开了 captureText 也单独成 key（char 为空） | `recorder.test.ts` |
| `REC-006` | 点击保留元素语义与窗口归属（前面自动补一条 focus） | `recorder.test.ts` |
| `REC-007` | 滚轮带上增量 | `recorder.test.ts` |
| `REC-008` | 窗口切换会插 focus（同一窗口连续动作不重复插） | `recorder.test.ts` |
| `REC-009` | 拿不到窗口句柄时不臆造 focus | `recorder.test.ts` |
| `REC-010` | diffText 用前缀/后缀夹逼，组字替换能还原成"插入了什么" | `recorder.test.ts` |
| `REC-011` | deriveEdits 按"连续输入段"取差：组字过程只留最终结果，不同元素互不干扰 | `recorder.test.ts` |
| `REC-012b` | 停顿超过 1.5 秒会切成两段输入 | `recorder.test.ts` |
| `REC-013c` | 稠密采样（每 120ms）下停顿仍能切段（切段依据是"值变化时刻"，不是采样时刻） | `recorder.test.ts` |
| `REC-014` | 有采样结果时用 uia-diff 文本，ASCII 字符键不再单独成步（特殊键保留） | `recorder.test.ts` |
| `REC-015` | 没有采样结果时退回 keymap（英文仍可用） | `recorder.test.ts` |
| `REC-016` | 采样时间戳与钩子时间戳合并后按时间重排 | `recorder.test.ts` |
| `REC-017` | 纯删除也产出 edit（否则重放少删一次） | `recorder.test.ts` |
| `REC-018b` | 纯删除 → 只生成 delete 步，不产生空 type | `recorder.test.ts` |
| `REC-019` | 替换（先删后插）生成 delete + type，顺序正确 | `recorder.test.ts` |
| `REC-020` | 纯插入不产生多余 delete 步 | `recorder.test.ts` |
| `REC-021` | 删除段超过 200 截断并标 truncated | `recorder.test.ts` |
| `REC-022` | 差分模式下 Backspace/Delete/Enter 不再单独成 key 步（避免双重删除/双换行） | `recorder.test.ts` |
| `REC-023` | 非差分模式仍保留 Backspace（keymap 路径靠它删除） | `recorder.test.ts` |
| `REC-024` | 真实"全选替换"链路：采样 → 差分 → delete+type | `recorder.test.ts` |
| `REC-025` | 存取一致 | `recorder.test.ts` |
| `REC-026` | TTL 过期后取不到 | `recorder.test.ts` |
| `REC-027` | 取用会续期（正在用的录制不该过期） | `recorder.test.ts` |
| `REC-028` | 超过上限时淘汰最旧的 | `recorder.test.ts` |
| `REC-029` | list 返回概要而不是完整动作（避免大对象被反复序列化） | `recorder.test.ts` |
| `REC-030` | remove 可显式删除 | `recorder.test.ts` |

## core · 新增组件（35 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `SKL-001` | 每个 ### 小节变成一个 prompt，标题去掉引号 | `skills-surface.test.ts` |
| `SKL-002` | 只抽 SOP 段，不要做段不算 prompt | `skills-surface.test.ts` |
| `SKL-003` | 没有 SOP 段时返回空数组（不抛错） | `skills-surface.test.ts` |
| `SKL-004` | 空小节被跳过（标题后立刻是下一个标题） | `skills-surface.test.ts` |
| `SKL-005` | 加载 win-<server>/SKILL.md 并解析出 prompt | `skills-surface.test.ts` |
| `SKL-006` | 目录不存在时返回 null，不抛错 | `skills-surface.test.ts` |
| `SKL-007` | listSkillServers 只认含 SKILL.md 的子目录 | `skills-surface.test.ts` |
| `SKL-008` | 汇总总数 / 风险分布 / 逐项元数据 | `skills-surface.test.ts` |
| `SKL-009` | 注册 1 个 skills 资源 + 1 个能力清单 + N 个 prompt | `skills-surface.test.ts` |
| `SKL-010` | 没有 skills 目录时仍注册能力清单（tools 不受影响） | `skills-surface.test.ts` |
| `SKL-011` | resolveSkillsRoot 从入口向上找到 skills/ 目录 | `skills-surface.test.ts` |
| `SKL-012` | 有 HANDBOOK.md 时多注册一个 handbooks resource | `skills-surface.test.ts` |
| `SKL-013` | 没有 HANDBOOK.md 时不注册 handbooks resource | `skills-surface.test.ts` |
| `LAN-001` | 不同函数名路由到不同 lane，各自只收到自己的调用 | `lane-router.test.ts` |
| `LAN-002` | 慢 lane 不阻塞快 lane（并发时快调用先返回） | `lane-router.test.ts` |
| `LAN-003` | lane 懒启动：没调用过的 lane 不创建 | `lane-router.test.ts` |
| `LAN-004` | status 汇总各 lane（running/restarts/pending 相加） | `lane-router.test.ts` |
| `LAN-005` | stop 会停掉所有已创建的 lane | `lane-router.test.ts` |
| `LAN-006` | 桌面分道规则：UIA/输入走 uia，窗口/截图走 main | `lane-router.test.ts` |
| `AUD-001` | 默认为纯内存，不写文件 | `audit-file.test.ts` |
| `AUD-002` | 配了 file 就追加 NDJSON，一行一条且已脱敏 | `audit-file.test.ts` |
| `AUD-003` | 重启后从文件续接：seq 与 prevHash 不断链 | `audit-file.test.ts` |
| `AUD-004` | 篡改中间一行 → verifyFile 指出断点 | `audit-file.test.ts` |
| `AUD-005` | 落盘失败只降级不抛错（路径是目录） | `audit-file.test.ts` |
| `AUD-006` | verifyFile 容忍空文件与不存在的文件 | `audit-file.test.ts` |
| `AUD-007` | 尾部损坏时不接旧链（从新链开始，且说明原因） | `audit-file.test.ts` |
| `ENV-001` | 解析 KEY=VALUE、空行与 # 注释 | `env.test.ts` |
| `ENV-002` | 支持 export 前缀与两侧引号 | `env.test.ts` |
| `ENV-003` | 双引号内的 \\n 转义生效，单引号内保持原样 | `env.test.ts` |
| `ENV-004` | 未加引号时行尾 " #" 之后是注释 | `env.test.ts` |
| `ENV-005` | 非法行被跳过（无等号、键名不合法） | `env.test.ts` |
| `ENV-006` | loadDotEnv 写入 process.env，但不覆盖已存在的值 | `env.test.ts` |
| `ENV-007` | 文件不存在时返回 loaded=false，不抛错 | `env.test.ts` |
| `ENV-008` | findEnvFile 优先使用 WIN_MCP_ENV_FILE 指定的路径 | `env.test.ts` |
| `ENV-009` | 日志描述敏感键时只给长度，不泄露值 | `env.test.ts` |

## servers · system / shell（24 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `SYS-001` | 注册 13 个能力且风险标注正确 | `system.test.ts` |
| `SYS-002` | system.info.get 直放并返回真实系统信息 | `system.test.ts` |
| `SYS-003` | system.service.list 过滤有效 | `system.test.ts` |
| `SYS-004` | system.service.control 首次拦截为 APPROVAL_REQUIRED 且未执行 | `system.test.ts` |
| `SYS-005` | 受保护进程被策略拒绝（审批不可绕过） | `system.test.ts` |
| `SYS-006` | HKLM 注册表写入被策略拒绝 | `system.test.ts` |
| `SYS-007` | 注册表读取返回真实值 | `system.test.ts` |
| `SHL-001` | 只读命令 L0 | `shell.test.ts` |
| `SHL-002` | 可逆写 L1 | `shell.test.ts` |
| `SHL-003` | 删除类 L2 | `shell.test.ts` |
| `SHL-004` | sudo 类 L3 | `shell.test.ts` |
| `SHL-005` | 未知命令保守 L2 | `shell.test.ts` |
| `SHL-006` | 硬禁 rm -rf / | `shell.test.ts` |
| `SHL-007` | 硬禁 curl | sh | `shell.test.ts` |
| `SHL-008` | 硬禁 eval | `shell.test.ts` |
| `SHL-009` | 系统目录写入升 L3 | `shell.test.ts` |
| `SHL-010` | git push 升 L2 | `shell.test.ts` |
| `SHL-011` | shell.info 返回环境（含是否提权） | `shell.test.ts` |
| `SHL-012` | shell.analyze 对硬禁命令返回 blocked（不执行） | `shell.test.ts` |
| `SHL-013` | shell.invoke 硬禁命令 → COMMAND_BLOCKED 且无 approvalId | `shell.test.ts` |
| `SHL-014` | shell.invoke 只读命令直放并返回输出 | `shell.test.ts` |
| `SHL-015` | shell.invoke 破坏性命令需审批 | `shell.test.ts` |
| `SHL-016` | 非提权会话 runAsAdmin → ADMIN_REQUIRED | `shell.test.ts` |
| `SHL-017` | shell.bash 执行只读命令（如无 Git-Bash 则跳过） | `shell.test.ts` |

## servers · apps / resource（36 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `APL-001` | 已安装 → no-changes | `apps-plan.test.ts` |
| `APL-002` | 未安装 + install → ready | `apps-plan.test.ts` |
| `APL-003` | winget 不可用 → blocked 且整份拒绝 | `apps-plan.test.ts` |
| `APL-004` | 显示名（含空格）→ blocked | `apps-plan.test.ts` |
| `APL-005` | 卸载未安装的包 → no-changes | `apps-plan.test.ts` |
| `APL-006` | 卸载已安装的包 → ready | `apps-plan.test.ts` |
| `APL-007` | 混合：一个已装一个未装 → ready 且各自归类 | `apps-plan.test.ts` |
| `APL-008` | 大小写不同也算已安装 | `apps-plan.test.ts` |
| `APL-009` | 空 ids → blocked | `apps-plan.test.ts` |
| `APL-010` | install 标记需要管理员 | `apps-plan.test.ts` |
| `APL-011` | plan 返回 planId 且不执行任何 winget 写操作 | `apps-plan.test.ts` |
| `APL-012` | apply：blocked 计划 → PLAN_BLOCKED，不调用 winget | `apps-plan.test.ts` |
| `APL-013` | apply：no-changes 计划 → NO_CHANGES 且零执行 | `apps-plan.test.ts` |
| `APL-014` | apply：planId 复用（一次性）→ PLAN_NOT_FOUND | `apps-plan.test.ts` |
| `APL-015` | apply：参数与预览不一致 → PLAN_MISMATCH | `apps-plan.test.ts` |
| `APL-016` | apply：真实执行路径逐项记录，失败不中断后续 | `apps-plan.test.ts` |
| `ARS-001` | apps 8 个、resource 9 个，ID 全部三段式 | `apps-resource.test.ts` |
| `ARS-002` | 写操作为 L2 | `apps-resource.test.ts` |
| `ARS-003` | apps.list.installed 返回真实应用 | `apps-resource.test.ts` |
| `ARS-004` | apps.winget.info 返回可用性 | `apps-resource.test.ts` |
| `ARS-005` | apps.winget.install 首次拦截为 APPROVAL_REQUIRED（不执行） | `apps-resource.test.ts` |
| `ARS-006` | resource.metrics.get 返回合理指标 | `apps-resource.test.ts` |
| `ARS-007` | resource.disk.space 返回卷信息 | `apps-resource.test.ts` |
| `ARS-008` | resource.cleanup.analyze 只读统计 | `apps-resource.test.ts` |
| `ARS-009` | resource.cleanup.execute 首次拦截为 APPROVAL_REQUIRED（不删除） | `apps-resource.test.ts` |
| `RTN-001` | 可应用的 key → ready，且快照在 apply 之前建立 | `resource-tune.test.ts` |
| `RTN-002` | 未提权 + 需要管理员的 key → blocked 并说明原因 | `resource-tune.test.ts` |
| `RTN-003` | 未知 key → blocked（目录是白名单，不接受任意注册表写入） | `resource-tune.test.ts` |
| `RTN-004` | blocked 计划执行 → PLAN_BLOCKED，不调用 apply | `resource-tune.test.ts` |
| `RTN-005` | ready 计划执行 → 调用 apply，带 snapshotId 与回滚提示 | `resource-tune.test.ts` |
| `RTN-006` | keys 与预览不一致 → PLAN_MISMATCH | `resource-tune.test.ts` |
| `RTN-007` | planId 一次性 | `resource-tune.test.ts` |
| `RTN-008` | 部分失败 → effectState=unknown 并提示可回滚 | `resource-tune.test.ts` |
| `RTN-009` | rollback 把 snapshotId 透传给后端 | `resource-tune.test.ts` |
| `RTN-010` | rollback 的错误码透传（路径注入 → INVALID_PARAMS） | `resource-tune.test.ts` |
| `RTN-011` | catalog / snapshots 只读能力可调用 | `resource-tune.test.ts` |

## servers · desktop（20 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `DBT-001` | 顺序执行多步并汇总 totals | `desktop-batch.test.ts` |
| `DBT-002` | stopOnError=true（默认）首步失败即停 | `desktop-batch.test.ts` |
| `DBT-003` | stopOnError=false 继续执行后续步骤 | `desktop-batch.test.ts` |
| `DBT-004` | 未知 kind 记为失败并给出错误码 | `desktop-batch.test.ts` |
| `DBT-005` | wait 步骤返回命中的 ref；snapshot 步骤返回 snapshotId | `desktop-batch.test.ts` |
| `DBS-001` | desktop 18 个、browser 21 个，ID 三段式；桌面门控表覆盖全部 desktop 能力 | `desktop-browser.test.ts` |
| `DBS-002` | 键鼠类能力都是 L2 且有破坏性标注 | `desktop-browser.test.ts` |
| `DBS-003` | 窗口控制与书签写入为 L2 | `desktop-browser.test.ts` |
| `DBS-004` | 截屏返回 PNG 文件与尺寸 | `desktop-browser.test.ts` |
| `DBS-005` | 窗口列表至少返回一个窗口 | `desktop-browser.test.ts` |
| `DBS-006` | 读剪贴板返回字符串（不写入，避免干扰用户） | `desktop-browser.test.ts` |
| `DBS-007` | 列出浏览器配置文件（可能为空） | `desktop-browser.test.ts` |
| `DBS-008` | 读取第一个配置的书签（无配置则跳过） | `desktop-browser.test.ts` |
| `DBS-009` | 添加书签首次拦截为 APPROVAL_REQUIRED（不写文件） | `desktop-browser.test.ts` |
| `DWT-001` | arm 透传条件并返回 watchId | `desktop-watch.test.ts` |
| `DWT-002` | arm 时条件已满足 → 带 warning | `desktop-watch.test.ts` |
| `DWT-003` | status 必须带 watchId | `desktop-watch.test.ts` |
| `DWT-004` | status 把未命中结果原样返回 | `desktop-watch.test.ts` |
| `DWT-005` | cancel / list 分派到对应函数 | `desktop-watch.test.ts` |
| `DWT-006` | 桥的领域错误码透传（未知 watchId） | `desktop-watch.test.ts` |

## servers · browser（91 条）

| 编号 | 用例 | 文件 |
|---|---|---|
| `CDP-001` | 请求带自增 id，响应按 id 匹配 | `cdp.test.ts` |
| `CDP-002` | sessionId 透传到帧里（flatten 模式） | `cdp.test.ts` |
| `CDP-003` | CDP 错误码映射到 CdpError 并保留方法名 | `cdp.test.ts` |
| `CDP-004` | 事件按 method 分发，sessionId 一并给到监听器 | `cdp.test.ts` |
| `CDP-005` | 连接关闭时未完成调用全部 reject | `cdp.test.ts` |
| `CDP-006` | 关闭后再发送直接拒绝 | `cdp.test.ts` |
| `CDP-007` | 超时抛 CDP_TIMEOUT | `cdp.test.ts` |
| `CDP-008` | 非法 JSON 帧被静默丢弃，不影响后续响应 | `cdp.test.ts` |
| `CDP-009` | targetIdOf 兼容 /json/list 的 id 与 Target.getTargets 的 targetId | `cdp.test.ts` |
| `CDP-010` | pickPageTarget 跳过非 page 类型 | `cdp.test.ts` |
| `CDP-011` | 回环主机名可互换（TUN 与 ::1 差异的兜底） | `cdp.test.ts` |
| `CDP-012` | attach 后开启 Page/Runtime 域 | `cdp.test.ts` |
| `CDP-013` | snapshot 把页内下标包装成 @b<N>:e<M> | `cdp.test.ts` |
| `CDP-014` | 跨快照 ref 直接 STALE_REF（不会照着旧下标乱点） | `cdp.test.ts` |
| `CDP-015` | 裸 ref 被拒为 INVALID_PARAMS | `cdp.test.ts` |
| `CDP-016` | 元素已从 DOM 移除 → STALE_REF | `cdp.test.ts` |
| `CDP-017` | 动作前断言失败 → GUARD_ASSERTION_FAILED，且不执行动作 | `cdp.test.ts` |
| `CDP-018b` | wait 把条件编进页内脚本，并在超时时返回 matched=false | `cdp.test.ts` |
| `CDP-019c` | wait 缺少全部条件 → INVALID_PARAMS（不白等 10 秒） | `cdp.test.ts` |
| `CDP-020` | expect 里的 ref 属于旧快照 → STALE_REF | `cdp.test.ts` |
| `CDP-021` | @b<N>:e<M> 解析与格式化互逆 | `cdp.test.ts` |
| `CDP-022` | 其它形式一律 null | `cdp.test.ts` |
| `CDP-023` | CdpError 保留可读错误码 | `cdp.test.ts` |
| `CDP-024` | 端口不可达 → PROVIDER_UNAVAILABLE 且提示排查方向 | `cdp.test.ts` |
| `CDP-025` | 点击被覆盖 → OCCLUDED，错误消息给出遮挡元素与两种出路 | `cdp.test.ts` |
| `CDP-026` | force=true 跳过检查（脚本里 force 常量变 true） | `cdp.test.ts` |
| `CDP-027` | hidden / disabled 映射为 INVALID_PARAMS（不是 OCCLUDED） | `cdp.test.ts` |
| `CDP-028` | 快照披露跨域 iframe 数量 | `cdp.test.ts` |
| `OOP-001` | 只在 page session 上开 autoAttach，且带 flatten | `cdp-oopif.test.ts` |
| `OOP-002` | attachedToTarget 合并进快照，节点带 frame 标注 | `cdp-oopif.test.ts` |
| `OOP-003` | 别的 tab 的 iframe 事件不接管 | `cdp-oopif.test.ts` |
| `OOP-004` | 非 iframe 类型的子 target（service_worker）不接管 | `cdp-oopif.test.ts` |
| `OOP-005` | act 把 ref 路由到正确的 session 与 localIndex | `cdp-oopif.test.ts` |
| `OOP-006` | 导航后 OOPIF 映射清空，旧 ref 变 STALE_REF | `cdp-oopif.test.ts` |
| `OOP-007` | detachedFromTarget 移除对应 frame 映射 | `cdp-oopif.test.ts` |
| `OOP-008` | frames() 合并同进程树与 iframe target 两个来源 | `cdp-oopif.test.ts` |
| `OOP-009` | OOPIF 求值失败 → blockedFrames 计数且不再重试 | `cdp-oopif.test.ts` |
| `OCC-001` | 两层都干净时不给节点加任何遮挡字段 | `cdp-occlusion.test.ts` |
| `OCC-002` | 主文档浮层盖住外层 iframe → 内层节点也算被遮挡，且指明盖在外层 | `cdp-occlusion.test.ts` |
| `OCC-003` | 只在内层文档里盖住内层 iframe → 同样检出（这一步以前完全失效） | `cdp-occlusion.test.ts` |
| `OCC-004` | 遮挡检测按父 session 分组求值（宿主 iframe 在父 frame 的文档里） | `cdp-occlusion.test.ts` |
| `OCC-005` | 外层被盖住时，对内层元素 click 返回 OCCLUDED 并说明是嵌套导致 | `cdp-occlusion.test.ts` |
| `OCC-006` | force=true 跳过嵌套遮挡检查 | `cdp-occlusion.test.ts` |
| `OCC-007` | 父 frame 求值失败时不误判为遮挡（判不了 ≠ 遮挡） | `cdp-occlusion.test.ts` |
| `UPL-001` | 非当前快照的 ref → STALE_REF | `cdp-upload.test.ts` |
| `UPL-002` | ref 在当前快照里没有条目 → STALE_REF | `cdp-upload.test.ts` |
| `UPL-003` | 正常上传会先 DOM.enable，再用 returnByValue=false 拿 objectId | `cdp-upload.test.ts` |
| `UPL-004` | OOPIF 里的 file input 用 OOPIF 的 session 与 localIndex | `cdp-upload.test.ts` |
| `UPL-005` | CDP 报"不是 file input" → 转成 INVALID_PARAMS 并说明原因 | `cdp-upload.test.ts` |
| `UPL-006` | 回读数量与请求不一致时如实返回（不假装成功） | `cdp-upload.test.ts` |
| `UPL-007` | 空 files → INVALID_PARAMS，不发任何 CDP 调用 | `cdp-upload.test.ts` |
| `UPL-008` | 第二层（父是 OOPIF）也会被接管，并记录父 session | `cdp-upload.test.ts` |
| `UPL-009` | 未知来源 session 的子 target 不接管 | `cdp-upload.test.ts` |
| `UPL-010` | 父 frame 断开时，整棵子树一起摘掉 | `cdp-upload.test.ts` |
| `BFS-001` | normalize 解析 .. 并统一大小写（Windows） | `browser-fs.test.ts` |
| `BFS-002` | 前缀相同但不是子目录不能算在内 | `browser-fs.test.ts` |
| `BFS-003` | .. 穿越不能绕过默认目录判定 | `browser-fs.test.ts` |
| `BFS-004` | 默认上传目录含用户目录与临时目录 | `browser-fs.test.ts` |
| `BFS-005` | 默认下载目录在 LOCALAPPDATA 下 | `browser-fs.test.ts` |
| `BFS-006` | 默认目录内的文件直接通过 | `browser-fs.test.ts` |
| `BFS-007` | 越界且未确认 → POLICY_DENIED，并告诉调用方怎么继续 | `browser-fs.test.ts` |
| `BFS-008` | 越界但显式确认 → 通过 | `browser-fs.test.ts` |
| `BFS-009` | 相对路径直接拒（避免把 cwd 当基准） | `browser-fs.test.ts` |
| `BFS-010` | 不存在的文件给出明确路径 | `browser-fs.test.ts` |
| `BFS-011` | 目录（非普通文件）被拒 | `browser-fs.test.ts` |
| `BFS-012` | 多个文件里有一个越界 → 整批拒绝（不做部分上传） | `browser-fs.test.ts` |
| `BFS-013` | 超过单文件上限 → POLICY_DENIED，并告知可以调 maxFileBytes | `browser-fs.test.ts` |
| `BFS-014` | 可执行扩展名默认拒绝，allowExecutable 后放行 | `browser-fs.test.ts` |
| `BFS-015` | 改了扩展名的可执行文件（PE 内容 + .txt）按内容拦下 | `browser-fs.test.ts` |
| `BFS-016` | allowedExtensions 白名单之外直接拒 | `browser-fs.test.ts` |
| `BFS-017` | 合计超过总上限 → 拒绝（单文件都没超也没用） | `browser-fs.test.ts` |
| `BFS-018` | 扩展名与内容不一致（png 内容 + .txt）只告警不阻断 | `browser-fs.test.ts` |
| `BFS-019` | 空文件通过但带"表单可能拒收"的告警 | `browser-fs.test.ts` |
| `BFS-020` | 多个正常文件带出 size/kind 汇总 | `browser-fs.test.ts` |
| `BFS-021` | 文件名含双向控制符（RTLO 伪装）直接拒 | `browser-fs.test.ts` |
| `BFS-022` | 压缩包内含可执行文件 → 告警（不阻断） | `browser-fs.test.ts` |
| `BFS-023` | 文档含 VBA 宏工程 → 告警 | `browser-fs.test.ts` |
| `BFS-024` | 干净的压缩包没有任何告警 | `browser-fs.test.ts` |
| `BFS-025` | 符号链接被拒（目标可变，路径校验不作数） | `browser-fs.test.ts` |
| `BFS-026` | 内容是 HTML 但扩展名不是 → suspicious + 提示先登录 | `browser-fs.test.ts` |
| `BFS-027` | 真的下载网页（.html）时不误报 | `browser-fs.test.ts` |
| `BFS-028` | 正常二进制文件没有任何告警 | `browser-fs.test.ts` |
| `BFS-029` | 0 字节与下载取消各自单独说明 | `browser-fs.test.ts` |
| `EVG-001` | 普通抓取放行（读标题/计数/文本） | `browser-eval-guard.test.ts` |
| `EVG-002` | cookie / storage 被拦，并给出命中片段 | `browser-eval-guard.test.ts` |
| `EVG-003` | 网络入口被拦（fetch / XHR / WebSocket / sendBeacon） | `browser-eval-guard.test.ts` |
| `EVG-004` | 动态执行被拦（eval / new Function / import()） | `browser-eval-guard.test.ts` |
| `EVG-005` | 变量名里含 fetch/storage 不误伤 | `browser-eval-guard.test.ts` |
| `EVG-006` | allowSensitive 放行并跳过扫描 | `browser-eval-guard.test.ts` |
| `EVG-007` | 超长脚本只扫前段（不因长度炸正则） | `browser-eval-guard.test.ts` |
| `EVG-008` | 拒绝原因能翻成人话（含类别与替代建议） | `browser-eval-guard.test.ts` |

---

**合计 451 条单元/集成用例**（真机冒烟另计：desktop 18 / uia-events 12 / recorder 19 / plan 16 / tune 12 / api 11 / skills 9 / lanes 6 / acceptance 120）。
