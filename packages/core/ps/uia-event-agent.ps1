# ---------------------------------------------------------------------------
# UIA 原生事件监听（CL-020）
# ---------------------------------------------------------------------------
# 为什么必须是独立进程 + STA + Application.Run()：
#
# 之前在桥进程里试过四种组合全部拿不到回调（hits=0）：进程内订阅 + DoEvents、
# 独立 STA 进程 + DoEvents、窗口作用域 + 真实菜单弹出、scriptblock 委托换 C# 委托。
# 真正的原因是 **DoEvents() 不是消息循环** —— UIA 客户端事件要求线程上有真正的
# Windows 消息泵，而 `Application.Run()` 才提供它。换成 Run() 之后同一个测试
# 立刻拿到 structure=2。
#
# 所以这里的结构是：隐藏的 ApplicationContext + Application.Run() 泵消息，
# 事件回调里直接写 stdout（行协议），Node 侧按行解析。进程寿命由 DurationMs 决定，
# 到点用 Timer 退出；调用方另有 kill 兜底。
#
# 输出协议：
#   READY               订阅完成，开始收事件
#   EVT|{json}          一条事件
#   DONE|{json}         统计汇总（hits/pushed/suppressed/errors/elapsedMs）
param(
    [int]$DurationMs = 5000,
    [int64]$Handle = 0,
    [string]$RolesJson = '[]',
    [string]$TextContains = '',
    [int]$MaxEvents = 200,
    [string]$Events = 'structure,focus'
)

$ErrorActionPreference = 'Stop'

if ($DurationMs -lt 100) { $DurationMs = 100 }
if ($DurationMs -gt 60000) { $DurationMs = 60000 }
if ($MaxEvents -lt 1) { $MaxEvents = 1 }
if ($MaxEvents -gt 2000) { $MaxEvents = 2000 }

# 中文窗口名必须走 UTF-8，否则 Node 侧读到乱码
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

$uiaClient = [System.Windows.Automation.AutomationElement].Assembly.Location
$uiaTypes = [System.Windows.Automation.StructureChangedEventArgs].Assembly.Location
$formsAsm = [System.Windows.Forms.Application].Assembly.Location
# 必须显式引用：Add-Type -ReferencedAssemblies 会覆盖默认引用集，
# 少了这一条 C# 里的 Console 会 CS0103。
$consoleAsm = [System.Console].Assembly.Location

