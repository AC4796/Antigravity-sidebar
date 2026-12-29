param(
    [Parameter(Mandatory = $true)][int]$ParentPid,
    [Parameter(Mandatory = $true)][string]$StateFile,
    [Parameter(Mandatory = $true)][string]$AssetsDir,
    [Parameter(Mandatory = $true)][string]$SettingsFile,
    [Parameter(Mandatory = $true)][string]$PosFile
)

$ErrorActionPreference = 'SilentlyContinue'

# Single-instance Local\ mutex with brief WaitOne handoff for seamless hot-reload
$createdNew = $false
$mutex = $null
try {
    $mutex = New-Object System.Threading.Mutex($true, 'Local\AgySidebarHakimiPet', [ref]$createdNew)
} catch { exit 0 }
if (-not $createdNew) {
    $acquired = $false
    try { $acquired = $mutex.WaitOne(600) }
    catch [System.Threading.AbandonedMutexException] { $acquired = $true }
    catch { $acquired = $false }
    if (-not $acquired) { try { $mutex.Dispose() } catch {}; exit 0 }
}

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Web.Extensions

$script:stdoutWriter = $null
try {
    $script:stdoutWriter = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
    $script:stdoutWriter.AutoFlush = $true
} catch {}

function Send-PetPipeAction([hashtable]$data) {
    if ($null -eq $script:stdoutWriter) { return $false }
    try {
        $script:stdoutWriter.WriteLine(($script:js.Serialize($data)))
        return $true
    } catch { return $false }
}

