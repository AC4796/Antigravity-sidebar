import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileStamp } from './sqlite_cache.mjs';

const COUNTERS = ['uncached', 'cacheRead', 'cacheWrite', 'output'];
const RECENT_WRITE_MS = 60_000;
const MIN_RESCAN_MS = 10_000;
const tokensOf = request => COUNTERS.reduce((sum, key) => sum + request[key], 0);
const pad = value => String(value).padStart(2, '0');
const byKey = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);

function localDay(epochMs) {
  const date = new Date(epochMs);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function preferRequest(candidate, known) {
  const diff = tokensOf(candidate) - tokensOf(known);
  if (diff !== 0) return diff > 0;
  const candidateDated = candidate.at !== null;
  const knownDated = known.at !== null;
  if (candidateDated !== knownDated) return candidateDated;
  if (candidateDated && candidate.at !== known.at) return candidate.at < known.at;
  const candidateModel = candidate.model || '';
  const knownModel = known.model || '';
  if (Boolean(candidateModel) !== Boolean(knownModel)) return Boolean(candidateModel);
  if (candidateModel !== knownModel) return candidateModel < knownModel;
  const a = candidate.source || '';
  const b = known.source || '';
  return a !== b ? a < b : false;
}

export function summarizeUsage(requests) {
  const identified = new Map();
  const counted = [];
  for (const request of requests) {
    if (!request.id) { counted.push(request); continue; }
    const known = identified.get(request.id);
    if (!known || preferRequest(request, known)) identified.set(request.id, request);
  }
  for (const request of identified.values()) counted.push(request);
  const emptyBucket = () => ({ requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
  const add = (bucket, request) => {
    bucket.requests++;
    for (const key of COUNTERS) bucket[key] += request[key];
  };
  const days = new Map();
  const undated = emptyBucket();
  for (const request of counted) {
    if (request.at === null) { add(undated, request); continue; }
    const date = localDay(request.at);
    const day = days.get(date) ?? days.set(date, { total: emptyBucket(), models: new Map() }).get(date);
    add(day.total, request);
    const model = request.model || '';
    add(day.models.get(model) ?? day.models.set(model, emptyBucket()).get(model), request);
  }
  return {
    days: [...days].sort(byKey).map(([date, day]) => ({
      date,
      ...day.total,
      models: [...day.models].sort(byKey).map(([name, bucket]) => ({ name, ...bucket })),
    })),
    undated,
  };
}

function pairStamp(path) {
  const db = fileStamp(path);
  if (!db || db.size === 0n) return null;
  const wal = fileStamp(path + '-wal');
  const activeWal = wal && wal.size > 0n ? wal : null;
  return {
    key: db.key + '|' + (activeWal?.key || 'no-wal'),
    hasWal: Boolean(activeWal),
    mtimeMs: Math.max(db.mtimeMs, activeWal?.mtimeMs || 0),
  };
}

export function createUsageHistory({
  directories,
  readRequests,
  getActiveIds = () => [],
  recentMs = RECENT_WRITE_MS,
  minRescanMs = MIN_RESCAN_MS,
  now = Date.now,
  pause = () => new Promise(resolve => setImmediate(resolve)),
}) {
  const files = new Map();
  let totals = null;
  let lastResult = null;
  let lastScanMs = 0;
  let scanning = null;

  async function scan(extraActiveIds = []) {
    const activeIds = new Set([...(getActiveIds() || []), ...extraActiveIds].filter(Boolean));
    const present = new Set();
    let changed = totals === null;
    let unchanged = 0;
    let unread = 0;
    for (const directory of directories) {
      if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) continue;
      let names = [];
      try { names = readdirSync(directory).sort(); } catch {}
      for (const name of names) {
        if (!name.endsWith('.db')) continue;
        const path = join(directory, name);
        const before = pairStamp(path);
        if (!before) continue;
        present.add(path);
        const stale = files.get(path)?.key !== before.key;
        if (stale) {
          const conversationId = name.slice(0, -3);
          const recentlyModified = now() - before.mtimeMs < recentMs;
          const immutable = !before.hasWal && !activeIds.has(conversationId) && !recentlyModified;
          try {
            const requests = readRequests(path, { immutable });
            const after = pairStamp(path);
            if (!after) {
              present.delete(path);
            } else if (after.key === before.key) {
              files.set(path, {
                key: before.key,
                requests: requests.map(req => (req.source ? req : { ...req, source: path })),
              });
              changed = true;
            } else {
              unread++;
            }
          } catch {
            unread++;
          }
        }
        if (stale || ++unchanged % 64 === 0) await pause();
      }
    }
    for (const path of files.keys()) {
      if (present.has(path)) continue;
      files.delete(path);
      changed = true;
    }
    if (changed) {
      const ordered = [...files.entries()].sort(byKey).flatMap(([, file]) => file.requests);
      totals = summarizeUsage(ordered);
    }
    lastScanMs = now();
    lastResult = { ...totals, unread };
    return lastResult;
  }

  return {
    read(options = {}) {
      const force = options?.force === true;
      if (!force && lastResult && now() - lastScanMs < minRescanMs) {
        return Promise.resolve(lastResult);
      }
      const extra = options?.activeId ? [options.activeId] : [];
      scanning ??= scan(extra).finally(() => { scanning = null; });
      return scanning;
    },
  };
}
