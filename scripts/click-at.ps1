# 在指定屏幕坐标模拟一次左键点击（录制测试用）
param([int]$X = 0, [int]$Y = 0, [int]$DelayMs = 120)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$src = @'
using System;
using System.Runtime.InteropServices;

public struct MPOINT { public int X; public int Y; }

public class WinMcpClicker {
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out MPOINT p);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(MPOINT p);
}
'@
if (-not ('WinMcpClicker' -as [type])) { Add-Type -TypeDefinition $src }

$origin = New-Object MPOINT
[void][WinMcpClicker]::GetCursorPos([ref]$origin)

# 先移动过去（许多控件需要 hover 后才响应）
[void][WinMcpClicker]::SetCursorPos($X, $Y)
Start-Sleep -Milliseconds $DelayMs
[WinMcpClicker]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)  # LEFTDOWN
Start-Sleep -Milliseconds 40
[WinMcpClicker]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)  # LEFTUP
Start-Sleep -Milliseconds 60

# 恢复原位置，避免影响用户
[void][WinMcpClicker]::SetCursorPos($origin.X, $origin.Y)
"CLICKED|$X|$Y"