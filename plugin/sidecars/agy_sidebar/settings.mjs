import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_SETTINGS = Object.freeze({
  density: 'compact',
  quotaIndicator: 'ring',
  cacheIndicator: 'icon',
  resetFormat: 'compact',
  pollIntervalMs: 1500,
  showContextBreakdown: true,
  showRequestMetrics: true,
  showTurnMetrics: true,
  showContextWarnings: true,
  showCacheWarnings: true,
  cacheWarnMin: 3,
  cacheColdMin: 4,
  showRequestErrors: true,
  showQueueWarnings: true,
  queueWarnSec: 30,
  hideUnavailableQuota: true,
  showUsageActivity: true,
  showModelUsage: true,
});

const CHOICES = {
  density: ['compact', 'standard'],
  quotaIndicator: ['ring', 'bar'],
  cacheIndicator: ['icon', 'ring', 'bar'],
  resetFormat: ['compact', 'localized'],
  pollIntervalMs: [1000, 1500, 3000],
  showContextBreakdown: [true, false],
  showRequestMetrics: [true, false],
  showTurnMetrics: [true, false],
  showContextWarnings: [true, false],
  showCacheWarnings: [true, false],
  showRequestErrors: [true, false],
  showQueueWarnings: [true, false],
  hideUnavailableQuota: [true, false],
  showUsageActivity: [true, false],
  showModelUsage: [true, false],
};

const NUMERIC_RANGES = {
  cacheWarnMin: [1, 998],
  cacheColdMin: [2, 999],
  queueWarnSec: [1, 999],
};

export function validateSettings(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const validChoices = Object.entries(CHOICES)
    .filter(([key, values]) => values.includes(raw[key]))
    .map(([key]) => [key, raw[key]]);
  const validNumbers = Object.entries(NUMERIC_RANGES)
    .filter(([key, [min, max]]) => typeof raw[key] === 'number' && Number.isInteger(raw[key]) && raw[key] >= min && raw[key] <= max)
    .map(([key]) => [key, raw[key]]);
  return Object.fromEntries([...validChoices, ...validNumbers]);
}

export function normalizeSettings(raw = {}) {
  const next = { ...DEFAULT_SETTINGS, ...validateSettings(raw) };
  if (next.cacheColdMin <= next.cacheWarnMin) {
    if (next.cacheWarnMin < 999) next.cacheColdMin = next.cacheWarnMin + 1;
    else next.cacheWarnMin = next.cacheColdMin - 1;
  }
  return next;
}

export function createSettingsStore(filePath = join(homedir(), '.gemini', 'config', 'agy-sidebar', 'settings.json')) {
  let cached = { ...DEFAULT_SETTINGS };
  let lastStat = '';
  let writeSeq = 0;
  let rev = 1;

  function persist(next) {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${++writeSeq}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
    renameSync(tmp, filePath);
    cached = { ...next };
    lastStat = '';
    rev++;
    return read();
  }

  function read() {
    try {
      const stat = statSync(filePath, { bigint: true });
      const key = `${stat.ino}:${stat.size}:${stat.mtimeNs}`;
      if (key !== lastStat) {
        const raw = JSON.parse(readFileSync(filePath, 'utf8'));
        cached = normalizeSettings(raw);
        lastStat = key;
        rev++;
      }
    } catch (error) {
      if (error?.code === 'ENOENT' || error instanceof SyntaxError) {
        if (lastStat !== '') rev++;
        cached = { ...DEFAULT_SETTINGS };
        lastStat = '';
      }
    }
    return { ...cached };
  }

  function update(patch) {
    const current = read();
    const valid = validateSettings(patch);
    if ('cacheColdMin' in valid && !('cacheWarnMin' in valid) && valid.cacheColdMin <= current.cacheWarnMin) {
      valid.cacheWarnMin = Math.max(1, valid.cacheColdMin - 1);
    } else if ('cacheWarnMin' in valid && !('cacheColdMin' in valid) && valid.cacheWarnMin >= current.cacheColdMin) {
      valid.cacheColdMin = Math.min(999, valid.cacheWarnMin + 1);
    }
    const next = normalizeSettings({ ...current, ...valid });
    return persist(next);
  }

  function reset() {
    return persist({ ...DEFAULT_SETTINGS });
  }

  return { read, update, reset, version: () => rev };
}
