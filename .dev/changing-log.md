# 进行中的变更

> 当前无进行中变更。

## 已完成机制总览

| 机制 | 参考项目 | CL |
|---|---|---|
| UIA 语义树 + ref | agent-desktop / FlaUI-MCP | CL-011 |
| 受控键鼠注入 | CursorTouch Windows-MCP | CL-011 |
| 桌面门控（三档 + 倒计时同意 + 夺回 + 琥珀指示器） | CursorTouch | CL-011 / CL-015 |
| CDP 页面自动化 + 等待 | agent-browser / BrowserSkill | CL-012 / CL-015 |
| CDP attach 复用登录态 | BrowserSkill（共享控制思路） | CL-016 |
| planId 三分支 + backupId 回滚 | winutil-cn | CL-013 |
| 调优快照 + 一键回滚（含服务项） | agentic-workstation-optimizer | CL-014 / CL-016 |
| 服务端等待（UIA / CDP） | agent-desktop `wait` | CL-015 |

## 仍待补（需要时再做）

| 项 | 说明 |
|---|---|
| UIA 真事件订阅 | 已尝试四种组合，hits 全 0（见 CL-017）；要真事件需原生 IUIAutomation 或 WinEventHook |
| 浏览器文件上传/下载、**跨域** iframe 切换 | 同源 iframe 已内联；跨域需 frame 切换 + 独立执行上下文 |


