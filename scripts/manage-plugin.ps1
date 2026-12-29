param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('install', 'uninstall')]
    [string]$Action,
    [string]$PluginsDirectory = (Join-Path $env:USERPROFILE '.gemini\config\plugins')
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = [Text.UTF8Encoding]::new($false)

function Get-CustomNodeCommand([string]$manifestPath) {
    try {
        $command = (Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).command
    } catch { return }
    if ($command -is [string] -and $command -match '^[a-z]:[\\/](?:.*[\\/])?node\.exe\z' -and [IO.File]::Exists($command) -and (([IO.File]::GetAttributes($command) -band [IO.FileAttributes]::ReparsePoint) -eq 0)) {
        return $command
    }
}

function Set-InstalledSidecarCommand([string]$manifestPath, [string]$customNode) {
    if (-not [IO.File]::Exists($manifestPath) -or (([IO.File]::GetAttributes($manifestPath) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return }
    if ($customNode) {
        $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $manifest.command = $customNode
        [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 20) + [Environment]::NewLine, $utf8NoBom)
        return
    }
    try {
        $wrapper = Get-Content -LiteralPath (Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd') -Encoding UTF8 -Raw
    } catch { return }
    if ($wrapper -notmatch '(?im)^[ \t]*"(?<exe>[a-z]:\\[^"\r\n]*\\Antigravity\.exe)"[ \t]+%\*[ \t]*\r?$') { return }
    $exe = $Matches.exe
    if ($exe -notmatch '[^\x00-\x7f]') { return }
    if (-not [IO.File]::Exists($exe) -or (([IO.File]::GetAttributes($exe) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return }

    $loader = Join-Path $env:USERPROFILE '.gemini\antigravity\lib\node_modules\sidecar_sdk\register_loader.js'
    if (-not [IO.File]::Exists($loader) -or (([IO.File]::GetAttributes($loader) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $manifest.command = $exe
    $manifest.args = @("--import=$(([uri]$loader).AbsoluteUri)") + $manifest.args
    if (-not $manifest.env) { $manifest | Add-Member -NotePropertyName env -NotePropertyValue ([pscustomobject]@{}) }
    $manifest.env | Add-Member -NotePropertyName ELECTRON_RUN_AS_NODE -NotePropertyValue '1' -Force
    [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 20) + [Environment]::NewLine, $utf8NoBom)
    Write-Host '偵測到非 ASCII 安裝路徑，已自動設定直接由 Antigravity 啟動。'
}

function Set-InstalledMcpCommand([string]$mcpPath, [string]$customNode) {
    if (-not [IO.File]::Exists($mcpPath) -or (([IO.File]::GetAttributes($mcpPath) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return }
    try {
        $cfg = Get-Content -LiteralPath $mcpPath -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch { return }
    if (-not $cfg.mcpServers) { return }
    $targetCmd = $null
    $needElectronNode = $false
    if ($customNode) {
        $targetCmd = $customNode
    } elseif (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
        try {
            $wrapper = Get-Content -LiteralPath (Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd') -Encoding UTF8 -Raw
            if ($wrapper -match '(?im)^[ \t]*"(?<exe>[a-z]:\\[^"\r\n]*\\Antigravity\.exe)"[ \t]+%\*[ \t]*\r?$' -and $Matches.exe -match '[^\x00-\x7f]' -and [IO.File]::Exists($Matches.exe) -and (([IO.File]::GetAttributes($Matches.exe) -band [IO.FileAttributes]::ReparsePoint) -eq 0)) {
                $targetCmd = $Matches.exe
                $needElectronNode = $true
            }
        } catch { return }
    }
    if (-not $targetCmd) { return }
    $changed = $false
    foreach ($prop in $cfg.mcpServers.PSObject.Properties) {
        $srv = $prop.Value
        if ($srv -and $srv.command -eq 'node') {
            $srv.command = $targetCmd
            if ($needElectronNode) {
                if (-not $srv.env) { $srv | Add-Member -NotePropertyName env -NotePropertyValue ([pscustomobject]@{}) }
                $srv.env | Add-Member -NotePropertyName ELECTRON_RUN_AS_NODE -NotePropertyValue '1' -Force
            }
            $changed = $true
        }
    }
    if ($changed) {
        [IO.File]::WriteAllText($mcpPath, ($cfg | ConvertTo-Json -Depth 20) + [Environment]::NewLine, $utf8NoBom)
    }
}

if ($PluginsDirectory -match '^\s*(?:[\\/]{2}|file://)') { throw "拒絕使用 UNC 網路路徑：$PluginsDirectory" }
$pluginRoot = [IO.Path]::GetFullPath($PluginsDirectory).TrimEnd('\', '/')
if ((Test-Path -LiteralPath $pluginRoot) -and ((Get-Item -LiteralPath $pluginRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "外掛根目錄為連結，請先確認路徑：$pluginRoot"
}
$destination = [IO.Path]::GetFullPath((Join-Path $pluginRoot 'agy-sidebar'))

if ((Split-Path -Parent $destination) -ne $pluginRoot -or (Split-Path -Leaf $destination) -ne 'agy-sidebar') {
    throw "無效的外掛目標路徑：$destination"
}
if ((Test-Path -LiteralPath $destination) -and ((Get-Item -LiteralPath $destination -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "目標路徑為連結，請先手動移除：$destination"
}

if ($Action -eq 'uninstall') {
    $cfgDir = Join-Path $env:USERPROFILE '.gemini\config\agy-sidebar'
    $cfgDirSafe = (-not (Test-Path -LiteralPath $cfgDir)) -or (((Get-Item -LiteralPath $cfgDir -Force -ErrorAction SilentlyContinue).Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0)
    $petState = Join-Path $cfgDir 'pet-state.json'
    if ($cfgDirSafe -and (Test-Path -LiteralPath $petState) -and (([IO.File]::GetAttributes($petState) -band [IO.FileAttributes]::ReparsePoint) -eq 0)) {
        try { [IO.File]::WriteAllText($petState, '{"enabled":false,"externalBridge":false}', $utf8NoBom) } catch {}
    }
    $petCmd = Join-Path $cfgDir 'pet-cmd.jsonl'
    if ($cfgDirSafe -and (Test-Path -LiteralPath $petCmd)) {
        Remove-Item -LiteralPath $petCmd -Force -ErrorAction SilentlyContinue
    }
    $quotaExport = Join-Path $cfgDir 'quota-export.json'
    if ($cfgDirSafe -and (Test-Path -LiteralPath $quotaExport)) {
        Remove-Item -LiteralPath $quotaExport -Force -ErrorAction SilentlyContinue
    }
    $petQuotes = Join-Path $cfgDir 'pet-quotes.json'
    if ($cfgDirSafe -and (Test-Path -LiteralPath $petQuotes)) {
        Remove-Item -LiteralPath $petQuotes -Force -ErrorAction SilentlyContinue
    }
    $mascotDir = Join-Path $cfgDir 'mascot'
    $mascotDirSafe = $cfgDirSafe -and ((-not (Test-Path -LiteralPath $mascotDir)) -or (((Get-Item -LiteralPath $mascotDir -Force -ErrorAction SilentlyContinue).Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0))
    $mcpSay = Join-Path $cfgDir 'mascot\mcp-say.json'
    if ($mascotDirSafe -and (Test-Path -LiteralPath $mcpSay)) {
        Remove-Item -LiteralPath $mcpSay -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $destination) {
        $manifest = Join-Path $destination 'plugin.json'
        if (Test-Path -LiteralPath $manifest) { Remove-Item -LiteralPath $manifest -Force -ErrorAction SilentlyContinue }
        $removed = $false
        for ($attempt = 1; $attempt -le 4; $attempt++) {
            try {
                Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction Stop
                $removed = $true
                break
            } catch {
                if ($attempt -lt 4) { Start-Sleep -Milliseconds (300 * $attempt) }
            }
        }
        if ($removed -or -not (Test-Path -LiteralPath $destination)) {
            Write-Host "已從 $destination 移除 agy-sidebar。"
        } else {
            Write-Warning "部分檔案仍被執行中的 Antigravity 外掛鎖定，請先關閉 Antigravity 後再重新執行解除安裝，或手動刪除：$destination"
        }
    } else {
        Write-Host "尚未安裝：$destination"
    }
    if ($cfgDirSafe -and (Test-Path -LiteralPath $petState)) {
        Remove-Item -LiteralPath $petState -Force -ErrorAction SilentlyContinue
    }
    if ($env:LOCALAPPDATA) {
        $dllCacheDir = Join-Path $env:LOCALAPPDATA 'agy-sidebar'
        if ((Test-Path -LiteralPath $dllCacheDir) -and (((Get-Item -LiteralPath $dllCacheDir -Force -ErrorAction SilentlyContinue).Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0)) {
            Get-ChildItem -LiteralPath $dllCacheDir -Filter 'AgyPetNative-*.dll' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
            if (-not (Get-ChildItem -LiteralPath $dllCacheDir -Force -ErrorAction SilentlyContinue)) {
                Remove-Item -LiteralPath $dllCacheDir -Force -ErrorAction SilentlyContinue
            }
        }
    }
    Write-Host '已保留個人設定、貓貓語錄、自訂皮膚與自訂音效（~/.gemini/config/agy-sidebar/）。'
    exit 0
}

$source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\plugin')).Path
if (-not (Test-Path -LiteralPath (Join-Path $source 'plugin.json'))) {
    throw "缺少來源外掛清單：$source\plugin.json"
}
if ($source -eq $destination) { throw '來源目錄與目標目錄不可相同。' }

$installedSidecar = Join-Path $destination 'sidecars\agy_sidebar\sidecar.json'
$customNode = Get-CustomNodeCommand $installedSidecar
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$marker = Join-Path $destination '.update-in-progress'
if ((Test-Path -LiteralPath $marker) -and (([IO.File]::GetAttributes($marker) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) {
    Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
}
Set-Content -LiteralPath $marker -Value 'Updating agy-sidebar' -Encoding ASCII
try {
    & robocopy.exe $source $destination /MIR /XJ /XF .update-in-progress /NFL /NDL /NJH /NJS /NP /R:2 /W:1
    if ($LASTEXITCODE -ge 8) { throw "外掛複製失敗（robocopy 結束代碼 $LASTEXITCODE）。" }
    Set-InstalledSidecarCommand $installedSidecar $customNode
    Set-InstalledMcpCommand (Join-Path $destination 'mcp_config.json') $customNode
} finally {
    Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
}

Write-Host "已安裝／更新 agy-sidebar 至 $destination"
Write-Host '首次安裝請於 Antigravity 的 Plugins 面板中啟用「哈基米」。'
Write-Host '本外掛無須啟用 --remote-debugging-port；重啟 Antigravity 後將同步啟動側邊欄與桌面懸浮貓貓掛件。'
exit 0