if (-not ('WinMcpUiaEvents' -as [type])) {
    Add-Type -ReferencedAssemblies @($uiaClient, $uiaTypes, $formsAsm, $consoleAsm) -TypeDefinition @'
using System;
using System.Windows.Automation;
using System.Windows.Forms;

public class WinMcpUiaEvents {
    public static int Hits = 0;
    public static int Pushed = 0;
    public static int Suppressed = 0;
    public static int Errors = 0;
    public static int NullSenders = 0;
    public static int ScopeDrops = 0;
    public static int FilterDrops = 0;
    public static int CapDrops = 0;
    public static string LastError = "";
    public static int MaxEvents = 200;
    public static long HandleFilter = 0;
    public static string TextFilter = "";
    public static string[] Roles = new string[0];
    public static DateTime Start = DateTime.UtcNow;

    // 节流记录用固定数组而不是 Dictionary：Add-Type 的 -ReferencedAssemblies
    // 会覆盖默认引用集，Dictionary 要额外引 System.Collections，而这里拿到的
    // 是 ref assembly 仍会 CS0246。数组 + 环形游标零额外依赖，512 项线性扫描
    // 对节流后的事件频率完全够用。
    const int ThrottleSlots = 512;
    static string[] throttleKeys = new string[ThrottleSlots];
    static long[] throttleAt = new long[ThrottleSlots];
    static int throttleCursor = 0;

    public static long NowMs() {
        return (long)(DateTime.UtcNow - Start).TotalMilliseconds;
    }

    static long LastSeenMs(string key) {
        for (int i = 0; i < ThrottleSlots; i++) {
            if (throttleKeys[i] == key) return throttleAt[i];
        }
        return -1;
    }

    static void StoreSeen(string key, long at) {
        throttleKeys[throttleCursor] = key;
        throttleAt[throttleCursor] = at;
        throttleCursor = (throttleCursor + 1) % ThrottleSlots;
    }

    public static string MapRole(ControlType ct) {
        if (ct == null) return "generic";
        string full = ct.ProgrammaticName;
        if (full == null) return "generic";
        string shortName = full.StartsWith("ControlType.") ? full.Substring(12) : full;
        switch (shortName) {
            case "Button": return "button";
            case "Calendar": return "grid";
            case "DataGrid": return "grid";
            case "Table": return "grid";
            case "CheckBox": return "checkbox";
            case "ComboBox": return "combobox";
            case "Edit": return "textbox";
            case "Hyperlink": return "link";
            case "Image": return "img";
            case "List": return "list";
            case "ListItem": return "listitem";
            case "Menu": return "menu";
            case "MenuBar": return "menubar";
            case "MenuItem": return "menuitem";
            case "ProgressBar": return "progressbar";
            case "RadioButton": return "radio";
            case "ScrollBar": return "scrollbar";
            case "Slider": return "slider";
            case "Spinner": return "spinner";
            case "StatusBar": return "statusbar";
            case "Tab": return "tab";
            case "TabItem": return "tabitem";
            case "Text": return "text";
            case "ToolBar": return "toolbar";
            case "ToolTip": return "tooltip";
            case "Tree": return "tree";
            case "TreeItem": return "treeitem";
            case "Window": return "window";
            case "TitleBar": return "titlebar";
            case "Pane": return "pane";
            case "Document": return "document";
            case "Group": return "group";
            case "Custom": return "custom";
            default: return "generic";
        }
    }

    public static string Esc(string value) {
        if (string.IsNullOrEmpty(value)) return "";
        return value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ").Replace("\t", " ");
    }

    public static bool InScope(long hwnd) {
        if (HandleFilter == 0) return true;
        return hwnd == HandleFilter;
    }

    public static bool PassesFilters(string role, string name) {
        if (Roles.Length > 0) {
            bool hit = false;
            for (int i = 0; i < Roles.Length; i++) {
                if (Roles[i] == role) { hit = true; break; }
            }
            if (!hit) return false;
        }
        if (TextFilter.Length > 0 && name.IndexOf(TextFilter, StringComparison.OrdinalIgnoreCase) < 0) return false;
        return true;
    }

    public static void Emit(AutomationElement element, string changeType) {
        Hits = Hits + 1;
        if (Pushed >= MaxEvents) { CapDrops = CapDrops + 1; return; }
        if (element == null) { NullSenders = NullSenders + 1; return; }
        try {
            string role = MapRole(element.Current.ControlType);
            string name = element.Current.Name ?? "";
            string automationId = element.Current.AutomationId ?? "";

            // 向上定位所属顶层窗口：scope 过滤与"这条事件属于哪个窗口"都靠它。
            // 优先找 ControlType.Window；但任务栏按钮之类没有 Window 祖先
            // （祖先是 ToolBar/Pane），所以退一步取最近的有句柄的祖先，
            // 至少让 windowHandle 可用（标题可能为空）。
            long hwnd = 0;
            string title = "";
            long fallbackHandle = 0;
            AutomationElement cursor = element;
            for (int i = 0; i < 12 && cursor != null; i++) {
                int handle = cursor.Current.NativeWindowHandle;
                if (handle != 0 && cursor.Current.ControlType == ControlType.Window) {
                    hwnd = handle;
                    title = cursor.Current.Name ?? "";
                    break;
                }
                if (handle != 0 && fallbackHandle == 0) fallbackHandle = handle;
                cursor = TreeWalker.ControlViewWalker.GetParent(cursor);
            }
            if (hwnd == 0) hwnd = fallbackHandle;

            if (!InScope(hwnd)) { ScopeDrops = ScopeDrops + 1; return; }
            if (!PassesFilters(role, name)) { FilterDrops = FilterDrops + 1; return; }

            // 节流：同一 (窗口, 角色, 名称, 变化类型) 120ms 内只发一次。
            // 没有它会刷屏（一个窗口展开能瞬间产生上百条 ChildAdded）。
            string key = hwnd + "|" + role + "|" + name + "|" + changeType;
            long now = NowMs();
            long last = LastSeenMs(key);
            if (last >= 0 && now - last < 120) {
                Suppressed = Suppressed + 1;
                return;
            }
            StoreSeen(key, now);

            Pushed = Pushed + 1;
            Console.Out.WriteLine(
                "EVT|{\"atMs\":" + now
                + ",\"windowHandle\":" + hwnd
                + ",\"windowTitle\":\"" + Esc(title) + "\""
                + ",\"role\":\"" + Esc(role) + "\""
                + ",\"name\":\"" + Esc(name) + "\""
                + ",\"automationId\":\"" + Esc(automationId) + "\""
                + ",\"changeType\":\"" + Esc(changeType) + "\"}"
            );
            Console.Out.Flush();
        } catch (Exception ex) {
            Errors = Errors + 1;
            if (LastError.Length == 0) LastError = ex.GetType().Name + ": " + ex.Message;
        }
    }

    public static void OnStructure(object sender, StructureChangedEventArgs e) {
        string kind = "structure";
        try { kind = "structure:" + e.StructureChangeType.ToString(); } catch { }
        Emit(sender as AutomationElement, kind);
    }

    public static void OnFocus(object sender, AutomationFocusChangedEventArgs e) {
        // 焦点事件的 sender 实测经常是 null（文档说它"应该是"元素，但实现并不保证），
        // 必须回退到 AutomationElement.FocusedElement，否则整类事件全被丢掉。
        AutomationElement element = sender as AutomationElement;
        if (element == null) {
            try { element = AutomationElement.FocusedElement; } catch { element = null; }
        }
        Emit(element, "focus");
    }
}

public class WinMcpUiaContext : ApplicationContext { }
'@
}

