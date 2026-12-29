import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileStamp, sqlitePairStamp } from './sqlite_cache.mjs';
import { isUncPath } from './json_store.mjs';

const RECENT_WRITE_MS = 60_000;
const STAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });
const MIN_RESCAN_MS = 10_000;
const safeTok = v => (typeof v === 'number' && v > 0 && v < Infinity ? v : 0);
const tokensOf = r => safeTok(r.uncached) + safeTok(r.cacheRead) + safeTok(r.cacheWrite) + safeTok(r.output);
const pad = v => (v < 10 ? '0' : '') + v;
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byKey = ([a], [b]) => cmpStr(a, b);

const _dayCache = [];
let _dayCachePtr = 0;
let _lastDay = null;
function clearDayCache() { _dayCache.length = 0; _dayCachePtr = 0; _lastDay = null; }
function localDay(epochMs) {
  if (_lastDay !== null && epochMs >= _lastDay[0] && epochMs < _lastDay[1]) return _lastDay[2];
  for (let i = 0; i < _dayCache.length; i++) {
    const slot = _dayCache[i];
    if (epochMs >= slot[0] && epochMs < slot[1]) { _lastDay = slot; return slot[2]; }
  }
  const d = new Date(epochMs);
  const startMs = d.getTime();
  if (!Number.isFinite(startMs)) return '';
  const y = d.getFullYear();
  const m = d.getMonth();
  const day = d.getDate();
  d.setHours(0, 0, 0, 0);
  const start = d.getTime();
  d.setDate(day + 1);
  const end = d.getTime();
  const str = `${y}-${pad(m + 1)}-${pad(day)}`;
  const entry = [start, end, str];
  if (_dayCache.length < 16) _dayCache.push(entry);
  else { _dayCache[_dayCachePtr] = entry; _dayCachePtr = (_dayCachePtr + 1) & 15; }
  _lastDay = entry;
  return str;
}

function preferRequest(candidate, known) {
  const diff = tokensOf(candidate) - tokensOf(known);
  if (diff !== 0) return diff > 0;
  const candidateDated = Number.isFinite(candidate.at);
  const knownDated = Number.isFinite(known.at);
  if (candidateDated !== knownDated) return candidateDated;
  if (candidateDated && candidate.at !== known.at) return candidate.at < known.at;
  const candidateModel = typeof candidate.model === 'string' ? candidate.model : '';
  const knownModel = typeof known.model === 'string' ? known.model : '';
  if (Boolean(candidateModel) !== Boolean(knownModel)) return Boolean(candidateModel);
  if (candidateModel !== knownModel) return candidateModel < knownModel;
  const a = typeof candidate.source === 'string' ? candidate.source : '';
  const b = typeof known.source === 'string' ? known.source : '';
  return a !== b ? a < b : false;
}

