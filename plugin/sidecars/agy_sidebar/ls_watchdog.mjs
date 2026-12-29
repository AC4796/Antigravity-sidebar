import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { isUncPath } from './json_store.mjs';
import { loopbackFetch } from './loopback_fetch.mjs';

const exec = promisify(execFile);
const procOptions = { encoding: 'utf8', timeout: 3000, windowsHide: true, maxBuffer: 32 * 1024 };
const lsName = /^language_server(?:_[a-z0-9_-]+)?(?:\.exe)?$/i;
const DARWIN_PS_RE = /^\s*(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d{4})\s+(\S+)\s+(.+)$/;
const CONN_ERR_RE = /^(?:ECONN\w*|ENET\w*|EHOST\w*|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EADDRNOTAVAIL|ERR_SOCKET_CLOSED|UND_ERR_(?:SOCKET|CLOSED|DESTROYED|CONNECT_TIMEOUT|HEADERS_TIMEOUT))$/;
const LOCAL_ADDR_RE = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/;
const BAD_ADDR_RE = /[\s\x00-\x1f\x7f/?#@]/;
const LINE_SPLIT_RE = /\r?\n/;
const DIGITS_RE = /^\d+$/;
const WIN_DRIVE_RE = /^[A-Za-z]:[\\/]/;
const safeWinRoot = (raw) => (typeof raw === 'string' && raw.trim() && !raw.includes('\0') && !isUncPath(raw) && WIN_DRIVE_RE.test(raw.trim()) ? raw.trim() : '');
const WIN_PS_SHELL = join(safeWinRoot(process.env.SystemRoot) || safeWinRoot(process.env.WINDIR) || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const DARWIN_OPTS = process.platform === 'darwin' ? { ...procOptions, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } } : null;
const NOOP = () => {};
const EMPTY_OPTS = Object.freeze({});
const EMPTY_ARR = Object.freeze([]);
const DEFAULT_NOW = () => performance.now();
const UNBOUND_PROBE = () => 'unbound';

// Read the actual launch chain, not the latest hub file or current port owner.
// Stop at a reused parent PID; birth values are comparable only on the same OS.
async function processRows(pid, ancestors) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return EMPTY_ARR;
  const limit = ancestors ? 6 : 1;
  if (process.platform === 'win32') {
    const script = ancestors
      ? `$ErrorActionPreference='Stop'; $n=${pid};
      for($i=0; $i -lt ${limit} -and $n -gt 0; $i++){
        $p=$null; try{$p=[Diagnostics.Process]::GetProcessById($n)}catch{break}
        try{
          try{$birth=$p.StartTime.ToFileTimeUtc()}catch{break}; if(!$birth){break}
          $nm=$p.ProcessName; Write-Output ("{0}|{1}|{2}" -f $n,$birth,$nm)
          if($i+1 -ge ${limit} -or $nm -match '^language_server($|_)'){break}
          $row=Get-CimInstance Win32_Process -Filter "ProcessId=$n" -Property ParentProcessId
          if(!$row -or $p.HasExited){break}; $n=$row.ParentProcessId
        }finally{if($p){$p.Dispose()}}
      }`
      : `$ErrorActionPreference='Stop'; $p=$null; try{$p=[Diagnostics.Process]::GetProcessById(${pid}); $b=$p.StartTime.ToFileTimeUtc(); if($b){Write-Output ("{0}|{1}|{2}" -f ${pid},$b,$p.ProcessName)}}catch{}finally{if($p){$p.Dispose()}}`;
    const { stdout } = await exec(WIN_PS_SHELL, ['-NoProfile', '-NonInteractive', '-Command', script], procOptions);
    const lines = stdout.trim().split(LINE_SPLIT_RE);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const parts = line.split('|');
      if (parts.length < 3 || !DIGITS_RE.test(parts[0]) || !DIGITS_RE.test(parts[1])) continue;
      out.push({ pid: Number(parts[0]), birth: BigInt(parts[1]), name: parts[2] });
    }
    return out;
  }
  const rows = [];
  while (pid > 0 && rows.length < limit) {
    let birth, name, parent, dead;
    if (process.platform === 'linux') {
      const stat = await readFile('/proc/' + pid + '/stat', 'utf8');
      const end = stat.lastIndexOf(')');
      if (end < 0) break;
      name = stat.slice(stat.indexOf('(') + 1, end);
      const fields = stat.slice(end + 2).split(' '); // state (field 3) through starttime (22)
      if (fields.length < 20 || !DIGITS_RE.test(fields[19])) break;
      parent = Number(fields[1]); birth = BigInt(fields[19]); dead = fields[0] === 'Z' || fields[0] === 'X';
    } else if (process.platform === 'darwin') {
      const { stdout } = await exec('/bin/ps', ['-p', String(pid), '-o', 'ppid=,lstart=,state=,comm='], DARWIN_OPTS);
      const match = DARWIN_PS_RE.exec(stdout.trim());
      if (!match) break;
      const parsedMs = Date.parse(match[2] + ' GMT'); if (!Number.isFinite(parsedMs)) break;
      parent = Number(match[1]); birth = BigInt(parsedMs);
      dead = match[3].includes('Z'); name = basename(match[4]);
    } else break;
    rows.push({ pid, birth, name, dead });
    if (dead || lsName.test(name)) break;
    pid = parent;
  }
  return rows;
}

