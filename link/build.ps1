# Builds VFRaTc Link (Windows companion program) as one self-contained .exe:
#   .\link\build.ps1            runs ..\build.ps1: EFB app and Link together, same version
#   (..\build.ps1 calls this with -Inner -NoTest: Link into kobiwaldi-vfratc\Link, then the
#    whole package goes to build\ and release\)
# Start VFRaTc Link from build\kobiwaldi-vfratc\Link (the files that get shipped, matching
# the EFB app next to it).
# Needs the .NET 10 SDK (the win-x64 runtime packs come from the local NuGet cache).
# Checks the QR code encoder with tools\qr-check.js (Node.js) after the build.
# The icon: link\app.ico (tools\make-link-icon.ps1).
param(
	[string]$Out = (Join-Path (Split-Path $PSScriptRoot -Parent) 'obj\link-out'),   # intermediate; shipped from the package
	[string]$Version = '1.0.0',
	[switch]$NoTest,
	[switch]$Inner          # called by ..\build.ps1
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
# started on its own: build everything, so the Link in build\ always matches the EFB app
if (-not $Inner) { & (Join-Path (Split-Path $here -Parent) 'build.ps1') -Version $Version; return }
$ErrorActionPreference = 'Continue'
# the device page first (it is embedded into the .exe), after the self-test of the shared code
if (-not $NoTest) {
	& node (Join-Path $here '..\tools\test-core.js')
	if ($LASTEXITCODE -ne 0) { throw "self-test failed ($LASTEXITCODE)" }
}
# installer payload (Setup.cs): the EFB package without Link\ - embedded into the .exe. The package must be
# complete here (..\build.ps1 makes layout.json before it builds the Link).
$root0 = Split-Path $here -Parent
$pkg0 = Join-Path $root0 'kobiwaldi-vfratc'
$payload = Join-Path $root0 'obj\setup-payload.zip'
$stage = Join-Path $root0 'obj\setup-stage'
if (Test-Path $payload) { Remove-Item $payload -Confirm:$false }
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force -Confirm:$false }
if (-not (Test-Path (Join-Path $pkg0 'layout.json'))) { throw "kobiwaldi-vfratc\layout.json missing - build with ..\build.ps1" }
New-Item -ItemType Directory -Force $stage | Out-Null
Get-ChildItem $pkg0 -Force | Where-Object { $_.Name -ne 'Link' } | Copy-Item -Destination $stage -Recurse
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $payload, [IO.Compression.CompressionLevel]::Optimal, $false)
Remove-Item $stage -Recurse -Force -Confirm:$false
Write-Host ("Installer payload: {0:N1} MB" -f ((Get-Item $payload).Length / 1MB))
$env:APP_VERSION = $Version
& node (Join-Path $here '..\tools\build-link-web.js')
if ($LASTEXITCODE -ne 0) { throw "device page build failed ($LASTEXITCODE)" }
& dotnet publish (Join-Path $here 'VfrLink.csproj') -c Release -o $Out --nologo "-p:Version=$Version"
if ($LASTEXITCODE -ne 0) { throw "build failed ($LASTEXITCODE)" }
$exe = Join-Path $Out 'VFRaTc-Link.exe'
# QR self-test: encode, read back with an independent decoder
$tmp = Join-Path $env:TEMP 'vfratc-link-qr.txt'
foreach ($t in @('https://192.168.178.23:41731/', 'http://10.0.0.5:41730/', ('X' * 150))) {
	& $exe --qr $t $tmp | Out-Null
	Start-Sleep -Milliseconds 300
	$res = & node -e "const {decodeQr}=require(process.argv[1]);const r=decodeQr(require('fs').readFileSync(process.argv[2],'utf8').trim().split(/\r?\n/));process.stdout.write(r.text===process.argv[3]?'ok':'DIFF')" (Join-Path $here '..\tools\qr-check.js') $tmp $t
	if ($res -ne 'ok') { throw "QR self-test failed for '$t': $res" }
}
Write-Host "QR self-test ok"
# update self-test (Update.cs): versions, release answer, checksum, package swap with the .exe in use
$tmp2 = Join-Path $env:TEMP 'vfratc-link-update-test.txt'
if (Test-Path $tmp2) { Remove-Item $tmp2 -Confirm:$false }
$p = Start-Process -FilePath $exe -ArgumentList @('--test-update', $tmp2) -Wait -PassThru -WindowStyle Hidden
$res = if (Test-Path $tmp2) { (Get-Content $tmp2 -Raw).Trim() } else { 'no result' }
if ($p.ExitCode -ne 0 -or $res -ne 'ok') { throw "update self-test failed: $res" }
Write-Host "Update self-test ok"
$ErrorActionPreference = 'Stop'
Write-Host ("Built: {0} ({1:N1} MB), version {2}" -f $exe, ((Get-Item $exe).Length / 1MB), (Get-Item $exe).VersionInfo.ProductVersion)

# into the EFB package (kobiwaldi-vfratc\Link); ..\build.ps1 then copies the whole package
# to build\ and release\ - so build\kobiwaldi-vfratc\Link always matches the EFB app there
$root = Split-Path $here -Parent
foreach ($pkg in @((Join-Path $root 'kobiwaldi-vfratc'))) {
	$dir = Join-Path $pkg 'Link'
	if (Test-Path $dir) {
		try { Remove-Item $dir -Recurse -Force -Confirm:$false }
		catch { throw "Cannot replace $dir - VFRaTc Link runs from there. Close it and build again." }
	}
	New-Item -ItemType Directory -Force $dir | Out-Null
	Copy-Item (Join-Path $Out 'VFRaTc-Link.exe'), (Join-Path $Out 'SimConnect.dll') -Destination $dir
	Copy-Item (Join-Path $here 'autostart\*') -Destination $dir
	Write-Host "Link -> $dir"
}
