import { DatabaseSync } from 'node:sqlite';
import { lstatSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
const STAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });
const DB_UNC_RE = /^(?:[\\/]{2}|file:\/\/)/i;
function assertNotSymlinkDb(p) {
  if (typeof p === 'string' && p.length > 2048) { const err = new TypeError('Database path must be a non-empty string'); err.code = 'EINVAL'; throw err; }
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) {
    const err = new TypeError('Database path must be a non-empty string');
    err.code = 'EINVAL';
    throw err;
  }
  p = p.trim();
  if (DB_UNC_RE.test(p)) {
    const err = new Error('Refusing UNC database path');
    err.code = 'EACCES';
    throw err;
  }
  const dir = dirname(p);
  const dirSt = dir && dir !== p ? lstatSync(dir, STAT_NO_THROW) : null;
  const st = lstatSync(p, STAT_NO_THROW);
  const walSt = lstatSync(p + '-wal', STAT_NO_THROW);
  const shmSt = lstatSync(p + '-shm', STAT_NO_THROW);
  if ((dirSt && dirSt.isSymbolicLink()) || (st && st.isSymbolicLink()) || (walSt && walSt.isSymbolicLink()) || (shmSt && shmSt.isSymbolicLink())) {
    const err = new Error('Refusing to open symlinked database');
    err.code = 'ELOOP';
    throw err;
  }
  if ((st && !st.isFile()) || (walSt && !walSt.isFile()) || (shmSt && !shmSt.isFile())) {
    const err = new Error('Refusing to open non-regular database file');
    err.code = 'EINVAL';
    throw err;
  }
}
import { pathToFileURL } from 'node:url';
import { summarizeConversationSpeed, summarizeGeneration, summarizeTurnQueue } from './metrics.mjs';
import { classifyRequestError, extractStepErrorText } from './errors.mjs';
import { summarizeSubagentExecution, summarizeSubagentTurnMetrics, summarizeTurnMetrics } from './turn_metrics.mjs';

let _vNext = 0;
function readVarintVal(buf, offset) {
  const len = buf.length;
  if (offset >= len) throw new RangeError('Truncated protobuf varint');
  const b0 = buf[offset];
  if (b0 < 0x80) { _vNext = offset + 1; return b0; }
  let fast = b0 & 0x7f;
  let shift = 7;
  let i = offset + 1;
  while (i < len && shift <= 21) {
    const b = buf[i++];
    fast |= (b & 0x7f) << shift;
    if (b < 0x80) { _vNext = i; return fast; }
    shift += 7;
  }
  if (i < len && buf[i] < 0x80) { _vNext = i + 1; return fast + buf[i] * 268435456; }
  let val = BigInt(fast);
  let bShift = BigInt(shift);
  while (i < len && i - offset < 10) {
    const b = buf[i++];
    if (i - offset === 10 && b > 1) throw new RangeError('Invalid 64-bit protobuf varint');
    val |= BigInt(b & 0x7f) << bShift;
    if (b < 0x80) { _vNext = i; return Number(val); }
    bShift += 7n;
  }
  throw new RangeError('Truncated protobuf varint');
}

const EMPTY_MAP = new Map();
const EMPTY_BUF = Buffer.alloc(0);
const pbView = value => (Buffer.isBuffer(value) ? value : value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : EMPTY_BUF);
const pbUtf8Val = value => (Buffer.isBuffer(value) ? value.toString('utf8') : value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('utf8') : '');

function pbSkipValue(buf, i, wt) {
  const n = buf.length;
  if (wt === 0) { const end = i + 10 < n ? i + 10 : n; while (i < end) { if (buf[i++] < 0x80) return i; } return -1; }
  if (wt === 2) {
    const len = readVarintVal(buf, i);
    const nextI = _vNext;
    if (len < 0 || nextI + len > n) return -1;
    return nextI + len;
  }
  if (wt === 5) return i + 4 <= n ? i + 4 : -1;
  if (wt === 1) return i + 8 <= n ? i + 8 : -1;
  return -1;
}

