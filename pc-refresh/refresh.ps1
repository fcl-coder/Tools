#Requires -Version 5.1
<#
.SYNOPSIS
    Windows 一键提速刷新脚本（模拟重启效果，不关闭你的工作程序）
.DESCRIPTION
    通过释放进程闲置内存、清理系统 Standby/Modified 内存缓存、重启资源管理器、
    刷新 DNS 缓存及清理临时文件，缓解电脑长时间不关机导致的卡顿问题。
#>

param(
    [switch]$SkipExplorer,
    [switch]$SkipTemp
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = "一键提速刷新 (Windows 类重启优化)"

# 检查管理员权限
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host "正在请求管理员权限以执行深度内存清理..." -ForegroundColor Yellow
    $argList = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    if ($SkipExplorer) { $argList += " -SkipExplorer" }
    if ($SkipTemp) { $argList += " -SkipTemp" }
    try {
        Start-Process -FilePath "powershell.exe" -ArgumentList $argList -Verb RunAs
    } catch {
        Write-Host "未获得管理员权限，部分深度清理功能将无法运行。" -ForegroundColor Red
        Pause
    }
    exit
}

# 定义底层内存清理的 Win32 / Native API (兼容 PowerShell 5.1 / .NET 4.x)
$csharpCode = @"
using System;
using System.Runtime.InteropServices;

public static class MemoryCleaner
{
    private const int SystemMemoryListInformation = 80;
    private const int MemoryEmptyWorkingSets = 2;
    private const int MemoryFlushModifiedList = 3;
    private const int MemoryPurgeStandbyList = 4;

    private const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
    private const uint TOKEN_QUERY = 0x0008;
    private const uint SE_PRIVILEGE_ENABLED = 0x00000002;

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct LUID
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct TOKEN_PRIVILEGES
    {
        public uint PrivilegeCount;
        public LUID Luid;
        public uint Attributes;
    }

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool LookupPrivilegeValue(string lpSystemName, string lpName, out LUID lpLuid);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool AdjustTokenPrivileges(IntPtr TokenHandle, bool DisableAllPrivileges,
        ref TOKEN_PRIVILEGES NewState, uint BufferLength, IntPtr PreviousState, IntPtr ReturnLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("ntdll.dll")]
    private static extern int NtSetSystemInformation(int SystemInformationClass, IntPtr SystemInformation, int SystemInformationLength);

    [DllImport("psapi.dll")]
    public static extern bool EmptyWorkingSet(IntPtr hProcess);

    private static bool EnablePrivilege(string privilegeName)
    {
        IntPtr tokenHandle = IntPtr.Zero;
        if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out tokenHandle))
        {
            return false;
        }
        try
        {
            LUID luid;
            if (!LookupPrivilegeValue(null, privilegeName, out luid))
            {
                return false;
            }
            TOKEN_PRIVILEGES tp = new TOKEN_PRIVILEGES();
            tp.PrivilegeCount = 1;
            tp.Luid = luid;
            tp.Attributes = SE_PRIVILEGE_ENABLED;

            if (!AdjustTokenPrivileges(tokenHandle, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero))
            {
                return false;
            }
            return Marshal.GetLastWin32Error() == 0;
        }
        finally
        {
            CloseHandle(tokenHandle);
        }
    }

    private static int CallMemoryListCommand(int command)
    {
        int size = Marshal.SizeOf(typeof(int));
        IntPtr ptr = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.WriteInt32(ptr, command);
            return NtSetSystemInformation(SystemMemoryListInformation, ptr, size);
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
    }

    public static string PurgeMemoryLists()
    {
        bool privOk = EnablePrivilege("SeProfileSingleProcessPrivilege");
        if (!privOk)
        {
            return "PRIV_FAILED";
        }
        int r1 = CallMemoryListCommand(MemoryEmptyWorkingSets);
        int r2 = CallMemoryListCommand(MemoryFlushModifiedList);
        int r3 = CallMemoryListCommand(MemoryPurgeStandbyList);

        if (r1 == 0 && r2 == 0 && r3 == 0)
        {
            return "OK";
        }
        return string.Format("PARTIAL ({0},{1},{2})", r1, r2, r3);
    }
}
"@

