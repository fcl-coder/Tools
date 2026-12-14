# PC-Refresh (Windows 一键提速刷新工具)

面向长期不关机的 Windows 电脑，通过一键释放闲置内存、清理系统 Standby/Modified 缓存、重启资源管理器、刷新 DNS 缓存及清理临时文件，在不关闭浏览器、文档等工作软件的前提下，获得接近重启后的流畅体验。

## 功能特性

- **深度内存清理**：调用 `EmptyWorkingSet` 修剪进程闲置工作集，并通过 `NtSetSystemInformation` 清空系统 Standby List 与 Modified Page List（原理与 RAMMap / ISLC 一致）。
- **内存占用诊断**：显示连续开机时长、当前内存占用及 Top 5 内存占用程序，便于定位内存泄漏源。
- **桌面壳层刷新**：安全重启 `explorer.exe`，缓解任务栏/窗口句柄堆积导致的卡顿（不关闭其他应用程序）。
- **网络与临时文件清理**：执行 `ipconfig /flushdns`，并清理 `%TEMP%` 和 `C:\Windows\Temp` 中未被占用的临时文件。
- **零外部依赖**：仅使用 Windows 自带的 `.NET Framework 4.x` (`csc.exe`) 与 PowerShell 5.1。

## 目录结构

| 文件 | 说明 |
| --- | --- |
| `Program.cs` | 独立 C# 版本源代码（推荐编译为 `.exe` 使用） |
| `app.manifest` | 内嵌管理员权限（UAC）清单 |
| `make_icon.ps1` | 自动生成多分辨率（16~256px）程序图标 `app.ico` |
| `build.ps1` | 一键生成图标、编译 `一键提速刷新.exe` 并复制到桌面 |
| `refresh.ps1` | PowerShell 脚本版本 |
| `一键提速刷新.bat` | PowerShell 版本的双击启动入口 |

## 编译为带图标的独立 `.exe`

在 Windows PowerShell 中进入本目录并运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

脚本会自动：
1. 生成 `app.ico` 图标；
2. 调用系统自带的 `csc.exe` 编译出 `一键提速刷新.exe`（约 33 KB，内嵌图标与管理员提权清单）；
3. 复制一份到当前用户的桌面，双击即可运行。

## 直接运行脚本版

如不想编译，也可直接双击 `一键提速刷新.bat` 运行 PowerShell 版本。
