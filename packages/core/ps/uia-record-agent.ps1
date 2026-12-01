# ---------------------------------------------------------------------------
# 操作录制（CL-023）
# ---------------------------------------------------------------------------
# 为什么用低级钩子（WH_MOUSE_LL / WH_KEYBOARD_LL）而不是 UIA 事件：
# UIA 只告诉你"元素出现了/焦点变了"，它**不知道用户点了什么**。
# 要记录"点了哪个按钮"，只能拿鼠标坐标，再用 `AutomationElement.FromPoint`
# 反查该坐标下的元素语义 —— 这才是可重放的粒度。
#
# ★ 两个设计约束决定了本脚本只记坐标、不查 UIA：
#
#   1. 低级钩子回调必须极快返回 —— 系统有超时阈值（超了会卸载钩子），
#      而且这期间用户的鼠标键盘是被阻塞的。实测在回调里调
#      `AutomationElement.FromPoint` 要 100ms 以上（跨进程 COM），
#      连续点击时会丢事件。
#   2. C# 里开后台线程也走不通：`Add-Type -ReferencedAssemblies` 会覆盖默认
#      引用集，`System.Threading.Thread` 报 CS0234，补 ref assembly 也无效。
#
# 所以这里只做微秒级的 Win32 工作：记录坐标 + 用 WindowFromPoint 拿顶层窗口。
# 元素语义由调用方（Node 侧）拿到坐标后再异步反查（desktop 模块的
# `Resolve-UiElementAtPoint`）。职责分开后钩子回调 <1ms，输入零延迟。
#
# 隐私约束：默认不记录输入的字符（只记"发生了输入"）。开启 -CaptureText 才记字符，
# 此时屏幕上一切键盘输入（含密码）都会进入录制结果 —— 调用方必须先告知用户。
#
# 输出协议：
#   READY|<hook state>|captureText=<bool>|warmupMs=<n>
#   ACT|{json}     一条用户动作
#   DONE|{json}    统计
#
# 注意：用 -File 启动时所有参数都以字符串传入，[bool] 参数连 "0"/"1" 都会报
# "无法将 System.String 转换为 System.Boolean"，所以布尔量一律用 [int]。
param(
    [int]$DurationMs = 10000,
    [int]$CaptureText = 0,
    [int]$MaxActions = 500,
    [int]$CaptureKeyboard = 1,
    [int64]$Handle = 0
)

$ErrorActionPreference = 'Stop'

if ($DurationMs -lt 500) { $DurationMs = 500 }
if ($DurationMs -gt 60000) { $DurationMs = 60000 }
if ($MaxActions -lt 1) { $MaxActions = 1 }
if ($MaxActions -gt 2000) { $MaxActions = 2000 }

$captureTextEnabled = ($CaptureText -ne 0)
$captureKeyboardEnabled = ($CaptureKeyboard -ne 0)

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

Add-Type -AssemblyName System.Windows.Forms

$formsAsm = [System.Windows.Forms.Application].Assembly.Location
$consoleAsm = [System.Console].Assembly.Location