if (-not ('AgyPetNative' -as [type])) {
    try {
        $nativeCs = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class AgyPetNative {
    public const int SW_SHOW = 5;
    public const int SW_MINIMIZE = 6;
    public const int SW_RESTORE = 9;
    private const int GWL_EXSTYLE = -20;
    private const long WS_EX_TOPMOST = 0x00000008L;
    private const long WS_EX_TOOLWINDOW = 0x00000080L;
    private const uint GW_OWNER = 4;
    private const int DWMWA_CLOAKED = 14;
    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_SHOWWINDOW = 0x0040;

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

    private static long GetExStyle(IntPtr hWnd) {
        return IntPtr.Size == 8 ? GetWindowLongPtr64(hWnd, GWL_EXSTYLE).ToInt64() : GetWindowLong32(hWnd, GWL_EXSTYLE);
    }
    private static bool IsCloaked(IntPtr hWnd) {
        int cloaked = 0;
        return DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0;
    }
    private static string ReadClass(IntPtr hWnd) {
        var sb = new StringBuilder(128); GetClassName(hWnd, sb, sb.Capacity); return sb.ToString();
    }
    private static string ReadTitle(IntPtr hWnd) {
        var sb = new StringBuilder(256); GetWindowText(hWnd, sb, sb.Capacity); return sb.ToString();
    }
    public static IntPtr FindTargetWindow(uint[] targetPids, IntPtr ignoreHwnd) {
        var pidSet = new HashSet<uint>(targetPids ?? new uint[0]);
        IntPtr bestVisibleChrome = IntPtr.Zero, bestAnyChrome = IntPtr.Zero, bestFallback = IntPtr.Zero;
        EnumWindows((h, l) => {
            if (h == ignoreHwnd || GetWindow(h, GW_OWNER) != IntPtr.Zero) return true;
            if ((GetExStyle(h) & WS_EX_TOOLWINDOW) != 0) return true;
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (!pidSet.Contains(pid)) return true;
            string cls = ReadClass(h), title = ReadTitle(h);
            bool vis = IsWindowVisible(h), icon = IsIconic(h);
            if (cls == "Chrome_WidgetWin_1" && !string.IsNullOrWhiteSpace(title)) {
                if ((vis || icon) && bestVisibleChrome == IntPtr.Zero) bestVisibleChrome = h;
                if (bestAnyChrome == IntPtr.Zero) bestAnyChrome = h;
            } else if ((vis || icon) && !string.IsNullOrWhiteSpace(title) && bestFallback == IntPtr.Zero) {
                bestFallback = h;
            }
            return true;
        }, IntPtr.Zero);
        if (bestVisibleChrome != IntPtr.Zero) return bestVisibleChrome;
        if (bestAnyChrome != IntPtr.Zero) return bestAnyChrome;
        return bestFallback;
    }
    public static bool IsTopNormalWindow(IntPtr target, IntPtr ignoreHwnd) {
        if (target == IntPtr.Zero || !IsWindowVisible(target) || IsIconic(target) || IsCloaked(target)) return false;
        bool isTop = false;
        EnumWindows((h, l) => {
            if (h == ignoreHwnd || !IsWindowVisible(h) || IsIconic(h) || IsCloaked(h)) return true;
            if (GetWindow(h, GW_OWNER) != IntPtr.Zero) return true;
            if ((GetExStyle(h) & (WS_EX_TOPMOST | WS_EX_TOOLWINDOW)) != 0) return true;
            string cls = ReadClass(h);
            if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Windows.UI.Core.CoreWindow") return true;
            RECT r; if (!GetWindowRect(h, out r) || (r.Right - r.Left) <= 10 || (r.Bottom - r.Top) <= 10) return true;
            isTop = (h == target);
            return false;
        }, IntPtr.Zero);
        return isTop;
    }
    public static bool FocusWindow(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        uint targetPid; uint targetThread = GetWindowThreadProcessId(hWnd, out targetPid);
        AllowSetForegroundWindow((int)targetPid);
        if (IsIconic(hWnd)) ShowWindow(hWnd, SW_RESTORE);
        else if (!IsWindowVisible(hWnd)) ShowWindow(hWnd, SW_SHOW);
        IntPtr fg = GetForegroundWindow();
        uint curThread = GetCurrentThreadId(), unused;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out unused) : 0;
        bool attFg = false, attTarget = false;
        try {
            if (fgThread != 0 && fgThread != curThread) attFg = AttachThreadInput(curThread, fgThread, true);
            if (targetThread != 0 && targetThread != curThread && targetThread != fgThread) attTarget = AttachThreadInput(curThread, targetThread, true);
            BringWindowToTop(hWnd); SetForegroundWindow(hWnd);
            if (GetForegroundWindow() != hWnd) {
                SetWindowPos(hWnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
                SetWindowPos(hWnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
                SetForegroundWindow(hWnd);
            }
        } finally {
            if (attTarget) AttachThreadInput(curThread, targetThread, false);
            if (attFg) AttachThreadInput(curThread, fgThread, false);
        }
        return GetForegroundWindow() == hWnd || IsWindowVisible(hWnd);
    }
    public static void MinimizeWindow(IntPtr hWnd) {
        if (hWnd != IntPtr.Zero) ShowWindow(hWnd, SW_MINIMIZE);
    }
    [DllImport("shell32.dll")] private static extern int SHQueryUserNotificationState(out int pquns);
    public static bool IsFullscreenBusy() {
        try {
            int state = 0;
            // QUNS_BUSY(2), QUNS_RUNNING_D3D_FULL_SCREEN(3), QUNS_PRESENTATION_MODE(4)
            return SHQueryUserNotificationState(out state) == 0 && (state == 2 || state == 3 || state == 4);
        } catch { return false; }
    }
}
'@
        Add-Type -TypeDefinition $nativeCs
    } catch {}
}

$script:js = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$script:js.MaxJsonLength = 4194304
$script:utf8NoBom = [Text.UTF8Encoding]::new($false)
$script:tsFast = [TimeSpan]::FromMilliseconds(1000)
$script:tsIdle = [TimeSpan]::FromMilliseconds(2500)
$script:tsXunerFast = [TimeSpan]::FromMilliseconds(360)
$script:tsXunerIdle = [TimeSpan]::FromMilliseconds(720)
$script:tsActionFast = [TimeSpan]::FromMilliseconds(42)
$script:tsActionIdle = [TimeSpan]::FromMilliseconds(80)
$script:tsHide4 = [TimeSpan]::FromSeconds(4)
$script:tsSecCache = @{ 2 = [TimeSpan]::FromSeconds(2); 3 = [TimeSpan]::FromSeconds(3); 4 = $script:tsHide4; 5 = [TimeSpan]::FromSeconds(5); 6 = [TimeSpan]::FromSeconds(6); 7 = [TimeSpan]::FromSeconds(7); 8 = [TimeSpan]::FromSeconds(8) }
$script:rng = New-Object System.Random

# Cache parent Process handle once (zero-allocation HasExited check instead of Get-Process every tick)
$script:parentProc = $null
try { $script:parentProc = [System.Diagnostics.Process]::GetProcessById($ParentPid) } catch {}

function Get-Str($dict, [string]$key, [string]$fallback = '') {
    if ($null -eq $dict) { return $fallback }
    $v = $dict[$key]
    if ($null -eq $v) { return $fallback }
    $s = [string]$v
    if ([string]::IsNullOrWhiteSpace($s)) { return $fallback }
    return $s
}

function Get-Num($dict, [string]$key, [double]$fallback = 0) {
    if ($null -eq $dict) { return $fallback }
    $v = $dict[$key]
    if ($null -eq $v -or $v -is [bool]) { return $fallback }
    $out = 0.0
    if ($v -is [double] -or $v -is [float] -or $v -is [int] -or $v -is [long] -or $v -is [decimal]) {
        $out = [double]$v
    } else {
        $sv = [string]$v
        if ($sv.Length -gt 64 -or -not [double]::TryParse($sv, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$out)) { return $fallback }
    }
    if ([double]::IsNaN($out) -or [double]::IsInfinity($out)) { return $fallback }
    return $out
}

function Test-IsUncPath([string]$p) {
    if ([string]::IsNullOrWhiteSpace($p)) { return $false }
    return $p.Trim() -match '^(?:[\\/]{2}|file://)'
}
if ((Test-IsUncPath $StateFile) -or (Test-IsUncPath $AssetsDir) -or (Test-IsUncPath $SettingsFile) -or (Test-IsUncPath $PosFile)) {
    if ($mutex) { try { $mutex.ReleaseMutex() } catch {}; try { $mutex.Dispose() } catch {} }
    exit 0
}

function Read-JsonSafe([string]$path) {
    if ([string]::IsNullOrWhiteSpace($path) -or $path.IndexOf([char]0) -ge 0 -or (Test-IsUncPath $path)) { return $null }
    try {
        $fi = [IO.FileInfo]::new($path)
        if (-not $fi.Exists -or (($fi.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) -or $fi.Length -gt 2097152) { return $null }
        if ($fi.Directory -and (($fi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $null }
        $raw = [IO.File]::ReadAllText($path, [Text.Encoding]::UTF8)
        if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
        return $script:js.DeserializeObject($raw)
    } catch { return $null }
}

$script:ensuredDir = ''
function Write-JsonAtomic([string]$path, $obj) {
    if ([string]::IsNullOrWhiteSpace($path) -or $path.IndexOf([char]0) -ge 0 -or (Test-IsUncPath $path)) { return $false }
    $ok = $false
    $tmp = $null
    try {
        $txt = $script:js.Serialize($obj)
        if ($script:utf8NoBom.GetByteCount($txt) -gt 2097152) { return $false }
        $dir = [IO.Path]::GetDirectoryName($path)
        if ($dir) {
            if ([IO.Directory]::Exists($dir) -and (([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $false }
            if ($dir -ne $script:ensuredDir -or -not [IO.Directory]::Exists($dir)) {
                if (-not [IO.Directory]::Exists($dir)) { [IO.Directory]::CreateDirectory($dir) | Out-Null }
                if (([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { return $false }
                $script:ensuredDir = $dir
            }
        }
        if ([IO.File]::Exists($path) -and (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $false }
        $tmp = "$path.$PID.$([Guid]::NewGuid().ToString('N').Substring(0, 12)).tmp"
        if ([IO.File]::Exists($tmp) -and (([IO.File]::GetAttributes($tmp) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $false }
        [IO.File]::WriteAllText($tmp, $txt, $script:utf8NoBom)
        if ([IO.File]::Exists($path)) {
            $replaced = $false
            for ($att = 0; $att -lt 3; $att++) {
                try {
                    [IO.File]::Replace($tmp, $path, $null)
                    $tmp = $null
                    $replaced = $true
                    break
                } catch {
                    if ($att -lt 2) { [Threading.Thread]::Sleep(20 * ($att + 1)) }
                }
            }
            if (-not $replaced) {
                if ([IO.File]::Exists($path) -and (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $false }
                [IO.File]::WriteAllText($path, $txt, $script:utf8NoBom)
            }
        } else {
            try {
                [IO.File]::Move($tmp, $path)
                $tmp = $null
            } catch {
                if ([IO.File]::Exists($path) -and (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $false }
                try { [IO.File]::Replace($tmp, $path, $null); $tmp = $null } catch { [IO.File]::WriteAllText($path, $txt, $script:utf8NoBom) }
            }
        }
        $ok = $true
    } catch {} finally {
        if ($tmp -and [IO.File]::Exists($tmp)) { try { [IO.File]::Delete($tmp) } catch {} }
    }
    return $ok
}

function Wake-SyncTimer {
    $script:idleTicks = 0
    if ($syncTimer -and $syncTimer.Interval -ne $script:tsFast) {
        $syncTimer.Interval = $script:tsFast
    }
    if ($script:xunerAnimTimer -and $script:xunerAnimTimer.Interval -ne $script:tsXunerFast) {
        $script:xunerAnimTimer.Interval = $script:tsXunerFast
    }
    if ($script:actionAnimTimer -and $script:actionAnimTimer.Interval -ne $script:tsActionFast) {
        $script:actionAnimTimer.Interval = $script:tsActionFast
    }
}

function Patch-Settings([hashtable]$patch) {
    try {
        $cur = $null
        for ($att = 0; $att -lt 3; $att++) {
            $cur = Read-JsonSafe $SettingsFile
            if ($null -ne $cur -and ($cur -is [System.Collections.IDictionary])) { break }
            if (-not [IO.File]::Exists($SettingsFile)) { break }
            if ($att -lt 2) { [Threading.Thread]::Sleep(20 * ($att + 1)) }
        }
        $hadFile = ($null -ne $cur -and ($cur -is [System.Collections.IDictionary]))
        if (-not $hadFile) {
            if ([IO.File]::Exists($SettingsFile)) { return }
            $cur = New-Object 'System.Collections.Generic.Dictionary[string,object]'
        }
        $diff = $false
        foreach ($k in $patch.Keys) {
            if (-not $cur.ContainsKey($k) -or $cur[$k] -ne $patch[$k]) { $cur[$k] = $patch[$k]; $diff = $true }
        }
        if (-not $diff -and ($hadFile -or [IO.File]::Exists($SettingsFile))) { return }
        $null = Write-JsonAtomic $SettingsFile $cur
        Wake-SyncTimer
    } catch {}
}

# Pre-allocate & freeze tone brushes once (zero per-bubble allocation)
$bc = New-Object Windows.Media.BrushConverter
function New-FrozenBrush([string]$hex) {
    $b = $bc.ConvertFromString($hex)
    $b.Freeze()
    return $b
}
$script:accentPalettes = @{
    blue    = @{ border = (New-FrozenBrush '#FF388BFD'); tag = (New-FrozenBrush '#FF6CB6FF'); dot = (New-FrozenBrush '#FF4FD18B') }
    violet  = @{ border = (New-FrozenBrush '#FF8B5CF6'); tag = (New-FrozenBrush '#FFB499FF'); dot = (New-FrozenBrush '#FF4FD18B') }
    emerald = @{ border = (New-FrozenBrush '#FF10B981'); tag = (New-FrozenBrush '#FF5EEAD4'); dot = (New-FrozenBrush '#FF34D399') }
    amber   = @{ border = (New-FrozenBrush '#FFE5991B'); tag = (New-FrozenBrush '#FFF6C453'); dot = (New-FrozenBrush '#FF4FD18B') }
    rose    = @{ border = (New-FrozenBrush '#FFF43F5E'); tag = (New-FrozenBrush '#FFFB7185'); dot = (New-FrozenBrush '#FF4FD18B') }
}
$script:toneBrushes = @{
    normal = $script:accentPalettes['blue']
    warn   = @{ border = (New-FrozenBrush '#FFE5A93C'); tag = (New-FrozenBrush '#FFE5A93C'); dot = (New-FrozenBrush '#FFE5A93C') }
    error  = @{ border = (New-FrozenBrush '#FFF06A72'); tag = (New-FrozenBrush '#FFF06A72'); dot = (New-FrozenBrush '#FFF06A72') }
}

# Lazy on-demand PNG BitmapImage cache (frozen for thread-safety & minimal startup RAM/IO)
$script:sprites = @{}
$script:pngDir = [IO.Path]::Combine($AssetsDir, 'png')
function Load-FrozenBitmap([string]$fp) {
    if ([string]::IsNullOrWhiteSpace($fp) -or (Test-IsUncPath $fp)) { return $null }
    try {
        $fi = [IO.FileInfo]::new($fp)
        if (-not $fi.Exists -or (($fi.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) -or $fi.Length -gt 10485760) { return $null }
        if ($fi.Directory -and (($fi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $null }
        $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
        $bmp.BeginInit()
        $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
        $bmp.DecodePixelWidth = 320
        $bmp.UriSource = New-Object Uri($fp, [UriKind]::Absolute)
        $bmp.EndInit()
        $bmp.Freeze()
        return $bmp
    } catch { return $null }
}
function Get-PetSprite([string]$key) {
    $cached = $script:sprites[$key]
    if ($null -ne $cached) { return $cached }
    if ($script:sprites.ContainsKey($key)) { return $null }
    $bmp = Load-FrozenBitmap ([IO.Path]::Combine($script:pngDir, "$key.png"))
    $script:sprites[$key] = $bmp
    return $bmp
}
$script:xunerFrames = $null
$script:xunerFramesLoaded = $false
$script:xunerFrameIdx = 0
function Get-XunerFrames {
    if ($script:xunerFramesLoaded) { return $script:xunerFrames }
    $script:xunerFramesLoaded = $true
    $fp = [IO.Path]::Combine($script:pngDir, 'xuner-strip.png')
    if (Test-IsUncPath $fp) { return $null }
    try {
        $xfi = [IO.FileInfo]::new($fp)
        if (-not $xfi.Exists -or (($xfi.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) -or $xfi.Length -gt 10485760) { return $null }
        if ($xfi.Directory -and (($xfi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $null }
        $strip = New-Object System.Windows.Media.Imaging.BitmapImage
        $strip.BeginInit()
        $strip.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
        $strip.UriSource = New-Object Uri($fp, [UriKind]::Absolute)
        $strip.EndInit()
        $strip.Freeze()
        $fw = [int]([Math]::Floor($strip.PixelWidth / 6))
        $fh = [int]$strip.PixelHeight
        if ($fw -le 0 -or $fh -le 0 -or $strip.PixelWidth -gt 8192 -or $strip.PixelHeight -gt 4096) { return $null }
        $frames = New-Object 'System.Windows.Media.Imaging.CroppedBitmap[]' 6
        for ($i = 0; $i -lt 6; $i++) {
            $rect = New-Object System.Windows.Int32Rect(($i * $fw), 0, $fw, $fh)
            $cb = New-Object System.Windows.Media.Imaging.CroppedBitmap($strip, $rect)
            $cb.Freeze()
            $frames[$i] = $cb
        }
        $script:xunerFrames = $frames
        return $frames
    } catch { return $null }
}
$script:actionFramesMap = @{}
$script:actionFrameIdx = 0
$script:actionFrameTheme = ''
$script:happyUntilUtc = [DateTime]::MinValue
function Get-ActionFrames([string]$themeKey) {
    if ([string]::IsNullOrWhiteSpace($themeKey) -or $themeKey -eq 'custom') { return $null }
    if ($script:actionFramesMap.ContainsKey($themeKey)) { return $script:actionFramesMap[$themeKey] }
    $fp = [IO.Path]::Combine($script:pngDir, "$themeKey-action-strip.png")
    if (Test-IsUncPath $fp) { $script:actionFramesMap[$themeKey] = $null; return $null }
    try {
        $afi = [IO.FileInfo]::new($fp)
        if (-not $afi.Exists -or (($afi.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) -or $afi.Length -gt 10485760) { $script:actionFramesMap[$themeKey] = $null; return $null }
        if ($afi.Directory -and (($afi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { $script:actionFramesMap[$themeKey] = $null; return $null }
        $strip = New-Object System.Windows.Media.Imaging.BitmapImage
        $strip.BeginInit()
        $strip.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
        $strip.UriSource = New-Object Uri($fp, [UriKind]::Absolute)
        $strip.EndInit()
        $strip.Freeze()
        $fw = [int]([Math]::Floor($strip.PixelWidth / 16))
        $fh = [int]$strip.PixelHeight
        if ($fw -le 0 -or $fh -le 0 -or $strip.PixelWidth -gt 8192 -or $strip.PixelHeight -gt 4096) { $script:actionFramesMap[$themeKey] = $null; return $null }
        $frames = New-Object 'System.Windows.Media.Imaging.CroppedBitmap[]' 16
        for ($i = 0; $i -lt 16; $i++) {
            $rect = New-Object System.Windows.Int32Rect(($i * $fw), 0, $fw, $fh)
            $cb = New-Object System.Windows.Media.Imaging.CroppedBitmap($strip, $rect)
            $cb.Freeze()
            $frames[$i] = $cb
        }
        $script:actionFramesMap[$themeKey] = $frames
        return $frames
    } catch {
        $script:actionFramesMap[$themeKey] = $null
        return $null
    }
}

# Lazy on-demand SoundPlayer + WPF MediaPlayer cache (supports custom WAV, MP3 & M4A parity)
$script:sounds = @{}
$script:mediaPlayers = @{}
$script:customSndDir = [IO.Path]::Combine([IO.Path]::GetDirectoryName($StateFile), 'mascot')
$script:customSkinPath = [IO.Path]::Combine($script:customSndDir, 'custom-idle.png')
function Get-CustomSprite {
    $cached = $script:sprites['custom-idle']
    if ($null -ne $cached) { return $cached }
    if ($script:sprites.ContainsKey('custom-idle')) { return $null }
    $bmp = Load-FrozenBitmap $script:customSkinPath
    $script:sprites['custom-idle'] = $bmp
    return $bmp
}
$script:customWavPaths = @{ press = [IO.Path]::Combine($script:customSndDir, 'custom-press.wav'); release = [IO.Path]::Combine($script:customSndDir, 'custom-release.wav'); done = [IO.Path]::Combine($script:customSndDir, 'custom-done.wav') }
$script:customMediaPaths = @{
    press   = @([IO.Path]::Combine($script:customSndDir, 'custom-press.mp3'), [IO.Path]::Combine($script:customSndDir, 'custom-press.m4a'), [IO.Path]::Combine($script:customSndDir, 'custom-press.ogg'))
    release = @([IO.Path]::Combine($script:customSndDir, 'custom-release.mp3'), [IO.Path]::Combine($script:customSndDir, 'custom-release.m4a'), [IO.Path]::Combine($script:customSndDir, 'custom-release.ogg'))
    done    = @([IO.Path]::Combine($script:customSndDir, 'custom-done.mp3'), [IO.Path]::Combine($script:customSndDir, 'custom-done.m4a'), [IO.Path]::Combine($script:customSndDir, 'custom-done.ogg'))
}
$script:customSndMtime = @{}
$script:customMediaSig = @{}
$script:customMissUtc = @{}
$script:lastSoundVer = 0
$script:lastSkinVer = ''
function Play-Snd([string]$name) {
    if ($script:soundEnabled -eq $false) { return }
    if ($name -eq 'press' -or $name -eq 'release' -or $name -eq 'done') {
        $missAt = $script:customMissUtc[$name]
        $missElapsed = if ($null -ne $missAt) { ([DateTime]::UtcNow - $missAt).TotalSeconds } else { 999.0 }
        $skipCustomProbe = ($null -ne $missAt) -and ($missElapsed -ge 0) -and ($missElapsed -lt 2.0)
        if (-not $skipCustomProbe -and [IO.Directory]::Exists($script:customSndDir) -and (([IO.File]::GetAttributes($script:customSndDir) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { $skipCustomProbe = $true }
        if (-not $skipCustomProbe) {
        $ckey = "custom-$name"
        $cfp = $script:customWavPaths[$name]
        if (Test-IsUncPath $cfp) { return }
        $cmt = [IO.File]::GetLastWriteTimeUtc($cfp)
        if ($cmt.Year -gt 1601 -and (([IO.File]::GetAttributes($cfp) -band [IO.FileAttributes]::ReparsePoint) -eq 0) -and ([IO.FileInfo]::new($cfp)).Length -le 10485760) {
            $script:customMissUtc.Remove($name)
            if ($script:mediaPlayers.ContainsKey($ckey)) {
                try { $script:mediaPlayers[$ckey].Close() } catch {}
                $script:mediaPlayers.Remove($ckey)
                $script:customMediaSig.Remove($ckey)
            }
            if (-not $script:sounds.ContainsKey($ckey) -or $script:customSndMtime[$ckey] -ne $cmt) {
                if ($script:sounds.ContainsKey($ckey) -and $script:sounds[$ckey]) { try { $script:sounds[$ckey].Dispose() } catch {} }
                $csp = $null
                try {
                    $csp = New-Object System.Media.SoundPlayer($cfp)
                    $csp.Load()
                    $script:sounds[$ckey] = $csp
                    $script:customSndMtime[$ckey] = $cmt
                } catch {
                    if ($csp) { try { $csp.Dispose() } catch {} }
                    $script:sounds.Remove($ckey)
                    $script:customSndMtime.Remove($ckey)
                }
            }
            if ($script:sounds.ContainsKey($ckey) -and $script:sounds[$ckey]) {
                try { $script:sounds[$ckey].Play() } catch {}
                return
            }
        } else {
            if ($script:sounds.ContainsKey($ckey)) {
                if ($script:sounds[$ckey]) { try { $script:sounds[$ckey].Dispose() } catch {} }
                $script:sounds.Remove($ckey)
                $script:customSndMtime.Remove($ckey)
            }
            $mfp = $null; $mmt = $null
            foreach ($cand in $script:customMediaPaths[$name]) {
                if (Test-IsUncPath $cand) { continue }
                $t = [IO.File]::GetLastWriteTimeUtc($cand)
                if ($t.Year -gt 1601 -and (([IO.File]::GetAttributes($cand) -band [IO.FileAttributes]::ReparsePoint) -eq 0) -and ([IO.FileInfo]::new($cand)).Length -le 10485760) { $mfp = $cand; $mmt = $t; break }
            }
            if ($mfp) {
                $script:customMissUtc.Remove($name)
                $sig = "$mfp|$($mmt.Ticks)"
                if (-not $script:mediaPlayers.ContainsKey($ckey) -or $script:customMediaSig[$ckey] -ne $sig) {
                    if ($script:mediaPlayers.ContainsKey($ckey)) { try { $script:mediaPlayers[$ckey].Close() } catch {} }
                    try {
                        $mp = New-Object System.Windows.Media.MediaPlayer
                        $mp.Open((New-Object Uri($mfp, [UriKind]::Absolute)))
                        $script:mediaPlayers[$ckey] = $mp
                        $script:customMediaSig[$ckey] = $sig
                    } catch {
                        $script:mediaPlayers.Remove($ckey)
                        $script:customMediaSig.Remove($ckey)
                    }
                }
                if ($script:mediaPlayers.ContainsKey($ckey)) {
                    try {
                        $mp = $script:mediaPlayers[$ckey]
                        $mp.Position = [TimeSpan]::Zero
                        $mp.Play()
                        return
                    } catch {}
                }
            } else {
                $script:customMissUtc[$name] = [DateTime]::UtcNow
                if ($script:mediaPlayers.ContainsKey($ckey)) {
                    try { $script:mediaPlayers[$ckey].Close() } catch {}
                    $script:mediaPlayers.Remove($ckey)
                    $script:customMediaSig.Remove($ckey)
                }
            }
        }
        }
    }
    if ($name -eq 'done') { $name = 'tap' }
    if ($script:soundPreset -eq 'knock') {
        if ($name -eq 'release') { return }
        $name = 'knock'
    }
    if (-not $script:sounds.ContainsKey($name)) {
        $fp = [IO.Path]::Combine($AssetsDir, "$name.wav")
        $sp = $null
        $sfi = [IO.FileInfo]::new($fp)
        if ($sfi.Exists -and (($sfi.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) -and (-not $sfi.Directory -or (($sfi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0)) -and $sfi.Length -le 10485760) {
            try {
                $sp = New-Object System.Media.SoundPlayer($fp)
                $sp.Load()
            } catch {
                if ($sp) { try { $sp.Dispose() } catch {} }
                return
            }
        }
        $script:sounds[$name] = $sp
    }
    $sp = $script:sounds[$name]
    if ($sp) { try { $sp.Play() } catch {} }
}

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="哈基米貓貓掛件"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Opacity="0"
        Topmost="True"
        ShowInTaskbar="False"
        ShowActivated="False"
        ResizeMode="NoResize"
        SizeToContent="WidthAndHeight"
        SnapsToDevicePixels="True"
        UseLayoutRounding="True"
        TextOptions.TextFormattingMode="Display">
  <StackPanel Orientation="Vertical" HorizontalAlignment="Center" Margin="6">
    <StackPanel x:Name="BubbleWrap" Visibility="Collapsed" HorizontalAlignment="Center" Margin="0,0,0,2" Cursor="Hand">
      <Border x:Name="BubbleBox" MaxWidth="256" CornerRadius="12" Padding="11,8"
              Background="#F0181A22" BorderBrush="#FF388BFD" BorderThickness="1.5" ToolTip="左鍵切換下一則 · 右鍵／Esc 立即收合" RenderOptions.ClearTypeHint="Enabled">
        <Border.Effect>
          <DropShadowEffect BlurRadius="14" ShadowDepth="2" Opacity="0.38" Color="#000000" RenderingBias="Performance"/>
        </Border.Effect>
        <StackPanel>
          <DockPanel Margin="0,0,0,4">
            <TextBlock x:Name="BubbleTag" Text="額度快報" FontFamily="Microsoft JhengHei UI"
                       FontSize="10.5" FontWeight="Bold" Foreground="#FF6CB6FF" DockPanel.Dock="Left"/>
            <TextBlock x:Name="BubbleName" Text="星光貓貓" FontFamily="Microsoft JhengHei UI"
                       FontSize="10" Foreground="#FF9EA3AE" HorizontalAlignment="Right"/>
          </DockPanel>
          <TextBlock x:Name="BubbleText" Text="點我查看額度或聽我說句話喵～"
                     FontFamily="Microsoft JhengHei UI" FontSize="12" Foreground="#FFF2F4F8"
                     TextWrapping="Wrap" LineHeight="17.5"/>
        </StackPanel>
      </Border>
      <Polygon x:Name="BubbleTail" Points="0,0 12,0 6,7" HorizontalAlignment="Center" Margin="0,-1,0,0"
               Fill="#F0181A22" Stroke="#FF388BFD" StrokeThickness="1.2"/>
    </StackPanel>

    <Grid HorizontalAlignment="Center" Cursor="Hand" x:Name="CatHitBox">
      <Image x:Name="CatImg" Width="116" Height="116" Stretch="Uniform"
             RenderOptions.BitmapScalingMode="HighQuality" RenderTransformOrigin="0.5,0.88">
        <Image.RenderTransform>
          <TransformGroup>
            <ScaleTransform x:Name="CatTransform" ScaleX="1" ScaleY="1"/>
            <RotateTransform x:Name="CatRotate" Angle="0"/>
            <TranslateTransform x:Name="CatTranslate" X="0" Y="0"/>
          </TransformGroup>
        </Image.RenderTransform>
      </Image>
      <Border x:Name="WorkBadge" Visibility="Collapsed" HorizontalAlignment="Right" VerticalAlignment="Top"
              Margin="0,3,3,0" CornerRadius="9" Padding="6,2" Background="#F0181A22"
              BorderBrush="#FF388BFD" BorderThickness="1" RenderOptions.ClearTypeHint="Enabled">
        <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
          <Ellipse x:Name="WorkDot" Width="5.5" Height="5.5" Fill="#FF4FD18B" Margin="0,0,4,0"/>
          <TextBlock x:Name="WorkText" Text="幹活中…" FontFamily="Microsoft JhengHei UI" FontSize="10" FontWeight="SemiBold" Foreground="#FF6CB6FF"/>
        </StackPanel>
      </Border>
    </Grid>

    <Border x:Name="MiniBadge" Visibility="Collapsed" HorizontalAlignment="Center" Margin="0,2,0,0"
            CornerRadius="9" Padding="8,2.5" Background="#EB181A22" BorderBrush="#66388BFD" BorderThickness="1" Cursor="Hand" ToolTip="單擊切換播報 · 雙擊複製狀態 · 中鍵喚回視窗 · 右鍵選單" RenderOptions.ClearTypeHint="Enabled">
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
        <Ellipse x:Name="MiniDot" Width="5.5" Height="5.5" Fill="#FF4FD18B" Margin="0,0,5,0"/>
        <TextBlock x:Name="MiniText" Text="" FontFamily="Microsoft JhengHei UI" FontSize="10.5" FontWeight="SemiBold" Foreground="#FFE6EAF2"/>
      </StackPanel>
    </Border>

    <Border x:Name="ComposerBox" Visibility="Collapsed" Width="248" HorizontalAlignment="Center" Margin="0,4,0,0"
            CornerRadius="14" Padding="10,6,6,6" Background="#F4181A22" BorderBrush="#AA388BFD" BorderThickness="1.2"
            RenderOptions.ClearTypeHint="Enabled">
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="Auto"/>
          <ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <Grid Grid.Column="0" VerticalAlignment="Center" Margin="0,0,4,0">
          <TextBlock x:Name="ComposerHint" Text="輸入訊息開新對話（Enter 送出）" FontFamily="Microsoft JhengHei UI"
                     FontSize="11.5" Foreground="#FF8C92A4" VerticalAlignment="Center" Margin="2,0,0,0" IsHitTestVisible="False"/>
          <TextBox x:Name="ComposerInput" MinHeight="22" MaxHeight="76" MaxLength="4000" AcceptsReturn="True" TextWrapping="Wrap"
                   VerticalScrollBarVisibility="Auto" VerticalContentAlignment="Center"
                   Background="Transparent" BorderThickness="0" Foreground="#FFF2F4F8" CaretBrush="#FF6CB6FF"
                   FontFamily="Microsoft JhengHei UI" FontSize="11.5" Padding="0,1"/>
        </Grid>
        <Button x:Name="ComposerModel" Grid.Column="1" Content="Flash" Height="24" Padding="7,0" Margin="0,0,4,0" VerticalAlignment="Bottom"
                Cursor="Hand" FontFamily="Microsoft JhengHei UI" FontSize="10.5" FontWeight="SemiBold"
                Foreground="#FFC6D0E8" Background="#26FFFFFF" ToolTip="點擊切換新對話模型（Flash / Pro / Sonnet / Opus）">
          <Button.Template>
            <ControlTemplate TargetType="Button">
              <Border Name="ModelBg" Background="{TemplateBinding Background}" Padding="{TemplateBinding Padding}" CornerRadius="10">
                <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
              </Border>
              <ControlTemplate.Triggers>
                <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="ModelBg" Property="Background" Value="#3DFFFFFF"/></Trigger>
                <Trigger Property="IsPressed" Value="True"><Setter TargetName="ModelBg" Property="Opacity" Value="0.78"/></Trigger>
              </ControlTemplate.Triggers>
            </ControlTemplate>
          </Button.Template>
        </Button>
        <Button x:Name="ComposerSend" Grid.Column="2" Content="送出" MinWidth="44" Height="24" Padding="10,0" VerticalAlignment="Bottom"
                Cursor="Hand" FontFamily="Microsoft JhengHei UI" FontSize="11" FontWeight="SemiBold"
                Foreground="#FFFFFFFF" Background="#FF388BFD" ToolTip="送出新對話（Enter / Ctrl+Enter）">
          <Button.Template>
            <ControlTemplate TargetType="Button">
              <Border Name="SendBg" Background="{TemplateBinding Background}" Padding="{TemplateBinding Padding}" CornerRadius="12">
                <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
              </Border>
              <ControlTemplate.Triggers>
                <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="SendBg" Property="Opacity" Value="0.86"/></Trigger>
                <Trigger Property="IsPressed" Value="True"><Setter TargetName="SendBg" Property="Opacity" Value="0.72"/></Trigger>
                <Trigger Property="IsEnabled" Value="False"><Setter TargetName="SendBg" Property="Background" Value="#FF454C59"/><Setter TargetName="SendBg" Property="Opacity" Value="0.72"/></Trigger>
              </ControlTemplate.Triggers>
            </ControlTemplate>
          </Button.Template>
        </Button>
      </Grid>
    </Border>
  </StackPanel>
</Window>
'@

$reader = New-Object System.Xml.XmlNodeReader($xaml)
try { $win = [Windows.Markup.XamlReader]::Load($reader) } finally { $reader.Dispose() }
$bubbleWrap = $win.FindName('BubbleWrap')
$bubbleBox  = $win.FindName('BubbleBox')
$bubbleTail = $win.FindName('BubbleTail')
$bubbleTag  = $win.FindName('BubbleTag')
$bubbleName = $win.FindName('BubbleName')
$bubbleText = $win.FindName('BubbleText')
$catHitBox  = $win.FindName('CatHitBox')
$catImg     = $win.FindName('CatImg')
$catTrans   = $win.FindName('CatTransform')
$catRot     = $win.FindName('CatRotate')
$catMove    = $win.FindName('CatTranslate')
$workBadge  = $win.FindName('WorkBadge')
$workDot    = $win.FindName('WorkDot')
$workText   = $win.FindName('WorkText')
$miniBadge  = $win.FindName('MiniBadge')
$miniDot    = $win.FindName('MiniDot')
$miniText      = $win.FindName('MiniText')
$composerBox   = $win.FindName('ComposerBox')
$composerInput = $win.FindName('ComposerInput')
$composerHint  = $win.FindName('ComposerHint')
$composerModel = $win.FindName('ComposerModel')
$composerSend  = $win.FindName('ComposerSend')

$script:theme = 'gemini'
$script:themePref = 'auto'
$script:accentColor = 'blue'
$script:chatModelIdx = 0
$script:chatModels = @('flash', 'pro', 'sonnet', 'opus')
$script:chatModelLabels = @('Flash', 'Pro', 'Sonnet', 'Opus')
$script:lastBubbleTone = 'normal'
$script:scalePct = 100
$script:opacityPct = 100
$script:topmost = $true
$script:showBadge = $true
$script:dnd = $false
function Test-FullscreenBusy {
    try { return ('AgyPetNative' -as [type]) -and [AgyPetNative]::IsFullscreenBusy() } catch { return $false }
}
$script:locked = $false
$script:lateNightRemind = $true
$script:workCompanion = $true
$script:lastHourChecked = [DateTime]::Now.Hour
$script:hourCheckTick = 0
$script:miniSkipNextUp = $false
$script:idleTicks = 0
$script:isHovered = $false
$script:soundEnabled = $true
$script:soundPreset = 'duck'
$script:persona = 'catgirl'
$script:working = $false
$script:turnState = 'idle'
$script:projectId = ''
$script:chatBusy = $false
$script:chatSentUtc = [DateTime]::MinValue
$script:lastChatResultId = ''
$script:lastErrorLine    = ''
$script:lastFlowActive   = 0
$script:stateBrushes = @{
    queued      = New-FrozenBrush '#FFE8A43A'
    thinking    = New-FrozenBrush '#FF8B9DFF'
    streaming   = New-FrozenBrush '#FF4FD18B'
    running     = New-FrozenBrush '#FF4FD18B'
    waiting     = New-FrozenBrush '#FFE8A43A'
    failed      = New-FrozenBrush '#FFE06C75'
    interrupted = New-FrozenBrush '#FF98A0B8'
}
$script:turnStateLabels = @{
    queued      = '排隊中…'
    thinking    = '思考中…'
    streaming   = '輸出中…'
    running     = '幹活中…'
    waiting     = '等待中…'
    failed      = '出錯了'
    interrupted = '已中斷'
}
$script:workStartUtc = [DateTime]::MinValue
$script:breatheActive = $false
$script:pressed = $false
$script:lowQuota = $false
$script:autoExpr = $true
$script:xunerAnim = $true
$script:isDragging = $false
$script:topClampShift = 0.0
$script:leftClampShift = 0.0
$script:composerShiftX = 0.0
$script:composerShiftY = 0.0
$script:composerToggling = $false
$script:lastComposerH = 0.0
$script:bubbleMode = 0
$script:quoteIdx = 0
$script:lastQuoteIdx = -1
$script:lastStateMtime = [DateTime]::MinValue
$script:lastAlertId = ''
$script:lastResetPosId = ''
$script:lastSavedPosSig = ''
$script:lastSpriteKey = ''
$script:state = @{}

$themeLabels = @{ gemini = '星光貓貓'; hydrogen = 'Hydrogen 貓貓'; carbon = 'Carbon 貓貓'; argon = 'Argon 貓貓'; claude = 'Claude 娘'; xuner = '薰兒（梵醺兒）'; custom = '自訂皮膚' }

# Native WPF smooth breathing DoubleAnimation (24 FPS frozen: ~60% less layered-window compositing)
$script:animX = New-Object Windows.Media.Animation.DoubleAnimation(1.0, 1.035, [Windows.Duration]::new([TimeSpan]::FromMilliseconds(1100)))
$script:animX.AutoReverse = $true
$script:animX.RepeatBehavior = [Windows.Media.Animation.RepeatBehavior]::Forever
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:animX, 24)
$script:animX.Freeze()
$script:animY = New-Object Windows.Media.Animation.DoubleAnimation(1.0, 0.97, [Windows.Duration]::new([TimeSpan]::FromMilliseconds(1100)))
$script:animY.AutoReverse = $true
$script:animY.RepeatBehavior = [Windows.Media.Animation.RepeatBehavior]::Forever
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:animY, 24)
$script:animY.Freeze()

# High-FPS 60 FPS native WPF active-action motion curves (bounce / happy cheer / doze / dizzy)
$script:bounceY = New-Object Windows.Media.Animation.DoubleAnimationUsingKeyFrames
$null = $script:bounceY.KeyFrames.Add((New-Object Windows.Media.Animation.EasingDoubleKeyFrame(2.5, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(95)))))
$null = $script:bounceY.KeyFrames.Add((New-Object Windows.Media.Animation.EasingDoubleKeyFrame(-8.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(220)))))
$null = $script:bounceY.KeyFrames.Add((New-Object Windows.Media.Animation.EasingDoubleKeyFrame(0.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(390)))))
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:bounceY, 60)
$script:bounceY.Freeze()
$script:bounceRot = New-Object Windows.Media.Animation.DoubleAnimationUsingKeyFrames
$null = $script:bounceRot.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(-3.5, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(110)))))
$null = $script:bounceRot.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(3.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(240)))))
$null = $script:bounceRot.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(0.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(390)))))
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:bounceRot, 60)
$script:bounceRot.Freeze()
$script:happyY = New-Object Windows.Media.Animation.DoubleAnimationUsingKeyFrames
$null = $script:happyY.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(-10.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(160)))))
$null = $script:happyY.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(0.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(320)))))
$null = $script:happyY.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(-7.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(470)))))
$null = $script:happyY.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(0.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(640)))))
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:happyY, 60)
$script:happyY.Freeze()
$script:happyRot = New-Object Windows.Media.Animation.DoubleAnimationUsingKeyFrames
$null = $script:happyRot.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(-5.5, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(160)))))
$null = $script:happyRot.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(5.5, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(320)))))
$null = $script:happyRot.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(-3.5, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(470)))))
$null = $script:happyRot.KeyFrames.Add((New-Object Windows.Media.Animation.LinearDoubleKeyFrame(0.0, [Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds(640)))))
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:happyRot, 60)
$script:happyRot.Freeze()
$script:dozeRot = New-Object Windows.Media.Animation.DoubleAnimation(-1.8, 2.4, [Windows.Duration]::new([TimeSpan]::FromMilliseconds(1700)))
$script:dozeRot.AutoReverse = $true
$script:dozeRot.RepeatBehavior = [Windows.Media.Animation.RepeatBehavior]::Forever
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:dozeRot, 30)
$script:dozeRot.Freeze()
$script:dizzyRot = New-Object Windows.Media.Animation.DoubleAnimation(-2.4, 2.4, [Windows.Duration]::new([TimeSpan]::FromMilliseconds(1300)))
$script:dizzyRot.AutoReverse = $true
$script:dizzyRot.RepeatBehavior = [Windows.Media.Animation.RepeatBehavior]::Forever
[Windows.Media.Animation.Timeline]::SetDesiredFrameRate($script:dizzyRot, 30)
$script:dizzyRot.Freeze()
$script:poseMotionMode = ''
function Start-PetBounce {
    if (-not [System.Windows.SystemParameters]::ClientAreaAnimation -or $win.Visibility -ne 'Visible') { return }
    if ($catMove) { $catMove.BeginAnimation([Windows.Media.TranslateTransform]::YProperty, $script:bounceY) }
    if ($catRot -and [string]::IsNullOrEmpty($script:poseMotionMode)) { $catRot.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $script:bounceRot) }
}
$script:happyResetTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:happyResetTimer.Add_Tick({
    $script:happyResetTimer.Stop()
    if ([DateTime]::UtcNow -ge $script:happyUntilUtc) { Update-CatVisual }
})
function Start-PetHappy([int]$ms = 2600) {
    $safeMs = [Math]::Max(400, [Math]::Min(10000, $ms))
    $script:happyUntilUtc = [DateTime]::UtcNow.AddMilliseconds($safeMs)
    Update-CatVisual
    $script:happyResetTimer.Stop()
    $script:happyResetTimer.Interval = [TimeSpan]::FromMilliseconds($safeMs + 60)
    if ($win.Visibility -eq 'Visible') { $script:happyResetTimer.Start() }
    if ([System.Windows.SystemParameters]::ClientAreaAnimation -and $win.Visibility -eq 'Visible') {
        if ($catMove) { $catMove.BeginAnimation([Windows.Media.TranslateTransform]::YProperty, $script:happyY) }
        if ($catRot) { $catRot.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $script:happyRot) }
    }
}
function Set-PoseMotion([string]$mode) {
    if ($mode -and -not [System.Windows.SystemParameters]::ClientAreaAnimation) { $mode = '' }
    if ($mode -eq $script:poseMotionMode) { return }
    $script:poseMotionMode = $mode
    if (-not $catRot) { return }
    if ($mode -eq 'doze') {
        $catRot.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $script:dozeRot)
    } elseif ($mode -eq 'low') {
        $catRot.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $script:dizzyRot)
    } else {
        $catRot.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $null)
        $catRot.Angle = 0.0
    }
}

