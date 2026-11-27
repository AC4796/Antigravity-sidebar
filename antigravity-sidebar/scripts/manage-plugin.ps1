param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('install', 'uninstall')]
    [string]$Action,
    [string]$PluginsDirectory = (Join-Path $env:USERPROFILE '.gemini\config\plugins')
)

$ErrorActionPreference = 'Stop'

function Get-CustomNodeCommand([string]$manifestPath) {
    try {
        $command = (Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).command
    } catch { return }
    if ($command -is [string] -and $command -match '^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/])(?:.*[\\/])?node\.exe\z') {
        return $command
    }
}

function Set-InstalledSidecarCommand([string]$manifestPath, [string]$customNode) {
    if ($customNode) {
        $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $manifest.command = $customNode
        [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 20) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
        return
    }
    try {
        $wrapper = Get-Content -LiteralPath (Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd') -Encoding UTF8 -Raw
    } catch { return }
    if ($wrapper -notmatch '(?im)^[ \t]*"(?<exe>(?:[a-z]:\\|\\\\)[^"\r\n]*\\Antigravity\.exe)"[ \t]+%\*[ \t]*\r?$') { return }
    $exe = $Matches.exe
    if ($exe -notmatch '[^\x00-\x7f]') { return }
    if (-not [IO.File]::Exists($exe)) { return }

    $loader = Join-Path $env:USERPROFILE '.gemini\antigravity\lib\node_modules\sidecar_sdk\register_loader.js'
    if (-not [IO.File]::Exists($loader)) { return }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $manifest.command = $exe
    $manifest.args = @("--import=$(([uri]$loader).AbsoluteUri)") + $manifest.args
    if (-not $manifest.env) { $manifest | Add-Member -NotePropertyName env -NotePropertyValue ([pscustomobject]@{}) }
    $manifest.env | Add-Member -NotePropertyName ELECTRON_RUN_AS_NODE -NotePropertyValue '1' -Force
    [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 20) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
    Write-Host '偵測到非 ASCII 安裝路徑，已自動設定直接由 Antigravity 啟動。'
}

$pluginRoot = [IO.Path]::GetFullPath($PluginsDirectory).TrimEnd('\', '/')
$destination = [IO.Path]::GetFullPath((Join-Path $pluginRoot 'agy-sidebar'))

if ((Split-Path -Parent $destination) -ne $pluginRoot -or (Split-Path -Leaf $destination) -ne 'agy-sidebar') {
    throw "無效的插件目標路徑：$destination"
}
if ((Test-Path -LiteralPath $destination) -and ((Get-Item -LiteralPath $destination -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "目標路徑為連結，請先手動移除：$destination"
}

if ($Action -eq 'uninstall') {
    if (Test-Path -LiteralPath $destination) {
        Remove-Item -LiteralPath $destination -Recurse -Force
        Write-Host "已從 $destination 移除 agy-sidebar。"
    } else {
        Write-Host "尚未安裝：$destination"
    }
    Write-Host '已保留個人設定。'
    exit 0
}

$source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\plugin')).Path
if (-not (Test-Path -LiteralPath (Join-Path $source 'plugin.json'))) {
    throw "缺少來源插件清單：$source\plugin.json"
}
if ($source -eq $destination) { throw '來源目錄與目標目錄不可相同。' }

$installedSidecar = Join-Path $destination 'sidecars\agy_sidebar\sidecar.json'
$customNode = Get-CustomNodeCommand $installedSidecar
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$marker = Join-Path $destination '.update-in-progress'
Set-Content -LiteralPath $marker -Value 'Updating agy-sidebar' -Encoding ASCII
try {
    & robocopy.exe $source $destination /MIR /XJ /XF .update-in-progress /NFL /NDL /NJH /NJS /NP /R:2 /W:1
    if ($LASTEXITCODE -ge 8) { throw "插件複製失敗（robocopy 結束代碼 $LASTEXITCODE）。" }
    Set-InstalledSidecarCommand $installedSidecar $customNode
} finally {
    Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
}

Write-Host "已安裝／更新 agy-sidebar 至 $destination"
Write-Host '首次安裝請於 Antigravity 的 Plugins 面板中啟用「Antigravity 側邊欄監控」。'
Write-Host '本插件僅使用側邊欄，無須啟用 --remote-debugging-port。'
exit 0