[WinMcpUiaEvents]::MaxEvents = $MaxEvents
[WinMcpUiaEvents]::HandleFilter = if ($Handle -gt 0) { $Handle } else { 0 }
[WinMcpUiaEvents]::TextFilter = if ($null -eq $TextContains) { '' } else { $TextContains }
[WinMcpUiaEvents]::Roles = @()
if (-not [string]::IsNullOrWhiteSpace($RolesJson)) {
    try {
        $parsedRoles = @($RolesJson | ConvertFrom-Json)
        [WinMcpUiaEvents]::Roles = [string[]]@($parsedRoles | ForEach-Object { [string]$_ } | Where-Object { $_.Length -gt 0 })
    } catch {
        [WinMcpUiaEvents]::Roles = [string[]]@()
    }
}

$wantStructure = ($Events -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() }) -contains 'structure'
$wantFocus = ($Events -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() }) -contains 'focus'
if (-not $wantStructure -and -not $wantFocus) { $wantStructure = $true }

$context = New-Object WinMcpUiaContext
$subscriptionsOk = @()

try {
    if ($wantStructure) {
        $structureHandler = [System.Delegate]::CreateDelegate(
            [System.Windows.Automation.StructureChangedEventHandler],
            [WinMcpUiaEvents].GetMethod('OnStructure')
        )
        [System.Windows.Automation.Automation]::AddStructureChangedEventHandler(
            [System.Windows.Automation.AutomationElement]::RootElement,
            [System.Windows.Automation.TreeScope]::Subtree,
            $structureHandler
        )
        $subscriptionsOk += 'structure'
        $script:structureHandler = $structureHandler
    }
} catch { }

try {
    if ($wantFocus) {
        $focusHandler = [System.Delegate]::CreateDelegate(
            [System.Windows.Automation.AutomationFocusChangedEventHandler],
            [WinMcpUiaEvents].GetMethod('OnFocus')
        )
        [System.Windows.Automation.Automation]::AddAutomationFocusChangedEventHandler($focusHandler)
        $subscriptionsOk += 'focus'
        $script:focusHandler = $focusHandler
    }
} catch { }

[Console]::Out.WriteLine("READY|" + (($subscriptionsOk -join ',')))
[Console]::Out.Flush()

# 到点退出消息循环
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
}

# 单引号拼接：双引号字符串里没有反斜杠转义（只有反引号与 ""），
# 直接写 \" 会让解析器把引号当成字符串结束。
$doneLine = 'DONE|{"hits":' + [WinMcpUiaEvents]::Hits +
    ',"pushed":' + [WinMcpUiaEvents]::Pushed +
    ',"suppressed":' + [WinMcpUiaEvents]::Suppressed +
    ',"errors":' + [WinMcpUiaEvents]::Errors +
    ',"elapsedMs":' + [WinMcpUiaEvents]::NowMs() +
    ',"nullSenders":' + [WinMcpUiaEvents]::NullSenders +
    ',"scopeDrops":' + [WinMcpUiaEvents]::ScopeDrops +
    ',"filterDrops":' + [WinMcpUiaEvents]::FilterDrops +
    ',"capDrops":' + [WinMcpUiaEvents]::CapDrops +
    ',"maxEvents":' + [WinMcpUiaEvents]::MaxEvents +
    ',"lastError":"' + ([WinMcpUiaEvents]::LastError -replace '[\\"\r\n]', ' ') + '"}'
[Console]::Out.WriteLine($doneLine)
[Console]::Out.Flush()