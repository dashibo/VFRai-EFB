# Builds the VFRaTc EFB app and fills build\ with everything to ship:
#   build\kobiwaldi-vfratc\     -> the Community package
#   build\README - VFRaTc.txt
# build\ can be zipped and published as it is. Intermediate files go to obj\.
#   .\build.ps1                      # SDK from $env:MSFS2024_SDK or C:\MSFS 2024 SDK
#   .\build.ps1 -Sdk "D:\MSFS 2024 SDK"
# Needs the SDK Samples (efb_api) and Node.js. No API key is built in.
param(
	[string]$Sdk = $(if ($env:MSFS2024_SDK) { $env:MSFS2024_SDK } else { 'C:\MSFS 2024 SDK' }),
	[string]$Version = '0.9.6'
)
$ErrorActionPreference = 'Stop'
$Sdk = $Sdk.TrimEnd('\')
$here = $PSScriptRoot
$package = Join-Path $here 'kobiwaldi-vfratc'
$dist = Join-Path $here 'build'
$readme = Join-Path $here 'README - VFRaTc.txt'
New-Item -ItemType Directory -Force (Join-Path $here 'obj') | Out-Null

# Thumbnail from src\icons\vfrai-thumbnail.svg (the EFB icon is copied by build-efb.js)
& (Join-Path $here 'tools\make-thumbnail.ps1')

# Self-test of the phrase data and the spoken forms
$ErrorActionPreference = 'Continue'
if (-not (Test-Path (Join-Path $here 'node_modules\esbuild'))) {
	Push-Location $here; npm install --no-fund --no-audit; Pop-Location
}
& node (Join-Path $here 'tools\test-core.js')
if ($LASTEXITCODE -ne 0) { throw "self-test failed ($LASTEXITCODE)" }

# EFB tablet app (needs Node.js + the SDK Samples)
Write-Host "Building EFB app..."
$env:VFRAI_VERSION = $Version
& node (Join-Path $here 'tools\build-efb.js') $Sdk
if ($LASTEXITCODE -ne 0) { throw "EFB build failed ($LASTEXITCODE)" }

$ErrorActionPreference = 'Stop'
& (Join-Path $here 'tools\make-layout.ps1') -Package $package -Version $Version

# build\: exactly what gets shipped - the package folder and the README
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force $dist | Out-Null
Copy-Item $package -Destination (Join-Path $dist 'kobiwaldi-vfratc') -Recurse
Copy-Item $readme -Destination $dist
Write-Host "Done: version $Version"
Get-ChildItem $dist -Recurse -File | ForEach-Object { "  build\" + $_.FullName.Substring($dist.Length + 1) }
