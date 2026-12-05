# Genera los iconos placeholder de la PWA (PNG) sin dependencias externas.
#
# Uso:  npm run icons
#   (o)  powershell -NoProfile -ExecutionPolicy Bypass -File ./scripts/generate-icons.ps1
#
# Dibuja una "nevera" estilizada sobre un degradado verde y guarda los PNG que
# pide el manifest. Cuando tengamos logo de verdad, basta con sustituir los
# archivos de /public manteniendo los mismos nombres y tamanos.
#
# Nota: usamos [Tipo]::new(...) en lugar de New-Object Tipo(...) porque la
# segunda forma se parsea como un array de argumentos y da errores raros.

Add-Type -AssemblyName System.Drawing

$publicDir = Join-Path $PSScriptRoot '..\public'
New-Item -ItemType Directory -Force -Path $publicDir | Out-Null

function New-NeveraIcon {
    param(
        [int]$Size,
        [string]$FileName,
        [double]$Padding
    )

    $bmp = [System.Drawing.Bitmap]::new($Size, $Size)
    $canvas = [System.Drawing.Graphics]::FromImage($bmp)
    $canvas.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

    # --- Fondo: degradado verde -------------------------------------------------
    $full = [System.Drawing.Rectangle]::new(0, 0, $Size, $Size)
    $greenLight = [System.Drawing.Color]::FromArgb(255, 47, 163, 92)
    $greenDark = [System.Drawing.Color]::FromArgb(255, 20, 69, 44)
    $bg = [System.Drawing.Drawing2D.LinearGradientBrush]::new($full, $greenLight, $greenDark, [single]45)
    $canvas.FillRectangle($bg, $full)

    # --- Cuerpo de la nevera (rectangulo blanco) --------------------------------
    $pad = [int]($Size * $Padding)
    $bodySize = $Size - ($pad * 2)
    $bodyX = [single]$pad
    $bodyY = [single]$pad
    $bodyW = [single]$bodySize
    $bodyH = [single]$bodySize

    $white = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 248, 250, 249))
    $canvas.FillRectangle($white, $bodyX, $bodyY, $bodyW, $bodyH)

    # --- Linea divisoria congelador / nevera ------------------------------------
    $dividerColor = [System.Drawing.Color]::FromArgb(255, 190, 235, 202)
    $dividerPen = [System.Drawing.Pen]::new($dividerColor, [single]($bodyH * 0.04))
    $dividerY = [single]($bodyY + ($bodyH * 0.38))
    $canvas.DrawLine($dividerPen, [single]$bodyX, $dividerY, [single]($bodyX + $bodyW), $dividerY)

    # --- Asas -------------------------------------------------------------------
    $handleBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 31, 132, 73))
    $handleW = [single]($bodyW * 0.08)
    $handleH = [single]($bodyH * 0.18)
    $handleX = [single]($bodyX + ($bodyW * 0.12))

    $canvas.FillRectangle($handleBrush, $handleX, [single]($bodyY + ($bodyH * 0.09)), $handleW, $handleH)
    $canvas.FillRectangle($handleBrush, $handleX, [single]($bodyY + ($bodyH * 0.52)), $handleW, $handleH)

    # --- Detalle "comida": circulo verde ---------------------------------------
    $dotBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 85, 191, 123))
    $dotSize = [single]($bodyW * 0.26)
    $canvas.FillEllipse(
        $dotBrush,
        [single]($bodyX + $bodyW - $dotSize - ($bodyW * 0.10)),
        [single]($bodyY + $bodyH - $dotSize - ($bodyH * 0.10)),
        $dotSize,
        $dotSize
    )

    $target = Join-Path $publicDir $FileName
    $bmp.Save($target, [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Host "OK -> $FileName ($Size x $Size)"

    $dotBrush.Dispose()
    $handleBrush.Dispose()
    $dividerPen.Dispose()
    $white.Dispose()
    $bg.Dispose()
    $canvas.Dispose()
    $bmp.Dispose()
}

New-NeveraIcon -Size 192 -FileName 'icon-192.png' -Padding 0.18
New-NeveraIcon -Size 512 -FileName 'icon-512.png' -Padding 0.18
# El icono "maskable" necesita mas margen: Android le recorta la forma que quiera.
New-NeveraIcon -Size 512 -FileName 'icon-maskable-512.png' -Padding 0.30
New-NeveraIcon -Size 180 -FileName 'apple-touch-icon.png' -Padding 0.18

Write-Host 'Iconos generados en /public'