Add-Type -TypeDefinition $csharpCode -Language CSharp

function Get-MemoryStats {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem
    $totalMB = [math]::Round($os.TotalVisibleMemorySize / 1024, 0)
    $freeMB = [math]::Round($os.FreePhysicalMemory / 1024, 0)
    $usedMB = $totalMB - $freeMB
    $usedPct = [math]::Round(($usedMB / $totalMB) * 100, 1)
    $uptime = (Get-Date) - $os.LastBootUpTime
    return [PSCustomObject]@{
        TotalMB = $totalMB
        FreeMB  = $freeMB
        UsedMB  = $usedMB
        UsedPct = $usedPct
        Uptime  = $uptime
    }
}

$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$before = Get-MemoryStats

Clear-Host
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "           Windows 一键提速刷新 (类重启优化工具)            " -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host ("  当前已连续开机: {0} 天 {1} 小时 {2} 分钟" -f $before.Uptime.Days, $before.Uptime.Hours, $before.Uptime.Minutes) -ForegroundColor Gray
Write-Host ("  优化前内存占用: {0} MB / {1} MB ({2}%)  | 可用: {3} MB" -f $before.UsedMB, $before.TotalMB, $before.UsedPct, $before.FreeMB) -ForegroundColor Yellow
Write-Host ""

# 显示当前内存占用最高的前 5 个程序（按程序名合并，方便定位真凶）
Write-Host "  [当前内存占用 Top 5 程序]" -ForegroundColor DarkCyan
$topProcs = Get-Process | Group-Object ProcessName | ForEach-Object {
    [PSCustomObject]@{
        Name  = $_.Name
        Count = $_.Count
        MemMB = [math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 0)
    }
} | Sort-Object MemMB -Descending | Select-Object -First 5

foreach ($p in $topProcs) {
    Write-Host ("    - {0,-22} {1,6} MB  ({2} 个进程)" -f $p.Name, $p.MemMB, $p.Count) -ForegroundColor Gray
}
Write-Host ""
Write-Host "开始执行深度刷新（不会关闭你的浏览器、文档等工作软件）..." -ForegroundColor White
Write-Host ""

# ------------------------------------------------------------
# 步骤 1: 释放所有进程闲置工作集 + 清理系统 Standby/Modified 缓存
# ------------------------------------------------------------
Write-Host "[1/4] 正在释放进程闲置内存 & 清理系统备用内存缓存..." -ForegroundColor Cyan
$trimmedCount = 0
foreach ($proc in Get-Process) {
    try {
        if ($proc.Handle -ne [IntPtr]::Zero) {
            if ([MemoryCleaner]::EmptyWorkingSet($proc.Handle)) {
                $trimmedCount++
            }
        }
    } catch {}
}

$purgeResult = [MemoryCleaner]::PurgeMemoryLists()
if ($purgeResult -eq "OK") {
    Write-Host ("      完成! 已修剪 {0} 个进程内存，并深度清空系统 Standby/Modified 缓存。" -f $trimmedCount) -ForegroundColor Green
} else {
    Write-Host ("      完成! 已修剪 {0} 个进程内存 (底层缓存状态: {1})。" -f $trimmedCount, $purgeResult) -ForegroundColor Yellow
}

# ------------------------------------------------------------
# 步骤 2: 重启 Windows 资源管理器 (explorer.exe)
# ------------------------------------------------------------
if (-not $SkipExplorer) {
    Write-Host "[2/4] 正在重启桌面与资源管理器 (任务栏会短暂闪烁 1-2 秒)..." -ForegroundColor Cyan
    try {
        Stop-Process -Name "explorer" -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 1200
        if (-not (Get-Process -Name "explorer" -ErrorAction SilentlyContinue)) {
            Start-Process "explorer.exe"
        }
        Start-Sleep -Milliseconds 800
        Write-Host "      完成! 桌面、任务栏和窗口渲染已刷新。" -ForegroundColor Green
    } catch {
        Write-Host "      重启资源管理器时遇到异常，正在尝试恢复..." -ForegroundColor Yellow
        Start-Process "explorer.exe"
    }
} else {
    Write-Host "[2/4] 已跳过重启资源管理器。" -ForegroundColor DarkGray
}

