# Regenerates layout.json and total_package_size in manifest.json for a
# Community package (what MSFSLayoutGenerator does).
#   .\tools\make-layout.ps1 -Package .\kobiwaldi-tod [-Version 0.3.0]
param(
	[Parameter(Mandatory = $true)][string]$Package,
	[string]$Version
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path $Package).Path.TrimEnd('\')
$skip = @('layout.json', 'manifest.json', 'MSFSLayoutGenerator.exe')

$entries = Get-ChildItem -Path $root -Recurse -File |
	Where-Object { $_.DirectoryName -ne $root -or $skip -notcontains $_.Name } |
	Where-Object { -not $_.FullName.StartsWith((Join-Path $root 'Link') + '\') } |   # VFRaTc Link: Windows program, not sim content
	ForEach-Object {
		$rel = $_.FullName.Substring($root.Length + 1).Replace('\', '/').ToLowerInvariant()
		[pscustomobject]@{ path = $rel; size = $_.Length; date = $_.LastWriteTimeUtc.ToFileTimeUtc() }
	} | Sort-Object path

$total = ($entries | Measure-Object size -Sum).Sum
$lines = $entries | ForEach-Object {
	"    {`n      `"path`": `"$($_.path)`",`n      `"size`": $($_.size),`n      `"date`": $($_.date)`n    }"
}
$json = "{`n  `"content`": [`n" + ($lines -join ",`n") + "`n  ]`n}"
[IO.File]::WriteAllText((Join-Path $root 'layout.json'), $json, (New-Object Text.UTF8Encoding $false))

$manifestPath = Join-Path $root 'manifest.json'
$manifest = [IO.File]::ReadAllText($manifestPath)
$manifest = $manifest -replace '"total_package_size":\s*"\d*"', "`"total_package_size`": `"$total`""
if ($Version) { $manifest = $manifest -replace '"package_version":\s*"[^"]*"', "`"package_version`": `"$Version`"" }
[IO.File]::WriteAllText($manifestPath, $manifest, (New-Object Text.UTF8Encoding $false))

Write-Host "layout.json: $($entries.Count) files, $total bytes"