if (-not ('WinMcpRecorder' -as [type])) {
    Add-Type -ReferencedAssemblies @($formsAsm, $consoleAsm) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public struct REC_POINT { public int X; public int Y; }

[StructLayout(LayoutKind.Sequential)]
public struct REC_MSLLHOOKSTRUCT {
    public REC_POINT pt;
    public uint mouseData;
    public uint flags;
    public uint time;
    public IntPtr dwExtraInfo;
}

[StructLayout(LayoutKind.Sequential)]
public struct REC_KBDLLHOOKSTRUCT {
    public uint vkCode;
    public uint scanCode;
    public uint flags;
    public uint time;
    public IntPtr dwExtraInfo;
}

public class WinMcpRecorder {
    public const int WH_KEYBOARD_LL = 13;
    public const int WH_MOUSE_LL = 14;
    public const int WM_LBUTTONDOWN = 0x0201;
    public const int WM_RBUTTONDOWN = 0x0204;
    public const int WM_MOUSEWHEEL = 0x020A;
    public const int WM_KEYDOWN = 0x0100;
    public const int WM_SYSKEYDOWN = 0x0104;
    public const int VK_SHIFT = 0x10;

    public delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")]
    public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr GetModuleHandle(string lpModuleName);
    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint MapVirtualKey(uint uCode, uint uMapType);
    [DllImport("user32.dll")]
    public static extern IntPtr WindowFromPoint(REC_POINT point);
    [DllImport("user32.dll")]
    public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextW(IntPtr hwnd, System.Text.StringBuilder text, int maxCount);

    public static IntPtr MouseHook = IntPtr.Zero;
    public static IntPtr KeyHook = IntPtr.Zero;
    public static HookProc MouseProcRef;
    public static HookProc KeyProcRef;

    public static bool CaptureText = false;
    public static bool KeyboardEnabled = true;
    public static int MaxActions = 500;
    // 只录这个窗口内的输入；0 = 全桌面。
    // 没有它，录制会把用户同时在做的事（别的窗口的点击/打字）一并录进去，
    // 重放时会重演这些无关操作 —— 既是噪音也是风险。
    public static long HandleFilter = 0;
    public static int FilteredOut = 0;
    public static int Emitted = 0;
    public static int Dropped = 0;
    public static DateTime Start = DateTime.UtcNow;
    public static long NowMs() {
        return (long)(DateTime.UtcNow - Start).TotalMilliseconds;
    }

    public static string Esc(string value) {
        if (string.IsNullOrEmpty(value)) return "";
        return value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ").Replace("\t", " ");
    }

    static void Write(string line) {
        // 低级钩子回调都在安装线程上串行执行，不需要锁；
        // 而 lock 会引入 System.Threading.Monitor，触发同样的引用集缺失问题
        Console.Out.WriteLine(line);
        Console.Out.Flush();
    }

    static bool Reserve() {
        if (Emitted >= MaxActions) { Dropped = Dropped + 1; return false; }
        Emitted = Emitted + 1;
        return true;
    }

    /// 纯 Win32 取顶层窗口句柄与标题：微秒级，可以放在钩子回调里
    static void DescribeWindow(int x, int y, out long hwnd, out string title) {
        hwnd = 0;
        title = "";
        try {
            REC_POINT screenPoint = new REC_POINT();
            screenPoint.X = x;
            screenPoint.Y = y;
            IntPtr raw = WindowFromPoint(screenPoint);
            if (raw != IntPtr.Zero) {
                IntPtr root = GetAncestor(raw, 2); // GA_ROOT
                hwnd = (root != IntPtr.Zero ? root : raw).ToInt64();
            }
            if (hwnd != 0) {
                System.Text.StringBuilder buffer = new System.Text.StringBuilder(512);
                if (GetWindowTextW(new IntPtr(hwnd), buffer, 512) > 0) title = buffer.ToString();
            }
        } catch { }
    }

    /// Keyboard events have no coordinates, so the scope is the foreground window.
    /// The handle+title are also recorded: replay has to re-focus that window
    /// before sending keys, otherwise a cross-application flow types into
    /// whatever happens to be in front at replay time.
    static void DescribeForeground(out long hwnd, out string title) {
        hwnd = 0;
        title = "";
        try {
            IntPtr raw = GetForegroundWindow();
            if (raw != IntPtr.Zero) {
                IntPtr root = GetAncestor(raw, 2); // GA_ROOT
                hwnd = (root != IntPtr.Zero ? root : raw).ToInt64();
            }
            if (hwnd != 0) {
                System.Text.StringBuilder buffer = new System.Text.StringBuilder(512);
                if (GetWindowTextW(new IntPtr(hwnd), buffer, 512) > 0) title = buffer.ToString();
            }
        } catch { }
    }

    public static IntPtr MouseProc(int nCode, IntPtr wParam, IntPtr lParam) {
        // 必须极致轻量：只解析坐标 + 一次 Win32 取窗口，绝不碰 UIA
        try {
            if (nCode >= 0) {
                int msg = wParam.ToInt32();
                if (msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN || msg == WM_MOUSEWHEEL) {
                    REC_MSLLHOOKSTRUCT data = (REC_MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(REC_MSLLHOOKSTRUCT));
                    if (Reserve()) {
                        long hwnd;
                        string title;
                        DescribeWindow(data.pt.X, data.pt.Y, out hwnd, out title);
                        // 设了 Handle 就只录该窗口；用户的无关点击不该进录制结果
                        if (HandleFilter > 0 && hwnd != HandleFilter) {
                            FilteredOut = FilteredOut + 1;
                            Emitted = Emitted - 1;
                            return CallNextHookEx(MouseHook, nCode, wParam, lParam);
                        }
                        string kind = msg == WM_MOUSEWHEEL ? "wheel" : "click";
                        string button = msg == WM_RBUTTONDOWN ? "right" : "left";
                        int delta = msg == WM_MOUSEWHEEL ? (short)((data.mouseData >> 16) & 0xFFFF) : 0;
                        Write("ACT|{\"atMs\":" + NowMs() + ",\"kind\":\"" + kind + "\""
                            + ",\"x\":" + data.pt.X + ",\"y\":" + data.pt.Y
                            + ",\"button\":\"" + button + "\",\"delta\":" + delta
                            + ",\"windowHandle\":" + hwnd + ",\"windowTitle\":\"" + Esc(title) + "\"}");
                    }
                }
            }
        } catch {
            // 钩子回调里绝不能抛：抛了会被系统卸钩子
        }
        return CallNextHookEx(MouseHook, nCode, wParam, lParam);
    }

    public static IntPtr KeyProc(int nCode, IntPtr wParam, IntPtr lParam) {
        try {
            if (nCode >= 0 && KeyboardEnabled) {
                int msg = wParam.ToInt32();
                if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
                    REC_KBDLLHOOKSTRUCT data = (REC_KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(REC_KBDLLHOOKSTRUCT));
                    // vkCode 0 / 231(VK_PACKET) = KEYEVENTF_UNICODE 注入或输入法送来的字符：
                    // 没有物理按键可言。这类事件本身就是"文本"，由焦点文本采样负责
                    // 还原，记下来只会变成一堆重放时映射不成按键名的噪音。
                    if (data.vkCode == 0 || data.vkCode == 231) { return CallNextHookEx(KeyHook, nCode, wParam, lParam); }
                    // 键盘事件没有坐标，用"当前前台窗口"判断作用域
                    long fg = 0;
                    string fgTitle = "";
                    DescribeForeground(out fg, out fgTitle);
                    if (HandleFilter > 0 && fg != HandleFilter) {
                        FilteredOut = FilteredOut + 1;
                        return CallNextHookEx(KeyHook, nCode, wParam, lParam);
                    }
                    if (Reserve()) {
                        string charText = "";
                        bool shifted = (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0;
                        if (CaptureText) {
                            uint mapped = MapVirtualKey(data.vkCode, 2);
                            if (mapped >= 32 && mapped < 127) {
                                char c = (char)mapped;
                                if (!shifted) c = char.ToLowerInvariant(c);
                                charText = c.ToString();
                            }
                        }
                        Write("ACT|{\"atMs\":" + NowMs() + ",\"kind\":\"key\""
                            + ",\"vk\":" + data.vkCode + ",\"shift\":" + (shifted ? "true" : "false")
                            + ",\"char\":\"" + Esc(charText) + "\""
                            + ",\"windowHandle\":" + fg + ",\"windowTitle\":\"" + Esc(fgTitle) + "\"}");
                    }
                }
            }
        } catch {
        }
        return CallNextHookEx(KeyHook, nCode, wParam, lParam);
    }

    public static string Install() {
        MouseProcRef = new HookProc(MouseProc);
        KeyProcRef = new HookProc(KeyProc);
        IntPtr module = GetModuleHandle(null);

        MouseHook = SetWindowsHookEx(WH_MOUSE_LL, MouseProcRef, module, 0);
        if (KeyboardEnabled) { KeyHook = SetWindowsHookEx(WH_KEYBOARD_LL, KeyProcRef, module, 0); }

        string state = "mouse=" + (MouseHook != IntPtr.Zero ? "ok" : "fail");
        if (KeyboardEnabled) { state += " keyboard=" + (KeyHook != IntPtr.Zero ? "ok" : "fail"); }
        return state;
    }

    public static void Uninstall() {
        if (MouseHook != IntPtr.Zero) { try { UnhookWindowsHookEx(MouseHook); } catch { } MouseHook = IntPtr.Zero; }
        if (KeyHook != IntPtr.Zero) { try { UnhookWindowsHookEx(KeyHook); } catch { } KeyHook = IntPtr.Zero; }
    }
}

public class RecorderContext : ApplicationContext { }
'@
}