function Set-Breathing([bool]$active) {
    if ($active -and -not [System.Windows.SystemParameters]::ClientAreaAnimation) { $active = $false }
    if ($active -eq $script:breatheActive) { return }
    $script:breatheActive = $active
    if ($active) {
        $catTrans.BeginAnimation([Windows.Media.ScaleTransform]::ScaleXProperty, $script:animX)
        $catTrans.BeginAnimation([Windows.Media.ScaleTransform]::ScaleYProperty, $script:animY)
    } else {
        $catTrans.BeginAnimation([Windows.Media.ScaleTransform]::ScaleXProperty, $null)
        $catTrans.BeginAnimation([Windows.Media.ScaleTransform]::ScaleYProperty, $null)
        $catTrans.ScaleX = 1.0
        $catTrans.ScaleY = 1.0
    }
}

$script:actionAnimTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:actionAnimTimer.Interval = $script:tsActionFast
$script:actionAnimTimer.Add_Tick({
    if ($script:pressed -or $win.Visibility -ne 'Visible' -or -not $script:lastSpriteKey.EndsWith('-action-strip')) {
        $script:actionAnimTimer.Stop()
        return
    }
    $frames = $script:actionFramesMap[$script:actionFrameTheme]
    if ($frames -and $frames.Count -eq 16) {
        $script:actionFrameIdx = ($script:actionFrameIdx + 1) % 16
        $catImg.Source = $frames[$script:actionFrameIdx]
    }
})

