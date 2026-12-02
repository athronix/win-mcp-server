---
name: win-browser-handbook
description: win-browser 深度手册：CDP 连接、tab/frame、快照 ref、上传下载的坑与取舍。
audience: agent
---

# win-browser 深度手册

> `SKILL.md` 是"用什么"，这份是"为什么这么做、什么时候会踩坑"。
> 内容全部来自 CL-012 ~ CL-036 的实测。

## 一、三种连接方式，先选对

| 方式 | 能力 | 什么时候用 | 代价 |
|---|---|---|---|
| `browser.cdp.launch` | 起独立实例（独立 profile） | 干净环境、不想碰用户数据 | 没有登录态，要重新登 |
| `browser.cdp.attach` | 连用户已开的调试端口 | 复用登录态（最常用） | 必须先彻底退出日常浏览器 |
| `browser.cdp.status` | 看当前连到哪 | 每轮开始先确认 | — |

**`attach` 的关键前提**：浏览器启动参数带 `--remote-debugging-port=<port>`。
如果浏览器**已经在运行**，新加这个参数会被忽略 —— 必须先完全退出（包括托盘），再带参数启动。
`attach` 失败时先查这条，不要怀疑代码。

**`launch` 用的是临时 profile**：cookie/localStorage 都是空的。想让它带着登录态跑，
唯一正路是 `attach`（或让用户在 launch 出来的窗口里手动登录一次并保持 headless=false）。

## 二、快照与 ref 的生命周期

```
snapshot → 得到 ref（@u3:e12）
  ├─ act(ref)        可用
  ├─ 页面变化（导航/弹窗/SPA 渲染）
  └─ 再用旧 ref      → STALE_REF
```

- ref 里带快照序号（`u3`），服务端保留最近 8 份快照
- 超过 8 次新快照后，最早的 ref 全部失效
- **不要"猜" ref**：`@e12` 这种裸 ref 直接拒绝，就是要强制你先快照

**什么时候必须重新快照**：导航后、点了会改 DOM 的按钮后、等待超时后。
`act` 的返回里 `resolved` 字段会告诉你"ref 是活体命中还是重新识别"。

## 三、tab 与 target 的坑

`/json/list` 返回的 `id` 和 `Target.getTargets` 的 `targetId` **不是同一个东西**。
早期版本混用导致 `attach` 必失败（CL-016）。现在统一走 `targetIdOf()`，但调 API 时仍要注意：

```js
// 错：用 /json/list 的 id 去 attach
// 对：先 Target.getTargets，再用 targetIdOf 转换
```

`browser.cdp.tabs` 列 tab，`browser.tab.close` 关 tab。**关掉当前 tab 后焦点归属不确定** ——
下一步先 `tabs` 重新确认，不要假设"自动切到相邻 tab"。

## 四、iframe：三层嵌套与遮挡传递

| 场景 | 行为 |
|---|---|
| 同源 iframe | 快照直接包含内部节点，ref 全局唯一 |
| 跨站 iframe（OOPIF） | `Target.setAutoAttach` 递归附着，按 `parentSessionId` 串成树 |
| 嵌套 OOPIF | 支持（实测 3 层），递归有 8 层保护 |
| 遮挡 | 沿 parent chain 从外往里查：外层被盖 → 内层标 `hostCoveredAt` |

**遮挡为什么重要**：被浮层盖住的按钮点下去会点到浮层上，而且"看起来成功了"。
`act` 会在动作前检查，返回 `OCCLUDED` 并给出遮挡元素。`force: true` 可绕过 ——
但那只在"我知道浮层是无害的"时才用。

**已知边界**：遮挡判定用宿主 iframe 矩形的**中心点**，只露 1px 的情况不报（CL-025）。

## 五、上传：三道闸

```
路径闸 → 内容闸 → 容器闸
```

| 闸 | 判什么 | 拒绝码 |
|---|---|---|
| 路径 | 必须在默认目录内（或 `allowOutsideDefault`）、不是符号链接 | `FS_OUT_OF_SCOPE` / `FS_SYMLINK` |
| 内容 | 可执行（MZ/ELF 或 .exe/.ps1 等扩展名）、伪装扩展名、双向控制符文件名 | `FS_TYPE_REJECTED` |
| 尺寸 | 单文件 50 MiB / 合计 200 MiB | `FS_TOO_LARGE` |
| 容器 | zip/Office 内含可执行条目或 `vbaProject.bin` | **只告警**，不阻断 |

**为什么容器只告警**：源码包、漏洞复现附件里有 exe 是正常的；一刀切会让能力变废。
**RTLO 为什么直接拒**：`report‮fdp.exe` 显示成 `reportexe.pdf`，这种名字没有正当用途。

## 六、下载：成功 ≠ 拿到文件

- `browser.cdp.download` 返回 `suspicious` / `kind`
- `suspicious: true` 通常是**下到了登录页/无权限页**（内容是 HTML 但扩展名不是 .html）
- 判定依据是文件头嗅探，不是扩展名
- 需要看历史：`browser.cdp.downloads`

**正确姿势**：下载后先看 `suspicious`，是 true 就先在页面里登录再重试，别急着读文件内容。

## 七、等待

| 手段 | 适用 | 语义 |
|---|---|---|
| `browser.cdp.wait` | 等条件成立（text/url/selector） | 超时抛 `TIMEOUT` |
| `browser.cdp.snapshot` 轮询 | **不要**这样等 | 浪费且容易漏掉瞬时状态 |
| `browser.cdp.batch` | 多步串行动作 | 任一步失败即停（不是事务，不回滚） |

`wait` 命中的元素会直接给你可用 ref，比"先 wait 再 snapshot"少一次往返。

## 八、`browser.cdp.eval` 的边界

它是 L3（强制人工确认），且有**内容护栏**：

- 命中 cookie / localStorage / fetch / XHR / eval / import() / 剪贴板 / 批量读表单 → `POLICY_DENIED`
- 明确需要用 `allowSensitive: true`（等于对用户说"我知道这脚本会碰敏感数据"）
- 返回值超 8KB 截断

**优先别用它**：抓文本用 `act { action: "getText" }`，取值用 `act { action: "getValue" }`。
eval 值得用的场景：批量提取结构化数据（一次拿完比 20 次 act 快）。

## 九、错误码速查

| 码 | 含义 | 怎么办 |
|---|---|---|
| `CDP_UNAVAILABLE` | 端口没有 DevTools | 确认浏览器带 `--remote-debugging-port` 启动且没有已在运行的实例 |
| `PROVIDER_UNAVAILABLE` | 记着的端口失效了 | 重新 `launch` 或 `attach` |
| `STALE_REF` | ref 来自旧快照 | 重新 snapshot |
| `AMBIGUOUS_TARGET` | 双胞胎元素（同 role+name） | 用更精确的 name，或改用 automationId |
| `OCCLUDED` | 被盖住 | 关掉浮层，或确认后 `force: true` |
| `TIMEOUT` | 等条件没成立 | 放宽条件或延长超时；不要盲目重试 |
| `FS_*` | 上传被拒（见第五节） | 按码分支，不要匹配文案 |

## 十、一段典型的多 tab 流程

```
launch/attach → tabs（确认现有 tab）
→ 必要时 tab.close 清理 → navigate
→ snapshot → act（点开新窗口的链接）
→ tabs（新 tab 出现，拿 targetId）
→ 在新 tab 上 snapshot → act
→ 关闭新 tab，回到原 tab
```

**别假设**"点链接一定在当前 tab 打开"—— `target="_blank"` 会开新 tab，
而 `tabs` 的顺序不保证稳定。