Add-Type -AssemblyName System.Drawing

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function Render-IconPng([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = $size * 0.06
    $w = $size - $pad * 2
    $r = $size * 0.22

    # 蓝青渐变圆角背景
    $bgPath = New-RoundedRectPath $pad $pad $w $w $r
    $p1 = [System.Drawing.PointF]::new([float]$pad, [float]$pad)
    $p2 = [System.Drawing.PointF]::new([float]($pad + $w), [float]($pad + $w))
    $grad = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
        $p1, $p2,
        [System.Drawing.Color]::FromArgb(255, 14, 165, 233),
        [System.Drawing.Color]::FromArgb(255, 37, 99, 235)
    )
    $g.FillPath($grad, $bgPath)

    # 柔和顶部高光
    $hlBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(35, 255, 255, 255))
    $g.FillPath($hlBrush, $bgPath)

    # 白色环形刷新弧线
    $arcMargin = [float]($size * 0.22)
    $arcSize = [float]($size - $arcMargin * 2)
    $stroke = [float][Math]::Max(1.8, $size * 0.085)
    $pen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(235, 255, 255, 255), $stroke)
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawArc($pen, $arcMargin, $arcMargin, $arcSize, $arcSize, -60, 290)

    # 刷新箭头头部 (右上角)
    $cx = $size / 2.0
    $cy = $size / 2.0
    $rad = $arcSize / 2.0
    $angleRad = (-60.0) * [Math]::PI / 180.0
    $ax = $cx + $rad * [Math]::Cos($angleRad)
    $ay = $cy + $rad * [Math]::Sin($angleRad)
    $ah = $size * 0.115
    [System.Drawing.PointF[]]$arrowPts = @(
        [System.Drawing.PointF]::new([float]($ax + $ah * 0.35), [float]($ay + $ah * 0.45)),
        [System.Drawing.PointF]::new([float]($ax + $ah * 0.55), [float]($ay - $ah * 0.95)),
        [System.Drawing.PointF]::new([float]($ax - $ah * 0.95), [float]($ay - $ah * 0.15))
    )
    $whiteBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
    $g.FillPolygon($whiteBrush, $arrowPts)

    # 中央金黄色闪电（代表提速）
    $boltBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 253, 224, 71))
    [System.Drawing.PointF[]]$boltPts = @(
        [System.Drawing.PointF]::new([float]($size * 0.53), [float]($size * 0.27)),
        [System.Drawing.PointF]::new([float]($size * 0.37), [float]($size * 0.52)),
        [System.Drawing.PointF]::new([float]($size * 0.49), [float]($size * 0.52)),
        [System.Drawing.PointF]::new([float]($size * 0.45), [float]($size * 0.74)),
        [System.Drawing.PointF]::new([float]($size * 0.64), [float]($size * 0.47)),
        [System.Drawing.PointF]::new([float]($size * 0.51), [float]($size * 0.47))
    )
    $g.FillPolygon($boltBrush, $boltPts)

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()

    $ms.Dispose()
    $boltBrush.Dispose()
    $whiteBrush.Dispose()
    $pen.Dispose()
    $hlBrush.Dispose()
    $grad.Dispose()
    $bgPath.Dispose()
    $g.Dispose()
    $bmp.Dispose()
    return $bytes
}

$sizes = @(16, 32, 48, 64, 256)
$pngList = @()
foreach ($s in $sizes) {
    $pngList += ,@($s, (Render-IconPng $s))
}

$outPath = Join-Path $PSScriptRoot "app.ico"
$fs = [System.IO.File]::Create($outPath)
$bw = New-Object System.IO.BinaryWriter($fs)

# ICONDIR header
$bw.Write([UInt16]0)             # Reserved
$bw.Write([UInt16]1)             # Type = 1 (ICO)
$bw.Write([UInt16]$sizes.Count)  # Image count

$offset = 6 + 16 * $sizes.Count
foreach ($entry in $pngList) {
    $sz = [int]$entry[0]
    $data = [byte[]]$entry[1]
    $bSz = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $bw.Write($bSz)              # Width
    $bw.Write($bSz)              # Height
    $bw.Write([byte]0)           # ColorCount
    $bw.Write([byte]0)           # Reserved
    $bw.Write([UInt16]1)         # Planes
    $bw.Write([UInt16]32)        # BitCount
    $bw.Write([UInt32]$data.Length)
    $bw.Write([UInt32]$offset)
    $offset += $data.Length
}

foreach ($entry in $pngList) {
    $bw.Write([byte[]]$entry[1])
}

$bw.Close()
$fs.Close()
Write-Host "Generated icon: $outPath"