$script:xunerAnimTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:xunerAnimTimer.Interval = $script:tsXunerFast
$script:xunerAnimTimer.Add_Tick({
    if ($script:theme -ne 'xuner' -or $script:pressed -or $script:lastSpriteKey -ne 'xuner-strip' -or $win.Visibility -ne 'Visible') {
        $script:xunerAnimTimer.Stop()
        return
    }
    $frames = $script:xunerFrames
    if ($frames -and $frames.Count -eq 6) {
        $script:xunerFrameIdx = ($script:xunerFrameIdx + 1) % 6
        $catImg.Source = $frames[$script:xunerFrameIdx]
    }
})
$script:lastBubbleName = ''
$script:lastTip = ''
$script:lastCatOp = -1.0
$script:lastBadgeOp = -1.0
function Update-CatVisual {
    $isSleepy = $false
    if ((-not $script:working) -and $script:lateNightRemind) {
        $isSleepy = ($script:lastHourChecked -ge 23 -or $script:lastHourChecked -lt 5)
    }
    $isHappy = ($script:autoExpr -and [DateTime]::UtcNow -lt $script:happyUntilUtc)
    $pose = if ($script:pressed) { 'pressed' } elseif ($isHappy) { 'happy' } elseif ($script:autoExpr -and $script:lowQuota) { 'low' } elseif ($script:autoExpr -and $isSleepy) { 'doze' } else { 'idle' }
    if ($pose -eq 'doze' -or $pose -eq 'low') { Set-PoseMotion $pose } else { Set-PoseMotion '' }
    $useActionAnim = ($script:xunerAnim -and $script:theme -ne 'custom' -and $pose -eq 'idle' -and [System.Windows.SystemParameters]::ClientAreaAnimation)
    $useXunerAnim = $false
    if ($useActionAnim) {
        $aFrames = Get-ActionFrames $script:theme
        if ($aFrames -and $aFrames.Count -eq 16) {
            if ($script:xunerAnimTimer.IsEnabled) { $script:xunerAnimTimer.Stop() }
            $aKey = "$($script:theme)-action-strip"
            if ($script:lastSpriteKey -ne $aKey) {
                $script:actionFrameTheme = $script:theme
                $script:actionFrameIdx = 0
                $catImg.Source = $aFrames[0]
                $script:lastSpriteKey = $aKey
            }
            $targetInt = if ($script:working) { $script:tsActionFast } else { $script:tsActionIdle }
            if ($script:actionAnimTimer.Interval -ne $targetInt) { $script:actionAnimTimer.Interval = $targetInt }
            if (-not $script:actionAnimTimer.IsEnabled -and $win.Visibility -eq 'Visible') { $script:actionAnimTimer.Start() }
        } else {
            $useActionAnim = $false
        }
    }
    if (-not $useActionAnim) {
        if ($script:actionAnimTimer.IsEnabled) { $script:actionAnimTimer.Stop() }
        $useXunerAnim = ($script:xunerAnim -and $script:theme -eq 'xuner' -and $pose -eq 'idle')
        if ($useXunerAnim) {
            $frames = Get-XunerFrames
            if ($frames -and $frames.Count -eq 6) {
                if ($script:lastSpriteKey -ne 'xuner-strip') {
                    $script:xunerFrameIdx = 0
                    $catImg.Source = $frames[0]
                    $script:lastSpriteKey = 'xuner-strip'
                }
                if (-not $script:xunerAnimTimer.IsEnabled -and $win.Visibility -eq 'Visible') { $script:xunerAnimTimer.Start() }
            } else {
                $useXunerAnim = $false
            }
        }
    }
    if (-not $useActionAnim -and -not $useXunerAnim) {
        if ($script:xunerAnimTimer.IsEnabled) { $script:xunerAnimTimer.Stop() }
        $key = if ($script:theme -eq 'custom') { 'custom-idle' } else { "$($script:theme)-$pose" }
        if ($key -ne $script:lastSpriteKey) {
            $bmp = if ($script:theme -eq 'custom') { Get-CustomSprite } else { Get-PetSprite $key }
            if (-not $bmp -and $pose -ne 'idle' -and $script:theme -ne 'custom') { $bmp = Get-PetSprite "$($script:theme)-idle" }
            if (-not $bmp) { $bmp = Get-PetSprite 'gemini-idle' }
            if ($bmp) {
                if ($catImg.Source -ne $bmp) { $catImg.Source = $bmp }
                $script:lastSpriteKey = $key
            }
        }
    }
    $px = [Math]::Round(116 * ([Math]::Max(80, [Math]::Min(140, $script:scalePct)) / 100.0))
    if ($catImg.Width -ne $px) { $script:scaleChanging = $true; $script:topClampShift = 0.0; $script:leftClampShift = 0.0; $catImg.Width = $px; $catImg.Height = $px }
    if ($script:working -or $script:turnState -eq 'failed' -or $script:turnState -eq 'interrupted') {
        $ts = $script:turnState
        $wLabel = if ($script:turnStateLabels.ContainsKey($ts)) { $script:turnStateLabels[$ts] } else { '幹活中…' }
        $wTone = if ($ts -eq 'failed') { 'error' } elseif ($ts -eq 'queued' -or $ts -eq 'waiting') { 'warn' } else { 'normal' }
        $tb = $script:toneBrushes[$wTone]
        $dotB = if ($script:stateBrushes.ContainsKey($ts)) { $script:stateBrushes[$ts] } else { $script:stateBrushes['running'] }
        if ($workText.Text -ne $wLabel) { $workText.Text = $wLabel }
        if ($workText.Foreground -ne $tb['tag']) { $workText.Foreground = $tb['tag'] }
        if ($workBadge.BorderBrush -ne $tb['border']) { $workBadge.BorderBrush = $tb['border'] }
        if ($workDot.Fill -ne $dotB) { $workDot.Fill = $dotB }
        if ($workDot.Visibility -ne 'Visible') { $workDot.Visibility = 'Visible' }
        if ($workBadge.Visibility -ne 'Visible') { $workBadge.Visibility = 'Visible' }
    } elseif ($isSleepy) {
        $wb = $script:toneBrushes['warn']
        if ($workText.Text -ne '💤 該睡囉') { $workText.Text = '💤 該睡囉' }
        if ($workText.Foreground -ne $wb['tag']) { $workText.Foreground = $wb['tag'] }
        if ($workBadge.BorderBrush -ne $wb['border']) { $workBadge.BorderBrush = $wb['border'] }
        if ($workDot.Visibility -ne 'Collapsed') { $workDot.Visibility = 'Collapsed' }
        if ($workBadge.Visibility -ne 'Visible') { $workBadge.Visibility = 'Visible' }
    } else {
        if ($workBadge.Visibility -ne 'Collapsed') { $workBadge.Visibility = 'Collapsed' }
    }
    $bName = if ($themeLabels.ContainsKey($script:theme)) { $themeLabels[$script:theme] } else { '星光貓貓' }
    if ($bName -ne $script:lastBubbleName) { $bubbleName.Text = $bName; $script:lastBubbleName = $bName }
    $tip = Get-Str $script:state 'tooltipSummary' '哈基米貓貓掛件（左鍵戳我／右鍵選單）'
    if ($tip -ne $script:lastTip) { $catHitBox.ToolTip = $tip; $script:lastTip = $tip }
    if ($script:opacityPct -ge 100) {
        $targetOp = 1.0
        $badgeOp = 1.0
    } else {
        $anyHover = $script:isHovered -or $script:pressed -or $miniBadge.IsMouseOver -or $bubbleWrap.IsMouseOver -or ($composerBox.Visibility -eq 'Visible')
        $targetOp = if ($anyHover) { 1.0 } else { [Math]::Max(0.5, $script:opacityPct / 100.0) }
        $badgeOp = if ($anyHover) { 1.0 } else { [Math]::Min(0.95, $targetOp + 0.12) }
    }
    if ([Math]::Abs($script:lastCatOp - $targetOp) -gt 0.01) { $catImg.Opacity = $targetOp; $script:lastCatOp = $targetOp }
    if ([Math]::Abs($script:lastBadgeOp - $badgeOp) -gt 0.01) { $miniBadge.Opacity = $badgeOp; $workBadge.Opacity = $badgeOp; $script:lastBadgeOp = $badgeOp }
    if ($win.Topmost -ne $script:topmost) { $win.Topmost = $script:topmost }
    $mTxt = if ($script:showBadge) { Get-Str $script:state 'miniBadge' '' } else { '' }
    if ($mTxt) {
        if ($miniText.Text -ne $mTxt) { $miniText.Text = $mTxt }
        $mTone = Get-Str $script:state 'miniTone' 'normal'
        $mtb = if ($script:toneBrushes.ContainsKey($mTone)) { $script:toneBrushes[$mTone] } else { $script:toneBrushes['normal'] }
        if ($miniDot.Fill -ne $mtb['dot']) { $miniDot.Fill = $mtb['dot'] }
        if ($miniBadge.BorderBrush -ne $mtb['border']) { $miniBadge.BorderBrush = $mtb['border'] }
        if ($miniBadge.Visibility -ne 'Visible') { $miniBadge.Visibility = 'Visible' }
    } else {
        if ($miniBadge.Visibility -ne 'Collapsed') { $miniBadge.Visibility = 'Collapsed' }
    }
    Set-Breathing ($script:working -and -not $script:pressed)
}

function Hide-Bubble {
    if ($hideBubbleTimer -and $hideBubbleTimer.IsEnabled) { $hideBubbleTimer.Stop() }
    if ($bubbleWrap -and $bubbleWrap.Visibility -ne 'Collapsed') {
        $bubbleWrap.Visibility = 'Collapsed'
        if ($script:opacityPct -lt 100) { Update-CatVisual }
    }
}

$script:closingBySystem = $false
$script:scaleChanging = $false
function Get-MonitorWorkArea([bool]$usePrimary = $false) {
    try {
        $src = [System.Windows.PresentationSource]::FromVisual($win)
        $sx = 1.0; $sy = 1.0
        if ($src -and $src.CompositionTarget) {
            $m = $src.CompositionTarget.TransformToDevice
            if ($m.M11 -gt 0) { $sx = $m.M11 }
            if ($m.M22 -gt 0) { $sy = $m.M22 }
        }
        $scr = $null
        if ($usePrimary -or [double]::IsNaN($win.Left) -or [double]::IsNaN($win.Top) -or [double]::IsInfinity($win.Left) -or [double]::IsInfinity($win.Top)) {
            $scr = [System.Windows.Forms.Screen]::PrimaryScreen
        } else {
            $w = if ($win.ActualWidth -gt 20) { $win.ActualWidth } else { 140 }
            $h = if ($win.ActualHeight -gt 20) { $win.ActualHeight } else { 140 }
            $pt = New-Object System.Drawing.Point([int][Math]::Round(($win.Left + $w / 2.0) * $sx), [int][Math]::Round(($win.Top + $h / 2.0) * $sy))
            $scr = [System.Windows.Forms.Screen]::FromPoint($pt)
        }
        if ($scr) {
            $r = $scr.WorkingArea
            # powershell.exe is system-DPI aware; WorkingArea is already in system-DPI space, so divide all 4 coords consistently by $sx/$sy.
            return [System.Windows.Rect]::new($r.Left / $sx, $r.Top / $sy, $r.Width / $sx, $r.Height / $sy)
        }
    } catch {}
    return [System.Windows.SystemParameters]::WorkArea
}