export function createOwnerProbe(options) {
  const {
    rows: rawRows = processRows,
    exists: rawExists = pid => process.kill(pid, 0),
    verifyEvery = process.platform === 'linux' ? 1 : process.platform === 'win32' ? 30 : 10,
  } = (options && typeof options === 'object' ? options : EMPTY_OPTS);
  const rows = typeof rawRows === 'function' ? rawRows : processRows;
  const exists = typeof rawExists === 'function' ? rawExists : (pid => process.kill(pid, 0));
  let owner, gone = false, ticks = 0;
  const rawStride = typeof verifyEvery === 'number' ? verifyEvery : (typeof verifyEvery === 'string' && verifyEvery.length <= 32 && verifyEvery.trim() ? Number(verifyEvery) : NaN);
  const stride = Number.isFinite(rawStride) && rawStride >= 1 ? Math.floor(rawStride) : 1;
  return async () => {
    if (gone) return 'gone';
    try {
      if (!owner) {
        const chain = await rows(process.pid, true);
        if (!Array.isArray(chain) || chain[0]?.pid !== process.pid) return 'unbound';
        for (let i = 1; i < chain.length; i++) {
          const row = chain[i];
          if (!row || typeof row !== 'object' || row.birth > chain[i - 1].birth) break;
          if (typeof row.name === 'string' && lsName.test(row.name)) {
            owner = row; gone = !!row.dead;
            console.log('[agy-sidebar] 看門狗已綁定至原始語言伺服器');
            break;
          }
        }
        return gone ? 'gone' : owner ? 'alive' : 'unbound';
      }
      exists(owner.pid); // ESRCH means gone; EPERM is not evidence of death.
      if (++ticks % stride !== 0) return 'alive';
      const actualRows = await rows(owner.pid, false);
      const actual = Array.isArray(actualRows) ? actualRows[0] : null;
      if (!actual || typeof actual !== 'object') return 'unknown';
      gone = !!actual.dead || actual.birth !== owner.birth || actual.name !== owner.name;
      return gone ? 'gone' : 'alive';
    } catch (error) {
      if (owner && error?.code === 'ESRCH') {
        gone = true; return 'gone';
      }
      return owner ? 'unknown' : 'unbound';
    }
  };
}

