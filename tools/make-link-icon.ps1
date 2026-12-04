# Renders src\icons\link-icon.svg (Microsoft Edge, headless) into the icons of VFRaTc Link:
#   link\app.ico                   exe, window and notification area (16 ... 256 px)
#   src\web\icon-32.png, icon-180.png, icon-192.png, icon-512.png   browser tab and home screen
#   .\tools\make-link-icon.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$svg = Join-Path $root 'src\icons\link-icon.svg'
$obj = Join-Path $root 'obj'
$big = Join-Path $obj 'link-icon-512.png'

$edge = @(
	"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
	"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge not found.' }
New-Item -ItemType Directory -Force $obj | Out-Null
if (Test-Path $big) { Remove-Item $big -Force }
# the SVG in a page of exactly 512 x 512 with a transparent background
$page = Join-Path $obj 'link-icon.html'
$svgText = [IO.File]::ReadAllText($svg)
[IO.File]::WriteAllText($page, '<!DOCTYPE html><html><head><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;width:512px;height:512px}</style></head><body>' + $svgText + '</body></html>')
Start-Process -FilePath $edge -Wait -WindowStyle Hidden -ArgumentList @(
	'--headless=new', '--disable-gpu', '--hide-scrollbars', "--user-data-dir=$(Join-Path $obj 'edge-profile')",
	'--default-background-color=00000000', '--force-device-scale-factor=1',
	'--window-size=512,512', "--screenshot=$big", ('file:///' + $page.Replace('\', '/'))) | Out-Null
if (-not (Test-Path $big)) { throw 'Edge did not write the picture.' }

Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile($big)

function Scale-Icon([int]$n) {
	$b = New-Object System.Drawing.Bitmap $n, $n, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
	$g = [System.Drawing.Graphics]::FromImage($b)
	$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
	$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
	$g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
	$g.Clear([System.Drawing.Color]::Transparent)
	$g.DrawImage($src, 0, 0, $n, $n)
	$g.Dispose()
	return $b
}

function Png-Bytes($bmp) {
	$ms = New-Object IO.MemoryStream
	$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
	return $ms.ToArray()
}

# a 32-bit DIB for the .ico (what every Windows part reads), bottom-up, with an empty AND mask
function Dib-Bytes($bmp) {
	$n = $bmp.Width
	$ms = New-Object IO.MemoryStream
	$w = New-Object IO.BinaryWriter $ms
	$w.Write([int]40); $w.Write([int]$n); $w.Write([int]($n * 2)); $w.Write([int16]1); $w.Write([int16]32)
	$w.Write([int]0); $w.Write([int]0); $w.Write([int]0); $w.Write([int]0); $w.Write([int]0); $w.Write([int]0)
	for ($y = $n - 1; $y -ge 0; $y--) {
		for ($x = 0; $x -lt $n; $x++) {
			$c = $bmp.GetPixel($x, $y)
			$w.Write([byte]$c.B); $w.Write([byte]$c.G); $w.Write([byte]$c.R); $w.Write([byte]$c.A)
		}
	}
	$maskRow = [int]([Math]::Ceiling($n / 32.0) * 4)
	$w.Write((New-Object byte[] ($maskRow * $n)))
	$w.Flush()
	return $ms.ToArray()
}

# web icons
$web = Join-Path $root 'src\web'
foreach ($n in 32, 180, 192, 512) {
	$b = Scale-Icon $n
	[IO.File]::WriteAllBytes((Join-Path $web "icon-$n.png"), (Png-Bytes $b))
	$b.Dispose()
}

# app.ico: DIB frames up to 64 px, PNG for 256 px
$sizes = 16, 20, 24, 32, 40, 48, 64, 256
$frames = foreach ($n in $sizes) {
	$b = Scale-Icon $n
	$data = if ($n -ge 256) { Png-Bytes $b } else { Dib-Bytes $b }
	$b.Dispose()
	, @($n, $data)
}
$ms = New-Object IO.MemoryStream
$w = New-Object IO.BinaryWriter $ms
$w.Write([int16]0); $w.Write([int16]1); $w.Write([int16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($f in $frames) {
	$n = $f[0]; $len = $f[1].Length
	$w.Write([byte]($(if ($n -ge 256) { 0 } else { $n }))); $w.Write([byte]($(if ($n -ge 256) { 0 } else { $n })))
	$w.Write([byte]0); $w.Write([byte]0); $w.Write([int16]1); $w.Write([int16]32)
	$w.Write([int]$len); $w.Write([int]$offset)
	$offset += $len
}
foreach ($f in $frames) { $w.Write([byte[]]$f[1]) }
$w.Flush()
$ico = Join-Path $root 'link\app.ico'
[IO.File]::WriteAllBytes($ico, $ms.ToArray())
$src.Dispose()
"link\app.ico: $($frames.Count) sizes ($([Math]::Round((Get-Item $ico).Length / 1024)) KB); src\web\icon-*.png"
