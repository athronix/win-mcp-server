---
name: win-desktop-handbook
description: win-desktop 深度手册：门控与租约、ref 策略、等待三件套、录制回放的边界。
audience: agent
---

# win-desktop 深度手册

> `SKILL.md` 是"用什么"，这份是"为什么这么做、什么时候会踩坑"。
> 内容来自 CL-011 ~ CL-038 的实测（含几次踩到底的坑）。

## 一、门控：它不是"权限"，是"协调"

三档策略（`desktop.control.policy` 可改，L3）：

| 档 | 行为 |
|---|---|
| `relaxed` | 直接放行，只记审计 |
| `balanced`（默认） | 首次直接输入类动作要求租约；有同意框（默认 10 秒倒计时） |
| `strict` | 每次都要求确认 |

**租约语义**：
- 拿到租约后 5 分钟内有效
- **用户移动鼠标/敲键盘即视为接管**（`USER_CONTROL`），下一次直接输入类动作要重新授权
- 返回 `USER_CONTROL` 是**正常语义，不是故障** —— 不要重试，先问用户"要我继续吗"

**一个真实的坑**：外部进程注入的点击（脚本、自动化工具）也会被门控判定成"用户夺回"，
因为门控看的是"空闲时间 < 600ms 且不是我方输入"。所以脚本化调用要么等 >900ms
（`OWN_GRACE_MS`），要么设 `WIN_MCP_DESKTOP_CONSENT_SECONDS=0`。

`desktop.control.state` 随时可查：当前租约、前台窗口、门控档位。
屏幕边缘的琥珀色指示器只是提示，不拦截任何操作（`WIN_MCP_DESKTOP_INDICATOR=0` 可关）。

## 二、ref 与快照策略

```
snapshot(handle) → ref @u3:e12
act(ref) → 返回 via（用了哪种路径）+ resolved（活体命中还是重新识别）
```

- ref 只在本次快照有效；服务端保留最近 8 份
- 裸 `@e8` 会被拒绝 —— 强制先快照
- `STALE_REF` → 重新快照；`AMBIGUOUS_TARGET`（双胞胎）→ 用更精确的 name 或 automationId

**不要为了"保险"每次都重新快照**：一次快照在大窗口上要 300~800ms。
正确做法是"操作前快照一次，操作后只在必要时重新快照"。

## 三、语义动作 vs 键鼠注入

| 方式 | 何时用 | 风险 |
|---|---|---|
| `desktop.ui.act`（UIA 模式） | 有 UIA 控件模式（invoke/toggle/value/selection） | 低，不受窗口位置影响 |
| `desktop.ui.act`（回退鼠标） | 有 ref 但没有控件模式 | 中，需要元素可见且未被遮挡 |
| `desktop.input.send` | 自绘控件（完全拿不到 UIA）、拖拽、组合键 | 高，依赖坐标与焦点 |

`act` 的返回里 `via` 会告诉你走了哪条路。`allowMouseFallback: false` 可强制只走语义路径
（失败就报错，不会偷偷点坐标）。

**键鼠注入的两个事实**：
1. `type` 走 `SendInput` 的 Unicode 通道，**任何语言都能打**（中文/emoji 都行），
   但它绕过了输入法的联想/候选 —— 需要"真实输入法行为"的场景必须人来操作
2. 坐标是物理像素（已按 DPI 感知校正）；多显示器要把虚拟屏幕坐标算进去

## 四、等待三件套，按"等多久"选

| 手段 | 适用 | 代价 | 注意 |
|---|---|---|---|
| `desktop.ui.wait` | 单次等待，几十秒内 | 服务端轮询 | 超时抛 `TIMEOUT`；命中直接给可用 ref |
| `desktop.ui.watch` | 跨请求等（分钟级） | 服务端存条件 | `arm` 一次，之后反复 `status` |
| `desktop.ui.events` | 要"这段时间发生了什么" | 约 2 秒子进程启动 | 能抓到存活几百毫秒的 toast；轮询会漏 |

**关键区分**：
- 等"某个元素出现" → `wait`
- 等"程序跑完（可能几分钟）" → `watch`
- 等"进度条到 100%" → `events` + `events: ["property"]`（进度变化不产生结构事件）
- **绝不要**用"反复 snapshot"来等：既慢又会漏瞬时状态