function Place-Corner([string]$corner = 'br', [bool]$usePrimary = $false) {
    $script:topClampShift = 0.0
    $script:leftClampShift = 0.0
    $script:lastSavedPosSig = ''
    $script:composerShiftX = 0.0
    $script:composerShiftY = 0.0
    $script:lastComposerH = 0.0
    if ($bubbleWrap -and $bubbleWrap.Visibility -eq 'Visible') {
        Hide-Bubble
    }
    if ($composerBox -and $composerBox.Visibility -eq 'Visible') {
        $composerBox.Visibility = 'Collapsed'
    }
    $win.UpdateLayout()
    $wa = Get-MonitorWorkArea $usePrimary
    $w = if ($win.ActualWidth -gt 20) { $win.ActualWidth } else { 150 }
    $h = if ($win.ActualHeight -gt 20) { $win.ActualHeight } else { 150 }
    $isLeft = ($corner -eq 'bl' -or $corner -eq 'tl')
    $isTop  = ($corner -eq 'tl' -or $corner -eq 'tr')
    $win.Left = if ($isLeft) { $wa.Left + 18 } else { [Math]::Max($wa.Left + 8, $wa.Right - $w - 18) }
    $win.Top  = if ($isTop)  { $wa.Top + 18 }  else { [Math]::Max($wa.Top + 8, $wa.Bottom - $h - 16) }
}

function Place-DefaultCorner { Place-Corner 'br' $true }

function Clamp-ToWorkArea {
    # Clamp to the nearest monitor's actual WorkingArea (prevents irregular multi-monitor dead zones)
    $wa = Get-MonitorWorkArea $false
    $w = if ($win.ActualWidth -gt 20) { $win.ActualWidth } else { 140 }
    $h = if ($win.ActualHeight -gt 20) { $win.ActualHeight } else { 140 }
    $nl = $win.Left; $nt = $win.Top
    if ($nl -lt $wa.Left + 4) { $nl = $wa.Left + 4 }
    if ($nt -lt $wa.Top + 4)  { $nt = $wa.Top + 4 }
    if ($nl + $w -gt $wa.Right - 4)  { $nl = [Math]::Max($wa.Left + 4, $wa.Right - $w - 4) }
    if ($nt + $h -gt $wa.Bottom - 4) { $nt = [Math]::Max($wa.Top + 4, $wa.Bottom - $h - 4) }
    if ($nl -ne $win.Left) { $win.Left = $nl }
    if ($nt -ne $win.Top)  { $win.Top  = $nt }
}

function Save-PetPos {
    if ([double]::IsNaN($win.Left) -or [double]::IsNaN($win.Top) -or [double]::IsInfinity($win.Left) -or [double]::IsInfinity($win.Top)) { return }
    $w = if ($win.ActualWidth -gt 20) { $win.ActualWidth } else { 140 }
    $h = if ($win.ActualHeight -gt 20) { $win.ActualHeight } else { 140 }
    $l = [Math]::Round($win.Left)
    $t = [Math]::Round($win.Top)
    $compH = if ($composerBox -and $composerBox.Visibility -eq 'Visible') { $composerBox.ActualHeight } else { 0.0 }
    $cx = [Math]::Round($win.Left + ($w / 2.0))
    $b = [Math]::Round($win.Top + $h - $compH)
    $sig = "$l|$t|$cx|$b"
    if ($sig -eq $script:lastSavedPosSig) { return }
    if (Write-JsonAtomic $PosFile @{ left = $l; top = $t; centerX = $cx; bottom = $b }) {
        $script:lastSavedPosSig = $sig
    }
}

# Keep cat anchored stationary when BubbleWrap expands upward or collapses!
$win.Add_SizeChanged({
    param($s, $e)
    if ($script:composerToggling) { return }
    if ($script:isDragging) { $script:topClampShift = 0.0; $script:leftClampShift = 0.0; return }
    if ($e.PreviousSize.Height -le 0 -or $e.PreviousSize.Width -le 0) { return }
    $curCompH = if ($composerBox -and $composerBox.Visibility -eq 'Visible') { $composerBox.ActualHeight } else { 0.0 }
    $compDh = $curCompH - $script:lastComposerH
    $script:lastComposerH = $curCompH
    $dh = ($e.NewSize.Height - $e.PreviousSize.Height) - $compDh
    $dw = $e.NewSize.Width - $e.PreviousSize.Width
    if ([Math]::Abs($dh) -le 0.5 -and [Math]::Abs($dw) -le 0.5) { return }
    $bubbleOpen = ($bubbleWrap -and $bubbleWrap.Visibility -eq 'Visible')
    $desiredTop = $win.Top
    $desiredLeft = $win.Left
    if ([Math]::Abs($dh) -gt 0.5) {
        $desiredTop = $win.Top - $dh
        if (-not $bubbleOpen -and [Math]::Abs($script:topClampShift) -gt 0.5) {
            $desiredTop -= $script:topClampShift
            $script:topClampShift = 0.0
        }
        $win.Top = $desiredTop
    }
    if ([Math]::Abs($dw) -gt 0.5) {
        $desiredLeft = $win.Left - ($dw / 2.0)
        if (-not $bubbleOpen -and [Math]::Abs($script:leftClampShift) -gt 0.5) {
            $desiredLeft -= $script:leftClampShift
            $script:leftClampShift = 0.0
        }
        $win.Left = $desiredLeft
    }
    Clamp-ToWorkArea
    if ($script:scaleChanging) {
        $script:scaleChanging = $false
    } elseif ($bubbleOpen) {
        if ([Math]::Abs($win.Top - $desiredTop) -gt 0.5) { $script:topClampShift += ($win.Top - $desiredTop) }
        if ([Math]::Abs($win.Left - $desiredLeft) -gt 0.5) { $script:leftClampShift += ($win.Left - $desiredLeft) }
    }
})

$hideBubbleTimer = New-Object System.Windows.Threading.DispatcherTimer
$hideBubbleTimer.Interval = $script:tsSecCache[7]
$hideBubbleTimer.Add_Tick({ Hide-Bubble })

function Set-AccentPalette([string]$acc) {
    if (-not $script:accentPalettes.ContainsKey($acc)) { $acc = 'blue' }
    if ($acc -eq $script:accentColor) { return }
    $script:accentColor = $acc
    $pal = $script:accentPalettes[$acc]
    $script:toneBrushes['normal'] = $pal
    $composerBox.BorderBrush = $pal['border']
    $composerInput.CaretBrush = $pal['tag']
    $composerSend.Background = $pal['border']
    if ($bubbleWrap.Visibility -eq 'Visible' -and $script:lastBubbleTone -eq 'normal') {
        $bubbleBox.BorderBrush = $pal['border']
        $bubbleTail.Stroke     = $pal['border']
        $bubbleTag.Foreground  = $pal['tag']
    }
}

function Format-PetTone([string]$base, [string]$catEnd = '喵！') {
    switch ($script:persona) {
        'tsundere' { return "${base}，哼！" }
        'gentle'   { return "${base}喔～" }
        'geek'     { return "${base}。" }
        default    { return "${base}${catEnd}" }
    }
}

function Show-Bubble([string]$tag, [string]$text, [string]$tone = 'normal', [int]$sec = 7) {
    if ([string]::IsNullOrWhiteSpace($text)) { Hide-Bubble; return }
    $script:lastBubbleTone = $tone
    if ($bubbleTag.Text -ne $tag) { $bubbleTag.Text = $tag }
    if ($bubbleText.Text -ne $text) { $bubbleText.Text = $text }
    $tb = if ($script:toneBrushes.ContainsKey($tone)) { $script:toneBrushes[$tone] } else { $script:toneBrushes['normal'] }
    if ($bubbleBox.BorderBrush -ne $tb['border']) {
        $bubbleBox.BorderBrush = $tb['border']
        $bubbleTail.Stroke     = $tb['border']
        $bubbleTag.Foreground  = $tb['tag']
    }
    if ($bubbleWrap.Visibility -ne 'Visible') { $bubbleWrap.Visibility = 'Visible' }
    if ($hideBubbleTimer.IsEnabled) { $hideBubbleTimer.Stop() }
    if ($sec -gt 0 -and -not $bubbleWrap.IsMouseOver) {
        if (-not $script:tsSecCache.ContainsKey($sec)) { $script:tsSecCache[$sec] = [TimeSpan]::FromSeconds($sec) }
        $nextTs = $script:tsSecCache[$sec]
        if ($hideBubbleTimer.Interval -ne $nextTs) { $hideBubbleTimer.Interval = $nextTs }
        $hideBubbleTimer.Start()
    }
}

$script:quotesFile = [IO.Path]::Combine([IO.Path]::GetDirectoryName($StateFile), 'pet-quotes.json')
$script:lastQuotesMtime = [DateTime]::MinValue
$script:quotePool = $null
function Get-PetQuotePool {
    $qmt = [IO.File]::GetLastWriteTimeUtc($script:quotesFile)
    if ($qmt.Year -gt 1601) {
        if ($qmt -ne $script:lastQuotesMtime -or -not $script:quotePool) {
            $qd = Read-JsonSafe $script:quotesFile
            if ($qd -and $qd['quotes']) {
                $script:quotePool = $qd['quotes']
                $script:lastQuotesMtime = $qmt
            }
        }
        if ($script:quotePool) { return $script:quotePool }
    } elseif ($script:quotePool) {
        $script:quotePool = $null
        $script:lastQuotesMtime = [DateTime]::MinValue
    }
    if ($script:state) { return $script:state['quotePool'] }
    return $null
}

function Get-NextPetQuote([bool]$random = $false) {
    $pool = Get-PetQuotePool
    if ($pool -and $pool.Count -gt 0) {
        if ($random -and $pool.Count -gt 1) {
            $idx = $script:rng.Next(0, $pool.Count)
            if ($idx -eq $script:lastQuoteIdx) { $idx = ($idx + 1) % $pool.Count }
            $script:lastQuoteIdx = $idx
        } else {
            $idx = $script:quoteIdx % $pool.Count
            $script:quoteIdx = ($idx + 1) % $pool.Count
            $script:lastQuoteIdx = $idx
        }
        $q = [string]$pool[$idx]
        if (-not [string]::IsNullOrWhiteSpace($q)) { return $q }
    }
    return Get-Str $script:state 'quoteLine' '今天也是元氣滿滿的寫扣好日子喵～'
}

$script:cycleSlots = [System.Collections.Generic.List[object]]::new(5)
$script:errSlot    = @('請求異常', '', 'error')
$script:quotaSlot  = @('額度快報', '', 'normal')
$script:ctxSlot    = @('上下文播報', '', 'normal')
$script:cacheSlot  = @('快取狀態', '', 'normal')
$script:flowSlot   = @('Google Flow', '', 'normal')
$script:quoteSlot  = @('貓貓語錄', $null, 'normal')
function Cycle-Bubble {
    Wake-SyncTimer
    $st = $script:state
    $lines = $script:cycleSlots
    $lines.Clear()
    $eLine = Get-Str $st 'errorLine' ''
    if ($eLine) { $script:errSlot[1] = $eLine; $lines.Add($script:errSlot) }
    $qLine = Get-Str $st 'quotaLine' ''
    if ($qLine) { $script:quotaSlot[1] = $qLine; $script:quotaSlot[2] = Get-Str $st 'quotaTone' 'normal'; $lines.Add($script:quotaSlot) }
    $cLine = Get-Str $st 'contextLine' ''
    if ($cLine) { $script:ctxSlot[1] = $cLine; $script:ctxSlot[2] = Get-Str $st 'contextTone' 'normal'; $lines.Add($script:ctxSlot) }
    $kLine = Get-Str $st 'cacheLine' ''
    if ($kLine) { $script:cacheSlot[1] = $kLine; $script:cacheSlot[2] = Get-Str $st 'cacheTone' 'normal'; $lines.Add($script:cacheSlot) }
    $fLine = Get-Str $st 'flowLine' ''
    if ($fLine) { $script:flowSlot[1] = $fLine; $script:flowSlot[2] = Get-Str $st 'flowTone' 'normal'; $lines.Add($script:flowSlot) }
    $lines.Add($script:quoteSlot)
    $curIdx = $script:bubbleMode % $lines.Count
    $pick = $lines[$curIdx]
    $script:bubbleMode = ($curIdx + 1) % $lines.Count
    $msgText = if ($null -eq $pick[1]) { Get-NextPetQuote $false } else { $pick[1] }
    $tagWithIdx = if ($lines.Count -gt 1) { "$($pick[0]) · $($curIdx + 1)/$($lines.Count)" } else { $pick[0] }
    Show-Bubble $tagWithIdx $msgText $pick[2] 7
}

# Build Traditional Chinese Right-Click ContextMenu with checkmarks & instant local apply
$menu = New-Object System.Windows.Controls.ContextMenu

$script:ignoredWinProcs = [System.Collections.Generic.HashSet[string]]::new([string[]]@('powershell', 'pwsh', 'WindowsTerminal', 'explorer'), [System.StringComparer]::OrdinalIgnoreCase)
function Get-AntigravityWindowHandle {
    if (-not ('AgyPetNative' -as [type])) { return [IntPtr]::Zero }
    $myHandle = [System.Windows.Interop.WindowInteropHelper]::new($win).Handle
    $procs = [System.Diagnostics.Process]::GetProcessesByName('Antigravity')
    $pids = [uint32[]]::new($procs.Length)
    for ($i = 0; $i -lt $procs.Length; $i++) { $pids[$i] = [uint32]$procs[$i].Id; try { $procs[$i].Dispose() } catch {} }
    if ($pids.Length -gt 0) {
        $hwnd = [AgyPetNative]::FindTargetWindow($pids, $myHandle)
        if ($hwnd -ne [IntPtr]::Zero) { return $hwnd }
    }
    $found = [IntPtr]::Zero
    $allProcs = [System.Diagnostics.Process]::GetProcesses()
    foreach ($p in $allProcs) {
        try {
            if ($found -eq [IntPtr]::Zero) {
                $mh = $p.MainWindowHandle
                if ($mh -ne [IntPtr]::Zero -and $mh -ne $myHandle -and $p.MainWindowTitle -match 'Antigravity' -and -not $script:ignoredWinProcs.Contains($p.ProcessName)) {
                    $found = $mh
                }
            }
        } catch {} finally {
            try { $p.Dispose() } catch {}
        }
    }
    return $found
}

function Focus-AntigravityWindow([bool]$allowToggle = $true) {
    $myHandle = [System.Windows.Interop.WindowInteropHelper]::new($win).Handle
    $hwnd = Get-AntigravityWindowHandle
    if ($hwnd -eq [IntPtr]::Zero) {
        Show-Bubble '找不到視窗' (Format-PetTone '目前沒有偵測到開啟中的 Antigravity 主視窗' '喔喵～') 'warn' 4
        return 'missing'
    }
    if ($allowToggle -and [AgyPetNative]::IsTopNormalWindow($hwnd, $myHandle)) {
        [AgyPetNative]::MinimizeWindow($hwnd)
        return 'minimized'
    }
    if ([AgyPetNative]::FocusWindow($hwnd)) { return 'focused' }
    return 'missing'
}

