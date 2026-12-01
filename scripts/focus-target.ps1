# 按标题把窗口抢到前台（冒烟辅助）
# 单独一个进程来做：AttachThreadInput 在同一进程内抢自己刚创建的窗口不稳定，
# 由外部进程对已存在的窗口调用更可靠。
param(
    [string]$Title = 'WinMcpClickTarget',
    [int]$Retries = 5
)

$ErrorActionPreference = 'Stop'

$src = @'
using System;
using System.Runtime.InteropServices;

public class FocusWin {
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

    public static bool Force(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return false;
        ShowWindow(hwnd, 9);            // SW_RESTORE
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
if (-not ('FocusWin' -as [type])) { Add-Type -TypeDefinition $src }

$target = Get-Process | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
if ($null -eq $target) {
    "NOTFOUND"
    exit 1
}

$handle = $target.MainWindowHandle
if ($handle -eq 0) {
    "NOHANDLE"
    exit 1
}

$ok = $false
for ($i = 0; $i -lt $Retries; $i++) {
    try { $ok = [FocusWin]::Force([IntPtr]$handle) } catch { $ok = $false }
    if ($ok) { break }
    Start-Sleep -Milliseconds 150
}

if ($ok) {
    "FOCUSED|$handle"
    exit 0
}
"FAILED|$handle"
exit 1