// Zero-allocation wire scan for two-varint messages (Timestamp / Duration: field 1 = sec, field 2 = nanos)
let _tp1 = null;
let _tp2 = 0;
function pbTwoPart(buf) {
  const b = pbView(buf);
  const n = b.length;
  if (n === 0) return false;
  let f1 = null;
  let f2 = 0;
  let hasF2 = false;
  let i = 0;
  while (i < n) {
    try {
      const tag = readVarintVal(b, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (wt === 0 && (fn === 1 || fn === 2)) {
        const val = readVarintVal(b, i);
        i = _vNext;
        if (fn === 1) f1 = val;
        else { f2 = val; hasF2 = true; }
        if (f1 !== null && hasF2) break;
      } else {
        i = pbSkipValue(b, i, wt);
        if (i < 0) break;
      }
    } catch { break; }
  }
  if (f1 === null && f2 === 0) return false;
  _tp1 = f1;
  _tp2 = f2;
  return true;
}

// Zero-allocation wire scan for first length-delimited submessage of targetField
function pbFirstLen(buf, targetField) {
  const b = pbView(buf);
  const n = b.length;
  let i = 0;
  while (i < n) {
    try {
      const tag = readVarintVal(b, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (wt === 2 && fn === targetField) {
        const len = readVarintVal(b, i);
        const nI = _vNext;
        if (len < 0 || nI + len > n) return EMPTY_BUF;
        return b.subarray(nI, nI + len);
      }
      i = pbSkipValue(b, i, wt);
      if (i < 0) break;
    } catch { break; }
  }
  return EMPTY_BUF;
}

// Zero-allocation wire scan for first varint of targetField
function pbFirstVarint(buf, targetField) {
  const b = pbView(buf);
  const n = b.length;
  let i = 0;
  while (i < n) {
    try {
      const tag = readVarintVal(b, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (wt === 0 && fn === targetField) return readVarintVal(b, i);
      i = pbSkipValue(b, i, wt);
      if (i < 0) break;
    } catch { break; }
  }
  return undefined;
}
const pbFirstSeconds = buf => pbFirstVarint(buf, 1);

const stepCreatedAtSec = meta => pbFirstSeconds(pbFirstLen(meta, 1));

export function parsePbMap(buf) {
  if (!buf || !(buf instanceof Uint8Array) || buf.length === 0) return EMPTY_MAP;
  const fields = new Map();
  let i = 0;
  let fieldCount = 0;
  const n = buf.length;
  while (i < n) {
    if (++fieldCount > 65_536) break;
    try {
      const tag = readVarintVal(buf, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      let val;
      if (wt === 0) {
        val = readVarintVal(buf, i);
        i = _vNext;
      } else if (wt === 2) {
        const len = readVarintVal(buf, i);
        i = _vNext;
        if (len < 0 || i + len > n) break;
        val = buf.subarray(i, i + len);
        i += len;
      } else if (wt === 5) {
        if (i + 4 > n) break;
        val = buf.subarray(i, i + 4);
        i += 4;
      } else if (wt === 1) {
        if (i + 8 > n) break;
        val = buf.subarray(i, i + 8);
        i += 8;
      } else {
        break;
      }
      let list = fields.get(fn);
      if (!list) { list = [val]; fields.set(fn, list); }
      else list.push(val);
    } catch {
      break;
    }
  }
  return fields;
}

const TERMINAL_STEP_STATUSES = new Set([3, 6, 7, 12]);
const EMPTY_ARR = Object.freeze([]);
const LAST_STEP_INDEX_BUF = Buffer.from('last_step_index');
const NO_REQ_ERROR = Object.freeze(classifyRequestError());
const EMPTY_LATEST_TURN = Object.freeze({ uncachedIn: 0, cachedIn: 0, contextTokens: 0, outTokens: 0, thinkTokens: 0 });
function pbEpochMs(value) {
  if (!value) return null;
  return pbTwoPart(value) && _tp1 !== null ? _tp1 * 1000 + _tp2 / 1e6 : null;
}
function pbDurationSec(buf) {
  if (buf === null) return null;
  if (!pbTwoPart(buf)) return 0;
  return (_tp1 || 0) + _tp2 / 1e9;
}

const EMPTY_COUNTERS = Object.freeze({ f2: 0, f3: 0, f5: 0, f9: 0, f10: 0, has3: false, reported: false });
function parseTokenCounters(buf) {
  if (!buf || !buf.length) return EMPTY_COUNTERS;
  let f2 = 0, f3 = 0, f5 = 0, f9 = 0, f10 = 0;
  let has2 = false, has3 = false, has5 = false, has9 = false, has10 = false;
  for (let i = 0, n = buf.length; i < n;) {
    try {
      const tag = readVarintVal(buf, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (wt === 0 && (fn === 2 || fn === 3 || fn === 5 || fn === 9 || fn === 10)) {
        const v = readVarintVal(buf, i);
        i = _vNext;
        const safe = Number.isSafeInteger(v) ? v : 0;
        if (fn === 2 && !has2) { f2 = safe; has2 = true; }
        else if (fn === 3 && !has3) { f3 = safe; has3 = true; }
        else if (fn === 5 && !has5) { f5 = safe; has5 = true; }
        else if (fn === 9 && !has9) { f9 = safe; has9 = true; }
        else if (fn === 10 && !has10) { f10 = safe; has10 = true; }
      } else {
        i = pbSkipValue(buf, i, wt);
        if (i < 0) break;
      }
    } catch { break; }
  }
  const reported = has2 || has3 || has5 || has9 || has10;
  return reported ? { f2, f3, f5, f9, f10, has3, reported: true } : EMPTY_COUNTERS;
}

const NULL_TOKEN_USAGE = Object.freeze({ read: null, cachedRead: null, uncachedRead: null, write: null, thinking: null });
function recordedTokenUsage(c, confirmedZero = false) {
  if (!confirmedZero && !c.reported) return NULL_TOKEN_USAGE;
  const splitMatches = c.f3 === c.f9 + c.f10;
  return {
    read: c.f2 + c.f5,
    cachedRead: c.f5,
    uncachedRead: c.f2,
    write: splitMatches ? c.f10 : null,
    thinking: splitMatches ? c.f9 : null,
  };
}

export function parseGenRow(idx, data, includeTurnMetrics = true) {
  const topBuf = pbView(data);
  let m1Raw = null;
  let stepIndices = EMPTY_ARR;
  let hasTop5 = false;
  for (let i = 0, n = topBuf.length; i < n;) {
    try {
      const tag = readVarintVal(topBuf, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (fn === 1 && wt === 2) {
        const len = readVarintVal(topBuf, i);
        i = _vNext;
        if (len < 0 || i + len > n) break;
        if (!m1Raw) m1Raw = topBuf.subarray(i, i + len);
        i += len;
      } else if (fn === 2 && wt === 0) {
        const stepIdx = readVarintVal(topBuf, i);
        i = _vNext;
        if (stepIndices === EMPTY_ARR) stepIndices = [stepIdx];
        else stepIndices.push(stepIdx);
      } else if (fn === 2 && wt === 2) {
        const len = readVarintVal(topBuf, i);
        i = _vNext;
        if (len < 0 || i + len > n) break;
        let off = i;
        const end = i + len;
        i = end;
        if (stepIndices === EMPTY_ARR && off < end) stepIndices = [];
        while (off < end) {
          try {
            const stepIdx = readVarintVal(topBuf, off);
            stepIndices.push(stepIdx);
            off = _vNext;
          } catch { break; }
        }
      } else {
        const nextI = pbSkipValue(topBuf, i, wt);
        if (nextI < 0) break;
        if (fn === 5) hasTop5 = true;
        i = nextI;
      }
    } catch { break; }
  }
  if (!m1Raw) return null;
  let usageRaw = null, f9Raw = null, f11Raw = null, f12Raw = null;
  let modelRespRaw = null, modelDispRaw = null;
  let retries = EMPTY_ARR;
  let retryCountRaw;
  let hasRetryCount = false;
  let lastStepIndex = -1;
  let foundLastStep = false;
  for (let i = 0, n = m1Raw.length; i < n;) {
    try {
      const tag = readVarintVal(m1Raw, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (wt === 2 && (fn === 4 || fn === 9 || fn === 11 || fn === 12 || fn === 17 || fn === 19 || fn === 20 || fn === 21)) {
        const len = readVarintVal(m1Raw, i);
        i = _vNext;
        if (len < 0 || i + len > n) break;
        const slice = m1Raw.subarray(i, i + len);
        i += len;
        if (fn === 4 && usageRaw === null) usageRaw = slice;
        else if (fn === 9 && f9Raw === null) f9Raw = slice;
        else if (fn === 11 && f11Raw === null) f11Raw = slice;
        else if (fn === 12 && f12Raw === null) f12Raw = slice;
        else if (fn === 17) {
          if (retries === EMPTY_ARR) retries = [slice];
          else retries.push(slice);
        } else if (fn === 19 && modelRespRaw === null && slice.length) modelRespRaw = slice.length > 256 ? slice.subarray(0, 256) : slice;
        else if (fn === 21 && modelDispRaw === null && slice.length) modelDispRaw = slice.length > 256 ? slice.subarray(0, 256) : slice;
        else if (fn === 20 && !foundLastStep) {
          const kBuf = pbFirstLen(slice, 1);
          if (kBuf.length === 15 && kBuf.equals(LAST_STEP_INDEX_BUF)) {
            const rawVal = pbUtf8Val(pbFirstLen(slice, 2));
            const num = rawVal ? Number(rawVal) : NaN;
            if (Number.isFinite(num)) lastStepIndex = num;
            foundLastStep = true;
          }
        }
      } else if (wt === 0 && fn === 14 && !hasRetryCount) {
        retryCountRaw = readVarintVal(m1Raw, i);
        i = _vNext;
        hasRetryCount = true;
      } else {
        i = pbSkipValue(m1Raw, i, wt);
        if (i < 0) break;
      }
    } catch { break; }
  }
  const usage = parseTokenCounters(usageRaw);

  const uncachedIn = usage.f2;
  const cachedIn = usage.f5;
  const thinkTokens = usage.f9;
  const outTokens = usage.f10;
  const contextTokens = uncachedIn + cachedIn;
  const ttft = pbDurationSec(f11Raw);
  const streaming = pbDurationSec(f12Raw);
  // Verified against the installed ChatModelMetadata/RetryInfo descriptors and
  // 11 real RPC retry errors: ChatModelMetadata.retry_infos=17, RetryInfo.error=3.
  // Read the FINAL retry only; an earlier failed attempt must not survive success.
  const lastRetry = retries.length ? retries[retries.length - 1] : null;
  const lastRetryErrBuf = lastRetry ? pbFirstLen(lastRetry, 3) : EMPTY_BUF;
  const requestError = lastRetryErrBuf.length ? classifyRequestError(pbUtf8Val(lastRetryErrBuf)) : NO_REQ_ERROR;
  // Proto usage.3 is TOTAL output; usage.9 and .10 are thinking and reply.
  // Missing usage/preflight rows must not become a fake zero-token result.
  const hasOutput = usageRaw !== null && (usage.has3 || (ttft !== null && streaming !== null));
  let attempts = EMPTY_ARR;
  let missingAttempts = 0;
  let pendingAttempt = false;
  if (includeTurnMetrics) {
    const retryCount = Number.isInteger(retryCountRaw) && retryCountRaw >= 0 && retryCountRaw <= 0x7fffffff ? retryCountRaw : 0;
    const hasAttempt = retries.length > 0 || hasOutput || ttft !== null || streaming !== null || hasTop5 || retryCount > 0;
    if (retries.length) {
      attempts = new Array(retries.length);
      for (let index = 0; index < retries.length; index++) {
        const retryBuf = retries[index];
        const counters = parseTokenCounters(pbFirstLen(retryBuf, 2));
        const finalSuccess = index === retries.length - 1 && !lastRetryErrBuf.length && hasOutput;
        attempts[index] = { usage: recordedTokenUsage(finalSuccess && !counters.reported ? usage : counters, finalSuccess) };
      }
    } else if (hasAttempt) {
      attempts = [{ usage: recordedTokenUsage(usage, hasOutput) }];
    }
    if (hasAttempt) missingAttempts = Math.max(0, retryCount + 1 - attempts.length);
    pendingAttempt = !hasAttempt && stepIndices.length > 0;
  }

  const rawMaxCtx = f9Raw !== null ? pbFirstVarint(pbFirstLen(f9Raw, 10), 4) : undefined;
  const maxContextTokens = Number.isSafeInteger(rawMaxCtx) ? rawMaxCtx : 0;

  return {
    turn: idx,
    uncachedIn,
    cachedIn,
    contextTokens,
    outTokens,
    thinkTokens,
    maxContextTokens,
    lastStepIndex,
    stepIndices,
    requestError,
    attempts,
    missingAttempts,
    pendingAttempt,
    modelDisplayName: (modelDispRaw ? modelDispRaw.toString('utf8').trim() : '') || (modelRespRaw ? modelRespRaw.toString('utf8').trim() : ''),
    generation: {
      requestIndex: idx, ttft, streaming,
      output: hasOutput ? usage.f3 : null,
      reply: hasOutput ? outTokens : null,
      thinking: hasOutput ? thinkTokens : null,
    },
  };
}


function findTrailingErrorStepIdx(steps) {
  let errIdx = -1;
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.step_type === 17) { errIdx = s.idx; break; }
    // A newer streaming or completed planner step means the turn recovered after any older error
    if (s.step_type === 15 && (s.status === 8 || (s.status === 3 && s.generatingAtMs > 0))) break;
  }
  return errIdx;
}

function visibleLocalRequestError(request, steps) {
  const error = request?.requestError ?? NO_REQ_ERROR;
  if (error.kind === 'none' || !request.stepIndices.length) return error;
  // Steps can show the next response streaming before its gen_metadata row is saved.
  let lastOutputIndex = -1;
  for (let i = 0; i < request.stepIndices.length; i++) {
    if (request.stepIndices[i] > lastOutputIndex) lastOutputIndex = request.stepIndices[i];
  }
  let lastOutput = null;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].idx === lastOutputIndex) { lastOutput = steps[i]; break; }
  }
  if (!lastOutput) return error;
  const failedAt = lastOutput.recordedCompletedAtMs || lastOutput.terminalAtMs;
  const execId = lastOutput.executionId;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.idx > lastOutputIndex && step.step_type === 15 &&
      (step.status === 8 || (step.status === 3 && step.generatingAtMs > 0)) &&
      (!execId || step.executionId === execId) &&
      (!failedAt || step.createdAtMs >= failedAt)) {
      return NO_REQ_ERROR;
    }
  }
  return error;
}

