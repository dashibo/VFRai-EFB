# Release of VFRaTc on GitHub - the assets the update check of VFRaTc Link looks for (link\src\Update.cs):
#   VFRaTc-<version>.zip          build\kobiwaldi-vfratc + README - VFRaTc.txt
#   VFRaTc-<version>.zip.sha256   "<sha256>  VFRaTc-<version>.zip"
# plus the installer for users (link\src\Setup.cs): VFRaTc-Setup-<version>.exe and its .sha256
# The names are a contract: never rename them, never swap the files of a published release -
# publish a new version instead. Built locally (the MSFS SDK is not on GitHub's build machines).
#   .\build.ps1 -Version 1.1.0                    build first (same version everywhere)
#   .\tools\release.ps1 -Version 1.1.0            zip + checksum into release-1.1.0\ (nothing is published)
#   .\tools\release.ps1 -Version 1.1.0 -Publish   also: tag v1.1.0 and GitHub release with both assets
#                                                 (notes: release-1.1.0\release-notes.md if there)
# Test versions only as a pre-release (-PreRelease): the update check ignores them.
param(
	[Parameter(Mandatory = $true)][string]$Version,
	[switch]$Publish,
	[switch]$PreRelease
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$build = Join-Path $root 'build'
$pkg = Join-Path $build 'kobiwaldi-vfratc'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version like 1.1.0, not '$Version'." }

# the build must be this version: manifest of the package and the Link .exe
$manifest = Get-Content (Join-Path $pkg 'manifest.json') -Raw | ConvertFrom-Json
if ($manifest.package_version -ne $Version) { throw "build\ is version $($manifest.package_version), not $Version - run .\build.ps1 -Version $Version first." }
$exe = Join-Path $pkg 'Link\VFRaTc-Link.exe'
$exeVer = (Get-Item $exe).VersionInfo.ProductVersion -replace '[+].*$', ''
if ($exeVer -ne $Version) { throw "VFRaTc-Link.exe is version $exeVer, not $Version." }

$out = Join-Path $root "release-$Version"
New-Item -ItemType Directory -Force $out | Out-Null
$name = "VFRaTc-$Version.zip"
$zip = Join-Path $out $name
if (Test-Path $zip) { Remove-Item $zip -Confirm:$false }
# tar reads files in use (a running Link) - Compress-Archive does not
Push-Location $build
try { & "$env:SystemRoot\System32\tar.exe" -a -c -f $zip 'kobiwaldi-vfratc' 'README - VFRaTc.txt' } finally { Pop-Location }
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $zip)) { throw "zip failed" }
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
$sha = "$zip.sha256"
[IO.File]::WriteAllText($sha, "$hash  $name", [Text.Encoding]::ASCII)
Write-Host ("{0} ({1:N1} MB)  sha256 {2}" -f $zip, ((Get-Item $zip).Length / 1MB), $hash)
# the installer (made by build.ps1) with its checksum
$setupName = "VFRaTc-Setup-$Version.exe"
$setupSrc = Join-Path $build $setupName
if (-not (Test-Path $setupSrc)) { throw "$setupName missing in build\ - run .\build.ps1 -Version $Version" }
$setup = Join-Path $out $setupName
Copy-Item $setupSrc $setup -Force
$setupHash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
$setupSha = "$setup.sha256"
[IO.File]::WriteAllText($setupSha, "$setupHash  $setupName", [Text.Encoding]::ASCII)
Write-Host ("{0} ({1:N1} MB)  sha256 {2}" -f $setup, ((Get-Item $setup).Length / 1MB), $setupHash)

if (-not $Publish) { Write-Host "Not published (add -Publish)."; return }
$tag = "v$Version"
$notes = Join-Path $out 'release-notes.md'
Push-Location $root
try {
	if (git tag --list $tag) { throw "Tag $tag exists already - a published version is never changed, use a new version." }
	git tag -a $tag -m "VFRaTc $Version"
	git push origin $tag
	$args2 = @('release', 'create', $tag, $setup, $setupSha, $zip, $sha, '--title', "VFRaTc & RESQaTc $Version")
	if (Test-Path $notes) { $args2 += @('--notes-file', $notes) } else { $args2 += '--generate-notes' }
	if ($PreRelease) { $args2 += '--prerelease' }
	& gh @args2
	if ($LASTEXITCODE -ne 0) { throw "gh release create failed" }
	gh release view $tag --json assets --jq '.assets[].name'
} finally { Pop-Location }