const emptyBucket = () => ({ requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
function addBucket(bucket, request) {
  bucket.requests++;
  bucket.uncached += safeTok(request.uncached);
  bucket.cacheRead += safeTok(request.cacheRead);
  bucket.cacheWrite += safeTok(request.cacheWrite);
  bucket.output += safeTok(request.output);
}
function mergeBucket(dst, src) {
  dst.requests += src.requests;
  dst.uncached += src.uncached;
  dst.cacheRead += src.cacheRead;
  dst.cacheWrite += src.cacheWrite;
  dst.output += src.output;
}

function addRequestToDays(days, undated, request) {
  if (!Number.isFinite(request.at)) { addBucket(undated, request); return; }
  const date = localDay(request.at);
  if (!date) { addBucket(undated, request); return; }
  let day = days.get(date);
  if (!day) {
    day = { total: emptyBucket(), models: new Map() };
    days.set(date, day);
  }
  addBucket(day.total, request);
  const model = typeof request.model === 'string' ? request.model : '';
  let mBucket = day.models.get(model);
  if (!mBucket) {
    mBucket = emptyBucket();
    day.models.set(model, mBucket);
  }
  addBucket(mBucket, request);
}

function buildFileSummary(requests) {
  const identified = new Map();
  const days = new Map();
  const undated = emptyBucket();
  if (!Array.isArray(requests)) return { days, undated, ids: null };
  for (let i = 0; i < requests.length; i++) {
    const request = requests[i];
    if (!request || typeof request !== 'object') continue;
    if (typeof request.id !== 'string' || !request.id) { addRequestToDays(days, undated, request); continue; }
    const known = identified.get(request.id);
    if (!known || preferRequest(request, known)) identified.set(request.id, request);
  }
  for (const request of identified.values()) addRequestToDays(days, undated, request);
  return { days, undated, ids: identified.size ? [...identified.keys()] : null };
}

function formatMergedTotals(days, undated) {
  const dayEntries = [...days].sort(byKey);
  const outDays = new Array(dayEntries.length);
  for (let i = 0; i < dayEntries.length; i++) {
    const [date, day] = dayEntries[i];
    const t = day.total;
    const mEntries = [...day.models].sort(byKey);
    const models = new Array(mEntries.length);
    for (let j = 0; j < mEntries.length; j++) {
      const [name, b] = mEntries[j];
      models[j] = { name, requests: b.requests, uncached: b.uncached, cacheRead: b.cacheRead, cacheWrite: b.cacheWrite, output: b.output };
    }
    outDays[i] = { date, requests: t.requests, uncached: t.uncached, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite, output: t.output, models };
  }
  return { days: outDays, undated };
}

function mergeFileSummaries(entries) {
  const days = new Map();
  const undated = emptyBucket();
  for (const entry of entries) {
    const s = entry.summary;
    if (!s) continue;
    if (s.undated.requests) mergeBucket(undated, s.undated);
    for (const [date, srcDay] of s.days) {
      let dstDay = days.get(date);
      if (!dstDay) {
        dstDay = { total: emptyBucket(), models: new Map() };
        days.set(date, dstDay);
      }
      mergeBucket(dstDay.total, srcDay.total);
      for (const [model, srcM] of srcDay.models) {
        let dstM = dstDay.models.get(model);
        if (!dstM) {
          dstM = emptyBucket();
          dstDay.models.set(model, dstM);
        }
        mergeBucket(dstM, srcM);
      }
    }
  }
  return formatMergedTotals(days, undated);
}

function summarizeUsageBatches(batches) {
  const identified = new Map();
  const days = new Map();
  const undated = emptyBucket();
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    if (!batch) continue;
    if (Array.isArray(batch)) {
      for (let ri = 0; ri < batch.length; ri++) {
        const request = batch[ri];
        if (!request || typeof request !== 'object') continue;
        if (typeof request.id !== 'string' || !request.id) { addRequestToDays(days, undated, request); continue; }
        const known = identified.get(request.id);
        if (!known || preferRequest(request, known)) identified.set(request.id, request);
      }
    } else if (typeof batch[Symbol.iterator] === 'function') {
      for (const request of batch) {
        if (!request || typeof request !== 'object') continue;
        if (typeof request.id !== 'string' || !request.id) { addRequestToDays(days, undated, request); continue; }
        const known = identified.get(request.id);
        if (!known || preferRequest(request, known)) identified.set(request.id, request);
      }
    }
  }
  for (const request of identified.values()) addRequestToDays(days, undated, request);
  return formatMergedTotals(days, undated);
}

export function summarizeUsage(requests) {
  if (!requests || typeof requests === 'string' || (Array.isArray(requests) ? requests.length === 0 : typeof requests[Symbol.iterator] !== 'function')) return EMPTY_TOTALS;
  return summarizeUsageBatches([requests]);
}

const currentTimeZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; }
  catch { return ''; }
};

const EMPTY_TOTALS = Object.freeze({ days: Object.freeze([]), undated: Object.freeze({ requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 }) });
const EMPTY_SCAN_RESULT = Object.freeze({ days: EMPTY_TOTALS.days, undated: EMPTY_TOTALS.undated, unread: 0 });
const IMMUTABLE_OPT = Object.freeze({ immutable: true });
const MUTABLE_OPT = Object.freeze({ immutable: false });
const EMPTY_IDS = Object.freeze([]);
const EMPTY_IDS_FN = () => EMPTY_IDS;
const EMPTY_OPTS = Object.freeze({});
const DEFAULT_PAUSE = () => new Promise(resolve => setImmediate(resolve));