const genRowParseCache = new Map();
const DB_READONLY_OPTS = Object.freeze({ readOnly: true, timeout: 150 });

export function readConversationSnapshot(dbPath, includeTurnMetrics = true) {
  if (typeof dbPath === 'string' && dbPath.length > 2048) throw new TypeError('dbPath must be a non-empty string');
  if (!dbPath || typeof dbPath !== 'string' || !dbPath.trim()) throw new TypeError('dbPath must be a non-empty string');
  if (dbPath.includes('\0')) throw new TypeError('dbPath must be a non-empty string');
  dbPath = dbPath.trim();
  assertNotSymlinkDb(dbPath);
  const db = new DatabaseSync(dbPath, DB_READONLY_OPTS);
  let rawRows = EMPTY_ARR;
  let cpRows = EMPTY_ARR;
  let lastStepEpochMs = 0;
  let userStepIndex = null;
  let turnSteps = EMPTY_ARR;
  let metricsUserStepIndex = null;
  let executors = EMPTY_ARR;
  let subagent = false;
  let trailingStepErrorText = '';
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON');
    db.exec('PRAGMA busy_timeout = 150');
    let hasExec = false, hasGen = false, hasSteps = false, hasTraj = false;
    for (const r of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('executor_metadata', 'gen_metadata', 'steps', 'trajectory_metadata_blob')").all()) {
      if (r.name === 'executor_metadata') hasExec = true;
      else if (r.name === 'gen_metadata') hasGen = true;
      else if (r.name === 'steps') hasSteps = true;
      else if (r.name === 'trajectory_metadata_blob') hasTraj = true;
    }
    if (hasTraj) {
      const blob = db.prepare("SELECT data FROM trajectory_metadata_blob WHERE id='main'").get()?.data;
      // CortexTrajectoryMetadata.parent_conversation_id=5, subagent_spec=8.
      subagent = pbFirstLen(blob, 5).length > 0 && pbFirstLen(blob, 8).length > 0;
    }
    if (hasGen) {
      rawRows = db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx ASC').all();
    }
    if (hasSteps) {
      cpRows = db.prepare('SELECT idx FROM steps WHERE step_type = 23 ORDER BY idx DESC').all();
      // Single query fast-path: latest user input is non-queued in ~99% of polls; only fall back when status === 11.
      const latestUser = db.prepare('SELECT idx, status FROM steps WHERE step_type = 14 ORDER BY idx DESC LIMIT 1').get();
      if (latestUser) {
        if (includeTurnMetrics) metricsUserStepIndex = latestUser.idx;
        userStepIndex = latestUser.status !== 11
          ? latestUser.idx
          : (db.prepare('SELECT idx FROM steps WHERE step_type = 14 AND status != 11 ORDER BY idx DESC LIMIT 1').get()?.idx ?? null);
      }
    }
    const firstTurnStep = hasSteps ? (subagent ? 0 : userStepIndex ?? metricsUserStepIndex) : null;
    if (firstTurnStep !== null) {
      const rawSteps = db.prepare('SELECT idx, step_type, status, metadata FROM steps WHERE idx >= ? ORDER BY idx').all(firstTurnStep);
      for (let si = 0; si < rawSteps.length; si++) {
        const step = rawSteps[si];
        const mBuf = pbView(step.metadata);
        let f1 = null, f8 = null, f12 = null, f26 = null;
        for (let i = 0, n = mBuf.length; i < n;) {
          try {
            const tag = readVarintVal(mBuf, i);
            i = _vNext;
            const fn = tag >>> 3;
            const wt = tag & 7;
            if (fn === 0) break;
            if (wt === 2 && (fn === 1 || fn === 8 || fn === 12 || fn === 26)) {
              const len = readVarintVal(mBuf, i);
              i = _vNext;
              if (len < 0 || i + len > n) break;
              const slice = mBuf.subarray(i, i + len);
              i += len;
              if (fn === 1 && !f1) f1 = slice;
              else if (fn === 8 && !f8) f8 = slice;
              else if (fn === 12 && !f12) f12 = slice;
              else if (fn === 26 && !f26) f26 = slice;
              if (f1 && f8 && f12 && f26) break;
            } else {
              i = pbSkipValue(mBuf, i, wt);
              if (i < 0) break;
            }
          } catch { break; }
        }
        const recordedCompletedAtMs = pbEpochMs(f8);
        let generatingAtMs = null;
        let terminalAtMs = null;
        let inputStartedAtMs = null;
        if (f26?.length) {
          for (let i = 0, n = f26.length; i < n;) {
            try {
              const tag = readVarintVal(f26, i);
              i = _vNext;
              const fn = tag >>> 3;
              const wt = tag & 7;
              if (fn === 0) break;
              if (fn === 1 && wt === 2) {
                const len = readVarintVal(f26, i);
                i = _vNext;
                if (len < 0 || i + len > n) break;
                const item = f26.subarray(i, i + len);
                i += len;
                const st = pbFirstVarint(item, 1);
                let tsVal;
                if (st === 8) {
                  tsVal = pbEpochMs(pbFirstLen(item, 2));
                  if (tsVal !== null && (generatingAtMs === null || tsVal < generatingAtMs)) generatingAtMs = tsVal;
                } else if (TERMINAL_STEP_STATUSES.has(st)) {
                  tsVal = pbEpochMs(pbFirstLen(item, 2));
                  if (tsVal !== null && (terminalAtMs === null || tsVal > terminalAtMs)) terminalAtMs = tsVal;
                }
                if (step.step_type === 14) {
                  if (st === 11) inputStartedAtMs = null;
                  else if ((st === 2 || st === 3) && inputStartedAtMs === null) inputStartedAtMs = tsVal !== undefined ? tsVal : pbEpochMs(pbFirstLen(item, 2));
                }
              } else {
                i = pbSkipValue(f26, i, wt);
                if (i < 0) break;
              }
            } catch { break; }
          }
        }
        rawSteps[si] = {
          idx: step.idx, step_type: step.step_type, status: step.status,
          completedAtMs: recordedCompletedAtMs,
          recordedCompletedAtMs,
          createdAtMs: pbEpochMs(f1),
          inputStartedAtMs,
          generatingAtMs,
          terminalAtMs,
          executionId: f12 ? f12.toString('utf8') : '',
        };
      }
      turnSteps = rawSteps;
      if (hasExec) {
        const rawExecs = db.prepare('SELECT data FROM executor_metadata ORDER BY idx').all();
        for (let ei = 0; ei < rawExecs.length; ei++) {
          const row = rawExecs[ei];
          const eBuf = pbView(row.data);
          let hasAny = false, hasReason = false, hasLast = false;
          let reason = 0, lastStepIndex = 0, execIdRaw = null;
          for (let i = 0, n = eBuf.length; i < n;) {
            try {
              const tag = readVarintVal(eBuf, i);
              i = _vNext;
              const fn = tag >>> 3;
              const wt = tag & 7;
              if (fn === 0) break;
              if (wt === 0 && (fn === 1 || fn === 3)) {
                const v = readVarintVal(eBuf, i);
                i = _vNext;
                hasAny = true;
                if (fn === 1 && !hasReason) { reason = v || 0; hasReason = true; }
                else if (fn === 3 && !hasLast) { lastStepIndex = v; hasLast = true; }
              } else if (wt === 2 && fn === 9) {
                const len = readVarintVal(eBuf, i);
                i = _vNext;
                if (len < 0 || i + len > n) break;
                hasAny = true;
                if (!execIdRaw) execIdRaw = eBuf.subarray(i, i + len);
                i += len;
              } else {
                const nextI = pbSkipValue(eBuf, i, wt);
                if (nextI < 0) break;
                hasAny = true;
                i = nextI;
              }
              if (hasReason && hasLast && execIdRaw) break;
            } catch { break; }
          }
          rawExecs[ei] = { reason, lastStepIndex: hasAny ? (hasLast ? lastStepIndex : 0) : -1, executionId: execIdRaw ? execIdRaw.toString('utf8') : '' };
        }
        executors = rawExecs;
      }
    }
    if (turnSteps.length > 0 && turnSteps[turnSteps.length - 1].createdAtMs > 0) {
      lastStepEpochMs = Math.floor(turnSteps[turnSteps.length - 1].createdAtMs / 1000) * 1000;
    } else if (hasSteps) {
      const stepRow = db.prepare('SELECT metadata FROM steps ORDER BY idx DESC LIMIT 1').get();
      if (stepRow?.metadata) {
        const sec = stepCreatedAtSec(stepRow.metadata);
        if (Number.isFinite(sec) && sec > 0) lastStepEpochMs = sec * 1000;
      }
    }
    const trailingErrIdx = hasSteps && turnSteps.length ? findTrailingErrorStepIdx(turnSteps) : -1;
    if (trailingErrIdx >= 0) {
      try {
        const errRow = db.prepare('SELECT step_payload FROM steps WHERE idx = ?').get(trailingErrIdx);
        if (errRow?.step_payload) trailingStepErrorText = extractStepErrorText(errRow.step_payload);
      } catch {}
    }
  } finally {
    db.close();
  }
  const turns = [];
  let maxContextTokens = 0;
  let latestGeneration = null;
  let latestTurnRequest = null;
  const parsedRequests = [];

  let rowCache = genRowParseCache.get(dbPath);
  if (rowCache) {
    if (genRowParseCache.size > 1) {
      genRowParseCache.delete(dbPath);
      genRowParseCache.set(dbPath, rowCache);
    }
  } else {
    if (genRowParseCache.size >= 8) genRowParseCache.delete(genRowParseCache.keys().next().value);
    rowCache = new Map();
    genRowParseCache.set(dbPath, rowCache);
  }
  const histCutoff = rawRows.length - 2;
  for (let ri = 0; ri < rawRows.length; ri++) {
    const row = rawRows[ri];
    let parsed;
    if (ri < histCutoff && row.data && row.data.length > 0) {
      const b = row.data;
      const len = b.length;
      const h = b[0], m = b[len >> 1], t = b[len - 1];
      const hit = rowCache.get(row.idx);
      if (hit && hit.inc === includeTurnMetrics && hit.len === len && hit.h === h && hit.m === m && hit.t === t) {
        parsed = hit.parsed;
      } else {
        parsed = parseGenRow(row.idx, b, includeTurnMetrics);
        if (rowCache.size >= 2048) rowCache.clear();
        rowCache.set(row.idx, { inc: includeTurnMetrics, len, h, m, t, parsed });
      }
    } else {
      parsed = parseGenRow(row.idx, row.data, includeTurnMetrics);
    }
    if (!parsed) continue;
    parsedRequests.push(parsed);
    latestGeneration = parsed.generation;
    // Known earlier requests may finish late; they cannot replace the current turn's error.
    const earlierRequest = userStepIndex !== null && parsed.lastStepIndex >= 0 && parsed.lastStepIndex < userStepIndex;
    if (!earlierRequest) latestTurnRequest = parsed;
    if (parsed.maxContextTokens > 0) {
      maxContextTokens = parsed.maxContextTokens;
    }
    if (parsed.contextTokens === 0) continue;
    turns.push(parsed);
  }

  // Start accumulating from the latest compaction checkpoint so pre-compaction
  // output/thinking tokens do not inflate the active context breakdown.
  let epochStart = 0;
  let compactionCount = 0;
  if (turns.length > 0) {
    const cpTurnStarts = new Set();
    for (let ci = 0; ci < cpRows.length; ci++) {
      const cpIdx = cpRows[ci].idx;
      let postIdx = -1;
      for (let ti = 0; ti < turns.length; ti++) {
        if (turns[ti].lastStepIndex >= cpIdx) { postIdx = ti; break; }
      }
      if (postIdx >= 0) {
        cpTurnStarts.add(postIdx);
        if (epochStart === 0) epochStart = postIdx;
      }
    }
    compactionCount = cpTurnStarts.size;
    for (let i = 1; i < turns.length; i++) {
      if (turns[i].contextTokens < turns[i - 1].contextTokens * 0.7) {
        if (!cpTurnStarts.has(i)) compactionCount++;
        if (i > epochStart) epochStart = i;
      }
    }
  }

  const latest = turns[turns.length - 1] || EMPTY_LATEST_TURN;
  if (turns.length === 0 || latest.contextTokens === 0) {
    lastStepEpochMs = 0;
  } else if (!lastStepEpochMs) {
    lastStepEpochMs = Math.max(statSync(dbPath, STAT_NO_THROW)?.mtimeMs || 0, statSync(dbPath + '-wal', STAT_NO_THROW)?.mtimeMs || 0);
  }

  // latest.contextTokens is the prompt sent *before* latest generated its output/thinking,
  // so only accumulate prior turns within the active compaction epoch.
  let rawOut = 0;
  let rawThink = 0;
  for (let i = epochStart; i < turns.length - 1; i++) {
    rawOut += turns[i].outTokens;
    rawThink += turns[i].thinkTokens;
  }

  const turn0Tokens = Math.min(turns[epochStart]?.contextTokens || 0, latest.contextTokens);
  const availGen = Math.max(0, latest.contextTokens - turn0Tokens);
  const genSum = rawOut + rawThink;
  const genScale = genSum > availGen && genSum > 0 ? availGen / genSum : 1;
  const totalOutputTokens = Math.round(rawOut * genScale);
  const totalThinkingTokens = Math.round(rawThink * genScale);

  let turnQueue, requestError, childTurnMetrics = null;
  if (subagent) {
    // Parent messages and task notifications can start fresh executions without
    // a USER_INPUT step. Never roll previous executions into this one's alerts.
    let latestStep = null;
    for (let i = turnSteps.length - 1; i >= 0; i--) {
      const st = turnSteps[i].step_type;
      if (st !== 17 && st !== 23) { latestStep = turnSteps[i]; break; }
    }
    const executionId = latestStep?.executionId;
    let steps = EMPTY_ARR;
    let requests = EMPTY_ARR;
    let childExecutors = EMPTY_ARR;
    let executionByStep = null;
    if (executionId) {
      executionByStep = new Map();
      let sArr = null;
      for (let i = 0; i < turnSteps.length; i++) {
        const step = turnSteps[i];
        executionByStep.set(step.idx, step.executionId);
        if (step.executionId === executionId) (sArr || (sArr = [])).push(step);
      }
      if (sArr) steps = sArr;
      let rArr = null;
      for (let i = 0; i < parsedRequests.length; i++) {
        const request = parsedRequests[i];
        const si = request.stepIndices;
        let match;
        if (!si.length) {
          match = executionByStep.get(request.lastStepIndex) === executionId;
        } else {
          // The first request can still use the preceding execution's last step
          // as input. Its persisted output steps are stronger attribution.
          let hasLinked = false;
          match = true;
          for (let j = 0; j < si.length; j++) {
            const id = executionByStep.get(si[j]);
            if (!id) continue;
            hasLinked = true;
            if (id !== executionId) { match = false; break; }
          }
          match = hasLinked && match;
        }
        if (match) (rArr || (rArr = [])).push(request);
      }
      if (rArr) requests = rArr;
    }
    if (executors.length) {
      let ceArr = null;
      for (let i = 0; i < executors.length; i++) {
        if (executors[i].executionId === executionId) (ceArr || (ceArr = [])).push(executors[i]);
      }
      if (ceArr) childExecutors = ceArr;
    }
    turnQueue = summarizeTurnQueue(requests, steps, steps[0]?.idx, childExecutors, true);
    requestError = visibleLocalRequestError(requests.length ? requests[requests.length - 1] : undefined, steps);
    if (includeTurnMetrics && executionId) {
      const execution = summarizeSubagentExecution(steps, childExecutors);
      if (execution) {
        let associationIncomplete = false;
        const firstStepIdx = steps[0].idx;
        // Turn totals and speed both require unambiguous execution attribution.
        const executionRequests = [];
        for (let i = 0; i < parsedRequests.length; i++) {
          const request = parsedRequests[i];
          const fromCurrentInput = executionByStep.get(request.lastStepIndex) === executionId;
          const si = request.stepIndices;
          if (!si.length) {
            if (fromCurrentInput) executionRequests.push(request);
            continue;
          }
          let allMatch = true, anyMatch = false, anyUndef = false, allFalsy = true, anyAfterFirst = false;
          for (let j = 0; j < si.length; j++) {
            const idx = si[j];
            const id = executionByStep.get(idx);
            if (id === executionId) anyMatch = true;
            else allMatch = false;
            if (id === undefined) anyUndef = true;
            if (id) allFalsy = false;
            if (idx >= firstStepIdx) anyAfterFirst = true;
          }
          if (allMatch) {
            executionRequests.push(request);
          } else if (anyMatch || (anyUndef && fromCurrentInput) || (allFalsy && anyAfterFirst)) {
            associationIncomplete = true;
          }
        }
        childTurnMetrics = summarizeSubagentTurnMetrics(executionRequests, execution, associationIncomplete);
      }
    }
  } else {
    turnQueue = summarizeTurnQueue(parsedRequests, turnSteps, userStepIndex, executors);
    requestError = visibleLocalRequestError(latestTurnRequest, turnSteps);
  }
  if ((!requestError || requestError.kind === 'none') && trailingStepErrorText) {
    requestError = classifyRequestError(trailingStepErrorText);
  }

  let convRead = 0, convCached = 0, convUncached = 0, convWrite = 0, convThink = 0, convReqCount = 0;
  for (let i = 0; i < parsedRequests.length; i++) {
    const pr = parsedRequests[i];
    if (pr.cachedIn > 0) convCached += pr.cachedIn;
    if (pr.uncachedIn > 0) convUncached += pr.uncachedIn;
    if (pr.contextTokens > 0) convRead += pr.contextTokens;
    if (pr.outTokens > 0) convWrite += pr.outTokens;
    if (pr.thinkTokens > 0) convThink += pr.thinkTokens;
    convReqCount++;
  }
  const conversationTotals = convReqCount > 0
    ? { read: convRead, cachedRead: convCached, uncachedRead: convUncached, write: convWrite, thinking: convThink, requests: convReqCount }
    : null;

  const lastModelName = parsedRequests.length ? parsedRequests[parsedRequests.length - 1].modelDisplayName || '' : '';
  return {
    ...(subagent && { subagent: { model: lastModelName } }),
    modelName: lastModelName,
    totalRequests: parsedRequests.length,
    compactionCount,
    conversationTotals,
    turnQueue,
    turnMetrics: subagent ? childTurnMetrics : includeTurnMetrics
      ? summarizeTurnMetrics(parsedRequests, turnSteps, metricsUserStepIndex, executors) : null,
    requestError,
    generation: summarizeGeneration(latestGeneration),
    conversationSpeed: summarizeConversationSpeed(parsedRequests),
    cachedIn: latest.cachedIn,
    uncachedIn: latest.uncachedIn,
    contextTokens: latest.contextTokens,
    contextRequestIndex: latest.turn ?? null,
    maxContextTokens: subagent ? latest.maxContextTokens || 0 : maxContextTokens,
    lastStepEpochMs,
    turn0Tokens,
    totalOutputTokens,
    totalThinkingTokens,
  };
}

