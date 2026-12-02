---
name: win-desktop
description: 桌面：截屏/窗口/剪贴板 + UIA 语义树与受控键鼠 + 门控 + 事件/watch + 录制回放。直接输入类动作受桌面租约约束。
tags: [windows, desktop, uia, screenshot, input, recorder, mcp]
triggers:
  - 截屏 / 屏幕截图
  - 窗口列表 / 最小化 / 最大化 / 关窗口
  - 剪贴板
  - 点击按钮 / 填表单（桌面应用）
  - 录制操作 / 重放
  - 等 UI 出现 / 监听界面变化
requirements: [win-mcp-desktop]
risk: L0-L3
---

# win-desktop 场景手册

## 能力速查（18 项 · 按实现生成）

| 工具 | 风险 | 说明 |
|---|---|---|
| `desktop.screen.capture` | L0 | 截取所有显示器（虚拟屏幕）并保存为 PNG 到 %TEMP%，返回文件路径与尺寸；maxWidth 可按宽度等比缩小（只读 L0）。 |
| `desktop.window.list` | L0 | 列出可见且有标题的顶层窗口（句柄/标题/进程名），支持标题模糊过滤（只读 L0）。 |
| `desktop.window.control` | L2 | 对指定窗口执行 minimize/maximize/restore/activate/close（L2，需审批）。 |
| `desktop.clipboard.get` | L0 | 读取剪贴板文本（只读 L0）。 |
| `desktop.clipboard.set` | L1 | 写入剪贴板文本（L1，用户域可逆写）。 |
| `desktop.ui.snapshot` | L0 | 读取窗口的无障碍语义树（UIA），返回带 ref 的扁平节点列表（depth 表示层级）。 |
| `desktop.ui.focused` | L1 | 读取当前键盘焦点元素（UIA `FocusedElement`）：role / name / automationId / 值 / 是否密码框 |
| `desktop.ui.act` | L2 | 对快照里的 ref 执行 click/doubleClick/rightClick/setValue/focus/toggle/expand/c… |
| `desktop.input.send` | L2 | 发送按键组合（press，如 Ctrl+Shift+Esc）、文本（type，Unicode 直送，不受输入法影响）、 |
| `desktop.ui.batch` | L2 | 一次调用按顺序执行多步（≤20 步），减少往返（L2 需审批，受桌面门控约束）。 |
| `desktop.ui.wait` | L0 | 在服务端等待某个元素出现/消失（L0，只读）。 |
| `desktop.ui.events` | L0 | 订阅一段时间内的 UIA 真实事件（结构变化 + 焦点变化）并返回列表，只读 L0。 |
| `desktop.ui.watch` | L0 | 先 arm 一次记住条件，之后反复 status 查询——不受单次请求 60 秒上限约束，适合等下载/编译/长任务（L0 只读）。 |
| `desktop.recorder.capture` | L2 | 用低级鼠标/键盘钩子录制一段真实操作，返回可重放的动作序列（L2 需审批）。 |
| `desktop.recorder.list` | L0 | 列出内存中的录制结果（id/动作数/时长/是否含文本），只读 L0。 |
| `desktop.recorder.replay` | L2 | 按语义重放一次录制（L2 需审批）。 |
| `desktop.control.state` | L0 | 读取当前桌面门控策略、租约剩余时间、空闲毫秒、前台窗口与光标位置（只读 L0，永不需要门控）。 |
| `desktop.control.policy` | L3 | 调整桌面门控三档策略：relaxed（仅直接输入需授权）/ balanced（直接输入+可能干扰）/ strict（几乎全部需授权）。 |

## SOP

### 桌面自动化（语义优先）
1. `desktop.ui.snapshot { handle }` → 带 ref 的语义树（`@u3:e12`）
2. `desktop.ui.act { ref, action: "click" | "setValue" | "focus" }` → L2 + 门控
3. 界面变了就重新 snapshot（旧 ref 会 `STALE_REF`）
4. 只有自绘控件（拿不到 UIA）才退到 `desktop.input.send { action:"click", x, y }`

### 等 UI 出现
- 单次等待：`desktop.ui.wait { for: "element", role, name, timeoutMs }`
- 跨请求：`desktop.ui.watch { action: "arm", ... }` → 之后 `{ action: "status" }`
- 事件流：`desktop.ui.events`（结构/焦点/属性变化，属性事件适合"进度到 100%"）

### 录制回放
1. `desktop.recorder.capture { durationMs, handle }` —— **一定要限 handle**
2. `recorder.replay { dryRun: true }` 先看能不能按语义对上
3. `recorder.replay { }`；跨窗口流程会自动插 `focus` 步

### 门控
`desktop.control.state` 看租约与前台窗口；`desktop.control.policy` 改策略是 **L3**。

## 不要做

- 不要在 `capture` 时开 `captureText` 却不告诉用户（键盘输入会进录制结果，含密码）
- 不要用坐标点击代替 ref（窗口一动就点错，且遮挡检测会失效）
- 用户正在用电脑时不要抢鼠标：门控会判 `USER_CONTROL`，这是设计不是故障
- `desktop.input.send` 的 `type` 不受输入法影响（直接送 Unicode），但不会触发输入法的联想/候选
