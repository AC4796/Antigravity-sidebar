import { randomBytes } from 'node:crypto';
import { closeSync, constants as fsConstants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

let writeSeq = 0;
const ensuredDirs = new Set();
const STAT_BIGINT_OPTS = Object.freeze({ bigint: true, throwIfNoEntry: false });
const WRITE_UTF8_OPTS = Object.freeze({ encoding: 'utf8', mode: 0o600 });
const RM_FORCE_OPTS = Object.freeze({ force: true });
const MKDIR_RECURSIVE_OPTS = Object.freeze({ recursive: true });
const EMPTY_WRITE_OPTS = Object.freeze({});
const O_NOFOLLOW = fsConstants.O_NOFOLLOW || 0;
const O_RDONLY_NF = fsConstants.O_RDONLY | O_NOFOLLOW;
const O_WRITE_EXCL_NF = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW;
const O_WRITE_TRUNC_NF = fsConstants.O_WRONLY | fsConstants.O_TRUNC | O_NOFOLLOW;
const DEFAULT_MAX_WRITE_BYTES = 4 * 1024 * 1024;
const UNC_PATH_RE = /^(?:[\\/]{2}|file:\/\/)/i;

export function isUncPath(filePath) {
  return typeof filePath === 'string' && UNC_PATH_RE.test(filePath.trim());
}

function assertSafeLocalPath(filePath) {
  if (typeof filePath !== 'string' || filePath.length > 4096 || !filePath.trim() || filePath.includes('\0')) {
    throw new TypeError('filePath must be a non-empty string');
  }
  if (isUncPath(filePath)) {
    const err = new Error('Refusing UNC/network path to prevent NTLM credential leak');
    err.code = 'EACCES';
    throw err;
  }
}

function rememberDir(dir) {
  const preDir = lstatSync(dir, STAT_BIGINT_OPTS);
  if (preDir?.isSymbolicLink()) {
    const symErr = new Error('Refusing to write inside symlink directory');
    symErr.code = 'ELOOP';
    throw symErr;
  }
  if (!preDir) mkdirSync(dir, MKDIR_RECURSIVE_OPTS);
  const postDir = lstatSync(dir, STAT_BIGINT_OPTS);
  if (postDir?.isSymbolicLink()) {
    const symErr = new Error('Refusing to write inside symlink directory');
    symErr.code = 'ELOOP';
    throw symErr;
  }
  if (ensuredDirs.size >= 32) ensuredDirs.delete(ensuredDirs.values().next().value);
  ensuredDirs.add(dir);
}

function writeExclusiveNoFollow(tmpPath, text) {
  const fd = openSync(tmpPath, O_WRITE_EXCL_NF, 0o600);
  try {
    writeFileSync(fd, text, 'utf8');
  } finally {
    try { closeSync(fd); } catch {}
  }
}

export function fileStampKey(filePath) {
  if (!filePath || typeof filePath !== 'string' || filePath.length > 4096 || !filePath.trim() || filePath.includes('\0') || isUncPath(filePath)) return '';
  try {
    const st = lstatSync(filePath, STAT_BIGINT_OPTS);
    return st && !st.isSymbolicLink() && st.isFile() ? `${st.ino}:${st.size}:${st.mtimeNs}` : '';
  } catch {
    return '';
  }
}

export function stampByteSize(stamp) {
  if (typeof stamp !== 'string' || !stamp || stamp.length > 128) return 0;
  const i1 = stamp.indexOf(':');
  const i2 = i1 >= 0 ? stamp.indexOf(':', i1 + 1) : -1;
  if (i2 <= i1) return 0;
  const n = Number(stamp.slice(i1 + 1, i2));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function atomicWriteJson(filePath, data, opts) {
  assertSafeLocalPath(filePath);
  const { compact = false, rawText = null, wantStamp = true, maxBytes = DEFAULT_MAX_WRITE_BYTES } = (opts && typeof opts === 'object' ? opts : EMPTY_WRITE_OPTS);
  const dir = dirname(filePath);
  if (!ensuredDirs.has(dir)) rememberDir(dir);
  else if (lstatSync(dir, STAT_BIGINT_OPTS)?.isSymbolicLink()) {
    ensuredDirs.delete(dir);
    const symErr = new Error('Refusing to write inside symlink directory');
    symErr.code = 'ELOOP';
    throw symErr;
  }
  let text;
  if (typeof rawText === 'string') {
    text = rawText;
  } else {
    const json = compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
    text = compact ? (json ?? 'null') : `${json ?? 'null'}\n`;
  }
  const writeLimit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : DEFAULT_MAX_WRITE_BYTES;
  if (Buffer.byteLength(text, 'utf8') > writeLimit) {
    const err = new Error(`JSON payload exceeds maxBytes (${writeLimit})`);
    err.code = 'EFBIG';
    throw err;
  }
  writeSeq = (writeSeq + 1) & 0x7fffffff;
  const rand = randomBytes(6).toString('hex');
  const tmp = `${filePath}.${process.pid}.${writeSeq}.${rand}.tmp`;
  try {
    try {
      writeExclusiveNoFollow(tmp, text);
    } catch (err) {
      if (err?.code === 'ENOENT') {
        ensuredDirs.delete(dir);
        rememberDir(dir);
        writeExclusiveNoFollow(tmp, text);
      } else {
        throw err;
      }
    }
    try {
      renameSync(tmp, filePath);
    } catch (err) {
      if (err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') {
        const existing = lstatSync(filePath, STAT_BIGINT_OPTS);
        if (existing?.isSymbolicLink()) {
          const symErr = new Error('Refusing to overwrite symlink target');
          symErr.code = 'ELOOP';
          throw symErr;
        }
        if (existing && !existing.isFile()) {
          const typeErr = new Error('Refusing to overwrite non-regular file');
          typeErr.code = 'EINVAL';
          throw typeErr;
        }
        const fd = openSync(filePath, O_WRITE_TRUNC_NF, 0o600);
        try { writeFileSync(fd, text, WRITE_UTF8_OPTS); } finally { try { closeSync(fd); } catch {} }
        try { rmSync(tmp, RM_FORCE_OPTS); } catch {}
      } else {
        throw err;
      }
    }
  } catch (err) {
    try { rmSync(tmp, RM_FORCE_OPTS); } catch {}
    throw err;
  }
  return wantStamp ? fileStampKey(filePath) : '';
}

export function readJsonFile(filePath, maxBytes = 0) {
  assertSafeLocalPath(filePath);
  const dir = dirname(filePath);
  const dirSt = dir && dir !== filePath ? lstatSync(dir, STAT_BIGINT_OPTS) : null;
  if (dirSt?.isSymbolicLink()) {
    const symErr = new Error('Refusing to read inside symlink directory');
    symErr.code = 'ELOOP';
    throw symErr;
  }
  const preSt = lstatSync(filePath, STAT_BIGINT_OPTS);
  if (preSt?.isSymbolicLink()) {
    const symErr = new Error('Refusing to read symlink target');
    symErr.code = 'ELOOP';
    throw symErr;
  }
  if (preSt && !preSt.isFile()) {
    const err = new Error('Target is not a regular file');
    err.code = 'EINVAL';
    throw err;
  }
  const fd = openSync(filePath, O_RDONLY_NF);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      const err = new Error('Target is not a regular file');
      err.code = 'EINVAL';
      throw err;
    }
    if (Number.isFinite(maxBytes) && maxBytes > 0 && st.size > Math.floor(maxBytes)) {
      const err = new Error(`JSON file exceeds maxBytes (${maxBytes})`);
      err.code = 'EFBIG';
      throw err;
    }
    const raw = readFileSync(fd, 'utf8');
    return JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw);
  } finally {
    try { closeSync(fd); } catch {}
  }
}
