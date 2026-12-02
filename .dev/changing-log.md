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
| 录制删除语义（delete 步）+ 焦点元素读取 | 无参考 | CL-030 / CL-031 |
| 浏览器文件上传 / 下载 | 无参考（B+ 路径策略） | CL-024 |
| 上传内容校验（大小/可执行/伪装）+ 下载结果识别 | 无参考 | CL-027 / CL-028 |
| 上传内容扫描（RTLO / 压缩包内可执行 / 文档宏） | 无参考 | CL-032 |

## 仍待补（需要时再做）

| 项 | 说明 |
|---|---|
| IP-1 skills 以 prompts/resources 暴露（**P0，初心缺口**） | 待决策：resources 先行（0.5 天），prompts 次之 |
| IP-2/3/4/5 | 能力层冒烟 / 桥并发 / cdp.eval 提级 / CI | 见 IMPROVEMENT-PROPOSALS-v0.25.0 |
| BL-1 真机 IME 会话人工验证 | 提交结果的链路已自动化（中文+emoji 冒烟），候选窗/组字中间态仍需人工 |
| ~~BL-4~~ 索引自检自动化 | **已完成（CL-033）**：6 类 10 项门禁进 check |
| BL-5 删除位置精确性 | 只按次数退格，光标跳到中间删除会删错位置 |
| BL-6 压缩包递归扫描 | 只判最外层条目 |
