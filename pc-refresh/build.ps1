$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

# 1. 生成多分辨率图标
& "$root\make_icon.ps1"

# 2. 查找系统自带的 .NET 4.x C# 编译器
$cscCandidates = @(
    "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "$env:SystemRoot\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
$csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) {
    throw "未找到 .NET Framework csc.exe 编译器。"
}

# 3. 编译为独立 EXE（带图标 + 自动请求管理员权限清单）
$outExe = Join-Path $root "一键提速刷新.exe"
& $csc /nologo /target:exe /optimize+ /utf8output `
    "/out:$outExe" `
    "/win32icon:$root\app.ico" `
    "/win32manifest:$root\app.manifest" `
    "$root\Program.cs"

if ($LASTEXITCODE -ne 0) {
    throw "编译失败，退出码: $LASTEXITCODE"
}

# 4. 复制到用户桌面
$desktop = [Environment]::GetFolderPath('Desktop')
$desktopExe = Join-Path $desktop "一键提速刷新.exe"
Copy-Item -Path $outExe -Destination $desktopExe -Force

Write-Host "Build OK!"
Write-Host "Project EXE: $outExe"
Write-Host "Desktop EXE: $desktopExe"
Get-Item $desktopExe | Select-Object FullName, Length, LastWriteTime
