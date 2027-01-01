param([string]$Output, [string]$ElectronArchive)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$dist = Join-Path $root 'node_modules\electron\dist'
$electron = (Get-Content -LiteralPath (Join-Path $root 'node_modules\electron\package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$fileName = "electron-v$electron-win32-x64.zip"
if (-not $ElectronArchive) {
    $defaultArchive = Join-Path (Split-Path $root) "qa-local\electron\$fileName"
    if (Test-Path -LiteralPath $defaultArchive) { $ElectronArchive = $defaultArchive }
}
if ($ElectronArchive) {
    $ElectronArchive = (Resolve-Path -LiteralPath $ElectronArchive).Path
    $checks = Join-Path $root 'node_modules\electron\checksums.json'
    if (-not (Test-Path -LiteralPath $checks)) { $checks = Join-Path $dist 'checksums.json' }
    $expectedHash = (Get-Content -LiteralPath $checks -Raw -Encoding UTF8 | ConvertFrom-Json).$fileName
    if (-not $expectedHash -or (Get-FileHash -LiteralPath $ElectronArchive -Algorithm SHA256).Hash -ne $expectedHash) {
        throw "Invalid Electron runtime archive: $fileName"
    }
}
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (-not $Output) { $Output = Join-Path $root "release\local-$version" }
$Output = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $Output) { throw 'Choose a new output directory. Existing packages are never overwritten.' }
$null = New-Item -ItemType Directory -Path $Output

# Use the locally installed runtime. Pack only runtime files, never Electron logs or local profiles.
$stage = Join-Path (Split-Path $Output) ('electron-runtime-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $stage
$envBefore = $env:ELECTRON_RUN_AS_NODE
try {
    $env:ELECTRON_RUN_AS_NODE = $null
    Push-Location $root
    try {
        & node 'node_modules/typescript/bin/tsc' '--noEmit'
        if ($LASTEXITCODE -ne 0) { throw 'Type check failed' }
        & node 'node_modules/electron-vite/bin/electron-vite.js' build
        if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
        if ($ElectronArchive) {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            [IO.Compression.ZipFile]::ExtractToDirectory($ElectronArchive, $stage)
        } else {
            foreach ($item in (Get-ChildItem -LiteralPath $dist)) {
                if ($item.Name -in @('locales','resources','electron.exe','LICENSE','LICENSES.chromium.html','version','vk_swiftshader_icd.json') -or $item.Extension -in @('.bin','.dll','.pak','.dat')) {
                    Copy-Item -LiteralPath $item.FullName -Destination $stage -Recurse
                }
            }
        }
        foreach ($lang in 'zh-CN','en-US') {
            if (-not (Test-Path -LiteralPath (Join-Path $stage "locales\$lang.pak"))) {
                throw "Incomplete runtime. Supply -ElectronArchive pointing to $fileName"
            }
        }
        $argsList = @('node_modules/electron-builder/cli.js','--win','--x64','--publish','never',
            "--config.electronDist=$stage","--config.directories.output=$Output")
        & node @argsList
        if ($LASTEXITCODE -ne 0) { throw 'Package build failed' }
        $packages = @("LISN-$version-x64.exe","LISN-$version-x64.zip","LISN-Setup-$version.exe")
        $checksums = foreach ($filename in ($packages + @("LISN-Setup-$version.exe.blockmap","latest.yml"))) {
            $f = Get-Item -LiteralPath (Join-Path $Output $filename)
            if ($f.Length -le 0 -or ($filename -in $packages -and $f.Length -lt 1000000)) { throw "Empty package: $filename" }
            (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant() + "  " + $filename
        }
        $checksums | Set-Content -LiteralPath (Join-Path $Output 'SHA256SUMS.txt') -Encoding ASCII
        Write-Output "Local packages in $Output"
    } finally { Pop-Location }
} finally {
    $env:ELECTRON_RUN_AS_NODE = $envBefore
    # Remove only the freshly created runtime copy in this invocation's output parent.
    if (Test-Path -LiteralPath $stage) {
        $actual = (Resolve-Path -LiteralPath $stage).Path
        $expected = (Resolve-Path -LiteralPath (Split-Path $Output)).Path
        if ((Split-Path $actual) -eq $expected -and (Split-Path $actual -Leaf) -match '^electron-runtime-[0-9a-f]{32}$' -and
            -not ((Get-Item -LiteralPath $actual).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $actual -Recurse -Force
        }
    }
}