function Update-ComposerSendState {
    $hasProj = -not [string]::IsNullOrWhiteSpace($script:projectId)
    $projShort = if ($hasProj) { if ($script:projectId.Length -gt 12) { $script:projectId.Substring(0, 12) + '…' } else { $script:projectId } } else { '' }
    $hintTxt = if ($hasProj) { "開新對話 · $projShort（Enter）" } else { '請先於 Antigravity 開啟側邊欄鎖定專案' }
    if ($composerHint.Text -ne $hintTxt) { $composerHint.Text = $hintTxt }
    $boxTip = if ($hasProj) { "目標專案：$($script:projectId)" } else { '尚未鎖定目標專案' }
    if ($composerBox.ToolTip -ne $boxTip) { $composerBox.ToolTip = $boxTip }
    $sendLbl = if ($script:chatBusy) { '送出中…' } else { '送出' }
    if ($composerSend.Content -ne $sendLbl) { $composerSend.Content = $sendLbl }
    $nextEn = (-not $script:chatBusy) -and $hasProj -and -not [string]::IsNullOrWhiteSpace($composerInput.Text)
    if ($composerSend.IsEnabled -ne $nextEn) { $composerSend.IsEnabled = $nextEn }
}

$script:ptZero = [System.Windows.Point]::new(0, 0)
function Set-ComposerOpen([bool]$open) {
    $isOpen = $composerBox.Visibility -eq 'Visible'
    if ($open -eq $isOpen) { return }
    $script:composerToggling = $true
    try {
        $oldAnchor = $catHitBox.TranslatePoint($script:ptZero, $win)
        $composerBox.Visibility = if ($open) { 'Visible' } else { 'Collapsed' }
        $win.UpdateLayout()
        $script:lastComposerH = if ($open) { $composerBox.ActualHeight } else { 0.0 }
        $newAnchor = $catHitBox.TranslatePoint($script:ptZero, $win)
        $win.Left += ($oldAnchor.X - $newAnchor.X)
        if ($open) {
            $preL = $win.Left; $preT = $win.Top
            Clamp-ToWorkArea
            $script:composerShiftX = $win.Left - $preL
            $script:composerShiftY = $win.Top - $preT
        } else {
            if ($script:composerShiftX -ne 0.0) { $win.Left -= $script:composerShiftX; $script:composerShiftX = 0.0 }
            if ($script:composerShiftY -ne 0.0) { $win.Top  -= $script:composerShiftY; $script:composerShiftY = 0.0 }
            Clamp-ToWorkArea
        }
    } finally {
        $script:composerToggling = $false
    }
    if ($open) { Update-ComposerSendState }
    Update-CatVisual
    if ($open) {
        $null = $win.Activate()
        $null = $composerInput.Focus()
    }
}

function Send-QuickChat {
    if ($script:chatBusy) { return }
    $txt = $composerInput.Text.Trim()
    if (-not $txt) {
        Show-Bubble '快速開新對話' (Format-PetTone '要先輸入訊息內容才能送出' '喔喵～') 'warn' 3
        return
    }
    if ($txt.Length -gt 4000) {
        Show-Bubble '訊息過長' (Format-PetTone '訊息超過 4000 字上限，請精簡後再送出' '喔喵！') 'warn' 4
        return
    }
    if (-not $script:projectId) {
        Show-Bubble '尚未鎖定專案' (Format-PetTone '請先在 Antigravity 專案內開啟一下側邊欄，讓哈基米記住目標專案' '喵！') 'warn' 5
        return
    }
    $script:chatBusy = $true
    $script:chatSentUtc = [DateTime]::UtcNow
    $composerInput.IsReadOnly = $true
    Update-ComposerSendState
    Wake-SyncTimer
    Show-Bubble '快速開新對話' '正在幫你開啟新對話，請稍等一下下喵……' 'normal' 6
    $selModel = $script:chatModels[$script:chatModelIdx]
    if (-not (Send-PetPipeAction @{ action = 'newChat'; message = $txt; projectId = $script:projectId; model = $selModel })) {
        $script:chatBusy = $false
        $script:chatSentUtc = [DateTime]::MinValue
        $composerInput.IsReadOnly = $false
        Update-ComposerSendState
        Show-Bubble '傳送失敗' (Format-PetTone '與外掛主程序的通訊通道未就緒，請重新開啟桌寵' '喵！') 'error' 4
    }
}

$composerInput.Add_TextChanged({
    $nextVis = if ($composerInput.Text.Length -gt 0) { 'Collapsed' } else { 'Visible' }
    if ($composerHint.Visibility -ne $nextVis) { $composerHint.Visibility = $nextVis }
    Update-ComposerSendState
})
$composerInput.Add_PreviewKeyDown({
    param($s, $e)
    if ($e.Key -eq [System.Windows.Input.Key]::Return) {
        $mods = [System.Windows.Input.Keyboard]::Modifiers
        if ($mods -eq [System.Windows.Input.ModifierKeys]::None -or $mods -eq [System.Windows.Input.ModifierKeys]::Control) {
            Send-QuickChat
            $e.Handled = $true
        }
    } elseif ($e.Key -eq [System.Windows.Input.Key]::Escape) {
        Set-ComposerOpen $false
        $e.Handled = $true
    }
})
$composerModel.Add_Click({
    $script:chatModelIdx = ($script:chatModelIdx + 1) % $script:chatModels.Count
    $lbl = $script:chatModelLabels[$script:chatModelIdx]
    $composerModel.Content = $lbl
    $composerModel.ToolTip = "目前模型：$lbl（點擊切換 Flash / Pro / Sonnet / Opus）"
    Play-Snd 'tap'
})
$composerSend.Add_Click({ Send-QuickChat })
$composerBox.Add_SizeChanged({
    if ($composerBox.Visibility -eq 'Visible' -and -not $script:isDragging -and -not $script:composerToggling) {
        $preT = $win.Top
        Clamp-ToWorkArea
        $script:composerShiftY += ($win.Top - $preT)
    }
})
$win.Add_Deactivated({
    if ($composerBox.Visibility -eq 'Visible' -and (-not $script:chatBusy) -and [string]::IsNullOrWhiteSpace($composerInput.Text)) {
        Set-ComposerOpen $false
    }
})

$miFocusAgy = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🪟 喚回 / 切換 Antigravity 視窗' }
$miFocusAgy.Add_Click({ Play-Snd 'tap'; $null = Focus-AntigravityWindow $true })
$menu.Items.Add($miFocusAgy) | Out-Null

$miNewChat = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '✏️ 快速開新對話' }
$miNewChat.Add_Click({ Play-Snd 'tap'; Set-ComposerOpen ($composerBox.Visibility -ne 'Visible') })
$menu.Items.Add($miNewChat) | Out-Null

$menu.Items.Add((New-Object System.Windows.Controls.Separator)) | Out-Null

$miSpeak = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '💬 戳一下播報數據' }
$miSpeak.Add_Click({ Play-Snd 'tap'; Cycle-Bubble })
$menu.Items.Add($miSpeak) | Out-Null

$miQuote = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🎲 隨機說一句語錄' }
$miQuote.Add_Click({
    Wake-SyncTimer
    Play-Snd 'tap'
    Show-Bubble '貓貓語錄' (Get-NextPetQuote $true) 'normal' 7
})
$menu.Items.Add($miQuote) | Out-Null

function Copy-PetStatus {
    $parts = [System.Collections.Generic.List[string]]::new(6)
    if (($script:working -or $script:turnState -eq 'failed' -or $script:turnState -eq 'interrupted') -and $script:turnStateLabels.ContainsKey($script:turnState)) {
        $parts.Add("目前狀態：$($script:turnStateLabels[$script:turnState])")
    }
    $eL = Get-Str $script:state 'errorLine' ''
    $qL = Get-Str $script:state 'quotaLine' ''
    $cL = Get-Str $script:state 'contextLine' ''
    $kL = Get-Str $script:state 'cacheLine' ''
    $fL = Get-Str $script:state 'flowLine' ''
    if ($eL) { $parts.Add($eL) }
    if ($qL) { $parts.Add($qL) }
    if ($cL) { $parts.Add($cL) }
    if ($kL) { $parts.Add($kL) }
    if ($fL) { $parts.Add($fL) }
    $summary = if ($parts.Count -gt 0) { $parts -join "`r`n" } else { Get-Str $script:state 'tooltipSummary' '哈基米貓貓掛件待命中' }
    $copied = $false
    try {
        [System.Windows.Clipboard]::SetText($summary)
        $copied = $true
    } catch {
        [Threading.Thread]::Sleep(40)
        try { [System.Windows.Clipboard]::SetText($summary); $copied = $true } catch {}
    }
    Play-Snd 'tap'
    if ($copied) {
        Show-Bubble '已複製狀態' (Format-PetTone '已複製目前額度與上下文狀態到剪貼簿' '喵～') 'normal' 4
    } else {
        Show-Bubble '複製失敗' (Format-PetTone '剪貼簿暫時被其他程式佔用，請再試一次' '喵！') 'warn' 3
    }
}

$miCopyStatus = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '📋 複製目前狀態摘要' }
$miCopyStatus.Add_Click({ Copy-PetStatus })
$menu.Items.Add($miCopyStatus) | Out-Null
$menu.Items.Add((New-Object System.Windows.Controls.Separator)) | Out-Null
$miAppearanceMenu = New-Object System.Windows.Controls.MenuItem; $miAppearanceMenu.Header = '外觀與靈魂'
$miWindowMenu = New-Object System.Windows.Controls.MenuItem; $miWindowMenu.Header = '顯示與視窗'
$menu.Items.Add($miAppearanceMenu) | Out-Null
$menu.Items.Add($miWindowMenu) | Out-Null

$miTheme = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🐾 切換貓貓形象' }
$script:themeMenuItems = @()
foreach ($pair in @(@('auto','✨ 跟隨模型自動換裝'), @('gemini','星光貓貓'), @('hydrogen','Hydrogen 貓貓'), @('carbon','Carbon 貓貓'), @('argon','Argon 貓貓'), @('claude','Claude 娘'), @('xuner','薰兒（梵醺兒）'), @('custom','🖼️ 自訂皮膚'))) {
    $sub = New-Object System.Windows.Controls.MenuItem -Property @{ Header = $pair[1]; Tag = $pair[0]; IsCheckable = $true }
    $sub.Add_Click({
        param($s,$e)
        $val = [string]$s.Tag
        if ($val -eq 'custom' -and -not [IO.File]::Exists($script:customSkinPath)) {
            $s.IsChecked = $false
            Show-Bubble '尚未設定自訂皮膚' '請先於側邊欄「貓貓」頁點擊「自訂」匯入透明 PNG 圖片！' 'warn' 4
            return
        }
        if ($val -eq $script:themePref) { $s.IsChecked = $true; return }
        $script:themePref = $val
        if ($val -ne 'auto') { $script:theme = $val }
        Update-CatVisual
        Patch-Settings @{ catMascotTheme = $val }
        Play-Snd 'tap'
        Show-Bubble '形象已切換' "已切換為「$($s.Header)」！" 'normal' 3
    })
    $miTheme.Items.Add($sub) | Out-Null
    $script:themeMenuItems += $sub
}
$miAppearanceMenu.Items.Add($miTheme) | Out-Null

$miScale = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🔍 立繪縮放大小' }
$script:scaleMenuItems = @()
foreach ($sc in @(80, 100, 120, 140)) {
    $sub = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "$sc%"; Tag = $sc; IsCheckable = $true }
    $sub.Add_Click({
        param($s,$e)
        $nextSc = [int]$s.Tag
        if ($nextSc -eq $script:scalePct) { $s.IsChecked = $true; return }
        $script:scalePct = $nextSc
        Update-CatVisual
        Patch-Settings @{ catMascotScale = $script:scalePct }
        Play-Snd 'tap'
        Show-Bubble '縮放已調整' "立繪大小已設為 $($script:scalePct)%！" 'normal' 2
    })
    $miScale.Items.Add($sub) | Out-Null
    $script:scaleMenuItems += $sub
}
$miAppearanceMenu.Items.Add($miScale) | Out-Null

$miOpacity = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🫧 掛件透明度' }
$script:opacityMenuItems = @()
foreach ($op in @(100, 85, 70)) {
    $sub = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "$op%"; Tag = $op; IsCheckable = $true }
    $sub.Add_Click({
        param($s,$e)
        $nextOp = [int]$s.Tag
        if ($nextOp -eq $script:opacityPct) { $s.IsChecked = $true; return }
        $script:opacityPct = $nextOp
        Update-CatVisual
        Patch-Settings @{ catDesktopOpacity = $script:opacityPct }
        Play-Snd 'tap'
        $opHint = if ($script:opacityPct -lt 100) { "透明度已設為 $($script:opacityPct)%（移開滑鼠即生效）" } else { '已恢復 100% 不透明顯示！' }
        Show-Bubble '透明度已更新' $opHint 'normal' 3
    })
    $miOpacity.Items.Add($sub) | Out-Null
    $script:opacityMenuItems += $sub
}
$miAppearanceMenu.Items.Add($miOpacity) | Out-Null

$miAccent = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🎨 強調主題色' }
$script:accentMenuItems = @()
foreach ($pair in @(@('blue','🔵 星海藍（預設）'), @('violet','🟣 霓光紫'), @('emerald','🟢 翡翠綠'), @('amber','🟡 琥珀金'), @('rose','🔴 櫻桃玫紅'))) {
    $sub = New-Object System.Windows.Controls.MenuItem -Property @{ Header = $pair[1]; Tag = $pair[0]; IsCheckable = $true }
    $sub.Add_Click({
        param($s, $e)
        $val = [string]$s.Tag
        if ($val -eq $script:accentColor) { $s.IsChecked = $true; return }
        Set-AccentPalette $val
        Update-CatVisual
        Wake-SyncTimer
        Patch-Settings @{ accentColor = $val }
        Play-Snd 'tap'
        Show-Bubble '主題色已切換' (Format-PetTone '側邊欄與桌寵強調配色已同步換新裝' '喵！') 'normal' 3
    })
    $miAccent.Items.Add($sub) | Out-Null
    $script:accentMenuItems += $sub
}
$miAppearanceMenu.Items.Add($miAccent) | Out-Null

$miSoul = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '✨ 說話風格' }
$script:soulMenuItems = @()
foreach ($pair in @(@('catgirl','哈基米貓娘'), @('tsundere','傲嬌星光喵'), @('gentle','溫柔治癒喵'), @('geek','硬核工程喵'))) {
    $sub = New-Object System.Windows.Controls.MenuItem -Property @{ Header = $pair[1]; Tag = $pair[0]; IsCheckable = $true }
    $sub.Add_Click({
        param($s,$e)
        $nextP = [string]$s.Tag
        if ($nextP -eq $script:persona) { $s.IsChecked = $true; return }
        $script:persona = $nextP
        Patch-Settings @{ catSoulPersona = $script:persona }
        Play-Snd 'tap'
        Show-Bubble '風格已切換' "已切換說話風格為「$($s.Header)」！" 'normal' 3
    })
    $miSoul.Items.Add($sub) | Out-Null
    $script:soulMenuItems += $sub
}
$miAppearanceMenu.Items.Add($miSoul) | Out-Null

