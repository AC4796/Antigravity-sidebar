import { lstatSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { atomicWriteJson, isUncPath } from './json_store.mjs';

const DEFAULT_QUOTA_EXPORT_PATH = join(homedir(), '.gemini', 'config', 'agy-sidebar', 'quota-export.json');
const SPACE_RE = /\s/;
const CTRL_BIDI_RE = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g;
const EMPTY_GROUPS = Object.freeze([]);
const EMPTY_EXPORT = Object.freeze({ providers: EMPTY_GROUPS });
const EMPTY_EXPORT_JSON = '{"providers":[]}\n';
const STAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });

export function normalizeQuotaGroups(groups) {
  if (!Array.isArray(groups)) return EMPTY_GROUPS;
  const gLim = groups.length > 64 ? 64 : groups.length;
  for (let gi = 0; gi < gLim; gi++) {
    const bs = groups[gi]?.buckets;
    if (!Array.isArray(bs)) continue;
    const bLim = bs.length > 16 ? 16 : bs.length;
    for (let bi = 0; bi < bLim; bi++) {
      const b = bs[bi];
      if (!b || typeof b !== 'object' || Object.isFrozen(b)) continue;
      if (b.remainingFraction === undefined && b.remaining?.case === 'remainingFraction' && Number.isFinite(b.remaining.value)) {
        b.remainingFraction = b.remaining.value;
      }
      if (b.resetTime && typeof b.resetTime === 'object') {
        const ms = b.resetTime instanceof Date ? b.resetTime.getTime() : toFiniteSeconds(b.resetTime.seconds) * 1000;
        if (Number.isFinite(ms) && ms > 0 && ms < 4e12) b.resetTime = new Date(ms).toISOString();
      }
    }
  }
  return groups;
}

function toFiniteSeconds(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.length <= 64) {
    const t = v.trim();
    if (!t) return NaN;
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function resetSeconds(value) {
  if (!value) return null;
  const ms = typeof value === 'string' ? (value.length <= 64 ? Date.parse(value) : NaN)
    : value instanceof Date ? value.getTime()
    : value && typeof value === 'object' ? toFiniteSeconds(value.seconds) * 1000 : NaN;
  return Number.isFinite(ms) && ms > 0 && ms < 4e12 ? Math.floor(ms / 1000) : null;
}

// null: no trustworthy observation, retain the preceding file and timestamp.
// An explicitly empty groups array is a successful observation of no pools.
export function buildQuotaExport(groups, observedAt) {
  if (!Array.isArray(groups) || !Number.isFinite(observedAt) || observedAt <= 0) return null;
  if (groups.length === 0) return EMPTY_EXPORT;
  const updated_at = Math.floor(observedAt / 1000);
  const providers = [];
  let measured = false;
  let expiredSkipped = false;
  const gLimit = groups.length > 64 ? 64 : groups.length;
  for (let gi = 0; gi < gLimit; gi++) {
    const group = groups[gi];
    const rawName = typeof group?.displayName === 'string' ? (group.displayName.length > 512 ? group.displayName.slice(0, 512) : group.displayName) : '';
    let name = rawName ? rawName.replace(CTRL_BIDI_RE, ' ').trim() : '';
    if (name.length > 128) {
      const last = name.charCodeAt(127);
      name = name.slice(0, (last >= 0xD800 && last <= 0xDBFF) ? 127 : 128).trimEnd();
    }
    if (!name || !Array.isArray(group.buckets)) continue;
    const windows = [];
    const bLimit = group.buckets.length > 16 ? 16 : group.buckets.length;
    for (let bi = 0; bi < bLimit; bi++) {
      const bucket = group.buckets[bi];
      const label = bucket?.window === '5h' ? '5h' : bucket?.window === 'weekly' ? 'Week' : null;
      const fraction = bucket?.remaining?.case === 'remainingFraction' ? bucket.remaining.value : bucket?.remainingFraction;
      if (!label || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      measured = true;
      const resets_at = resetSeconds(bucket.resetTime);
      // Never publish an already expired window as a fresh measurement.
      if (resets_at !== null && resets_at <= updated_at) { expiredSkipped = true; continue; }
      const used_percentage = Math.round((1 - fraction) * 1000) / 10;
      windows.push(resets_at === null ? { label, used_percentage } : { label, used_percentage, resets_at });
    }
    if (windows.length) {
      const spaceIdx = name.search(SPACE_RE);
      const pillName = spaceIdx > 0 ? name.slice(0, spaceIdx) : name;
      providers.push({ name: 'Antigravity (' + name + ')', pill_name: pillName, updated_at, windows });
    }
  }
  return !measured || (expiredSkipped && providers.length === 0) ? null : { providers };
}

export function createQuotaExporter(filePath = DEFAULT_QUOTA_EXPORT_PATH) {
  if (typeof filePath === 'string' && filePath.length > 2048) filePath = DEFAULT_QUOTA_EXPORT_PATH;
  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) filePath = DEFAULT_QUOTA_EXPORT_PATH;
  else filePath = filePath.trim();
  if (filePath.includes('\0') || isUncPath(filePath)) filePath = DEFAULT_QUOTA_EXPORT_PATH;
  let lastJson = null;
  let lastGroups = null;
  let lastObservedSec = null;
  function clear() {
    lastJson = null;
    lastGroups = null;
    lastObservedSec = null;
    if (isUncPath(filePath)) return false;
    try {
      const dirSt = lstatSync(dirname(filePath), STAT_NO_THROW);
      if (dirSt?.isSymbolicLink()) return false;
      const fileSt = lstatSync(filePath, STAT_NO_THROW);
      if (!fileSt) return true;
      if (fileSt.isSymbolicLink() || !fileSt.isFile()) return false;
      unlinkSync(filePath);
    } catch (error) { if (error?.code !== 'ENOENT') return false; }
    return true;
  }
  function publish(groups, observedAt) {
    if (!Array.isArray(groups) || !Number.isFinite(observedAt) || observedAt <= 0) return false;
    const obsSec = Math.floor(observedAt / 1000);
    if (lastJson !== null && groups === lastGroups && obsSec === lastObservedSec) return true;
    try {
      const data = buildQuotaExport(groups, observedAt);
      if (!data) return false;
      const json = data === EMPTY_EXPORT ? EMPTY_EXPORT_JSON : JSON.stringify(data) + '\n';
      if (json === lastJson) {
        lastGroups = groups;
        lastObservedSec = obsSec;
        return true;
      }
      if (Buffer.byteLength(json, 'utf8') > 262_144) return false;
      atomicWriteJson(filePath, null, { rawText: json, wantStamp: false });
      lastJson = json;
      lastGroups = groups;
      lastObservedSec = obsSec;
      return true;
    } catch {
      lastJson = null;
      lastGroups = null;
      lastObservedSec = null;
      return false;
    }
  }
  return { publish, clear };
}
