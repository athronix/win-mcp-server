# ---------------------------------------------------------------------------
# UIA 原生事件监听（CL-020 / CL-021）
# ---------------------------------------------------------------------------
# 为什么必须是独立进程 + STA + Application.Run()：
#
# 之前在桥进程里试过四种组合全部拿不到回调（hits=0）：进程内订阅 + DoEvents、
# 独立 STA 进程 + DoEvents、窗口作用域 + 真实菜单弹出、scriptblock 委托换 C# 委托。
# 真正的原因是 DoEvents() 不是消息循环 —— UIA 客户端事件要求线程上有真正的
# Windows 消息泵，而 Application.Run() 才提供它。换成 Run() 之后同一个测试
# 立刻拿到 structure=2。
#
# 三类事件：
#   structure  ChildAdded / ChildRemoved / ChildrenReordered …
#   focus      焦点迁移
#   property   值 / 名称 / 启用 / 可见性 / 勾选状态变化
#
# property 走独立快速路径，与另外两类完全不同：
#
#   property 事件的回调线程不是消息泵线程。一旦对某个无响应窗口调用
#   element.Current.*，那个线程会永久挂住，而 UIA 用同一线程派发后续 property
#   事件 —— 整类事件全停，连退出定时器都等不到。实测：只订 property 时
#   第一个事件就卡死（hits 恒为 1，其余全 0），而只订 structure 时完全正常。
#
#   所以 OnProperty 只读 eventArgs 里的 Property / NewValue，绝不碰 sender。
#   代价：property 事件没有 hwnd/role/name，handle / roles / textContains
#   过滤对它不生效；返回体用 noElement:true 标注。但它要解决的问题
#   ——"等值变到 100%"——只需要 changeType + value。
#
# 输出协议：
#   READY|<订阅结果>
#   EVT|{json}
#   DONE|{json}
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

