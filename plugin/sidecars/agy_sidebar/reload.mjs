import { lstatSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isUncPath } from './json_store.mjs';

const WATCH_EXT_RE = /\.(mjs|js|json|html|css|ps1)$/;
const STAT_BIGINT_OPTS = Object.freeze({ bigint: true, throwIfNoEntry: false });

// 監聽已安裝檔案變動以自動重載（10 秒輪詢、零 JSON 序列化指紋以降低 GC 與系統呼叫開銷）
const NOOP = () => {};
const EMPTY_OPTS = Object.freeze({});
const MAX_TIMER_MS = 2_147_483_647;
export function startSelfReloadWatcher(directory, onChanged, options = EMPTY_OPTS) {
  if (!directory || typeof directory !== 'string' || directory.length > 2048 || directory.includes('\0') || typeof onChanged !== 'function') return NOOP;
  directory = directory.trim();
  if (!directory || isUncPath(directory)) return NOOP;
  let { pollMs = 10000, settleMs = 1500 } = (options && typeof options === 'object' ? options : EMPTY_OPTS);
  const rawPoll = typeof pollMs === 'number' ? pollMs : (typeof pollMs === 'string' && pollMs.length <= 32 && pollMs.trim() ? Number(pollMs) : NaN);
  pollMs = Number.isFinite(rawPoll) && rawPoll >= 20 ? Math.floor(rawPoll) : 10000;
  if (pollMs > MAX_TIMER_MS) pollMs = MAX_TIMER_MS;
  const rawSettle = typeof settleMs === 'number' ? settleMs : (typeof settleMs === 'string' && settleMs.length <= 32 && settleMs.trim() ? Number(settleMs) : NaN);
  settleMs = Number.isFinite(rawSettle) && rawSettle >= 0 ? Math.floor(rawSettle) : 1500;
  if (settleMs > MAX_TIMER_MS) settleMs = MAX_TIMER_MS;
  const pluginDirectory = resolve(directory, '../..');
  const manifestPath = join(pluginDirectory, 'plugin.json');
  const markerPath = join(pluginDirectory, '.update-in-progress');
  let cachedDirMtime = -1n;
  let cachedFiles = null;

  let baseline = null;
  const snapshot = () => {
    try {
      if (lstatSync(pluginDirectory, STAT_BIGINT_OPTS)?.isSymbolicLink()) return null;
      if (lstatSync(markerPath, STAT_BIGINT_OPTS)) return null;
      const mStat = lstatSync(manifestPath, STAT_BIGINT_OPTS);
      if (!mStat) return baseline !== null ? '__REMOVED__' : null;
      const dStat = statSync(directory, STAT_BIGINT_OPTS);
      if (!dStat || !dStat.isDirectory()) return null;
      if (lstatSync(directory, STAT_BIGINT_OPTS)?.isSymbolicLink()) return null;
      if (mStat.isSymbolicLink()) return null;
      if (!cachedFiles || dStat.mtimeNs !== cachedDirMtime) {
        const names = [];
        for (const name of readdirSync(directory)) if (WATCH_EXT_RE.test(name)) names.push(name);
        names.sort();
        for (let i = 0; i < names.length; i++) names[i] = [names[i], join(directory, names[i])];
        cachedFiles = names;
        cachedDirMtime = dStat.mtimeNs;
      }
      let sig = `plugin.json:${mStat.mtimeNs}:${mStat.size}`;
      for (let i = 0; i < cachedFiles.length; i++) {
        const [name, full] = cachedFiles[i];
        const stat = lstatSync(full, STAT_BIGINT_OPTS);
        if (stat && !stat.isSymbolicLink()) sig += `|${name}:${stat.mtimeNs}:${stat.size}`;
      }
      return sig;
    } catch {
      return null;
    }
  };

  let bootedDuringUpdate = false;
  try { bootedDuringUpdate = Boolean(statSync(markerPath, STAT_BIGINT_OPTS)); } catch {}
  if (!bootedDuringUpdate) { try { bootedDuringUpdate = Boolean(lstatSync(markerPath, STAT_BIGINT_OPTS)); } catch {} }
  baseline = bootedDuringUpdate ? null : snapshot();
  let stopped = false;
  let pending = null;
  let changedAt = 0;
  const fireChanged = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    try { onChanged(); } catch {}
  };
  const timer = setInterval(() => {
    if (stopped) return;
    const current = snapshot();
    if (current === null || current === baseline) { pending = null; return; }
    if (baseline === null) {
      if (bootedDuringUpdate) { fireChanged(); return; }
      baseline = current;
      return;
    }
    if (current === '__REMOVED__') { fireChanged(); return; }
    const ts = Date.now();
    if (current !== pending) { pending = current; changedAt = ts; return; }
    if (ts < changedAt) changedAt = ts;
    if (ts - changedAt < settleMs) return;
    fireChanged();
  }, pollMs);
  timer.unref?.();
  return () => { stopped = true; clearInterval(timer); };
}
