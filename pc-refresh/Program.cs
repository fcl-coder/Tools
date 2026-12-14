using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace PCRefresh
{
    internal static class NativeMethods
    {
        public const int SystemMemoryListInformation = 80;
        public const int MemoryEmptyWorkingSets = 2;
        public const int MemoryFlushModifiedList = 3;
        public const int MemoryPurgeStandbyList = 4;

        private const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
        private const uint TOKEN_QUERY = 0x0008;
        private const uint SE_PRIVILEGE_ENABLED = 0x00000002;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        public struct MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }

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

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

        [DllImport("kernel32.dll")]
        public static extern ulong GetTickCount64();

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool LookupPrivilegeValue(string lpSystemName, string lpName, out LUID lpLuid);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool AdjustTokenPrivileges(
            IntPtr TokenHandle,
            bool DisableAllPrivileges,
            ref TOKEN_PRIVILEGES NewState,
            uint BufferLength,
            IntPtr PreviousState,
            IntPtr ReturnLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("ntdll.dll")]
        private static extern int NtSetSystemInformation(
            int SystemInformationClass,
            IntPtr SystemInformation,
            int SystemInformationLength);

        [DllImport("psapi.dll")]
        public static extern bool EmptyWorkingSet(IntPtr hProcess);

        private static bool EnablePrivilege(string privilegeName)
        {
            IntPtr tokenHandle = IntPtr.Zero;
            if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out tokenHandle))
                return false;

            try
            {
                LUID luid;
                if (!LookupPrivilegeValue(null, privilegeName, out luid))
                    return false;

                TOKEN_PRIVILEGES tp = new TOKEN_PRIVILEGES
                {
                    PrivilegeCount = 1,
                    Luid = luid,
                    Attributes = SE_PRIVILEGE_ENABLED
                };

                if (!AdjustTokenPrivileges(tokenHandle, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero))
                    return false;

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
            if (!EnablePrivilege("SeProfileSingleProcessPrivilege"))
                return "PRIV_FAILED";

            int r1 = CallMemoryListCommand(MemoryEmptyWorkingSets);
            int r2 = CallMemoryListCommand(MemoryFlushModifiedList);
            int r3 = CallMemoryListCommand(MemoryPurgeStandbyList);

            if (r1 == 0 && r2 == 0 && r3 == 0)
                return "OK";

            return string.Format("PARTIAL ({0},{1},{2})", r1, r2, r3);
        }
    }

    internal struct MemorySnapshot
    {
        public long TotalMB;
        public long FreeMB;
        public long UsedMB;
        public double UsedPct;
        public TimeSpan Uptime;
    }

    internal static class Program
    {
        private static MemorySnapshot GetMemorySnapshot()
        {
            NativeMethods.MEMORYSTATUSEX mem = new NativeMethods.MEMORYSTATUSEX();
            mem.dwLength = (uint)Marshal.SizeOf(typeof(NativeMethods.MEMORYSTATUSEX));
            NativeMethods.GlobalMemoryStatusEx(ref mem);

            long totalMB = (long)Math.Round(mem.ullTotalPhys / 1048576.0);
            long freeMB = (long)Math.Round(mem.ullAvailPhys / 1048576.0);
            long usedMB = totalMB - freeMB;
            double usedPct = totalMB > 0 ? Math.Round((double)usedMB / totalMB * 100.0, 1) : 0.0;
            TimeSpan uptime = TimeSpan.FromMilliseconds(NativeMethods.GetTickCount64());

            return new MemorySnapshot
            {
                TotalMB = totalMB,
                FreeMB = freeMB,
                UsedMB = usedMB,
                UsedPct = usedPct,
                Uptime = uptime
            };
        }

        private static void WriteLineColor(string text, ConsoleColor color)
        {
            ConsoleColor old = Console.ForegroundColor;
            Console.ForegroundColor = color;
            Console.WriteLine(text);
            Console.ForegroundColor = old;
        }

        private static long CleanDirectory(string dirPath)
        {
            long freedBytes = 0;
            if (string.IsNullOrEmpty(dirPath) || !Directory.Exists(dirPath))
                return 0;

            try
            {
                foreach (string file in Directory.GetFiles(dirPath))
                {
                    try
                    {
                        FileInfo fi = new FileInfo(file);
                        long len = fi.Length;
                        fi.Attributes = FileAttributes.Normal;
                        fi.Delete();
                        freedBytes += len;
                    }
                    catch { }
                }

                foreach (string subDir in Directory.GetDirectories(dirPath))
                {
                    freedBytes += CleanDirectory(subDir);
                    try
                    {
                        Directory.Delete(subDir, false);
                    }
                    catch { }
                }
            }
            catch { }

            return freedBytes;
        }

        private static void Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            Console.Title = "一键提速刷新 (Windows 类重启优化)";

            Stopwatch sw = Stopwatch.StartNew();
            MemorySnapshot before = GetMemorySnapshot();

            WriteLineColor("============================================================", ConsoleColor.Cyan);
            WriteLineColor("           Windows 一键提速刷新 (类重启优化工具)            ", ConsoleColor.Cyan);
            WriteLineColor("============================================================", ConsoleColor.Cyan);
            Console.WriteLine();
            WriteLineColor(string.Format("  当前已连续开机: {0} 天 {1} 小时 {2} 分钟",
                before.Uptime.Days, before.Uptime.Hours, before.Uptime.Minutes), ConsoleColor.Gray);
            WriteLineColor(string.Format("  优化前内存占用: {0} MB / {1} MB ({2:F1}%)  | 可用: {3} MB",
                before.UsedMB, before.TotalMB, before.UsedPct, before.FreeMB), ConsoleColor.Yellow);
            Console.WriteLine();

            // 显示当前内存占用 Top 5 程序
            WriteLineColor("  [当前内存占用 Top 5 程序]", ConsoleColor.DarkCyan);
            try
            {
                var topProcs = Process.GetProcesses()
                    .GroupBy(p => p.ProcessName)
                    .Select(g => new
                    {
                        Name = g.Key,
                        Count = g.Count(),
                        MemMB = (long)Math.Round(g.Sum(p =>
                        {
                            try { return p.WorkingSet64; } catch { return 0L; }
                        }) / 1048576.0)
                    })
                    .OrderByDescending(x => x.MemMB)
                    .Take(5)
                    .ToList();

                foreach (var p in topProcs)
                {
                    WriteLineColor(string.Format("    - {0,-22} {1,6} MB  ({2} 个进程)", p.Name, p.MemMB, p.Count), ConsoleColor.Gray);
                }
            }
            catch { }

            Console.WriteLine();
            WriteLineColor("开始执行深度刷新（不会关闭你的浏览器、文档等工作软件）...", ConsoleColor.White);
            Console.WriteLine();

            // [1/4] 释放进程闲置内存 & 清理 Standby/Modified 缓存
            WriteLineColor("[1/4] 正在释放进程闲置内存 & 清理系统备用内存缓存...", ConsoleColor.Cyan);
            int trimmedCount = 0;
            foreach (Process proc in Process.GetProcesses())
            {
                try
                {
                    if (NativeMethods.EmptyWorkingSet(proc.Handle))
                        trimmedCount++;
                }
                catch { }
                finally
                {
                    try { proc.Dispose(); } catch { }
                }
            }

            string purgeResult = NativeMethods.PurgeMemoryLists();
            if (purgeResult == "OK")
            {
                WriteLineColor(string.Format("      完成! 已修剪 {0} 个进程内存，并深度清空系统 Standby/Modified 缓存。", trimmedCount), ConsoleColor.Green);
            }
            else
            {
                WriteLineColor(string.Format("      完成! 已修剪 {0} 个进程内存 (底层缓存状态: {1})。", trimmedCount, purgeResult), ConsoleColor.Yellow);
            }

            // [2/4] 重启 Windows 资源管理器
            WriteLineColor("[2/4] 正在重启桌面与资源管理器 (任务栏会短暂闪烁 1-2 秒)...", ConsoleColor.Cyan);
            try
            {
                foreach (Process exp in Process.GetProcessesByName("explorer"))
                {
                    try { exp.Kill(); } catch { }
                    finally { try { exp.Dispose(); } catch { } }
                }
                Thread.Sleep(1200);
                if (Process.GetProcessesByName("explorer").Length == 0)
                {
                    Process.Start("explorer.exe");
                }
                Thread.Sleep(800);
                WriteLineColor("      完成! 桌面、任务栏和窗口渲染已刷新。", ConsoleColor.Green);
            }
            catch
            {
                try { Process.Start("explorer.exe"); } catch { }
                WriteLineColor("      桌面已尝试恢复刷新。", ConsoleColor.Yellow);
            }

            // [3/4] 刷新 DNS 缓存
            WriteLineColor("[3/4] 正在刷新 DNS 网络缓存...", ConsoleColor.Cyan);
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("ipconfig.exe", "/flushdns")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false
                };
                using (Process p = Process.Start(psi))
                {
                    if (p != null) p.WaitForExit(5000);
                }
                WriteLineColor("      完成! DNS 解析缓存已清空。", ConsoleColor.Green);
            }
            catch
            {
                WriteLineColor("      DNS 刷新跳过。", ConsoleColor.Yellow);
            }

            // [4/4] 清理临时文件
            WriteLineColor("[4/4] 正在清理系统与用户临时垃圾文件...", ConsoleColor.Cyan);
            HashSet<string> tempDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string userTemp = Path.GetTempPath();
            string winTemp = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "Temp");
            if (!string.IsNullOrEmpty(userTemp)) tempDirs.Add(userTemp.TrimEnd('\\'));
            if (!string.IsNullOrEmpty(winTemp)) tempDirs.Add(winTemp.TrimEnd('\\'));

            long freedDiskBytes = 0;
            foreach (string dir in tempDirs)
            {
                freedDiskBytes += CleanDirectory(dir);
            }
            double freedDiskMB = Math.Round(freedDiskBytes / 1048576.0, 1);
            WriteLineColor(string.Format("      完成! 释放临时文件空间约 {0:F1} MB。", freedDiskMB), ConsoleColor.Green);

            Thread.Sleep(800);
            MemorySnapshot after = GetMemorySnapshot();
            sw.Stop();

            long freedRamMB = after.FreeMB - before.FreeMB;
            double elapsedSec = Math.Round(sw.Elapsed.TotalSeconds, 1);

            Console.WriteLine();
            WriteLineColor("============================================================", ConsoleColor.Green);
            WriteLineColor("                    刷新完成! 效果对比                      ", ConsoleColor.Green);
            WriteLineColor("============================================================", ConsoleColor.Green);
            WriteLineColor(string.Format("  优化前内存占用: {0} MB ({1:F1}%)  | 可用: {2} MB",
                before.UsedMB, before.UsedPct, before.FreeMB), ConsoleColor.Gray);
            WriteLineColor(string.Format("  优化后内存占用: {0} MB ({1:F1}%)  | 可用: {2} MB",
                after.UsedMB, after.UsedPct, after.FreeMB), ConsoleColor.White);
            if (freedRamMB > 0)
            {
                WriteLineColor(string.Format("  本次净释放内存: +{0} MB (约 {1:F2} GB)",
                    freedRamMB, freedRamMB / 1024.0), ConsoleColor.Green);
            }
            else
            {
                WriteLineColor("  内存缓存已重组完毕，系统响应已刷新。", ConsoleColor.Green);
            }
            WriteLineColor(string.Format("  总耗时: {0:F1} 秒", elapsedSec), ConsoleColor.DarkGray);
            Console.WriteLine();
            WriteLineColor("  小提示:", ConsoleColor.Yellow);
            WriteLineColor("  1. 如果画面/窗口拖动依然掉帧，可按快捷键 Win + Ctrl + Shift + B", ConsoleColor.Gray);
            WriteLineColor("     (1秒热重启显卡驱动，屏幕闪一下，不会关闭任何软件)。", ConsoleColor.Gray);
            if (before.Uptime.Days >= 7)
            {
                WriteLineColor(string.Format("  2. 你已连续开机 {0} 天，建议每 1~2 周真正重启一次以清理内核驱动残留。",
                    before.Uptime.Days), ConsoleColor.Yellow);
            }
            Console.WriteLine();
            WriteLineColor("按任意键关闭此窗口...", ConsoleColor.DarkGray);
            Console.ReadKey(true);
        }
    }
}
