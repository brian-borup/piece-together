# Draws the app icons: an amber jigsaw piece on a dark green felt background.
# Uses the same tab shape as shapes.js.
# Run from anywhere on Windows:  pwsh piece-together/tools/make-icons.ps1
Add-Type -AssemblyName System.Drawing

$out = Join-Path $PSScriptRoot '..\icons'
New-Item -ItemType Directory -Force $out | Out-Null
function Color($hex, $alpha = 255) { [System.Drawing.Color]::FromArgb($alpha, [System.Drawing.ColorTranslator]::FromHtml($hex)) }

# One edge from (0,0) to (1,0) with a tab bulging toward +y (see BASE in shapes.js).
$base = @(
  @(@(0.25, 0), @(0.44, -0.03), @(0.40, 0.05)),
  @(@(0.30, 0.15), @(0.36, 0.26), @(0.50, 0.26)),
  @(@(0.64, 0.26), @(0.70, 0.15), @(0.60, 0.05)),
  @(@(0.56, -0.03), @(0.75, 0), @(1, 0))
)

# Points for one side. $map turns (u, v) into icon pixels; $t is +1 or -1 for
# the tab direction; $rev walks the edge backwards.
function Side-Points($map, [double]$t, [bool]$rev) {
  $pts = New-Object System.Collections.Generic.List[object]
  $pts.Add([double[]]@(0.0, 0.0))
  foreach ($seg in $base) { foreach ($p in $seg) { $pts.Add([double[]]@([double]$p[0], ([double]$p[1] * $t))) } }
  if ($rev) { $pts.Reverse() }
  $result = New-Object System.Collections.Generic.List[System.Drawing.PointF]
  foreach ($p in $pts) { $result.Add((& $map $p[0] $p[1])) }
  return $result
}

function Piece-Path($x, $y, $s) {
  # Tabs out on the top and right, blanks on the bottom and left.
  $top    = Side-Points { param($u, $v) New-Object System.Drawing.PointF ($x + $u * $s), ($y + $v * $s) } -1 $false
  $right  = Side-Points { param($u, $v) New-Object System.Drawing.PointF ($x + $s + $v * $s), ($y + $u * $s) } 1 $false
  $bottom = Side-Points { param($u, $v) New-Object System.Drawing.PointF ($x + $u * $s), ($y + $s + $v * $s) } -1 $true
  $left   = Side-Points { param($u, $v) New-Object System.Drawing.PointF ($x + $v * $s), ($y + $u * $s) } 1 $true
  $all = New-Object System.Collections.Generic.List[System.Drawing.PointF]
  foreach ($pt in $top) { $all.Add($pt) }
  foreach ($side in @($right, $bottom, $left)) { for ($i = 1; $i -lt $side.Count; $i++) { $all.Add($side[$i]) } }
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.AddBeziers($all.ToArray())
  $p.CloseFigure()
  return $p
}

# $share is the piece's square as a share of the icon's width.
function Draw-Icon($size, $file, $share) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear((Color '#14211f'))

  # Felt glow.
  $glow = New-Object System.Drawing.Drawing2D.GraphicsPath
  $glow.AddEllipse(-$size * 0.1, -$size * 0.1, $size * 1.2, $size * 1.2)
  $gb = New-Object System.Drawing.Drawing2D.PathGradientBrush $glow
  $gb.CenterColor = Color '#2a4846'
  $gb.SurroundColors = @((Color '#14211f'))
  $g.FillPath($gb, $glow)

  # Centre the piece including its tabs (they stick out 0.26 up and right).
  $s = $size * $share
  $x = ($size - $s * 1.26) / 2
  $y = ($size - $s * 1.26) / 2 + $s * 0.26

  $shadow = Piece-Path ($x + $s * 0.03) ($y + $s * 0.05) $s
  $g.FillPath((New-Object System.Drawing.SolidBrush (Color '#000000' 90)), $shadow)

  $piece = Piece-Path $x $y $s
  $rect = New-Object System.Drawing.RectangleF $x, ($y - $s * 0.3), ($s * 1.3), ($s * 1.3)
  $fill = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, (Color '#f8cd6c'), (Color '#dd8a26'), 60
  $g.FillPath($fill, $piece)

  # Bevel highlight and shade.
  $g.SetClip($piece)
  $w = [Math]::Max(1.5, $s * 0.035)
  $hl = Piece-Path ($x + $w * 0.8) ($y + $w * 0.8) $s
  $g.DrawPath((New-Object System.Drawing.Pen (Color '#ffffff' 110), $w), $hl)
  $sh = Piece-Path ($x - $w * 0.8) ($y - $w * 0.8) $s
  $g.DrawPath((New-Object System.Drawing.Pen (Color '#7a3e00' 90), $w), $sh)
  $g.ResetClip()

  $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

Draw-Icon 192 'icon-192.png' 0.56
Draw-Icon 512 'icon-512.png' 0.56
Draw-Icon 512 'icon-maskable-512.png' 0.42
Draw-Icon 180 'apple-touch-icon.png' 0.56
Write-Host "Icons written to $out"