// An AggregateError can contain IPv4 and IPv6 failures with no top-level code.
// Unknown leaf errors cannot prove loss of the server. Avoid cycling through causes.
export function connectionFailed(error, seen = null, depth = 0) {
  if (!error || typeof error !== 'object' || depth > 16) return false;
  if (seen?.has(error)) return false;
  const hasErrors = Array.isArray(error.errors) && error.errors.length > 0;
  if (!hasErrors && (error.name === 'TimeoutError' || (typeof error.code === 'string' && CONN_ERR_RE.test(error.code)))) return true;
  if (!hasErrors && !error.cause) return false;
  if (!seen) seen = new Set();
  seen.add(error);
  try {
    if (hasErrors) {
      const lim = Math.min(error.errors.length, 32);
      for (let i = 0; i < lim; i++) {
        if (!connectionFailed(error.errors[i], seen, depth + 1)) return false;
      }
      return true;
    }
    return connectionFailed(error.cause, seen, depth + 1);
  } finally {
    seen.delete(error);
  }
}

export function startLsWatchdog(address, shutdown, options) {
  if (!address || typeof address !== 'string' || address.includes('\0') || typeof shutdown !== 'function') return NOOP;
  address = address.trim();
  if (!address || BAD_ADDR_RE.test(address) || !LOCAL_ADDR_RE.test(address)) return NOOP;
  const portIdx = address.lastIndexOf(':');
  const portNum = portIdx >= 0 ? Number(address.slice(portIdx + 1)) : NaN;
  if (!Number.isSafeInteger(portNum) || portNum < 1 || portNum > 65535) return NOOP;
  const {
    fetchImpl: rawFetchImpl = loopbackFetch,
    schedule: rawSchedule = setInterval,
    cancel: rawCancel = clearInterval,
    now: rawNow = DEFAULT_NOW,
    ownerProbe: rawOwnerProbe = createOwnerProbe(),
  } = (options && typeof options === 'object' ? options : EMPTY_OPTS);
  const fetchImpl = typeof rawFetchImpl === 'function' ? rawFetchImpl : loopbackFetch;
  const schedule = typeof rawSchedule === 'function' ? rawSchedule : setInterval;
  const cancel = typeof rawCancel === 'function' ? rawCancel : clearInterval;
  const now = typeof rawNow === 'function' ? rawNow : DEFAULT_NOW;
  const ownerProbe = typeof rawOwnerProbe === 'function' ? rawOwnerProbe : UNBOUND_PROBE;
  const probeUrl = 'http://' + address + '/';
  let failures = 0, firstFailure = null, stopped = false, busy = false;
  // Capture at launch, even if the owner disappears before the first interval.
  let ready = Promise.resolve().then(() => (stopped ? 'unbound' : ownerProbe())).catch(() => 'unbound');
  const stop = () => { if (!stopped) { stopped = true; cancel(timer); } };
  const timer = schedule(async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      if (ready) { await ready; ready = null; }
      if (stopped) return;
      let state; try { state = await ownerProbe(); } catch { state = 'unbound'; }
      if (state === 'unbound') {
        try {
          // No credentials; a redirect proves liveness without contacting its target.
          const probeRes = await fetchImpl(probeUrl, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(3000) });
          probeRes?.body?.cancel?.().catch(NOOP);
          state = 'alive';
        } catch (error) {
          state = error?.cause?.message === 'unexpected redirect' ? 'alive' : connectionFailed(error) ? 'gone' : 'unknown';
        }
      }
      if (stopped) return;
      // Ambiguous evidence is not a consecutive failure. Once a pinned owner
      // has actually exited, createOwnerProbe remembers that fact permanently.
      if (state !== 'gone') { failures = 0; firstFailure = null; return; }
      let rawAt; try { rawAt = now(); } catch { rawAt = NaN; } const at = Number.isFinite(rawAt) ? rawAt : performance.now(); firstFailure ??= at;
      if (at < firstFailure) firstFailure = at;
      if (++failures >= 4 && at - firstFailure >= 120_000) {
        stop(); await shutdown('語言伺服器已結束');
      }
    } finally { busy = false; }
  }, 30_000);
  timer?.unref?.();
  return stop;
}