# ------------------------------------------------------------
# 步骤 3: 刷新 DNS 缓存
# ------------------------------------------------------------
Write-Host "[3/4] 正在刷新 DNS 网络缓存..." -ForegroundColor Cyan
$null = ipconfig /flushdns
Write-Host "      完成! DNS 解析缓存已清空。" -ForegroundColor Green

# ------------------------------------------------------------
# 步骤 4: 清理用户与系统临时文件（跳过正在使用的文件）
# ------------------------------------------------------------
$freedDiskBytes = 0
if (-not $SkipTemp) {
    Write-Host "[4/4] 正在清理系统与用户临时垃圾文件..." -ForegroundColor Cyan
    $tempDirs = @($env:TEMP, "$env:SystemRoot\Temp") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
    foreach ($dir in $tempDirs) {
        Get-ChildItem -Path $dir -Force -ErrorAction SilentlyContinue | ForEach-Object {
            try {
                $itemSize = 0
                if (-not $_.PSIsContainer) {
                    $itemSize = $_.Length
                } else {
                    $itemSize = (Get-ChildItem -Path $_.FullName -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
                }
                Remove-Item -Path $_.FullName -Recurse -Force -ErrorAction Stop
                if ($itemSize) { $freedDiskBytes += $itemSize }
            } catch {
                # 正在被占用的文件安全跳过
            }
        }
    }
    $freedDiskMB = [math]::Round($freedDiskBytes / 1MB, 1)
    Write-Host ("      完成! 释放临时文件空间约 {0} MB。" -f $freedDiskMB) -ForegroundColor Green
} else {
    Write-Host "[4/4] 已跳过临时文件清理。" -ForegroundColor DarkGray
}

# 稍微等一下让系统内存统计刷新稳定
Start-Sleep -Milliseconds 800
$after = Get-MemoryStats
$stopwatch.Stop()

$freedRamMB = $after.FreeMB - $before.FreeMB
$elapsedSec = [math]::Round($stopwatch.Elapsed.TotalSeconds, 1)

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "                    刷新完成! 效果对比                      " -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host ("  优化前内存占用: {0} MB ({1}%)  | 可用: {2} MB" -f $before.UsedMB, $before.UsedPct, $before.FreeMB) -ForegroundColor Gray
Write-Host ("  优化后内存占用: {0} MB ({1}%)  | 可用: {2} MB" -f $after.UsedMB, $after.UsedPct, $after.FreeMB) -ForegroundColor White
if ($freedRamMB -gt 0) {
    Write-Host ("  本次净释放内存: +{0} MB (约 {1} GB)" -f $freedRamMB, [math]::Round($freedRamMB / 1024, 2)) -ForegroundColor Green
} else {
    Write-Host "  内存缓存已重组完毕，系统响应已刷新。" -ForegroundColor Green
}
Write-Host ("  总耗时: {0} 秒" -f $elapsedSec) -ForegroundColor DarkGray
Write-Host ""
Write-Host "  小提示:" -ForegroundColor Yellow
Write-Host "  1. 如果画面/窗口拖动依然掉帧，可按快捷键 Win + Ctrl + Shift + B" -ForegroundColor Gray
Write-Host "     (1秒热重启显卡驱动，屏幕闪一下，不会关闭任何软件)。" -ForegroundColor Gray
if ($before.Uptime.Days -ge 7) {
    Write-Host ("  2. 你已连续开机 {0} 天，建议每 1~2 周真正重启一次以清理内核驱动残留。" -f $before.Uptime.Days) -ForegroundColor Yellow
}
Write-Host ""
Write-Host "按任意键关闭此窗口..." -ForegroundColor DarkGray
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
