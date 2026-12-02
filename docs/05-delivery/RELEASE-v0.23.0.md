# RELEASE v0.23.0

> Phase 7 交付 · 2026-12-01
> 本版清空 v0.22.0 时列出的 DDD backlog：录制删除语义、焦点元素读取 + 非 ASCII 输入修复、上传内容扫描。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.23.0` |
| 上一版 | `0.22.0`（DDD 索引与文档规范化） |
| Git tag | `v0.23.0` |
| 包版本 | `win-mcp-servers@0.23.0` / `@win-mcp/core@0.23.0` / `@win-mcp/servers@0.23.0` |
| 运行时 | Node.js ≥ 22、PowerShell 7（`pwsh`）、Chromium 内核浏览器（Edge/Chrome） |
| 变更类型 | feat + fix（行为变更：录制的 delete 步、中文输入、上传拒绝面） |

## 二、本版变更

### CL-030 录制回放的删除语义

| 项 | 内容 |
|---|---|
| 新增动作 | `delete { count }` —— 由文本差分的 `removed` 生成，重放按 Backspace × N（上限 200，超出标 `truncated`） |
| 修 bug 1 | `deriveEdits` 丢弃纯删除（只保留 inserted 非空）→ 退格从不被重放 |
| 修 bug 2 | 切段条件用"采样间隔"（每 120ms 一次，永不 >1500ms）→ 整段录制被压平成一次净变化；改为按"值最后一次变化时刻"判断 |
| 修 bug 3 | 差分模式下 Backspace 既作为 key 步又作为 delete 步 → 双重删除；新增 `EDITING_VKS{8,46,13}` 在差分模式丢弃 |
| 能力变更 | `desktop.input.send` 新增 `repeat`（press 重复次数 1..200），与 click 的 `count`(1..3) 分流 |

### CL-031 焦点元素读取 + 非 ASCII 输入修复

| 项 | 内容 |
|---|---|
| 修复 | **`type` 中文一直是乱码**：`keybd_event` 的 `bScan` 只有 8 位，非 ASCII 被拆成高低字节；改用 `SendInput`（`wScan` 16 位），代理对逐 code unit 发送 |
| 新能力 | `desktop.ui.focused`（L1）：读焦点元素的 role / name / automationId / value / isPassword / 所属窗口 |
| 能力数 | 72 → **73**（desktop 17 → 18） |
| 验证 | 冒烟断言 `你好，世界🚀` 值完全一致、`valueLength=7`（emoji 两个 code unit 未拆错） |

### CL-032 上传内容扫描

| 项 | 内容 |
|---|---|
| 拒绝 | 文件名含双向控制符（U+202A-202E / U+2066-2069 / U+200E/200F）或裸控制字符 —— `report‮fdp.exe` 显示成 `reportexe.pdf` 这类伪装 |
| 告警 | zip/docx/xlsx/pptx/docm/xlsm/pptm/jar/msix 等的中央目录里含可执行文件、或含 `vbaProject.bin`（VBA 宏） |
| 实现 | 只读文件尾部 256 KiB 解析 EOCD + 中央目录，不解压、不递归、不扫病毒 |
| 冒烟 | 冒烟脚本改用 UIA 聚焦替代坐标点击（`click-at` 子进程冷启动 3~4s 会打乱时序）；靶子自报窗口句柄避免同名残留误匹配 |

## 三、质量门禁（发版前实测）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm test` | **405 passed / 31 files / 0 skip**（+12） |
| `npm run smoke` | 12/12 |
| `npm run smoke:bridge` | 6/6 |
| `npm run smoke:cdp` | 20/20 |
| `npm run smoke:oopif` | 14/14 |
| `npm run smoke:browser-fs` | 30/30 |
| `npm run smoke:recorder`（真机 GUI） | **19/19**（+5） |
| `npm run verify:docs` | 45/45 |

## 四、升级注意

1. **中文/emoji 输入从此可用**：`desktop.input.send { action: 'type' }` 之前只能正确送 ASCII，
   现在任意 Unicode 都行。之前用 ASCII 绕过中文的调用方可以简化。
2. **录制结果多一种动作**：`kind: "delete"`。消费录制结果的代码（自己解析 `actions` 的）
   需要处理它；只看 `actionCount` 的不受影响。
3. **上传拒绝面变大**：文件名带 bidi 控制符会被 `INVALID_PARAMS` 拒（这类名字没有正当用途）。
4. **`desktop.input.send` 的 count 语义分流**：press 用 `repeat`，click 用 `count`；
   给 press 传 `count: 200` 不会变成点 200 下。
5. **重放前的状态一致性**：录制的文本差分是"净变化"，重放到已被污染的控件上会叠加。
   建议先复位目标控件（如 `setValue ""`）再重放。

## 五、已知边界（本版新增）

| 边界 | 说明 |
|---|---|
| 删除只按次数退格 | 光标位置不同会删错（BL-5） |
| 压缩包不递归 | 只判最外层条目（BL-6） |
| 真机 IME 仍缺人工一步 | 提交结果的链路已自动化，候选窗/组字中间态未实测（BL-1） |
| 差分依赖 UIA 可读性 | 自绘控件/终端退化成按键回放（`textSource=keymap`） |

## 六、发版清单

- [x] 三个 CL 文档（CL-030 / CL-031 / CL-032）
- [x] 5 大索引同步 + `.dev/README.md` 版本
- [x] 版本号：`package.json` ×3 + `bin.ts`
- [x] 原子提交：`feat(CL-030/031/032): 清空 DDD backlog (v0.23.0)`
- [x] tag `v0.23.0`
- [x] 推送 GitHub + Gitee（含 tag）