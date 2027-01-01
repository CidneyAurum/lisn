param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference = 'Stop'
$Folder = (Resolve-Path -LiteralPath $Folder).Path
$root = Split-Path $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$files = @("LISN-$version-x64.exe","LISN-$version-x64.zip","LISN-Setup-$version.exe")
$record = Get-Content -LiteralPath (Join-Path $Folder 'SHA256SUMS.txt') -Encoding ASCII
foreach ($name in ($files + @("LISN-Setup-$version.exe.blockmap","latest.yml"))) {
    $item = Get-Item -LiteralPath (Join-Path $Folder $name)
    $hash = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($record -notcontains "$hash  $name") { throw "Checksum mismatch: $name" }
    if ($item.Extension -eq '.exe') {
        if ($item.VersionInfo.ProductVersion -ne $version) { throw "Unexpected product version: $name" }
        $signature = Get-AuthenticodeSignature -LiteralPath $item.FullName
        Write-Output "Authenticode $name $($signature.Status)"
    }
    Write-Output "PASS $name $hash"
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$path = Join-Path $Folder $files[1]
$archive = [System.IO.Compression.ZipFile]::OpenRead($path)
try {
    foreach ($required in 'resources/app.asar','locales/zh-CN.pak','locales/en-US.pak','ffmpeg.dll','LISN.exe') {
        if ($null -eq $archive.GetEntry($required)) { throw "Missing $required" }
    }
    $unexpected = @($archive.Entries | Where-Object { $_.FullName -match '\.(jks|log|pfx|mp3|flac|wav)$|qa-local|(^|/)\.env(\.|$)' })
    if ($unexpected.Count) { throw 'Unexpected files in the ZIP' }
    $runtime = Join-Path $Folder 'win-unpacked'
    foreach ($entry in $archive.Entries) {
        if (-not $entry.Name) { continue }
        if ($entry.FullName -match '(^|/)\.\.?/|\\|:|^/') { throw 'Unexpected entry name' }
        $stream = $entry.Open()
        try {
            $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
            if (Test-Path -LiteralPath $runtime) {
                $expected = (Get-FileHash -LiteralPath (Join-Path $runtime $entry.FullName) -Algorithm SHA256).Hash
                if ($hash -ne $expected) { throw "Content mismatch: $($entry.FullName)" }
            }
            if ($entry.FullName -eq 'resources/app.asar') { Write-Output "app.asar $hash" }
        } finally { $stream.Dispose() }
    }
    Write-Output "PASS ZIP contents $($archive.Entries.Count) entries"
} finally { $archive.Dispose() }
