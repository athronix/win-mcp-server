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
| 遮挡传递（外层被盖 → 内层不可达，含 `hostCoveredAt`） | 无参考 | CL-025 |
| 批量动作 / 同源 iframe | FlaUI-MCP / BrowserSkill | CL-018 |
| 跨站 iframe（OOPIF，含嵌套） | playwright-mcp / chrome-devtools-mcp | CL-019 / CL-024 |
| UIA 原生事件（结构 / 焦点 / 属性） | 无参考（生态里都用轮询） | CL-020 / CL-021 |
| 操作录制与语义重放 | 无参考 | CL-023 |
| 录制含窗口切换（focus 步）+ 焦点文本差分（IME） | 无参考 | CL-026 |
| 浏览器文件上传 / 下载 | 无参考（B+ 路径策略） | CL-024 |
| 上传内容校验（大小/可执行/伪装）+ 下载结果识别 | 无参考 | CL-027 / CL-028 |

## 仍待补（需要时再做）

| 项 | 说明 |
|---|---|
| BL-1 真机 IME 会话验证 | 文本还原只跑了同一套采样路径（unicode 注入），候选窗/组字中间态未实测 |
| BL-2 录制回放不做删除 | 只重放插入；Backspace 作为按键重放 |
| BL-3 上传不做内容扫描 | 只判"可执行/过大/不像目标格式" |
| BL-4 索引自检自动化 | 文件存在性 / 数字一致性 / 版本一致，目前靠人工命令 |
