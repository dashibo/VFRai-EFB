# Builds the VFRaTc EFB app and fills build\ with everything to ship:
#   build\kobiwaldi-vfratc\     -> the Community package (EFB app; VFRaTc Link in Link\)
#   build\README - VFRaTc.txt
#   build\VFRaTc-Setup-<version>.exe -> the installer (VFRaTc Link with the package inside)
# build\ can be zipped and published as it is. Intermediate files go to obj\.
#   .\build.ps1                      # SDK from $env:MSFS2024_SDK or C:\MSFS 2024 SDK
#   .\build.ps1 -Sdk "D:\MSFS 2024 SDK"
# Needs the SDK Samples (efb_api), Node.js and the .NET 10 SDK (VFRaTc Link). No API key is built in.
param(
	[string]$Sdk = $(if ($env:MSFS2024_SDK) { $env:MSFS2024_SDK } else { 'C:\MSFS 2024 SDK' }),
	[string]$Version = '1.0.0'
)
$ErrorActionPreference = 'Stop'
$Sdk = $Sdk.TrimEnd('\')
$here = $PSScriptRoot
$package = Join-Path $here 'kobiwaldi-vfratc'
$dist = Join-Path $here 'build'
$readme = Join-Path $here 'README - VFRaTc.txt'
# VFRaTc Link started from build\ or the package keeps its .exe locked: stop before anything is deleted
$busy = Get-Process VFRaTc-Link -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($here, [StringComparison]::OrdinalIgnoreCase) -and -not $_.Path.StartsWith((Join-Path $here 'obj'), [StringComparison]::OrdinalIgnoreCase) }
if ($busy) { throw "VFRaTc Link runs from $($busy[0].Path) - close it, then build again." }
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
# VFRaTc Link (optional Windows program: VFRaTc and the MAP on phones and tablets) in
# <package>\Link, not part of layout.json: the .exe, SimConnect.dll, autostart scripts, README
# layout.json first: the Link build puts the package (without Link\) into the .exe as installer payload
& (Join-Path $here 'tools\make-layout.ps1') -Package $package -Version $Version

Write-Host "Building VFRaTc Link..."
& (Join-Path $here 'link\build.ps1') -Version $Version -NoTest -Inner

# build\: exactly what gets shipped - the package folder and the README
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force -Confirm:$false }
New-Item -ItemType Directory -Force $dist | Out-Null
Copy-Item $package -Destination (Join-Path $dist 'kobiwaldi-vfratc') -Recurse
Copy-Item $readme -Destination $dist
# the installer: the same .exe - by its name it starts as the installer (Setup.cs)
Copy-Item (Join-Path $package 'Link\VFRaTc-Link.exe') -Destination (Join-Path $dist "VFRaTc-Setup-$Version.exe")
Write-Host "Done: version $Version"
Get-ChildItem $dist -Recurse -File | ForEach-Object { "  build\" + $_.FullName.Substring($dist.Length + 1) }
