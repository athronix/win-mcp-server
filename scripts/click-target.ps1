# 点击靶子：一个带大按钮的窗口，把自己的按钮中心坐标打到 stdout
param([int]$DurationMs = 8000)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = 'WinMcpClickTarget'
$form.Width = 420
$form.Height = 240
$form.StartPosition = 'CenterScreen'
# 置顶：否则点击可能落到盖在它上面的窗口
$form.TopMost = $true

$button = New-Object System.Windows.Forms.Button
$button.Text = 'RecordMe'
$button.Name = 'recordMeButton'
$button.Width = 200
$button.Height = 60
$button.Left = 100
$button.Top = 80
$button.Add_Click({ $script:clicks = $script:clicks + 1; $button.Text = "RecordMe ($($script:clicks))" })
$form.Controls.Add($button)

$script:clicks = 0

$form.Add_Shown({
    $screenPoint = $button.PointToScreen((New-Object System.Drawing.Point([int]($button.Width / 2), [int]($button.Height / 2))))
    [Console]::Out.WriteLine("BUTTON|$($screenPoint.X)|$($screenPoint.Y)")
    [Console]::Out.Flush()
})

$closeTimer = New-Object System.Windows.Forms.Timer
$closeTimer.Interval = $DurationMs
$closeTimer.Add_Tick({
    $closeTimer.Stop()
    [Console]::Out.WriteLine("CLICKS|$($script:clicks)")
    [Console]::Out.Flush()
    $form.Close()
})
$closeTimer.Start()

[void]$form.ShowDialog()