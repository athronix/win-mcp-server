# 属性事件测试靶子：一个 WinForms 窗口，进度条与标签定时变化
# 用途：验证 ValuePattern.ValueProperty / NameProperty 等属性事件能否回调
param([int]$DurationMs = 4000)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = 'WinMcpValueTarget'
$form.Width = 360
$form.Height = 160
$form.StartPosition = 'CenterScreen'
# 置顶：冒烟在用户真实桌面上跑，靶子被别的窗口盖住时属性事件会打折
$form.TopMost = $true

$bar = New-Object System.Windows.Forms.ProgressBar
$bar.Minimum = 0
$bar.Maximum = 100
$bar.Value = 0
$bar.Width = 300
$bar.Left = 20
$bar.Top = 20
$form.Controls.Add($bar)

# 强制抢前台：WinForms 更新控件文本时，UIA 的 NameProperty 通知只有在窗口
# 真正激活时才稳定推送；冒烟在用户真实桌面上跑，不抢焦点会拿不到事件。
$forceForeground = @'
using System;
using System.Runtime.InteropServices;
public class FgForce {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
}
'@
if (-not ('FgForce' -as [type])) { Add-Type -TypeDefinition $forceForeground }

$form.Add_Shown({
    try {
        [void][FgForce]::ShowWindow($form.Handle, 5)   # SW_SHOW
        [void][FgForce]::SetForegroundWindow($form.Handle)
        $form.Activate()
    } catch { }
})

$label = New-Object System.Windows.Forms.Label
$label.Text = 'progress: 0'
$label.AutoSize = $true
$label.Left = 20
$label.Top = 60
$form.Controls.Add($label)

$script:step = 0
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({
    $script:step = $script:step + 10
    if ($script:step -gt 100) { $script:step = 0 }
    $bar.Value = $script:step
    $label.Text = "progress: $($script:step)"
})
$timer.Start()

$closeTimer = New-Object System.Windows.Forms.Timer
$closeTimer.Interval = $DurationMs
$closeTimer.Add_Tick({
    $closeTimer.Stop()
    $form.Close()
})
$closeTimer.Start()

[void]$form.ShowDialog()
"TARGET_DONE"