$miBadge = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '📊 顯示底部迷你狀態膠囊'; IsCheckable = $true; IsChecked = $true }
$miBadge.Add_Click({
    $script:showBadge = [bool]$miBadge.IsChecked
    Update-CatVisual
    Patch-Settings @{ catDesktopBadge = $script:showBadge }
    Play-Snd 'tap'
    $msg = if ($script:showBadge) { '已顯示底部迷你狀態膠囊！' } else { '已隱藏底部迷你狀態膠囊！' }
    Show-Bubble '狀態膠囊' $msg 'normal' 2
})
$miWindowMenu.Items.Add($miBadge) | Out-Null

$miLock = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🔒 鎖定掛件位置（防誤拖）'; IsCheckable = $true; IsChecked = $false }
$miLock.Add_Click({
    $script:locked = [bool]$miLock.IsChecked
    Patch-Settings @{ catDesktopLocked = $script:locked }
    Play-Snd 'tap'
    $msg = if ($script:locked) { '已鎖定掛件位置（防誤拖）！' } else { '已解除鎖定，可自由拖曳掛件！' }
    Show-Bubble '位置鎖定' $msg 'normal' 3
})
$miWindowMenu.Items.Add($miLock) | Out-Null

$miTopmost = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '📌 永遠置頂於最上層'; IsCheckable = $true; IsChecked = $true }
$miTopmost.Add_Click({
    $script:topmost = [bool]$miTopmost.IsChecked
    $win.Topmost = $script:topmost
    Patch-Settings @{ catDesktopTopmost = $script:topmost }
    Play-Snd 'tap'
    $msg = if ($script:topmost) { '已開啟永遠置頂於最上層！' } else { '已取消永遠置頂！' }
    Show-Bubble '置頂設定' $msg 'normal' 2
})
$miWindowMenu.Items.Add($miTopmost) | Out-Null

$miDnd = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🔕 勿擾模式（暫停主動氣泡）'; IsCheckable = $true; IsChecked = $false }
$miDnd.Add_Click({
    $script:dnd = [bool]$miDnd.IsChecked
    Patch-Settings @{ catDesktopDnd = $script:dnd }
    if ($script:dnd) { Hide-Bubble } else {
        Play-Snd 'tap'
        Show-Bubble '勿擾已關閉' (Format-PetTone '已恢復主動提醒氣泡' '喵！') 'normal' 2
    }
})
$menu.Items.Add($miDnd) | Out-Null

$miSound = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🔊 捏捏與提醒音效'; IsCheckable = $true; IsChecked = $true }
$miSound.Add_Click({
    $script:soundEnabled = [bool]$miSound.IsChecked
    Patch-Settings @{ catMascotSound = $script:soundEnabled }
    if ($script:soundEnabled) { Play-Snd 'tap' }
    $msg = if ($script:soundEnabled) { Format-PetTone '已開啟捏捏與提醒音效' '喵！' } else { Format-PetTone '已靜音，安靜陪你寫扣' '喵～' }
    Show-Bubble '音效設定' $msg 'normal' 2
})
$menu.Items.Add($miSound) | Out-Null

$miSoundPreset = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🔔 預設音效風格' }
$script:soundPresetMenuItems = @()
foreach ($pair in @(@('duck','預設 1 · 小黃鴨'), @('knock','預設 2 · 清脆敲擊'))) {
    $sub = New-Object System.Windows.Controls.MenuItem -Property @{ Header = $pair[1]; Tag = $pair[0]; IsCheckable = $true }
    $sub.Add_Click({
        param($s,$e)
        $nextSp = [string]$s.Tag
        if ($nextSp -eq $script:soundPreset) { $s.IsChecked = $true; return }
        $script:soundPreset = $nextSp
        Patch-Settings @{ catSoundPreset = $script:soundPreset }
        Play-Snd 'tap'
        Show-Bubble '預設音效已切換' (Format-PetTone "已切換為「$($s.Header)」" '喵！') 'normal' 2
    })
    $miSoundPreset.Items.Add($sub) | Out-Null
    $script:soundPresetMenuItems += $sub
}
$miAppearanceMenu.Items.Add($miSoundPreset) | Out-Null

$menu.Items.Add((New-Object System.Windows.Controls.Separator)) | Out-Null

$miDock = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '📍 快速停靠位置' }
foreach ($pair in @(@('br','↘ 右下角（預設）'), @('bl','↙ 左下角'), @('tr','↗ 右上角'), @('tl','↖ 左上角'))) {
    $sub = New-Object System.Windows.Controls.MenuItem -Property @{ Header = $pair[1]; Tag = $pair[0] }
    $sub.Add_Click({
        param($s,$e)
        Place-Corner ([string]$s.Tag)
        Save-PetPos
        Play-Snd 'tap'
        Show-Bubble '位置已停靠' "已停靠至 $($s.Header)！" 'normal' 2
    })
    $miDock.Items.Add($sub) | Out-Null
}
$miWindowMenu.Items.Add($miDock) | Out-Null

$miHide = New-Object System.Windows.Controls.MenuItem -Property @{ Header = '🙈 關閉桌面懸浮掛件' }
$miHide.Add_Click({
    $script:closingBySystem = $true
    Patch-Settings @{ catDesktopPet = $false }
    $win.Close()
})
$menu.Items.Add($miHide) | Out-Null

$menu.Add_Opened({
    $miNewChat.Header = if ($composerBox.Visibility -eq 'Visible') { '✏️ 收合快捷對話框（Ctrl+N）' } else { '✏️ 快速開新對話（Ctrl+N）' }
    foreach ($it in $script:themeMenuItems) { $it.IsChecked = ([string]$it.Tag -eq $script:themePref) }
    foreach ($it in $script:accentMenuItems) { $it.IsChecked = ([string]$it.Tag -eq $script:accentColor) }
    foreach ($it in $script:scaleMenuItems) { $it.IsChecked = ([int]$it.Tag -eq $script:scalePct) }
    foreach ($it in $script:opacityMenuItems) { $it.IsChecked = ([int]$it.Tag -eq $script:opacityPct) }
    foreach ($it in $script:soulMenuItems)  { $it.IsChecked = ([string]$it.Tag -eq $script:persona) }
    $miBadge.IsChecked   = [bool]$script:showBadge
    $miLock.IsChecked    = [bool]$script:locked
    $miTopmost.IsChecked = [bool]$script:topmost
    $miDnd.IsChecked   = [bool]$script:dnd
    $miSound.IsChecked = [bool]$script:soundEnabled
    $miSoundPreset.IsEnabled = [bool]$script:soundEnabled
    foreach ($it in $script:soundPresetMenuItems) { $it.IsChecked = ([string]$it.Tag -eq $script:soundPreset) }
})

$catHitBox.ContextMenu = $menu
$miniBadge.ContextMenu = $menu
$script:scaleSteps = [int[]]@(80, 100, 120, 140)
$win.Add_PreviewMouseWheel({
    param($s, $e)
    if ([System.Windows.Input.Keyboard]::Modifiers -ne [System.Windows.Input.ModifierKeys]::Control) { return }
    $idx = [Array]::IndexOf($script:scaleSteps, [int]$script:scalePct)
    if ($idx -lt 0) { $idx = 1 }
    $nextIdx = if ($e.Delta -gt 0) { [Math]::Min($script:scaleSteps.Length - 1, $idx + 1) } else { [Math]::Max(0, $idx - 1) }
    if ($nextIdx -ne $idx) {
        $script:scalePct = $script:scaleSteps[$nextIdx]
        Update-CatVisual
        Wake-SyncTimer
        Patch-Settings @{ catMascotScale = $script:scalePct }
        Play-Snd 'tap'
        Show-Bubble '縮放已調整' "立繪大小已設為 $($script:scalePct)%！" 'normal' 2
    }
    $e.Handled = $true
})
$catHitBox.Add_MouseEnter({ $script:isHovered = $true; if ($script:opacityPct -lt 100) { Update-CatVisual } })
$catHitBox.Add_MouseLeave({ $script:isHovered = $false; if ($script:opacityPct -lt 100) { Update-CatVisual } })

# Drag vs Click handling on CatHitBox
function Release-CatPress([bool]$doCycle = $true) {
    if (-not $script:pressed) { return }
    $script:pressed = $false
    $script:isDragging = $false
    if ($catHitBox.IsMouseCaptured) { $catHitBox.ReleaseMouseCapture() }
    $catTrans.ScaleX = 1.0; $catTrans.ScaleY = 1.0
    Update-CatVisual
    if ($doCycle) {
        if ($composerBox.Visibility -eq 'Visible' -and (-not $script:chatBusy) -and [string]::IsNullOrWhiteSpace($composerInput.Text)) {
            Set-ComposerOpen $false
        }
        $null = Send-PetPipeAction @{ action = 'pet' }
        Start-PetBounce
        Play-Snd 'release'
        Cycle-Bubble
    }
}

$catHitBox.Add_MouseLeftButtonDown({
    param($sender, $e)
    $script:pressed = $true
    Set-Breathing $false
    $catTrans.ScaleX = 0.96; $catTrans.ScaleY = 0.91
    Update-CatVisual
    Wake-SyncTimer
    Play-Snd 'press'
    if ($script:locked) {
        $null = $catHitBox.CaptureMouse()
        return
    }
    $script:isDragging = $true
    $startLeft = $win.Left; $startTop = $win.Top
    try { $win.DragMove() } catch {}
    $moved = [Math]::Abs($win.Left - $startLeft) + [Math]::Abs($win.Top - $startTop)
    if ($moved -gt 4) {
        $script:topClampShift = 0.0
        $script:leftClampShift = 0.0
        $script:composerShiftX = 0.0
        $script:composerShiftY = 0.0
        Release-CatPress $false
        Clamp-ToWorkArea
        Save-PetPos
    } else {
        Release-CatPress $true
    }
})

$catHitBox.Add_MouseLeftButtonUp({
    if ($script:locked -and $script:pressed) { Release-CatPress $true }
})

$onMiddleFocus = {
    param($s, $e)
    if ($e.ChangedButton -eq [System.Windows.Input.MouseButton]::Middle) {
        Play-Snd 'tap'
        $null = Focus-AntigravityWindow $true
        $e.Handled = $true
    }
}
$catHitBox.Add_MouseDown($onMiddleFocus)
$miniBadge.Add_MouseDown($onMiddleFocus)
$bubbleWrap.Add_MouseDown($onMiddleFocus)

$catHitBox.Add_LostMouseCapture({
    if ($script:pressed -and -not $script:isDragging) { Release-CatPress $false }
})

$win.Add_KeyDown({
    param($s, $e)
    $mods = [System.Windows.Input.Keyboard]::Modifiers
    if ($e.Key -eq [System.Windows.Input.Key]::Escape) {
        if ($composerBox.Visibility -eq 'Visible') { Set-ComposerOpen $false } else { Hide-Bubble }
    }
    elseif ($e.Key -eq [System.Windows.Input.Key]::N -and $mods -eq [System.Windows.Input.ModifierKeys]::Control) {
        Play-Snd 'tap'
        Set-ComposerOpen ($composerBox.Visibility -ne 'Visible')
        $e.Handled = $true
    }
    elseif (($e.Key -eq [System.Windows.Input.Key]::D0 -or $e.Key -eq [System.Windows.Input.Key]::NumPad0) -and $mods -eq [System.Windows.Input.ModifierKeys]::Control) {
        if ($script:scalePct -ne 100) {
            $script:scalePct = 100
            Update-CatVisual
            Wake-SyncTimer
            Patch-Settings @{ catMascotScale = 100 }
            Play-Snd 'tap'
            Show-Bubble '縮放已重設' (Format-PetTone '立繪大小已恢復為預設 100%' '喵！') 'normal' 2
        }
        $e.Handled = $true
    }
    elseif ($e.Key -eq [System.Windows.Input.Key]::System -and $e.SystemKey -eq [System.Windows.Input.Key]::F4) {
        $script:closingBySystem = $true
        Patch-Settings @{ catDesktopPet = $false }
    }
})

$bubbleWrap.Add_MouseLeftButtonUp({
    param($s, $e)
    Play-Snd 'tap'
    Cycle-Bubble
    $e.Handled = $true
})
$bubbleWrap.Add_MouseRightButtonUp({ param($s, $e); Hide-Bubble; $e.Handled = $true })
$bubbleWrap.Add_MouseEnter({
    if ($hideBubbleTimer.IsEnabled) { $hideBubbleTimer.Stop() }
    if ($script:opacityPct -lt 100) { Update-CatVisual }
})
$bubbleWrap.Add_MouseLeave({
    if ($script:opacityPct -lt 100) { Update-CatVisual }
    if ($bubbleWrap.Visibility -eq 'Visible') {
        if ($hideBubbleTimer.Interval -ne $script:tsHide4) { $hideBubbleTimer.Interval = $script:tsHide4 }
        $hideBubbleTimer.Start()
    }
})
$miniBadge.Add_MouseEnter({ if ($script:opacityPct -lt 100) { Update-CatVisual } })
$miniBadge.Add_MouseLeave({ if ($script:opacityPct -lt 100) { Update-CatVisual } })
$miniBadge.Add_MouseLeftButtonDown({
    param($s, $e)
    if ($e.ClickCount -ge 2) {
        $script:miniSkipNextUp = $true
        $e.Handled = $true
        Copy-PetStatus
    }
})
$miniBadge.Add_MouseLeftButtonUp({
    if ($script:miniSkipNextUp) {
        $script:miniSkipNextUp = $false
        return
    }
    Wake-SyncTimer
    Play-Snd 'tap'
    Cycle-Bubble
})

function Apply-StateFields($st) {
    $script:state     = $st
    $script:theme     = Get-Str $st 'theme' $script:theme
    $script:themePref = Get-Str $st 'themePref' $script:themePref
    Set-AccentPalette (Get-Str $st 'accentColor' 'blue')
    $script:persona   = Get-Str $st 'persona' $script:persona
    $scVal = $st['scale']
    if ($scVal -is [int] -or $scVal -is [long] -or $scVal -is [double]) { $script:scalePct = [Math]::Max(80, [Math]::Min(140, [int]$scVal)) }
    $opVal = $st['opacity']
    if ($opVal -is [int] -or $opVal -is [long] -or $opVal -is [double]) { $script:opacityPct = [Math]::Max(50, [Math]::Min(100, [int]$opVal)) }
    $bVal = $st['topmost']; if ($null -ne $bVal) { $script:topmost = [bool]$bVal }
    $bVal = $st['showBadge']; if ($null -ne $bVal) { $script:showBadge = [bool]$bVal }
    $bVal = $st['dnd']; if ($null -ne $bVal) { $script:dnd = [bool]$bVal }
    $bVal = $st['locked']; if ($null -ne $bVal) { $script:locked = [bool]$bVal }
    $bVal = $st['lateNightRemind']; if ($null -ne $bVal) { $script:lateNightRemind = [bool]$bVal }
    $bVal = $st['lowQuota']; if ($null -ne $bVal) { $script:lowQuota = [bool]$bVal }
    $bVal = $st['autoExpr']; if ($null -ne $bVal) { $script:autoExpr = [bool]$bVal }
    $bVal = $st['xunerAnim']; if ($null -ne $bVal) { $script:xunerAnim = [bool]$bVal }
    $bVal = $st['workCompanion']; if ($null -ne $bVal) { $script:workCompanion = [bool]$bVal }
    $bVal = $st['sound']; if ($null -ne $bVal) { $script:soundEnabled = [bool]$bVal }
    $script:soundPreset = Get-Str $st 'soundPreset' $script:soundPreset
    $svRaw = $st['soundVer']; $sv = if ($svRaw -is [int] -or $svRaw -is [long]) { [int]$svRaw } else { 0 }
    if ($sv -ne $script:lastSoundVer) { $script:lastSoundVer = $sv; $script:customMissUtc.Clear() }
    $skv = Get-Str $st 'skinVer' ''
    if ($skv -ne $script:lastSkinVer) { $script:lastSkinVer = $skv; $script:sprites.Remove('custom-idle'); $script:lastSpriteKey = '' }
    $fallbackTs = if ($script:working) { 'running' } else { 'idle' }
    $script:turnState = Get-Str $st 'turnState' $fallbackTs
    $prevPid = $script:projectId
    $script:projectId = Get-Str $st 'projectId' ''
    if ($script:projectId -ne $prevPid -and $composerBox.Visibility -eq 'Visible') { Update-ComposerSendState }
}