`watch` 的 `handle=-1` 表示整个桌面，扫描量远大于单窗口 —— 能拿到具体句柄就别用 -1。

## 五、录制回放：四个边界

```
capture(durationMs, handle, captureText?) → actions
replay(dryRun: true) → 看能不能全对上
replay() → 真执行
```

**边界 1：一定要限 `handle`**
不限的话，录制会混入桌面上所有窗口的点击（通知、别的应用）。冒烟里就因此出现过
"录到 3 条，其中 2 条是环境噪音"。

**边界 2：`captureText` 是隐私开关**
默认 `false`（不记字符）。开了之后**屏幕上所有键盘输入都会进结果，包括密码**。
必须事先征得用户同意。录制结果只在内存，60 分钟过期。

**边界 3：删除只按次数退格**
文本差分看到 `removed` 多长就退格多少次。如果录制时光标在文本中间删了一个字，
重放会从末尾删 —— **位置不精确**。这是已知边界，不是 bug。

**边界 4：重放要求"初始状态一致"**
录制从空输入框开始，重放时框里已有内容 → 结果会叠加。
重放前先复位目标控件（如 `act { action: "setValue", text: "" }`）。

**焦点步**：录制会把"切换窗口"记成 `focus` 步（带句柄与标题），重放时先
`AttachThreadInput` + `SetForegroundWindow` 再动作，并回读验证。
不想要这个行为传 `focusWindows: false` —— 但跨窗口流程基本必然错位。

## 六、中文输入与 IME

- `desktop.input.send { action: "type", text: "你好" }` 能正确输入（CL-031 修过：
  早期用 `keybd_event` 的 8 位 bScan，中文会变成乱码）
- 输入法**提交的结果**与直送 Unicode 在 UIA 看来一致，所以录制能还原
- 但**候选窗交互、组字中间态**没验证过 —— 需要真实输入法行为的场景请人来

## 七、双道桥（CL-038）

desktop server 起两条 PowerShell 道：

```
main：窗口枚举 / 截图 / 剪贴板 / 门控状态（快）
uia ：Get-Ui* / Invoke-Ui* / Wait-Ui* / Set-Ui* / Send-*（慢，直接操纵界面）
```

影响：
- **跨道不保证顺序**：同时发 UIA 与窗口操作，谁先完成不确定
- 两条道共用同一份 Node 侧快照表，所以 ref 仍然跨道有效
- 第一次用 UIA 时会多起一个进程（~80MB），之后常驻

## 八、错误码速查

| 码 | 含义 | 怎么办 |
|---|---|---|
| `APPROVAL_REQUIRED` | L2 首次调用，只登记未执行 | 用户确认后**同参数**重发，带 `__approvalId` |
| `USER_CONTROL` | 用户接管了桌面 | 别重试，问用户 |
| `CONTROL_DENIED` | 门控拒绝（strict 档或用户点了拒绝） | 说明意图再试，或让用户松手 |
| `STALE_REF` | ref 过期 | 重新 snapshot |
| `AMBIGUOUS_TARGET` | 双胞胎元素 | 用 automationId / 更精确的 name |
| `OCCLUDED` | 元素被盖住 | 关浮层；确认后 `force: true` |
| `TIMEOUT` | 等待超时 | 放宽条件，别盲重试 |
| `WINDOW_NOT_FOUND` | 句柄失效（窗口关了） | 重新 `desktop.window.list` |

## 九、一段典型流程（填表并提交）

```
1. window.list { filter } → 拿 handle
2. ui.snapshot { handle } → 找输入框 ref、提交按钮 ref
3. ui.act { ref: inputRef, action: "setValue", text: "..." }   ← 比 type 更稳（不受焦点影响）
4. ui.act { ref: btnRef, action: "click" }                     ← 走 UIA invoke，不点坐标
5. ui.wait { for: "text", value: "提交成功", timeoutMs: 10000 } ← 等结果，别 sleep
6. 失败时 ui.snapshot 看有没有错误提示，不要重试整套流程
```

**为什么用 `setValue` 而不是 `type`**：`type` 依赖焦点在目标控件上；`setValue` 直接写值，
不受焦点影响。只有控件不支持 ValuePattern 时才退回 `type`（先用 `act { action: "focus" }`）。