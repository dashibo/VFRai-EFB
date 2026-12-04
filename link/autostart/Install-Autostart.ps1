# VFRaTc Link - autostart with MSFS 2024
# Adds VFRaTc Link to the sim's exe.xml: the sim starts it (in the notification area) and it
# closes again with the sim. Run it once from the Link folder of the package in Community
# (double-click Install-Autostart.cmd), then restart the sim. A backup of exe.xml is made first
# (exe.xml.vfratc-<time>.bak). Other entries in exe.xml stay as they are.
#   Install-Autostart.ps1            add or update the entry
#   Install-Autostart.ps1 -Remove    take the entry out again
#   Install-Autostart.ps1 -Dirs X    another folder (test)
param(
	[switch]$Remove,
	[string[]]$Dirs = @(
		(Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache'),   # Microsoft Store / Game Pass
		(Join-Path $env:APPDATA 'Microsoft Flight Simulator 2024')                                    # Steam
	)
)
$ErrorActionPreference = 'Stop'
$name = 'VFRaTc Link'
$exe = Join-Path $PSScriptRoot 'VFRaTc-Link.exe'
$args0 = '--sim'
if (-not $Remove -and -not (Test-Path $exe)) { throw "VFRaTc-Link.exe not found next to this script." }

# keeps the file as it was: byte order mark yes/no, line ends as they are
function Save-Xml($xml, $path, $bom) {
	$set = New-Object System.Xml.XmlWriterSettings
	$set.Encoding = New-Object System.Text.UTF8Encoding $bom
	$set.NewLineHandling = [System.Xml.NewLineHandling]::None
	$w = [System.Xml.XmlWriter]::Create($path, $set)
	try { $xml.Save($w) } finally { $w.Close() }
}
function Find-Entry($doc) {
	foreach ($n in $doc.SelectNodes('Launch.Addon')) {
		$nn = $n.SelectSingleNode('Name')
		if ($nn -and $nn.InnerText -eq $name) { return $n }
	}
	return $null
}
function Add-Child($xml, $parent, $tag, $text) {
	$parent.AppendChild($xml.CreateWhitespace($nl + "        ")) | Out-Null
	$e = $xml.CreateElement($tag); $e.InnerText = $text
	$parent.AppendChild($e) | Out-Null
}
function Set-Child($xml, $entry, $tag, $text) {
	$e = $entry.SelectSingleNode($tag)
	if ($e) { $e.InnerText = $text; return }
	# a new child before the closing whitespace of the entry
	$last = $entry.LastChild
	if ($last -and $last.NodeType -eq 'Whitespace') { $entry.RemoveChild($last) | Out-Null }
	Add-Child $xml $entry $tag $text
	$entry.AppendChild($xml.CreateWhitespace($nl + "    ")) | Out-Null
}

$found = 0
foreach ($dir in $Dirs) {
	if (-not (Test-Path $dir)) { continue }
	$found++
	$file = Get-ChildItem -Path $dir -File | Where-Object { $_.Name -ieq 'exe.xml' } | Select-Object -First 1
	$path = if ($file) { $file.FullName } else { Join-Path $dir 'exe.xml' }
	$xml = New-Object System.Xml.XmlDocument
	$xml.PreserveWhitespace = $true
	$bom = $false; $nl = "`r`n"
	if (Test-Path $path) {
		$bytes = [IO.File]::ReadAllBytes($path)
		$bom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
		if (-not [Text.Encoding]::UTF8.GetString($bytes).Contains("`r`n")) { $nl = "`n" }
		try { $xml.Load($path) }
		catch { Write-Host "$path cannot be read as XML (left as it is): $($_.Exception.Message)"; continue }
		[IO.File]::WriteAllBytes("$path.vfratc-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".bak", $bytes)   # plain copy (Copy-Item fails on encrypted files)
	} elseif ($Remove) {
		continue
	} else {
		$xml.LoadXml("<?xml version=`"1.0`" encoding=`"utf-8`"?>`r`n<SimBase.Document Type=`"SimConnect`" version=`"1,0`">`r`n    <Descr>Launch</Descr>`r`n    <Filename>EXE.xml</Filename>`r`n    <Disabled>False</Disabled>`r`n    <Launch.ManualLoad>False</Launch.ManualLoad>`r`n</SimBase.Document>")
	}
	$doc = $xml.DocumentElement
	$entry = Find-Entry $doc
	if ($Remove) {
		if ($entry) {
			$prev = $entry.PreviousSibling
			if ($prev -and $prev.NodeType -eq 'Whitespace') { $doc.RemoveChild($prev) | Out-Null }
			$doc.RemoveChild($entry) | Out-Null
			Save-Xml $xml $path $bom
			Write-Host "Removed from $path"
		} else { Write-Host "Not in $path" }
		continue
	}
	if ($entry) {
		Set-Child $xml $entry 'Path' $exe
		Set-Child $xml $entry 'CommandLine' $args0
		Set-Child $xml $entry 'Disabled' 'False'
		Write-Host "Updated $path"
	} else {
		$last = $doc.LastChild
		if ($last -and $last.NodeType -eq 'Whitespace') { $doc.RemoveChild($last) | Out-Null }
		$doc.AppendChild($xml.CreateWhitespace($nl + "    ")) | Out-Null
		$entry = $xml.CreateElement('Launch.Addon')
		Add-Child $xml $entry 'Name' $name
		Add-Child $xml $entry 'Disabled' 'False'
		Add-Child $xml $entry 'ManualLoad' 'False'
		Add-Child $xml $entry 'Path' $exe
		Add-Child $xml $entry 'CommandLine' $args0
		$entry.AppendChild($xml.CreateWhitespace($nl + "    ")) | Out-Null
		$doc.AppendChild($entry) | Out-Null
		$doc.AppendChild($xml.CreateWhitespace($nl)) | Out-Null
		Write-Host "Added to $path"
	}
	Save-Xml $xml $path $bom
}
if ($found -eq 0) { Write-Host "No MSFS 2024 settings folder found. Start VFRaTc-Link.exe by hand instead." }
elseif (-not $Remove) { Write-Host "`nDone. Restart MSFS 2024 - VFRaTc Link then starts with the sim (in the notification area next to the clock) and closes with it.`nIf you move the package folder, run this again." }
else { Write-Host "`nDone. VFRaTc Link no longer starts with the sim (you can still start VFRaTc-Link.exe by hand)." }
