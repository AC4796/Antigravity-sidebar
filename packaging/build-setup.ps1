param(
    [string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist')
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $repoRoot 'plugin\plugin.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$manifest.version
if (-not $version -or $version -notmatch '^\d+\.\d+\.\d+$') {
    throw "Invalid plugin version in ${manifestPath}: $version"
}

$makensis = @(
    'C:\Program Files (x86)\NSIS\makensis.exe',
    'C:\Program Files\NSIS\makensis.exe'
) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $makensis) {
    $cmd = Get-Command makensis.exe -ErrorAction SilentlyContinue
    if ($cmd) { $makensis = $cmd.Source }
}
if (-not $makensis) {
    throw 'NSIS (makensis.exe) not found. Install NSIS 3.x first.'
}

$icoPath = Join-Path $PSScriptRoot 'logo.ico'
if (-not (Test-Path -LiteralPath $icoPath)) {
    throw "Missing icon file: $icoPath"
}

New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$setupName = "agy-sidebar-v$version-Setup.exe"
$setupPath = Join-Path $OutDir $setupName

$payloadBytes = 0
foreach ($item in @('plugin', 'scripts', 'test')) {
    $p = Join-Path $repoRoot $item
    if (Test-Path -LiteralPath $p) {
        $payloadBytes += (Get-ChildItem -LiteralPath $p -Recurse -File | Measure-Object -Property Length -Sum).Sum
    }
}
foreach ($file in @('README.md', 'install.bat', 'install.sh', 'uninstall.bat', 'uninstall.sh')) {
    $p = Join-Path $repoRoot $file
    if (Test-Path -LiteralPath $p) {
        $payloadBytes += (Get-Item -LiteralPath $p).Length
    }
}
$estSizeKb = [Math]::Max(512, [int][Math]::Ceiling(($payloadBytes * 2) / 1024.0))

& $makensis `
    '/V3' `
    '/INPUTCHARSET' 'UTF8' `
    "/DAPP_VERSION=$version" `
    "/DSRC_DIR=$repoRoot" `
    "/DOUT_FILE=$setupPath" `
    "/DEST_SIZE_KB=$estSizeKb" `
    (Join-Path $PSScriptRoot 'installer.nsi')
if ($LASTEXITCODE -ne 0) {
    throw "makensis failed with exit code $LASTEXITCODE"
}

Write-Host "Built Setup installer: $setupPath ($((Get-Item -LiteralPath $setupPath).Length) bytes)"
