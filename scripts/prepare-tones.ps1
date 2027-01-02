param(
    [string]$Output = (Join-Path $PSScriptRoot '..\..\qa-local\tones'),
    [string]$FFmpeg = $env:LISN_FFMPEG
)
$ErrorActionPreference = 'Stop'
if (-not $FFmpeg) {
    $found = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
    if ($found) { $FFmpeg = $found.Source }
    elseif (Get-Command python.exe -ErrorAction SilentlyContinue) {
        $FFmpeg = python.exe -c 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'
    }
}
if (-not $FFmpeg -or -not (Test-Path -LiteralPath $FFmpeg)) { throw 'Set LISN_FFMPEG to an existing ffmpeg executable.' }
$null = New-Item -ItemType Directory -Force -Path $Output
function New-LisnTestTone([int]$Frequency,[int]$Seconds,[string]$Extension) {
    $file = Join-Path $Output "LISN - Tone $Seconds.$Extension"
    if (Test-Path -LiteralPath $file) { Write-Output "Reusing $file"; return }
    $media = @('-hide_banner','-loglevel','error','-n','-f','lavfi','-i',
        ("sine=frequency={0}:sample_rate=44100:duration={1}" -f $Frequency,$Seconds),'-filter:a','volume=0.1')
    if ($Extension -eq 'mp3') { $media += @('-b:a','128k') }
    & $FFmpeg @media $file
    if ($LASTEXITCODE -ne 0) { throw "Failed to generate $file" }
}
New-LisnTestTone 440 186 'mp3'
New-LisnTestTone 660 40 'flac'
New-LisnTestTone 880 6 'mp3'
New-LisnTestTone 740 11 'mp3'
