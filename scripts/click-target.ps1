# 点击靶子：一个带大按钮的窗口，把自己的按钮中心坐标打到 stdout
param([int]$DurationMs = 8000, [string]$Title = 'WinMcpClickTarget', [int]$PosX = -1, [int]$PosY = -1)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = $Title
$form.Width = 420
$form.Height = 320
if ($PosX -ge 0 -and $PosY -ge 0) {
    # 第二个窗口要放到不重叠的位置：两个都是 TopMost，重叠时后起来的那个
    # 永远压在先起来的上面，点第一个窗口的坐标会落到第二个上
    $form.StartPosition = 'Manual'
    $form.Left = $PosX
    $form.Top = $PosY
} else {
    $form.StartPosition = 'CenterScreen'
}
# 置顶 + 强制前台：冒烟在用户真实桌面上跑，靶子被别的窗口盖住时
# 模拟点击会落到别人身上，录制出来的语义就全错了
$form.TopMost = $true

$forceForeground = @'
using System;
using System.Runtime.InteropServices;

public class ClickFg {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint attach, uint attachTo, bool doAttach);

    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    const uint SWP_NOMOVE = 0x0002;
    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_SHOWWINDOW = 0x0040;

    /// 抢前台。
    ///
    /// 单靠 SetForegroundWindow 会被 Windows 的前台锁定策略挡掉（只有"当前就是
    /// 前台"或"刚收到用户输入"的进程才能改前台）。AttachThreadInput 把本线程
    /// 挂到当前前台线程的输入队列上，就能绕过这个限制。
    public static bool Force(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return false;
        ShowWindow(hwnd, 5);
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);

        IntPtr fg = GetForegroundWindow();
        uint pid;
        uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, out pid);
        uint myThread = GetCurrentThreadId();
        bool attached = false;
        if (fgThread != 0 && fgThread != myThread) {
            attached = AttachThreadInput(myThread, fgThread, true);
        }
        try {
            SetForegroundWindow(hwnd);
            SetForegroundWindow(hwnd);
        } finally {
            if (attached) AttachThreadInput(myThread, fgThread, false);
        }
        return GetForegroundWindow() == hwnd;
    }
}
'@
if (-not ('ClickFg' -as [type])) { Add-Type -TypeDefinition $forceForeground }

$button = New-Object System.Windows.Forms.Button
$button.Text = 'RecordMe'
$button.Name = 'recordMeButton'
$button.Width = 200
$button.Height = 60
$button.Left = 100
$button.Top = 80
$button.Add_Click({ $script:clicks = $script:clicks + 1; $button.Text = "RecordMe ($($script:clicks))" })
$form.Controls.Add($button)

# Text box for the typing / IME smoke (CL-026): recording must recover typed text
# by diffing the focused element's value, not from the keyboard hook.
$box = New-Object System.Windows.Forms.TextBox
$box.Name = 'recordInput'
$box.AccessibleName = 'recordInput'
$box.Width = 260
$box.Top = 170
$box.Left = 70
$box.Text = ''
$form.Controls.Add($box)

$script:clicks = 0

$form.Add_Shown({
    $ok = $false
    for ($i = 0; $i -lt 8; $i++) {
        try { $ok = [ClickFg]::Force($form.Handle) } catch { $ok = $false }
        if ($ok) { break }
        Start-Sleep -Milliseconds 120
    }
    # 布局稳定后再取坐标：刚 Shown 时 PointToScreen 可能还是旧值
    Start-Sleep -Milliseconds 250
    $screenPoint = $button.PointToScreen((New-Object System.Drawing.Point([int]($button.Width / 2), [int]($button.Height / 2))))
    [Console]::Out.WriteLine("BUTTON|$($screenPoint.X)|$($screenPoint.Y)")
    # 自报窗口句柄：冒烟需要它做录制作用域过滤。
    # 靠"当前前台窗口"推断不可靠 —— 同名旧窗口没退干净时会取到别人的 handle。
    [Console]::Out.WriteLine("WINDOW|$($form.Handle.ToInt64())")
    [Console]::Out.WriteLine("FOREGROUND|$(if ([ClickFg]::GetForegroundWindow() -eq $form.Handle) { 'self' } else { 'other' })")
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