# 中文窗口名必须走 UTF-8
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
# 必须显式引用：-ReferencedAssemblies 会覆盖默认引用集，少了它 C# 里 Console 会 CS0103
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
    public static int FastEvents = 0;
    public static int MaxEvents = 200;
    public static long HandleFilter = 0;
    public static string TextFilter = "";
    public static string[] Roles = new string[0];
    public static DateTime Start = DateTime.UtcNow;

    // 结构/焦点事件的 sender 通过这个字段过渡
    public static AutomationElement PendingElement = null;

    // 节流记录用固定数组而不是 Dictionary：-ReferencedAssemblies 覆盖默认引用集后，
    // System.Collections 的类型会 CS0246（补 ref assembly 也无效）。
    const int ThrottleSlots = 512;
    static string[] throttleKeys = new string[ThrottleSlots];
    static long[] throttleAt = new long[ThrottleSlots];
    static int throttleCursor = 0;

    // 订阅的属性。数量克制：UIA 对单次订阅的属性数有限制，每多一个也多一份噪音。
    public static AutomationProperty[] WatchProperties = new AutomationProperty[] {
        ValuePattern.ValueProperty,
        RangeValuePattern.ValueProperty,
        AutomationElement.NameProperty,
        AutomationElement.IsEnabledProperty,
        AutomationElement.IsOffscreenProperty,
        TogglePattern.ToggleStateProperty
    };

    public static long NowMs() {
        return (long)(DateTime.UtcNow - Start).TotalMilliseconds;
    }

    public static string Esc(string value) {
        if (string.IsNullOrEmpty(value)) return "";
        return value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ").Replace("\t", " ");
    }

    static void EmitLine(string line) {
        Console.Out.WriteLine(line);
        Console.Out.Flush();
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

    /// 在 C# 内部调用属性订阅。
    /// 不能在脚本侧直接调：AddAutomationPropertyChangedEventHandler 的最后一个参数是
    /// params AutomationProperty[]，脚本传数组时不会展开（整数组被当成单个元素），
    /// 结果是"订阅成功但永远不触发"且不报错。
    public static void SubscribeProperties(AutomationElement root, AutomationPropertyChangedEventHandler handler) {
        Automation.AddAutomationPropertyChangedEventHandler(root, TreeScope.Subtree, handler, WatchProperties);
    }

    /// 结构 / 焦点事件：带完整元素语义（这两类回调在消息泵线程上，读属性是安全的）
    public static void Emit(string changeType) {
        Hits = Hits + 1;
        if (Pushed >= MaxEvents) { CapDrops = CapDrops + 1; return; }
        try {
            AutomationElement element = PendingElement;
            PendingElement = null;
            if (changeType == "focus" && element == null) {
                try { element = AutomationElement.FocusedElement; } catch { element = null; }
            }
            if (element == null) { NullSenders = NullSenders + 1; return; }

            string role = MapRole(element.Current.ControlType);
            string name = element.Current.Name ?? "";
            string automationId = element.Current.AutomationId ?? "";
            if (name.Length > 200) name = name.Substring(0, 200);

            // 向上定位顶层窗口：优先 ControlType.Window，任务栏按钮之类没有 Window
            // 祖先（祖先是 ToolBar/Pane），退一步取最近的有句柄的祖先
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
            // 没有它会刷屏（一个窗口展开瞬间能产生上百条 ChildAdded）。
            string key = hwnd + "|" + role + "|" + name + "|" + changeType;
            long now = NowMs();
            long last = LastSeenMs(key);
            if (last >= 0 && now - last < 120) {
                Suppressed = Suppressed + 1;
                return;
            }
            StoreSeen(key, now);

            Pushed = Pushed + 1;
            EmitLine("EVT|{\"atMs\":" + now
                + ",\"windowHandle\":" + hwnd
                + ",\"windowTitle\":\"" + Esc(title) + "\""
                + ",\"role\":\"" + Esc(role) + "\""
                + ",\"name\":\"" + Esc(name) + "\""
                + ",\"automationId\":\"" + Esc(automationId) + "\""
                + ",\"changeType\":\"" + Esc(changeType) + "\""
                + ",\"value\":\"\"}");
        } catch {
            Errors = Errors + 1;
        }
    }

    /// 属性事件：绝不读 sender 的任何属性（原因见文件头注释）
    public static void EmitPropertyFast(string prop, string value) {
        Hits = Hits + 1;
        if (Pushed >= MaxEvents) { CapDrops = CapDrops + 1; return; }

        string changeType = "property:" + prop;
        string key = "fast|" + changeType + "|" + value;
        long now = NowMs();
        long last = LastSeenMs(key);
        if (last >= 0 && now - last < 120) {
            Suppressed = Suppressed + 1;
            return;
        }
        StoreSeen(key, now);

        Pushed = Pushed + 1;
        FastEvents = FastEvents + 1;
        EmitLine("EVT|{\"atMs\":" + now
            + ",\"windowHandle\":0"
            + ",\"windowTitle\":\"\""
            + ",\"role\":\"\""
            + ",\"name\":\"\""
            + ",\"automationId\":\"\""
            + ",\"changeType\":\"" + Esc(changeType) + "\""
            + ",\"value\":\"" + Esc(value) + "\""
            + ",\"noElement\":true}");
    }

    public static void OnStructure(object sender, StructureChangedEventArgs e) {
        string kind = "structure";
        try { kind = "structure:" + e.StructureChangeType.ToString(); } catch { }
        PendingElement = sender as AutomationElement;
        Emit(kind);
    }

    public static void OnFocus(object sender, AutomationFocusChangedEventArgs e) {
        // 焦点事件的 sender 实测经常是 null（文档说"应该是"元素，实现并不保证），
        // Emit 里会回退到 AutomationElement.FocusedElement
        PendingElement = sender as AutomationElement;
        Emit("focus");
    }

    public static void OnProperty(object sender, AutomationPropertyChangedEventArgs e) {
        // ProgrammaticName 实际是 AutomationElementIdentifiers.NameProperty 这种长名，
        // 取最后一段并去掉 Property 后缀 → Name / Value / IsOffscreen
        string prop = "unknown";
        try {
            string full = e.Property == null ? "" : e.Property.ProgrammaticName;
            if (full != null) {
                int dot = full.LastIndexOf('.');
                if (dot >= 0) full = full.Substring(dot + 1);
                if (full.EndsWith("Property")) full = full.Substring(0, full.Length - 8);
                if (full.Length > 0) prop = full;
            }
        } catch { }

        string value = "";
        try {
            if (e.NewValue != null) value = e.NewValue.ToString();
            if (value != null && value.Length > 120) value = value.Substring(0, 120) + "...";
        } catch { }

        EmitPropertyFast(prop, value);
    }
}

public class WinMcpUiaContext : ApplicationContext { }
'@
}

