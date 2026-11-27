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
assert.ok(modelHtml.includes('usage-bar-x'), '應包含原專案時間軸刻度');
assert.ok(modelHtml.includes('usage-nav'), '應包含原專案區間翻頁列');
assert.ok(modelHtml.includes('其他模型'), '超過 6 個模型系列應彙整為其他模型');
const actHtml = usageUi.renderActivityHtml({ ...multiModelUsage, unread: 0 }, 'daily');
assert.ok(actHtml.includes('usage-heat-month'), '熱力圖應包含月份標籤');
assert.ok(actHtml.includes('usage-foot'), '熱力圖應包含底部統計與圖例');

// 8. v1.3.1 審查修正回歸測試（preload、主題變數、狀態點、ctx-status、跨午夜、SQLite timeout、檔案完整性）
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

assert.ok(html.includes('<script src="/preload.js"></script>'), '必須載入 /preload.js 以接收宿主主題與 window.sidecar');
assert.equal(html.includes('@media (prefers-color-scheme: light)'), false, '不應使用系統 prefers-color-scheme 覆蓋宿主主題變數');
assert.ok(html.includes('id="status-dot" title="連線中…"'), 'status-dot 初始應為連線中狀態，而非預先綠燈');
assert.ok(html.includes("statusParts.join(' · ')"), 'ctx-status 應避免未知上限時開頭多出分隔點');
assert.ok(html.includes('usageRetryAfterMs'), 'refreshUsage 失敗時應短暫退避而非鎖定 20 秒');
assert.ok(html.includes('const todayKey = usageUi.localDay()'), '跨午夜應透過 todayKey 觸發今日統計重繪');

const inlineScriptMatch = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
assert.ok(inlineScriptMatch, '應包含側邊欄內嵌腳本');
new vm.Script(inlineScriptMatch[1], { filename: 'sidebar-inline.js' });

const convDbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
assert.ok(convDbSrc.includes('new DatabaseSync(dbPath, { readOnly: true, timeout: 150 })'), 'readConversationSnapshot 應設定 timeout: 150');
assert.ok(convDbSrc.includes("db.exec('PRAGMA busy_timeout = 150')"), 'readConversationSnapshot 應設定 PRAGMA busy_timeout = 150');

const pluginJson = JSON.parse(readFileSync(new URL('../plugin/plugin.json', import.meta.url), 'utf8'));
assert.equal(pluginJson.name, 'agy-sidebar');
const serverSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
assert.ok(serverSrc.includes("app.api('/api/settings/reset'"), 'server.mjs 應完整提供所有側邊欄 API 路由');

assert.ok(serverSrc.includes("data.conversationId.trim()) || app.config?.conversationId"), '空字串 conversationId 應正確回退至 app.config?.conversationId');
assert.ok(html.includes('if (activityTurnedOn || modelTurnedOn)'), '跨視窗外部開啟圖表時應立即重繪並觸發 refreshUsage');

assert.equal(html.includes(':root {'), false, '不應在 :root 定義或覆蓋宿主 CSS 主題變數');
assert.ok(html.includes('--sb-fg: var(--foreground, #ebebeb);'), '應於 body 讀取宿主 --foreground 變數避免淺色主題白字');
assert.equal(DEFAULT_SETTINGS.resetFormat, 'compact', '預設重置倒數格式應為 compact');
assert.deepEqual(validateSettings({ resetFormat: 'localized' }), { resetFormat: 'localized' });
assert.deepEqual(validateSettings({ resetFormat: 'invalid' }), {});
assert.ok(html.includes('data-seg-key="resetFormat"'), '設定頁應提供重置倒數中英格式切換');
console.log('ALL V1.3.4 REGRESSION TESTS PASSED');
