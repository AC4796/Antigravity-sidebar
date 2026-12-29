import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { dirname } from 'node:path';
import { isUncPath } from './json_store.mjs';
const O_RDONLY_NF = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');
const WAL_MAGIC_LE = 0x377f0682;
const WAL_MAGIC_BE = 0x377f0683;
const PREFIX_BUF = Buffer.allocUnsafe(96);
const S4_HEALTH = Object.freeze({ code: 'S4' });
const STAT_BIGINT_OPTS = Object.freeze({ bigint: true, throwIfNoEntry: false });
const EMPTY_STAMP_OPTS = Object.freeze({});
const NOOP_SNAPSHOT_CACHE = Object.freeze({ health() { return null; }, read() { return null; } });

const isPositiveSize = v => (typeof v === 'bigint' ? v > 0n : (typeof v === 'number' && Number.isFinite(v) && v > 0));

export function fileStamp(path) {
  if (!path || typeof path !== 'string' || path.length > 4096 || !path.trim() || path.includes('\0') || isUncPath(path) || isUncPath(path.trim())) return null;
  try {
    const s = lstatSync(path, STAT_BIGINT_OPTS);
    if (!s || !s.isFile()) return null;
    return { size: s.size, mtimeMs: Number(s.mtimeNs / 1_000_000n), key: `${s.ino}:${s.size}:${s.mtimeNs}` };
  } catch {
    return null;
  }
}