[WinMcpUiaEvents]::MaxEvents = $MaxEvents
[WinMcpUiaEvents]::HandleFilter = if ($Handle -gt 0) { $Handle } else { 0 }
[WinMcpUiaEvents]::TextFilter = if ($null -eq $TextContains) { '' } else { $TextContains }
[WinMcpUiaEvents]::Roles = [string[]]@()
if (-not [string]::IsNullOrWhiteSpace($RolesJson)) {
    try {
        $parsedRoles = @($RolesJson | ConvertFrom-Json)
        [WinMcpUiaEvents]::Roles = [string[]]@($parsedRoles | ForEach-Object { [string]$_ } | Where-Object { $_.Length -gt 0 })
    } catch {
        [WinMcpUiaEvents]::Roles = [string[]]@()
    }
}

$eventSet = @($Events -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_.Length -gt 0 })
$wantStructure = $eventSet -contains 'structure'
$wantFocus = $eventSet -contains 'focus'
$wantProperty = $eventSet -contains 'property'
if (-not $wantStructure -and -not $wantFocus -and -not $wantProperty) { $wantStructure = $true }

$context = New-Object WinMcpUiaContext
$subscriptionsOk = @()
$root = [System.Windows.Automation.AutomationElement]::RootElement

if ($wantStructure) {
    try {
        $structureHandler = [System.Delegate]::CreateDelegate(
            [System.Windows.Automation.StructureChangedEventHandler],
            [WinMcpUiaEvents].GetMethod('OnStructure')
        )
        [System.Windows.Automation.Automation]::AddStructureChangedEventHandler(
            $root,
            [System.Windows.Automation.TreeScope]::Subtree,
            $structureHandler
        )
        $subscriptionsOk += 'structure'
        $script:structureHandler = $structureHandler
    } catch {
        $subscriptionsOk += ('structure-fail:' + ($_.Exception.Message -replace '[\r\n|]', ' '))
    }
}

if ($wantFocus) {
    try {
        $focusHandler = [System.Delegate]::CreateDelegate(
            [System.Windows.Automation.AutomationFocusChangedEventHandler],
            [WinMcpUiaEvents].GetMethod('OnFocus')
        )
        [System.Windows.Automation.Automation]::AddAutomationFocusChangedEventHandler($focusHandler)
        $subscriptionsOk += 'focus'
        $script:focusHandler = $focusHandler
    } catch {
        $subscriptionsOk += ('focus-fail:' + ($_.Exception.Message -replace '[\r\n|]', ' '))
    }
}

if ($wantProperty) {
    try {
        $propertyHandler = [System.Delegate]::CreateDelegate(
            [System.Windows.Automation.AutomationPropertyChangedEventHandler],
            [WinMcpUiaEvents].GetMethod('OnProperty')
        )
        [WinMcpUiaEvents]::SubscribeProperties($root, $propertyHandler)
        $subscriptionsOk += 'property'
        $script:propertyHandler = $propertyHandler
    } catch {
        $subscriptionsOk += ('property-fail:' + ($_.Exception.Message -replace '[\r\n|]', ' '))
    }
}

[Console]::Out.WriteLine("READY|" + (($subscriptionsOk -join ',')))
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
}

# 单引号拼接：双引号字符串里没有反斜杠转义（只有反引号与 ""），
# 直接写 \" 会让解析器把引号当成字符串结束。
$doneLine = 'DONE|{"hits":' + [WinMcpUiaEvents]::Hits +
    ',"pushed":' + [WinMcpUiaEvents]::Pushed +
    ',"suppressed":' + [WinMcpUiaEvents]::Suppressed +
    ',"errors":' + [WinMcpUiaEvents]::Errors +
    ',"nullSenders":' + [WinMcpUiaEvents]::NullSenders +
    ',"scopeDrops":' + [WinMcpUiaEvents]::ScopeDrops +
    ',"filterDrops":' + [WinMcpUiaEvents]::FilterDrops +
    ',"capDrops":' + [WinMcpUiaEvents]::CapDrops +
    ',"maxEvents":' + [WinMcpUiaEvents]::MaxEvents +
    ',"fastEvents":' + [WinMcpUiaEvents]::FastEvents +
    ',"elapsedMs":' + [WinMcpUiaEvents]::NowMs() + '}'
[Console]::Out.WriteLine($doneLine)
[Console]::Out.Flush()