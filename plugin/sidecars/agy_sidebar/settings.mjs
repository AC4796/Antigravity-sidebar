import { homedir } from 'node:os';
import { join } from 'node:path';
import { atomicWriteJson, fileStampKey, isUncPath, readJsonFile, stampByteSize } from './json_store.mjs';

const MAX_SETTINGS_BYTES = 65_536;

export const DEFAULT_SETTINGS = Object.freeze({
  density: 'compact',
  accentColor: 'blue',
  uiFont: 'system',
  quotaIndicator: 'ring',
  cacheIndicator: 'icon',
  resetFormat: 'compact',
  pollIntervalMs: 1500,
  showContextBreakdown: true,
  showRequestMetrics: true,
  showTurnMetrics: true,
  showContextWarnings: true,
  contextWarnPct: 75,
  contextCritPct: 90,
  showCacheWarnings: true,
  cacheWarnMin: 3,
  cacheColdMin: 4,
  showRequestErrors: true,
  showQueueWarnings: true,
  queueWarnSec: 30,
  lowQuotaWarnPct: 20,
  hideUnavailableQuota: true,
  exportQuotaJson: false,
  showUsageActivity: true,
  showModelUsage: true,
  showGoogleFlow: true,
  showCatMascot: true,
  catDesktopPet: true,
  catDesktopExternalBridge: false,
  catDesktopOpacity: 100,
  catDesktopTopmost: true,
  catDesktopBadge: true,
  catDesktopDnd: false,
  catDesktopLocked: false,
  catMascotTheme: 'auto',
  catMascotScale: 100,
  catMascotSound: true,
  catSoundPreset: 'duck',
  catSoulPersona: 'catgirl',
  catUserCall: '主人',
  catRefillAlert: true,
  catWorkCompanion: true,
  catLateNightRemind: true,
  catAutoChatter: true,
  catExprAuto: true,
  catXunerAnim: true,
});

const SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS));
const BOOL_CHOICE = Object.freeze([true, false]);

export const SETTING_CHOICES = Object.freeze({
  density: ['compact', 'standard'],
  accentColor: ['blue', 'violet', 'emerald', 'amber', 'rose'],
  uiFont: ['system', 'sans', 'mono', 'rounded'],
  quotaIndicator: ['ring', 'bar'],
  cacheIndicator: ['icon', 'ring', 'bar'],
  resetFormat: ['compact', 'localized'],
  pollIntervalMs: [1000, 1500, 3000],
  showContextBreakdown: BOOL_CHOICE,
  showRequestMetrics: BOOL_CHOICE,
  showTurnMetrics: BOOL_CHOICE,
  showContextWarnings: BOOL_CHOICE,
  showCacheWarnings: BOOL_CHOICE,
  showRequestErrors: BOOL_CHOICE,
  showQueueWarnings: BOOL_CHOICE,
  hideUnavailableQuota: BOOL_CHOICE,
  exportQuotaJson: BOOL_CHOICE,
  showUsageActivity: BOOL_CHOICE,
  showModelUsage: BOOL_CHOICE,
  showGoogleFlow: BOOL_CHOICE,
  showCatMascot: BOOL_CHOICE,
  catDesktopPet: BOOL_CHOICE,
  catDesktopExternalBridge: BOOL_CHOICE,
  catDesktopOpacity: [70, 85, 100],
  catDesktopTopmost: BOOL_CHOICE,
  catDesktopBadge: BOOL_CHOICE,
  catDesktopDnd: BOOL_CHOICE,
  catDesktopLocked: BOOL_CHOICE,
  catMascotTheme: ['auto', 'gemini', 'hydrogen', 'carbon', 'argon', 'claude', 'xuner', 'custom'],
  catMascotScale: [80, 100, 120, 140],
  catMascotSound: BOOL_CHOICE,
  catSoundPreset: ['duck', 'knock'],
  catSoulPersona: ['catgirl', 'tsundere', 'gentle', 'geek'],
  catRefillAlert: BOOL_CHOICE,
  catWorkCompanion: BOOL_CHOICE,
  catLateNightRemind: BOOL_CHOICE,
  catAutoChatter: BOOL_CHOICE,
  catExprAuto: BOOL_CHOICE,
  catXunerAnim: BOOL_CHOICE,
});

export const SETTING_RANGES = Object.freeze({
  cacheWarnMin: Object.freeze([1, 998]),
  cacheColdMin: Object.freeze([2, 999]),
  queueWarnSec: Object.freeze([1, 999]),
  lowQuotaWarnPct: Object.freeze([5, 50]),
  contextWarnPct: Object.freeze([30, 98]),
  contextCritPct: Object.freeze([35, 99]),
});
const SETTING_CHOICE_SETS = Object.create(null);
for (const k in SETTING_CHOICES) {
  const list = Object.freeze(SETTING_CHOICES[k]);
  if (list !== BOOL_CHOICE) SETTING_CHOICE_SETS[k] = new Set(list);
}

const CTRL_WS_RE = /[\r\n\t]+/g;
const CTRL_STRIP_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g;
const DEFAULT_SETTINGS_PATH = join(homedir(), '.gemini', 'config', 'agy-sidebar', 'settings.json');

