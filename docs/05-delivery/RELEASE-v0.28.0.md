# RELEASE v0.28.0

> Phase 7 交付 · 2026-12-02
> 本版把 IMPROVEMENT-PROPOSALS 里剩下的 6 条 IP 一次做完：
> **IP-5 CI、IP-6 错误码细分、IP-7 审计落盘、IP-8 门禁精确化、IP-9 编号统一、IP-10 深度手册。**
> 至此 10 条 IP 全部落地。

## 一、版本矩阵

| 项 | 值 |
|---|---|
| 版本 | `0.28.0` |
| 上一版 | `0.27.0`（能力层冒烟 + 桥分道） |
| Git tag | `v0.28.0` |
| 包版本 | `win-mcp-servers@0.28.0` / `@win-mcp/core@0.28.0` / `@win-mcp/servers@0.28.0` |
| 变更类型 | feat + chore + test |

## 二、CL-039：门禁精确化 + 编号统一 + CI（IP-8 / IP-9 / IP-5）

### IP-8 `verify:index` 的 I3 改成路径级

同名文件此前互相掩盖（`contracts/errors.ts` 顶替了从未登记的 `bridge/errors.ts`）。现在：

- 名字唯一 → 裸名即可
- 重名（8 组）→ 逐级加路径段直到组内唯一（`system/bin.ts`、`bridge/errors.ts`、`core/src/index.ts`）

顺带补登记 `packages/servers/src/index.ts`，6 个 server 表格的 `bin.ts` 写成带目录形式。
**负向验证 4/4**。

### IP-9 430 条用例编号统一

`<域缩写>-<三位>`（REG/CLS/POL/PRO/BRG/AST/GAT/GWY/DGT/REC/SKL/LAN/SYS/SHL/APL/ARS/RTN/DBS/DBT/DWT/CDP/OOP/OCC/UPL/BFS/EVG/AUD），
按文件内出现顺序重排，**全局 0 冲突**。只改 `it('...')` 开头的编号，不动正文里的 `FR-101`/`CL-035`。

### IP-5 CI

`.github/workflows/check.yml`（Windows + Node 22）：

```
npm ci → npm run check（typecheck + index + skills + test + 6 类 headless 冒烟）→ verify:docs
```

不跑 GUI 冒烟（runner 上必然 flaky），失败时打印 Node/PowerShell/Edge 路径。

## 三、CL-040：错误码 + 审计落盘 + 手册（IP-6 / IP-7 / IP-10）

### IP-6 错误码 26 → 31

| 新码 | 触发 | 恢复 |
|---|---|---|
| `FS_NOT_FOUND` | 不存在 / 不可读 | 检查路径 |
| `FS_SYMLINK` | 符号链接 | 给真实路径 |
| `FS_OUT_OF_SCOPE` | 默认目录之外 | `allowOutsideDefault` |
| `FS_TOO_LARGE` | 单文件 / 合计超限 | 调上限 |
| `FS_TYPE_REJECTED` | 扩展名 / 可执行 / RTLO 伪装 | `allowExecutable` 或换文件 |

调用方可以按码分支，不必匹配会变的中文文案。

### IP-7 审计链可选落盘

`WIN_MCP_AUDIT_FILE` 指定才写（默认关）；NDJSON append-only；**重启从尾部续接**（seq/hash 不断）；
写盘失败只降级不抛错；`verifyFile()` 校验全文件并定位断点；`/health` 新增 `auditFile`。
7 条测试覆盖续接、篡改、降级、尾部损坏。

### IP-10 两份深度手册

`skills/win-browser/HANDBOOK.md`、`skills/win-desktop/HANDBOOK.md` ——
内容来自 CL 文档的踩坑小节。通过 `win-mcp://handbooks/<server>` 暴露，`verify:skills` 也扫描手册。

## 四、质量门禁（发版前实测）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm test` | **439 passed / 35 files** |
| `verify:docs` | 45/45 |
| `verify:index` | 10/10（I3 现在是路径级） |
| `verify:skills` | 4/4（73 项，含手册） |
| 编号唯一性 | 430 / 430（另 9 条新用例已按 AUD/SKL 编入） |
| headless 冒烟 | 12 · 6 · 20 · 14 · 32 · **9（skills）** · 9 全通过 |
| GUI 冒烟 | 上版 77 项全通过（本版未改桌面/浏览器逻辑） |

## 五、升级注意

1. **上传失败码变了**：`INVALID_PARAMS`/`POLICY_DENIED` 按原因拆成 `FS_*`。按旧码分支的调用方要更新。
2. **审计默认仍不落盘**：需要留痕设 `WIN_MCP_AUDIT_FILE`，注意数据留存合规。
3. **新增若干 resource**：有 HANDBOOK 的 server 多一个 `win-mcp://handbooks/<server>`。
4. **CI 会在 PR 上跑 `check`**：本地跳过 `verify:index` 会被拦。
5. **文档里的旧用例编号（`R-01`/`P-01`）不再对应代码**：新编号见 TEST-PLAN §2。

## 六、IP 全景

| 编号 | 主题 | 版本 |
|---|---|---|
| IP-1 | skills 以 prompts/resources 暴露 | v0.26.0 |
| IP-2 | 能力层契约冒烟 | v0.27.0 |
| IP-3 | 桥分道 | v0.27.0 |
| IP-4 | eval 内容护栏 | v0.26.0 |
| IP-5 | CI | 本版 |
| IP-6 | 错误码细分 | 本版 |
| IP-7 | 审计落盘 | 本版 |
| IP-8 | 门禁 I3 精确化 | 本版 |
| IP-9 | 用例编号统一 | 本版 |
| IP-10 | 深度手册 | 本版 |

## 七、剩下的（边界项，不打算做进代码）

| 项 | 说明 |
|---|---|
| BL-1 | 真实 IME 会话人工验证（提交链路已自动化） |
| BL-5 | 录制删除的位置精确性（只按次数退格） |
| BL-6 | 压缩包递归扫描 |

## 八、发版清单

- [x] CL-039 / CL-040 记录
- [x] `verify-index.mjs` I3 路径级 + 负向验证 4/4
- [x] 33 个测试文件重编号（424 条）+ gateway 手工 6 条 + 新增 9 条 = 439
- [x] `.github/workflows/check.yml`
- [x] `ERROR_CODES` 26 → 31 + `UploadRejectCode` + 6 处断言更新
- [x] `AuditChain` 落盘 + `verifyFile` + runner 接入 + 7 条测试
- [x] 两份 HANDBOOK + `win-mcp://handbooks/*` 注册
- [x] 5 大索引同步
- [x] 版本号：3 个 `package.json` + 6 个 `bin.ts` + 4 个索引头部
- [x] tag `v0.28.0` + 双远端