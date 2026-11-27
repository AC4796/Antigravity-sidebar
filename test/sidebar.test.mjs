import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, createSettingsStore, normalizeSettings, validateSettings } from '../plugin/sidecars/agy_sidebar/settings.mjs';
import { createSidebarHtml, PANEL_VERSION } from '../plugin/sidecars/agy_sidebar/sidebar_ui.mjs';
import { createUsagePresentation } from '../plugin/sidecars/agy_sidebar/usage_ui.mjs';
import { createUsageHistory, summarizeUsage } from '../plugin/sidecars/agy_sidebar/usage_history.mjs';
import { classifyRequestError } from '../plugin/sidecars/agy_sidebar/errors.mjs';
import { summarizeGeneration, summarizeTurnQueue } from '../plugin/sidecars/agy_sidebar/metrics.mjs';
import { createSqliteSnapshotCache } from '../plugin/sidecars/agy_sidebar/sqlite_cache.mjs';
import { isBadPort } from '../plugin/sidecars/agy_sidebar/loopback_fetch.mjs';

// 1. 設定預設值、驗證、版本號遞增、重置與併發寫入測試
assert.equal(DEFAULT_SETTINGS.density, 'compact');
assert.equal(DEFAULT_SETTINGS.quotaIndicator, 'ring');
assert.equal(DEFAULT_SETTINGS.pollIntervalMs, 1500);
assert.equal('language' in DEFAULT_SETTINGS, false, '不應保留多語系設定');
assert.equal('showCacheHitInFooter' in DEFAULT_SETTINGS, false, '不應保留底欄膠囊設定');

const normalized = normalizeSettings({ cacheWarnMin: 10, cacheColdMin: 5, density: 'invalid', pollIntervalMs: 9999 });
assert.equal(normalized.density, 'compact');
assert.equal(normalized.pollIntervalMs, 1500);
assert.equal(normalized.cacheWarnMin, 10);
assert.equal(normalized.cacheColdMin, 11);

assert.deepEqual(
  validateSettings({ queueWarnSec: 45, quotaIndicator: 'bar', pollIntervalMs: 3000, bogus: true }),
  { quotaIndicator: 'bar', pollIntervalMs: 3000, queueWarnSec: 45 }
);