export function validateSettings(raw, out = {}) {
  if (!out || typeof out !== 'object' || Array.isArray(out) || Object.isFrozen(out)) out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key in raw) {
    if (!Object.hasOwn(raw, key)) continue;
    const v = raw[key];
    if (Object.hasOwn(SETTING_CHOICES, key)) {
      const choices = SETTING_CHOICES[key];
      if (choices === BOOL_CHOICE ? typeof v === 'boolean' : SETTING_CHOICE_SETS[key].has(v)) out[key] = v;
    } else if (Object.hasOwn(SETTING_RANGES, key)) {
      const range = SETTING_RANGES[key];
      if (typeof v === 'number' && Number.isInteger(v) && v >= range[0] && v <= range[1]) out[key] = v;
    } else if (key === 'catUserCall' && typeof v === 'string' && v) {
      if (v === '主人') { out.catUserCall = '主人'; continue; }
      const rawCall = v.length > 128 ? v.slice(0, 128) : v;
      let clean = rawCall.replace(CTRL_STRIP_RE, '').replace(CTRL_WS_RE, ' ').trim();
      if (clean.length > 16) {
        const c15 = clean.charCodeAt(15);
        clean = clean.slice(0, (c15 >= 0xD800 && c15 <= 0xDBFF) ? 15 : 16).trimEnd();
      }
      if (clean) out.catUserCall = clean;
    }
  }
  return out;
}

function clampCacheWindow(next) {
  if (next.cacheColdMin <= next.cacheWarnMin) {
    if (next.cacheWarnMin < 999) next.cacheColdMin = next.cacheWarnMin + 1;
    else next.cacheWarnMin = next.cacheColdMin - 1;
  }
  if (next.contextCritPct <= next.contextWarnPct) {
    if (next.contextWarnPct < 99) next.contextCritPct = next.contextWarnPct + 1;
    else next.contextWarnPct = next.contextCritPct - 1;
  }
  return next;
}

export function normalizeSettings(raw = {}) {
  return clampCacheWindow(validateSettings(raw, { ...DEFAULT_SETTINGS }));
}

function isSameSettings(a, b) {
  if (a === b) return true;
  for (let i = 0; i < SETTING_KEYS.length; i++) {
    const k = SETTING_KEYS[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

export function createSettingsStore(filePath = DEFAULT_SETTINGS_PATH) {
  if (typeof filePath === 'string' && filePath.length > 2048) filePath = DEFAULT_SETTINGS_PATH;
  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) filePath = DEFAULT_SETTINGS_PATH;
  else filePath = (filePath.includes('\0') || isUncPath(filePath) || isUncPath(filePath.trim())) ? DEFAULT_SETTINGS_PATH : filePath.trim();
  let cached = DEFAULT_SETTINGS;
  let lastStat = '';
  let badStat = '';
  let missingStreak = 0;
  let rev = 1;

  function persist(next) {
    lastStat = atomicWriteJson(filePath, next);
    badStat = '';
    missingStreak = 0;
    const frozen = Object.isFrozen(next) ? next : Object.freeze(next);
    if (!isSameSettings(cached, frozen)) rev++;
    cached = frozen;
    return cached;
  }

  function resetOnMiss(syntaxKey = '') {
    if (lastStat !== '' && ++missingStreak < 2) return cached;
    if (lastStat !== '' && !isSameSettings(cached, DEFAULT_SETTINGS)) rev++;
    missingStreak = 0;
    cached = DEFAULT_SETTINGS;
    lastStat = '';
    badStat = syntaxKey;
    return cached;
  }

  function read() {
    const key = fileStampKey(filePath);
    if (!key) return resetOnMiss();
    if (key === lastStat || key === badStat) {
      missingStreak = 0;
      return cached;
    }
    if (stampByteSize(key) > MAX_SETTINGS_BYTES) return resetOnMiss(key);
    try {
      const next = Object.freeze(normalizeSettings(readJsonFile(filePath, MAX_SETTINGS_BYTES)));
      if (!isSameSettings(cached, next)) {
        cached = next;
        rev++;
      }
      lastStat = key;
      badStat = '';
      missingStreak = 0;
    } catch (error) {
      if (error?.code === 'ENOENT') return resetOnMiss();
      if (error instanceof SyntaxError || error?.code === 'ELOOP' || error?.code === 'EFBIG') return resetOnMiss(key);
    }
    return cached;
  }

  function update(patch) {
    const current = read();
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return lastStat !== '' ? current : persist(current);
    const valid = validateSettings(patch, Object.create(null));
    let hasKeys = false;
    for (const _ in valid) { hasKeys = true; break; }
    if (!hasKeys) return lastStat !== '' ? current : persist(current);
    if ('cacheColdMin' in valid && !('cacheWarnMin' in valid) && valid.cacheColdMin <= current.cacheWarnMin) {
      valid.cacheWarnMin = Math.max(1, valid.cacheColdMin - 1);
    } else if ('cacheWarnMin' in valid && !('cacheColdMin' in valid) && valid.cacheWarnMin >= current.cacheColdMin) {
      valid.cacheColdMin = Math.min(999, valid.cacheWarnMin + 1);
    }
    if ('contextCritPct' in valid && !('contextWarnPct' in valid) && valid.contextCritPct <= current.contextWarnPct) {
      valid.contextWarnPct = Math.max(30, valid.contextCritPct - 1);
    } else if ('contextWarnPct' in valid && !('contextCritPct' in valid) && valid.contextWarnPct >= current.contextCritPct) {
      valid.contextCritPct = Math.min(99, valid.contextWarnPct + 1);
    }
    const next = clampCacheWindow({ ...current, ...valid });
    if (lastStat !== '' && isSameSettings(current, next)) return current;
    return persist(next);
  }

  function reset() {
    const current = read();
    if (lastStat !== '' && isSameSettings(current, DEFAULT_SETTINGS)) return current;
    return persist(DEFAULT_SETTINGS);
  }

  return { read, update, reset, version: () => rev };
}
