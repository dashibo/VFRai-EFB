# Renders src\icons\vfrai-thumbnail.svg to the package thumbnail
# (kobiwaldi-vfratc\ContentInfo\kobiwaldi-vfratc\Thumbnail.jpg) using Microsoft Edge
# in headless mode, then converts the PNG to JPG.
#   .\tools\make-thumbnail.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$svg = Join-Path $root 'src\icons\vfrai-thumbnail.svg'
$jpg = Join-Path $root 'kobiwaldi-vfratc\ContentInfo\kobiwaldi-vfratc\Thumbnail.jpg'
$png = Join-Path $root 'obj\thumbnail.png'

$edge = @(
	"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
	"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge not found.' }

New-Item -ItemType Directory -Force (Split-Path $png) | Out-Null
if (Test-Path $png) { Remove-Item $png -Force }
$url = 'file:///' + $svg.Replace('\', '/')
$profileDir = Join-Path $root 'obj\edge-profile'
$p = Start-Process -FilePath $edge -PassThru -Wait -WindowStyle Hidden -ArgumentList @(
	'--headless=new', '--disable-gpu', '--hide-scrollbars', "--user-data-dir=$profileDir",
	'--window-size=412,170', "--screenshot=$png", $url)
if (-not (Test-Path $png)) { throw 'Edge did not write the screenshot.' }

Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($png)
try {
	$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
	$params = New-Object System.Drawing.Imaging.EncoderParameters 1
	$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 92L
	$img.Save($jpg, $codec, $params)
	"Thumbnail.jpg: $($img.Width) x $($img.Height)"
} finally {
	$img.Dispose()
}