function readPrefix(path, length) {
  if (!path || typeof path !== 'string' || path.length > 4096 || path.includes('\0') || isUncPath(path) || isUncPath(path.trim()) || length <= 0 || length > PREFIX_BUF.length) return null;
  let fd;
  try {
    const dir = dirname(path);
    if (dir && dir !== path && lstatSync(dir, STAT_BIGINT_OPTS)?.isSymbolicLink()) return null;
    const pre = lstatSync(path, STAT_BIGINT_OPTS);
    if (!pre || pre.isSymbolicLink() || !pre.isFile()) return null;
    fd = openSync(path, O_RDONLY_NF);
    if (!fstatSync(fd).isFile()) return null;
    const bytesRead = readSync(fd, PREFIX_BUF, 0, length, 0);
    return bytesRead < length ? null : PREFIX_BUF;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function dbHeaderToken(path, size) {
  if (!(typeof size === 'bigint' ? size >= 28n : (typeof size === 'number' && size >= 28))) return '';
  const header = readPrefix(path, 28);
  if (!header || header.compare(SQLITE_MAGIC, 0, 16, 0, 16) !== 0) return '';
  // Offset 24..27: SQLite file change counter (big-endian uint32), bumped on every rollback-journal write.
  return String(header.readUInt32BE(24));
}

function walHeaderToken(path, size) {
  if (!(typeof size === 'bigint' ? size >= 32n : (typeof size === 'number' && size >= 32))) return '';
  const header = readPrefix(path, 32);
  if (!header) return '';
  const magic = header.readUInt32BE(0);
  if (magic !== WAL_MAGIC_LE && magic !== WAL_MAGIC_BE) return '';
  // Offset 12..23: checkpoint sequence number (4B) + salt-1 (4B) + salt-2 (4B).
  return header.toString('hex', 12, 24);
}

function shmHeaderToken(path) {
  // Offset 0..95: two 48-byte WalIndexHdr copies containing iChange, mxFrame, aFrameCksum, and aSalt.
  // Detects WAL commits even when a non-TRUNCATE checkpoint lets new frames overwrite old -wal space
  // without changing -wal size, -wal salt, or mtimeNs. Read-only connections only touch read-marks after byte 96.
  const header = readPrefix(path, 96);
  return header ? header.toString('hex', 0, 96) : '';
}

export function sqlitePairStamp(path, options = EMPTY_STAMP_OPTS) {
  if (!path || typeof path !== 'string' || path.length > 4096 || !path.trim() || path.includes('\0') || isUncPath(path) || isUncPath(path.trim())) return null;
  const { ignoreEmptyWal = false, walPath = '', shmPath = '', dbStamp = undefined, walStamp = undefined } = (options && typeof options === 'object' ? options : EMPTY_STAMP_OPTS);
  const db = dbStamp !== undefined ? dbStamp : fileStamp(path);
  if (!db || typeof db !== 'object' || !isPositiveSize(db.size)) return null;
  const wp = typeof walPath === 'string' && walPath.length <= 4096 && walPath.trim() && !walPath.includes('\0') && !isUncPath(walPath) && !isUncPath(walPath.trim()) ? walPath.trim() : (path + '-wal');
  const sp = typeof shmPath === 'string' && shmPath.length <= 4096 && shmPath.trim() && !shmPath.includes('\0') && !isUncPath(shmPath) && !isUncPath(shmPath.trim()) ? shmPath.trim() : (path + '-shm');
  const wal = walStamp !== undefined ? (walStamp && typeof walStamp === 'object' ? walStamp : null) : fileStamp(wp);
  const walPos = Boolean(wal && isPositiveSize(wal.size));
  const activeWal = wal && (!ignoreEmptyWal || walPos) ? wal : null;
  const dbToken = dbHeaderToken(path, db.size);
  const dbKey = typeof db.key === 'string' ? db.key : '';
  const activeWalKey = typeof activeWal?.key === 'string' ? activeWal.key : '';
  const walKey = activeWal
    ? `${activeWalKey}:${walHeaderToken(wp, activeWal.size)}:${walPos ? shmHeaderToken(sp) : ''}`
    : 'no-wal';
  const dbMt = typeof db.mtimeMs === 'number' && Number.isFinite(db.mtimeMs) ? db.mtimeMs : 0;
  const walMt = typeof activeWal?.mtimeMs === 'number' && Number.isFinite(activeWal.mtimeMs) ? activeWal.mtimeMs : 0;
  return {
    key: `${dbKey}:${dbToken}|${walKey}`,
    dbKey: db.key,
    hasWal: walPos,
    mtimeMs: Math.max(dbMt, walMt),
  };
}

// Cache database-derived values only; settings, quotas and local clocks remain live.
export function createSqliteSnapshotCache(readSnapshot) {
  if (typeof readSnapshot !== 'function') return NOOP_SNAPSHOT_CACHE;
  const entries = new Map();
  let mruPath = null;
  function remember(path, entry) {
    if (mruPath === path && entries.get(path) === entry) return;
    entries.delete(path);
    entries.set(path, entry);
    mruPath = path;
    if (entries.size > 12) entries.delete(entries.keys().next().value);
  }
  return {
    health(path) { return entries.get(path)?.failures >= 10 ? S4_HEALTH : null; },
    read(path, includeTurnMetrics = true) {
      if (!path || typeof path !== 'string' || !path.trim() || path.includes('\0') || isUncPath(path)) return null;
      const cached = entries.get(path);
      const stampOpts = cached ? cached.stampOpts : { walPath: path + '-wal', shmPath: path + '-shm' };
      const stamp = sqlitePairStamp(path, stampOpts);
      if (!stamp) {
        entries.delete(path);
        if (mruPath === path) mruPath = null;
        return null;
      }
      const key = stamp.key;
      const previous = cached?.includeTurnMetrics === includeTurnMetrics ? cached : null;
      if (!cached?.failures && previous?.key === key) { if (entries.size > 1 && mruPath !== path) remember(path, cached); return previous.value; }
      try {
        const value = readSnapshot(path, includeTurnMetrics);
        // Stamp BEFORE reading: a concurrent write must be retried next poll,
        // not accidentally cached as already consumed.
        if (cached) {
          cached.key = key;
          cached.includeTurnMetrics = includeTurnMetrics;
          cached.value = value;
          cached.failures = 0;
          remember(path, cached);
        } else {
          remember(path, { key, stampOpts, includeTurnMetrics, value, failures: 0 });
        }
        return value;
      } catch {
        // An unready/temporarily busy DB may reuse only its own last good value for the same mode.
        // Do not advance the stamp, so the next poll retries it.
        if (cached) cached.failures = (cached.failures || 0) + 1;
        else remember(path, { key: undefined, stampOpts, includeTurnMetrics: undefined, value: undefined, failures: 1 });
        return previous?.value ?? null;
      }
    },
  };
}