const MIN_USAGE_EPOCH_S = 1577836800; // 2020-01-01T00:00:00Z
const isValidEpochSec = value => Number.isSafeInteger(value) && value >= MIN_USAGE_EPOCH_S && value < 4e9;

// One model request for the usage history: when it started, which model answered and what it
// consumed. Field numbers follow CortexStepGeneratorMetadata.chat_model (1) -> ChatModelMetadata
// .usage (4) and optional .chat_start_metadata (9).created_at (4); a step's own created_at
// is CortexStepMetadata field 1.

export function parseUsageRow(data, stepMetadata, stepSecLookup = null) {
  const topBuf = pbView(data);
  const chatBuf = pbFirstLen(topBuf, 1);
  if (!chatBuf.length) return null;
  // Single-pass zero-Map scan of ChatModelMetadata: usage(4), chat_start_metadata(9), response_model(19), model_display_name(21).
  let usageRaw = EMPTY_BUF;
  let chatStartRaw = null;
  let modelRespRaw = null;
  let modelDispRaw = null;
  for (let i = 0, n = chatBuf.length; i < n;) {
    try {
      const tag = readVarintVal(chatBuf, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (wt === 2 && (fn === 4 || fn === 9 || fn === 19 || fn === 21)) {
        const len = readVarintVal(chatBuf, i);
        i = _vNext;
        if (len < 0 || i + len > n) break;
        const slice = chatBuf.subarray(i, i + len);
        i += len;
        if (fn === 4 && !usageRaw.length) usageRaw = slice;
        else if (fn === 9 && !chatStartRaw) chatStartRaw = slice;
        else if (fn === 19 && !modelRespRaw && slice.length) modelRespRaw = slice.length > 256 ? slice.subarray(0, 256) : slice;
        else if (fn === 21 && !modelDispRaw && slice.length) modelDispRaw = slice.length > 256 ? slice.subarray(0, 256) : slice;
        if (usageRaw.length && chatStartRaw && modelDispRaw) break;
      } else {
        i = pbSkipValue(chatBuf, i, wt);
        if (i < 0) break;
      }
    } catch { break; }
  }
  if (!usageRaw.length) return null;
  // Single-pass zero-Map scan of TokenUsage: input(2), output(3), cache_write(4), cache_read(5), provider(6), message_id(7), response_id(11).
  let uncached = 0, output = 0, cacheWrite = 0, cacheRead = 0, apiProvider = 0;
  let hasUnc = false, hasOut = false, hasCW = false, hasCR = false, hasProv = false;
  let respIdRaw = null, msgIdRaw = null;
  for (let i = 0, n = usageRaw.length; i < n;) {
    try {
      const tag = readVarintVal(usageRaw, i);
      i = _vNext;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      if (wt === 0 && fn >= 2 && fn <= 6) {
        const v = readVarintVal(usageRaw, i);
        i = _vNext;
        const safe = Number.isSafeInteger(v) ? v : 0;
        if (fn === 2 && !hasUnc) { uncached = safe; hasUnc = true; }
        else if (fn === 3 && !hasOut) { output = safe; hasOut = true; }
        else if (fn === 4 && !hasCW) { cacheWrite = safe; hasCW = true; }
        else if (fn === 5 && !hasCR) { cacheRead = safe; hasCR = true; }
        else if (fn === 6 && !hasProv) { apiProvider = safe; hasProv = true; }
      } else if (wt === 2 && (fn === 7 || fn === 11)) {
        const len = readVarintVal(usageRaw, i);
        i = _vNext;
        if (len < 0 || i + len > n) break;
        const slice = usageRaw.subarray(i, i + len);
        i += len;
        if (fn === 11 && !respIdRaw) respIdRaw = slice;
        else if (fn === 7 && !msgIdRaw) msgIdRaw = slice;
      } else {
        i = pbSkipValue(usageRaw, i, wt);
        if (i < 0) break;
      }
    } catch { break; }
  }
  // Preflight rows and failed attempts report no consumption.
  if (!(uncached || cacheRead || cacheWrite || output)) return null;
  let startedAt = chatStartRaw ? pbFirstSeconds(pbFirstLen(chatStartRaw, 4)) : undefined;
  if (!isValidEpochSec(startedAt) && (stepSecLookup || stepMetadata)) {
    // Most rows carry no chat_start_metadata.created_at; date them by the first available step (zero-Map scan of field 2).
    startedAt = null;
    for (let i = 0, n = topBuf.length; i < n && startedAt === null;) {
      try {
        const tag = readVarintVal(topBuf, i);
        i = _vNext;
        const fn = tag >>> 3;
        const wt = tag & 7;
        if (fn === 0) break;
        if (fn === 2 && wt === 0) {
          const stepIndex = readVarintVal(topBuf, i);
          i = _vNext;
          const candidate = stepSecLookup ? stepSecLookup(stepIndex) : stepCreatedAtSec(stepMetadata(stepIndex));
          if (isValidEpochSec(candidate)) { startedAt = candidate; break; }
        } else if (fn === 2 && wt === 2) {
          const len = readVarintVal(topBuf, i);
          i = _vNext;
          if (len < 0 || i + len > n) break;
          let off = i;
          const end = i + len;
          i = end;
          while (off < end) {
            let stepIndex;
            try {
              stepIndex = readVarintVal(topBuf, off);
              off = _vNext;
            } catch { break; }
            const candidate = stepSecLookup ? stepSecLookup(stepIndex) : stepCreatedAtSec(stepMetadata(stepIndex));
            if (isValidEpochSec(candidate)) { startedAt = candidate; break; }
          }
        } else {
          i = pbSkipValue(topBuf, i, wt);
          if (i < 0) break;
        }
      } catch { break; }
    }
  }
  // response_id (11), else message_id (7), within api_provider (6).
  const responseId = respIdRaw ? respIdRaw.toString('utf8') : '';
  const messageId = responseId || !msgIdRaw ? '' : msgIdRaw.toString('utf8');
  // model_display_name (21), else response_model (19): preserves legacy records without display names.
  const model = ((modelDispRaw ? modelDispRaw.toString('utf8').trim() : '') || (modelRespRaw ? modelRespRaw.toString('utf8').trim() : '')).slice(0, 80);
  return {
    at: isValidEpochSec(startedAt) ? startedAt * 1000 : null,
    id: responseId ? `r${apiProvider}:${responseId}` : messageId ? `m${apiProvider}:${messageId}` : '',
    model,
    uncached,
    cacheRead,
    cacheWrite,
    output,
  };
}

const EMPTY_USAGE_ROWS = Object.freeze([]);

export function readConversationUsage(dbPath, opts) {
  if (!dbPath || typeof dbPath !== 'string' || dbPath.length > 2048) return EMPTY_USAGE_ROWS;
  if (dbPath.includes('\0')) return EMPTY_USAGE_ROWS;
  if (!dbPath.trim()) return EMPTY_USAGE_ROWS;
  dbPath = dbPath.trim();
  assertNotSymlinkDb(dbPath);
  const immutable = opts?.immutable !== false;
  // Closed, idle conversations without a non-empty WAL are opened immutable so SQLite does not
  // leave stray -wal/-shm files beside them; active or recently modified ones use plain read-only.
  const useImmutable = immutable && !((statSync(dbPath + '-wal', STAT_NO_THROW)?.size || 0) > 0);
  let location = dbPath;
  if (useImmutable) {
    location = pathToFileURL(dbPath);
    location.searchParams.set('immutable', '1');
  }
  const db = new DatabaseSync(location, DB_READONLY_OPTS);
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON');
    if (!useImmutable) db.exec('PRAGMA busy_timeout = 150');
    let hasGen = false, hasSteps = false;
    for (const r of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('gen_metadata', 'steps')").all()) {
      if (r.name === 'gen_metadata') hasGen = true;
      else if (r.name === 'steps') hasSteps = true;
    }
    if (!hasGen) return EMPTY_USAGE_ROWS;
    let stepRow = null;
    let stepSecCache = null;
    const stepSecLookup = hasSteps
      ? (index) => {
          if (stepSecCache) {
            const cached = stepSecCache.get(index);
            if (cached !== undefined || stepSecCache.has(index)) return cached;
          }
          const sec = stepCreatedAtSec((stepRow ??= db.prepare('SELECT metadata FROM steps WHERE idx = ?')).get(index)?.metadata);
          (stepSecCache || (stepSecCache = new Map())).set(index, sec);
          return sec;
        }
      : null;
    const out = [];
    for (const row of db.prepare('SELECT data FROM gen_metadata ORDER BY idx ASC').iterate()) {
      const parsed = parseUsageRow(row.data, null, stepSecLookup);
      if (parsed) out.push(parsed);
    }
    return out.length ? out : EMPTY_USAGE_ROWS;
  } finally {
    db.close();
  }
}
