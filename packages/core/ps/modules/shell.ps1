# shell.ps1 -- win-shell capability module
#
# Provides:
#   Get-ShellInfo        -> pwsh version / elevated / git-bash path / platform
#   Invoke-BashCommand   -> run a bash -lc command with timeout + output capture
#
# ASCII only (Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI).

Set-StrictMode -Version 1
$ErrorActionPreference = 'Stop'

function Find-GitBash {
    # Order matters: the old version only looked at C:\Program Files\Git\bin, so a Git
    # installed on another drive (or a portable one used by the IDE) looked "missing".
    # Registry first (drive-independent), then derive from git.exe, then scan drives,
    # and only then trust PATH (bash is often not exposed on PATH even when Git is).
    $candidates = New-Object System.Collections.Generic.List[string]

    foreach ($key in @(
        'HKLM:\SOFTWARE\GitForWindows',
        'HKLM:\SOFTWARE\WOW6432Node\GitForWindows',
        'HKCU:\SOFTWARE\GitForWindows'
    )) {
        $install = $null
        try { $install = (Get-ItemProperty -LiteralPath $key -ErrorAction Stop).InstallPath } catch { }
        if (-not [string]::IsNullOrWhiteSpace($install)) {
            $candidates.Add((Join-Path $install 'usr\bin\bash.exe'))
            $candidates.Add((Join-Path $install 'bin\bash.exe'))
        }
    }

    $git = Get-Command git -ErrorAction SilentlyContinue
    if ($null -ne $git -and -not [string]::IsNullOrWhiteSpace([string]$git.Source)) {
        $gitRoot = Split-Path (Split-Path ([string]$git.Source) -Parent) -Parent
        if (-not [string]::IsNullOrWhiteSpace($gitRoot)) {
            $candidates.Add((Join-Path $gitRoot 'usr\bin\bash.exe'))
            $candidates.Add((Join-Path $gitRoot 'bin\bash.exe'))
        }
    }

    foreach ($drive in @('C:', 'D:', 'E:', 'F:')) {
        foreach ($base in @('Program Files', 'Program Files (x86)')) {
            $candidates.Add("$drive\$base\Git\usr\bin\bash.exe")
            $candidates.Add("$drive\$base\Git\bin\bash.exe")
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\Git\usr\bin\bash.exe'))
        $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\Git\bin\bash.exe'))
    }

    foreach ($path in $candidates) {
        if (Test-Path -LiteralPath $path) { return $path }
    }

    $cmd = Get-Command bash -ErrorAction SilentlyContinue
    if ($null -ne $cmd) { return [string]$cmd.Source }
    return ''
}
function Get-ShellInfo {
    $elevated = $false
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $elevated = (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    }
    catch { }

    $bashPath = Find-GitBash
    $bashVersion = ''
    $bashProbeError = ''
    if (-not [string]::IsNullOrWhiteSpace($bashPath)) {
        $probe = Invoke-NativeCapture -FilePath $bashPath -Arguments @('--version') -TimeoutMs 10000
        if ($probe.exitCode -eq 0) {
            $bashVersion = (($probe.stdout -split "`n")[0]).Trim()
        } else {
            $bashProbeError = "exit=$($probe.exitCode) $($probe.stderr)"
        }
    }

    [ordered]@{
        psVersion    = $PSVersionTable.PSVersion.ToString()
        psEdition    = [string]$PSVersionTable.PSEdition
        elevated     = [bool]$elevated
        pid          = $PID
        bashPath     = $bashPath
        bashAvailable = (-not [string]::IsNullOrWhiteSpace($bashPath))
        bashVersion  = $bashVersion
        bashProbeError = $bashProbeError
        platform     = [string][System.Environment]::OSVersion.VersionString
    }
}

function Invoke-BashCommand {
    param(
        [Parameter(Mandatory)][string]$Command,
        [int]$TimeoutMs = 30000,
        [int]$MaxOutputChars = 60000
    )

    $bashPath = Find-GitBash
    if ([string]::IsNullOrWhiteSpace($bashPath)) {
        throw 'BASH_NOT_FOUND: git-bash not detected on PATH or standard locations'
    }
    if ([string]::IsNullOrWhiteSpace($Command)) {
        throw 'INVALID_PARAMS: command must be a non-empty string'
    }

    # -c (not -lc): a login shell sources /etc/profile, whose side effects are
    # unpredictable and were another source of "no output" reports.
    $result = Invoke-NativeCapture -FilePath $bashPath -Arguments @('-c', $Command) -TimeoutMs $TimeoutMs
    if ($result.exitCode -eq -2) {
        return [ordered]@{
            ok    = $false
            error = [ordered]@{ code = 'TIMEOUT'; message = "bash command timed out after ${TimeoutMs}ms" }
        }
    }

    $text = [string]$result.stdout
    $truncated = $false
    if ($text.Length -gt $MaxOutputChars) {
        $original = $text.Length
        $text = $text.Substring(0, $MaxOutputChars) + "`n...[truncated, original length $original]"
        $truncated = $true
    }

    [ordered]@{
        ok   = $true
        data = [ordered]@{
            output    = $text
            errors    = [string]$result.stderr
            exitCode  = [int]$result.exitCode
            truncated = $truncated
            bashPath  = $bashPath
        }
    }
}