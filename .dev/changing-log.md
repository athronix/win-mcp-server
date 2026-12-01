# 进行中的变更

> 当前无进行中变更。

## 已完成机制总览

| 机制 | 参考项目 | CL |
|---|---|---|
| UIA 语义树 + ref | agent-desktop / FlaUI-MCP | CL-011 |
| 受控键鼠注入 | CursorTouch Windows-MCP | CL-011 |
| 桌面门控（三档 + 倒计时同意 + 夺回 + 琥珀指示器） | CursorTouch | CL-011 / CL-015 |
| CDP 页面自动化 + 等待 | agent-browser / BrowserSkill | CL-012 / CL-015 |
| CDP attach 复用登录态 | BrowserSkill | CL-016 |
| planId 三分支 + backupId 回滚 | winutil-cn | CL-013 |
| 调优快照 + 一键回滚（含服务项） | agentic-workstation-optimizer | CL-014 / CL-016 |
| 服务端等待（UIA / CDP） | agent-desktop `wait` | CL-015 |
| 跨请求 watch | agent-desktop | CL-017 |
| 遮挡检查（元素级 + 跨 frame） | agent-browser | CL-018 / CL-022 |
| 批量动作 / 同源 iframe | FlaUI-MCP / BrowserSkill | CL-018 |
| 跨站 iframe（OOPIF） | playwright-mcp / chrome-devtools-mcp | CL-019 |
| UIA 原生事件（结构 / 焦点 / 属性） | 无参考（生态里都用轮询） | CL-020 / CL-021 |
| 操作录制与语义重放 | 无参考 | CL-023 |

## 仍待补（需要时再做）

| 项 | 说明 |
|---|---|
| 录制含窗口切换 | 现在只记点击/按键，跨应用流程要先手动置前 |
| IME 组字录制 | `MapVirtualKey` 拿不到中文输入法的字 |
| PropertyChanged 自定义属性 | 只订了 6 个常用属性 |
| 浏览器文件上传/下载 | CDP 侧未做 |
| OOPIF 嵌套层级 | `Target.getTargets` 不返回父子关系 |
