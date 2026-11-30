$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$assetDirectory = Join-Path $PSScriptRoot '../assets'
[System.IO.Directory]::CreateDirectory($assetDirectory) | Out-Null
$sizes = @(256, 128, 64, 48, 32, 16)
$images = @()
foreach ($size in $sizes) {
    $bitmap = New-Object System.Drawing.Bitmap($size, $size)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([System.Drawing.Color]::Transparent)
    $graphics.ScaleTransform(($size / 256.0), ($size / 256.0))
    $background = New-Object System.Drawing.SolidBrush([System.Drawing.ColorTranslator]::FromHtml('#3f604a'))
    $shape = New-Object System.Drawing.Drawing2D.GraphicsPath
    $shape.AddArc(8, 8, 64, 64, 180, 90)
    $shape.AddArc(184, 8, 64, 64, 270, 90)
    $shape.AddArc(184, 184, 64, 64, 0, 90)
    $shape.AddArc(8, 184, 64, 64, 90, 90)
    $shape.CloseFigure()
    $graphics.FillPath($background, $shape)
    $pen = New-Object System.Drawing.Pen([System.Drawing.ColorTranslator]::FromHtml('#f5f5e9'), 8)
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $book = New-Object System.Drawing.Drawing2D.GraphicsPath
    $book.AddBezier(128, 80, 100, 60, 70, 62, 46, 72)
    $book.AddLine(46, 72, 46, 184)
    $book.AddBezier(46, 184, 74, 174, 100, 178, 128, 196)
    $book.AddBezier(128, 196, 156, 178, 182, 174, 210, 184)
    $book.AddLine(210, 184, 210, 72)
    $book.AddBezier(210, 72, 186, 62, 156, 60, 128, 80)
    $graphics.DrawPath($pen, $book)
    $graphics.DrawLine($pen, 128, 80, 128, 196)
    $pen.Width = 4
    $graphics.DrawBezier($pen, 64, 101, 80, 98, 96, 100, 110, 107)
    $graphics.DrawBezier($pen, 64, 126, 80, 123, 96, 125, 110, 132)
    $graphics.DrawBezier($pen, 146, 107, 160, 100, 176, 98, 192, 101)
    $graphics.DrawBezier($pen, 146, 132, 160, 125, 176, 123, 192, 126)
    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $images += ,$stream.ToArray()
    $stream.Dispose(); $book.Dispose(); $pen.Dispose(); $shape.Dispose(); $background.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
}
$output = [System.IO.File]::Create((Join-Path $assetDirectory 'icon.ico'))
$writer = New-Object System.IO.BinaryWriter($output)
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Length)
$offset = 6 + 16 * $sizes.Length
for ($index = 0; $index -lt $sizes.Length; $index++) {
    $dimension = if ($sizes[$index] -eq 256) { 0 } else { $sizes[$index] }
    $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
    $writer.Write([byte]0); $writer.Write([byte]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32)
    $writer.Write([uint32]$images[$index].Length); $writer.Write([uint32]$offset)
    $offset += $images[$index].Length
}
foreach ($bytes in $images) { $writer.Write([byte[]]$bytes) }
$writer.Dispose()
