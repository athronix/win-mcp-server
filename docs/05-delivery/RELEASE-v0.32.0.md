# RELEASE v0.32.0

> 2026-12-03 · 修正 CL-043 的一处误判并修掉第 4 个缺陷

## 一、这版是什么

CL-043 的验收报告把"Git-Bash 未检测到 / winget 不可用"归为**环境问题**。
用户指出：本机 Git 装在 `D:\Program Files\Git`，winget 在 `%LOCALAPPDATA%\Microsoft\WindowsApps\` ——
两者都装了。

复查后确认是**两个真缺陷**，本版修掉。

## 二、缺陷 4a：探测路径写死

`Find-GitBash` 只查 `C:\Program Files\Git\{bin,usr\bin}\bash.exe`，
从不读注册表 `HKLM\SOFTWARE\GitForWindows\InstallPath`（那里写着 `d:\Program Files\Git`）。

修后的探测顺序：

1. 注册表 `InstallPath`（`HKLM` / `HKCU` / `WOW6432Node`）
2. 从 `git.exe` 反推（`…\Git\cmd\git.exe` → 上两级 → `…\Git\usr\bin\bash.exe`）
3. 扫 `C:`~`F:` 的 `Program Files*`
4. 最后才看 PATH

`usr\bin\bash.exe` 优先于 `bin\bash.exe`（后者是 msys wrapper，非交互环境更易出问题）。

## 三、缺陷 4b：PowerShell 在管道 host 里拿不到原生程序输出

同一段代码：

| 启动方式 | `& bash.exe --version` | `& winget.exe --version` |
|---|---|---|
| 终端直接跑桥 | ✅ | ✅ |
| **MCP 客户端启动** | ❌ 空 | ❌ "无法在管道中间运行文档" |

两层原因：`winget.exe` 是 App Execution Alias；MCP server 的 stdout 是 NDJSON 管道，
`& native.exe` 的输出落进 host 而非对象流。

修：新增 `Invoke-NativeCapture`（`System.Diagnostics.Process` + 显式重定向），
三处调用点全部改用：

- `Get-ShellInfo` 的版本探测
- `Invoke-BashCommand`（顺带 `-lc` → `-c`，不 source `/etc/profile`）
- `Get-WingetInfo` / `Invoke-WingetAction` / `Get-WingetInstalledState`

返回里补 `exitCode` 与 `bashProbeError`，不再把"执行失败"伪装成"空输出"。

## 四、实测

```
shell.env.info   → bashAvailable: true
                   bashVersion: GNU bash, version 5.2.37(1)-release (x86_64-pc-msys)
                   bashPath: d:\Program Files\Git\usr\bin\bash.exe
bash.invoke      → output: "bash-works\nMSYS_NT-10.0-26300", exitCode: 0
apps.winget.info → available: true, version: v1.29.380
apps.winget.search {query:"7zip"} → exitCode 0, 14 行（7-Zip 26.06 / NanaZip …）
```

## 五、质量门禁

| 项 | 结果 |
|---|---|
| 四批验收 | **120/120**（SHL-01/06、APP-01/03 从"降级通过"变为硬断言通过） |
| `npm test` | 439 passed / 35 files |
| headless 冒烟 | 12 · 6 · 20 · 14 · 32 · 9 · 11 |
| `verify:docs` / `index` / `skills` | 45/45 · 10/10 · 4/4 |

## 六、断言硬化

`scripts/acceptance/shell-apps-resource.mjs` 三条断言改为硬校验：

```js
bashAvailable === true                     // 本机装了 Git，不允许再"降级通过"
winget.data.available === true             // 同上
search.data.ok === true && lines.length > 0 // 真的搜出结果，不是空数组也算过
```

这样"假阴性"下次会立刻红 —— 上一版就是因为断言太松（只看有没有 `data`）放过了。

## 七、教训

**"结构合法"和"内容正确"是两件事。**
`bashAvailable: false` 字段齐全、不报错，我因此把它归成环境问题；但对用户来说这就是 bug。

上一轮的结论是"接缝缺陷只能端到端验"，这轮要补一句：
**端到端验了还不够，要对"看起来合理的值"保持怀疑** —— 尤其当用户说"我明明装了"的时候。

## 八、发版清单

- [x] `Find-GitBash` 注册表/反推/扫盘
- [x] `Invoke-NativeCapture`（ps-bridge）+ 三处调用点
- [x] `-lc` → `-c`
- [x] `exitCode` / `bashProbeError` / `lastError` 暴露
- [x] 验收断言硬化为"必须 true"
- [x] `ACCEPTANCE-REPORT` 第五节改写为缺陷 4
- [x] `CL-044.md` + 本发版说明
- [x] 5 大索引同步
- [x] 版本号：3 个 `package.json` + 6 个 `bin.ts` + 4 个索引头部
- [x] tag `v0.32.0` + 双远端