export function createUsageHistory(options) {
  const opts = options && typeof options === 'object' ? options : EMPTY_OPTS;
  const directories = opts.directories;
  const readRequests = opts.readRequests;
  const getActiveIds = typeof opts.getActiveIds === 'function' ? opts.getActiveIds : EMPTY_IDS_FN;
  const recentMs = Number.isFinite(opts.recentMs) && opts.recentMs >= 0 ? opts.recentMs : RECENT_WRITE_MS;
  const minRescanMs = Number.isFinite(opts.minRescanMs) && opts.minRescanMs >= 0 ? opts.minRescanMs : MIN_RESCAN_MS;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const pause = typeof opts.pause === 'function' ? opts.pause : DEFAULT_PAUSE;
  const files = new Map();
  const globalIdCount = new Map();
  let crossFileCollisions = 0;
  let totals = null;
  let lastResult = null;
  let lastScanMs = 0;
  let lastZone = currentTimeZone();
  let generation = 0;
  let scanning = null;

  function trackIds(oldIds, newIds) {
    if (oldIds) {
      for (let i = 0; i < oldIds.length; i++) {
        const id = oldIds[i];
        const c = globalIdCount.get(id) || 0;
        if (c === 2) crossFileCollisions--;
        if (c <= 1) globalIdCount.delete(id);
        else globalIdCount.set(id, c - 1);
      }
    }
    if (newIds) {
      for (let i = 0; i < newIds.length; i++) {
        const id = newIds[i];
        const c = globalIdCount.get(id) || 0;
        if (c === 1) crossFileCollisions++;
        globalIdCount.set(id, c + 1);
      }
    }
  }

  function clear() {
    generation++;
    files.clear();
    globalIdCount.clear();
    crossFileCollisions = 0;
    clearDayCache();
    totals = null;
    lastResult = null;
    lastScanMs = 0;
    lastZone = currentTimeZone();
  }

  async function scan(extraActiveId = '') {
    const rev = generation;
    const zone = currentTimeZone();
    if (zone !== lastZone) {
      clearDayCache();
      for (const entry of files.values()) entry.summary = null;
      totals = null;
      lastZone = zone;
    }
    let activeIds = null;
    const present = new Set();
    const scanNow = now();
    let changed = totals === null;
    let unchanged = 0;
    let unread = 0;
    const stampOpts = { ignoreEmptyWal: true, walPath: '', shmPath: '', dbStamp: undefined, walStamp: undefined };
    if (Array.isArray(directories)) for (const directory of directories) {
      if (typeof directory !== 'string' || !directory.trim() || directory.includes('\0') || isUncPath(directory)) continue;
      const dir = directory.trim();
      if (isUncPath(dir)) continue;
      let dSt;
      try { dSt = lstatSync(dir, STAT_NO_THROW); } catch { continue; }
      if (!dSt || dSt.isSymbolicLink() || !dSt.isDirectory()) continue;
      let names;
      try { names = readdirSync(dir); } catch { continue; }
      for (const name of names) {
        if (!name.endsWith('.db')) continue;
        const path = join(dir, name);
        const cachedEntry = files.get(path);
        const walPath = cachedEntry?.walPath || (path + '-wal');
        const shmPath = cachedEntry?.shmPath || (path + '-shm');
        let dbSt;
        let walSt;
        if (cachedEntry && cachedEntry.statKey) {
          dbSt = fileStamp(path);
          if (!dbSt || dbSt.size === 0n) continue;
          if (dbSt.key === cachedEntry.statKey && scanNow - dbSt.mtimeMs >= recentMs) {
            walSt = fileStamp(walPath);
            if (!walSt || walSt.size === 0n) {
              present.add(path);
              if (++unchanged % 64 === 0) {
                await pause();
                if (rev !== generation) return EMPTY_SCAN_RESULT;
              }
              continue;
            }
          }
        }
        stampOpts.walPath = walPath;
        stampOpts.shmPath = shmPath;
        stampOpts.dbStamp = dbSt;
        stampOpts.walStamp = walSt;
        const before = sqlitePairStamp(path, stampOpts);
        if (!before) continue;
        present.add(path);
        const stale = cachedEntry?.key !== before.key;
        if (stale) {
          if (!activeIds) {
            activeIds = new Set();
            try { const rawActive = getActiveIds(); if (rawActive && typeof rawActive[Symbol.iterator] === 'function') { for (const id of rawActive) if (id) activeIds.add(id); } } catch {}
            if (extraActiveId) activeIds.add(extraActiveId);
          }
          const conversationId = name.slice(0, -3);
          const recentlyModified = scanNow - before.mtimeMs < recentMs;
          const immutable = !before.hasWal && !activeIds.has(conversationId) && !recentlyModified;
          if (typeof readRequests !== 'function') { unread++; continue; }
          try {
            const requests = readRequests(path, immutable ? IMMUTABLE_OPT : MUTABLE_OPT);
            stampOpts.walPath = walPath;
            stampOpts.shmPath = shmPath;
            stampOpts.dbStamp = undefined;
            stampOpts.walStamp = undefined;
            const after = sqlitePairStamp(path, stampOpts);
            if (!after) {
              present.delete(path);
            } else if (after.key === before.key) {
              if (!Array.isArray(requests)) { unread++; continue; }
              for (let i = 0; i < requests.length; i++) {
                const req = requests[i];
                if (req && typeof req === 'object' && !req.source && !Object.isFrozen(req)) req.source = path;
              }
              const summary = buildFileSummary(requests);
              if (cachedEntry) {
                trackIds(cachedEntry.ids, summary.ids);
                cachedEntry.key = before.key;
                cachedEntry.statKey = before.dbKey || '';
                cachedEntry.requests = requests;
                cachedEntry.summary = summary;
                cachedEntry.ids = summary.ids;
              } else {
                trackIds(null, summary.ids);
                files.set(path, { key: before.key, statKey: before.dbKey || '', walPath, shmPath, requests, summary, ids: summary.ids });
              }
              changed = true;
            } else {
              unread++;
            }
          } catch {
            unread++;
          }
        }
        if (stale || ++unchanged % 64 === 0) {
          await pause();
          if (rev !== generation) return EMPTY_SCAN_RESULT;
        }
      }
    }
    if (rev !== generation) return EMPTY_SCAN_RESULT;
    for (const [path, entry] of files) {
      if (present.has(path)) continue;
      trackIds(entry.ids, null);
      files.delete(path);
      changed = true;
    }
    if (changed) {
      if (files.size === 0) {
        totals = EMPTY_TOTALS;
      } else if (crossFileCollisions === 0) {
        if (files.size === 1) {
          const only = files.values().next().value;
          if (!only.summary) only.summary = buildFileSummary(only.requests);
          totals = formatMergedTotals(only.summary.days, only.summary.undated);
        } else {
          for (const entry of files.values()) {
            if (!entry.summary) entry.summary = buildFileSummary(entry.requests);
          }
          totals = mergeFileSummaries(files.values());
        }
      } else {
        const sortedPaths = [...files.keys()].sort(cmpStr);
        const batches = new Array(sortedPaths.length);
        for (let i = 0; i < sortedPaths.length; i++) batches[i] = files.get(sortedPaths[i]).requests;
        totals = summarizeUsageBatches(batches);
      }
    }
    lastScanMs = now();
    if (changed || !lastResult || lastResult.unread !== unread) {
      lastResult = { days: totals.days, undated: totals.undated, unread };
    }
    return lastResult;
  }

  return {
    clear,
    read(options = {}) {
      const force = options?.force === true;
      if (!force && lastResult && now() >= lastScanMs && now() - lastScanMs < minRescanMs && currentTimeZone() === lastZone) {
        return Promise.resolve(lastResult);
      }
      scanning ??= scan(options?.activeId || '').finally(() => { scanning = null; });
      return scanning;
    },
  };
}
