# RELEASE v0.33.0

> 2026-12-04 · 功能清单文档（73 tools + 18 prompts + 14 resources 逐项）

## 一、这一版做了什么

补上一份**给人看的功能清单** `docs/products/mcp-feature-list.md`：

- 73 个 tools 逐项：功能 / 实现（落到 PowerShell 函数或 CDP 协议）/ 场景 / 用法
- 18 个 prompts 逐项：引导顺序、什么时候用、`target` 怎么填
- 14 个 resources 逐项：内容、什么时候读、为什么值得读
- 传输模式对比（stdio vs streamable HTTP，含实测证据）
- 场景索引（"我想做 X" → 读什么 → 调什么 → 配哪个 prompt）
- 限制与边界

后续又补了 **§2 使用流程与三层引导**（用户追问"prompts/resources 怎么指引 Agent"）：

- 73 是 6 个 server 相加（实测 system 13 / browser 21）
- 三层引导模型：description（常驻，弱）→ resources（按需，中）→ prompts（显式，强）
- 一次完整会话的 8 步 trace
- prompts vs resources 决策表
- 客户端支持度差异（为什么同一 SOP 发布两条通道）

## 二、顺带修

`check` 脚本不含 `build`，导致改源码后**冒烟跑旧 dist**（`/health` 报 0.30.0 而源码是 0.32.0）。
现在 `check` 首步是 `npm run build`。

## 三、质量门禁

| 项 | 结果 |
|---|---|
| 文档覆盖 | 105 个条目 = 73 + 18 + 14，与 `npm run surface` 一致 |
| `npm test` | 439 |
| 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 · 11 |
| `verify:docs` / `index` / `skills` | 45/45 · 10/10 · 4/4 |

## 四、升级注意

- 纯文档 + 构建脚本改动，无行为变更
- `npm run check` 会先 build，耗时增加数秒（换来"冒烟测的是新代码"）

## 五、发版清单

- [x] `docs/products/mcp-feature-list.md`（894 → 1090 行）
- [x] 章节重编号（一~十）+ 子编号同步（18 处）
- [x] `check` 加 build
- [x] 5 大索引同步 + 版本号
- [x] tag `v0.33.0` + 双远端