$script:tickFsBusy = $null
function Test-FsBusyCached { if ($null -eq $script:tickFsBusy) { $script:tickFsBusy = Test-FullscreenBusy }; return $script:tickFsBusy }
# State sync + Parent PID liveness (every 1.0s, zero cmdlet overhead)
$syncTimer = New-Object System.Windows.Threading.DispatcherTimer
$syncTimer.Interval = $script:tsFast
$syncTimer.Add_Tick({
    if ($null -eq $script:parentProc -or $script:parentProc.HasExited) { $script:closingBySystem = $true; $win.Close(); return }
    if ($script:chatBusy -and $script:chatSentUtc -ne [DateTime]::MinValue) {
        if ([DateTime]::UtcNow -lt $script:chatSentUtc) { $script:chatSentUtc = [DateTime]::UtcNow }
        elseif (([DateTime]::UtcNow - $script:chatSentUtc).TotalSeconds -ge 20) {
            $script:chatBusy = $false
            $script:chatSentUtc = [DateTime]::MinValue
            $composerInput.IsReadOnly = $false
            Update-ComposerSendState
            Show-Bubble '開新對話逾時' (Format-PetTone '等待回應超過 20 秒，已解鎖輸入框，請稍後再試或檢查 Antigravity' '喵！') 'warn' 5
        }
    }
    $needVisual = $false
    if ($script:lateNightRemind) {
        $script:hourCheckTick++
        if ($script:hourCheckTick -ge 30) {
            $script:hourCheckTick = 0
            $curH = [DateTime]::Now.Hour
            if ($curH -ne $script:lastHourChecked) {
                $prevLate = ($script:lastHourChecked -ge 23 -or $script:lastHourChecked -lt 5)
                $curLate  = ($curH -ge 23 -or $curH -lt 5)
                $script:lastHourChecked = $curH
                if ($curLate -ne $prevLate) { $needVisual = $true }
            }
        }
    }

    $changed = $false
    $mt = [IO.File]::GetLastWriteTimeUtc($StateFile)
    if ($mt.Year -gt 1601) {
        if ($mt -ne $script:lastStateMtime) {
            $changed = $true
            $st = Read-JsonSafe $StateFile
            if ($st) {
                $script:lastStateMtime = $mt
                if (-not ($st -is [System.Collections.IDictionary])) { return }
                if ($st.ContainsKey('enabled') -and -not [bool]$st['enabled']) { $script:closingBySystem = $true; $win.Close(); return }
                $prevDnd = $script:dnd
                Apply-StateFields $st
                if ($script:dnd -and -not $prevDnd) { Hide-Bubble }
                $errBubbled = $false
                $script:tickFsBusy = $null
                $wVal = $st['working']
                if ($null -ne $wVal) {
                    $prevWork = $script:working
                    $nextWork = [bool]$wVal
                    $script:working = $nextWork
                    if ($nextWork -and -not $prevWork) {
                        $script:workStartUtc = [DateTime]::UtcNow
                    } elseif (-not $nextWork -and $prevWork) {
                        $elapsed = if ($script:workStartUtc -ne [DateTime]::MinValue) { [Math]::Max(0.0, ([DateTime]::UtcNow - $script:workStartUtc).TotalSeconds) } else { 0 }
                        $script:workStartUtc = [DateTime]::MinValue
                        $tdVal = $st['turnDurationSec']
                        $tdParsed = 0.0
                        $dur = if ($null -ne $tdVal -and [double]::TryParse([string]$tdVal, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$tdParsed) -and -not [double]::IsNaN($tdParsed) -and -not [double]::IsInfinity($tdParsed) -and $tdParsed -ge 0) { $tdParsed } else { $elapsed }
                        if ($script:workCompanion -and -not $script:dnd -and -not (Test-FsBusyCached)) {
                            if ($script:turnState -eq 'failed') {
                                $failMsg = Get-Str $st 'errorLine' (Get-Str $st 'workFailLine' '嗚嗚……這輪任務執行失敗了，主人快回來檢查一下喵！')
                                Show-Bubble '任務異常' $failMsg 'error' 6
                                Play-Snd 'done'
                                $errBubbled = $true
                            } elseif ($script:turnState -ne 'interrupted' -and $dur -ge 8) {
                                $doneMsg = Get-Str $st 'workDoneLine' '叮咚！這輪任務完成啦，主人快來驗收成果喵～'
                                Show-Bubble '任務完成' $doneMsg 'normal' 5
                                Start-PetHappy 2800
                                Play-Snd 'done'
                            }
                        }
                    }
                }
                $newErrLine = Get-Str $st 'errorLine' ''
                if ($newErrLine -ne $script:lastErrorLine) {
                    $script:lastErrorLine = $newErrLine
                    if ($newErrLine -and -not $errBubbled -and -not $script:dnd -and -not (Test-FsBusyCached)) {
                        Show-Bubble '請求異常' $newErrLine 'error' 7
                        Play-Snd 'done'
                    }
                }
                $nextFlowAct = [int](Get-Num $st 'flowActiveJobs' 0)
                if ($script:lastFlowActive -gt 0 -and $nextFlowAct -eq 0 -and $script:workCompanion -and -not $script:dnd -and -not (Test-FsBusyCached)) {
                    $fDoneSt = Get-Str $st 'flowLastDoneStatus' ''
                    $fDoneMsg = Get-Str $st 'flowDoneLine' '叮咚！Google Flow 生成完成啦，主人快去看看作品喵～'
                    if ($fDoneSt -eq 'failed') {
                        Show-Bubble 'Google Flow 失敗' $fDoneMsg 'error' 6
                    } else {
                        Show-Bubble 'Google Flow 完成' $fDoneMsg 'normal' 5
                    }
                    Start-PetHappy 2800
                    Play-Snd 'done'
                }
                $script:lastFlowActive = $nextFlowAct
                Update-CatVisual
                $needVisual = $false
                $rId = Get-Str $st 'resetPosId' ''
                if ($rId -and $rId -ne $script:lastResetPosId) {
                    $script:lastResetPosId = $rId
                    Place-DefaultCorner
                    Save-PetPos
                    Show-Bubble '哈基米報到' (Get-Str $st 'resetGreeting' '我回到右下角陪主人寫扣啦喵～') 'normal' 5
                }
                $cId = Get-Str $st 'chatResultId' ''
                if ($cId -and $cId -ne $script:lastChatResultId) {
                    $script:lastChatResultId = $cId
                    $script:chatBusy = $false
                    $script:chatSentUtc = [DateTime]::MinValue
                    $composerInput.IsReadOnly = $false
                    Update-ComposerSendState
                    $cStatus = Get-Str $st 'chatResult' ''
                    $cText = Get-Str $st 'chatResultText' ''
                    if ($cStatus -eq 'sent') {
                        $composerInput.Clear()
                        Set-ComposerOpen $false
                        if ($cText) { Show-Bubble '新對話已建立' $cText 'normal' 5; Play-Snd 'tap' }
                    } elseif ($cText) {
                        Show-Bubble '開新對話提醒' $cText 'warn' 5
                    }
                }
                $aId = Get-Str $st 'alertId' ''
                if ($aId -and $aId -ne $script:lastAlertId) {
                    $script:lastAlertId = $aId
                    $aTag  = Get-Str $st 'alertTag' '貓貓提醒'
                    $aText = Get-Str $st 'alertText' ''
                    $aTone = Get-Str $st 'alertTone' 'warn'
                    if ($aText -and -not $script:dnd -and -not (Test-FsBusyCached)) {
                        Show-Bubble $aTag $aText $aTone 8
                        if ($st['alertSound'] -eq $true) { Play-Snd 'done' }
                    }
                }
            }
        }
    }
    if ($needVisual) { Update-CatVisual }
    if ($changed -or $script:working -or $script:chatBusy) {
        Wake-SyncTimer
    } elseif ($script:idleTicks -lt 30) {
        $script:idleTicks++
        if ($script:idleTicks -ge 30 -and $syncTimer.Interval -ne $script:tsIdle) {
            $syncTimer.Interval = $script:tsIdle
            if ($script:xunerAnimTimer -and $script:xunerAnimTimer.Interval -ne $script:tsXunerIdle) {
                $script:xunerAnimTimer.Interval = $script:tsXunerIdle
            }
            if ($script:actionAnimTimer -and $script:actionAnimTimer.Interval -ne $script:tsActionIdle) {
                $script:actionAnimTimer.Interval = $script:tsActionIdle
            }
        }
    }
})

$win.Add_Loaded({
    # Load initial state immediately so greeting uses user's persona & custom call
    $initMtime = [IO.File]::GetLastWriteTimeUtc($StateFile)
    if ($initMtime.Year -gt 1601) {
        $initSt = Read-JsonSafe $StateFile
        if ($initSt -is [System.Collections.IDictionary]) {
            if ($initSt.ContainsKey('enabled') -and -not [bool]$initSt['enabled']) {
                $script:closingBySystem = $true
                $win.Close()
                return
            }
            $script:lastStateMtime = $initMtime
            Apply-StateFields $initSt
            if ($null -ne $initSt['working']) { $script:working = [bool]$initSt['working']; if ($script:working) { $script:workStartUtc = [DateTime]::UtcNow } }
            $script:lastResetPosId   = Get-Str $initSt 'resetPosId' ''
            $script:lastAlertId      = Get-Str $initSt 'alertId' ''
            $script:lastChatResultId = Get-Str $initSt 'chatResultId' ''
            $script:lastErrorLine    = Get-Str $initSt 'errorLine' ''
            $script:lastFlowActive   = [int](Get-Num $initSt 'flowActiveJobs' 0)
        }
    }
    Update-CatVisual
    $win.UpdateLayout()
    $savedPos = Read-JsonSafe $PosFile
    try {
        if ($savedPos -and $null -ne $savedPos['centerX'] -and $null -ne $savedPos['bottom']) {
            $cx = [double]$savedPos['centerX']; $bt = [double]$savedPos['bottom']
            if ([double]::IsNaN($cx) -or [double]::IsInfinity($cx) -or [double]::IsNaN($bt) -or [double]::IsInfinity($bt)) {
                Place-DefaultCorner
            } else {
                $w = if ($win.ActualWidth -gt 20) { $win.ActualWidth } else { 140 }
                $h = if ($win.ActualHeight -gt 20) { $win.ActualHeight } else { 140 }
                $win.Left = $cx - ($w / 2.0)
                $win.Top  = $bt - $h
                Clamp-ToWorkArea
            }
        } elseif ($savedPos -and $null -ne $savedPos['left'] -and $null -ne $savedPos['top']) {
            $lx = [double]$savedPos['left']; $ty = [double]$savedPos['top']
            if ([double]::IsNaN($lx) -or [double]::IsInfinity($lx) -or [double]::IsNaN($ty) -or [double]::IsInfinity($ty)) {
                Place-DefaultCorner
            } else {
                $win.Left = $lx
                $win.Top  = $ty
                Clamp-ToWorkArea
            }
        } else {
            Place-DefaultCorner
        }
    } catch {
        Place-DefaultCorner
    }
    $isQuietStart = ($initSt -and [bool]$initSt['quietStart'])
    if (-not $script:dnd -and -not $isQuietStart -and -not (Test-FullscreenBusy)) {
        $greet = Get-Str $script:state 'greeting' '哈囉主人！左鍵戳我聽額度與數據，拖曳可以換位置，右鍵選單換裝喵～'
        Show-Bubble '哈基米登場' $greet 'normal' 6
    }
    $script:onDisplayChanged = [EventHandler]{
        param($s, $e)
        try {
            if ($win -and -not $win.Dispatcher.HasShutdownStarted) {
                $null = $win.Dispatcher.BeginInvoke([Action]{
                    $script:topClampShift = 0.0
                    $script:leftClampShift = 0.0
                    Clamp-ToWorkArea
                    Save-PetPos
                })
            }
        } catch {}
    }
    try { [Microsoft.Win32.SystemEvents]::add_DisplaySettingsChanged($script:onDisplayChanged) } catch {}
    $script:onSessionEnding = [Microsoft.Win32.SessionEndingEventHandler]{
        param($s, $e)
        $script:closingBySystem = $true
    }
    try { [Microsoft.Win32.SystemEvents]::add_SessionEnding($script:onSessionEnding) } catch {}
    $syncTimer.Start()
})

$win.Add_ContentRendered({
    if (-not $script:closingBySystem -and $win.Opacity -lt 1) { $win.Opacity = 1 }
})

$win.Add_Closing({
    if (-not $script:closingBySystem) {
        try { Patch-Settings @{ catDesktopPet = $false } } catch {}
    }
})

$win.Add_Closed({
    $syncTimer.Stop()
    $hideBubbleTimer.Stop()
    $script:happyResetTimer.Stop()
    $script:actionAnimTimer.Stop()
    $script:xunerAnimTimer.Stop()
    Set-PoseMotion ''
    Set-Breathing $false
    if ($script:onDisplayChanged) { try { [Microsoft.Win32.SystemEvents]::remove_DisplaySettingsChanged($script:onDisplayChanged) } catch {} }
    if ($script:onSessionEnding) { try { [Microsoft.Win32.SystemEvents]::remove_SessionEnding($script:onSessionEnding) } catch {} }
    foreach ($sp in $script:sounds.Values) { if ($sp) { try { $sp.Dispose() } catch {} } }
    foreach ($mp in $script:mediaPlayers.Values) { if ($mp) { try { $mp.Close() } catch {} } }
    try { if ($script:stdoutWriter) { $script:stdoutWriter.Dispose() } } catch {}
    try { if ($script:parentProc) { $script:parentProc.Dispose() } } catch {}
    try { $mutex.ReleaseMutex() } catch {}
    try { $mutex.Dispose() } catch {}
})

$null = $win.ShowDialog()