[WinMcpRecorder]::CaptureText = $captureTextEnabled
[WinMcpRecorder]::KeyboardEnabled = $captureKeyboardEnabled
[WinMcpRecorder]::MaxActions = $MaxActions
[WinMcpRecorder]::HandleFilter = if ($Handle -gt 0) { $Handle } else { 0 }

$context = New-Object RecorderContext
$installState = [WinMcpRecorder]::Install()

[Console]::Out.WriteLine("READY|" + $installState + "|captureText=" + $captureTextEnabled)
[Console]::Out.Flush()

$exitTimer = New-Object System.Windows.Forms.Timer
$exitTimer.Interval = $DurationMs
$exitTimer.Add_Tick({
    $exitTimer.Stop()
    $context.ExitThread()
})
$exitTimer.Start()

try {
    [System.Windows.Forms.Application]::Run($context)
} catch {
    [Console]::Out.WriteLine("ERR|" + ($_.Exception.Message -replace '[\r\n]', ' '))
} finally {
    # 先摘钩子（不再收新输入），再排空队列
    [WinMcpRecorder]::Uninstall()
}

$doneLine = 'DONE|{"actions":' + [WinMcpRecorder]::Emitted +
    ',"dropped":' + [WinMcpRecorder]::Dropped +
    ',"filteredOut":' + [WinMcpRecorder]::FilteredOut +
    ',"elapsedMs":' + [WinMcpRecorder]::NowMs() +
    ',"captureText":' + $(if ($captureTextEnabled) { 'true' } else { 'false' }) +

    ',"installed":"' + ($installState -replace '["\\]', '') + '"}'
[Console]::Out.WriteLine($doneLine)
[Console]::Out.Flush()