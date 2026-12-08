# RELEASE v0.35.0

> 2026-12-08 · 配置集中到 `.env`（不再散落在系统环境变量）

## 一、一句话

9 个 `WIN_MCP_*` 变量统一放 `.env`，runner 启动自动加载；
**系统环境变量仍优先**（临时覆盖有效），**敏感项日志只报长度**。

## 二、改之前的问题

| 问题 | 后果 |
|---|---|
| 全靠系统环境变量 | 换机器重配、客户端从别的 cwd 启动读不到 |
| token 进 `set` / 命令行历史 / 进程树 | 敏感值外泄面变大 |
| 6 个 server 各读一份 | 改一次要确认 6 处 |

## 三、现在怎么用

```bash
cp .env.example .env      # 编辑：至少设 WIN_MCP_HTTP_TOKEN / WIN_MCP_AUDIT_SECRET
node packages/servers/dist/system/bin.js
```

```
[win-mcp-system] env: 已加载 D:\...\.env（WIN_MCP_HTTP_PORT, WIN_MCP_HTTP_TOKEN(已设置, 64 字符)）
```

放哪（找到第一个就用）：`WIN_MCP_ENV_FILE` → `<cwd>/.env` → 项目根 → `~/.win-mcp/.env`。

**`~/.win-mcp/.env` 最实用**：客户端（WorkBuddy / Claude Desktop）从任意 cwd 启动 server 都能读到。

临时覆盖不用改文件：

```bash
WIN_MCP_HTTP_PORT=18888 node packages/servers/dist/system/bin.js
```

## 四、实测

```
A 只靠 .env（清空所有 WIN_MCP_* 系统变量）
  日志：已加载 .env（WIN_MCP_HTTP_PORT, WIN_MCP_HTTP_TOKEN(已设置, 15 字符)）
  监听 18780 ✓  token 未泄露到日志 ✓  无 token 401 / 正确 200 ✓

B .env + 系统变量
  日志：被系统环境变量覆盖（保持系统值）：WIN_MCP_HTTP_PORT
  监听 18781（系统值）✓  18780 未监听 ✓
```

## 五、质量门禁

| 项 | 结果 |
|---|---|
| `npm test` | **451 passed** / 36 files（+9：ENV-001~009） |
| headless 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 · 11 |
| `verify:docs` / `index` / `skills` | 45/45 · 10/10 · 4/4 |

## 六、新增/改动文件

| 文件 | 说明 |
|---|---|
| `packages/core/src/config/env.ts` | `loadDotEnv` / `parseDotEnv` / `findEnvFile` / `describeEnvKeys` |
| `.env.example` | 9 个变量模板（可提交） |
| `packages/core/tests/env.test.ts` | 9 条测试 |
| `docs/04-peripherals/DEPLOYMENT-GUIDE.md` | 新增 4.7 集中配置 |
| `docs/products/mcp-feature-list.md` | §3.5 补 `.env` 说明 |
| `README.md` | 快速开始加 `cp .env.example .env` |

## 七、升级注意

1. **行为兼容**：不建 `.env` 时完全等同以前（读系统环境变量）
2. **优先级**：系统环境变量 > `.env`。已在系统里配过的值不会被文件覆盖（日志会写明哪些被挡）
3. **改 `.env` 要重启**：不做热加载（避免"改到一半生效"与审计归属歧义）
4. **`.env` 是明文**：靠 `.gitignore` + 文件 ACL；不提供加密

## 八、发版清单

- [x] `config/env.ts` + core 导出
- [x] runner 启动即加载（含脱敏日志）
- [x] `.env.example`（9 变量 + 注释 + 生成命令）
- [x] `env.test.ts` 9 条（451）
- [x] `TEST-CASES.md` 重新生成
- [x] DEPLOYMENT-GUIDE 4.7 + 4.6 改写 + 章节重排（4.5→4.6→4.7）
- [x] feature-list §3.5 + README 配置小节
- [x] 5 大索引同步 + 版本号
- [x] tag `v0.35.0` + 双远端