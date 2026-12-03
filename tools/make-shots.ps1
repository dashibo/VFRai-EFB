# Renders the four store images (1920 x 1080 PNG) for flightsim.to into shots\
# from tools/preview/shot.html (needs the preview server: node tools\preview\serve.js).
#   .\tools\make-shots.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'shots'
New-Item -ItemType Directory -Force $out | Out-Null

$edge = @(
	"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
	"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge not found.' }

$scenes = @('sheet', 'why', 'country', 'reference')
$i = 0
foreach ($s in $scenes) {
	$i++
	$png = Join-Path $out ("VFRaTc-{0}-{1}.png" -f $i, $s)
	if (Test-Path $png) { Remove-Item $png -Force }
	$profileDir = Join-Path $root ('obj\edge-shot-' + $s)
	Start-Process -FilePath $edge -Wait -WindowStyle Hidden -ArgumentList @(
		'--headless=new', '--disable-gpu', '--hide-scrollbars', "--user-data-dir=$profileDir",
		'--window-size=1920,1080', '--force-device-scale-factor=1', '--virtual-time-budget=9000',
		"--screenshot=$png", "http://127.0.0.1:8767/tools/preview/shot.html?scene=$s") | Out-Null
	if (Test-Path $png) { "  $png" } else { "  FAILED: $s" }
}
