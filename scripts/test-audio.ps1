param(
    [string]$Archive, [string]$Capture, [switch]$Signal,
    [ValidateRange(0,86400)][int]$Seconds = 0,
    [string]$ToneFolder = (Join-Path $PSScriptRoot '..\..\qa-local\tones'),
    [string]$LogFolder = (Join-Path $PSScriptRoot '..\..\qa-local\logs')
)
$ErrorActionPreference = 'Stop'
$pc = Split-Path $PSScriptRoot
$binary = Join-Path $pc 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path -LiteralPath (Join-Path $pc 'out\renderer\index.html'))) { throw 'Build renderer first.' }
& (Join-Path $PSScriptRoot 'prepare-tones.ps1') -Output $ToneFolder
$null = New-Item -ItemType Directory -Force -Path $LogFolder
$prefix = Join-Path $LogFolder ('desktop-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
$old = @($env:ELECTRON_RUN_AS_NODE,$env:LISN_QA_TONES,$env:LISN_QA_SECONDS,$env:LISN_QA_ASAR,$env:LISN_QA_CAPTURE,$env:LISN_QA_TRACE,$env:LISN_QA_SIGNAL)
try {
    $env:ELECTRON_RUN_AS_NODE = $null
    $env:LISN_QA_TONES = (Resolve-Path -LiteralPath $ToneFolder).Path
    $env:LISN_QA_SECONDS = "$Seconds"
    $env:LISN_QA_TRACE = "$prefix.events.jsonl"
    $env:LISN_QA_SIGNAL = if ($Signal) { '1' } else { $null }
    $env:LISN_QA_ASAR = if ($Archive) { (Resolve-Path -LiteralPath $Archive).Path } else { $null }
    $env:LISN_QA_CAPTURE = if ($Capture) { [IO.Path]::GetFullPath($Capture) } else { $null }
    $proc = Start-Process -FilePath $binary -WorkingDirectory $pc -WindowStyle Hidden -ArgumentList 'scripts/playback-electron.cjs' -RedirectStandardOutput "$prefix.log" -RedirectStandardError "$prefix.err" -PassThru
    $null = $proc.Handle
    $proc.WaitForExit()
    "pid=$($proc.Id) exit=$($proc.ExitCode) end=$(Get-Date -Format o)" | Set-Content -LiteralPath "$prefix.status" -Encoding ASCII
    $result = Get-Content -LiteralPath "$prefix.log" -Encoding UTF8 | Where-Object { $_ -match '^RESULT ' } | Select-Object -Last 1
    if (-not $result -or $proc.ExitCode -ne 0) { throw "No successful exit (code $($proc.ExitCode)), see $prefix.err and $prefix.events.jsonl" }
    $report = $result.Substring(7) | ConvertFrom-Json
    if ($Signal -and $report.signals.Count -ne 2) { throw "No PCM evidence, see $prefix.err" }
    if ($report.code -ne 0 -or $report.localHttp.count -ne 20 -or -not $report.interrupted -or
        -not ($report.resumedRanges -contains 16000) -or ($Seconds -gt 0 -and $report.continuousSeconds -lt $Seconds)) {
        throw "Playback test failed, see $prefix.err"
    }
    & node (Join-Path $PSScriptRoot 'verify-audio-trace.mjs') "$prefix.log"
    if ($LASTEXITCODE -ne 0) { throw "Invalid playback trace: $prefix.events.jsonl" }
    Write-Output "PASS $prefix.log"
    $report.localHttp | Format-List
} finally {
    $env:ELECTRON_RUN_AS_NODE = $old[0]
    $env:LISN_QA_TONES = $old[1]
    $env:LISN_QA_SECONDS = $old[2]
    $env:LISN_QA_ASAR = $old[3]
    $env:LISN_QA_CAPTURE = $old[4]
    $env:LISN_QA_TRACE = $old[5]
    $env:LISN_QA_SIGNAL = $old[6]
}