const tempDir = mkdtempSync(join(tmpdir(), 'agy-sidebar-test-'));
try {
  const store = createSettingsStore(join(tempDir, 'settings.json'));
  const v0 = store.version();
  assert.equal(store.read().quotaIndicator, 'ring');
  const updated = store.update({ quotaIndicator: 'bar', cacheWarnMin: 6, cacheColdMin: 8, pollIntervalMs: 1000 });
  assert.ok(store.version() > v0, '更新後設定版本號應單調遞增');
  assert.equal(updated.quotaIndicator, 'bar');
  assert.equal(updated.pollIntervalMs, 1000);
  store.update({ showUsageActivity: false });
  store.update({ showModelUsage: false });
  assert.equal(store.read().showUsageActivity, false);
  assert.equal(store.read().showModelUsage, false);
  const vBeforeReset = store.version();
  const reset = store.reset();
  assert.ok(store.version() > vBeforeReset, '重置後設定版本號應遞增');
  assert.deepEqual(reset, DEFAULT_SETTINGS);

  // 2. SQLite 快取故障計數與復原測試
  const dummyDb = join(tempDir, 'conv1.db');
  writeFileSync(dummyDb, 'mock-db-bytes');
  let failReads = true;
  const cache = createSqliteSnapshotCache(() => {
    if (failReads) throw new Error('SQLITE_BUSY');
    return { contextTokens: 1234 };
  });
  for (let i = 0; i < 10; i++) assert.equal(cache.read(dummyDb, true), null);
  assert.deepEqual(cache.health(dummyDb), { code: 'S4' }, '連續失敗 10 次應回報 S4');
  failReads = false;
  assert.deepEqual(cache.read(dummyDb, true), { contextTokens: 1234 });
  assert.equal(cache.health(dummyDb), null, '讀取復原後應清除 S4');

  // 3. 用量歷史快取節流與去重測試
  let readCalls = 0;
  let fakeNow = 1_700_000_000_000;
  const history = createUsageHistory({
    directories: [tempDir, join(tempDir, 'nonexistent')],
    readRequests: () => {
      readCalls++;
      return [
        { id: 'r1:abc', at: fakeNow, model: 'Gemini 2.5 Pro', uncached: 500, cacheRead: 2000, cacheWrite: 100, output: 300 },
        { id: 'r1:abc', at: fakeNow, model: 'Gemini 2.5 Pro', uncached: 500, cacheRead: 2000, cacheWrite: 100, output: 300 },
      ];
    },
    minRescanMs: 10_000,
    now: () => fakeNow,
  });
  const u1 = await history.read();
  assert.equal(readCalls, 1);
  assert.equal(u1.days.length, 1);
  assert.equal(u1.days[0].requests, 1, '相同 response_id 應自動去重');
  fakeNow += 5000;
  await history.read();
  assert.equal(readCalls, 1, 'minRescanMs 內不應重複掃描');
  await history.read({ force: true });
  assert.equal(readCalls, 1, '檔案 stamp 未變時應沿用快取');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

// 4. Loopback bad port 檢測
assert.equal(isBadPort(4045), true);
assert.equal(isBadPort(6000), true);
assert.equal(isBadPort(8080), false);

// 5. 錯誤分類與指標計算測試
assert.equal(classifyRequestError('HTTP 429 rate limit retry in 12s').kind, 'rate_limited');
assert.equal(classifyRequestError('HTTP 429 rate limit retry in 12s').retryAfterSec, 12);
assert.equal(classifyRequestError('prompt exceeds maximum context length').kind, 'context_overflow');
assert.equal(classifyRequestError('UNAUTHENTICATED 401').kind, 'auth_error');
assert.equal(classifyRequestError('503 Service Unavailable').kind, 'service_unavailable');
assert.equal(classifyRequestError('request timeout').kind, 'request_timeout');
assert.equal(classifyRequestError('ECONNRESET').kind, 'network_error');

const gen = summarizeGeneration({ ttft: 1.5, streaming: 2.5, output: 200, reply: 150, thinking: 50 });
assert.equal(gen.duration, 4);
assert.equal(gen.tps, 50);

const tq = summarizeTurnQueue(
  [{ lastStepIndex: 0, stepIndices: [1], generation: { ttft: 2.2 } }],
  [{ idx: 0, step_type: 14, status: 3 }, { idx: 1, step_type: 15, status: 8 }],
  0
);
assert.equal(tq.isActive, true);
assert.deepEqual(tq.waits, [2.2]);

// 6. 繁體中文側邊欄 HTML 結構與零底欄殘留測試
const html = createSidebarHtml({ version: '1.3.0' });
assert.ok(html.includes('lang="zh-Hant"'));
assert.ok(html.includes('上下文視窗'));
assert.ok(html.includes('設定備份與重置'));
assert.ok(html.includes('btn-copy-summary'));
assert.ok(html.includes('status-dot'));
assert.ok(html.includes(`const PANEL_VERSION = ${PANEL_VERSION};`));
assert.equal(html.includes('deckCdp'), false, '不應包含底欄 CDP 邏輯');

// 7. 8 模型同日堆疊柱狀圖正規化防溢出測試
const usageUi = createUsagePresentation(n => String(n), s => String(s));
const todayTs = Date.now();
const multiModelUsage = summarizeUsage([
  { id: 'm0', at: todayTs, model: 'Model A', uncached: 98000, cacheRead: 0, cacheWrite: 0, output: 0 },
  ...Array.from({ length: 8 }, (_, i) => ({
    id: `m${i + 1}`, at: todayTs, model: `Model ${i + 1}`, uncached: 100, cacheRead: 0, cacheWrite: 0, output: 0,
  })),
]);
const modelHtml = usageUi.renderModelUsageHtml({ ...multiModelUsage, unread: 0 }, 'day', 0);
assert.ok(modelHtml.includes('model-axis'), '應包含時間軸刻度');
assert.ok(modelHtml.includes('其他模型'), '超過 7 個模型應彙整為其他模型');
const heights = [...modelHtml.matchAll(/height:([\d.]+)%/g)].map(m => Number(m[1]));
const totalHeight = heights.reduce((a, b) => a + b, 0);
assert.ok(totalHeight <= 100.5, `單日柱狀段總高度不得超過 100%，實得 ${totalHeight}%`);

console.log('ALL V1.3 UNIT & INTEGRATION TESTS PASSED');
