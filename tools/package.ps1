param([string]$OutputFile)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $root 'manifest.json') | ConvertFrom-Json
if (-not $OutputFile) {
    $OutputFile = Join-Path $root "$($manifest.id)-v$($manifest.version).vnpkg"
}
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputFile)
$build = Join-Path $root 'worker\MusicBoxWorker.csproj'
dotnet build $build -c Release --nologo
if ($LASTEXITCODE) { throw "Worker build failed with exit code $LASTEXITCODE" }

$files = @(
    'manifest.json', 'package.json', 'index.cjs', 'preferences.cjs', 'track-titles.cjs',
    'renderer.js', 'musicbox.css', 'README.md', 'LICENSE', 'licenses/TagLibSharp-LGPL-2.1.txt',
    'worker/MusicBoxWorker.csproj', 'worker/Program.cs', 'worker/ExtraFormats.cs', 'worker/TrackTags.cs'
)
$files += Get-ChildItem -File -LiteralPath (Join-Path $root 'worker\libs') -Filter '*.dll' |
    ForEach-Object { 'worker/libs/' + $_.Name }
$runtime = 'worker/bin/Release/net8.0-windows'
$files += Get-ChildItem -File -LiteralPath (Join-Path $root $runtime) |
    Where-Object { $_.Extension -in '.dll', '.exe', '.json' } |
    ForEach-Object { "$runtime/$($_.Name)" }

New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream = [System.IO.File]::Create($target)
try {
    $zip = [System.IO.Compression.ZipArchive]::new($stream, 'Create', $true)
    try {
        foreach ($relative in $files) {
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $root $relative), $relative, 'Optimal') | Out-Null
        }
    } finally { $zip.Dispose() }
} finally { $stream.Dispose() }

Write-Output $target
