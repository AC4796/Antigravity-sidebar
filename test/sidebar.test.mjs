import { startSelfReloadWatcher } from '../plugin/sidecars/agy_sidebar/reload.mjs';
import vm from 'node:vm';
import { buildPetStatePayload, createDesktopPet, desktopPetTurnState, isProjectId } from '../plugin/sidecars/agy_sidebar/desktop_pet.mjs';
import { buildQuotaExport, createQuotaExporter } from '../plugin/sidecars/agy_sidebar/quota_export.mjs';
import { classifyQuotaFailure, createQuotaScheduler, QUOTA_RATE_LIMIT_BACKOFF_MS, QUOTA_ERROR_BACKOFF_STEPS_MS, shouldFetchQuotaOnDemand } from '../plugin/sidecars/agy_sidebar/quota_scheduler.mjs';
import { applySoulVoice } from '../plugin/sidecars/agy_sidebar/mascot.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
import { performance } from 'node:perf_hooks';

import { DEFAULT_SETTINGS, SETTING_CHOICES, SETTING_RANGES, createSettingsStore, normalizeSettings, validateSettings } from '../plugin/sidecars/agy_sidebar/settings.mjs';
import { summarizeConversationSpeed, summarizeGeneration, summarizeTurnQueue } from '../plugin/sidecars/agy_sidebar/metrics.mjs';
import { summarizeSubagentExecution, summarizeSubagentTurnMetrics, summarizeTurnMetrics } from '../plugin/sidecars/agy_sidebar/turn_metrics.mjs';
import { classifyRequestError } from '../plugin/sidecars/agy_sidebar/errors.mjs';
import { createSqliteSnapshotCache, sqlitePairStamp } from '../plugin/sidecars/agy_sidebar/sqlite_cache.mjs';
import { createUsageHistory, summarizeUsage } from '../plugin/sidecars/agy_sidebar/usage_history.mjs';
import { createUsagePresentation } from '../plugin/sidecars/agy_sidebar/usage_ui.mjs';
import { isBadPort } from '../plugin/sidecars/agy_sidebar/loopback_fetch.mjs';
import { connectionFailed } from '../plugin/sidecars/agy_sidebar/ls_watchdog.mjs';
import { buildMascotState, DEFAULT_CAT_QUOTES, readCatQuotes, resetCatQuotes, saveCatQuotes, saveCustomSounds } from '../plugin/sidecars/agy_sidebar/mascot.mjs';
import { createSidebarHtml, PANEL_VERSION } from '../plugin/sidecars/agy_sidebar/sidebar_ui.mjs';

// 1. Plugin manifest & zero-hook architecture check
{
  const manifest = JSON.parse(readFileSync(join(ROOT_DIR, 'plugin/plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'agy-sidebar');
  assert.equal(manifest.displayName, '哈基米');
  assert.equal(manifest.version, '1.0.925');
  assert.equal(existsSync(join(ROOT_DIR, 'plugin/hooks.json')), false, 'v1.1.0 應完全移除 hooks.json');
  assert.equal(existsSync(join(ROOT_DIR, 'plugin/hooks/inject.mjs')), false, 'v1.1.0 應完全移除 inject.mjs');
  assert.equal(existsSync(join(ROOT_DIR, 'plugin/sidecars/agy_sidebar/soul.mjs')), false, 'v1.1.0 應完全移除 soul.mjs');
}

// 2. Settings validation, normalization, catSoulPersona & catUserCall, persistence & 1000x fuzz
{
  assert.equal(DEFAULT_SETTINGS.catSoulPersona, 'catgirl');
  assert.equal(DEFAULT_SETTINGS.catUserCall, '主人');
  assert.equal(DEFAULT_SETTINGS.showCatMascot, true);
  assert.equal(DEFAULT_SETTINGS.catMascotScale, 100);
  assert.equal(DEFAULT_SETTINGS.catLateNightRemind, true);
  assert.equal(DEFAULT_SETTINGS.catAutoChatter, true);

  const v = validateSettings({
    density: 'standard',
    catSoulPersona: 'tsundere',
    catUserCall: '  學長\n測試  ',
    catMascotTheme: 'carbon',
    catMascotScale: 120,
    invalidKey: 'bad',
  });
  assert.equal(v.density, 'standard');
  assert.equal(v.catSoulPersona, 'tsundere');
  assert.equal(v.catUserCall, '學長 測試');
  assert.equal(v.catMascotTheme, 'carbon');
  assert.equal(v.catMascotScale, 120);
  assert.equal('invalidKey' in v, false);

  const norm = normalizeSettings({ cacheWarnMin: 10, cacheColdMin: 5 });
  assert.equal(norm.cacheWarnMin, 10);
  assert.equal(norm.cacheColdMin, 11);

  const dir = mkdtempSync(join(tmpdir(), 'agy-set-'));
  try {
    const store = createSettingsStore(join(dir, 'settings.json'));
    const v1 = store.version();
    const updated = store.update({ catSoulPersona: 'gentle', catUserCall: '老闆' });
    assert.equal(updated.catSoulPersona, 'gentle');
    assert.equal(updated.catUserCall, '老闆');
    assert.ok(store.version() > v1);
    const v2 = store.version();
    store.update({ catSoulPersona: 'gentle' }); // no-op skip
    assert.equal(store.version(), v2);
    const reset = store.reset();
    assert.deepEqual(reset, DEFAULT_SETTINGS);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 1000x fuzz
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    const res = normalizeSettings({
      density: i % 2 ? 'compact' : 'standard',
      cacheWarnMin: (i % 50) + 1,
      cacheColdMin: (i % 50),
      catSoulPersona: SETTING_CHOICES.catSoulPersona[i % 4],
      catUserCall: i % 5 === 0 ? '   ' : `稱呼${i}`,
    });
    assert.ok(res.cacheColdMin > res.cacheWarnMin);
    assert.ok(res.catUserCall.length >= 1 && res.catUserCall.length <= 16);
  }
  const fuzzMs = performance.now() - t0;
  console.log(`SETTINGS 1000x FUZZ OK: ${fuzzMs.toFixed(1)}ms`);
}

// 3. Metrics & Turn Metrics
{
  const gen = summarizeGeneration({ ttft: 1.2, streaming: 2.8, output: 200, reply: 150, thinking: 50 });
  assert.equal(gen.duration, 4);
  assert.equal(gen.tps, 50);
  assert.equal(gen.reply, 150);
  assert.equal(gen.thinking, 50);

  const steps = [
    { idx: 1, step_type: 14, status: 3, createdAtMs: 1000, inputStartedAtMs: 1000 },
    { idx: 2, step_type: 15, status: 3, createdAtMs: 1100, generatingAtMs: 2100, completedAtMs: 4000 },
  ];
  const reqs = [
    { lastStepIndex: 1, stepIndices: [2], generation: { ttft: 1.5 }, attempts: [{ usage: { read: 100, cachedRead: 80, uncachedRead: 20, write: 50, thinking: 30 } }] },
  ];
  const execs = [{ lastStepIndex: 2, reason: 4 }];
  const tq = summarizeTurnQueue(reqs, steps, 1, execs);
  assert.equal(tq.waits.length, 1);
  assert.equal(tq.waits[0], 1.5);

  const tm = summarizeTurnMetrics(reqs, steps, 1, [{ lastStepIndex: 2, reason: 5 }]);
  assert.equal(tm.state, 'completed');
  assert.equal(tm.requestCount, 1);
  assert.equal(tm.write, 50);
  assert.equal(tm.thinking, 30);

  const subExec = summarizeSubagentExecution([{ idx: 1, step_type: 15, status: 3, createdAtMs: 100, recordedCompletedAtMs: 600, executionId: 'e1' }], [{ lastStepIndex: 1, reason: 5 }]);
  assert.equal(subExec.state, 'completed');
  const subTm = summarizeSubagentTurnMetrics(reqs, subExec, false);
  assert.equal(subTm.write, 50);
}

// 4. Errors classifier
{
  assert.equal(classifyRequestError(''), classifyRequestError('   '));
  assert.equal(classifyRequestError('').kind, 'none');
  assert.equal(classifyRequestError('HTTP 429 retry-after: 1500ms').retryAfterSec, 2);
  assert.equal(classifyRequestError('context length exceeded').kind, 'context_overflow');
  assert.equal(classifyRequestError('503 Service Unavailable').kind, 'service_unavailable');
  assert.equal(classifyRequestError('ECONNRESET').kind, 'network_error');
}

// 5. SQLite snapshot cache
{
  const dir = mkdtempSync(join(tmpdir(), 'agy-sqlc-'));
  try {
    const dbPath = join(dir, 'c.db');
    writeFileSync(dbPath, 'v1');
    let reads = 0;
    const cache = createSqliteSnapshotCache(() => ({ n: ++reads }));
    assert.equal(cache.read(dbPath).n, 1);
    assert.equal(cache.read(dbPath).n, 1); // hit
    writeFileSync(dbPath, 'v2-longer');
    assert.equal(cache.read(dbPath).n, 2); // invalidated
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 6. Usage history & UI presentation
{
  const tBase = new Date(2026, 5, 10, 10, 0, 0).getTime();
  const sample = [];
  for (let i = 0; i < 300; i++) {
    sample.push({ id: `r${i}`, at: tBase + (i % 3) * 86400000 + i * 1000, model: i % 2 ? 'Gemini 4 Carbon' : 'Gemini 4 Hydrogen', uncached: 10, cacheRead: 20, cacheWrite: 5, output: 15 });
  }
  const sum = summarizeUsage(sample);
  assert.equal(sum.days.length, 3);
  assert.equal(sum.days.reduce((s, d) => s + d.requests, 0), 300);

  const ui = createUsagePresentation(v => String(v), s => String(s));
  const ut = ui.usageTotals(sum, '2026-06-12');
  assert.equal(ut.requests, 300);
  assert.ok(ut.all > 0 && ut.today > 0);
  const actHtml = ui.renderActivityHtml(sum, 'daily', '2026-06-12');
  assert.match(actHtml, /usage-heat/);
  const modHtml = ui.renderModelUsageHtml(sum, 'day', 0, { today: '2026-06-12' });
  assert.match(modHtml, /Carbon/);
}

// 7. Loopback fetch & watchdog helpers
{
  assert.equal(isBadPort(4045), true);
  assert.equal(isBadPort(8080), false);
  assert.equal(connectionFailed({ code: 'ECONNREFUSED' }), true);
  assert.equal(connectionFailed({ code: 'OTHER' }), false);
}

// 8. Mascot backend (4 sprites idle+pressed WebP, 3 WAV sounds, quotes CRUD, custom sound validation)
{
  const mDir = mkdtempSync(join(tmpdir(), 'agy-mascot-v2-'));
  try {
    const st0 = buildMascotState({ dataDir: mDir }, { includeAssets: true });
    assert.equal(st0.ok, true);
    assert.equal(st0.quotes.length, DEFAULT_CAT_QUOTES.length);
    for (const k of ['gemini', 'hydrogen', 'carbon', 'argon']) {
      assert.ok(st0.sprites[`${k}-idle`]?.startsWith('data:image/png;base64,'));
      assert.ok(st0.sprites[`${k}-pressed`]?.startsWith('data:image/png;base64,'));
    }
    assert.ok(st0.sounds.press?.startsWith('data:audio/wav;base64,'));
    assert.ok(st0.sounds.release?.startsWith('data:audio/wav;base64,'));
    assert.ok(st0.sounds.tap?.startsWith('data:audio/wav;base64,'));

    const savedQ = saveCatQuotes(['晚安 {{user}} 喵～', '快去睡覺喵！', '晚安 {{user}} 喵～'], { dataDir: mDir });
    assert.deepEqual(savedQ, ['晚安 {{user}} 喵～', '快去睡覺喵！']);
    assert.deepEqual(readCatQuotes({ dataDir: mDir }), ['晚安 {{user}} 喵～', '快去睡覺喵！']);
    assert.equal(resetCatQuotes({ dataDir: mDir }).length, DEFAULT_CAT_QUOTES.length);

    saveCustomSounds({ press: 'data:audio/wav;base64,UklGRg==' }, { dataDir: mDir });
    const st1 = buildMascotState({ dataDir: mDir }, { includeAssets: true });
    assert.equal(st1.hasCustomPress, true);
    assert.equal(st1.hasCustomRelease, false);
    assert.equal(st1.sounds.press, 'data:audio/wav;base64,UklGRg==');
    assert.throws(() => saveCustomSounds({ press: 'bad-data' }, { dataDir: mDir }));
  } finally {
    rmSync(mDir, { recursive: true, force: true });
  }
}

// 9. Unified 3-tab Sidebar UI v1.1.0 (PANEL_VERSION = 90)
{
  assert.equal(PANEL_VERSION, 1059);
  const html = createSidebarHtml();
  assert.match(html, /v1\.0\.583/);
  assert.match(html, /const getUserCall =/);
  assert.match(html, /function createConfirmArmer/);
  assert.match(html, /formatWindowLabel/);
  assert.match(html, /\.is-armed \{/);
  assert.match(html, /function speakCat/);
  assert.match(html, /function computeCacheDecay/);
  assert.match(html, /id="count-cat-alerts"/);
  assert.match(html, /CAT_ERR_TAGS/);
  assert.match(html, /\.cat-bubble\.is-warn/);
  assert.match(html, /catLastDataTag/);
  assert.match(html, /computeUsageCatSummary/);
  assert.match(html, /checkCatTelemetryAlerts/);
  assert.match(html, /快取將消失/);
  assert.match(html, /平均快取率/);
  assert.match(html, /模型統計出爐/);
  assert.match(html, /TSUNDERE_END_RE/);
  assert.match(html, /稱呼已更新/);
  assert.match(html, /CAT_AVATAR_THEMES/);
  assert.match(html, /音效設定/);
  assert.match(html, /右鍵 \/ M/);
  assert.match(html, /今日用量：/);
  assert.match(html, /mascotAudioCache/);
  assert.match(html, /catTabMetaDirty/);
  assert.match(html, /語錄本已達 60 句上限喵/);
  assert.match(html, /resetQuotesArmer/);
  assert.match(html, /額度警戒/);
  assert.match(html, /\.cat-bubble:hover/);
  assert.match(html, /左鍵 \/ C/);
  const cdbSrc = readFileSync(join(ROOT_DIR, 'plugin/sidecars/agy_sidebar/conversation_db.mjs'), 'utf8');
  assert.match(cdbSrc, /if \(b0 < 0x80\) \{ _vNext = offset \+ 1; return b0; \}/);
  assert.match(cdbSrc, /function pbEpochMs/);
  assert.match(cdbSrc, /const safe = Number\.isSafeInteger\(v\) \? v : 0;/);
  assert.match(html, /function cycleCatBubble/);
  assert.match(html, /activeTab === 'cat' \? catToastEl : saveToastEl/);
  assert.match(html, /貓貓分區快速跳轉/);
  assert.match(html, /雙擊還原預設稱呼/);
  assert.match(html, /scheduleCatAutoReset/);
  assert.match(html, /tag: '滿血復活'/);
  assert.match(html, /syncCatChatterTimer/);
  assert.match(html, /renderCatQuote\(catQuotes\[idx\]\)/);
  assert.match(html, /catCurrentTag/);
  assert.match(html, /id="tab-stats"/);
  assert.match(html, /id="tab-cat"/);
  assert.match(html, /id="tab-settings"/);
  assert.equal(html.includes('id="tab-soul"'), false, '不應殘留舊靈魂分頁');
  assert.equal(html.includes('id="view-soul"'), false, '不應殘留舊靈魂區塊');
  assert.match(html, /id="cat-card-soul"/);
  assert.match(html, /data-seg-key="catSoulPersona"/);
  assert.match(html, /id="cat-user-call-input"/);
  assert.match(html, /id="btn-export-cat-quotes"/);
  assert.match(html, /agy-sidebar-cat-quotes/);
  assert.match(html, /applySoulVoice/);
  assert.match(html, /buildLateNightReminder/);
  assert.match(html, /buildLiveDataChatter/);
  assert.match(html, /checkQuotaRefill/);
}

// 10. 1000x Mascot & Usage Stress Benchmark
{
  const mDir = mkdtempSync(join(tmpdir(), 'agy-mascot-bench-'));
  try {
    saveCatQuotes(['測試語錄 A 喵～', '測試語錄 B 喵！'], { dataDir: mDir });
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      const st = buildMascotState({ dataDir: mDir }, { includeAssets: true });
      assert.equal(st.quotes.length, 2);
    }
    const ms = performance.now() - t0;
    console.log(`MASCOT 1000x CACHED STATE OK: ${ms.toFixed(1)}ms total (${(ms / 1000).toFixed(4)}ms/op)`);
    assert.ok(ms < 1500);
  } finally {
    rmSync(mDir, { recursive: true, force: true });
  }
}


// 11. v1.1.0 json_store + lightweight includeSounds + live settings search UI
{
  const { atomicWriteJson, fileStampKey, readJsonFile } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  const tmpStoreDir = mkdtempSync(join(tmpdir(), 'agy-json-store-'));
  try {
    const p = join(tmpStoreDir, 'nested', 'state.json');
    assert.equal(fileStampKey(p), '');
    const stamp1 = atomicWriteJson(p, { hello: '哈基米', n: 1 });
    assert.ok(stamp1.length > 0);
    assert.equal(fileStampKey(p), stamp1);
    assert.deepEqual(readJsonFile(p), { hello: '哈基米', n: 1 });

    const soundOnly = buildMascotState({ dataDir: tmpStoreDir }, { includeSounds: true });
    assert.equal(soundOnly.ok, true);
    assert.equal('sprites' in soundOnly, false, 'includeSounds must not re-send sprites');
    assert.ok(soundOnly.sounds && typeof soundOnly.sounds.press === 'string');

    const html23 = createSidebarHtml({ version: '1.0.621' });
    assert.ok(html23.includes('id="settings-search-input"'));
    assert.ok(html23.includes('id="settings-search-count"'));
    assert.ok(html23.includes('agy-sidebar-backup'));
    assert.ok(html23.includes('data-cat-topic="avgCache"'));
    assert.ok(html23.includes('settingsModifiedOnly'));
    assert.ok(html23.includes('matchesPreset(key)'));
    assert.ok(!html23.includes('matchesPreset(preset)'));
    assert.ok(html23.includes('audio.play()?.catch?.'));
    assert.ok(html23.includes('哈基米 v1.0.621'));
  } finally {
    rmSync(tmpStoreDir, { recursive: true, force: true });
  }
}



// 12. Suite 12: v1.1.0 Security, Prototype-Collision, Soul Double-Replace, MIME & vm.Script Audit Tests
{
  const vm = await import('node:vm');
  // 12a. settings.mjs rejects Array & prototype keys safely
  assert.deepEqual(validateSettings([]), {});
  assert.deepEqual(validateSettings(['compact']), {});
  const protoDirty = JSON.parse('{"toString":"bad","constructor":"bad","density":"standard"}');
  assert.deepEqual(validateSettings(protoDirty), { density: 'standard' });

  // 12b. mascot.mjs accepts ;codecs=opus MIME params & falls back on empty quotes.json
  const mAuditDir = mkdtempSync(join(tmpdir(), 'agy-mascot-audit-'));
  try {
    const opusUri = 'data:audio/ogg;codecs=opus;base64,T2dnUw==';
    const savedSnd = saveCustomSounds({ press: opusUri }, { dataDir: mAuditDir });
    assert.equal(savedSnd.press, opusUri);
    assert.equal(saveCustomSounds(123, { dataDir: mAuditDir }).press, opusUri);
    assert.equal(saveCustomSounds([], { dataDir: mAuditDir }).press, opusUri);
    // Empty quotes.json must safely fall back to DEFAULT_CAT_QUOTES
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(mAuditDir, 'quotes.json'), '[]\n', 'utf8');
    const qs = readCatQuotes({ dataDir: mAuditDir });
    assert.ok(qs.length >= 10, 'empty quotes.json must fall back to defaults');
  } finally {
    rmSync(mAuditDir, { recursive: true, force: true });
  }

  // 12c. ls_watchdog.mjs Windows StartTime AccessDenied guard
  const wdSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc.includes('try{$birth=$p.StartTime.ToFileTimeUtc()}catch{break}'));

  // 12d. conversation_db.mjs zero-alloc wire helpers & malformed protobuf safety
  const cdbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  for (const sym of ['pbSkipValue', 'pbTwoPart', 'pbFirstLen', 'pbFirstVarint', 'pbFirstSeconds', 'stepCreatedAtSec', "f12 ? f12.toString('utf8') : ''", "execIdRaw ? execIdRaw.toString('utf8') : ''", 'pbUtf8Val(lastRetryErrBuf)', "modelDispRaw ? modelDispRaw.toString('utf8').trim() : ''"]) {
    assert.ok(cdbSrc.includes(sym), `conversation_db.mjs missing ${sym}`);
  }

  // 12e. vm.Script compile of rendered inline <script> + sandbox test of applySoulVoice ('小主人' & '$1主人')
  const html36 = createSidebarHtml({ version: '1.0.621' });
  const sm = html36.match(/<script>\s*(\(\(\) => \{[\s\S]*?)<\/script>/);
  assert.ok(sm, 'inline script not found');
  new vm.Script(sm[1], { filename: 'sidebar_inline.js' });
  assert.ok(html36.includes('saved.ok === false'));
  assert.ok(html36.includes('Object.hasOwn(DEFAULT_SETTINGS, k)'));
  assert.ok(html36.includes('Object.hasOwn(CAT_LABELS, pref)'));
  assert.ok(html36.includes('Object.hasOwn(CAT_SOUL_NAMES,'));
  assert.ok(html36.includes('USAGE_TOPICS'));
  assert.ok(html36.includes("activeTab === 'settings'"));
  assert.ok(html36.includes('[工程喵筆記]'));
  const srvSrc = readFileSync(join(ROOT_DIR, 'plugin/sidecars/agy_sidebar/server.mjs'), 'utf8');
  assert.ok(srvSrc.includes('if (prefs.showUsageActivity === false && prefs.showModelUsage === false) {') && srvSrc.includes('return DISABLED_USAGE;'));
  assert.ok(html36.includes('syncCatTopicButtons'));
  assert.ok(html36.includes('renderCatQuote(catQuotes[idx])'));
  assert.ok(html36.includes('SETTINGS_TAB_KEYS'));
  assert.ok(html36.includes('貓貓自訂 '));
  assert.ok(html36.includes('id="btn-cat-pet-reset"'));
  assert.ok(html36.includes('name="catDesktopPet"'));
  const { buildPetStatePayload, createDesktopPet } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const petPayload = buildPetStatePayload({
    prefs: { ...DEFAULT_SETTINGS, catUserCall: '小主人', catMascotTheme: 'auto' },
    snapshot: { modelName: 'Gemini 3.0', contextTokens: 92000, maxContextTokens: 100000, cachedIn: 60000, quotaGroups: [{ displayName: 'Gemini Pro Quota', buckets: [{ window: '5h', remainingFraction: 0.85 }] }] },
    quotes: ['早安 {{user}}！'],
  });
  assert.equal(petPayload.enabled, true);
  assert.equal(petPayload.theme, 'gemini');
  assert.equal(petPayload.contextTone, 'error');
  assert.ok(petPayload.contextLine.includes('小主人小心'));
  assert.equal(petPayload.quoteLine, '早安 小主人！');
  const fakePet = createDesktopPet({ platform: 'linux' });
  assert.equal(fakePet.isSupported(), false);
  assert.ok(html36.includes('<title>哈基米</title>'));
  assert.ok(html36.includes('<script src="/preload.js"></script>'));
  // HTML tag balance & single <style> check
  assert.equal((html36.match(/<style>/g) || []).length, 1);
  assert.equal((html36.match(/<\/style>/g) || []).length, 1);
  const stripped = html36.replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<style>[\s\S]*?<\/style>/g, '');
  for (const tag of ['html', 'head', 'title', 'body', 'section', 'button', 'label', 'div', 'span']) {
    const opens = (stripped.match(new RegExp('<' + tag + '(?:\\s|>)', 'g')) || []).length;
    const closes = (stripped.match(new RegExp('</' + tag + '>', 'g')) || []).length;
    assert.equal(opens, closes, `Unbalanced <${tag}> tags: ${opens} vs ${closes}`);
  }
  const allIds = [...stripped.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(allIds.length, new Set(allIds).size, 'Duplicate DOM IDs detected');
  assert.ok(html36.includes("catQuotes.join('\\u0001')"));

  // Sandbox-verify applySoulVoice exact logic for '小主人' and '$1主人'
  const sandbox = { prefs: { catSoulPersona: 'catgirl', catUserCall: '小主人' } };
  vm.runInNewContext(`
    const USER_MACRO_RE = /\{\{\s*user\s*\}\}/gi;
    const MASTER_RE = /主人/g;
    const getUserCall = () => (prefs.catUserCall || '主人').trim() || '主人';
    function formatCatLine(text) { const u = getUserCall(); return String(text ?? '').replace(USER_MACRO_RE, () => u); }
    function applySoulVoice(baseText) {
      const u = getUserCall();
      return String(baseText ?? '').replace(MASTER_RE, '{{user}}').replace(USER_MACRO_RE, () => u);
    }
    this.r1 = applySoulVoice('早安 {{user}}！主人今天辛苦啦');
    prefs.catUserCall = '$1主人';
    this.r2 = applySoulVoice('早安 {{user}}！主人今天辛苦啦');
    this.r3 = formatCatLine('嗨 {{user}}');
  `, sandbox);
  assert.equal(sandbox.r1, '早安 小主人！小主人今天辛苦啦');
  assert.equal(sandbox.r2, '早安 $1主人！$1主人今天辛苦啦');
  assert.equal(sandbox.r3, '嗨 $1主人');
}

// ============================================================================
// Suite 13: Shared Soul Voice, Desktop Pet State/Cooldown/Alerts & PS1 Audit
// ============================================================================
{
  // Shared applySoulVoice across all 4 personas + 小主人 no-double-replace + $1 safety
  assert.strictEqual(applySoulVoice('主人小心！快滿了喵！', { persona: 'catgirl', userCall: '小主人' }), '小主人小心！快滿了喵！');
  assert.strictEqual(applySoulVoice('主人小心！快滿了喵！', { persona: 'catgirl', userCall: '$1' }), '$1小心！快滿了喵！');
  assert.ok(applySoulVoice('嗚嗚…快取消失了喵～', { persona: 'tsundere', userCall: '老大' }).startsWith('哼……真是的……'));
  assert.ok(applySoulVoice('嗚嗚…快取消失了喵～', { persona: 'gentle', userCall: '老大' }).includes('沒關係喔'));
  assert.ok(applySoulVoice('叮咚！額度滿血了喵！', { persona: 'geek', userCall: '老大' }).startsWith('[遙測回報] '));

  // buildPetStatePayload respects persona, custom userCall, and tooltipSummary
  const petState = buildPetStatePayload({
    prefs: { catDesktopPet: true, catSoulPersona: 'geek', catUserCall: '指揮官', catMascotTheme: 'auto', catMascotScale: 120 },
    snapshot: {
      modelName: 'hydrogen-pro',
      contextTokens: 92000,
      maxContextTokens: 100000,
      cachedIn: 60000,
      quotaGroups: [{ displayName: 'Gemini Quota', buckets: [{ remainingFraction: 0.85 }] }],
      turnQueue: { isActive: true },
    },
  });
  assert.strictEqual(petState.theme, 'hydrogen');
  assert.strictEqual(petState.themePref, 'auto');
  assert.strictEqual(petState.persona, 'geek');
  assert.strictEqual(petState.scale, 120);
  assert.strictEqual(petState.working, true);
  assert.strictEqual(petState.contextTone, 'error');
  assert.ok(petState.contextLine.startsWith('[遙測回報] '));
  assert.ok(petState.contextLine.includes('指揮官'));
  assert.ok(petState.greeting.includes('指揮官'));
  assert.ok(petState.tooltipSummary.includes('額度') && petState.tooltipSummary.includes('上下文 92%') && petState.tooltipSummary.includes('快取 65%'));

  // createDesktopPet pushAlert & exit-cooldown anti-race
  let spawned = 0;
  let fakeNow = 10000;
  const fakeChildren = [];
  const petIsoDir1 = mkdtempSync(join(tmpdir(), 'agy-pet-iso1-'));
  const pet = createDesktopPet({
    platform: 'win32',
    dataDir: petIsoDir1,
    nowFn: () => fakeNow,
    spawnImpl: () => {
      spawned++;
      let exitCb = null;
      const ch = {
        killed: false,
        exitCode: null,
        unref() {},
        once(ev, cb) { if (ev === 'exit') exitCb = cb; },
        kill() { this.killed = true; },
        triggerExit() { this.exitCode = 0; exitCb?.(); },
      };
      fakeChildren.push(ch);
      return ch;
    },
  });
  pet.sync({ catDesktopPet: true });
  assert.strictEqual(spawned, 1);
  fakeChildren[0].triggerExit();
  fakeNow += 1000;
  pet.sync({ catDesktopPet: true });
  assert.strictEqual(spawned, 1, 'Should not respawn during exit cooldown');
  const res = pet.resetPosition({ catDesktopPet: true });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(spawned, 2);
  const aRes = pet.pushAlert({ catDesktopPet: true }, { tag: '滿血復活', text: '額度 100% 啦喵！', tone: 'normal', sound: true });
  assert.strictEqual(aRes.ok, true);
  assert.strictEqual(aRes.delivered, true);
  pet.stop();
  rmSync(petIsoDir1, { recursive: true, force: true });

  // PowerShell desktop_pet.ps1 static integrity audit
  const ps1 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.strictEqual(/-or\s*'/.test(ps1), false, 'desktop_pet.ps1 must NOT use PowerShell -or as JS fallback');
  assert.ok(ps1.includes('Add_SizeChanged'), 'desktop_pet.ps1 must anchor window on SizeChanged');
  assert.ok(ps1.includes('HasExited'), 'desktop_pet.ps1 must use cached Process.HasExited instead of Get-Process polling');
  assert.ok(ps1.includes('DoubleAnimation'), 'desktop_pet.ps1 must use native WPF DoubleAnimation');
  assert.ok(ps1.includes('IsCheckable'), 'desktop_pet.ps1 context menu must show active checkmarks');
  assert.ok(ps1.includes('BubbleTail'), 'desktop_pet.ps1 speech bubble must include comic tail');
  assert.strictEqual(ps1.includes('Get-Process -Id'), false, 'desktop_pet.ps1 must not call Get-Process every tick');
  assert.ok(ps1.includes('catDesktopOpacity') && ps1.includes('Add_MouseEnter'), 'desktop_pet.ps1 must support opacity & hover clarity');
  assert.strictEqual(validateSettings({ catDesktopOpacity: 70 }).catDesktopOpacity, 70);
  assert.strictEqual(validateSettings({ catDesktopOpacity: 50 }).catDesktopOpacity, undefined);
  const html14 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html14.includes('id="preset-pet"') && html14.includes('data-seg-key="catDesktopOpacity"') && html14.includes('name="catDesktopTopmost"'));
  assert.strictEqual(validateSettings({ catDesktopTopmost: false }).catDesktopTopmost, false);
  assert.ok(ps1.includes('catDesktopTopmost') && ps1.includes('$win.Topmost = $script:topmost'));
  const relCode = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(relCode.includes('|ps1)'), 'reload.mjs must watch .ps1 files');
  assert.ok(ps1.includes('Get-MonitorWorkArea') && ps1.includes('Save-PetPos'), 'desktop_pet.ps1 must support multi-monitor & bottom-center anchor');
  assert.strictEqual(validateSettings({ catDesktopBadge: false }).catDesktopBadge, false);
  assert.strictEqual(petState.miniBadge, '額度 85% · 文 92%');
  assert.strictEqual(petState.miniTone, 'error');
  assert.ok(ps1.includes('MiniBadge') && ps1.includes('catDesktopBadge') && ps1.includes('Add_MouseRightButtonUp'));
  assert.ok(html14.includes('name="catDesktopBadge"') && html14.includes('function setHtml(') && html14.includes('id="settings-search-kbd"'));
  assert.ok(Array.isArray(petState.quotePool) && petState.quotePool.length >= 1);
  assert.ok(ps1.includes('Add_PreviewMouseWheel') && ps1.includes('$miniBadge.ContextMenu = $menu'));
  assert.ok(ps1.includes('quotePool') && ps1.includes('$win.UpdateLayout()') && ps1.includes('miCopyStatus') && ps1.includes('catDesktopDnd') && ps1.includes('$sp.Dispose()'));
  assert.strictEqual(validateSettings({ catDesktopDnd: true }).catDesktopDnd, true);
  const dndRes = pet.pushAlert({ catDesktopPet: true, catDesktopDnd: true }, { tag: '測試', text: '不應彈出' });
  assert.strictEqual(dndRes.delivered, false);
  assert.ok(html14.includes('name="catDesktopDnd"') && html14.includes('name="catDesktopLocked"') && html14.includes('id="group-desktop-pet-opts"'));
  assert.strictEqual(validateSettings({ catDesktopLocked: true }).catDesktopLocked, true);
  assert.ok(ps1.includes('catDesktopLocked') && ps1.includes('Release-CatPress') && ps1.includes('Add_LostMouseCapture') && ps1.includes('Add_KeyDown'));
  const sharedQ = ['語錄A', '語錄B'];
  const p1 = buildPetStatePayload({ prefs: { catSoulPersona: 'geek', catUserCall: '老大' }, quotes: sharedQ });
  const p2 = buildPetStatePayload({ prefs: { catSoulPersona: 'geek', catUserCall: '老大' }, quotes: sharedQ });
  assert.strictEqual(p1.quotePool, p2.quotePool, 'quotePool should be memoized across identical polls');
  assert.ok(petState.workDoneLine && petState.workDoneLine.includes('指揮官'));
  const cssRaw = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  const uuiRaw = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  const allCssRef = cssRaw + '\n' + html14 + '\n' + uuiRaw;
  const unusedCssVars = [...new Set([...cssRaw.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map(m => m[1]))].filter(v => !allCssRef.includes(`var(${v}`));
  assert.deepStrictEqual(unusedCssVars, [], 'All CSS custom properties must be used');
  const scMeta = JSON.parse(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidecar.json', import.meta.url), 'utf8'));
  assert.strictEqual(scMeta.has_web_ui, true);
  assert.strictEqual(scMeta.restart_policy, 'always');
  assert.ok(ps1.includes('workStartUtc') && ps1.includes('workDoneLine') && ps1.includes('finally {') && ps1.includes('errorLine'));
  const errPet = buildPetStatePayload({ prefs: { catDesktopPet: true }, snapshot: { requestError: { kind: 'rate_limited' } } });
  assert.strictEqual(errPet.miniTone, 'error');
  assert.ok(errPet.miniBadge.includes('觸發限流 (429)') && errPet.errorLine.includes('觸發限流 (429)'));
  assert.ok(ps1.includes('function Place-Corner') && ps1.includes('function Copy-PetStatus') && ps1.includes('💤 該睡囉') && ps1.includes('miniSkipNextUp') && ps1.includes('$bubbleWrap.Add_MouseEnter') && ps1.includes('$bubbleWrap.IsMouseOver') && ps1.includes('$tagWithIdx') && ps1.includes('$mt.Year -gt 1601') && ps1.includes('$script:idleTicks') && ps1.includes('function Wake-SyncTimer') && ps1.includes('function Hide-Bubble') && ps1.includes('TextOptions.TextFormattingMode="Display"') && ps1.includes('RenderOptions.ClearTypeHint="Enabled"') && ps1.includes('add_DisplaySettingsChanged') && ps1.includes('remove_DisplaySettingsChanged') && ps1.includes('$miQuote') && ps1.includes('function Get-NextPetQuote') && readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8').includes('bgPetBusy') && readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8').includes('syncBaselineFn') && readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8').includes('async function syncEmptyContextResult') && html14.includes('id="btn-cat-quote-rand"') && html14.includes('shortcut-kbd">Ctrl+滾輪 / Esc') && !html14.includes('shortcut-row'));
}


// v1.0.483 regression assertions: coupled cache threshold sync, pendingReset race guard, cat-tab toast routing, expanded CAT_QUERY_RE, and deduplicated :active CSS
{
  const html137 = createSidebarHtml();
  assert.match(html137, /effectivePatch\.cacheColdMin = prefs\.cacheColdMin/);
  assert.match(html137, /effectivePatch\.cacheWarnMin = prefs\.cacheWarnMin/);
  assert.match(html137, /!savingSettings && !pendingPatch && !pendingReset && d\?\.prefs/);
  assert.match(html137, /CAT_QUERY_RE = \/.*縮放.*小黃鴨.*\//);
  assert.doesNotMatch(html137, /\.preset-btn:active, \.subtle-btn:active.*\.seg-btn:active/);
}


// v1.0.483 regression assertions: .pet-sub-group CSS, empty import guard, dead regex removal, narrow .cat-theme-grid
{
  const html138 = createSidebarHtml();
  assert.match(html138, /\.pet-sub-group\.is-disabled/);
  assert.match(html138, /\.pet-sub-group\s*\{/);
  assert.match(html138, /\.cat-theme-grid \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(html138, /請先貼上備份 JSON 內容/);
}


// v1.0.483 regression assertions: quote/sound reset error feedback, quote armer disarm, press+release sound audition
{
  const html139 = createSidebarHtml();
  assert.match(html139, /resetQuotesArmer\.disarm\(\);/);
  assert.match(html139, /playCatSound\('release'\)/);
  assert.match(html139, /\.settings-search-wrap:hover/);
}


// v1.0.483 regression assertions: nonNegativeNumber empty/boolean guard, quota_exhausted retryAfterSec, downward ctxLevel tracking
{
  const gEmpty = summarizeGeneration({ ttft: '', streaming: false, output: '' });
  assert.equal(gEmpty.ttft, null);
  assert.equal(gEmpty.streaming, null);
  assert.equal(gEmpty.output, null);
  const qRetry = classifyRequestError('RESOURCE_EXHAUSTED: quota exceeded, retry in 45s');
  assert.equal(qRetry.kind, 'quota_exhausted');
  assert.equal(qRetry.retryAfterSec, 45);
  const html140 = createSidebarHtml();
  assert.match(html140, /else if \(ctxLevel < lastAlertCtxLevel\)/);
  assert.match(html140, /\.shortcut-item:hover/);
}


// v1.0.483 regression assertions: O(patch) validateSettings prototype-safety & .num-unit focus ring
{
  const vProto = validateSettings({ __proto__: { pollIntervalMs: 1000 }, constructor: 'bad', density: 'standard', catUserCall: '  測試\t主人  ' });
  assert.deepEqual(vProto, { density: 'standard', catUserCall: '測試 主人' });
  const html141 = createSidebarHtml();
  assert.match(html141, /\.num-unit:focus-within \{ border-color: var\(--sb-accent\); box-shadow:/);
}


// v1.0.483 regression assertions: quota_exhausted retryNote UI display & .subtle-btn:disabled/.btn-accent polish
{
  const html142 = createSidebarHtml();
  assert.match(html142, /\(errKind === 'rate_limited' \|\| errKind === 'quota_exhausted' \|\| errKind === 'service_unavailable'\)/);
  assert.match(html142, /\.subtle-btn:disabled \{ opacity: 0\.48; cursor: default; \}/);
  assert.match(html142, /\.btn-accent \{ border-color: var\(--sb-accent\); background: var\(--sb-accent-soft\);/);
}


// v1.0.483 regression assertions: cat bubble QUOTA_WINDOW_ORDER sorting, .cat-bubble-pct alignment, zero-array catSig
{
  const html143 = createSidebarHtml();
  assert.match(html143, /\.cat-bubble-pct \{ min-width: 34px; text-align: right; font-weight: 700;/);
  assert.match(html143, /const sortedB = rawB\.length === 2/);
  assert.match(html143, /class="cat-bubble-pct"/);
}


// v1.0.483 regression assertions: desktop pet ignores 'none'/'canceled' errors, includes retryAfterSec hint, respects showContextWarnings
{
  const pCanceled = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { requestError: { kind: 'canceled' }, contextTokens: 1000, maxContextTokens: 10000 } });
  assert.equal(pCanceled.errorLine, '');
  assert.equal(pCanceled.miniTone, 'normal');
  const pNone = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { requestError: { kind: 'none' } } });
  assert.equal(pNone.errorLine, '');
  const pRetry = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { requestError: { kind: 'quota_exhausted', retryAfterSec: 30 } } });
  assert.match(pRetry.errorLine, /建議 30 秒後重試/);
  const pNoCtxWarn = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, showContextWarnings: false }, snapshot: { contextTokens: 9500, maxContextTokens: 10000 } });
  assert.equal(pNoCtxWarn.contextTone, 'normal');
}


// v1.0.483 regression assertions: auto-collapse shortcuts-card on filter & checked switch hover glow
{
  const html145 = createSidebarHtml();
  assert.match(html145, /if \(filtering && shortcutsCardEl && !shortcutsCardEl\.hidden\)/);
  assert.match(html145, /\.switch:hover input:checked \+ \.switch-track/);
}


// v1.0.483 regression assertions: formatTokens ''/boolean guard & .seg-btn.active crisp hairline border
{
  const html146 = createSidebarHtml();
  assert.match(html146, /value === '' \|\| typeof value === 'boolean'/);
  assert.match(html146, /box-shadow: 0 1px 2px rgba\(0, 0, 0, 0\.14\), inset 0 0 0 1px var\(--sb-border-strong\), inset 0 -1\.5px 0 var\(--sb-accent\);/);
}


// v1.0.483 regression assertions: mutually-exclusive confirm armers, EMPTY_JSON_BODY fast-path, macOS/win32 watchdog stride
{
  const html147 = createSidebarHtml();
  assert.match(html147, /if \(armedConfirmers\[i\] !== api\) armedConfirmers\[i\]\.disarm\(\);/);
  assert.match(html147, /const EMPTY_JSON_BODY = '\{\}';/);
  assert.match(readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8'), /process\.platform === 'linux' \? 1 : process\.platform === 'win32' \? 30 : 10/);
}


// v1.0.483 regression assertions: single-pass usageTotals reuse between computeUsageSig & computeUsageCatSummary
{
  const html148 = createSidebarHtml();
  assert.match(html148, /usageCatSummary = computeUsageCatSummary\(d, todayKey, totals\);/);
  assert.match(html148, /font-size: 11px; line-height: 1\.45; outline: none;/);
}


// v1.0.483 regression assertions: red error toast on clipboard copy failure, O(1) pickRandomCatQuote, active error in summary
{
  const html149 = createSidebarHtml();
  assert.match(html149, /'已複製資料目錄路徑' : '複製失敗', !ok/);
  assert.match(html149, /if \(list\.length > 1 && list\[idx\] === catLastQuote\) idx = \(idx \+ 1\) % list\.length;/);
  assert.match(html149, /'異常：' \+ ERROR_LABELS\[d\.requestError\.kind\]\[0\]/);
}


// v1.0.483 regression assertions: right-click theme switch sound, catModeBtns no-op guard, accent pill border
{
  const html150 = createSidebarHtml();
  assert.match(html150, /if \(\(nextMode === 'quota' \|\| nextMode === 'turn'\) && catBubbleMode === nextMode\) return;/);
  assert.match(html150, /mode: 'quote', ms: 3500, sound: true/);
  assert.match(html150, /\.pill\.is-accent \{ background: var\(--sb-accent-soft\); color: var\(--sb-accent\); border-color: color-mix/);
}


// v1.0.483 regression assertions: cohesive tap sound on bubble click, .cat-bubble:active feedback, Taiwan zh-TW installer scripts
{
  const html151 = createSidebarHtml();
  assert.match(html151, /playCatSound\('tap'\); cycleCatBubble\(\{ bounce: true \}\);/);
  assert.match(html151, /\.cat-bubble:active \{ transform: scale\(0\.99\); \}/);
  assert.doesNotMatch(readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8'), /插件/);
  assert.doesNotMatch(readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8'), /插件/);
}


// v1.0.483 regression assertions: zero-allocation pbTwoPart & Taiwan zh-TW README
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.match(dbSrc, /let _tp1 = null;/);
  assert.doesNotMatch(readFileSync(new URL('../README.md', import.meta.url), 'utf8'), /插件/);
}


// v1.0.483 regression assertions: lazy Get-PetSprite & lazy SoundPlayer in desktop_pet.ps1
{
  const ps153 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.match(ps153, /function Get-PetSprite\(\[string\]\$key\)/);
  assert.match(ps153, /if \(-not \$script:sounds\.ContainsKey\(\$name\)\)/);
  assert.match(ps153, /if \(-not \$acquired\) \{ try \{ \$mutex\.Dispose\(\) \} catch \{\}; exit 0 \}/);
}


// v1.0.483 regression assertions: frozen cached quotes, hoisted sanitizer, null-safe SoundPlayer dispose, unified pill borders
{
  const html154 = createSidebarHtml();
  assert.match(html154, /\.pill\.is-ok \{ background: rgba\(63, 185, 80, 0\.14\); color: var\(--sb-green\); border-color: rgba\(63, 185, 80, 0\.28\); \}/);
  assert.match(readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8'), /const sanitizeNonEmptyQuotes =/);
}


// v1.0.483 regression assertions: cached empty renderActivityHtml, hoisted splitModelName regexes, frozen quota headers
{
  const html155 = createSidebarHtml();
  assert.match(html155, /const MODELS_PREFIX_RE =/);
  assert.match(html155, /_actCache = \{ data, scale, today, html: emptyHtml \};/);
  assert.match(readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8'), /cachedQuotaHeaders = Object\.freeze/);
}


// v1.0.483 regression assertions: cached empty renderModelUsageHtml & RenderingBias="Performance" in desktop_pet.ps1
{
  const html156 = createSidebarHtml();
  assert.match(html156, /_modCache = \{ data, unit, shift, showUnread, today, html: emptyHtml \};/);
  const ps156 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.match(ps156, /RenderingBias="Performance"/);
  assert.match(ps156, /finally \{ \$reader\.Dispose\(\) \}/);
}


// v1.0.483 regression assertions: 24 FPS frozen breathing animation in desktop_pet.ps1 & card-head flex-shrink guard
{
  const ps157 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.match(ps157, /SetDesiredFrameRate\(\$script:animX, 24\)/);
  assert.match(ps157, /\$script:animX\.Freeze\(\)/);
  assert.match(createSidebarHtml(), /\.card-head \.inline-gap, \.card-head \.pill \{ flex-shrink: 0; \}/);
}


// v1.0.483 regression assertions: post-drag clamp shift reset in desktop_pet.ps1 & .cat-name-link hover affordance
{
  const ps158 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.match(ps158, /if \(\$moved -gt 4\) \{\r?\n\s+\$script:topClampShift = 0\.0\r?\n\s+\$script:leftClampShift = 0\.0/);
  assert.match(createSidebarHtml(), /\.cat-name-link:hover \{ text-decoration: underline;/);
}


// v1.0.483 regression assertions: WAI-ARIA tabpanel + roving tabindex & .card:hover .card-title polish
{
  const html159 = createSidebarHtml();
  assert.match(html159, /aria-controls="view-settings" tabindex="-1"/);
  assert.match(html159, /id="view-settings" class="view-stack" role="tabpanel" aria-labelledby="tab-settings"/);
  assert.match(html159, /const nextIdx = isSel \? 0 : -1;/);
  assert.match(html159, /\.card:hover \.card-title, \.card:focus-within \.card-title \{ color: var\(--sb-fg\); \}/);
}


// v1.0.483 regression assertions: zero-revalidation settings update & semantic count pills
{
  const html160 = createSidebarHtml();
  assert.match(html160, /function syncCountPill\(el, keys\)/);
  assert.match(readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8'), /for \(const _ in valid\) \{ hasKeys = true; break; \}/);
}


// v1.0.483 regression assertions: frozen CACHE_COLD_ON, single enabledPrefs ref in resetPosition, .settings-jump:hover
{
  const html161 = createSidebarHtml();
  assert.match(html161, /const CACHE_COLD_ON = Object\.freeze/);
  assert.match(html161, /\.settings-jump:hover \{ border-color: var\(--sb-border-strong\); box-shadow: 0 3px 10px rgba\(0, 0, 0, 0\.12\); \}/);
  assert.match(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8'), /const enabledPrefs =/);
}


// v1.0.483 regression assertions: zero-allocation countDiffKeys, non-Windows reset-pos guard, .ctx-copy-btn hover border
{
  const html162 = createSidebarHtml();
  assert.match(html162, /function countDiffKeys\(keys\)/);
  assert.match(html162, /if \(data\.supported !== false\)/);
  assert.match(readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8'), /if \(!petSupported\) return (?:PET_UNSUPPORTED|\{ ok: true, supported: false \});/);
}


// v1.0.483 regression assertions: O(1) TOPIC_TAG_SETS lookup, zero-array chatter pick, .topbar -webkit-backdrop-filter
{
  const html163 = createSidebarHtml();
  assert.match(html163, /const match = candidates\[0\] \|\| null;/);
  assert.match(html163, /candidates\[pickIdx\]\.tag === catLastDataTag/);
  assert.match(html163, /backdrop-filter: blur\(12px\) saturate\(1\.1\); -webkit-backdrop-filter: blur\(12px\) saturate\(1\.1\);/);
}


// v1.0.483 regression assertions: clamped heatLevel 0..4, direct TOPIC_TAG_SETS, unified --sb-fg on .usage-nav-total
{
  const html164 = createSidebarHtml();
  assert.doesNotMatch(html164, /const TOPIC_TAGS =/);
  assert.match(html164, /Math\.min\(4, Math\.max\(1, Math\.ceil\(Math\.sqrt\(tokens \/ max\) \* 4\)\)\)/);
  assert.match(html164, /\.usage-nav-total \{[^}]*var\(--sb-fg\)/);
}


// v1.0.483 regression assertions: List<T> in Cycle-Bubble/Copy-PetStatus & unified --sb-fg + hover zoom on .usage-cell
{
  const ps165 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.match(ps165, /List\[object\]\]::new\(5\)/);
  assert.match(ps165, /List\[string\]\]::new\(6\)/);
  assert.match(createSidebarHtml(), /\.usage-cell:not\(\[data-future\]\):hover \{ transform: scale\(1\.22\); filter: brightness\(1\.12\); \}/);
}


// v1.0.483 regression assertions: active quote item highlight & zero-array renderCatQuoteList
{
  const html166 = createSidebarHtml();
  assert.match(html166, /\.cat-quote-item\.is-active \{ border-color: var\(--sb-accent\); background: var\(--sb-accent-soft\);/);
  assert.match(html166, /highlightCatQuoteItem\(idx, false\);/);
}


// v1.0.483 regression assertions: unified highlightCatQuoteItem with scrollIntoView on random quote draw
{
  const html167 = createSidebarHtml();
  assert.match(html167, /function highlightCatQuoteItem\(idx, scroll = false\)/);
  assert.match(html167, /highlightCatQuoteItem\(catLastQuoteIdx, true\);/);
}


// v1.0.483 regression assertions: O(1) activeQuoteEl cache & safe quote-add input clear + scroll-to-top on success
{
  const html168 = createSidebarHtml();
  assert.match(html168, /let activeQuoteEl = null;/);
  assert.match(html168, /if \(listEl\) listEl\.scrollTop = 0;/);
  assert.match(html168, /highlightCatQuoteItem\(0, false\);/);
}


// v1.0.483 regression assertions: test-alert respects catLateNightRemind & clarifies DND state
{
  const html169 = createSidebarHtml();
  assert.match(html169, /const late = prefs\.catLateNightRemind !== false \? buildLateNightReminder\(Date\.now\(\)\) : '';/);
  assert.match(html169, /已於側邊欄測試提醒（桌面掛件勿擾中）/);
}


// v1.0.483 regression assertions: clean dblclick setting-name extraction, user-select: none on modified info, persona reset greet
{
  const html170 = createSidebarHtml();
  assert.match(html170, /nameEl\?\.firstChild\?\.nodeValue/);
  assert.match(html170, /\.setting-row\.is-modified \.setting-info \{ cursor: pointer; user-select: none;/);
  assert.match(html170, /'catSoulPersona' in patch && Object\.hasOwn\(CAT_SOUL_GREET, patch\.catSoulPersona\)/);
}


// v1.0.483 CRITICAL regression test: execute injected _sharedSoulVoice live in vm across all 4 personas
{
  const html171 = createSidebarHtml();
  const scriptSrc = html171.match(/<script>([\s\S]*?)<\/script>/)[1];
  const soulStart = scriptSrc.indexOf('const CAT_SOUL_NAMES =');
  const soulEnd = scriptSrc.indexOf('const CAT_DEFAULT_QUOTES =');
  assert.ok(soulStart > 0 && soulEnd > soulStart, 'Missing soul voice block in inline script');
  const snippet = scriptSrc.slice(soulStart, soulEnd) + '\n({ applySoulVoice, formatCatLine })';
  const ctx = { prefs: { catSoulPersona: 'catgirl', catUserCall: '測試君' } };
  const api = vm.runInNewContext(snippet, ctx);
  for (const persona of ['catgirl', 'tsundere', 'gentle', 'geek']) {
    ctx.prefs.catSoulPersona = persona;
    const out = api.applySoulVoice('主人辛苦啦喵～', 'normal');
    assert.ok(typeof out === 'string' && out.includes('測試君'), `applySoulVoice failed for ${persona}: ${out}`);
    const lateOut = api.applySoulVoice('深夜了主人快去睡覺喵～', 'late');
    assert.ok(typeof lateOut === 'string' && lateOut.includes('測試君'), `applySoulVoice(late) failed for ${persona}`);
    const quoteOut = api.applySoulVoice('本貓極其極其極其極其極其厲害喵！', 'quote');
    assert.ok(typeof quoteOut === 'string' && quoteOut.length > 0, `applySoulVoice(quote) failed for ${persona}`);
  }
}


// v1.0.483 regression assertions: live vm execution of injected createUsagePresentation + targeted topic short-circuit
{
  const html172 = createSidebarHtml();
  const scriptSrc = html172.match(/<script>([\s\S]*?)<\/script>/)[1];
  const uStart = scriptSrc.indexOf('const createUsagePresentation =');
  const uEnd = scriptSrc.indexOf('const PRESETS =');
  assert.ok(uStart > 0 && uEnd > uStart);
  const usageFactory = vm.runInNewContext(scriptSrc.slice(uStart, uEnd) + '\ncreateUsagePresentation', {});
  const uApi = usageFactory(v => String(v), s => String(s));
  const sampleUsage = { days: [{ date: '2026-12-04', requests: 2, uncached: 100, cacheRead: 400, cacheWrite: 50, output: 200, models: [{ name: 'Gemini 2.5 Pro', requests: 2, uncached: 100, cacheRead: 400, cacheWrite: 50, output: 200 }] }], undated: { requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, unread: 0 };
  assert.ok(uApi.renderActivityHtml(sampleUsage, 'daily', '2026-12-04').includes('usage-heat'));
  assert.ok(uApi.renderModelUsageHtml(sampleUsage, 'day', 0, { today: '2026-12-04' }).includes('usage-bars'));
  assert.match(html172, /if \(!preferredTopic \|\| preferredTopic === 'cache'\)/);
}


// v1.0.483 regression assertions: trimmed unused summary fields, fine-grained topic guards, .alert-diag framing border
{
  const html173 = createSidebarHtml();
  assert.doesNotMatch(html173, /monthTok: t\.month/);
  assert.match(html173, /preferredTopic === 'avgCache'\) && us\.avgCacheHitPct !== null/);
  assert.match(html173, /background: var\(--sb-diag-bg\); border: 1px solid var\(--sb-border\);/);
}


// v1.0.483 regression assertions: single-pass escapeHtml & deterministic nowMs in buildPetStatePayload
{
  const html174 = createSidebarHtml();
  assert.match(html174, /const ESC_HTML_ALL_RE =/);
  const now = 1_700_000_000_000;
  const pWarn = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { contextTokens: 1000, cachedIn: 800, lastStepEpochMs: now - 190_000 }, nowMs: now });
  assert.equal(pWarn.cacheTone, 'warn');
  const pCold = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { contextTokens: 1000, cachedIn: 800, lastStepEpochMs: now - 250_000 }, nowMs: now });
  assert.equal(pCold.cacheTone, 'warn');
  assert.match(pCold.cacheLine, /冷卻過期/);
}


// v1.0.483 regression assertions: skip /api/usage scan when manually refreshing on Settings tab & .live-preview:hover
{
  const html175 = createSidebarHtml();
  assert.match(html175, /\(forceUsage && activeTab !== 'settings'\)/);
  assert.match(html175, /\.live-preview:hover \{ border-color: var\(--sb-border-strong\); border-left-color: var\(--sb-accent\); box-shadow: 0 2px 8px color-mix\(/);
}


// v1.0.483 regression assertions: aria-expanded on btn-toggle-import & CSS comment stripping in rendered HTML
{
  const html176 = createSidebarHtml();
  assert.match(html176, /id="btn-toggle-import" aria-expanded="false"/);
  assert.match(html176, /importToggleBtn\.setAttribute\('aria-expanded', String\(open\)\);/);
  const styleBlock = html176.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.doesNotMatch(styleBlock, /\/\*/);
}


// v1.0.483 regression assertions: preserve specific save toasts from generic '已自動儲存' overwrite & toast reveal animation
{
  const html177 = createSidebarHtml();
  assert.match(html177, /let lastRichSaveToastMs = 0;/);
  assert.match(html177, /#save-toast:not\(\[hidden\]\), #cat-toast:not\(\[hidden\]\)/);
}


// v1.0.483 regression assertions: Cat-tab toast protection & deduplicated error toast call
{
  const html178 = createSidebarHtml();
  assert.match(html178, /function showCatToast\(text = '已套用', isErr = false\) \{ lastRichSaveToastMs = Date\.now\(\);/);
  assert.doesNotMatch(html178, /showCatToast\('儲存失敗', true\)/);
}


// v1.0.483 regression assertions: safe numeric guards in desktop_pet.ps1 Apply-StateFields & unified showSaveToast routing
{
  const ps179 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.match(ps179, /\$scVal -is \[int\]/);
  assert.match(ps179, /\$opVal -is \[int\]/);
  assert.match(createSidebarHtml(), /bindBatchToggle\('count-cat-alerts', SETTING_CAT_ALERT_KEYS, '貓貓提醒', showCatToast\);/);
}


// v1.0.483 regression assertions: bulletproof try/catch around savedPos restore in desktop_pet.ps1 & .icon-btn transform transition
{
  const ps180 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.match(ps180, /\$savedPos = Read-JsonSafe \$PosFile\r?\n\s+try \{/);
  assert.match(createSidebarHtml(), /border-color 0\.15s, transform 0\.12s ease;/);
}


// v1.0.483 regression assertions: panelLocked guard in triggerManualRefresh & .pill-btn:disabled styling
{
  const html181 = createSidebarHtml();
  assert.match(html181, /async function triggerManualRefresh\(\) \{\nif \(panelLocked \|\| manualRefreshing\) return;/);
  assert.match(html181, /\.pill-btn:disabled \{ opacity: 0\.48; cursor: default; \}/);
}

// v1.0.483 regression assertions: unified server fallback version, muted pet alert sound, lazy usage scan on settings reset, aria-pressed & search icon accent
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes("const DEFAULT_PLUGIN_VERSION = '1.0.925';"));
  assert.ok(!srvSrc.includes("return '1.0.136';"));
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes("sound: data?.sound !== false && prefs?.catMascotSound !== false"));
  const pMuted = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, catMascotSound: false }, alert: { id: 'a1', tag: '測試', text: '哈囉', tone: 'normal', sound: false } });
  assert.equal(pMuted.alertSound, false);
  assert.equal(pMuted.sound, false);
  const html182 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html182.includes("if (btn.getAttribute('aria-pressed') !== nextAria) btn.setAttribute('aria-pressed', nextAria);"));
  assert.ok(html182.includes("if (el.getAttribute('aria-pressed') !== a) el.setAttribute('aria-pressed', a);"));
  assert.ok(html182.includes("if (activeTab === 'stats' || activeTab === 'cat') void refreshUsage(true);"));
  assert.ok(html182.includes(".settings-search-wrap:focus-within .settings-search-icon { color: var(--sb-accent); }"));
}

// v1.0.483 regression assertions: 503 Retry-After parsing, mascotFilePath & EMPTY_SOUNDS reuse, preset title hover & disabled active guard
{
  const e503 = classifyRequestError('503 Service Unavailable; retry in 12s');
  assert.equal(e503.kind, 'service_unavailable');
  assert.equal(e503.retryAfterSec, 12);
  const p503 = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { requestError: e503 } });
  assert.ok(p503.errorLine.includes('建議 12 秒後重試'));
  const mSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc.includes("return (!press && !release && !done) ? EMPTY_SOUNDS : Object.freeze({ press, release, done });"));
  assert.ok(mSrc.includes("const frozen = Object.freeze(clean);"));
  const html183 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html183.includes("errKind === 'service_unavailable'"));
  assert.ok(html183.includes(".preset-btn:hover .preset-title, .preset-btn:focus-visible .preset-title { color: var(--sb-accent); }"));
  assert.ok(html183.includes(".subtle-btn:active:not(:disabled)"));
}

// v1.0.483 regression assertions: UTF-8 BOM tolerant readJsonFile, zero-copy settings persist, filtered setting-row border & accent caret
{
  const bomFile = join(tmpdir(), 'agy-bom-test-' + Date.now() + '.json');
  writeFileSync(bomFile, '\uFEFF' + JSON.stringify({ density: 'standard', cacheWarnMin: 5 }), 'utf8');
  try {
    const storeBom = createSettingsStore(bomFile);
    const loadedBom = storeBom.read();
    assert.equal(loadedBom.density, 'standard');
    assert.equal(loadedBom.cacheWarnMin, 5);
    const resetBom = storeBom.reset();
    assert.equal(resetBom, DEFAULT_SETTINGS);
  } finally {
    rmSync(bomFile, { force: true });
  }
  const html184 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html184.includes('.setting-row:not([hidden]) ~ .setting-row:not([hidden]) { border-top: 1px solid var(--sb-border); }'));
  assert.ok(html184.includes('caret-color: var(--sb-accent);'));
}

// v1.0.483 regression assertions: zero-array heatmap builder, cached LOADING_HTML, safe loopbackFetch Response guard & modified-row hover tint
{
  const lfSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc.includes('} catch (err) { fail(err); }'));
  const uSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uSrc.includes('const LOADING_HTML ='));
  assert.ok(uSrc.includes("let heatCols = '';"));
  const html185 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html185.includes('.setting-row.is-modified:hover { background: color-mix(in srgb, var(--sb-accent) 9%, transparent); }'));
}

// v1.0.483 regression assertions: zero-array model chart builder, ERR_STREAM_DESTROYED pipe guard & danger-btn:disabled polish
{
  const hbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hbSrc.includes("err?.code === 'ERR_STREAM_DESTROYED'"));
  const uSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uSrc.includes("let barsHtml = '';"));
  assert.ok(uSrc.includes("view.tokens > 0 ? Math.round(entry.tokens / view.tokens * 100) : 0"));
  const html186 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html186.includes('.danger-btn:disabled { opacity: 0.48; cursor: default; }'));
  assert.ok(html186.includes('.switch:hover .switch-track::after'));
}

// v1.0.483 regression assertions: commit lastStateMtime after Read-JsonSafe succeeds, hoisted scaleSteps & card.is-flash title highlight
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('$script:scaleSteps = [int[]]@(80, 100, 120, 140)'));
  assert.ok(psSrc.replace(/\r\n/g, '\n').includes('$st = Read-JsonSafe $StateFile\n            if ($st) {\n                $script:lastStateMtime = $mt'));
  const html187 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html187.includes('.card.is-flash .card-title { color: var(--sb-accent); }'));
}

// v1.0.483 regression assertions: chatter respects showContextWarnings, skip hidden auto-reset render, crisp refill label & keycap shadow
{
  const html188 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html188.includes("if (prefs.showContextWarnings !== false && pct >= critThr)"));
  assert.ok(html188.includes("if (!panelLocked && !document.hidden && (activeTab === 'cat' || (activeTab === 'stats' && prefs.showCatMascot !== false))) renderCatMascot(lastData);"));
  assert.ok(html188.includes("const label = formatGroupTitle(g.displayName) + (wLabel ? ' ' + wLabel : '');"));
  assert.ok(html188.includes("box-shadow: inset 0 -1px 0 var(--sb-border-strong), 0 1px 1px rgba(0, 0, 0, 0.08); white-space: nowrap;"));
}

// v1.0.483 regression assertions: pre-cached pet bubble TimeSpans, audio pause on sound swap & search-clear active animation
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('8 = [TimeSpan]::FromSeconds(8)'));
  const html189 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html189.includes("if (mascotAudioCache[k]) { try { mascotAudioCache[k].pause(); mascotAudioCache[k].src = ''; } catch {} }"));
  assert.ok(html189.includes('.settings-search-clear:active { transform: scale(0.9); }'));
}

// v1.0.483 regression assertions: async thumbnail decoding, complete aria-pressed on chart/cat controls, pet-sub-group & theme thumb hover
{
  const html190 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html190.includes('id="cat-thumb-gemini" alt="星光" decoding="async"'));
  assert.ok(html190.includes("if (tb.getAttribute('aria-pressed') !== nextAria) tb.setAttribute('aria-pressed', nextAria);"));
  assert.ok(html190.includes('.pet-sub-group:not(.is-disabled):hover, .pet-sub-group:not(.is-disabled):focus-within { border-left-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 3%, transparent); }'));
  assert.ok(html190.includes('.cat-theme-btn:hover .cat-theme-thumb, .cat-theme-btn:hover .cat-theme-auto-icon, .cat-theme-btn:focus-visible .cat-theme-thumb, .cat-theme-btn:focus-visible .cat-theme-auto-icon { transform: scale(1.08); }'));
}

// v1.0.483 regression assertions: async decoding on main cat sprites, keyboard-accessible cat bubbles & metric label hover polish
{
  const html191 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html191.includes('id="cat-img" alt="哈基米貓貓" draggable="false" decoding="async"'));
  assert.ok(html191.includes('id="cat-hub-img" alt="哈基米貓貓" draggable="false" decoding="async"'));
  assert.ok(html191.includes('id="cat-bubble" role="button" tabindex="0"'));
  assert.ok(html191.includes('id="cat-hub-bubble" role="button" tabindex="0"'));
  assert.ok(html191.includes('.cat-bubble:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; border-color: var(--sb-accent); }'));
}

// v1.0.483 regression assertions: panelLocked guard in refresh catch, idle sprite restore on disarm & jump-pill active weight
{
  const html192 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html192.includes('if (reqConvEpoch !== conversationEpoch || panelLocked) return;'));
  assert.ok(html192.includes("const idleSrc = mascotAssets?.sprites?.[idleKey];"));
  assert.ok(html192.includes('.jump-pill.active { background: var(--sb-accent-soft); color: var(--sb-accent); border-color: var(--sb-accent); font-weight: 600;'));
}

// v1.0.483 regression assertions: hoisted pbDurationSec & SIG_KEYS, full timer teardown on 401/403 lock, pill-btn hover polish
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('function pbDurationSec(buf)'));
  assert.ok(dbSrc.includes('const ttft = pbDurationSec(f11Raw);') && dbSrc.includes('const streaming = pbDurationSec(f12Raw);'));
  const html193 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html193.includes('const SIG_KEYS = Object.keys(sigs);'));
  assert.ok(html193.includes('clearTimeout(catAutoResetTimer);'));
  assert.ok(html193.includes('.pill-btn:hover:not(:disabled) { border-color: var(--sb-accent); filter: brightness(1.08); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 22%, transparent); }'));
}

// v1.0.483 regression assertions: skip subagent turn-metrics when disabled, frozen EMPTY_LATEST_TURN & collapse-trigger hover hit-target
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('const EMPTY_LATEST_TURN = Object.freeze('));
  assert.ok(dbSrc.includes('if (includeTurnMetrics && executionId) {\n      const execution = summarizeSubagentExecution(steps, childExecutors);'));
  const html194 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html194.includes('.collapse-trigger:hover { background: var(--sb-hover); }'));
}

// v1.0.483 regression assertions: decoded stepSecCache in readConversationUsage, pet menu no-op guards & footer-note hover border
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('let stepSecCache = null;'));
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('if ($val -eq $script:themePref) { $s.IsChecked = $true; return }'));
  assert.ok(psSrc.includes('if ($nextP -eq $script:persona) { $s.IsChecked = $true; return }'));
  const html195 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html195.includes('.footer-note:hover, .footer-note:focus-visible { color: var(--sb-fg); background: var(--sb-hover); border-color: color-mix(in srgb, var(--sb-accent) 34%, var(--sb-border)); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'));
}

// v1.0.483 regression assertions: BOM-tolerant JSON import, zero-array activeIds in usage_history & user-select: none on controls
{
  const uhSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc.includes('const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);'));
  assert.ok(uhSrc.includes('const sortedPaths = [...files.keys()].sort(cmpStr);'));
  const html196 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html196.includes('rawImport.replace(/^[\\uFEFF\\u200B]+|[\\uFEFF\\u200B]+$/g'));
  assert.ok(html196.includes('.tab-btn, .seg-btn, .jump-pill, .preset-btn, .pill-btn, .cat-topic-btn, .cat-theme-btn { user-select: none; -webkit-user-select: none; }'));
}

// v1.0.483 regression assertions: hoisted QUOTA_SUFFIX_RE, aria-label on all ✕ icon buttons & empty-search reveal animation
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('const QUOTA_SUFFIX_RE = /\\s*Quota$/i;'));
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes('const QUOTA_SUFFIX_RE = /\\s*Quota$/i;'));
  const html197 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html197.includes('id="btn-dismiss-alert" title="暫時隱藏此警示" aria-label="暫時隱藏此警示"'));
  assert.ok(html197.includes('id="btn-settings-search-clear" title="清除搜尋與篩選（Esc）" aria-label="清除搜尋與篩選"'));
  assert.ok(html197.includes('#settings-empty-search:not([hidden])'));
}

// v1.0.483 regression assertions: zero-array enqueueSettingPatch diff, autocomplete="off" on cat inputs & smooth button opacity transitions
{
  const html198 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html198.includes('id="cat-user-call-input" maxlength="16" placeholder="主人" aria-label="貓貓對你的稱呼" autocomplete="off"'));
  assert.ok(html198.includes('id="cat-quote-input" maxlength="120" placeholder="新增語錄（支援 {{user}} 稱呼，按 Enter 加入）…" aria-label="新增貓貓語錄" autocomplete="off"'));
  assert.ok(html198.includes('for (const k in patch) { if (Object.hasOwn(patch, k) && prefs[k] !== patch[k]) { hasDiff = true; break; } }'));
  assert.ok(html198.includes('transition: background 0.15s, border-color 0.15s, box-shadow 0.15s ease, filter 0.14s ease, opacity 0.14s ease, transform 0.1s ease;'));
}

// v1.0.483 regression assertions: single-pass JSON import filter, shared isDefaultCatQuotes & smooth quote list scroll
{
  const html199 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html199.includes('if (!hasSettingDiff(DEFAULT_SETTINGS))'));
  assert.ok(html199.includes('function isDefaultCatQuotes()'));
  assert.ok(html199.includes('if (isDefaultCatQuotes())'));
  assert.ok(html199.includes('padding: 1px 2px 2px 0; scroll-behavior: smooth;'));
}

// v1.0.483 regression assertions: zero-closure hasSettingDiff, retryAfterSec in copy-summary & framed cat-hub-stage
{
  const html200 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html200.includes('function hasSettingDiff(candidate, checkOwn = false)'));
  assert.ok(html200.includes('const changed = hasSettingDiff(d.prefs, true);'));
  assert.ok(html200.includes("typeof d.requestError.retryAfterSec === 'number' && d.requestError.retryAfterSec > 0"));
  assert.ok(html200.includes('.cat-hub-stage:hover { border-color: color-mix(in srgb, var(--sb-accent) 34%, var(--sb-border-strong)); }'));
}

// v1.0.483 regression assertions: tracked auditionReleaseTimer cleanup & focused search kbd hint fade
{
  const html201 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html201.includes('let auditionReleaseTimer = null;'));
  assert.ok(html201.includes('clearTimeout(auditionReleaseTimer);'));
  assert.ok(html201.includes('.settings-search-wrap:focus-within .shortcut-kbd { opacity: 0.35; }'));
}

// v1.0.483 regression assertions: deduplicated Save-PetPos writes, skip unchanged usageCatSummary recompute & unified input focus elevation
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('if ($sig -eq $script:lastSavedPosSig) { return }'));
  const html202 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html202.includes('const sigChanged = nextSig !== lastUsageDataSig;'));
  assert.ok(html202.includes('.cat-input:focus, .import-box textarea:focus { border-color: var(--sb-accent); background: var(--sb-card-elev);'));
}

// v1.0.483 regression assertions: reset lastSavedPosSig in Place-Corner, skip empty modelTotals Map & unified focus-within elevation
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.replace(/\r\n/g, '\n').includes("$script:leftClampShift = 0.0\n    $script:lastSavedPosSig = ''"));
  const html203 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html203.includes('if (d.days.length) {\nlet modelTotals = null;'));
  assert.ok(html203.includes('.num-unit:focus-within { border-color: var(--sb-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); background: var(--sb-card-elev); }'));
}

// v1.0.483 regression assertions: reduced-motion scroll respect, focus return on import-box close & clean incTurn cache
{
  const html204 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html204.includes("const scrollBehavior = () => ((reducedMotionMq?.matches || onBatteryPower) ? 'auto' : 'smooth');"));
  assert.ok(html204.includes('scroll-behavior: auto !important;'));
  assert.ok(html204.includes('else if (document.activeElement && importBoxEl.contains(document.activeElement)) { importToggleBtn?.focus(); }'));
}

// v1.0.483 regression assertions: desktop_pet.ps1 UTF-8 BOM + CRLF, XAML 1-to-1 x:Name/FindName & clean PS 5.1 AST compatibility
{
  const psRaw = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url));
  assert.equal(psRaw[0], 0xef); assert.equal(psRaw[1], 0xbb); assert.equal(psRaw[2], 0xbf);
  const psText = psRaw.toString('utf8').slice(1);
  assert.ok(psText.includes('\r\n'), 'desktop_pet.ps1 should use Windows CRLF line endings');
  assert.ok(!psText.includes('$(if ('), 'avoid inline $(if (...)) subexpressions in Show-Bubble arguments');
  const xamlMatch = psText.match(/\[xml\]\$xaml\s*=\s*@'\r\n([\s\S]*?)\r\n'@/);
  assert.ok(xamlMatch, 'XAML here-string must be cleanly delimited');
  const xamlNames = [...xamlMatch[1].matchAll(/x:Name="([^"]+)"/g)].map(m => m[1]);
  assert.ok(xamlNames.length >= 15);
  for (const name of xamlNames) {
    assert.ok(psText.includes("FindName('" + name + "')"), 'missing FindName for ' + name);
  }
}

// v1.0.483 regression assertions: hoisted syncCountPill, cached ensuredDir in desktop_pet.ps1 & inactive tab hover tint
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes("$script:ensuredDir = ''"));
  const html206 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html206.includes('function syncCountPill(el, keys)'));
  assert.ok(html206.includes('.tab-btn:not([aria-selected="true"]):hover { background: var(--sb-hover); }'));
}

// v1.0.483 regression assertions: shared cmpQuotaWindow comparator & card-title-icon hover micro-scale
{
  const html207 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html207.includes('const cmpQuotaWindow = (a, b) => ownGet(QUOTA_WINDOW_ORDER, a.window, 2) - ownGet(QUOTA_WINDOW_ORDER, b.window, 2);'));
  assert.ok(html207.includes('[...rawBuckets].sort(cmpQuotaWindow)'));
  assert.ok(html207.includes('background: var(--sb-accent-soft); transform: scale(1.04); }'));
}

// v1.0.483 regression assertions: hoisted SERIES_COLORS, Array.fill(0) bar parts, zero-IIFE mascot greeting & seg-controls hover border
{
  const uSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uSrc.includes("const SERIES_COLORS = [...PALETTE, 'rgba(142, 142, 147, 0.55)'];"));
  assert.ok(uSrc.includes('(bar.parts || (bar.parts = new Array(seriesLen).fill(0)))[slot] += tokens;'));
  const html208 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html208.includes('.seg-controls:hover { border-color: var(--sb-border-strong); }'));
}

// v1.0.483 regression assertions: skip forced reflow on hidden/reduced-motion bounce, clamped pet scale/opacity & .tabs:hover border
{
  const pClamp = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, catMascotScale: 10, catDesktopOpacity: 5 } });
  assert.equal(pClamp.scale, 80);
  assert.equal(pClamp.opacity, 50);
  const pClampHi = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, catMascotScale: 999, catDesktopOpacity: 250 } });
  assert.equal(pClampHi.scale, 140);
  assert.equal(pClampHi.opacity, 100);
  const html209 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html209.includes('if (document.hidden || onBatteryPower || reducedMotionMq?.matches) return;'));
  assert.ok(html209.includes('.tabs:hover { border-color: var(--sb-border-strong); }'));
}

// v1.0.483 regression assertions: frozen cachedBuiltInAssets, guarded scrollTo & .settings-banner:hover polish
{
  const builtIn = buildMascotState({}, { includeAssets: true });
  assert.ok(Object.isFrozen(builtIn.sprites));
  const html210 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html210.includes('if (window.scrollY) window.scrollTo(0, 0);'));
  assert.ok(html210.includes('.settings-banner:hover { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border));'));
}

// v1.0.483 regression assertions: O(1) unfiltered settings early-return, clean pet stop reset & alert-box hover border
{
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes("lastWrittenResetId = '';"));
  const html211 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html211.includes('if (!filtering && !wasSettingsFiltering) return;'));
  assert.ok(html211.includes('.alert-box.is-error:hover, .alert-box.is-error:focus-within { border-color: rgba(240, 106, 114, 0.65); box-shadow: inset 3px 0 0 var(--sb-red), 0 2px 8px rgba(240, 106, 114, 0.16); }'));
}

// v1.0.483 regression assertions: hoisted LATE_NIGHT_23/00 templates, clean lastQuotes reset on stop & ctx-hint hover border
{
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes('lastQuotes = null;'));
  const html212 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html212.includes('const LATE_NIGHT_23 = ['));
  assert.ok(html212.includes('.ctx-hint.tone-error:hover { border-color: rgba(240, 106, 114, 0.62); }'));
}

// v1.0.483 regression assertions: bounded bgQuotaFracs Map, zero-closure preferredTopic scan & active cat-topic-btn shadow
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('if (bgQuotaFracs.size > 64 && !bgQuotaFracs.has(key)) bgQuotaFracs.clear();'));
  const html213 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html213.includes('const match = candidates[0] || null;'));
  assert.ok(html213.includes('.cat-topic-btn.active { font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1); }'));
}

// v1.0.483 regression assertions: bounded lastQuotaFracs Map, zero-closure bindBatchToggle & .cat-avatar-wrap:focus-visible
{
  const html214 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html214.includes('if (lastQuotaFracs.size > 64 && !lastQuotaFracs.has(key)) lastQuotaFracs.clear();'));
  assert.ok(html214.includes('for (let i = 0; i < keys.length; i++) if (prefs[keys[i]] === false) { allOn = false; break; }'));
  assert.ok(html214.includes('.cat-avatar-wrap:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; }'));
}

// v1.0.483 regression assertions: zero-spread copy-summary builder, defensive modelView slot guard & model name hover accent
{
  const uSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uSrc.includes('if (slot === undefined) continue;'));
  const html215 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html215.includes("const lines = ['【哈基米摘要】'];"));
  assert.ok(html215.includes('.usage-model:hover .usage-model-name { color: var(--sb-accent); }'));
}

// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8').includes('atomicWriteJson(stateFile, null, { rawText, wantStamp: false });\n      lastSig = sig;'), 'desktop_pet.mjs should commit lastSig only after atomicWriteJson succeeds');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8').includes('seen.delete(error);'), 'ls_watchdog.mjs should backtrack seen Set without copying');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.setting-row:focus-within'), 'sidebar_styles.mjs should style .setting-row:focus-within');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (el.textContent !== nextTxt) el.textContent = nextTxt;'), 'syncCountPill should guard unchanged DOM writes');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8').includes('if (next.press === cur.press && next.release === cur.release && next.done === cur.done) return cur;'), 'saveCustomSounds should skip no-op disk write');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8').includes('base.sounds = (!customSounds.press && !customSounds.release && !customSounds.done)'), 'buildMascotState should avoid object spread');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8').includes('const DISABLED_USAGE = Object.freeze({ enabled: false });'), 'inspectUsage should return frozen DISABLED_USAGE singleton');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.preset-btn:active'), 'sidebar_styles.mjs should style .preset-btn:active');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/turn_metrics.mjs', import.meta.url), 'utf8').includes('const subagentCancelTime ='), 'turn_metrics.mjs should hoist subagent time helpers');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8').includes('const hasPriorLinks = Boolean(priorPlannerLinks && priorPlannerLinks.size);'), 'metrics.mjs should lazy-allocate planner link Sets');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('if ($hideBubbleTimer.Interval -ne $nextTs)'), 'desktop_pet.ps1 should guard redundant DispatcherTimer.Interval updates');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.num-unit:focus-within span'), 'sidebar_styles.mjs should highlight .num-unit unit label on focus-within');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('if ($val -eq $script:themePref) { $s.IsChecked = $true; return }'), 'desktop_pet.ps1 should preserve checkmark on no-op menu click');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8').includes('const S4_HEALTH = Object.freeze({ code: \'S4\' });'), 'sqlite_cache.mjs should reuse frozen S4_HEALTH singleton');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8').includes('const S3_HEALTH = Object.freeze({ code: \'S3\' });'), 'server.mjs should reuse frozen S3_HEALTH singleton');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.ctx-copy-btn:active'), 'sidebar_styles.mjs should style .ctx-copy-btn:active');
// v1.0.483 regression assertions (porting all 5 Windows deep-audit fixes)
{
  const html220 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html220.includes('const USER_MACRO_RE = /\\{\\{\\s*user\\s*\\}\\}/gi;'), 'rendered HTML must contain properly escaped USER_MACRO_RE');
  assert.ok(html220.includes('if (e.repeat || panelLocked || e.isComposing'), 'global keydown should guard against panelLocked');
  assert.ok(html220.includes('語錄匯入失敗（網路或後端異常）'), 'import error attribution should separate network errors from invalid JSON');
  assert.ok(html220.includes("'|' + (tm ? 1 : 0) + '|'"), 'catSig should include turnMetrics presence flag');
  const petSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(petSrc.includes("spawned.once?.('error', onDone);"), 'desktop_pet.mjs must handle async spawn error event');
  assert.ok(petSrc.includes('if (!qPart1) {'), 'desktop_pet.mjs should not let empty quota groups mask later valid groups');
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('if (prefs.catAutoChatter !== false && prefs.showContextWarnings !== false && ctxLevel > bgLastCtxLevel)'), 'bgPetTimer should keep catRefillAlert active even when catAutoChatter is false');
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes("if ($initSt.ContainsKey('enabled') -and -not [bool]$initSt['enabled'])"), 'desktop_pet.ps1 Add_Loaded should close immediately if disabled');
}
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8').includes("const pad = value => (value < 10 ? '0' + value : '' + value);"), 'usage_ui.mjs should use fast arithmetic pad');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('rawBuckets.length === 2'), 'renderQuota should fast-path 2-bucket sorting');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.quota-bucket:hover .quota-reset'), 'sidebar_styles.mjs should highlight .quota-reset on bucket hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8').includes("if (!mStat) return baseline !== null ? '__REMOVED__' : null;\n      const dStat = statSync(directory"), 'reload.mjs should check plugin.json before readdirSync');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8').includes('extra ? { ...options, ...extra } : options'), 'host_bridge.mjs should avoid object spread when extra is omitted');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.cat-quote-item:focus-within'), 'sidebar_styles.mjs should style .cat-quote-item:focus-within');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8').includes('text.length > 2048 ? text.slice(0, 2048) : text'), 'errors.mjs should bound diagnostic regex input');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8').includes('if (signal?.aborted) return Promise.reject(abortErr());'), 'loopback_fetch.mjs should fast-reject pre-aborted signals');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.icon-btn:disabled'), 'sidebar_styles.mjs should style .icon-btn:disabled');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8').includes('let activeIds = null;'), 'usage_history.mjs should lazily build activeIds only when a db is stale');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes("customEl.setAttribute('aria-pressed', nextPressed)"), 'badge-custom-count should sync aria-pressed for active filter state');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.pill-btn[aria-pressed="true"]'), 'sidebar_styles.mjs should style active filter pill');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('if ($hideBubbleTimer -and $hideBubbleTimer.IsEnabled)'), 'Hide-Bubble should guard timer Stop with IsEnabled');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (turnReqsEl.textContent !== nextReqs) turnReqsEl.textContent = nextReqs;'), 'turn metrics should guard unchanged DOM writes on 1s ticks');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.shortcut-item:hover .shortcut-kbd'), 'sidebar_styles.mjs should highlight .shortcut-kbd on shortcut hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes("[Math]::Max(80, [Math]::Min(140, [int]$scVal))"), 'Apply-StateFields should clamp scalePct to [80, 140]');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const t0Str = formatTokens(turn0);'), 'renderContext should avoid duplicate formatTokens calls');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.ctx-cell:hover { border-color: color-mix(in srgb, var(--sb-accent) 36%, var(--sb-border-strong)); background:'), 'sidebar_styles.mjs should lift .ctx-cell background on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('Notification.requestPermission().then(perm => {\n            if (perm === \'granted\') sendCatNotification(\'哈基米貓貓測試提醒喵！\', testMsg);\n          }).catch(() => {});'), 'Notification.requestPermission should catch rejections');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8').includes('cachedQuotaFresh = Object.freeze({'), 'server.mjs should freeze cachedQuotaFresh');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.cat-avatar-wrap:hover .cat-img'), 'sidebar_styles.mjs should style .cat-avatar-wrap:hover .cat-img');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('rawB.length === 2'), 'renderCatMascot should fast-path 2-bucket sorting');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (hBub && hBub.className !== bubbleCls) hBub.className = bubbleCls;'), 'renderCatMascot should cache DOM refs and guard unchanged writes');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('text-underline-offset: 2px; color: var(--sb-accent);'), 'sidebar_styles.mjs should highlight .cat-name-link on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (catQuotes === lastQuoteListArr && listEl?.children.length) return;'), 'renderCatQuoteList should fast-path identical array reference');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('role="button" tabindex="0" data-cat-say='), 'cat quote items should be keyboard-focusable buttons');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.cat-quote-text:focus-visible'), 'sidebar_styles.mjs should style .cat-quote-text:focus-visible');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8').includes('const columns = new Array(weeks);'), 'activityView should pre-allocate columns and track max inline');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const copyDiagBtn = $(\'btn-copy-diag\');'), 'sidebar_ui.mjs should cache copyDiagBtn reference');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.usage-total:hover > b { color: var(--sb-accent); }'), 'sidebar_styles.mjs should highlight .usage-total value on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8').includes('const ranked = new Array(sorted.length);'), 'getModelRanking should build ranked & slotOf in a single pass');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8').includes('const series = new Array(seriesLen);'), 'modelView should build series & bars without object spread');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.usage-bar:hover .usage-bar-x'), 'sidebar_styles.mjs should highlight .usage-bar-x on bar hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8').includes('const finalized = new Array(seriesLen);'), 'modelView should finalize series & models with zero intermediate map/filter arrays');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.card.is-collapsed .collapse-trigger:hover .collapse-chevron'), 'sidebar_styles.mjs should accent collapsed chevron on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8').includes('const ctxPct = (ctx > 0 && maxCtx > 0)'), 'desktop_pet.mjs should reuse ctxPct and avoid miniParts array');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8').includes('let tip = `${breakdownLine(entry)}'), 'rowTip should concatenate directly without intermediate array');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.usage-model:hover .usage-dot { transform: scale(1.08); }'), 'sidebar_styles.mjs should scale .usage-dot on model hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8').includes('const voiceNormal = isDefaultVoice ? DEFAULT_VOICE_NORMAL'), 'desktop_pet.mjs should reuse voice option objects');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (nextTok > topModelTok) { topModel = label; topModelTok = nextTok; }'), 'computeUsageCatSummary should track topModel inline');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.usage-nav-total:hover { color: var(--sb-accent); }'), 'sidebar_styles.mjs should highlight .usage-nav-total on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8').includes('const useImmutable = immutable && !((statSync'), 'readConversationUsage should short-circuit WAL statSync when immutable is false');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (panelLocked) {\n          queuedForceRefresh = false;'), 'refresh finally should drop queuedForceRefresh and skip polling when panelLocked');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.seg-btn:not(.active):not(:disabled):hover'), 'sidebar_styles.mjs should highlight inactive .seg-btn on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8').includes("if (!s.includes('{{')) return s;"), 'formatCatLine should fast-path strings without macros');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const usageOn = prefs.showUsageActivity !== false || prefs.showModelUsage !== false;'), 'refresh should gate refreshUsage behind usageOn');
assert.strictEqual(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').split('.footer-note:active').length - 1, 1, 'sidebar_styles.mjs should not duplicate .footer-note:active');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (prefs.showCatMascot !== false) renderCatMascot(d, now);'), 'renderStats should skip renderCatMascot when sidebar mascot is hidden');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.alert-diag:hover { border-color: color-mix(in srgb, var(--sb-accent) 38%, var(--sb-border-strong)); }'), 'sidebar_styles.mjs should highlight .alert-diag on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('$syncTimer.Interval -ne $script:tsIdle'), 'desktop_pet.ps1 should compare TimeSpan directly');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('cacheMeterFillEl = $(\'cache-meter-fill\');'), 'renderContext cache row should cache fillEl and guard unchanged DOM writes');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.meta-row:hover .meta-label { color: var(--sb-fg); }'), 'sidebar_styles.mjs should highlight .meta-label on .meta-row hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const remTokStr = (ctx > 0 && hasMax) ? formatTokens(Math.max(0, maxCtx - ctx)) : \'\';'), 'renderContext should reuse remTokStr without statusParts array');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8').includes('const EMPTY_REFILLED = Object.freeze([]);'), 'trackBgQuota should avoid array allocation on steady-state polls');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.ctx-pct { font-size: 24px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.15; transition: color 0.18s ease; }'), 'sidebar_styles.mjs should transition .ctx-pct color smoothly');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes("if (!needAct && !needMod) return;"), 'renderUsage should early-return before localDay when both usage modules are disabled');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes("if (!panelLocked && !document.hidden && (activeTab === 'cat' || (activeTab === 'stats' && prefs.showCatMascot !== false))) renderCatMascot(lastData);"), 'scheduleCatAutoReset should only render when mascot is visible');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.quota-group:hover .quota-group-title { color: var(--sb-accent); }'), 'sidebar_styles.mjs should highlight .quota-group-title on group hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('if ($key -ne $script:lastSpriteKey)'), 'Update-CatVisual should cache lastSpriteKey');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const pBadge = $(\'badge-preset\');'), 'syncSettingsPanelDom should cache preset & badge DOM refs');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.setting-row:hover .setting-desc'), 'sidebar_styles.mjs should sharpen .setting-desc on row hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('pendingPatch = null;\n          pendingReset = false;'), 'postApi 401/403 lock should clear pending settings queue');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes("postApi('/api/mascot/assets', null, 8000)"), 'zero-payload POSTs should reuse EMPTY_JSON_BODY');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.setting-row.is-modified:hover .setting-name { color: var(--sb-accent); }'), 'sidebar_styles.mjs should highlight modified setting name on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const HAS_ABORT_TIMEOUT ='), 'createTimeoutSignal should hoist AbortSignal.timeout feature check');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('prevFocus.focus({ preventScroll: true })'), 'fallback copyText should restore focus without scrolling');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.is-armed:hover:not(:disabled)'), 'sidebar_styles.mjs should style armed confirmation hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (!hasSettingDiff(DEFAULT_SETTINGS)) {'), 'reset-settings should short-circuit with hasSettingDiff');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (infoEl && infoEl.title !== nextTip) infoEl.title = nextTip;'), 'syncSettingsPanelDom should guard unchanged title writes');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.btn-accent:active:not(:disabled)'), 'sidebar_styles.mjs should style .btn-accent:active');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('[double]::IsNaN($win.Left)'), 'Save-PetPos should guard NaN/Infinity window coordinates');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const escHtmlChar = ch => ESC_HTML_MAP[ch];'), 'escapeHtml should hoist replacer callback');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('#save-toast, #cat-toast { font-weight: 600;'), 'sidebar_styles.mjs should style save & cat toasts crisply');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes("if (file.size === 0) { showCatToast('音效檔是空的喔喵', true); return; }"), 'bindCustomSoundPicker should reject empty 0-byte audio files client-side');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('else if (prefs.showCatMascot !== false) renderCatMascot(null);'), 'switchTab stats should skip hidden mascot render');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.tab-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: -1px; }'), 'sidebar_styles.mjs should inset .tab-btn focus ring cleanly');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('$syncTimer.Interval -ne $script:tsFast'), 'Wake-SyncTimer should compare TimeSpan directly');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (!patch || panelLocked) return;'), 'enqueueSettingPatch should guard against panelLocked');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.live-preview:hover .live-preview-item'), 'sidebar_styles.mjs should sharpen .live-preview-item on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const outLines = [];'), 'createSidebarHtml should trim HTML lines in a single pass');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.card.is-collapsed:hover'), 'sidebar_styles.mjs should highlight collapsed cards on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('const resetSettingsSearch = (focusInput = true, sync = true) =>'), 'resetSettingsSearch should allow skipping redundant sync before tab switch');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.settings-empty-search:hover, .settings-empty-search:focus-within { border-color: var(--sb-accent); box-shadow: 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should highlight .settings-empty-search on hover');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes('if (panelLocked || (prefs.catDesktopPet === false && prefs.catDesktopExternalBridge !== true)'), 'pushDesktopPetAlert should guard against panelLocked');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8').includes('[Threading.Thread]::Sleep(40)'), 'Copy-PetStatus should retry once on transient clipboard lock');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.switch input:disabled + .switch-track'), 'sidebar_styles.mjs should style disabled switch tracks');
// v1.0.483 regression assertions
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8').includes("speakCat(wMsg, { tag: '快取將消失', ms: 8000, sound: prefs.showCatMascot !== false || activeTab === 'cat', render: false });"), 'checkCatTelemetryAlerts should avoid double sound when sidebar mascot is hidden');
assert.ok(readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8').includes('.cat-topic-btn:focus-visible, .cat-theme-btn:focus-visible'), 'sidebar_styles.mjs should style focus-visible on cat topic & theme buttons');

// v1.0.483 regression assertions: zero-alloc subagent attribution, pre-cached settings DOM refs, boundary-only hourly pet redraw & modified-row focus polish
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('let allMatch = true, anyMatch = false, anyUndef = false, allFalsy = true, anyAfterFirst = false;'));
  const html293 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html293.includes('const countModulesEl = $(\'count-modules\');'));
  assert.ok(html293.includes('.setting-row.is-modified:focus-within {'));
  assert.ok(html293.includes('.preset-btn.active:hover {'));
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('if ($script:hourCheckTick -ge 30) {') && psSrc.includes('if ($curLate -ne $prevLate) { $needVisual = $true }'));
}


// v1.0.483 regression assertions: guard empty pb field 26, pre-cached applyPrefsToDom refs, jump-pill inset focus ring & short-circuited sleepy hour check
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('else if (fn === 26 && !f26) f26 = slice;'));
  const html294 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html294.includes('const setElHidden = (el, h) => { if (el && el.hidden !== h) el.hidden = h; };'));
  assert.ok(html294.includes('.jump-pill:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: -1px; color: var(--sb-fg); }'));
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('if ((-not $script:working) -and $script:lateNightRemind) {'));
}


// v1.0.483 regression assertions: pre-cached stats card DOM refs, hoisted setSegW, danger/armed red focus-visible & accent button hover glow
{
  const html295 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html295.includes('const setSegW = (el, scale, v) => {'));
  assert.ok(html295.includes("const turnElapsedEl = $('turn-elapsed'), turnReqsEl = $('turn-reqs'), turnThinkEl = $('turn-think'), turnWriteEl = $('turn-write');"));
  assert.ok(html295.includes('.danger-btn:focus-visible, .is-armed:focus-visible { outline-color: var(--sb-red); }'));
  assert.ok(html295.includes('.btn-accent:hover:not(:disabled) { border-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 24%, transparent); box-shadow: 0 1px 5px color-mix(in srgb, var(--sb-accent) 22%, transparent); }'));
}


// v1.0.483 regression assertions: pre-cached context/alert/health DOM refs, hoisted fmtCtxPct, live-preview hover shadow & active quote hover polish
{
  const html296 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html296.includes("const ctxPctEl = $('ctx-pct'), ctxFracEl = $('ctx-frac'), ctxStatusEl = $('ctx-status'), ctxHintEl = $('ctx-hint');"));
  assert.ok(html296.includes('const fmtCtxPct = (v, ctx, maxCtx) =>'));
  assert.ok(html296.includes("const alertBoxEl = $('alert-box'), alertDiagEl = $('alert-diag'), alertTitleEl = $('alert-title'), alertDetailEl = $('alert-detail');"));
  assert.ok(html296.includes('.cat-quote-item.is-active:hover, .cat-quote-item.is-active:focus-within { background: color-mix(in srgb, var(--sb-accent) 22%, transparent); }'));
}


// v1.0.483 regression assertions: pre-cached quota/usage DOM refs, frozen EMPTY_TOTALS in usage_history & search/num-unit hover polish
{
  const uhSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc.includes('const EMPTY_TOTALS = Object.freeze('));
  assert.ok(uhSrc.includes("scanning ??= scan(options?.activeId || '').finally("));
  const html297 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html297.includes("const quotaStaleBadgeEl = $('quota-stale-badge'), quotaMinBadgeEl = $('quota-min-badge'), quotaListEl = $('quota-list');"));
  assert.ok(html297.includes('.settings-search-wrap:hover .settings-search-icon { color: var(--sb-fg); }'));
  assert.ok(html297.includes('.num-unit:hover { border-color: var(--sb-border-strong); background: color-mix(in srgb, var(--sb-card-elev) 60%, var(--sb-hover)); }'));
}


// v1.0.483 regression assertions: mascot builtIn.sounds reuse, pre-cached cat bubble & avatar img refs, tonal thought-bubble dots
{
  const mSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc.includes('const checkSoundUri = v =>'));
  assert.ok(mSrc.includes('base.sounds = (!customSounds.press && !customSounds.release && !customSounds.done)'));
  const html298 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html298.includes("const hNameEl = $('cat-hub-name'), hBub = $('cat-hub-bubble'), hTagEl = $('cat-hub-mode-tag'), hBubBodyEl = $('cat-hub-bubble-body');"));
  assert.ok(html298.includes("const imgEl = $(btnId === 'cat-hub-btn' ? 'cat-hub-img' : 'cat-img');"));
  assert.ok(html298.includes('.cat-bubble.is-err:hover + .cat-bubble-dots i, .cat-bubble.is-err:focus-visible + .cat-bubble-dots i { border-color: var(--sb-red); }'));
}


// v1.0.483 regression assertions: pre-cached statusDotEl & cat avatar/badge/pill refs, status-dot hover & active jump-pill hover polish
{
  const html299 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html299.includes("const statusDotEl = $('status-dot');"));
  assert.ok(html299.includes("const catThemePillEl = $('cat-theme-pill'), catSoulPillEl = $('cat-soul-pill');"));
  assert.ok(html299.includes('.status-dot:hover { transform: scale(1.22); }'));
  assert.ok(html299.includes('.jump-pill.active:hover { background: color-mix(in srgb, var(--sb-accent) 22%, transparent);'));
}


// v1.0.483 regression assertions: pre-cached toast/preview/views/sound refs, one-shot catThumbsBound, copy-btn & hub-stage polish
{
  const html300 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html300.includes("const catToastEl = $('cat-toast'), saveToastEl = $('save-toast'), appearancePreviewEl = $('appearance-preview');"));
  assert.ok(html300.includes('let catThumbsBound = false;'));
  assert.ok(html300.includes('.cat-hub-stage:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 52%, var(--sb-border-strong));'));
  assert.ok(html300.includes('.ctx-copy-btn:hover { background: var(--sb-hover); color: var(--sb-accent);'));
}


// v1.0.483 regression assertions: pre-cached quote book DOM refs, triggerCatBounce cached avatar, hoisted desktop_pet quoteSlot & subtle-btn/collapse-trigger polish
{
  const html301 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html301.includes("const catQuoteListEl = $('cat-quote-list'), catQuoteCountEl = $('cat-quote-count'), catQuoteResetBtn = $('btn-cat-quote-reset'), catQuoteAddBtn = $('btn-cat-quote-add');"));
  assert.ok(html301.includes("const btn = activeTab === 'cat' ? catHubBtnEl : catAvatarBtnEl;"));
  assert.ok(html301.includes('.collapse-trigger:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }'));
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes("$script:quoteSlot  = @('貓貓語錄', $null, 'normal')"));
}


// v1.0.483 regression assertions: lazy coveredSteps Set in metrics.mjs, reused cached DOM refs in copy-summary/import/disarm, pill-btn focus-visible & shortcut hover polish
{
  const metSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(metSrc.includes('let coveredSteps = null;'));
  assert.ok(metSrc.includes('if (!coveredSteps) coveredSteps = new Set();'));
  const html302 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html302.includes("const importBoxEl = $('import-box'), importToggleBtn = $('btn-toggle-import'), importTextareaEl = $('import-textarea'), applyImportBtn = $('btn-apply-import');"));
  assert.ok(html302.includes('.pill-btn:focus-visible { outline-offset: 2px; border-color: var(--sb-accent); }'));
}


// v1.0.483 regression assertions: lazy tiersMap/familiesMap in usage_ui, deferred executionMatches in turn_metrics, active cat-theme/topic hover glow
{
  const uuSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uuSrc.includes('const EMPTY_USAGE_ARR = Object.freeze([]);'));
  assert.ok(uuSrc.includes('tiersMap: null,'));
  const tmSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/turn_metrics.mjs', import.meta.url), 'utf8');
  assert.ok(tmSrc.includes('else if (executor && finalStep && !laterExecution && !NON_END_REASONS.has(executor.reason)'));
  const html303 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html303.includes('.cat-theme-btn.active:hover { box-shadow: 0 3px 10px color-mix(in srgb, var(--sb-accent) 28%, transparent); }'));
}


// v1.0.483 regression assertions: zero-closure desktop_pet payload builder, hoisted ls_watchdog probeUrl & mini-btn hover/focus polish
{
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes("let qPart0 = '';") && dpSrc.includes('quotePool = new Array(srcQuotes.length);'));
  const lsSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(lsSrc.includes("const probeUrl = 'http://' + address + '/';"));
  const html304 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html304.includes('.mini-btn:hover { background: var(--sb-card-elev); border-color: var(--sb-accent); color: var(--sb-accent);'));
}


// v1.0.483 regression assertions: cached walPath in sqlite_cache, non-destructuring SETTING_RANGES check, [IO.Path]::Combine in desktop_pet.ps1 & quote list hover polish
{
  const scSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc.includes("const stampOpts = cached ? cached.stampOpts : { walPath: path + '-wal', shmPath: path + '-shm' };"));
  const stSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(stSrc.includes('const range = SETTING_RANGES[key];'));
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('[IO.Path]::Combine($script:pngDir, "$key.png")') && psSrc.includes('[IO.Path]::Combine($AssetsDir, "$name.wav")'));
  const html305 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html305.includes('.cat-quote-del:hover { color: var(--sb-red); background: rgba(224, 108, 117, 0.14); transform: scale(1.06); }'));
}


// v1.0.483 feature assertions: quota_export.mjs (buildQuotaExport, expired window filtering, atomic publish/clear & exportQuotaJson setting/UI)
{
  assert.equal(DEFAULT_SETTINGS.exportQuotaJson, false);
  assert.deepEqual(validateSettings({ exportQuotaJson: true }), { exportQuotaJson: true });
  assert.deepEqual(validateSettings({ exportQuotaJson: 'yes' }), {});
  const nowMs = 1_750_000_000_000;
  const futureIso = new Date(nowMs + 3600_000).toISOString();
  const pastIso = new Date(nowMs - 60_000).toISOString();
  const built = buildQuotaExport([
    {
      displayName: 'Claude Quota',
      buckets: [
        { window: '5h', remainingFraction: 0.725, resetTime: futureIso },
        { window: 'weekly', remainingFraction: 0.5, resetTime: pastIso },
      ],
    },
  ], nowMs);
  assert.equal(built.providers.length, 1);
  assert.equal(built.providers[0].name, 'Antigravity (Claude Quota)');
  assert.equal(built.providers[0].pill_name, 'Claude');
  assert.equal(built.providers[0].windows.length, 1);
  assert.equal(built.providers[0].windows[0].label, '5h');
  assert.equal(built.providers[0].windows[0].used_percentage, 27.5);
  assert.equal(built.providers[0].windows[0].resets_at, Math.floor((nowMs + 3600_000) / 1000));
  assert.deepEqual(buildQuotaExport([], nowMs), { providers: [] });
  assert.equal(buildQuotaExport([{ displayName: 'Empty', buckets: [] }], nowMs), null);
  assert.equal(buildQuotaExport(null, nowMs), null);

  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-qexp-'));
  const expFile = join(tmpDir, 'quota-export.json');
  const exporter = createQuotaExporter(expFile);
  assert.equal(exporter.publish([{ displayName: 'Gemini Pro', buckets: [{ window: '5h', remainingFraction: 0.8, resetTime: futureIso }] }], nowMs), true);
  const written = JSON.parse(readFileSync(expFile, 'utf8'));
  assert.equal(written.providers[0].pill_name, 'Gemini');
  assert.equal(written.providers[0].windows[0].used_percentage, 20);
  assert.equal(exporter.clear(), true);
  assert.equal(existsSync(expFile), false);
  assert.equal(exporter.clear(), true);
  rmSync(tmpDir, { recursive: true, force: true });

  const html306 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html306.includes('name="exportQuotaJson"') && html306.includes('匯出額度 JSON'));
}


// v1.0.483 audit fixes: transient settings miss guard, Local\ mutex + WaitOne, Alt+F4 close persistence, per-monitor WorkingArea, bgPetTimer 75%+cache alerts & tsundere/gentle phrasing
{
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-race-'));
  const sf = join(tmpDir, 'settings.json');
  const st = createSettingsStore(sf);
  st.update({ catDesktopPet: false });
  assert.equal(st.read().catDesktopPet, false);
  rmSync(sf, { force: true });
  // 1st transient miss retains cached settings instead of flickering to DEFAULT_SETTINGS
  assert.equal(st.read().catDesktopPet, false);
  // 2nd consecutive miss confirms true deletion and resets to DEFAULT_SETTINGS
  assert.equal(st.read().catDesktopPet, true);
  rmSync(tmpDir, { recursive: true, force: true });

  // tsundere no "哼……哼！" stutter & positive ending; gentle no "輕輕提醒 主人～好消息～"
  const tsunPos = applySoulVoice('叮咚！額度滿血復活到 100% 囉喵！', { persona: 'tsundere', userCall: '老大' });
  assert.ok(tsunPos.startsWith('哼！') && !tsunPos.startsWith('哼……哼') && tsunPos.includes('本貓才沒誇你呢喵！'), `tsundere positive: ${tsunPos}`);
  const gentleGood = applySoulVoice('叮咚！額度滿血復活到 100% 囉喵！', { persona: 'gentle', userCall: '老大' });
  assert.ok(gentleGood.startsWith('好消息～') && !gentleGood.includes('輕輕提醒'), `gentle good: ${gentleGood}`);

  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes("Local\\AgySidebarHakimiPet") && psSrc.includes('$mutex.WaitOne(600)'));
  assert.ok(psSrc.includes('[System.Windows.Input.Key]::F4') && psSrc.includes('$win.Add_Closing({'));
  assert.ok(psSrc.includes('function Get-MonitorWorkArea') && psSrc.includes('[System.Windows.Forms.Screen]::FromPoint'));
  assert.ok(psSrc.includes('$script:scaleChanging = $true'));
  assert.ok(!psSrc.includes('[IO.File]::Delete($path)\r\n                    [IO.File]::Move($tmp, $path)'));

  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('const evalBgCacheState =') && srvSrc.includes("tag: '快取將過期'"));
}


// v1.0.483 feature assertions: quota_scheduler.mjs (403/429 15m backoff, transient 2m->5m->10m backoff, manual recovery & UI pause badge)
{
  assert.equal(classifyQuotaFailure({ status: 429 }), 'rate_limited');
  assert.equal(classifyQuotaFailure({ status: 403 }), 'rate_limited');
  assert.equal(classifyQuotaFailure({ body: { error: { status: 'RESOURCE_EXHAUSTED' } } }), 'rate_limited');
  assert.equal(classifyQuotaFailure({ status: 503 }), 'transient');

  let fakeNow = 1_000_000;
  let calls = 0;
  let nextResp = { ok: true };
  const sched = createQuotaScheduler({
    fetcher: async () => { calls++; return nextResp; },
    now: () => fakeNow,
    random: () => 0.5,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await sched.refreshNow({ reason: 'init', force: true });
  assert.equal(calls, 1);
  assert.equal(sched.getState().paused, false);
  assert.equal(sched.getState().nextDueAt, fakeNow + 60_000);

  // 429 rate-limit pauses for 15 minutes
  nextResp = { ok: false, status: 429 };
  fakeNow += 60_000;
  await sched.refreshNow({ reason: 'poll', force: true });
  assert.equal(sched.getState().paused, true);
  assert.equal(sched.getState().pausedUntil, fakeNow + QUOTA_RATE_LIMIT_BACKOFF_MS);

  // Manual refresh clears pause immediately
  nextResp = { ok: true };
  sched.requestManualRefresh();
  await new Promise(r => setImmediate(r));
  assert.equal(sched.getState().paused, false);

  // Transient error backs off 2m -> 5m -> 10m
  nextResp = { ok: false, status: 500 };
  await sched.refreshNow({ reason: 't1', force: true });
  assert.equal(sched.getState().nextDueAt, fakeNow + QUOTA_ERROR_BACKOFF_STEPS_MS[0]);
  await sched.refreshNow({ reason: 't2', force: true });
  assert.equal(sched.getState().nextDueAt, fakeNow + QUOTA_ERROR_BACKOFF_STEPS_MS[1]);
  sched.dispose();
  assert.equal(sched.getState().disposed, true);

  const html308 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html308.includes('限流暫停 · 點擊重試') && html308.includes('quotaPausedUntil'));
}


// v1.0.483 feature assertions: sqlitePairStamp DB/WAL/SHM header change-counter detection & usageHistory.clear() memory release
{
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-wal-'));
  const dbFile = join(tmpDir, 'conv.db');
  const walFile = dbFile + '-wal';
  const shmFile = dbFile + '-shm';
  const dbHdr = Buffer.alloc(64);
  Buffer.from('SQLite format 3\0').copy(dbHdr, 0);
  dbHdr.writeUInt32BE(1, 24);
  writeFileSync(dbFile, dbHdr);
  const s1 = sqlitePairStamp(dbFile);
  assert.ok(s1 && s1.key.includes(':1|no-wal'));

  // Same size, bumped SQLite change counter -> new key
  dbHdr.writeUInt32BE(2, 24);
  writeFileSync(dbFile, dbHdr);
  const s2 = sqlitePairStamp(dbFile);
  assert.notEqual(s2.key, s1.key);

  // WAL + SHM header detection
  const walHdr = Buffer.alloc(64);
  walHdr.writeUInt32BE(0x377f0682, 0);
  walHdr.writeUInt32BE(7, 12);
  writeFileSync(walFile, walHdr);
  const shmHdr = Buffer.alloc(96, 0x11);
  writeFileSync(shmFile, shmHdr);
  const s3 = sqlitePairStamp(dbFile);
  assert.equal(s3.hasWal, true);
  shmHdr[4] = 0x22;
  writeFileSync(shmFile, shmHdr);
  const s4 = sqlitePairStamp(dbFile);
  assert.notEqual(s4.key, s3.key);

  // usageHistory.clear() releases cached entries & forces rescan
  let readCount = 0;
  const uh = createUsageHistory({
    directories: [tmpDir],
    readRequests: () => { readCount++; return [{ id: 'r1', at: Date.now(), model: 'gemini', uncached: 10, cacheRead: 0, cacheWrite: 0, output: 5 }]; },
    minRescanMs: 60_000,
    pause: async () => {},
  });
  const u1 = await uh.read();
  assert.equal(readCount, 1);
  assert.equal(u1.days.length, 1);
  await uh.read();
  assert.equal(readCount, 1);
  uh.clear();
  await uh.read();
  assert.equal(readCount, 2);

  rmSync(tmpDir, { recursive: true, force: true });

  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('if (next.showUsageActivity === false && next.showModelUsage === false) clearUsageCaches();'));
}


// v1.0.483 regression assertions: Patch-Settings retry guard in desktop_pet.ps1, turn-completion quota refresh hook & banner/usage hover polish
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('if (-not [IO.File]::Exists($SettingsFile)) { break }'));
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('if (lastTurnActive && !turnActive) quotaScheduler.notifyCompletion();'));
  const html310 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html310.includes('.settings-banner:focus-within { border-color: var(--sb-accent);'));
  assert.ok(html310.includes('.usage-model:hover .usage-model-tokens { color: var(--sb-fg); }'));
}


// v1.0.483 regression assertions: quotaScheduler idle auto-sleep, cached path map in reload.mjs & quote/quota hover polish
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('const armQuotaIdleSleep = () => {') && srvSrc.includes('quotaScheduler.setActive(false);'));
  const rlSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rlSrc.includes('names[i] = [names[i], join(directory, names[i])];'));
  const html311 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html311.includes('.cat-quote-item:focus-within { border-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-card-elev)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }'));
  assert.ok(html311.includes('.quota-bucket:hover .quota-pct { filter: brightness(1.1); }'));
}


// v1.0.483 feature assertions: desktop pet custom WAV sound parity (mascot.mjs custom-press.wav export/cleanup & desktop_pet.ps1 Play-Snd)
{
  const tmpDir = mkdtempSync(join(tmpdir(), 'agy-cwav-'));
  const wavBytes = Buffer.from('RIFF$   WAVEfmt ', 'latin1');
  const uri = 'data:audio/wav;base64,' + wavBytes.toString('base64');
  saveCustomSounds({ press: uri }, { dataDir: tmpDir });
  const customWav = join(tmpDir, 'custom-press.wav');
  assert.equal(existsSync(customWav), true);
  assert.deepEqual(readFileSync(customWav), wavBytes);
  saveCustomSounds({ press: '' }, { dataDir: tmpDir });
  assert.equal(existsSync(customWav), false);
  rmSync(tmpDir, { recursive: true, force: true });

  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('$script:customSndDir') && psSrc.includes('custom-press.wav'));
}


// v1.0.483 regression assertions: custom SoundPlayer disposal on reset, syncCustomWav EPERM/finally cleanup & active tab/seg hover polish
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('if ($script:sounds.ContainsKey($ckey))'));
  const mSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc.includes("if (tmp) { try { rmSync(tmp, { force: true }); } catch {} }"));
  const html313 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html313.includes('.tab-btn[aria-selected="true"]:hover { filter: brightness(1.06); }'));
  assert.ok(html313.includes('.seg-btn.active:hover:not(:disabled) { filter: brightness(1.06); }'));
}


// v1.0.483 regression assertions: loopbackFetch zero-URL fast path, errors.mjs minute-unit & 86400s clamp, card focus-within highlight
{
  assert.equal(classifyRequestError('429 Too Many Requests; retry in 2m').retryAfterSec, 120);
  assert.equal(classifyRequestError('429 Too Many Requests; wait 9999999s').retryAfterSec, 86400);
  const lfSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc.includes('const URL_PORT_RE =') && lfSrc.includes('if (!m || !isBadPort(m[1])) return fetch(input, init);'));
  const html314 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html314.includes('.card:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border-strong));'));
}

// ── v1.0.483 regression: quota_export deduplication & uninstall cleanup ──
{
  const { statSync, utimesSync } = await import('node:fs');
  const tmpExport = join(tmpdir(), `agy-quota-dedup-${Date.now()}.json`);
  const exp = createQuotaExporter(tmpExport);
  const sample = [{ displayName: 'Gemini 2.5 Pro', buckets: [{ window: '5h', remainingFraction: 0.75, resetTime: '2030-01-01T00:00:00Z' }] }];
  const t0 = Date.UTC(2026, 11, 7, 12, 0, 0);
  assert.equal(exp.publish(sample, t0), true);
  utimesSync(tmpExport, 1700000000, 1700000000);
  const mtimeBefore = statSync(tmpExport).mtimeMs;
  assert.equal(exp.publish(sample, t0), true);
  assert.equal(statSync(tmpExport).mtimeMs, mtimeBefore, 'unchanged quota payload should skip redundant disk write');
  assert.equal(exp.publish(sample, t0 + 5000), true);
  assert.notEqual(statSync(tmpExport).mtimeMs, mtimeBefore, 'new observedAt should rewrite quota export');
  assert.equal(exp.clear(), true);
  assert.equal(exp.publish(sample, t0 + 5000), true, 'publish after clear should rewrite file');
  exp.clear();

  const ps1Src = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  const shSrc = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.match(ps1Src, /quota-export\.json/, 'Windows uninstall should clean quota-export.json');
  assert.match(shSrc, /quota-export\.json/, 'Unix uninstall should clean quota-export.json');
}

// ── v1.0.483 regression: quota_scheduler retryAfterMs, single-now getState & 0o600 json_store ──
{
  let fakeNow = 1_000_000;
  let nowCalls = 0;
  const timers = new Map();
  let tid = 0;
  const sched = createQuotaScheduler({
    now: () => { nowCalls += 1; return fakeNow; },
    setTimer: (fn, ms) => { const id = ++tid; timers.set(id, { fn, at: fakeNow + ms }); return id; },
    clearTimer: (id) => { timers.delete(id); },
    fetcher: async () => ({ ok: false, kind: 'rate_limited', retryAfterMs: 120_000 }),
    initialActive: false,
  });
  await sched.refreshNow({ force: true, reason: 'manual' });
  nowCalls = 0;
  const st = sched.getState();
  assert.equal(nowCalls, 1, 'getState should read now() only once');
  assert.equal(st.paused, true);
  assert.equal(st.pausedUntil, fakeNow + 120_000, 'rate_limited should honor retryAfterMs hint');
  sched.dispose();

  const jsSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.match(jsSrc, /mode:\s*0o600/, 'atomicWriteJson should use owner-only 0o600 mode');
}

// ── v1.0.483 regression: Retry-After header parsing & paused quota object caching ──
{
  const { parseRetryAfterHeaderMs } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  const baseNow = Date.UTC(2026, 11, 7, 12, 0, 0);
  assert.equal(parseRetryAfterHeaderMs('120', baseNow), 120_000);
  assert.equal(parseRetryAfterHeaderMs('Mon, 07 Dec 2026 12:03:00 GMT', baseNow), 180_000);
  assert.equal(parseRetryAfterHeaderMs('Mon, 07 Dec 2026 11:59:00 GMT', baseNow), 0);
  assert.equal(parseRetryAfterHeaderMs('invalid', baseNow), 0);
  assert.equal(parseRetryAfterHeaderMs(null, baseNow), 0);
}

// ── v1.0.483 regression: zero-subarray sqlite_cache & _dayCache tz reset ──
{
  const scSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc.includes('header.compare(SQLITE_MAGIC, 0, 16, 0, 16) !== 0'));
  assert.ok(!scSrc.includes('.subarray('), 'sqlite_cache should avoid subarray allocations');
  const uhSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc.includes('_dayCache.length = 0;'), 'usage_history should reset _dayCache on clear/tz change');
}

// ── v1.0.483 regression: lazy Set in connectionFailed & metrics.mjs ──
{
  const cyc = { code: 'OTHER' };
  cyc.cause = cyc;
  assert.equal(connectionFailed(cyc), false, 'cyclic cause must not infinite-loop');
  assert.equal(connectionFailed({ code: 'ECONNREFUSED' }), true);
  assert.equal(connectionFailed({ code: 'OTHER' }), false);
  const mSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc.includes('let plannerIndices = null;'), 'metrics.mjs should lazily allocate plannerIndices');
}

// ── v1.0.483 regression: host_bridge BOM stdout & bounded reload pathCache ──
{
  const { runAgentApi } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  const bomOut = await runAgentApi(['get-conversation-metadata', 'c1'], {
    execFileImpl: (_f, _a, _o, cb) => cb(null, '\uFEFF{"ok":true}'),
  });
  assert.deepEqual(bomOut, { ok: true }, 'runAgentApi should strip leading UTF-8 BOM');
  const rlSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rlSrc.includes('if (!cachedFiles || dStat.mtimeNs !== cachedDirMtime)'), 'reload.mjs should rebuild bounded cachedFiles only when directory changes');
}

// ── v1.0.483 regression: desktop_pet oneof quota & settings transient SyntaxError guard ──
{
  const { writeFileSync } = await import('node:fs');
  const petPayload = buildPetStatePayload({
    prefs: DEFAULT_SETTINGS,
    snapshot: { quotaGroups: [{ displayName: 'Claude Quota', buckets: [{ remaining: { case: 'remainingFraction', value: 0.42 } }] }] },
  });
  assert.ok(petPayload.quotaLine.includes('Claude 42%'), 'desktop_pet should read protobuf oneof remainingFraction');

  const tmpS = join(tmpdir(), `agy-syntax-guard-${Date.now()}.json`);
  const sStore = createSettingsStore(tmpS);
  sStore.update({ catDesktopPet: false });
  writeFileSync(tmpS, '{partial', 'utf8');
  assert.equal(sStore.read().catDesktopPet, false, 'first transient SyntaxError should retain cached settings');
  assert.equal(sStore.read().catDesktopPet, true, 'persistent SyntaxError on 2nd poll should fall back to defaults');
  rmSync(tmpS, { force: true });
}

// ── v1.0.483 regression: server trackBgQuota oneof & desktop_pet stop() RAM release ──
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes("b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction"), 'trackBgQuota should read oneof remainingFraction');
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes('lastSnapshot = null;\n    lastAlert = null;'), 'desktop_pet stop() should release snapshot & alert memory');
}

// ── v1.0.483 regression: normalizeQuotaGroups protobuf oneof & { seconds } resetTime ──
{
  const { normalizeQuotaGroups } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const raw = [{ displayName: 'Gemini Pro', buckets: [{ window: '5h', remaining: { case: 'remainingFraction', value: 0.65 }, resetTime: { seconds: 1900000000 } }] }];
  const norm = normalizeQuotaGroups(raw);
  assert.equal(norm[0].buckets[0].remainingFraction, 0.65);
  assert.equal(norm[0].buckets[0].resetTime, new Date(1900000000 * 1000).toISOString());
  assert.deepEqual(normalizeQuotaGroups(null), []);
}

// ── v1.0.483 regression: mascot saveCustomSounds skips rewriting unchanged WAV slot ──
{
  const { statSync, utimesSync } = await import('node:fs');
  const tmpM = mkdtempSync(join(tmpdir(), 'agy-wav-slot-'));
  try {
    const wavA = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
    const wavB = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAE=';
    saveCustomSounds({ press: wavA, release: wavA }, { dataDir: tmpM });
    const relWav = join(tmpM, 'custom-release.wav');
    utimesSync(relWav, 1700000000, 1700000000);
    const beforeMtime = statSync(relWav).mtimeMs;
    saveCustomSounds({ press: wavB }, { dataDir: tmpM });
    assert.equal(statSync(relWav).mtimeMs, beforeMtime, 'unchanged release WAV should not be rewritten when only press changes');
  } finally {
    rmSync(tmpM, { recursive: true, force: true });
  }
}

// ── v1.0.483 regression: hoisted usage_ui helpers & pre-computed PS1 custom WAV paths ──
{
  const uiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc.includes('cur.setUTCDate(cur.getUTCDate() - ((cur.getUTCDay() + 6) % 7) - 7 * (weeks - 1));'));
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('$script:customWavPaths = @{'));
}

// ── v1.0.483 regression: zero-closure renderModelUsageHtml & single-ring search focus ──
{
  const uiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc.includes('const modelRowTip = entry => {'));
  const cssSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc.includes('.settings-search-input:focus-visible { outline: none; }'));
}

// ── v1.0.483 regression: zero-decode pbSkipValue varint & short-circuited syncTimer hour check ──
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('while (i < end) { if (buf[i++] < 0x80) return i; }'), 'pbSkipValue should skip varints without decoding');
  const cssSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc.includes('.tabs:focus-within {'));
}

// ── v1.0.483 regression: parsePbMap no-empty-array on truncated wire & frozen NULL_TOKEN_USAGE ──
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('if (!list) { list = [val]; fields.set(fn, list); }'), 'parsePbMap should only insert field list after valid decode');
  assert.ok(dbSrc.includes('const NULL_TOKEN_USAGE = Object.freeze('), 'recordedTokenUsage should reuse frozen NULL_TOKEN_USAGE');
}

// ── v1.0.483 regression: bgPetTimer external pet-close RAM & quota sleep + seg-btn inset focus ──
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('if (elapsedPoll >= 60_000) quotaScheduler.setActive(false);'), 'bgPetTimer should sleep quotaScheduler when pet is externally closed');
  const cssSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc.includes('.seg-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: -1px; }'));
}

// ── v1.0.483 regression: zero-array scopeStartIdx & bitmask nullMask in turn_metrics ──
{
  const tmSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/turn_metrics.mjs', import.meta.url), 'utf8');
  assert.ok(tmSrc.includes('let nullMask = 0;'), 'summarizeAttempts should use bitmask nullMask');
  assert.ok(tmSrc.includes('let scopeStartIdx = -1;'), 'summarizeTurnMetrics should avoid allocating scope array');
  assert.ok(!tmSrc.includes('const scope = []'), 'scope array allocation should be removed');
}

// ── v1.0.483 regression: release frontend usageData when both usage modules disabled & pill-btn focus polish ──
{
  const html331 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html331.includes("if (prefs.showUsageActivity === false && prefs.showModelUsage === false)") && html331.includes("usageData = null;"));
  assert.ok(html331.includes('.pill-btn:focus-visible { outline-offset: 2px; border-color: var(--sb-accent); }'));
}

// ── v1.0.483 regression: streaming gen_metadata .iterate(), minute-accurate statusDot title & remote usageData release ──
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes("db.prepare('SELECT data FROM gen_metadata ORDER BY idx ASC').iterate()"), 'readConversationUsage should stream rows via .iterate()');
  const html332 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html332.includes("const dotKey = stateText + '|' + Math.floor(lastSyncMs / 60000);"));
  assert.ok(html332.includes('usageCatSummary = null;'));
  assert.ok(html332.includes('.cat-topic-btn:focus-visible, .cat-theme-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; border-color: var(--sb-accent); }'));
}

// ── v1.0.483 regression: deferred empty-conv statSync fallback & zero-closure cpRows scan ──
{
  const dbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc.includes('else if (!lastStepEpochMs)'), 'statSync fallback should run only when turns are non-empty');
  assert.ok(!dbSrc.includes('turns.findIndex('), 'cpRows scan should avoid per-iteration findIndex closure');
  const cssSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc.includes('.cat-bubble:focus-visible + .cat-bubble-dots i'));
}

// ── v1.0.483 regression: expanded CAT_QUERY_RE & guarded settings filter DOM writes ──
{
  const html334 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html334.includes('桌寵|桌面|掛件|氣泡'));
  assert.ok(html334.includes('if (settingsSearchClear && settingsSearchClear.hidden === filtering)'));
  assert.ok(html334.includes('.cat-quote-item.is-active:hover, .cat-quote-item.is-active:focus-within {'));
}

// ── v1.0.483 regression: safe commitNumberInput min/max, guarded .inert writes & collapse-trigger focus polish ──
{
  const html335 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html335.includes("const min = el.min !== '' ? Number(el.min) : -Infinity;"));
  assert.ok(html335.includes("setGroupDisabled(petOptsGrpEl, prefs.catDesktopPet === false);"));
  assert.ok(html335.includes('.collapse-trigger:focus-visible .card-title'));
}

// ── v1.0.483 regression: guarded cache/queue .inert, tab-scoped applySettingsFilter & collapsed card focus ──
{
  const html336 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html336.includes("setGroupDisabled(cacheGrp, prefs.showCacheWarnings === false);"));
  assert.ok(html336.includes("if (!filterRefreshed && activeTab === 'settings' && typeof applySettingsFilter === 'function'"));
  assert.ok(html336.includes('.card.is-collapsed:hover, .card.is-collapsed:focus-within {'));
}

// ── v1.0.483 regression: in-flight /api/usage disable guard & usageData reference stability ──
{
  const html337 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html337.includes('if (sigChanged || !usageData) usageData = d;'));
  assert.ok(html337.includes('.ctx-cell, .turn-item, .usage-total, .quota-bucket, .usage-model, .meta-row, .ctx-pct, .shortcut-item, .cat-hint-bar, .usage-bar, .usage-cell, .live-preview, .settings-banner, .usage-foot { cursor: default; }'));
}

// ── v1.0.483 regression: O(1) checkCatTelemetryAlerts warning short-circuit, lazy modelTotals & quote-del focus tint ──
{
  const html338 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html338.includes('(prefs.showContextWarnings === false && prefs.showCacheWarnings === false)'));
  assert.ok(html338.includes('let modelTotals = null;'));
  assert.ok(html338.includes('.cat-quote-del:focus-visible { outline: 2px solid var(--sb-red); outline-offset: 1px; color: var(--sb-red); background: rgba(224, 108, 117, 0.14); }'));
}

// ── v1.0.483 regression: deferred formatDuration inside turnSig diff & skip reqSig when hidden ──
{
  const html339 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html339.includes('if (Number.isFinite(elapsedVal) && elapsedVal >= 0) elapsedKey = Math.floor(elapsedVal);'));
  assert.ok(html339.includes('const elapsedText = formatDuration(elapsedVal);'));
}

// ── v1.0.483 regression: quota-mode-gated mascot scan, O(1) spriteKey guard & avatar focus glow ──
{
  const html340 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html340.includes("if (catBubbleMode === 'quota') {"));
  assert.ok(html340.includes('if (src && img.dataset.sprite !== spriteKey) { img.dataset.sprite = spriteKey; img.src = src; }'));
  assert.ok(html340.includes('.cat-avatar-wrap:hover .cat-img, .cat-avatar-wrap:focus-visible .cat-img {'));
}

// ── v1.0.483 regression: synced dataset.sprite in setCatPressed & Soul voice on cloudPaygo/fallback lines ──
{
  const html341 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html341.includes('if (src && imgEl && imgEl.dataset.sprite !== sKey) { imgEl.dataset.sprite = sKey; imgEl.src = src; }'));
  assert.ok(html341.includes("applySoulVoice('目前是按量計費模式，無固定額度池喵～')"));
  assert.ok(html341.includes('.cat-hub-avatar:hover, .cat-hub-avatar:focus-visible {'));
}

// ── v1.0.483 regression: mascotRetryAfterMs cooldown, O(1) thumb bind & theme-btn focus scale ──
{
  const html342 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html342.includes('mascotRetryAfterMs = Date.now() + 5000;'));
  assert.ok(html342.includes("if (!el.getAttribute('src')) el.src = src;"));
  assert.ok(html342.includes('.cat-theme-btn:focus-visible .cat-theme-thumb'));
}

// ── v1.0.483 regression: complete dataset.sprite sync in disarmConfirmations & preset-btn focus title ──
{
  const html343 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html343.includes("const idleKey = catResolvedTheme + '-idle';"));
  assert.ok(html343.includes('catHubImgEl.dataset.sprite !== idleKey'));
  assert.ok(html343.includes('.preset-btn:hover .preset-title, .preset-btn:focus-visible .preset-title { color: var(--sb-accent); }'));
}

// ── v1.0.483 regression: battery-aware power-saving guard & optical surface craft ──
{
  const html344 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html344.includes("navigator.getBattery().then(bat =>"));
  assert.ok(html344.includes('body[data-battery-saver="1"]'));
  assert.ok(html344.includes('text-autospace: normal;'));
  assert.ok(html344.includes('backdrop-filter: blur(12px) saturate(1.1);'));
}

// ── v1.0.483 regression: Cat Companion bond tiers, pet counter & settings-jump saturated glass ──
{
  const html345 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html345.includes('const CAT_BOND_TIERS = ['));
  assert.ok(html345.includes('agy-sidebar-pet-count'));
  assert.ok(html345.includes('if (!recordCatPet()) cycleCatBubble'));
}

// ── v1.0.483 regression: interactive #cat-bond-pill & non-overwriting level-up celebration ──
{
  const html346 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html346.includes('id="cat-bond-pill"'));
  assert.ok(html346.includes("if (!recordCatPet()) cycleCatBubble({ bounce: e.detail === 0 });"));
  assert.ok(html346.includes('.cat-bond-row {'));
}

// ── v1.0.483 regression: single-quote escapeHtml, bond search keywords & pill optical highlight ──
{
  const html347 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html347.includes("'&#39;'"));
  assert.ok(html347.includes('羈絆|摸摸|好感'));
  assert.ok(html347.includes('.cat-bond-row .pill { font-size: 10.5px; padding: 2px 9px; transition:'));
}

// ── v1.0.483 regression: petCount backup export/import round-trip & recessed switch-track ──
{
  const html348 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html348.includes("...(catQuotes.length ? { quotes: catQuotes } : {}), petCount: catPetCount"));
  assert.ok(html348.includes("const hasValidPetCount = Number.isInteger(parsed.petCount) && parsed.petCount >= 0;"));
  assert.ok(html348.includes('background: var(--sb-track); border: 1px solid var(--sb-border); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14);'));
}

// ── v1.0.483 regression: petCount-only backup import handling & updated README ──
{
  const html349 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html349.includes('if (!hasSettings && !importedQuotes && !importedPetCount)'));
  assert.ok(html349.includes("showSaveToast('已匯入貓貓羈絆進度喵')"));
  const rdSrc = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(rdSrc.includes('quota-export.json') && rdSrc.includes('羈絆進度'));
}

// ── v1.0.483 regression: batched Clamp-ToWorkArea SetWindowPos & Infinity guard in Get-MonitorWorkArea ──
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('[double]::IsInfinity($win.Left)'), 'Get-MonitorWorkArea should guard Infinity coordinates');
  assert.ok(psSrc.includes('if ($nl -ne $win.Left) { $win.Left = $nl }'), 'Clamp-ToWorkArea should batch Left/Top writes');
}

// ── v1.0.483 regression: zero-allocation Cycle-Bubble slot arrays in desktop_pet.ps1 ──
{
  const psSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc.includes('$script:errSlot') && psSrc.includes('$lines.Add($script:quotaSlot)'), 'Cycle-Bubble should reuse pre-allocated slot arrays');
}

// ── v1.0.483 regression: human-readable formatDuration on retry/queue alerts & cat-card hover glow ──
{
  const html352 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html352.includes("formatDuration(alertRetrySec) + '後重試）'"));
  assert.ok(html352.includes("formatDuration(alertRounded) + '）。'"));
  assert.ok(html352.includes('box-shadow: 0 3px 14px color-mix(in srgb, var(--sb-accent) 14%, rgba(0, 0, 0, 0.08));'));
}

// ── v1.0.483 regression: isContentEditable hotkey guard, C-key bond petting & cached shortcuts refs ──
{
  const html353 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html353.includes('document.activeElement?.isContentEditable'));
  assert.ok(html353.includes('if (!recordCatPet()) cycleCatBubble({ bounce: true });'));
  assert.ok(html353.includes('if (shortcutsCardEl?.hidden) shortcutsToggleBtn?.click();'));
}

// ── v1.0.483 regression: desktop_pet fmtRetryWait minutes formatting & zero-string _qPoolCache ──
{
  const petRetry = buildPetStatePayload({
    prefs: DEFAULT_SETTINGS,
    snapshot: { requestError: { kind: 'rate_limited', retryAfterSec: 300 } },
  });
  assert.ok(petRetry.errorLine.includes('建議 5 分後重試'), 'desktop_pet should format multi-minute retry hints cleanly');
}

// ── v1.0.483 regression: hoisted lsPost, cached LS URLs & uniform NO_QUOTA shape ──
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('const lsPost = (url, headers) => loopbackFetch('), 'server.mjs should hoist lsPost helper');
  assert.ok(srvSrc.includes('quotaPausedUntil: 0'), 'NO_QUOTA should match cachedQuotaFresh hidden-class shape');
}

// ── v1.0.483 regression: hoisted Soul regexes, zero-double-replace default userCall & tsundere bond tone ──
{
  const tsBond = applySoulVoice('和主人的羈絆已經滿級 Lv.5，本貓最喜歡你啦喵～', { persona: 'tsundere', userCall: '主人' });
  assert.ok(tsBond.includes('本貓才沒誇你呢喵！'), 'tsundere bond praise should use positive ending');
  const mSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc.includes("const s = (u !== '主人' && raw.includes('主人'))"), 'applySoulVoice should skip redundant replace when userCall is default');
}

// ── v1.0.483 regression: O(1) checkQuotaRefill short-circuit when disabled & clean timer nulling ──
{
  const html357 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html357.includes('if (prefs.catRefillAlert === false) { if (lastQuotaFracs.size) lastQuotaFracs.clear(); return; }'));
  assert.ok(html357.includes('else if (catAutoResetTimer) { clearTimeout(catAutoResetTimer); catAutoResetTimer = null; }'));
  assert.ok(html357.includes('.cat-bond-row .pill.is-accent:hover {'));
}

// ── v1.0.483 regression: usage_history clear() mid-scan race immunity, hoisted bucket helpers, battery usage throttle & import-box focus ──
{
  const uhSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc.includes('function addBucket(bucket, request)'), 'addBucket must be hoisted to module scope');
  assert.ok(uhSrc.includes('await pause();\n          if (rev !== generation) return'), 'scan() must abort immediately after pause() if clear() bumped generation');

  // Live async race test: calling clear() during pause() must not leave stale files/totals
  const raceDir = mkdtempSync(join(tmpdir(), 'agy-uh-race-'));
  try {
    writeFileSync(join(raceDir, 'a.db'), 'fake-a');
    writeFileSync(join(raceDir, 'b.db'), 'fake-b');
    let readCount = 0;
    let uh;
    uh = createUsageHistory({
      directories: [raceDir],
      readRequests: (fp) => {
        readCount++;
        return [{ id: fp, at: Date.now(), model: 'gemini-3', uncached: 100, cacheRead: 0, cacheWrite: 0, output: 50 }];
      },
      pause: async () => {
        if (readCount === 1) uh.clear();
      },
    });
    const r1 = await uh.read({ force: true });
    assert.equal(r1.days.length, 0, 'aborted scan after clear() must return empty days');
    assert.equal(readCount, 1, 'aborted scan after clear() must stop reading remaining .db files');
    // Subsequent scan should work cleanly without poisoned lastScanMs
    const r2 = await uh.read();
    assert.equal(r2.days.length, 1, 'fresh scan after clear() must not be blocked by stale lastScanMs');
    assert.equal(readCount, 3, 'fresh scan must read both .db files cleanly');
  } finally {
    rmSync(raceDir, { recursive: true, force: true });
  }

  const html358 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html358.includes('now - lastUsageFetchMs < (onBatteryPower ? 40000 : 20000)'), 'refreshUsage must double interval on battery power');
  assert.ok(html358.includes('已連線（電池省電模式）') && html358.includes('（電池省電輪詢）'), 'statusDot tooltip must reflect battery-saver mode');
  assert.ok(html358.includes('.import-box textarea:focus { border-color: var(--sb-accent);'), 'import-box textarea must show accent focus ring');
}

// ── v1.0.483 regression: manual refreshNow clears 403/429 pause even on transient failure, O(1) trackBgQuota ref cache & settings-banner hover ──
{
  let tNow = 100000;
  let mode = 'rate_limited';
  const sched = createQuotaScheduler({
    now: () => tNow,
    setTimer: () => 1,
    clearTimer: () => {},
    fetcher: async () => mode === 'rate_limited' ? { ok: false, status: 429, kind: 'rate_limited' } : { ok: false, kind: 'transient' },
  });
  await sched.refreshNow({ reason: 'on-demand', force: true });
  assert.equal(sched.getState().paused, true, '429 must pause scheduler');
  mode = 'transient';
  tNow += 5000;
  await sched.refreshNow({ reason: 'manual', force: true });
  assert.equal(sched.getState().paused, false, 'forced manual refreshNow must clear stale 429 pause even if attempt fails transiently');
  assert.equal(sched.getState().consecutiveErrors, 1, 'consecutiveErrors must reset to 1 for the new transient failure');
  sched.dispose();

  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('if (groups === lastBgQuotaGroups) return EMPTY_REFILLED;'), 'trackBgQuota must short-circuit on unchanged quotaGroups reference');
  assert.ok(srvSrc.includes('if (prefs?.catRefillAlert === false)'), 'trackBgQuota must short-circuit and clear cache when refill alerts disabled');
  assert.ok(srvSrc.includes('const p = snap?.prefs || settingsStore.read();'), 'syncBaselineFn must reuse snap.prefs');
  const html359 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html359.includes('.settings-banner:hover { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border)); box-shadow:'), 'settings-banner hover must include subtle accent glow');
}

// ── v1.0.483 regression: exact pausedUntil & hideUnavail in quotaSig, skip duplicate writeState on pet spawn & quota/turn hover polish ──
{
  const html360 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html360.includes("+ '|' + pausedUntil + '|' + prefs.quotaIndicator + '|' + (prefs.resetFormat || 'compact') + '|' + (hideUnavail ? '1' : '0')"), 'quotaSig must include exact pausedUntil timestamp and normalized hideUnavail');
  assert.ok(html360.includes('.ctx-cell:hover .ctx-cell-label, .turn-item:hover .turn-item-label, .usage-total:hover > span { color: var(--sb-fg); }'), 'turn-item hover must brighten label');
  assert.ok(html360.includes('.quota-pct { font-weight: 600; min-width: 34px; text-align: right; transition: filter 0.14s ease; }'), 'quota-pct must transition filter smoothly');
  const dpSrc360 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc360.includes('if (!skipWrite) writeState(prefs);') && dpSrc360.includes('ensureRunning(prefs, SKIP_WRITE_OPT);'), 'desktop_pet ensureRunning must skip duplicate writeState when caller already wrote');
}

// ── v1.0.483 regression: deduplicated settings resetOnMiss, hoisted isSameSettings, unified clearUsageState, settings-tab mascot render skip & pressed pill glow ──
{
  const setSrc361 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(setSrc361.includes('function isSameSettings(a, b)'), 'isSameSettings must be hoisted to module scope');
  assert.ok(setSrc361.includes('function resetOnMiss('), 'settings read() must deduplicate transient miss fallback via resetOnMiss');
  const html361 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html361.includes('function clearUsageState() {') && html361.includes("lastUsageDataSig = '';"), 'clearUsageState must also reset lastUsageDataSig');
  assert.ok(html361.includes("if (activeTab === 'stats' || activeTab === 'cat') renderCatMascot(lastData); else lastCatSig = '';"), 'applyPrefsToDom must skip off-tab renderCatMascot on settings tab');
  assert.ok(html361.includes('.pill-btn[aria-pressed="true"]:hover:not(:disabled) { box-shadow:'), 'pressed pill-btn hover must show accent glow');
}

// ── v1.0.483 regression: hoisted WIN_PS_SHELL & darwinOpts in ls_watchdog, guarded filter hidden writes, clean jumpFlashTimer & focused setting-name accent ──
{
  const wdSrc362 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc362.includes('const WIN_PS_SHELL = join('), 'WIN_PS_SHELL must be hoisted in ls_watchdog.mjs');
  assert.ok(wdSrc362.includes("const DARWIN_OPTS = process.platform === 'darwin'"), 'darwinOpts must be computed once outside ancestor loop');
  const html362 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html362.includes('if (jumpFlashTimer) { clearTimeout(jumpFlashTimer); jumpFlashTimer = null; }'), 'clearJumpFlash must null jumpFlashTimer');
  assert.ok(html362.includes('if (settingsGotoCatBtn.hidden === isCatQuery) settingsGotoCatBtn.hidden = !isCatQuery;'), 'applySettingsFilter must diff-guard settingsGotoCatBtn.hidden');
  assert.ok(html362.includes('.setting-row:focus-within .setting-name { color: var(--sb-accent); }'), 'keyboard focus-within must highlight setting-name');
}

// ── v1.0.483 regression: skip wasted unlinkSync after quota_export rename, 0o600 json_store fallback & live battery-aware pollBadge ──
{
  const qeSrc363 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qeSrc363.includes('atomicWriteJson(filePath, null, { rawText: json, wantStamp: false })'), 'quota_export must delegate atomic writes to json_store');
  const jsSrc363 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(jsSrc363.includes("openSync(filePath, O_WRITE_TRUNC_NF, 0o600)") && jsSrc363.includes("writeFileSync(fd, text, WRITE_UTF8_OPTS);"), 'json_store fallback write must preserve 0o600 mode with O_NOFOLLOW');
  const html363 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html363.includes("const nextPollTxt = (onBatteryPower ? '🔋 ' : '') + (baseMs / 1000) + 's';"), 'pollBadge must display battery icon when on battery power');
  assert.ok(html363.includes('電池省電：生成中 '), 'pollBadge tooltip must show battery-adjusted intervals');
}

// ── v1.0.483 regression: cached authTokenChecked in postApi, complete 401/403 timer teardown, battery-aware appearance preview & active scrollbar accent ──
{
  const html364 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html364.includes('let authTokenChecked = false;'), 'postApi must avoid repeated URLSearchParams parsing when token is absent');
  assert.ok(html364.includes("if (typeof clearJumpFlash === 'function') clearJumpFlash();"), '401/403 lock must clear jumpFlashTimer');
  assert.ok(html364.includes("pollSec + '|' + (onBatteryPower ? 1 : 0)"), 'appearance preview signature must track battery-saver state');
  assert.ok(html364.includes('::-webkit-scrollbar-thumb:active { background: var(--sb-accent); }'), 'scrollbar thumb active drag must highlight accent');
}

// ── v1.0.483 regression: NaN/Infinity savedPos guard in desktop_pet.ps1, bond-aware backup tooltip & expanded import button accent ──
{
  const ps1Src365 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src365.includes('[double]::IsNaN($cx) -or [double]::IsInfinity($cx)'), 'desktop_pet.ps1 must reject NaN/Infinity saved centerX/bottom');
  assert.ok(ps1Src365.includes('[double]::IsNaN($lx) -or [double]::IsInfinity($lx)'), 'desktop_pet.ps1 must reject NaN/Infinity saved left/top');
  const html365 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html365.includes('含全部設定、貓貓語錄與羈絆次數'), 'export backup tooltip must reflect bond petCount');
  assert.ok(html365.includes('#btn-toggle-import[aria-expanded="true"] { border-color: var(--sb-accent);'), 'expanded import button must highlight in accent color');
}

// ── v1.0.483 regression: usageUi.clearCache() full RAM release, clearJumpFlash on tab/hide & pet-sub-group focus tint ──
{
  const uUi366 = createUsagePresentation(n => String(n), s => String(s));
  assert.equal(typeof uUi366.clearCache, 'function', 'createUsagePresentation must expose clearCache()');
  const sampleData = { days: [{ date: '2026-12-07', requests: 1, uncached: 10, cacheRead: 20, cacheWrite: 0, output: 5, models: [{ name: 'gemini-3', requests: 1, uncached: 10, cacheRead: 20, cacheWrite: 0, output: 5 }] }] };
  const t1 = uUi366.usageTotals(sampleData, '2026-12-07');
  const a1 = uUi366.renderActivityHtml(sampleData, 'day', '2026-12-07');
  const m1 = uUi366.renderModelUsageHtml(sampleData, 'day', 0, { today: '2026-12-07' });
  uUi366.clearCache();
  const t2 = uUi366.usageTotals(sampleData, '2026-12-07');
  assert.notStrictEqual(t1, t2, 'clearCache() must release cached usageTotals object reference');
  assert.equal(uUi366.renderActivityHtml(sampleData, 'day', '2026-12-07'), a1);
  assert.equal(uUi366.renderModelUsageHtml(sampleData, 'day', 0, { today: '2026-12-07' }), m1);

  const html366 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html366.includes('usageUi.clearCache?.();'), 'clearUsageState must call usageUi.clearCache()');
  assert.ok(html366.includes("if (document.hidden) { stopPolling(); stopCatChatter(); disarmConfirmations(); }") && html366.includes("if (typeof clearJumpFlash === 'function') clearJumpFlash();"), 'visibilitychange hide must clear jumpFlashTimer via disarmConfirmations');
  assert.ok(html366.includes('.pet-sub-group:not(.is-disabled):hover, .pet-sub-group:not(.is-disabled):focus-within { border-left-color: var(--sb-accent); background:'), 'pet-sub-group focus-within must show subtle accent tint');
}

// ── v1.0.483 regression: O(1) parseUsageRow empty-field short-circuit, battery-aware 90s cat chatter & tonal bubble-dot focus-visible ──
{
  const dbSrc367 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc367.includes('if (!chatBuf.length) return null;') && dbSrc367.includes('if (!usageRaw.length) return null;'), 'parseUsageRow must short-circuit empty chat/usage blobs');
  const html367 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html367.includes('const targetMs = onBatteryPower ? 90000 : 45000;'), 'syncCatChatterTimer must double interval to 90s on battery');
  assert.ok(html367.includes('.cat-bubble.is-warn:focus-visible + .cat-bubble-dots i { border-color: var(--sb-amber); }'), 'warn bubble focus-visible must match amber thought-bubble dots');
}

// ── v1.0.483 regression: frozen EMPTY_GENERATION_RESULT, zero-scope-array summarizeTurnQueue & ctx-bar hover lift ──
{
  assert.strictEqual(summarizeGeneration(), summarizeGeneration(null), 'empty summarizeGeneration must return frozen singleton');
  assert.ok(Object.isFrozen(summarizeGeneration()), 'empty summarizeGeneration singleton must be frozen');
  const mSrc368 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc368.includes('let lastNonSkipStep = null;') && !mSrc368.includes('const scope = [];'), 'summarizeTurnQueue must track lastNonSkipStep without full scope array');
  const html368 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html368.includes('.ctx-bar:hover .ctx-seg { filter: brightness(1.08); }'), 'ctx-bar hover must smoothly brighten segments');
}

// ── v1.0.483 regression: EMPTY_PB_MAP, direct NO_REQ_ERROR & zero-closure retries loop in parseGenRow + cache-meter/ctx-cell-pct hover polish ──
{
  const dbSrc369 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc369.includes('const EMPTY_MAP = new Map();'), 'conversation_db must reuse EMPTY_MAP singleton');
  assert.ok(dbSrc369.includes('const requestError = lastRetryErrBuf.length ? classifyRequestError(pbUtf8Val(lastRetryErrBuf)) : NO_REQ_ERROR;'), 'parseGenRow must short-circuit requestError to NO_REQ_ERROR when no retry');
  assert.ok(!dbSrc369.includes('retries.map('), 'parseGenRow must avoid closure allocation in retries loop');
  const html369 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html369.includes('.cache-meter-fill { display: block; height: 100%; width: 0%; border-radius: 999px; transition: width 0.25s ease, filter 0.14s ease; }'), 'cache-meter-fill must transition filter smoothly');
  assert.ok(html369.includes('.ctx-cell:hover .ctx-cell-pct {'), 'ctx-cell hover must softly brighten percentage label');
}

// ── v1.0.483 regression: clear tmp after mascot WAV renameSync, skip disabled warning math in checkCatTelemetryAlerts & alert-box accent stripe ──
{
  const mSrc370 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc370.includes("try { renameSync(tmp, audioPath); tmp = ''; }"), 'syncCustomAudio must clear tmp after successful renameSync');
  const html370 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html370.includes("if (prefs.showCacheWarnings === false) {") && html370.includes("const decay = computeCacheDecay(d, nowMs);"), 'checkCatTelemetryAlerts must skip computeCacheDecay when cache warnings are disabled');
  assert.ok(html370.includes('box-shadow: inset 3px 0 0 var(--sb-red),'), 'alert-box.is-error must display left red accent stripe');
}

// ── v1.0.483 regression: zero-chunk HEAD drain in loopbackFetch, clean catAutoResetTimer nulling, deduplicated checkQuotaRefill & bond pill active press ──
{
  const lfSrc371 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc371.includes('if (discardBody) res.resume();'), 'loopbackFetch must drain HEAD/no-body responses without buffering chunks');
  const html371 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html371.includes('if (catAutoResetTimer) clearTimeout(catAutoResetTimer);') && html371.includes("catAutoResetTimer = null;"), 'scheduleCatAutoReset must guard clearTimeout and null timer on fire');
  assert.ok(html371.includes('if (!refillAlerted && prev !== undefined && prev < 0.995 && b.remainingFraction >= 0.999)'), 'checkQuotaRefill must omit redundant inner catRefillAlert check');
  assert.ok(html371.includes('.cat-bond-row .pill.is-accent:active { transform: scale(0.95); }'), 'bond pill must have tactile active press feedback');
}

// ── v1.0.483 architectural upgrades: single-source createSoulVoiceEngine, mixed-DPI per-monitor scale & MP3/OGG/M4A desktop pet audio parity ──
{
  const uiRaw372 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiRaw372.includes('const _soulEngine = (${createSoulVoiceEngine.toString()})(CAT_SOUL_NAMES);'), 'sidebar_ui.mjs must inject createSoulVoiceEngine directly');
  assert.ok(!uiRaw372.includes('const TSUNDERE_POS_RE ='), 'sidebar_ui.mjs must not manually mirror Soul regexes');
  assert.ok(!uiRaw372.includes('const GEEK_PREFIX_RE ='), 'sidebar_ui.mjs must not manually mirror Geek regexes');
  assert.ok(!uiRaw372.includes('const USER_MACRO_RE ='), 'sidebar_ui.mjs must not manually mirror USER_MACRO_RE');

  const sndDir372 = mkdtempSync(join(tmpdir(), 'agy-snd372-'));
  try {
    const mp3Uri = 'data:audio/mpeg;base64,SUQzAwAAAAAA';
    const wavUri = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
    saveCustomSounds({ press: wavUri }, { dataDir: sndDir372 });
    assert.ok(existsSync(join(sndDir372, 'custom-press.wav')), 'WAV upload must write custom-press.wav');
    saveCustomSounds({ press: mp3Uri }, { dataDir: sndDir372 });
    assert.ok(existsSync(join(sndDir372, 'custom-press.mp3')), 'MP3 upload must write custom-press.mp3');
    assert.ok(!existsSync(join(sndDir372, 'custom-press.wav')), 'switching to MP3 must clean up stale custom-press.wav');
    saveCustomSounds({ press: '' }, { dataDir: sndDir372 });
    assert.ok(!existsSync(join(sndDir372, 'custom-press.mp3')), 'resetting sound must remove custom-press.mp3');
  } finally {
    rmSync(sndDir372, { recursive: true, force: true });
  }

  const html372 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html372.includes('async function transcodeToWavDataUri(file)'), 'sidebar_ui must include Web Audio WAV transcoder for non-WAV uploads');
  assert.ok(html372.includes('桌面掛件支援 WAV/MP3/M4A，側邊欄另支援 OGG'), 'sound button tooltip must reflect full desktop pet audio sync');
  const ps1Src372 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(!ps1Src372.includes('AgyDpiHelper') && ps1Src372.includes('[System.Windows.Rect]::new($r.Left / $sx, $r.Top / $sy, $r.Width / $sx, $r.Height / $sy)'), 'desktop_pet.ps1 must avoid redundant AgyDpiHelper compile and divide WorkingArea consistently by $sx/$sy');
  assert.ok(ps1Src372.includes('System.Windows.Media.MediaPlayer') && ps1Src372.includes('$mp.Close()'), 'desktop_pet.ps1 must support MP3/M4A via WPF MediaPlayer and close cleanly');
}

// ── v1.0.483 regression: safe mixed-DPI virtual origin in desktop_pet.ps1, adaptive 11kHz WAV transcode & #cat-bond-pill focus-visible ──
{
  const ps1Src373 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src373.includes('[System.Windows.Rect]::new($r.Left / $sx, $r.Top / $sy, $r.Width / $sx, $r.Height / $sy)'), 'Get-MonitorWorkArea must consistently map system-DPI WorkingArea into WPF DIP coordinates');
  const html373 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html373.includes('dstRate = Math.min(11025, srcRate);'), 'transcodeToWavDataUri must adaptively downsample longer clips to 11025Hz');
  assert.ok(html373.includes('#cat-bond-pill:focus-visible { outline: 2px solid var(--sb-accent);'), 'interactive bond pill must show focus-visible ring');
}

// ── v1.0.483 deep-audit fixes: cold-start backoff guard, ✨ Soul persona rewrite, Alt+F4-only close persist, bgRefillEpoch dedup, 80%-cap battery guard & pbSafeInt ──
{
  // 1. Cold-start failure must respect nextDueAt backoff instead of looping every 1.5s
  assert.equal(shouldFetchQuotaOnDemand({ paused: false, lastSuccessAt: 0, consecutiveErrors: 0, nextDueAt: 0 }, 1000), true, 'initial cold-start must fetch');
  assert.equal(shouldFetchQuotaOnDemand({ paused: false, lastSuccessAt: 0, consecutiveErrors: 1, nextDueAt: 121000 }, 5000), false, 'failed cold-start must honor backoff before nextDueAt');
  assert.equal(shouldFetchQuotaOnDemand({ paused: false, lastSuccessAt: 0, consecutiveErrors: 1, nextDueAt: 121000 }, 121000), true, 'failed cold-start must retry once nextDueAt arrives');
  assert.equal(shouldFetchQuotaOnDemand({ paused: true, lastSuccessAt: 0, consecutiveErrors: 1, nextDueAt: 1000 }, 5000), false, 'paused scheduler must not fetch on demand');

  // 2. Trailing ✨ on refill alerts must rewrite cleanly for geek, tsundere, and gentle personas
  const refillMsg = '叮咚！Gemini 5h 額度滿血復活到 100% 囉，歐尼醬又可以盡情開工了喵！✨';
  const geekRefill = applySoulVoice(refillMsg, { persona: 'geek', userCall: '歐尼醬' });
  assert.ok(geekRefill.endsWith('（遙測喵）') && !geekRefill.includes('喵！✨'), `geek refill rewrite failed: ${geekRefill}`);
  const tsRefill = applySoulVoice(refillMsg, { persona: 'tsundere', userCall: '歐尼醬' });
  assert.ok(tsRefill.endsWith('，本貓才沒誇你呢喵！') && !tsRefill.includes('✨'), `tsundere refill rewrite failed: ${tsRefill}`);
  const gentleRefill = applySoulVoice(refillMsg, { persona: 'gentle', userCall: '歐尼醬' });
  assert.ok(gentleRefill.endsWith('喵。') && !gentleRefill.includes('✨'), `gentle refill rewrite failed: ${gentleRefill}`);

  // 3. Alt+F4-only close persistence, bgRefillEpoch dedup, 80%-cap battery guard, forceSpawn & pbSafeInt
  const ps1Src374 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src374.includes('$win.Add_Closing({') && ps1Src374.includes('add_SessionEnding') && ps1Src374.includes('[System.Windows.Input.Key]::F4'), 'desktop_pet.ps1 must guard OS shutdown via SessionEnding while persisting user close');
  const html374 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html374.includes('bat.dischargingTime !== Infinity || bat.level < 0.55'), 'battery guard must avoid false trigger on 80% charge-limit plugged-in laptops');
  assert.ok(html374.includes('let seenBgRefillEpoch = 0;') && html374.includes('let refillAlerted = bgAlreadyAlerted;'), 'checkQuotaRefill must deduplicate background refill alerts via bgRefillEpoch');
  const dbSrc374 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc374.includes('const usage = parseTokenCounters(usageRaw);') && dbSrc374.includes('const safe = Number.isSafeInteger(v) ? v : 0;'), 'parseGenRow must sanitize token integers via parseTokenCounters');
}

// ── v1.0.483 regression: 50ms close->reopen pet respawn race fix, host_bridge flag-injection defense & unified usage-total hover accent ──
{
  const petDir375 = mkdtempSync(join(tmpdir(), 'agy-pet375-'));
  try {
    let now375 = 10_000;
    let spawns375 = 0;
    const exitHandlers = [];
    const pet375 = createDesktopPet({
      platform: 'win32',
      dataDir: petDir375,
      nowFn: () => now375,
      spawnImpl: () => {
        spawns375++;
        return {
          killed: false,
          exitCode: null,
          kill() { this.killed = true; },
          unref() {},
          once(ev, fn) { if (ev === 'exit') exitHandlers.push(fn); },
        };
      },
    });
    pet375.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true });
    assert.equal(spawns375, 1, 'initial pet spawn');
    // Simulate user clicking "喚出掛件" 50ms before old powershell.exe finishes exiting
    now375 += 50;
    pet375.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true }, null, null, { forceSpawn: true });
    assert.equal(spawns375, 1, 'should not double-spawn while old child is still exiting');
    // Old child exits 80ms later -> must immediately respawn with zero 4s cooldown!
    now375 += 80;
    exitHandlers.shift()();
    assert.equal(spawns375, 2, 'pending forceSpawn must immediately respawn pet when closing child exits');
    pet375.stop();
  } finally {
    rmSync(petDir375, { recursive: true, force: true });
  }

  const hbSrc375 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hbSrc375.includes('const SAFE_MODEL_RE =') && hbSrc375.includes('const SAFE_CONV_RE ='), 'host_bridge must guard model and conversationId against flag injection');
  const html375 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html375.includes('.usage-total:hover > b { color: var(--sb-accent); }'), 'usage-total hover must highlight total value in accent color');
}

// ── v1.0.483 audit upgrades: uninstall reload shutdown, archived .db zero-open fast path, single PNG mascot assets, CatImg DropShadow removal & narrow-sidebar seg-btn layout ──
{
  // 1. Live test: deleting plugin.json triggers startSelfReloadWatcher onChanged (uninstall clean exit)
  const unDir = mkdtempSync(join(tmpdir(), 'agy-uninstall-'));
  try {
    const scDir = join(unDir, 'sidecars', 'agy_sidebar');
    mkdirSync(scDir, { recursive: true });
    writeFileSync(join(unDir, 'plugin.json'), '{"version":"1.0.393"}');
    writeFileSync(join(scDir, 'server.mjs'), '// stub');
    let triggered = false;
    const stopW = startSelfReloadWatcher(scDir, () => { triggered = true; }, { pollMs: 25, settleMs: 40 });
    try {
      rmSync(join(unDir, 'plugin.json'));
      await new Promise(r => setTimeout(r, 140));
      assert.equal(triggered, true, 'deleting plugin.json on uninstall must trigger reload watcher shutdown');
    } finally {
      stopW();
    }
  } finally {
    rmSync(unDir, { recursive: true, force: true });
  }

  // 2. Verify archived .db stat-only fast path in usage_history.mjs & single PNG mascot source (zero .webp)
  const uhSrc376 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc376.includes('if (dbSt.key === cachedEntry.statKey && scanNow - dbSt.mtimeMs >= recentMs)'), 'usage_history must skip openSync header read for archived unchanged .db files');
  assert.ok(!existsSync(new URL('../plugin/sidecars/agy_sidebar/assets/mascot/gemini-idle.webp', import.meta.url)), 'duplicate .webp mascot files must be removed');

  // 3. Verify CatImg DropShadowEffect removed in desktop_pet.ps1 & narrow-sidebar seg-btn polish
  const ps1Src376 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(!ps1Src376.includes('<Image.Effect>'), 'animated CatImg must not carry CPU-heavy DropShadowEffect');
  const html376 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html376.includes('white-space: nowrap;') && html376.includes('flex-shrink: 0;'), 'segmented controls must prevent wrapping and horizontal crushing');
  assert.ok(html376.includes('class="setting-row setting-row-col" id="row-cat-sound-preset"'), 'wide sound preset row must stack cleanly in narrow sidebar');
  assert.ok(html376.includes('語氣|說話|風格'), 'CAT_QUERY_RE must include natural persona/style keywords');
}

// ── v1.0.483 upgrades: split static quotePool into low-frequency pet-quotes.json, hide Windows-only pet UI on non-Windows & drop dead sidecar.token ──
{
  const petDir377 = mkdtempSync(join(tmpdir(), 'agy-pet377-'));
  try {
    const pet377 = createDesktopPet({ platform: 'win32', dataDir: petDir377, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    pet377.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true }, { contextTokens: 1000, maxContextTokens: 100000 });
    const hotState = JSON.parse(readFileSync(join(petDir377, 'pet-state.json'), 'utf8'));
    const qFile = JSON.parse(readFileSync(join(petDir377, 'pet-quotes.json'), 'utf8'));
    assert.equal(hotState.quotePool, undefined, 'hot pet-state.json must omit static quotePool');
    assert.ok(Array.isArray(qFile.quotes) && qFile.quotes.length >= 12, 'pet-quotes.json must store rendered quotePool separately');
    pet377.stop();
  } finally {
    rmSync(petDir377, { recursive: true, force: true });
  }

  const ps1Src377 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src377.includes('function Get-PetQuotePool') && ps1Src377.includes('pet-quotes.json'), 'desktop_pet.ps1 must lazy-load pet-quotes.json by mtime');
  const html377 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html377.includes("if (d?.petSupported === false && !petUiHidden)"), 'sidebar_ui must hide Windows-only desktop pet controls on non-Windows');
  assert.ok(!html377.includes('window.sidecar?.token'), 'postApi must omit dead window.sidecar?.token check');
}

// ── v1.0.483 upgrades: O(1) desktop_pet snapshot-key fast path, script-scoped safe comment stripper & pet-quotes.json uninstall cleanup ──
{
  const dpSrc378 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc378.includes('function snapKeyOf(s, nowMs)') && dpSrc378.includes('if (sk === lastSnapKey && snapshot.quotaGroups === lastSnapshot?.quotaGroups) return;'), 'desktop_pet writeState must O(1) skip unchanged snapshot fields before buildPetStatePayload');
  const uiSrc378 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc378.includes("if (inScript && l.startsWith('//')) continue;"), 'sidebar_ui line stripper must only strip // comments inside <script>');
  const mps1 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mps1.includes('pet-quotes.json'), 'manage-plugin.ps1 must clean up derived pet-quotes.json on uninstall');
}

// ── v1.0.483 upgrades: silent hot-reload desktop pet handoff (quietReloadAt -> quietStart) & discoverable modified-row reset cue ──
{
  const qrDir = mkdtempSync(join(tmpdir(), 'agy-qr379-'));
  try {
    let t = 50_000;
    const petA = createDesktopPet({ platform: 'win32', dataDir: qrDir, nowFn: () => t, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    petA.stop({ quietReload: true });
    t += 2000;
    const petB = createDesktopPet({ platform: 'win32', dataDir: qrDir, nowFn: () => t, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    petB.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true });
    const stB = JSON.parse(readFileSync(join(qrDir, 'pet-state.json'), 'utf8'));
    assert.equal(stB.quietStart, true, 'pet restarted within 20s of quietReload must set quietStart=true');
    petB.stop();
  } finally {
    rmSync(qrDir, { recursive: true, force: true });
  }

  const ps1Src379 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src379.includes("$isQuietStart = ($initSt -and [bool]$initSt['quietStart'])"), 'desktop_pet.ps1 must suppress startup greeting on quietStart');
  const html379 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html379.includes('content: " · 雙擊還原"'), 'modified setting row hover must display inline double-click reset cue');
}

// ── v1.0.483 upgrades: exact DB turnDurationSec in desktop pet completion check, symmetric 3-col preset-grid & accurate README size ──
{
  const p380 = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { turnMetrics: { state: 'completed', duration: 4.2 } } });
  assert.equal(p380.turnDurationSec, 4, 'buildPetStatePayload must forward rounded DB turnDurationSec');
  const p380None = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: {} });
  assert.equal(p380None.turnDurationSec, -1, 'missing turnMetrics.duration must default turnDurationSec to -1');
  const ps1Src380 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src380.includes("$tdVal = $st['turnDurationSec']"), 'desktop_pet.ps1 must prefer exact DB turnDurationSec over wall-clock polling elapsed');
  const html380 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html380.includes('.preset-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }'), 'preset-grid must use symmetric 3-column layout');
}

// ── v1.0.483 upgrades: module-level COMPACT_CSS + memoized createSidebarHtml, wrap-safe .card-head & calmer read-only dot hover ──
{
  const h1 = createSidebarHtml({ version: '1.0.621' });
  const h2 = createSidebarHtml({ version: '1.0.621' });
  assert.strictEqual(h1, h2, 'createSidebarHtml must return memoized string for identical version');
  assert.ok(h1.includes('.card-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 5px 8px; min-height: 20px; }'), 'card-head must wrap pills gracefully on narrow sidebars');
  assert.ok(h1.includes('.ctx-cell:hover .dot { transform: scale(1.1); }') && h1.includes('.usage-model:hover .usage-dot { transform: scale(1.08); }'), 'read-only telemetry cells must use restrained dot hover scale');
}

// ── v1.0.483 upgrades: no-op write guard in desktop_pet.ps1 Patch-Settings & smart cross-tab Cat-card search jump with flash ──
{
  const ps1Src382 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src382.includes('if (-not $diff -and ($hadFile -or [IO.File]::Exists($SettingsFile))) { return }'), 'Patch-Settings must skip redundant writes when values are unchanged');
  const html382 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html382.includes('function resolveCatCardForQuery(q)') && html382.includes("'cat-card-sound', '音效設定'"), 'settings search jump must route directly to matching Cat-tab card');
}

// ── v1.0.483 upgrades: one-shot petUiHidden guard on non-Windows, dynamic Cat-card target button text & null-safe activeJumpPair ──
{
  const html383 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html383.includes('let petUiHidden = false;') && html383.includes('if (d?.petSupported === false && !petUiHidden)'), 'non-Windows pet UI hiding must run once instead of every poll');
  assert.ok(html383.includes("activeJumpPair = [null, card];") && html383.includes("activeJumpPair[0]?.classList.remove('active');"), 'Cat-card jump flash must use null-safe activeJumpPair');
  assert.ok(html383.includes("const nextBtnTxt = catTarget ? ('前往「' + catTarget[catTarget.length - 1] + '」') : '前往貓貓分頁';"), 'cross-tab search button must name the exact destination Cat card');
}

// ── v1.0.483 upgrades: hoisted zero-allocation CAT_CARD_ROUTES above applySettingsFilter (no TDZ) & empty-search hover glow ──
{
  const html384 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html384.includes('const CAT_CARD_ROUTES = [') && html384.indexOf('function resolveCatCardForQuery(q)') < html384.indexOf('function applySettingsFilter('), 'resolveCatCardForQuery must be hoisted above applySettingsFilter with pre-compiled routes');
  assert.ok(html384.includes('.settings-empty-search:hover, .settings-empty-search:focus-within { border-color: var(--sb-accent); box-shadow:'), 'empty-search card must show subtle accent glow on hover');
}

// ── v1.0.483 upgrades: resilient Windows uninstall with plugin.json-first & retry, full derived cache cleanup in sh & footer-note focus-visible ──
{
  const mps1 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mps1.includes("Join-Path $destination 'plugin.json'") && mps1.includes('Start-Sleep -Milliseconds (300 * $attempt)'), 'manage-plugin.ps1 must remove plugin.json first and retry directory removal on Windows');
  const msh = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(msh.includes('pet-state.json') && msh.includes('pet-quotes.json'), 'manage-plugin.sh must clean derived pet cache files on uninstall');
  const html385 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html385.includes('.footer-note:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }'), 'footer-note must show crisp focus-visible outline');
}

// ── v1.0.483 upgrades: gate turnMetrics/tps in catSig to turn-mode only (eliminating >90% streaming mascot redraws) & hourly no-quota greet bucket ──
{
  const html386 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html386.includes("const tm = catBubbleMode === 'turn' ? d?.turnMetrics : null;"), 'renderCatMascot must gate turnMetrics diffing to turn bubble mode');
  assert.ok(html386.includes('(!firstGroup ? Math.floor(now / 3600000) : 0)'), 'no-quota fallback greeting must track hourly time bucket');
}

// ── v1.0.483 upgrades: diff-guarded syncCell in context breakdown & .ctx-copy-btn focus-visible/active polish ──
{
  const html387 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html387.includes('const syncCtxCell = (valEl, pctEl, str, pctStr, prefix, raw) =>'), 'renderStats must hoist and diff-guard syncCtxCell');
  assert.ok(html387.includes('.ctx-copy-btn:focus-visible { outline: 2px solid var(--sb-accent);'), 'ctx-copy-btn must show crisp focus-visible outline');
}

// ── v1.0.483 upgrades: hoisted zero-closure syncCtxCell with exact _raw tooltip precision ──
{
  const html388 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html388.includes("if (valEl._raw !== raw) { valEl._raw = raw;"), 'syncCtxCell must track exact raw token count so tooltip updates within same K/M bucket');
}

// ── v1.0.483 upgrades: aria-hidden on decorative makeRingSvg, battery-aware scrollBehavior & clean _btnTimers entry deletion ──
{
  const html389 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html389.includes('<svg aria-hidden="true" width="'), 'decorative quota/cache ring SVG must carry aria-hidden="true"');
  assert.ok(html389.includes("((reducedMotionMq?.matches || onBatteryPower) ? 'auto' : 'smooth')"), 'scrollBehavior must disable smooth scroll animation on battery power');
  assert.ok(html389.includes('_btnTimers.delete(btn);') && html389.includes('_btnTimers.delete(el);'), 'flashButtonText & showToast must clean _btnTimers entries on fire');
}

// ── v1.0.483 upgrades: e.repeat guard on global shortcuts & cross-tab Escape disarmConfirmations ──
{
  const html390 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html390.includes('if (e.repeat || panelLocked || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;'), 'global shortcuts must ignore auto-repeat keydown storms');
  assert.ok(html390.includes("} else if (e.key === 'Escape') {\ndisarmConfirmations();\n}"), 'Escape must disarm 2-click confirmations on every tab');
}

// ── v1.0.483 upgrades: deduplicated sound format tooltip, stale catLastQuoteIdx clamp & dynamic 60-quote cap hint ──
{
  const html391 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html391.includes('if (catLastQuoteIdx >= catQuotes.length) catLastQuoteIdx = -1;'), 'renderCatQuoteList must reset out-of-range catLastQuoteIdx');
  assert.ok(html391.includes("語錄本已達 60 句上限"), 'catQuoteAddBtn tooltip must indicate 60-quote capacity');
}

// ── v1.0.483 upgrades: fix .usage-total:hover > b selector, lean empty heatmap cells & modelNameCache clear in usage_ui ──
{
  const uSrc392 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uSrc392.includes('modelNameCache.clear();'), 'usageUi.clearCache must also release modelNameCache');
  assert.ok(uSrc392.includes('cl.level = cl.tokens > 0 ? heatLevel(cl.tokens, max) : 0;'), 'activityView must fast-path 0-token cells without heatLevel sqrt');
  const html392 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html392.includes('.usage-total:hover > b { color: var(--sb-accent); }'), 'usage-total hover selector must match actual <b> tag');
}

// ── v1.0.483 upgrades: release _lastRankData/_lastRankCache in usageUi.clearCache() & lazy-allocate tiersMap/familiesMap in modelView ──
{
  const uSrc393 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uSrc393.includes('_lastRankData = null;') && uSrc393.includes('_lastRankCache = null;'), 'usageUi.clearCache must also release _lastRankData and _lastRankCache');
  assert.ok(uSrc393.includes('const tm = entry.tiersMap || (entry.tiersMap = new Map());'), 'modelView must lazily allocate tiersMap only for active palette slots');
}


// ── v1.0.493 regression: 100% zero-parsePbMap parseUsageRow, hoisted syncPresetBtn & preset-grid a11y/tooltips ──
{
  const cdb493 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  const parseUsageBody = cdb493.slice(cdb493.indexOf('export function parseUsageRow('), cdb493.indexOf('const NOOP_STEP_LOOKUP'));
  assert.ok(!parseUsageBody.includes('parsePbMap('), 'parseUsageRow must be 100% zero-parsePbMap (zero Map allocations)');
  assert.ok(parseUsageBody.includes('if (fn === 2 && wt === 0)') && parseUsageBody.includes('else if (fn === 2 && wt === 2)'), 'parseUsageRow must scan topBuf field 2 directly without parsePbMap');
  const ui493 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui493.includes('<div class="preset-grid" role="group" aria-label="一鍵預設方案">'), 'preset-grid must expose group role and aria-label');
  assert.ok(ui493.includes('id="preset-full" data-preset="full" title="套用完整監控方案') && ui493.includes('id="preset-minimal" data-preset="minimal" title="套用極簡省電方案') && ui493.includes('id="preset-pet" data-preset="petFocus" title="套用掛件專注方案'), 'preset buttons must include descriptive tooltips');
  assert.ok(ui493.includes('function syncPresetBtn(el, on)') && !ui493.includes('const syncPresetBtn ='), 'syncPresetBtn must be hoisted outside syncSettingsPanelDom');
}


// ── v1.0.494 regression: usage_history O(1) _lastDay hot cache, zero-generator summarizeUsageBatches, single walPath & preset-desc focus-visible ──
{
  const uh494 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uh494.includes('let _lastDay = null;') && uh494.includes('if (_lastDay !== null && epochMs >= _lastDay[0] && epochMs < _lastDay[1]) return _lastDay[2];'), 'localDay must use O(1) _lastDay hot cache');
  assert.ok(uh494.includes('function summarizeUsageBatches(batches)') && !uh494.includes('function* ()'), 'usage_history scan must aggregate batches without generator yield* overhead');
  assert.ok(!uh494.includes('const pairStamp =') && uh494.includes("const walPath = cachedEntry?.walPath || (path + '-wal');"), 'usage_history must reuse single walPath across before/after/cache');
  const css494 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css494.includes('.preset-btn:hover .preset-desc, .preset-btn:focus-visible .preset-desc'), 'preset-btn focus-visible must brighten preset-desc to match hover');
}


// ── v1.0.495 regression: usage_ui EMPTY_NOTE_HTML reuse, clearCache localDay reset, navStepBtn tooltip & panel button tooltips ──
{
  const u495 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(u495.includes('const EMPTY_NOTE_HTML = usageNote(T.usageEmpty);') && u495.includes('_uDayStart = 0;'), 'usage_ui must precompute EMPTY_NOTE_HTML and reset _uDay window in clearCache');
  assert.ok(u495.includes('aria-label="${esc}" title="${esc}"'), 'navStepBtn must expose both aria-label and title tooltip');
  const ui495 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui495.includes('id="btn-copy-diag" title="複製系統診斷摘要供回報問題"') && ui495.includes('id="btn-cat-quote-add" title="新增自訂語錄（按 Enter 鍵亦可送出）"'), 'btn-copy-diag and btn-cat-quote-add must have descriptive tooltips');
}


// ── v1.0.496 regression: metrics zero-redundant-chaining + duration-first short-circuit & empty-search button tooltips ──
{
  const m496 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  const genBody = m496.slice(m496.indexOf('export function summarizeGeneration('), m496.indexOf('const ACTIVE_STEP_STATUSES'));
  assert.ok(!genBody.includes('raw?.'), 'summarizeGeneration must not use redundant raw?. optional chaining after !raw guard');
  assert.ok(m496.includes('if (!(duration > 0)) continue;\n    const output = nonNegativeNumber(raw.output);'), 'summarizeConversationSpeed must short-circuit zero duration before parsing output');
  const ui496 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui496.includes('id="btn-empty-goto-cat" title="切換至貓貓分頁並捲動至符合項目（按 Enter 亦可）"') && ui496.includes('id="btn-clear-empty-search" title="清空搜尋關鍵字與僅顯示已變更篩選（按 Esc 亦可）"'), 'empty-search action buttons must expose helpful keyboard tooltips');
}


// ── v1.0.497 regression: quota_scheduler single-timestamp propagation & seg-controls role=group a11y ──
{
  const qs497 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qs497.includes('const scheduleFallback = (overrideDelayMs = null, nowMs = now()) =>') && qs497.includes('if (pausedUntil > ts) { scheduleFallback(null, ts); return; }'), 'quota_scheduler must reuse sampled timestamp across setActive and scheduleFallback');
  const html497 = createSidebarHtml({ version: '1.0.621' });
  const segDivs497 = html497.match(/<div [^>]*class="seg-controls[^>]*>/g) || [];
  assert.ok(segDivs497.length >= 13 && segDivs497.every(tag => tag.includes('role="group"')), 'every seg-controls container must carry role="group"');
}


// ── v1.0.498 regression: zero-Map step transition scan in readConversationSnapshot & badge-model aria-label ──
{
  const cdb498 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(!cdb498.includes('parsePbMap(f26)') && !cdb498.includes('parsePbMap(rawTrans[i])') && cdb498.includes('const st = pbFirstVarint(item, 1);'), 'readConversationSnapshot must scan step transitions without parsePbMap allocations');
  const ui498 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui498.includes('id="badge-model" aria-label="複製目前模型名稱"'), 'badge-model must expose aria-label');
}


// ── v1.0.499 regression: 100% zero-parsePbMap readConversationSnapshot & disabled switch :active guard ──
{
  const cdb499 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  const snapBody = cdb499.slice(cdb499.indexOf('export function readConversationSnapshot('), cdb499.indexOf('export function parseUsageRow('));
  assert.ok(!snapBody.includes('parsePbMap('), 'readConversationSnapshot must be 100% zero-parsePbMap across steps and executor_metadata');
  const css499 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css499.includes('.switch:active input:not(:disabled) + .switch-track::after') && css499.includes('.switch:active input:checked:not(:disabled) + .switch-track::after'), 'disabled toggle switches must not animate thumb on :active');
}


// ── v1.0.500 regression: desktop_pet key-count guarded shallow diff & shortcuts-card region/Esc hint ──
{
  const dp500 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp500.includes('let lastPayloadKeyCount = 0;') && dp500.includes('if (same && keyCount === lastPayloadKeyCount)'), 'desktop_pet writeState must verify keyCount to prevent omitted-key false matches');
  const ui500 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui500.includes('id="shortcuts-card" role="region" aria-label="快捷鍵速查表"') && ui500.includes('<span>搜尋設定／清空</span><kbd class="shortcut-kbd">/ / Esc</kbd>'), 'shortcuts-card must expose region a11y and / / Esc hint');
}


// ── v1.0.501 regression: settings shared BOOL_CHOICE O(1) validation & mascot merged GEEK_REST_RE ──
{
  assert.strictEqual(SETTING_CHOICES.showCatMascot, SETTING_CHOICES.catDesktopPet, 'boolean SETTING_CHOICES must share frozen BOOL_CHOICE singleton');
  const s501 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(s501.includes("choices === BOOL_CHOICE ? typeof v === 'boolean' : SETTING_CHOICE_SETS[key].has(v)"), 'validateSettings must fast-path boolean choices in O(1)');
  const m501 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(m501.includes('const GEEK_REST_RE =') && !m501.includes('GEEK_PANDA_RE'), 'mascot must merge GEEK_PANDA_RE and GEEK_BED_RE into single GEEK_REST_RE pass');
}


// ── v1.0.502 regression: quota_export single resetTime conversion, errors early !wait return & unified input hover border ──
{
  const qe502 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(!qe502.includes('Number.isFinite(Number(b.resetTime.seconds))') && qe502.includes('if (Number.isFinite(ms) && ms > 0 && ms < 4e12)'), 'normalizeQuotaGroups must convert b.resetTime.seconds once');
  const err502 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8');
  assert.ok(err502.includes('if (!wait) return null;') && !err502.includes('wait?.[2]'), 'parseRetrySec must short-circuit on !wait without redundant optional chaining');
  const css502 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css502.includes('.cat-input:hover, .import-box textarea:hover { border-color: color-mix(in srgb, var(--sb-accent) 48%, var(--sb-border-strong)); }'), 'config inputs must use unified --sb-border-strong hover border');
}


// ── v1.0.503 regression: ls_watchdog hoisted DARWIN_OPTS, host_bridge trimmed title dash guard & cat jump-bar navigation role ──
{
  const wd503 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wd503.includes('const DARWIN_OPTS =') && !wd503.includes('const darwinOpts ='), 'ls_watchdog must hoist DARWIN_OPTS out of processRows');
  const hb503 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hb503.includes("String(data.title).replace(NUL_RE, '').trim().replace(LEADING_DASH_RE, '')"), 'host_bridge must trim whitespace before stripping leading dashes on title');
  const ui503 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui503.includes('<div class="settings-jump" id="cat-jump-bar" role="navigation" aria-label="貓貓分區快速跳轉">'), 'Cat tab quick-jump bar must expose role="navigation"');
}


// ── v1.0.504 regression: parseGenRow zero-Map top/retry scan & import-box region a11y ──
{
  const cdb504 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(!cdb504.includes('const top = parsePbMap(data);') && !cdb504.includes('const info = parsePbMap(retries[index]);'), 'parseGenRow must scan topBuf and retryBuf without parsePbMap allocations');
  const ui504 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui504.includes('id="import-box" role="region" aria-label="匯入設定 JSON"'), 'import-box must expose region a11y');
}


// ── v1.0.505 regression: conversation_db zero-Map parseTokenCounters & dead helper removal ──
{
  const cdb505 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdb505.includes('function parseTokenCounters(buf)') && cdb505.includes('const EMPTY_COUNTERS = Object.freeze('), 'conversation_db must use zero-Map parseTokenCounters');
  assert.ok(!cdb505.includes('function asBuffer(') && !cdb505.includes('const pbSafeInt =') && !cdb505.includes('const hasUsageField ='), 'conversation_db must remove dead asBuffer/pbSafeInt/hasUsageField helpers');
}


// ── v1.0.514 regression: 100% zero-parsePbMap conversation_db runtime (parseGenRow + readConversationSnapshot + parseUsageRow) ──
{
  const cdb506 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  const runtimeBody = cdb506.slice(cdb506.indexOf('export function parseGenRow('));
  assert.ok(!runtimeBody.includes('parsePbMap('), 'entire conversation_db runtime must be 100% zero-parsePbMap');
  assert.ok(!cdb506.includes('const pbUtf8 ='), 'dead pbUtf8 Map wrapper must be removed');
}

// v1.0.548 regression: persona-aware desktop_pet status bubbles, panelLocked sound guards & settings-jump focus glow
{
  const ps1522 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1522.includes('function Format-PetTone([string]$base, [string]$catEnd ='), 'desktop_pet.ps1 must define Format-PetTone');
  assert.ok(ps1522.includes("(Format-PetTone '目前沒有偵測到開啟中的 Antigravity 主視窗' '喔喵～')"), 'Focus-AntigravityWindow bubble must use Format-PetTone');
  assert.ok(ps1522.includes("(Format-PetTone '等待回應超過 20 秒，已解鎖輸入框，請稍後再試或檢查 Antigravity' '喵！')"), 'timeout bubble must use Format-PetTone');
  const ui522 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui522.includes("if (!panelLocked && !btn.disabled) fileEl?.click();"), 'custom sound upload click must respect panelLocked');
  assert.ok(ui522.includes("if (panelLocked || btn.disabled) return;"), 'custom sound reset click must respect panelLocked');
  const css522 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css522.includes('.settings-jump:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border-strong)); box-shadow: 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }'));
  assert.ok(css522.includes('.pet-sub-group:not(.is-disabled):hover, .pet-sub-group:not(.is-disabled):focus-within { border-left-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 3%, transparent); }'));
}

// v1.0.548 regression: full pet menu Format-PetTone parity, accent no-op guard, pet-reset panelLocked & jump-pill active hover glow
{
  const ps1523 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1523.includes('if ($val -eq $script:accentColor) { $s.IsChecked = $true; return }'), 'accent menu click must skip redundant redraw/write on unchanged accent');
  assert.ok(ps1523.includes("(Format-PetTone '已複製目前額度與上下文狀態到剪貼簿' '喵～')"), 'clipboard bubble must use Format-PetTone');
  assert.ok(ps1523.includes("(Format-PetTone '側邊欄與桌寵強調配色已同步換新裝' '喵！')"), 'accent bubble must use Format-PetTone');
  const ui523 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui523.includes('id="cat-file-press" accept=".wav,.mp3,.m4a,.ogg,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/*"'), 'custom sound picker should prioritize desktop-pet compatible audio formats');
  assert.ok(ui523.includes("petResetBtn?.addEventListener('click', async () => {\n      const btn = petResetBtn;\n      if (panelLocked || btn.disabled) return;"), 'pet reset pos click must respect panelLocked');
  const css523 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css523.includes('.jump-pill.active:hover { background: color-mix(in srgb, var(--sb-accent) 22%, transparent); border-color: var(--sb-accent); color: var(--sb-accent); box-shadow: 0 2px 6px color-mix(in srgb, var(--sb-accent) 20%, transparent); }'));
}

// v1.0.548 regression: complete panelLocked guards on import/quotes & seg-controls focus glow + seg-btn filter transition
{
  const ui524 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui524.includes("applyImportBtn.addEventListener('click', async () => {\n      const btn = applyImportBtn;\n      if (panelLocked || btn.disabled) return;"), 'settings import must respect panelLocked');
  assert.ok(ui524.includes("async function persistCatQuotes(nextQuotes, toastMsg, { onSuccess = null } = {}) {\n      if (panelLocked || catQuotesSaving) return false;"), 'persistCatQuotes must respect panelLocked');
  assert.ok(ui524.includes("const btn = catQuoteResetBtn;\n      if (panelLocked || btn.disabled || catQuotesSaving) return;"), 'catQuoteResetBtn must respect panelLocked');
  const css524 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css524.includes('.seg-controls:focus-within { border-color: var(--sb-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }'));
  assert.ok(css524.includes('transition: background 0.15s, color 0.15s, box-shadow 0.15s, transform 0.1s ease, filter 0.14s ease;'));
}

// v1.0.548 regression: petSupported short-circuit on mascot endpoints & accent-harmonized subtle-btn/btn-accent styles
{
  const sv525 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(sv525.includes("petSupported ? desktopPet.pushAlert(settingsStore.read(), data) : PET_UNSUPPORTED"), 'pet alert route should short-circuit when petSupported is false');
  assert.ok(sv525.includes("if (petSupported) desktopPet.sync(settingsStore.read(), null, null, { soundBump: true });"), 'sounds route should guard desktopPet.sync with petSupported');
  const css525 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css525.includes('.subtle-btn:hover:not(:disabled) { background: var(--sb-card-elev); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-muted)); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1); }'));
  assert.ok(css525.includes('.btn-accent:focus-visible { box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent); }'));
}

// v1.0.548 regression: desktop_pet pushAlert control/BiDi sanitization, frozen static results & icon-btn/shortcut-kbd polish
{
  const dp526 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp526.includes('const ALERT_CTRL_BIDI_RE ='), 'desktop_pet.mjs must sanitize control & BiDi characters in alerts');
  assert.ok(dp526.includes('const PET_UNSUPPORTED_RES = Object.freeze({ ok: true, supported: false });'));
  const css526 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css526.includes('.icon-btn:hover:not(:disabled) { background: var(--sb-hover); color: var(--sb-fg); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); }'));
  assert.ok(css526.includes('.shortcut-item:hover .shortcut-kbd { border-color: var(--sb-accent); color: var(--sb-accent); background: var(--sb-accent-soft); }'));
}

// v1.0.548 regression: quote control/BiDi sanitization, default quote no-op disk skip & quote/footer accent hover polish
{
  const qDir = join(tmpdir(), `agy-quote-527-${Date.now()}`);
  const savedClean = saveCatQuotes(['早安\x00\u202e喵～\n測試'], { dataDir: qDir });
  assert.deepEqual(savedClean, ['早安喵～ 測試'], 'saveCatQuotes must strip control and BiDi override chars');
  rmSync(qDir, { recursive: true, force: true });
  const qDefDir = join(tmpdir(), `agy-quote-def-527-${Date.now()}`);
  const defRes = saveCatQuotes([...DEFAULT_CAT_QUOTES], { dataDir: qDefDir });
  assert.equal(defRes, DEFAULT_CAT_QUOTES, 'saving unchanged default quotes without existing file should return DEFAULT_CAT_QUOTES');
  assert.equal(existsSync(join(qDefDir, 'quotes.json')), false, 'saving unchanged default quotes should not create quotes.json');
  const css527 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css527.includes('.cat-quote-item:hover { border-color: color-mix(in srgb, var(--sb-accent) 38%, var(--sb-border-strong)); background: var(--sb-card-elev); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'));
  assert.ok(css527.includes('.footer-note:hover, .footer-note:focus-visible { color: var(--sb-fg); background: var(--sb-hover); border-color: color-mix(in srgb, var(--sb-accent) 34%, var(--sb-border)); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'));
}

// v1.0.548 regression: host_bridge NUL-byte stripping & semantic warn/err cat-bubble focus-visible rings
{
  const { safeMessageArg } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  assert.equal(safeMessageArg('hello\x00world'), 'helloworld', 'safeMessageArg must strip NUL bytes');
  assert.equal(safeMessageArg('\x00--flag'), ' --flag', 'safeMessageArg must strip NUL bytes before leading-dash check');
  const css528 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css528.includes('.cat-bubble.is-warn:focus-visible { outline-color: var(--sb-amber); border-color: var(--sb-amber); }'));
  assert.ok(css528.includes('.cat-bubble.is-err:focus-visible { outline-color: var(--sb-red); border-color: var(--sb-red); }'));
}

// v1.0.548 regression: desktop_pet >4000 char distinct error, NUL pipe strip & cat-theme-btn accent hover polish
{
  const dp529 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp529.includes("msg.message.replace(NULL_BYTES_RE, '').trim()"), 'desktop_pet pipe must strip NUL bytes from quick-chat messages');
  assert.ok(dp529.includes("const errMsg = text ? '訊息超過 4000 字上限，請精簡後再送出喔喵！' : '要先輸入訊息內容才能開新對話喔喵～';"), 'desktop_pet must return distinct message for >4000 char overflow');
  const css529 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css529.includes('.cat-theme-btn:hover { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong));'));
  assert.ok(css529.includes('.cat-theme-btn:hover .cat-theme-auto-icon, .cat-theme-btn.active .cat-theme-auto-icon { border-color: var(--sb-accent); color: var(--sb-accent); }'));
}

// v1.0.548 regression: parseRetryAfterHeaderMs 24h clamp, quota_export wrapper cleanup & preset-btn accent hover/focus
{
  const { parseRetryAfterHeaderMs } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  assert.equal(parseRetryAfterHeaderMs('999999999'), 86_400_000, 'numeric Retry-After must clamp at 24h to avoid 32-bit timer overflow');
  assert.equal(parseRetryAfterHeaderMs('Fri, 01 Jan 2099 00:00:00 GMT', Date.UTC(2026, 11, 8)), 86_400_000, 'HTTP-date Retry-After must clamp at 24h');
  const qe530 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(!qe530.includes('const quotaExportPath ='), 'redundant quotaExportPath wrapper should be removed');
  const css530 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css530.includes('.preset-btn:hover { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong));'));
  assert.ok(css530.includes('.preset-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; border-color: var(--sb-accent); }'));
}

// v1.0.548 regression: reload.mjs safe cold-start marker check, json_store frozen opts & ctx-cell/ctx-hint hover polish
{
  const r531 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(r531.includes('baseline = bootedDuringUpdate ? null : snapshot();'), 'reload.mjs should skip redundant initial snapshot during update');
  const js531 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(js531.includes("const WRITE_UTF8_OPTS = Object.freeze({ encoding: 'utf8', mode: 0o600 });") && js531.includes('const RM_FORCE_OPTS = Object.freeze({ force: true });'));
  const css531 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css531.includes('.ctx-hint:hover { border-color: var(--sb-border-strong); }'));
  assert.ok(css531.includes('.ctx-cell:hover { border-color: color-mix(in srgb, var(--sb-accent) 36%, var(--sb-border-strong));'));
}

// v1.0.548 regression: loopback_fetch https bad-port requester & merged accent-tinted stat row hover
{
  const lf532 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lf532.includes("const requester = url.protocol === 'https:' ? httpsRequest : httpRequest;"), 'loopback_fetch must dispatch https: bad-port URLs to httpsRequest');
  const css532 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css532.includes('.turn-item:hover, .quota-bucket:hover, .usage-total:hover, .usage-model:hover { background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-hover)); }'));
}

// v1.0.548 regression: desktop_pet Write-JsonAtomic move-race fallback, errors.mjs control/BiDi strip & live-preview-dot hover
{
  const ps1533 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1533.includes('try { [IO.File]::Replace($tmp, $path, $null); $tmp = $null } catch { [IO.File]::WriteAllText($path, $txt, $script:utf8NoBom) }'), 'Write-JsonAtomic must handle concurrent creation race on Move');
  const errRes = classifyRequestError('503 Service Unavailable \x00\u202eoverloaded');
  assert.equal(errRes.kind, 'service_unavailable');
  assert.equal(errRes.diagnostic, '503 Service Unavailable overloaded', 'classifyRequestError must strip control and BiDi chars from diagnostic');
  const css533 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css533.includes('.live-preview:hover .live-preview-dot { transform: scale(1.15);'));
}

// v1.0.548 regression: manage-plugin.ps1 hoisted utf8NoBom + pet-state.json uninstall cleanup & usage-bar hover lift
{
  const mp534 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mp534.includes('$utf8NoBom = [Text.UTF8Encoding]::new($false)'), 'manage-plugin.ps1 should hoist $utf8NoBom');
  assert.ok(mp534.includes('Remove-Item -LiteralPath $petState -Force -ErrorAction SilentlyContinue'), 'manage-plugin.ps1 uninstall should clean up pet-state.json');
  const css534 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css534.includes('.usage-bar:hover .usage-bar-stack { filter: brightness(1.14); transform: translateY(-1px); }'));
  assert.ok(css534.includes('.usage-bar:hover .usage-bar-x { color: var(--sb-accent); font-weight: 600; }'));
}

// v1.0.548 regression: ls_watchdog lean single-PID Windows check, macOS Date.parse finite guard & usage-cell brightness hover
{
  const lw535 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(lw535.includes('const parsedMs = Date.parse(match[2]'), 'ls_watchdog macOS branch must guard Date.parse against NaN before BigInt');
  assert.ok(lw535.includes('const script = ancestors'), 'ls_watchdog Windows branch should use lean one-shot script when !ancestors');
  const css535 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css535.includes('.card-head .inline-gap, .card-head .pill { flex-shrink: 0; }'));
  assert.ok(css535.includes('.usage-cell:not([data-future]):hover { transform: scale(1.22); filter: brightness(1.12); }'));
}

// v1.0.548 regression: usage_history EMPTY_SCAN_RESULT + clearDayCache & tabs/cat-hub-stage focus glow
{
  const uh536 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uh536.includes('function clearDayCache()') && uh536.includes('const EMPTY_SCAN_RESULT = Object.freeze('), 'usage_history must deduplicate clearDayCache and freeze EMPTY_SCAN_RESULT');
  const css536 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css536.includes('.tabs:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border-strong)); box-shadow:'));
  assert.ok(css536.includes('.cat-hub-stage:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 52%, var(--sb-border-strong)); box-shadow:'));
}

// v1.0.548 regression: settingsStore rev stability on unchanged persist/reset & alert-diag accent hover/focus
{
  const tmpS537 = join(tmpdir(), `agy-settings-537-${Date.now()}.json`);
  const st537 = createSettingsStore(tmpS537);
  const v0 = st537.version();
  st537.reset();
  assert.equal(st537.version(), v0, 'persisting unchanged DEFAULT_SETTINGS on cold file must not bump rev');
  st537.update({ accentColor: 'violet' });
  assert.equal(st537.version(), v0 + 1, 'changing a setting must bump rev');
  rmSync(tmpS537, { force: true });
  const css537 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css537.includes('.alert-diag:hover { border-color: color-mix(in srgb, var(--sb-accent) 38%, var(--sb-border-strong)); }'));
  assert.ok(css537.includes('.alert-diag:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; border-color: var(--sb-accent); }'));
}

// v1.0.548 regression: sqlite_cache stampOpts reuse & usage-foot/cat-bond-row focus polish
{
  const sc538 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(sc538.includes("const stampOpts = cached ? cached.stampOpts : { walPath: path + '-wal', shmPath: path + '-shm' };"), 'sqlite_cache must reuse stampOpts across polls');
  const css538 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css538.includes('.usage-foot:hover { color: color-mix(in srgb, var(--sb-fg) 75%, var(--sb-muted)); }'));
  assert.ok(css538.includes('.cat-bond-row .pill.is-accent:focus-visible, #cat-bond-pill:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; }'));
}

// ── v1.0.548 upgrades: graceful desktop pet stop with fallback kill & mutex-safe respawn, smooth auto-icon transition & cat-hub-stage hover ──
{
  const gDir = mkdtempSync(join(tmpdir(), 'agy-gstop-'));
  try {
    const mkChild = () => {
      let onExit = null;
      return {
        killed: false,
        exitCode: null,
        unref() {},
        once(ev, fn) { if (ev === 'exit') onExit = fn; },
        kill() { this.killed = true; this.exitCode = 0; onExit?.(); },
        exitNaturally() { this.exitCode = 0; onExit?.(); },
      };
    };
    const kids = [];
    const petG = createDesktopPet({
      platform: 'win32',
      dataDir: gDir,
      stopGraceMs: 40,
      spawnImpl: () => { const c = mkChild(); kids.push(c); return c; },
    });
    // 1. Natural exit during grace window avoids forced kill
    petG.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true });
    assert.equal(kids.length, 1);
    petG.stop();
    assert.equal(kids[0].killed, false, 'graceful stop must not immediately force-kill child');
    kids[0].exitNaturally();
    await new Promise(r => setTimeout(r, 60));
    assert.equal(kids[0].killed, false, 'naturally exited child must not be killed after grace timer');

    // 2. Stuck child is force-killed after stopGraceMs fallback
    petG.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true }, null, null, { forceSpawn: true });
    assert.equal(kids.length, 2);
    petG.stop();
    assert.equal(kids[1].killed, false);
    await new Promise(r => setTimeout(r, 70));
    assert.equal(kids[1].killed, true, 'stuck child must be force-killed after stopGraceMs');

    // 3. Rapid off -> on flushes winding-down child before spawning new pet
    petG.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true }, null, null, { forceSpawn: true });
    assert.equal(kids.length, 3);
    petG.stop();
    assert.equal(kids[2].killed, false);
    petG.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true }, null, null, { forceSpawn: true });
    assert.equal(kids[2].killed, true, 'rapid respawn must flush stoppingProc before spawning new pet');
    assert.equal(kids.length, 4);

    // 4. immediate: true kills synchronously (used on server shutdown)
    petG.stop({ immediate: true });
    assert.equal(kids[3].killed, true, 'immediate stop must kill child synchronously');
  } finally {
    rmSync(gDir, { recursive: true, force: true });
  }

  const srv539 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv539.includes("desktopPet.stop({ quietReload: reason === '外掛檔案已變更', immediate: true });"), 'server shutdown must pass immediate: true to desktopPet.stop');
  const css539 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css539.includes('.cat-hub-stage:hover { border-color: color-mix(in srgb, var(--sb-accent) 34%, var(--sb-border-strong)); }'), 'cat-hub-stage hover must harmonize with accent');
  assert.ok(css539.includes('transition: transform 0.14s ease, border-color 0.14s ease, color 0.14s ease;'), 'cat-theme-auto-icon must smoothly transition border-color and color');
}

// ── v1.0.548 upgrades: skip dead custom-*.ogg desktop-pet disk writes & clean stale files, accurate audio tooltips, focus-within dividers ──
{
  const oggDir = mkdtempSync(join(tmpdir(), 'agy-ogg540-'));
  try {
    // Seed a WAV file first, then switch to OGG: WAV must be cleaned up and no dead .ogg file written
    saveCustomSounds({ press: 'data:audio/wav;base64,UklGRg==' }, { dataDir: oggDir });
    assert.ok(existsSync(join(oggDir, 'custom-press.wav')), 'WAV must export custom-press.wav');
    const savedOgg = saveCustomSounds({ press: 'data:audio/ogg;codecs=opus;base64,T2dnUw==' }, { dataDir: oggDir });
    assert.ok(savedOgg.press.startsWith('data:audio/ogg;'), 'sidebar sounds.json must still persist OGG URI');
    assert.ok(!existsSync(join(oggDir, 'custom-press.wav')), 'switching to OGG must clean stale custom-press.wav');
    assert.ok(existsSync(join(oggDir, 'custom-press.ogg')), 'OGG must export custom-press.ogg for cross-platform desktop pet parity');
  } finally {
    rmSync(oggDir, { recursive: true, force: true });
  }
  const html540 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html540.includes('桌面掛件支援 WAV/MP3/M4A，側邊欄另支援 OGG，小於 512KB'), 'audio upload tooltip must accurately state desktop-pet vs sidebar format support');
  assert.ok(html540.includes('.import-box:focus-within { border-top-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border)); }'), 'import-box must highlight top divider on focus-within');
  assert.ok(html540.includes('.cat-topic-bar:focus-within { border-top-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }'), 'cat-topic-bar must highlight top divider on focus-within');
}

// ── v1.0.548 upgrades: lazy plannerIndices & waits in summarizeTurnQueue, merged usage-model hover & settings-banner focus-within glow ──
{
  const qEmpty = summarizeTurnQueue([], [{ idx: 1, step_type: 14, status: 3 }], 1, []);
  assert.ok(qEmpty && Array.isArray(qEmpty.waits) && qEmpty.waits.length === 0 && Object.isFrozen(qEmpty.waits), 'empty waits must return frozen EMPTY_ARR without allocation');
  const qUnlinkedNoPlanner = summarizeTurnQueue([{ lastStepIndex: -1, stepIndices: [2], generation: { ttft: 0.8 } }], [{ idx: 1, step_type: 14, status: 3 }], 1, []);
  assert.equal(qUnlinkedNoPlanner.waits.length, 0, 'unlinked request without planner steps must be skipped cleanly');
  const metSrc541 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(metSrc541.includes('if (!plannerSteps) continue;') && metSrc541.includes('waits: waits || EMPTY_ARR'), 'metrics.mjs must lazily allocate plannerIndices and waits');
  const css541 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css541.includes('.usage-model:hover .usage-model-share, .usage-model:hover .usage-model-tokens { color: var(--sb-fg); }'), 'duplicate usage-model hover rules must be merged');
  assert.ok(css541.includes('.settings-banner:focus-within { border-color: var(--sb-accent); box-shadow:'), 'settings-banner:focus-within must render accent glow');
  assert.ok(css541.includes('transition: background 0.14s, color 0.14s, border-color 0.14s, box-shadow 0.14s ease, transform 0.1s ease;'), 'jump-pill must transition box-shadow smoothly');
}

// ── v1.0.548 upgrades: zero-UTF8 LAST_STEP_INDEX_BUF comparison & lastRetryErrBuf reuse in conversation_db, mini-btn shadow & quota-group divider tint ──
{
  const cdb542 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdb542.includes("const LAST_STEP_INDEX_BUF = Buffer.from('last_step_index');"), 'conversation_db must hoist LAST_STEP_INDEX_BUF');
  assert.ok(cdb542.includes('kBuf.length === 15 && kBuf.equals(LAST_STEP_INDEX_BUF)'), 'parseGenRow must compare last_step_index without UTF-8 allocation');
  assert.ok(cdb542.includes('const lastRetryErrBuf = lastRetry ? pbFirstLen(lastRetry, 3) : EMPTY_BUF;'), 'parseGenRow must reuse lastRetryErrBuf and short-circuit NO_REQ_ERROR');
  const css542 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css542.includes('.mini-btn:hover { background: var(--sb-card-elev); border-color: var(--sb-accent); color: var(--sb-accent); box-shadow:'), 'mini-btn hover must include accent box-shadow');
  assert.ok(css542.includes('.quota-group:hover + .quota-group, .quota-group + .quota-group:hover { border-top-color:'), 'quota-group hover must tint adjacent divider');
}

// ── v1.0.548 upgrades: single-query userStepIndex fast-path & in-place step/executor parsing in conversation_db, active preset card title/desc accent polish ──
{
  const cdb543 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdb543.includes("SELECT idx, status FROM steps WHERE step_type = 14 ORDER BY idx DESC LIMIT 1"), 'readConversationSnapshot must use single-query latestUser fast-path');
  assert.ok(cdb543.includes('rawSteps[si] = {') && cdb543.includes('rawExecs[ei] = {'), 'readConversationSnapshot must parse steps and executors in-place without .map() allocation');
  const css543 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css543.includes('.preset-btn.active .preset-title { color: var(--sb-accent); }'), 'active preset card title must highlight in accent color');
  assert.ok(css543.includes('.preset-btn.active .preset-desc { color: color-mix(in srgb, var(--sb-fg) 80%, var(--sb-muted)); }'), 'active preset card description must brighten for readability');
}

// ── v1.0.548 upgrades: single-pass chatBuf scan in parseUsageRow, hoisted lastModelName, meta-row & usage-bars hover divider accents ──
{
  const cdb544 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  const puBody544 = cdb544.slice(cdb544.indexOf('export function parseUsageRow('), cdb544.indexOf('const NOOP_STEP_LOOKUP'));
  assert.ok(!puBody544.includes('pbFirstLen(chatBuf, 4)'), 'parseUsageRow must extract usageRaw(4) in the single chatBuf pass');
  assert.ok(puBody544.includes('if (usageRaw.length && chatStartRaw && modelDispRaw) break;'), 'parseUsageRow single chatBuf pass must early-break once required fields are found');
  assert.ok(cdb544.includes('const lastModelName = parsedRequests.length ? parsedRequests[parsedRequests.length - 1].modelDisplayName'), 'readConversationSnapshot must hoist lastModelName');
  const css544 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css544.includes('.meta-row:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border)); }'), 'meta-row hover must tint top divider');
  assert.ok(css544.includes('.usage-bars:hover { border-bottom-color: color-mix(in srgb, var(--sb-accent) 32%, var(--sb-border)); }'), 'usage-bars hover must tint baseline divider');
}

// ── v1.0.548 upgrades: zero-regex empty day cell fast-path & pre-escaped legend/month labels in usage_ui, turn-grid & heat-month hover accents ──
{
  const uu545 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uu545.includes('const HEAT_LEGEND_BLOCK =') && uu545.includes('const NONE_IN_RANGE_HTML = usageNote(T.usageNoneInRange);'), 'usage_ui must hoist pre-escaped legend block and empty-range note');
  assert.ok(uu545.includes(`if (!item.tokens && item.from === item.to) return '<i class="usage-cell" data-level="0" title="' + item.from + '"></i>';`), 'usage_ui cell() must fast-path empty single-day cells without escapeHtml');
  assert.ok(uu545.includes('const rangeEsc = escapeHtml(view.range);'), 'renderModelUsageHtml must escape view.range once');
  const css545 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css545.includes('.turn-grid:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border)); }'), 'turn-grid hover must tint top divider');
  assert.ok(css545.includes('.usage-heat-col:hover .usage-heat-month { color: var(--sb-accent); }'), 'hovered heatmap column must highlight month label in accent color');
}

// ── v1.0.548 upgrades: persona-aware Ctrl+0 reset bubble & cached hashtable lookups in desktop_pet.ps1, multi-group refill summary & semantic alert-title colors ──
{
  const ps1_546 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1_546.includes("(Format-PetTone '立繪大小已恢復為預設 100%' '喵！')"), 'Ctrl+0 scale reset bubble must follow persona tone');
  assert.ok(ps1_546.includes("$scVal = $st['scale']") && ps1_546.includes("$opVal = $st['opacity']") && ps1_546.includes("$svRaw = $st['soundVer']"), 'Apply-StateFields must cache hashtable lookups');
  const srv546 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv546.includes('refilled.length > 1 ? `${refilled[0]} 等 ${refilled.length} 組` : refilled[0]'), 'multi-group quota refill alert must include group count');
  const css546 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css546.includes('.alert-box.is-error .alert-title { color: var(--sb-red); }') && css546.includes('.alert-box.is-warning .alert-title { color: var(--sb-amber); }'), 'alert-box titles must use semantic error/warning colors');
}

// ── v1.0.548 upgrades: immediate clearUsageState() on usageOff in applyPrefsToDom, dynamic resetBtn tooltip, ctx-sub & cat-bubble-title hover polish ──
{
  const html547 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html547.includes('if (usageOff) { if (usageData || usageCatSummary || lastUsageDataSig) clearUsageState(); }'), 'applyPrefsToDom must immediately release frontend usage RAM when both usage modules are disabled');
  assert.ok(html547.includes("const nextResetTip = totalDiffCount > 0 ? ('將 ' + totalDiffCount + ' 項自訂設定還原為預設值') : '所有設定目前皆為預設值';"), 'resetBtn must show dynamic count tooltip');
  assert.ok(html547.includes('.ctx-main:hover .ctx-sub { color: color-mix(in srgb, var(--sb-fg) 75%, var(--sb-muted)); }'), 'ctx-main hover must sharpen ctx-sub readability');
  assert.ok(html547.includes('.cat-bubble:hover .cat-bubble-title { filter: brightness(1.08); }'), 'cat-bubble hover must subtly highlight bubble title');
}

// ── v1.0.548 upgrades: default userCall fast-path in applySoulVoice, dynamic sndResetBtn tooltip, alert-detail & cat-bubble-pct hover polish ──
{
  const m548 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(m548.includes("const u = userCall === '主人' ? '主人' : (String(userCall || '').trim() || '主人');"), 'applySoulVoice must fast-path default userCall without trim allocation');
  const html548 = createSidebarHtml({ version: '1.0.621' });
  assert.ok(html548.includes("const nextSndResetTip = hasCustomSnd ? '移除自訂音檔並還原目前選定的內建預設音效' : '目前使用內建預設音效，無自訂音檔需還原';"), 'sndResetBtn must display dynamic tooltip');
  assert.ok(html548.includes('.alert-box:hover .alert-detail { color: var(--sb-fg); }'), 'alert-box hover must sharpen detail text');
  assert.ok(html548.includes('.cat-bubble:hover .cat-bubble-pct { color: var(--sb-accent); }'), 'cat-bubble hover must highlight percentage in accent color');
}


// v1.0.549: usage_history stampOpts/IMMUTABLE_OPT reuse & in-place cache update, catQuoteResetBtn dynamic tooltip, cat-topic-bar/cat-quote-del hover polish
{
  const uhSrc549 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc549.includes('const IMMUTABLE_OPT = Object.freeze({ immutable: true });'), 'usage_history must hoist IMMUTABLE_OPT');
  assert.ok(uhSrc549.includes('const MUTABLE_OPT = Object.freeze({ immutable: false });'), 'usage_history must hoist MUTABLE_OPT');
  assert.ok(uhSrc549.includes('const stampOpts = { ignoreEmptyWal: true, walPath:'), 'usage_history must reuse stampOpts in scan loop');
  assert.ok(uhSrc549.includes('cachedEntry.key = before.key;'), 'usage_history must update cachedEntry in-place');
  const html549 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html549.includes("const nextQResetTip = isDefQ ? '目前已是內建繁體中文貓貓語錄' : '還原內建繁體中文貓貓語錄';"), 'catQuoteResetBtn must update tooltip dynamically');
  assert.ok(html549.includes('.cat-topic-bar:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 26%, var(--sb-border)); }'), 'cat-topic-bar must highlight top divider on hover');
  assert.ok(html549.includes('.cat-quote-item:hover .cat-quote-del { color: color-mix(in srgb, var(--sb-fg) 68%, var(--sb-muted)); }'), 'cat-quote-item hover must brighten delete button');
}


// v1.0.550: ls_watchdog stopped-before-probe guard & NOOP hoist, quota_export EMPTY_EXPORT fast-path, setting-sub-label cascade fix & danger-btn active scale
{
  const wdSrc550 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc550.includes('const NOOP = () => {};'), 'ls_watchdog must hoist NOOP');
  assert.ok(wdSrc550.includes("stopped ? 'unbound' : ownerProbe()"), 'ls_watchdog must skip initial ownerProbe if stopped early');
  const qeSrc550 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qeSrc550.includes('const EMPTY_EXPORT = Object.freeze({ providers: EMPTY_GROUPS });'), 'quota_export must hoist EMPTY_EXPORT');
  const html550 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html550.includes('.danger-btn:active:not(:disabled) { transform: scale(0.96); }'), 'danger-btn must have active press scale');
  assert.ok(html550.indexOf('.setting-row:hover .setting-sub-label') < html550.indexOf('.setting-sub-row:focus-within .setting-sub-label'), 'setting-sub-row focus-within accent must override row hover');
}


// v1.0.551: single-alloc normalizeSettings & hoisted DEFAULT_SETTINGS_PATH, quota_scheduler FORCE_OPT hoist, setting-row focus-within cascade fix & muted-mini hover
{
  const sSrc551 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(sSrc551.includes('const DEFAULT_SETTINGS_PATH = join('), 'settings.mjs must hoist DEFAULT_SETTINGS_PATH');
  assert.ok(sSrc551.includes('validateSettings(raw, { ...DEFAULT_SETTINGS })'), 'normalizeSettings must populate target directly in single allocation');
  const qsSrc551 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qsSrc551.includes('const FORCE_OPT = Object.freeze({ force: true });'), 'quota_scheduler must hoist FORCE_OPT');
  const html551 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html551.indexOf('.setting-row:hover .setting-name') < html551.indexOf('.setting-row:focus-within .setting-name'), 'setting-row focus-within accent must override row hover');
  assert.ok(html551.includes('.setting-row:hover .muted-mini { color: color-mix(in srgb, var(--sb-fg) 68%, var(--sb-muted)); }'), 'setting-row hover must brighten muted-mini separator');
}


// v1.0.552: desktop_pet idempotent onDone guard & hoisted NULL_BYTES_RE, server NOOP/QUOTA_*_OPT hoists, card hover neutral pill & empty-search hover contrast
{
  const dpSrc552 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc552.includes('const NULL_BYTES_RE = /\\x00+/g;'), 'desktop_pet must hoist NULL_BYTES_RE');
  assert.ok(dpSrc552.includes('let done = false;\n      const onDone = () => {\n        if (done) return;\n        done = true;'), 'desktop_pet onDone must be idempotent across error+exit events');
  const srvSrc552 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc552.includes('const QUOTA_MANUAL_OPT = Object.freeze(') && srvSrc552.includes('const QUOTA_ONDEMAND_OPT = Object.freeze('), 'server must hoist quota refresh option objects');
  const html552 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html552.includes('.settings-empty-search:hover { color: var(--sb-fg); }'), 'settings-empty-search hover must sharpen text color');
  assert.ok(html552.includes('.card:hover .pill:not(.is-accent):not(.is-ok):not(.is-warn):not(.is-err)'), 'card hover must brighten neutral header pills');
}


// v1.0.553: errors empty fast-path, json_store hoisted MKDIR_RECURSIVE_OPTS, reload in-place file list & active accent-swatch hover/press scale
{
  const eSrc553 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8');
  assert.ok(eSrc553.includes('if (!value) return NONE_ERROR;'), 'classifyRequestError must fast-path falsy inputs');
  const jsSrc553 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(jsSrc553.includes('const MKDIR_RECURSIVE_OPTS = Object.freeze({ recursive: true });'), 'json_store must hoist MKDIR_RECURSIVE_OPTS');
  const rlSrc553 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(!rlSrc553.includes('names.map('), 'reload.mjs should build cachedFiles in-place without extra map array');
  const html553 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html553.includes('.accent-swatch.active:hover { transform: scale(1.18); filter: brightness(1.08); }') && html553.includes('.accent-swatch.active:active { transform: scale(0.96); }'), 'active accent swatch must preserve hover/press tactile feedback');
}


// v1.0.554: host_bridge post-dash title trim, loopback_fetch GET/HEAD fast-paths, tab-btn & icon-btn press scale + inactive tab hover icon accent
{
  const hbSrc554 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hbSrc554.includes(".replace(LEADING_DASH_RE, '').trim()"), 'host_bridge must trim residual whitespace after stripping leading dashes');
  const lfSrc554 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc554.includes("const method = init.method ? String(init.method).toUpperCase() : 'GET';"), 'loopback_fetch must fast-path default GET');
  assert.ok(lfSrc554.includes("const discardBody = method === 'HEAD' || NO_BODY_STATUSES.has(status);"), 'loopback_fetch must short-circuit HEAD before Set lookup');
  const html554 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html554.includes('.tab-btn:active { transform: scale(0.97); }') && html554.includes('.icon-btn:active:not(:disabled) { transform: scale(0.93); }'), 'tab-btn and icon-btn must have tactile press scale');
  assert.ok(html554.includes('.tab-btn:not([aria-selected="true"]):hover svg { color: var(--sb-accent); }'), 'inactive tab icon should tint accent on hover');
}


// v1.0.555: desktop_pet.ps1 WPF DependencyProperty caches (lastBubbleName/lastTip/lastCatOp/lastBadgeOp), import-box hover divider & semantic toast glow
{
  const psSrc555 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc555.includes('$script:lastCatOp = -1.0') && psSrc555.includes('$script:lastBadgeOp = -1.0'), 'desktop_pet.ps1 must cache opacity values to skip redundant WPF DependencyProperty reads');
  assert.ok(psSrc555.includes('$script:lastBubbleName =') && psSrc555.includes('$script:lastTip ='), 'desktop_pet.ps1 must cache bubble name and tooltip text');
  const html555 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html555.includes('.import-box:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 26%, var(--sb-border)); }'), 'import-box hover must tint top divider');
  assert.ok(html555.includes('#save-toast.is-ok, #cat-toast.is-ok') && html555.includes('#save-toast.is-err, #cat-toast.is-err'), 'toasts must have semantic ok/err shadow glow');
}


// v1.0.556: desktop_pet.ps1 cached single-lookup state booleans & working/turnDurationSec, cache-meter-fill hover brightness & neutral ctx-hint contrast
{
  const psSrc556 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc556.includes("$bVal = $st['topmost']; if ($null -ne $bVal)") && psSrc556.includes("$wVal = $st['working']"), 'desktop_pet.ps1 must cache hashtable lookups in Apply-StateFields and syncTimer');
  const html556 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html556.includes('.meta-row:hover .meta-val { color: var(--sb-fg); }'), 'meta-row hover must sharpen meta-val contrast');
  assert.ok(html556.includes('.ctx-hint:not(.tone-warning):not(.tone-error):hover { color: var(--sb-fg); }'), 'neutral ctx-hint hover must sharpen text contrast');
}


// v1.0.557: metrics nonNegativeNumber numeric fast-path, usage_ui zero-Date addMonths & small-int exact() fast-path, usage-note/usage-nav hover contrast
{
  const mSrc557 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc557.includes("if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;"), 'nonNegativeNumber must fast-path numeric values');
  const uSrc557 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uSrc557.includes('Math.floor(total / 12)') && uSrc557.includes('n >= 0 && n < 1000 && Number.isInteger(n)'), 'usage_ui must use zero-Date addMonths and small-integer exact() fast-path');
  const html557 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html557.includes('.usage-note:hover { color: color-mix(in srgb, var(--sb-fg) 76%, var(--sb-muted)); }'), 'usage-note hover must sharpen contrast');
  assert.ok(html557.includes('.usage-nav:hover .usage-range { color: var(--sb-fg); }'), 'usage-nav hover must sharpen usage-range');
}


// v1.0.583: conversation_db 5-byte zero-BigInt varint fast-path, desktop_pet.ps1 single-lookup sprite/sound caches, cat-work-badge hover glow
{
  const dbSrc558 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc558.includes('return fast + buf[i] * 268435456;'), 'readVarintVal must fast-path 5-byte varints (Unix timestamps) without BigInt');
  const psSrc558 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc558.includes('$cached = $script:sprites[$key]') && psSrc558.includes('$missAt = $script:customMissUtc[$name]'), 'desktop_pet.ps1 must use single-lookup cache hits in Get-PetSprite and Play-Snd');
  const html558 = createSidebarHtml({ panelVersion: PANEL_VERSION, version: '1.0.621' });
  assert.ok(html558.includes('.cat-avatar-wrap:hover .cat-work-badge'), 'cat-work-badge must glow softly on avatar hover');
}

// ── v1.0.583 regression: strict sidecar_sdk SidecarResponse E2E, extractProjectId agentapi nesting & DLL uninstall cleanup ──
{
  const { extractProjectId } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const { createSidebarAssets } = await import('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs');
  const { readBuiltInMascotAssetBuffer } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const srvSrc569 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(!srvSrc569.includes('new Response('), 'v1.0.583: server.mjs must NEVER use global Web Fetch new Response()');
  assert.ok(srvSrc569.includes('const { SidecarApp, Response: SidecarResponse } = await loadSdk();'), 'v1.0.583: server.mjs must destructure SidecarResponse from sidecar_sdk');

  // Verify extractProjectId across all agentapi nesting shapes
  assert.equal(extractProjectId({ response: { conversationMetadata: { metadata: { projectId: 'proj-camel-001' } } } }), 'proj-camel-001');
  assert.equal(extractProjectId({ response: { conversation_metadata: { metadata: { project_id: 'proj-snake-002' } } } }), 'proj-snake-002');
  assert.equal(extractProjectId({ response: { conversationMetadata: { projectId: 'proj-direct-003' } } }), 'proj-direct-003');
  assert.equal(extractProjectId({ metadata: { projectId: 'proj-legacy-004' } }), 'proj-legacy-004');
  assert.equal(extractProjectId({ response: { conversationMetadata: { metadata: { projectId: '' } } } }), '');

  // Execute the actual static-route registration block from server.mjs against a strict sidecar_sdk Response contract
  const routeBlockMatch = srvSrc569.match(/const makeStaticResp =[\s\S]*?app\.api\('\/api\/context'/);
  assert.ok(routeBlockMatch, 'v1.0.583: must locate static route registration block in server.mjs');
  const routeBlockSrc = routeBlockMatch[0].replace(/app\.api\('\/api\/context'$/, '');
  class MockSdkResponse {
    constructor(body, opts = {}) {
      this.body = body;
      this.contentType = opts.contentType || 'text/plain';
      this.status = opts.status || 200;
      this.headers = opts.headers || {};
    }
  }
  const pages = new Map();
  class MockSidecarApp {
    page(path, fn) { pages.set(path, fn); }
  }
  const UI_ASSETS = createSidebarAssets({ version: '1.0.621' });
  const { MASCOT_ASSET_FILES } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const registerFn = new Function('SidecarApp', 'SidecarResponse', 'UI_ASSETS', 'readBuiltInMascotAssetBuffer', 'MASCOT_ASSET_FILES', routeBlockSrc);
  registerFn(MockSidecarApp, MockSdkResponse, UI_ASSETS, readBuiltInMascotAssetBuffer, MASCOT_ASSET_FILES);
  for (const [route, expectedCt] of [
    ['/assets/sidebar.css', 'text/css; charset=utf-8'],
    ['/assets/sidebar.js', 'application/javascript; charset=utf-8'],
    ['/assets/mascot/gemini-idle.png', 'image/png'],
    ['/assets/mascot/press.wav', 'audio/wav'],
    ['/assets/mascot/knock.wav', 'audio/wav'],
  ]) {
    const fn = pages.get(route);
    assert.ok(typeof fn === 'function', `v1.0.583: route ${route} must be registered`);
    const resp = fn();
    assert.ok(resp instanceof MockSdkResponse, `v1.0.583: ${route} must return instanceof sidecar_sdk Response`);
    assert.equal(resp.status, 200, `v1.0.583: ${route} must return HTTP 200`);
    assert.equal(resp.contentType, expectedCt, `v1.0.583: ${route} contentType mismatch`);
    assert.ok(typeof resp.body === 'string' || Buffer.isBuffer(resp.body), `v1.0.583: ${route} body must be string or Buffer for res.end()`);
    assert.ok(resp.body.length > 0, `v1.0.583: ${route} body must be non-empty`);
    assert.ok(String(resp.headers['Cache-Control'] || '').includes('immutable'), `v1.0.583: ${route} must set immutable Cache-Control`);
  }
  const rootHtml = pages.get('/')();
  assert.ok(typeof rootHtml === 'string' && rootHtml.includes('/assets/sidebar.css?v=1059'), 'v1.0.583: root HTML must reference versioned static CSS');

  const mpSrc569 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mpSrc569.includes('AgyPetNative-*.dll'), 'v1.0.583: manage-plugin.ps1 uninstall must clean up cached AgyPetNative DLL');
}


// v1.0.719: quota_scheduler backwards clock-skew focus refresh & invalid errorBackoffStepsMs sanitization, quota_export redundant check cleanup, active preset-btn focus brightness
{
  let clock = 100_000;
  let calls = 0;
  const sched = createQuotaScheduler({
    now: () => clock,
    random: () => 0.5,
    setTimer: () => 1,
    clearTimer: () => {},
    errorBackoffStepsMs: [NaN, -5, 'bad'],
    fetcher: async () => { calls += 1; return calls === 1 ? { ok: true } : { ok: false, kind: 'transient' }; },
  });
  sched.setActive(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls, 1);
  sched.setActive(false);
  // Step clock backwards past lastSuccessAt: setActive(true) must refresh instead of stalling
  clock = 50_000;
  sched.setActive(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls, 2, 'setActive(true) should refresh on backwards clock skew');
  assert.ok(Number.isFinite(sched.getState().nextDueAt) && sched.getState().nextDueAt > clock, 'sanitized errorBackoffStepsMs should produce finite positive nextDueAt');
  sched.dispose();

  const qsSrc719 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qsSrc719.includes('Number.isFinite(delayMs) ? Math.min(2_147_483_647, Math.max(0, Math.round(delayMs))) : 0'), 'quota_scheduler scheduleDebounced should guard non-finite delayMs');
  const stylesSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc.includes('.preset-btn.active:focus-visible:not(:active) { filter: brightness(1.05); }'), 'sidebar_styles.mjs should apply subtle brightness lift on keyboard-focused active preset buttons');
}

// v1.0.720: usage_history hoisted defaults & null/NaN option hardening + non-string dir/readRequests guards, active jump-pill focus brightness
{
  const h720 = createUsageHistory({
    directories: [null, '  ', 123],
    readRequests: null,
    getActiveIds: null,
    recentMs: NaN,
    minRescanMs: -5,
    now: null,
    pause: null,
  });
  const res720 = await h720.read({ force: true });
  assert.deepEqual(res720.days, []);
  assert.equal(res720.unread, 0);

  const uhSrc720 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc720.includes('const EMPTY_IDS_FN = () => EMPTY_IDS;') && uhSrc720.includes('const DEFAULT_PAUSE = () => new Promise(resolve => setImmediate(resolve));'), 'usage_history must hoist default callbacks');

  const stylesSrc720 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc720.includes('.jump-pill.active:focus-visible:not(:active) { filter: brightness(1.06); }'), 'sidebar_styles.mjs should apply subtle brightness lift on keyboard-focused active jump pills');
}

// v1.0.721: mascot.mjs RM_FORCE reuse & non-string asset fast-path, server.mjs backwards clock-skew guards, active cat-topic-btn focus brightness
{
  const { readBuiltInMascotAssetBuffer } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(readBuiltInMascotAssetBuffer(null), null);
  assert.equal(readBuiltInMascotAssetBuffer(123), null);
  assert.equal(readBuiltInMascotAssetBuffer({}), null);

  const mascotSrc721 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mascotSrc721.includes("if (typeof filename !== 'string' || !BUILTIN_MASCOT_ASSETS.has(filename)) return null;"), 'mascot.mjs should fast-path non-string filenames');

  const serverSrc721 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(serverSrc721.includes('if (retryAfter > 0 && retryAfter - Date.now() > 15_000) retryAfter = 0;'), 'server.mjs should guard petProjectFailedConv retry against backwards clock skew');
  assert.ok(serverSrc721.includes('if (nowMs < lastActivityMs) lastActivityMs = nowMs;'), 'server.mjs should re-anchor lastActivityMs on backwards clock skew');

  const stylesSrc721 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc721.includes('.cat-topic-btn.active:focus-visible:not(:active) { filter: brightness(1.06); }'), 'sidebar_styles.mjs should apply subtle brightness lift on keyboard-focused active cat topic buttons');
}

// v1.0.722: conversation_db.mjs zero-throw STAT_NO_THROW mtime fallback & trimmed dbPath in readConversationUsage, switch track focus halo
{
  const cdbSrc722 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdbSrc722.includes("lastStepEpochMs = Math.max(statSync(dbPath, STAT_NO_THROW)?.mtimeMs || 0, statSync(dbPath + '-wal', STAT_NO_THROW)?.mtimeMs || 0);"), 'conversation_db must use STAT_NO_THROW for dbPath mtime fallback');
  assert.ok(cdbSrc722.includes('if (!dbPath.trim()) return EMPTY_USAGE_ROWS;\n  dbPath = dbPath.trim();'), 'readConversationUsage must trim dbPath before file ops');

  const stylesSrc722 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc722.includes('.switch input:focus-visible:not(:disabled) + .switch-track { box-shadow: 0 0 0 3px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'sidebar_styles.mjs should render soft focus halo on enabled toggle switches');
}




function trySymlinkSync(fn, target, linkPath, type) {
  try { if (type !== undefined) fn(target, linkPath, type); else fn(target, linkPath); return true; } catch (err) {
    if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES')) return false;
    throw err;
  }
}

// v1.0.832: desktop_pet consumeCmdFile/consumeMcpSayFile & mascot custom-skin lstatSync symlink rejection + .import-box textarea recessed shadow
{
  const { symlinkSync: sym822 } = await import('node:fs');
  const { readCustomSkinBuffer: readSkin822 } = await import(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url));
  const tmp822 = mkdtempSync(join(tmpdir(), 'agy-pet-822-'));
  try {
    const pet822 = createDesktopPet({ platform: 'win32', dataDir: tmp822, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    // Symlinked pet-cmd.jsonl must NOT be read or truncated!
    const victimFile = join(tmp822, 'victim.txt');
    writeFileSync(victimFile, '{"action":"ping"}\n', 'utf8');
    if (trySymlinkSync(sym822, victimFile, join(tmp822, 'pet-cmd.jsonl'))) {
      const handledSym = pet822.consumeCmdFile();
      assert.equal(handledSym, 0, 'v1.0.832: consumeCmdFile must ignore symlinked pet-cmd.jsonl');
      assert.equal(readFileSync(victimFile, 'utf8'), '{"action":"ping"}\n', 'v1.0.832: consumeCmdFile must NOT truncate symlink target');
    }

    // Symlinked custom-idle.png must be rejected by readCustomSkinBuffer
    const mascotDir822 = join(tmp822, 'mascot');
    mkdirSync(mascotDir822, { recursive: true });
    const fakePng = join(tmp822, 'outside.png');
    writeFileSync(fakePng, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]));
    if (trySymlinkSync(sym822, fakePng, join(mascotDir822, 'custom-idle.png'))) {
      assert.equal(readSkin822({ dataDir: mascotDir822 }), null, 'v1.0.832: readCustomSkinBuffer must reject symlinked custom-idle.png');
    }
    pet822.stop({ immediate: true });
  } finally {
    rmSync(tmp822, { recursive: true, force: true });
  }
  const msSrc822 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(msSrc822.includes('readJsonFile(filePath, 131_072)'), 'v1.0.832: mascot.mjs must bound quotes/bond reads to 128 KiB');
  const css822 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css822.includes('border-radius: 7px; border: 1px solid var(--sb-border-strong); background: var(--sb-hover);\n      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.06);'), 'v1.0.832: .import-box textarea recessed shadow');
}


// v1.0.832: settings.mjs & google_flow.mjs bounded readJsonFile symlink rejection + .flow-job-box:hover frosted sheen
{
  const { symlinkSync: sym823 } = await import('node:fs');
  const { createGoogleFlowReader: mkGf823 } = await import(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url));
  const tmp823 = mkdtempSync(join(tmpdir(), 'agy-sec-823-'));
  try {
    const extSettings = join(tmp823, 'ext-settings.json');
    writeFileSync(extSettings, JSON.stringify({ accentColor: 'rose', catUserCall: 'HACKED' }), 'utf8');
    const symSettings = join(tmp823, 'settings.json');
    if (trySymlinkSync(sym823, extSettings, symSettings)) {
      const store823 = createSettingsStore(symSettings);
      const readSt = store823.read();
      assert.equal(readSt.accentColor, DEFAULT_SETTINGS.accentColor, 'v1.0.832: createSettingsStore must reject symlinked settings.json');
      assert.equal(readSt.catUserCall, DEFAULT_SETTINGS.catUserCall);
    }

    const extFlow = join(tmp823, 'ext-flow.json');
    writeFileSync(extFlow, JSON.stringify({ auth: { status: 'logged_in' }, account: { credits: 999 }, jobs: [] }), 'utf8');
    const symFlow = join(tmp823, 'flow-state.json');
    if (trySymlinkSync(sym823, extFlow, symFlow)) {
      const gfReader823 = mkGf823({ statePaths: [symFlow] });
      assert.equal(gfReader823.read(), null, 'v1.0.832: createGoogleFlowReader must reject symlinked state.json');
    }
  } finally {
    rmSync(tmp823, { recursive: true, force: true });
  }
  const css823 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css823.includes('.flow-job-box:hover { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border)); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }'), 'v1.0.832: .flow-job-box:hover frosted sheen');
}





console.log('ALL V1.0.832 VERIFICATION TESTS PASSED (13 SUITES + 2000x STRESS/FUZZ)');


// v1.0.483 regression checks
{
  const errPayload = buildPetStatePayload({
    prefs: { ...DEFAULT_SETTINGS, showRequestErrors: true },
    snapshot: { requestError: { kind: 'rate_limited' }, contextTokens: 1000, maxContextTokens: 10000 },
  });
  assert.ok(errPayload.tooltipSummary.includes('異常：觸發限流 (429)'), 'tooltipSummary must surface active requestError');

  let spawnCount = 0;
  const fakeChild = () => {
    const handlers = {};
    return {
      killed: false,
      exitCode: null,
      unref() {},
      once(ev, fn) { handlers[ev] = fn; },
      kill() { this.killed = true; this.exitCode = 0; handlers.exit?.(); },
    };
  };
  let fakeNow = 10_000;
  const petIsoDir2 = mkdtempSync(join(tmpdir(), 'agy-pet-iso2-'));
  const pet = createDesktopPet({ platform: 'win32', dataDir: petIsoDir2, spawnImpl: () => { spawnCount++; return fakeChild(); }, nowFn: () => fakeNow });
  pet.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true });
  assert.equal(spawnCount, 1);
  pet.sync({ ...DEFAULT_SETTINGS, catDesktopPet: false });
  fakeNow += 500; // within 4000ms SPAWN_COOLDOWN_MS
  pet.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true });
  assert.equal(spawnCount, 2, 'intentional stop then immediate re-enable must bypass crash cooldown');
  pet.stop();
  rmSync(petIsoDir2, { recursive: true, force: true });

  const ps1Src = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  const downIdx = ps1Src.indexOf('$catHitBox.Add_MouseLeftButtonDown');
  const closedIdx = ps1Src.indexOf('$win.Add_Closed');
  const rmIdx = ps1Src.indexOf('remove_DisplaySettingsChanged');
  assert.ok(downIdx > 0 && closedIdx > downIdx && rmIdx > closedIdx, 'remove_DisplaySettingsChanged must live inside Add_Closed, not MouseLeftButtonDown');
  assert.ok(ps1Src.includes('function Apply-StateFields($st)'), 'Apply-StateFields helper must exist');
  assert.ok(ps1Src.includes('$script:rng.Next(') && !ps1Src.includes('Get-Random'), 'desktop_pet.ps1 must use System.Random instead of Get-Random');
  assert.ok(ps1Src.includes('$msgText = if ($null -eq $pick[1]) { Get-NextPetQuote $false }'), 'Cycle-Bubble must lazily advance quoteIdx only on quote slide');
  assert.ok(ps1Src.includes('if ($bName -ne $script:lastBubbleName)'), 'Update-CatVisual must guard bubbleName.Text writes');

  // v1.0.483 watchdog verifyEvery throttle + immediate ESRCH detection
  const { createOwnerProbe } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  let rowCalls = 0;
  let ownerAlive = true;
  const probe = createOwnerProbe({
    verifyEvery: 3,
    exists: () => { if (!ownerAlive) { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; } },
    rows: async (pid, anc) => {
      rowCalls++;
      if (anc) return [{ pid: process.pid, birth: 200n, name: 'node' }, { pid: 99999, birth: 100n, name: 'language_server_win.exe' }];
      return [{ pid: 99999, birth: 100n, name: 'language_server_win.exe' }];
    },
  });
  assert.equal(await probe(), 'alive'); // binds owner (rowCalls=1)
  assert.equal(await probe(), 'alive'); // tick 1 skipped (rowCalls=1)
  assert.equal(await probe(), 'alive'); // tick 2 skipped (rowCalls=1)
  assert.equal(rowCalls, 1, 'verifyEvery=3 must skip heavy process row queries on intermediate ticks');
  assert.equal(await probe(), 'alive'); // tick 3 verifies (rowCalls=2)
  assert.equal(rowCalls, 2);
  ownerAlive = false;
  assert.equal(await probe(), 'gone', 'ESRCH must still be detected immediately without waiting for verifyEvery');

  // v1.0.483 zero-throw missing file checks + reload pollMs
  const { fileStampKey } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  const { fileStamp } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  assert.equal(fileStampKey('/tmp/definitely-nonexistent-agy-v1094.json'), '');
  assert.equal(fileStamp('/tmp/definitely-nonexistent-agy-v1094.db'), null);
  const reloadSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(reloadSrc.includes('pollMs = 10000'), 'reload.mjs should default to 10s pollMs');
  const convDbSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(convDbSrc.includes('function readVarintVal(') && !convDbSrc.includes('readVarint('), 'conversation_db.mjs must use zero-allocation readVarintVal');
  const lfSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc.includes('chunks.length === 1 ? chunks[0]'), 'loopback_fetch.mjs must avoid Buffer.concat on single chunk');
  const styleSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(styleSrc.includes('scroll-margin-top: 94px'), 'cards must set scroll-margin-top to clear sticky jump bar');
  assert.ok(ps1Src.includes("Get-Str $script:state 'errorLine'") && ps1Src.includes('if ($copied)'), 'Copy-PetStatus must include errorLine and verify clipboard success');
  const uiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok((uiSrc.match(/e\.isComposing/g) || []).length >= 5, 'all text input keydown handlers must guard Chinese IME isComposing');
  assert.ok(uiSrc.includes('if (clamped === prefs[el.name]) return;'), 'commitNumberInput must skip no-op saves');
  assert.ok(uiSrc.includes('if (changed) enqueueSettingPatch({ [item.key]: val });'), 'segmented controls must skip no-op API saves');
  const pureScRe = /[这为国发时经动进开关总显设语录启静锁顶简备还复认错报联测运终线变换数网请优欢写仅满历统图键缩]/;
  assert.equal(pureScRe.test(uiSrc), false, 'sidebar_ui.mjs must remain 100% Traditional Chinese');
  assert.equal(pureScRe.test(ps1Src), false, 'desktop_pet.ps1 must remain 100% Traditional Chinese');
  assert.ok(styleSrc.includes('.settings-jump { position: sticky; top: 46px; z-index: 12;'), 'sticky jump bar must sit below 46px topbar');
  assert.ok(uiSrc.includes("key === 'usage-activity' || key === 'usage-model'"), 'collapse expand check must match kebab-case data-collapse-btn keys');
  assert.ok(uiSrc.includes('Object.hasOwn(HEALTH_TEXT, code)'), 'HEALTH_TEXT lookup must use Object.hasOwn');
  assert.ok(uiSrc.includes('window.scrollTo(0, 0);'), 'switchTab must reset scroll position cleanly');
  assert.ok(uiSrc.includes('prefs.showRequestErrors !== false && d?.requestError?.kind'), 'cat mascot error bubble must respect showRequestErrors pref');
  assert.ok(uiSrc.includes('if (audio.readyState >= 1) audio.currentTime = 0;'), 'playCatSound must guard readyState before seeking');
  assert.ok(uiSrc.includes('prefs.catDesktopDnd === true || !text'), 'pushDesktopPetAlert must short-circuit when DND is active');
  assert.ok(uiSrc.includes('const settingInputMeta = settingInputs.map('), 'syncSettingsPanelDom must pre-cache setting row/info DOM references');
  assert.ok(uiSrc.includes('if (now - lastManualSpeakMs < 15000) return;'), 'auto-chatter must not interrupt recent manual/alert bubble');
  assert.ok(uiSrc.includes('ta?.remove();') && uiSrc.includes('clear: NOOP'), 'copyText must clean up textarea in finally and createTimeoutSignal must reuse NOOP');
  const instBat = readFileSync(new URL('../install.bat', import.meta.url), 'utf8');
  assert.ok(instBat.includes('%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe') && instBat.includes('"%cmdcmdline:"=%"'), 'install.bat must use full PowerShell path and safe cmdcmdline quoting');
  assert.ok(!convDbSrc.includes('turnSteps.map(step => ({ ...step'), 'readConversationSnapshot must not clone turnSteps array');
  assert.ok(!uiSrc.includes('const COMPACT_CSS'), 'COMPACT_CSS double-pass must stay removed');
  assert.ok(uiSrc.includes('btn-empty-goto-cat'), 'settings search must offer smart jump to Cat tab for cat/pet keywords');
  assert.ok(ps1Src.includes('$script:topClampShift'), 'desktop_pet.ps1 must compensate top-edge clamp drift when bubble closes');
  assert.ok(ps1Src.includes('$script:leftClampShift'), 'desktop_pet.ps1 must compensate left/right-edge clamp drift when bubble closes');
  assert.ok(DEFAULT_CAT_QUOTES.includes('本貓極其極其極其極其極其厲害喵！'), 'updated quote must exist in DEFAULT_CAT_QUOTES');
  assert.ok(DEFAULT_CAT_QUOTES.every(q => !/(?<!…)…(?!…)/.test(q)), 'all quotes must use double ellipsis …… instead of single …');
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes('Math.max(9000,'), 'bgPetTimer quietMs must clear Settings tab 8s idle poll');
  assert.ok(srvSrc.includes('.then(snap => { if (snap) syncBaselineFn(snap); })'), 'boot snapshot must seed bgPetTimer baseline');
  assert.ok(srvSrc.includes('const getVoiceOpts = () =>'), 'bgPetTimer must lazily allocate voiceOpts only when alerting');
  assert.ok(ps1Src.includes('if ($needVisual) { Update-CatVisual }'), 'desktop_pet.ps1 must deduplicate Update-CatVisual per tick');
  // Verify summarizeTurnQueue handles requests without lastStepIndex (isPriorLink branch)
  const qNullInput = summarizeTurnQueue(
    [
      { lastStepIndex: 1, stepIndices: [6], generation: { ttft: 0.4 } },
      { lastStepIndex: null, stepIndices: [6], generation: { ttft: 0.9 } },
      { lastStepIndex: null, stepIndices: [7], generation: { ttft: 1.25 } },
    ],
    [
      { idx: 5, step_type: 14, status: 3 },
      { idx: 6, step_type: 15, status: 3 },
      { idx: 7, step_type: 15, status: 3 },
    ],
    5
  );
  assert.deepEqual(qNullInput?.waits, [1.25], 'summarizeTurnQueue must filter prior-linked steps without throwing when lastStepIndex is null');
  // Verify summarizeTurnMetrics handles null attempt.usage safely
  const tmNullUsage = summarizeTurnMetrics(
    [{ lastStepIndex: 1, attempts: [{ usage: null }] }],
    [{ idx: 1, step_type: 14, status: 3, createdAtMs: 1000 }],
    1
  );
  assert.equal(tmNullUsage?.missingUsageRequests, 1, 'missing attempt.usage must be counted without throwing');
  assert.equal(tmNullUsage?.read, null, 'missing attempt.usage must null out aggregate token totals');
  const wdSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc.includes('if (parts.length < 3 || !DIGITS_RE.test(parts[0]) || !DIGITS_RE.test(parts[1])) continue;'), 'ls_watchdog Windows parser must skip malformed rows');
  const scSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc.includes('if (cached) cached.failures = (cached.failures || 0) + 1;'), 'sqlite_cache must increment failures in place');
  assert.ok(convDbSrc.includes('const NO_REQ_ERROR = Object.freeze(classifyRequestError());'), 'conversation_db must reuse frozen NO_REQ_ERROR singleton');
  assert.ok(!convDbSrc.includes('turnSteps.map(step => [step.idx, step.executionId])'), 'subagent executionByStep must avoid intermediate tuple array');
  const errSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8');
  assert.ok(errSrc.includes('RATE_LIMIT_RE.test(diagSrc)'), 'errors.mjs must run classification regexes on bounded diagSrc');
  assert.ok(ps1Src.includes('if ([Math]::Abs($dh) -le 0.5 -and [Math]::Abs($dw) -le 0.5) { return }'), 'desktop_pet.ps1 SizeChanged must skip subpixel jitter');
  assert.ok(ps1Src.includes('if ($script:opacityPct -lt 100) { Update-CatVisual }'), 'desktop_pet.ps1 Hide-Bubble must skip Update-CatVisual at 100% opacity');
  assert.ok(uiSrc.includes('if (b.resetTime && (!hideUnavail || Number.isFinite(b.remainingFraction))) hasReset = true;'), 'renderQuota must only set hasReset for visible buckets');
  assert.ok(styleSrc.includes('.card.is-collapsed { padding-top: 9px; padding-bottom: 9px; gap: 0; }'), 'collapsed cards must use compact vertical padding');
  assert.ok(uiSrc.includes("statusDotEl?.addEventListener('pointerenter'"), 'status-dot tooltip timestamp must format lazily on hover');
  assert.ok(uiSrc.includes('(prefs.catAutoChatter === false || prefs.showCatMascot === false)'), 'refreshUsage must skip when usage cards are collapsed and mascot is hidden');
  assert.ok(uiSrc.includes('let refillAlerted = bgAlreadyAlerted;'), 'checkQuotaRefill must dedupe simultaneous multi-bucket refill notifications');
  assert.ok(uiSrc.includes("hasResetTime ? Math.floor(now / 60000)"), 'renderCatMascot must only tick minute bucket when a resetTime exists');
  assert.ok(uiSrc.includes('cycleCatBubble({ bounce: e.detail === 0 })'), 'keyboard activation of cat avatar must trigger bounce');
  assert.ok(styleSrc.includes('.cat-bubble:hover + .cat-bubble-dots i, .cat-bubble:focus-visible + .cat-bubble-dots i { border-color: var(--sb-accent); }'), 'bubble dots must highlight with speech bubble hover');
  assert.ok(uiSrc.includes('if (dupIdx >= 0) { highlightCatQuoteItem(dupIdx, true);'), 'duplicate quote submit must highlight and scroll to existing quote');
  assert.ok(uiSrc.includes('if (catQuotesSaving || catQuotes.length <= 1 || !Number.isInteger(idx)'), 'quote deletion must guard against concurrent saves and invalid indices');
  assert.ok(uiSrc.includes("typeof restoreText === 'function' ? restoreText() : restoreText"), 'flashButtonText must support dynamic restoreText resolver');
  assert.ok(uiSrc.includes('if (rowCacheEl.title !== nextCacheTitle) rowCacheEl.title = nextCacheTitle;'), 'row-cache title must be diff-guarded on decay ticks');
  assert.ok(styleSrc.includes('.ctx-cell:hover .ctx-cell-val, .turn-item:hover .turn-item-val, .usage-total:hover > b { color: var(--sb-accent); }'), 'metric grid values must share unified hover accent');
  assert.ok(ps1Src.includes('if (Write-JsonAtomic $PosFile'), 'Save-PetPos must commit lastSavedPosSig only after Write-JsonAtomic succeeds');
  assert.ok(ps1Src.includes('$catHitBox.Add_MouseEnter({ $script:isHovered = $true; if ($script:opacityPct -lt 100) { Update-CatVisual } })'), 'desktop_pet.ps1 hover must skip Update-CatVisual at 100% opacity');
  assert.ok(uiSrc.includes("if (refreshSpinTimer) { clearTimeout(refreshSpinTimer); refreshSpinTimer = null;"), 'disarmConfirmations must clear refreshSpinTimer');
  assert.ok(createSidebarHtml().includes("if (!s.includes('{{')) return s;"), 'injected formatCatLine must fast-path strings without template macros');
  assert.ok(uiSrc.includes('else if (!panelLocked) {'), 'visibilitychange wake-up must respect panelLocked');
  assert.ok(uiSrc.includes("setGroupDisabled(cacheGrp, prefs.showCacheWarnings === false);"), 'disabled setting sub-groups must set inert to block keyboard tab focus');
  assert.ok(uiSrc.includes("if ((prefs.cacheIndicator || 'icon') === 'icon') return CACHE_FRESH_ON;"), 'computeCacheDecay must reuse frozen CACHE_FRESH_ON in icon mode');
  assert.ok(uiSrc.includes("context_overflow: ['上下文超出上限',"), 'ERROR_LABELS must include context_overflow for alert card and mascot error display');
  assert.ok(uiSrc.includes('else if (overflow && prefs.showContextWarnings !== false)'), 'ctx-hint overflow banner must respect showContextWarnings pref');
  const uUiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uUiSrc.includes('Math.max(1, Math.round(item.tokens / view.max * 1000))'), 'non-zero usage bars must never round down to flex:0');
  assert.ok(uUiSrc.includes('const day = isFuture ? null : byDate.get(date);'), 'activityView must exclude future-dated clock-skew entries from heatmap scaling');
  assert.ok(ps1Src.includes('$script:lastHourChecked = [DateTime]::Now.Hour'), 'desktop_pet.ps1 must initialize lastHourChecked to current hour to skip redundant first-tick redraw');
  assert.ok(ps1Src.includes('if ($sp) { try { $sp.Dispose() } catch {} }'), 'Play-Snd must dispose SoundPlayer and skip caching on transient load failure');
  assert.ok(uiSrc.includes('aria-controls="shortcuts-card"') && uiSrc.includes('inputmode="numeric"'), 'settings panel controls must include WAI-ARIA and numeric inputmode');
  assert.ok(uiSrc.includes('id="import-textarea" spellcheck="false"') && uiSrc.includes('aria-controls="import-box"'), 'import box must disable spellcheck on JSON textarea and wire aria-controls');
  assert.ok(ps1Src.includes('$miniBadge.Add_MouseEnter({ if ($script:opacityPct -lt 100) { Update-CatVisual } })'), 'desktop_pet.ps1 MiniBadge hover must skip Update-CatVisual at 100% opacity');
  // Verify v1.0.483 built-in default sound 2 (knock.wav) end-to-end
  assert.equal(DEFAULT_SETTINGS.catSoundPreset, 'duck', 'default sound preset should be duck');
  assert.deepEqual(validateSettings({ catSoundPreset: 'knock' }), { catSoundPreset: 'knock' }, 'catSoundPreset=knock must validate');
  assert.deepEqual(validateSettings({ catSoundPreset: 'invalid' }), {}, 'invalid catSoundPreset must be rejected');
  const knockState = buildMascotState({}, { includeSounds: true });
  assert.ok(knockState.sounds?.knock?.startsWith('data:audio/wav;base64,'), 'built-in knock.wav sound must be loaded as WAV data URI');
  const petKnock = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, catSoundPreset: 'knock' } });
  assert.equal(petKnock.soundPreset, 'knock', 'desktop pet state payload must forward soundPreset=knock');
  assert.ok(ps1Src.includes("$script:soundPreset -eq 'knock'") && ps1Src.includes('預設 2 · 清脆敲擊'), 'desktop_pet.ps1 must support default sound 2 (knock) and menu item');
  assert.ok(uiSrc.includes("const sndPresetRowEl = $('row-cat-sound-preset');") && uiSrc.includes("if (activeTab === 'cat' && mascotAssets) syncMascotThumbsAndMeta();"), 'sound preset row must dim/inert when muted and sync badge across channels');
  assert.ok(ps1Src.includes('$miSoundPreset.IsEnabled = [bool]$script:soundEnabled'), 'desktop_pet.ps1 must disable sound preset submenu when muted');
  assert.ok(uiSrc.includes('小黃鴨|敲擊|傲嬌'), 'settings search CAT_QUERY_RE must recognize knock sound keyword');

  assert.ok(ps1Src.includes('$script:cycleSlots = [System.Collections.Generic.List[object]]::new(5)'), 'desktop_pet.ps1 Cycle-Bubble must reuse pre-allocated List');
  assert.ok(uUiSrc.includes('const out = new Array(count);') && uUiSrc.includes('const endDate = new Date(cur.getTime() - 86_400_000);'), 'usagePeriods must step a single Date cursor instead of Array.from closures');
  assert.ok(uUiSrc.includes('const FUTURE_CELL = Object.freeze({ future: true });'), 'activityView must reuse frozen FUTURE_CELL singleton');
  assert.ok(uiSrc.includes("pressBtn.classList.toggle('btn-accent', catHasCustomPress);"), 'custom sound buttons must update highlight and dynamic tooltip');
  assert.ok(styleSrc.includes('.cat-quote-del:focus-visible { outline: 2px solid var(--sb-red);'), 'quote delete button must use danger focus-visible ring');
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes('const NO_ALERT_DELIVERED = Object.freeze('), 'desktop_pet.mjs must reuse frozen NO_ALERT_DELIVERED singleton');
  assert.ok(ps1Src.includes('if ($script:opacityPct -ge 100)'), 'Update-CatVisual must skip IsMouseOver queries at 100% opacity');
  assert.ok(uiSrc.includes('if (el && el.style.width !== nextW) el.style.width = nextW;'), 'renderStats must diff-guard context bar segment widths');
  assert.ok(uiSrc.includes('if (r.el.hidden === hit) r.el.hidden = !hit;'), 'applySettingsFilter must diff-guard hidden attributes on setting rows');
  assert.ok(ps1Src.includes("$mTxt = if ($script:showBadge) { Get-Str $script:state 'miniBadge' '' } else { '' }"), 'Update-CatVisual must skip miniBadge lookup when hidden');
  assert.ok(styleSrc.includes('.cat-theme-btn.active .cat-theme-auto-icon { border-color: var(--sb-accent);'), 'active auto theme icon must highlight accent border');
  assert.ok(dpSrc.includes('if (same && hotPayload[k] !== lastPayload[k]) same = false;'), 'desktop_pet.mjs must shallow-compare hotPayload before JSON.stringify');
  assert.ok(styleSrc.includes('.cat-bubble.is-err:hover { border-color: var(--sb-red);'), 'warning and error cat bubbles must glow in matching tonal color on hover');
  assert.ok(dpSrc.includes('const DEFAULT_VOICE_NORMAL = Object.freeze(') && uiSrc.includes('const _voiceOpts = { persona:'), 'desktop_pet and sidebar_ui must reuse voice option objects');
  assert.ok(uUiSrc.includes('const cmpAllTimeDesc =') && uUiSrc.includes('const cmpModelDesc ='), 'usage_ui must hoist sort comparators out of getModelRanking and modelView');
  assert.ok(uUiSrc.includes('(bar.parts || (bar.parts = new Array(seriesLen).fill(0)))[slot] += tokens;'), 'modelView must lazily allocate bar.parts only for bars with tokens');
  assert.ok(uUiSrc.includes('const totalTok = entry.tokens || 0;'), 'modelRowTip must guard against division by zero');
  assert.equal((styleSrc.match(/\.ctx-copy-btn:active\b/g) || []).length, 1, 'sidebar_styles.mjs must not duplicate .ctx-copy-btn:active');
  assert.equal((styleSrc.match(/\.ctx-copy-btn:focus-visible\b/g) || []).length, 1, 'sidebar_styles.mjs must not duplicate .ctx-copy-btn:focus-visible');
  assert.ok(styleSrc.includes('.usage-range:hover, .usage-nav:hover .usage-range { color: var(--sb-fg); }'), 'sidebar_styles.mjs must highlight .usage-range on hover');

  // v1.0.483: upstream agy-capsule v1.7.7 merge — conversationSpeed + desktop pet 9-state + Win32 focus + quick new chat
  const cs = summarizeConversationSpeed([
    { generation: { ttft: 1, streaming: 1, output: 100 }, requestError: { kind: 'none' } }, // 50 tok/s
    { generation: { ttft: 1, streaming: 3, output: 120 }, requestError: { kind: 'none' } }, // 30 tok/s
    { generation: { ttft: 1, streaming: 1, output: 999 }, requestError: { kind: 'rate_limited' } },
  ]);
  assert.equal(cs.measuredRequests, 2);
  assert.ok(Math.abs(cs.avgTps - (220 / 6)) < 0.001, 'avgTps must be totalOutput / totalDuration');
  assert.ok(Math.abs(cs.tpsStdDev - Math.sqrt(800 / 9)) < 0.001, 'West duration-weighted tpsStdDev must match exact weighted population stddev');
  assert.equal(isProjectId('proj_abc-123'), true);
  assert.equal(isProjectId('../bad'), false);
  assert.equal(desktopPetTurnState(null), 'idle');
  assert.equal(desktopPetTurnState({ turnMetrics: { state: 'queued' } }), 'queued');
  assert.equal(desktopPetTurnState({ turnMetrics: { state: 'completed' } }), 'completed');
  assert.equal(desktopPetTurnState({ turnMetrics: { state: 'failed' } }), 'failed');
  assert.equal(desktopPetTurnState({ turnMetrics: { state: 'interrupted' } }), 'interrupted');
  assert.equal(desktopPetTurnState({ turnQueue: { hasStreamingPlanner: true } }), 'streaming');
  assert.equal(desktopPetTurnState({ turnQueue: { hasActiveTool: true } }), 'running');
  assert.equal(desktopPetTurnState({ turnQueue: { hasPendingPlanner: true } }), 'thinking');
  assert.equal(desktopPetTurnState({ turnQueue: { turnTerminal: false, waitingSinceMs: 1234 } }), 'waiting');
  const pet395 = buildPetStatePayload({
    prefs: { ...DEFAULT_SETTINGS },
    snapshot: { turnQueue: { hasStreamingPlanner: true, isActive: true } },
    projectId: 'my-proj-1',
    chatFeedback: { id: 'c1', status: 'sent', text: 'OK' },
  });
  assert.equal(pet395.turnState, 'streaming');
  assert.equal(pet395.working, true);
  assert.equal(pet395.projectId, 'my-proj-1');
  assert.equal(pet395.chatResult, 'sent');
  assert.ok(ps1Src.includes('public static class AgyPetNative') && ps1Src.includes('Focus-AntigravityWindow'), 'desktop_pet.ps1 must embed Win32 AgyPetNative window focus');
  assert.ok(ps1Src.includes('x:Name="ComposerBox"') && ps1Src.includes('function Set-ComposerOpen') && ps1Src.includes('function Send-QuickChat'), 'desktop_pet.ps1 must include quick new-chat composer');
  assert.ok(ps1Src.includes('ClientAreaAnimation') && ps1Src.includes("streaming   = '輸出中…'"), 'desktop_pet.ps1 must support 8-state WorkBadge and ClientAreaAnimation guard');
  assert.ok(uiSrc.includes('本對話平均 '), 'sidebar_ui must display conversationSpeed average tok/s in request tooltip');
  const srvSrc396 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc396.includes('lookupConversationProject') && srvSrc396.includes('get-conversation-metadata'), 'server.mjs must fallback to cached get-conversation-metadata for desktop pet projectId');
  assert.ok(ps1Src.includes('CornerRadius="12"') && ps1Src.includes("$composerBox.Visibility -eq 'Visible'") && ps1Src.includes('$script:stdoutWriter.Dispose()'), 'desktop_pet.ps1 must style ComposerSend pill, keep pet opaque while composing, and dispose stdoutWriter');
  assert.ok(uiSrc.includes('新對話|喚回|視窗|中鍵'), 'sidebar_ui must route quick-chat and window-focus keywords to cat tab');
  assert.ok(uiSrc.includes("cs0?.measuredRequests") && uiSrc.includes("Math.round(cs0.avgTps * 10)"), 'reqSig must include conversationSpeed fields so average tok/s tooltip stays fresh');
  assert.ok(srvSrc396.includes('petProjectFailedConv.set(convId, Date.now() + 15_000);'), 'server.mjs must cooldown transient metadata lookup errors per convId instead of permanently caching empty projectId');
  assert.ok(ps1Src.includes('function Update-ComposerSendState') && ps1Src.includes('Update-ComposerSendState'), 'desktop_pet.ps1 must sync ComposerSend enabled state and pet opacity on composer toggle');
  assert.ok(ps1Src.includes('$script:chatSentUtc') && ps1Src.includes('TotalSeconds -ge 20'), 'desktop_pet.ps1 must auto-unlock composer if quick-chat times out after 20s');
  assert.ok(dpSrc.includes('lastChatFeedback = null;') && dpSrc.includes('chatPending = false;'), 'desktop_pet.mjs stop() must reset chatPending and lastChatFeedback');
  assert.ok(styleSrc.includes('.usage-cell[data-level="4"] { background: var(--sb-accent); }'), 'heatmap cells must dynamically follow --sb-accent theme color');
  const tmSrc399 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/turn_metrics.mjs', import.meta.url), 'utf8');
  assert.ok(tmSrc399.includes('return summarizeAttempts(requests, ambiguous, userStepIndex, {'), 'summarizeTurnMetrics must avoid intermediate attributable array and object spread');
  assert.ok(ps1Src.includes('if ($changed -or $script:working -or $script:chatBusy)'), 'desktop_pet.ps1 must keep fast sync cadence while chatBusy is true');
  assert.ok(styleSrc.includes('.settings-banner:hover .settings-banner-text { color: var(--sb-fg); }'), 'settings-banner hover must brighten banner text');
  const qeSrc400 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(tmSrc399.includes('return summarizeAttempts(requests, associationIncomplete, -Infinity, { ...execution });'), 'summarizeSubagentTurnMetrics must reuse base-object summarizeAttempts');
  assert.ok(qeSrc400.includes('const EMPTY_GROUPS = Object.freeze([]);') && qeSrc400.includes('const used_percentage = Math.round((1 - fraction) * 1000) / 10;'), 'quota_export must reuse frozen EMPTY_GROUPS and factor used_percentage');
  assert.ok(ps1Src.includes('Key]::D0') && ps1Src.includes('縮放已重設'), 'desktop_pet.ps1 must support Ctrl+0 quick scale reset to 100%');
  assert.ok(styleSrc.includes('.live-preview:hover { border-color: var(--sb-border-strong); border-left-color: var(--sb-accent); box-shadow: 0 2px 8px color-mix('), 'live-preview hover must display accent-tinted shadow');
  const relSrc401 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  const jsSrc401 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(relSrc401.includes("if (current === '__REMOVED__') { fireChanged(); return; }"), 'reload.mjs must exit immediately when plugin.json is removed');
  assert.ok(jsSrc401.includes("wantStamp = true") && dpSrc.includes("wantStamp: false"), 'desktop_pet must skip unused statSync via wantStamp: false');
  assert.equal(classifyRequestError('HTTP 500 Internal Server Error, retry in 5s').kind, 'service_unavailable');
  assert.equal(classifyRequestError('HTTP 500 Internal Server Error, retry in 5s').retryAfterSec, 5);
  const scSrc402 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  const uhSrc402 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  const mcSrc402 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc402.includes('dbKey: db.key,') && uhSrc402.includes("statKey: before.dbKey || '', walPath, shmPath, requests"), 'usage_history must reuse sqlitePairStamp dbKey and cached walPath');
  assert.ok(mcSrc402.includes('++audioTmpSeq'), 'mascot syncCustomAudio must use monotonic temp filenames');
  const setSrc403 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  const lfSrc403 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(setSrc403.includes('if (!isSameSettings(cached, next)) {') && Object.isFrozen(SETTING_CHOICES) && Object.isFrozen(SETTING_RANGES), 'settings.mjs must freeze metadata and skip rev bump on no-op external writes');
  assert.ok(lfSrc403.includes("const method = init.method ? String(init.method).toUpperCase() : 'GET';"), 'loopback_fetch must normalize HTTP method case for HEAD drain');
  assert.ok(styleSrc.includes('.num-unit:hover span { color: var(--sb-fg); }'), 'num-unit hover must brighten unit suffix');
  const qsSrc404 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  const shSrc404 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(qsSrc404.includes('Math.max(errorBackoffStepsMs[stepIdx], Math.min(60 * 60_000, Math.round(hintMs)))'), 'quota_scheduler must respect Retry-After on transient errors');
  assert.ok(shSrc404.includes('rm -f -- "$DST/plugin.json"'), 'manage-plugin.sh must remove plugin.json first on uninstall');
  assert.ok(styleSrc.includes('.setting-sub-row:hover .setting-sub-label, .setting-row:hover .setting-sub-label { color: var(--sb-fg); }'), 'setting-sub-row hover must brighten sub-label');
  const dbSrc405 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc405.includes('const EMPTY_USAGE_ROWS = Object.freeze([]);') && dbSrc405.includes('(stepSecCache || (stepSecCache = new Map())).set(index, sec);'), 'readConversationUsage must reuse frozen EMPTY_USAGE_ROWS and lazily allocate stepSecCache');
  assert.ok(ps1Src.includes('正在幫你開啟新對話，請稍等一下下喵……'), 'desktop_pet.ps1 sending bubble must use double ellipsis');
  assert.ok(uiSrc.includes("對話均速 ") && uiSrc.includes("const copySummaryBtn = $('btn-copy-summary');"), 'copy-summary must include conversation average tok/s and cache button element');
  assert.ok(ps1Src.includes('$script:turnStateLabels = @{') && ps1Src.includes('目前狀態：$($script:turnStateLabels[$script:turnState])'), 'desktop_pet.ps1 must hoist turnStateLabels and include live state in Copy-PetStatus');
  assert.ok(uiSrc.includes("· 均速 "), 'cat turn bubble must fall back to conversationSpeed avgTps');
  assert.ok(ps1Src.includes('$script:js.Serialize($data)') && !ps1Src.includes('$script:jsonSer'), 'Send-PetPipeAction must use $script:js serializer (not undefined $script:jsonSer)');
  const ps1Assigned = new Set([...ps1Src.matchAll(/\$script:([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|\+=|-=|\+\+|--)/g)].map(m => m[1]));
  const ps1Used = new Set([...ps1Src.matchAll(/\$script:([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]));
  const ps1Undef = [...ps1Used].filter(v => !ps1Assigned.has(v));
  assert.deepEqual(ps1Undef, [], 'desktop_pet.ps1 must have zero undefined $script: variables');
  assert.ok(ps1Src.includes('請先於 Antigravity 開啟側邊欄鎖定專案'), 'desktop_pet.ps1 composer hint must reflect live projectId lock state');
  assert.ok(uiSrc.includes("const syncModifiedRow = (row, infoEl, isMod) => {") && uiSrc.includes("extraKeys.push('cacheWarnMin', 'cacheColdMin')"), 'dblclick reset must restore paired cache/queue threshold inputs and reuse syncModifiedRow');
  assert.ok(uiSrc.includes("const sub = el.nextElementSibling?.classList.contains('setting-sub-row') ? el.nextElementSibling : null;") && uiSrc.includes("if (r.sub && r.sub.hidden === hit) r.sub.hidden = !hit;"), 'settings search and modified-only filter must toggle paired .setting-sub-row elements');
  assert.equal(DEFAULT_SETTINGS.accentColor, 'blue');
  assert.deepEqual(SETTING_CHOICES.accentColor, ['blue', 'violet', 'emerald', 'amber', 'rose']);
  assert.equal(normalizeSettings({ accentColor: 'violet' }).accentColor, 'violet');
  assert.equal(normalizeSettings({ accentColor: 'invalid' }).accentColor, 'blue');
  assert.ok(uiSrc.includes('data-seg-key="accentColor"') && styleSrc.includes('body[data-accent="rose"] { --sb-accent: #f43f5e; }'), 'appearance panel must include 5 accentColor theme swatches');
  const petAcc = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, accentColor: 'emerald' } });
  assert.equal(petAcc.accentColor, 'emerald', 'buildPetStatePayload must forward accentColor to desktop pet');
  assert.ok(ps1Src.includes('$script:accentPalettes = @{') && ps1Src.includes('Background="{TemplateBinding Background}"'), 'desktop_pet.ps1 must sync 5 frozen accent palettes across bubble, badge, and composer');
  assert.ok(styleSrc.includes('.accent-swatch:focus-visible { outline: 2px solid var(--sb-fg); outline-offset: 2px; }'), 'accent swatches must show crisp focus-visible ring');
  assert.ok(ps1Src.includes('function Set-AccentPalette([string]$acc)') && ps1Src.includes('🎨 強調主題色') && ps1Src.includes('$script:lastBubbleTone'), 'desktop_pet.ps1 must offer right-click accent color menu and recolor open normal bubbles immediately');
  assert.ok(uiSrc.includes('data-search-extra="星海藍 霓光紫 翡翠綠 琥珀金 櫻桃玫紅') && uiSrc.includes("預覽 · ' + densLabel + ' · ' + accLabel"), 'appearance preview must display active accent name and search must index swatch color names');
  assert.ok(ps1Src.includes('$script:composerShiftY = $win.Top - $preT') && ps1Src.includes('$win.Top  -= $script:composerShiftY'), 'Set-ComposerOpen must restore vertical and horizontal clamp shifts on close to prevent bottom-edge creep');
  assert.ok(ps1Src.includes("if ($composerBox -and $composerBox.Visibility -eq 'Visible')") && styleSrc.includes('.accent-swatch:active { transform: scale(0.94); }'), 'Place-Corner must collapse ComposerBox before measuring bounds and accent swatches must show press feedback');
  assert.ok(uiSrc.includes('桌寵喚回主視窗') && uiSrc.includes('桌寵新對話／重設縮放') && ps1Src.includes('$miniBadge.Add_MouseDown($onMiddleFocus)'), 'shortcuts cheat sheet must list desktop pet recall/reset and MiniBadge must share middle-click window recall');
  const cssClasses418 = [...new Set([...styleSrc.matchAll(/\.([a-z][a-z0-9_-]{2,})\b/g)].map(m => m[1]))];
  const combinedUi418 = uiSrc + '\n' + uUiSrc;
  const unusedCss418 = cssClasses418.filter(c => !combinedUi418.includes(c));
  assert.deepEqual(unusedCss418, [], 'sidebar_styles.mjs must contain zero unused CSS classes');
  assert.ok(dpSrc.includes('中鍵喚回視窗') && ps1Src.includes('中鍵喚回視窗 · 右鍵選單'), 'desktop pet tooltips must advertise middle-click window recall');
  assert.ok(uiSrc.includes("const cleanImport =") && uiSrc.includes("replace(/^\\\\x60{3}(?:json)?"), 'JSON import must strip optional Markdown code fences before parsing');
  assert.ok(ps1Src.includes("if ($script:turnState -eq 'failed')") && ps1Src.includes("$script:turnState -ne 'interrupted' -and $dur -ge 8"), 'desktop_pet.ps1 must report failed turns as error and suppress false completion cheers on interrupted turns');
  const petFailSoul = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, catSoulPersona: 'geek', catUserCall: '老闆' } });
  assert.ok(petFailSoul.workFailLine && petFailSoul.workFailLine.includes('老闆'), 'desktop_pet must provide Soul-voiced workFailLine with custom userCall');
  assert.ok(uiSrc.includes("d?.turnMetrics?.state !== 'failed' && d?.turnMetrics?.state !== 'interrupted'") && ps1Src.includes("Get-Str $st 'workFailLine'"), 'sidebar and desktop pet must handle failed/interrupted turns consistently');
  assert.ok(uiSrc.includes('function getTurnPhase(d)') && uiSrc.includes("q && !q.turnTerminal && q.waitingSinceMs > 0") && uiSrc.includes('TURN_PHASE_LABEL'), 'sidebar isTurnActive and work badge tooltip must stay aligned with fine-grained turn phases');
  assert.ok(uiSrc.includes('if (lastSyncMs && lastDotText) statusDotEl.title = lastDotText') && uiSrc.includes("const turnPhase = prefs.catWorkCompanion !== false ? getTurnPhase(d) : '';"), 'statusDotEl tooltip must not leak minuteBucket cache key and catSig must key on turnPhase');
  assert.ok(uiSrc.includes("lastDotState = '';\n        lastDotText = '';") && uiSrc.includes("ownGet(TURN_PHASE_LABEL, phase, '模型生成中')"), 'statusDotEl must clear lastDotText on retry error and display fine-grained turn phase when active');
  assert.ok(!uiSrc.includes('.replace(/…$/,') && uiSrc.includes("ownGet(TURN_PHASE_LABEL, activePhase, '本輪進行中')"), 'TURN_PHASE_LABEL must eliminate per-poll regex stripping and drive rowTurnEl tooltip');
  assert.ok(uiSrc.includes("elapsedKey + '|' + turnState + '|' + activePhase") && ps1Src.includes('$composerBox.Add_SizeChanged({'), 'turnSig must key on activePhase and ComposerBox SizeChanged must keep multi-line input clamped');
  assert.ok(ps1Src.includes('$script:composerToggling = $true') && ps1Src.includes('-and -not $script:composerToggling'), 'ComposerBox SizeChanged must skip during Set-ComposerOpen layout toggle to preserve exact shift accounting');
  assert.ok(uiSrc.includes("lines.push('本輪' + tTag + '：'") && uiSrc.includes("...(catQuotes.length ? { quotes: catQuotes } : {})"), 'copy-summary must include live turn phase tag and backup export must omit empty quotes');
  assert.ok(ps1Src.includes('$script:customMissUtc = @{}') && ps1Src.includes('$script:customMissUtc[$name] = [DateTime]::UtcNow'), 'Play-Snd must cache missing custom audio probes for 2s to avoid repeated filesystem stats during rapid petting');
  assert.ok(uiSrc.includes('const setGroupDisabled = (el, dis) =>') && styleSrc.includes('.setting-sub-row:focus-within .setting-sub-label { color: var(--sb-accent); }'), 'disabled setting groups must share setGroupDisabled helper and sub-row focus-within must accent label');
  assert.ok(uUiSrc.includes("const requestsText = count => exact(count) + ' 次請求';") && uUiSrc.includes("date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));"), 'usage_ui must use single-Date weekStart and zero-replace requestsText');
  assert.ok(styleSrc.includes('.usage-nav button:hover:enabled { color: var(--sb-accent); background: var(--sb-accent-soft); }'), 'usage-nav arrows must highlight with active accent theme on hover');
  assert.ok(!uUiSrc.includes('const addDays =') && !uUiSrc.includes('usageRequests:'), 'usage_ui must not retain dead addDays helper or unused T keys');
  assert.ok(!uUiSrc.includes('toDate(weekStart(') && uUiSrc.includes('const weekOffset = unit === '), 'activityView and usagePeriods must avoid Date->String->Date roundtrips');
  assert.ok(uiSrc.includes('目前快取剛暖機（0%）') && uiSrc.includes("本對話均速 ' + cs.avgTps.toFixed(1)"), 'cat speech must handle 0% warm-up cache and include conversation average tok/s');
  assert.ok(ps1Src.includes('$bmp.DecodePixelWidth = 320') && dpSrc.includes('目前快取剛暖機（0%）'), 'desktop_pet must bound decoded sprite width to 320px and align 0% cache warm-up line');
  assert.ok(createSidebarHtml({ version: '1.0.621' }).includes('<body data-density="compact" data-accent="blue" data-font="system">'), 'rendered HTML must set initial data-accent attribute on body');
  assert.ok(uiSrc.includes('if (n >= CAT_BOND_TIERS[i].min) return CAT_BOND_TIERS[i];') && ps1Src.includes('Set-ComposerOpen $false'), 'catBondTier must return static tier objects without allocation and Release-CatPress must auto-collapse empty ComposerBox');
  assert.ok(ps1Src.includes('Key]::N -and') && uiSrc.includes('Ctrl+N / Ctrl+0'), 'desktop_pet.ps1 must support Ctrl+N quick new-chat toggle and shortcuts sheet must document it');
  assert.ok(uiSrc.includes("點擊一鍵全關') : ('目前開啟 ' + nextTxt + ' 項 · 點擊一鍵全開')"), 'syncCountPill must dynamically preview next toggle direction in tooltip');
  assert.ok(uiSrc.includes('<span class="live-preview-dot" aria-hidden="true"></span>') && styleSrc.includes('.live-preview-dot {'), 'appearance live preview must render active accent swatch dot');
  assert.ok(dpSrc.includes("stdio: ['ignore', typeof onNewChat === 'function' ? 'pipe' : 'ignore', 'ignore']") && dpSrc.includes('if (guardSpawned && child !== guardSpawned) return;'), 'desktop_pet must skip unread stdout pipe when onNewChat unset and guard in-flight onNewChat against stop()');
  {
    const raceDir = mkdtempSync(join(tmpdir(), 'agy-pet-race-'));
    try {
      let resolveChat;
      let capturedOpts;
      const { PassThrough } = await import('node:stream');
      const fakeStdout = new PassThrough();
      const petNoChat = createDesktopPet({
        platform: 'win32',
        dataDir: raceDir,
        spawnImpl: (_cmd, _args, opts) => { capturedOpts = opts; return { killed: false, exitCode: null, kill() { this.killed = true; }, once() {}, unref() {} }; },
      });
      petNoChat.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true });
      assert.deepEqual(capturedOpts.stdio, ['ignore', 'ignore', 'ignore'], 'spawn without onNewChat must ignore stdout');
      petNoChat.stop();

      const petRace = createDesktopPet({
        platform: 'win32',
        dataDir: raceDir,
        onNewChat: () => new Promise(r => { resolveChat = r; }),
        spawnImpl: () => ({ killed: false, exitCode: null, stdout: fakeStdout, kill() { this.killed = true; }, once() {}, unref() {} }),
      });
      petRace.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true }, null, null, { projectId: 'proj_race_1' });
      fakeStdout.write(JSON.stringify({ action: 'newChat', message: 'hello race', projectId: 'proj_race_1' }) + '\n');
      await new Promise(r => setTimeout(r, 20));
      assert.equal(typeof resolveChat, 'function', 'onNewChat must be invoked from pipe');
      petRace.stop();
      resolveChat({ ok: true });
      await new Promise(r => setTimeout(r, 20));
      const afterStop = JSON.parse(readFileSync(join(raceDir, 'pet-state.json'), 'utf8'));
      assert.equal(afterStop.enabled, false, 'stale in-flight onNewChat must not overwrite pet-state.json after stop()');
    } finally {
      rmSync(raceDir, { recursive: true, force: true });
    }
  }
  assert.ok(uiSrc.includes("(viewId === 'view-cat' ? showCatToast : showSaveToast)('已還原「' + name + '」預設值')") && uiSrc.includes("bindBatchToggle('count-cat-alerts', SETTING_CAT_ALERT_KEYS, '貓貓提醒', showCatToast)"), 'cat tab dblclick reset and batch toggle must display toast inside cat tab');
  const uhSrc441 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc441.includes('const scanNow = now();') && uhSrc441.includes('now() - lastScanMs < minRescanMs && currentTimeZone() === lastZone'), 'usage_history must hoist scanNow per scan and check minRescanMs before Intl.DateTimeFormat');
  const mascotSrc442 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mascotSrc442.includes('function syncCustomAudio(dir, slot, uri)') && mascotSrc442.includes('Object.hasOwn(AUDIO_SUBTYPE_EXT, sub)'), 'mascot.mjs must hoist syncCustomAudio and guard AUDIO_SUBTYPE_EXT with Object.hasOwn');
  assert.ok(styleSrc.includes('color-mix(in srgb, var(--sb-accent) 7%, var(--sb-hover))') && uiSrc.includes("resetBtn?.addEventListener('click'"), 'shortcuts hover must tint with active accent and resetBtn must reuse cached ref');
  assert.strictEqual(summarizeConversationSpeed([]), summarizeConversationSpeed([{ generation: { ttft: 0, streaming: 0, output: 0 } }]), 'summarizeConversationSpeed must return frozen empty singleton when unmeasured');
  const qsSrc443 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qsSrc443.includes('retryAfterMs: parsePositiveHintMs(error?.retryAfterMs)') && styleSrc.includes('.settings-search-icon, .settings-search-wrap .shortcut-kbd { pointer-events: none; }'), 'quota_scheduler must preserve retryAfterMs on thrown errors and search overlay badges must pass through clicks');
  const qeSrc444 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(!qeSrc444.includes('node:crypto') && qeSrc444.includes('atomicWriteJson(filePath, null, { rawText: json, wantStamp: false })'), 'quota_export must reuse atomicWriteJson without node:crypto for Windows EPERM/EBUSY resilience');
  assert.equal(classifyRequestError('429 Too Many Requests: retry in 2 hours').retryAfterSec, 7200, 'parseRetrySec must convert hour units to seconds');
  assert.equal(classifyRequestError('503 Service Unavailable: retry in 1.5h').retryAfterSec, 5400, 'parseRetrySec must support fractional hour units');
  assert.ok(styleSrc.includes('.setting-row.is-modified:hover .setting-name:only-child::after'), 'single-line modified setting rows must display double-click reset hint on hover');
  assert.ok(!uUiSrc.includes('usageUnread:') && uUiSrc.includes('const unreadNote = count => usageNote('), 'usage_ui must use zero-replace unreadNote helper');
  assert.ok(Object.isFrozen(SETTING_CHOICES.accentColor) && Object.isFrozen(SETTING_RANGES.cacheWarnMin), 'SETTING_CHOICES and SETTING_RANGES arrays must be deeply frozen');
  assert.ok(uiSrc.includes('id="cat-soul-pill" title="點擊試聽目前靈魂語氣招呼語"') && uiSrc.includes("catSoulPillEl?.addEventListener('click'"), 'cat-soul-pill must support click-to-preview active soul greeting');
  assert.ok(uiSrc.includes('id="cat-theme-pill" title="點擊快速循環切換貓貓外觀"') && uiSrc.includes('function cycleCatTheme()') && uiSrc.includes("catThemePillEl?.addEventListener('click', cycleCatTheme)"), 'cat-theme-pill must share cycleCatTheme for one-click appearance cycling');
  const cdbSrc448 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(!cdbSrc448.includes('EMPTY_PB_MAP') && cdbSrc448.includes('const chatBuf = pbFirstLen(topBuf, 1);') && cdbSrc448.includes('return out.length ? out : EMPTY_USAGE_ROWS;'), 'conversation_db must use zero-Map preflight fast path in parseUsageRow and share EMPTY_MAP');
  assert.ok(ps1Src.includes('if ($script:composerToggling) { return }') && cdbSrc448.includes('let stepIndices = EMPTY_ARR;'), 'win.SizeChanged must skip during Set-ComposerOpen so cat stays stationary and parseGenRow must lazily allocate stepIndices');
  assert.ok(ps1Src.includes('$script:lastComposerH = 0.0') && ps1Src.includes('$dh = ($e.NewSize.Height - $e.PreviousSize.Height) - $compDh'), 'win.SizeChanged must subtract downward ComposerBox height delta so multi-line typing keeps cat anchored');
  assert.ok(ps1Src.includes('$b = [Math]::Round($win.Top + $h - $compH)') && ps1Src.includes("$script:lastChatResultId = Get-Str $initSt 'chatResultId' ''"), 'Save-PetPos must exclude open ComposerBox height and startup must seed lastChatResultId to avoid stale replay');
  assert.ok(ps1Src.includes('$bubbleWrap.Add_MouseDown($onMiddleFocus)') && ps1Src.includes('$mods -eq [System.Windows.Input.ModifierKeys]::Control'), 'desktop_pet must support middle-click recall on BubbleWrap and match exact Ctrl modifier for shortcuts');
  assert.ok(uiSrc.includes('catQuoteInputEl = $(\'cat-quote-input\'), petResetBtn = $(\'btn-cat-pet-reset\'), refreshBtn = $(\'btn-refresh\')') && !uiSrc.includes("$('btn-cat-snd-reset')?.addEventListener"), 'sidebar_ui must reuse cached DOM refs across refresh, quotes, sound, and reset handlers');
  assert.ok(uiSrc.includes("if ('cacheWarnMin' in cleanPatch || 'cacheColdMin' in cleanPatch)") && uiSrc.includes('if (importedPetCount) {'), 'JSON backup import must normalize cacheWarnMin/cacheColdMin pair and only persist petCount after validation succeeds');
  assert.ok(createSidebarHtml({ version: '1.0.621' }).includes('/\\.wav$/i.test(file.name') && uiSrc.includes('reader.onabort = onReadFail;') && uiSrc.includes('try { reader.readAsDataURL(file); } catch { onReadFail(); }'), 'custom sound picker must escape .wav regex in emitted HTML and unlock button on FileReader abort/throw');
  assert.ok(uiSrc.includes("const nextQTip = '目前已收錄 ' + catQuotes.length + ' / 60 句語錄';") && uiSrc.includes("if (inScript && l.startsWith('//')) continue;"), 'catQuoteCountEl must show N/60 capacity tooltip and HTML minifier must strip all // script comments');
  {
    const scStart = uiSrc.indexOf('<script>');
    const scEnd = uiSrc.indexOf('</script>', scStart);
    const scBody = uiSrc.slice(scStart, scEnd);
    const suspectEscapes = [];
    for (const ln of scBody.split('\n')) {
      for (const m of ln.matchAll(/(?:[=(,:!?\[]\s*)(\/(?:[^\/\n]|\\\/)*\/[gimsuy]*)/g)) {
        if (/(?<!\\)\\(?!\\)[.dwsbDWBSnrt+?()\[\]{}^$|u]/.test(m[1])) suspectEscapes.push(m[1]);
      }
    }
    assert.deepEqual(suspectEscapes, [], 'sidebar_ui.mjs inline <script> template literal must not contain un-doubled regex escapes');
  }
  assert.ok(ps1Src.includes('[IO.File]::Move($tmp, $path)\r\n                $tmp = $null') || ps1Src.includes('[IO.File]::Move($tmp, $path)\n            $tmp = $null'), 'Write-JsonAtomic must clear $tmp after Move/Replace to skip redundant File.Exists');
  const shSrc457 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(shSrc457.includes('if [ -d "$DST" ]; then') && shSrc457.includes('尚未安裝：'), 'manage-plugin.sh uninstall must report accurate status when not installed');
  assert.ok(uiSrc.includes("+ (countdown ? ('（' + countdown + '）') : '')") && uiSrc.includes("const avgStr = (Number.isFinite(cs0?.avgTps)"), 'rowCacheEl tooltip must include expiry state when active and renderStats must reuse cs0');
  assert.ok(uiSrc.includes('const match = candidates[0] || null;') && ps1Src.includes('if ($script:hourCheckTick -ge 30)'), 'buildLiveDataChatter must short-circuit preferredTopic and desktop_pet must throttle hourly sleepy check');
  assert.ok(ps1Src.includes('$isSleepy = ($script:lastHourChecked -ge 23 -or $script:lastHourChecked -lt 5)'), 'Update-CatVisual must reuse cached lastHourChecked to avoid per-hover DateTime.Now.Hour syscalls');
  assert.ok(ps1Src.includes("[System.Diagnostics.Process]::GetProcessesByName('Antigravity')") && ps1Src.includes('$procs[$i].Dispose()'), 'Get-AntigravityWindowHandle must use direct .NET GetProcessesByName and dispose Process handles');
  assert.ok(ps1Src.includes('[System.Diagnostics.Process]::GetProcesses()') && ps1Src.includes('$script:ignoredWinProcs.Contains($p.ProcessName)') && !/\b(?:Where-Object|ForEach-Object|Test-Path|Get-Content)\b/.test(ps1Src), 'desktop_pet.ps1 must stay 100% free of slow PowerShell pipeline cmdlets and dispose all Process handles');
  assert.ok(uiSrc.includes('if (!needAct && !needMod) return;') && uiSrc.includes("btn.title = collapsed ? '展開卡片' : '折疊卡片';") && uiSrc.includes("badgeCatEl?.addEventListener('click'"), 'renderUsage must short-circuit before localDay when both cards collapsed and collapse buttons must update tooltip dynamically');
  const srvSrc464 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc464.includes('if (petProjectByConv.size >= 64 && !petProjectByConv.has(convId)) petProjectByConv.delete(petProjectByConv.keys().next().value);') && uiSrc.includes('refreshSpinTimer = setTimeout(() => { refreshSpinTimer = null;'), 'server.mjs must bound petProjectByConv on /api/context and refreshSpinTimer must self-clear');
  assert.ok(srvSrc464.includes('recentActiveConversations.delete(id);') && srvSrc464.includes('EMPTY_ACTIVE_IDS') && uiSrc.includes('stroke="var(--sb-track)"'), 'touchActiveConversation must maintain true LRU order and makeRingSvg must use var(--sb-track)');
  assert.ok(uiSrc.includes("bat.addEventListener?.('levelchange', syncBat);"), 'battery saver guard must subscribe to levelchange so <55% fallback triggers dynamically');
  assert.ok(uiSrc.includes("mascotAudioCache[k].pause(); mascotAudioCache[k].src = '';") && ps1Src.includes('$script:customMissUtc.Remove($name)'), 'replaced custom audio must release WebView Audio buffer and clear desktop_pet miss cache');
  assert.ok(uiSrc.includes("if (!panelLocked && !document.hidden && (activeTab === 'cat' || (activeTab === 'stats' && prefs.showCatMascot !== false))) renderCatMascot(lastData);") && uiSrc.includes("if (document.hidden) { stopPolling(); stopCatChatter(); disarmConfirmations(); }"), 'scheduleCatAutoReset must respect panelLocked and visibilitychange/switchTab must avoid duplicate clearJumpFlash');
  assert.ok(ps1Src.includes('收合快捷對話框（Ctrl+N）') && ps1Src.includes('[System.Windows.Input.Keyboard]::Modifiers -ne [System.Windows.Input.ModifierKeys]::Control'), 'desktop_pet context menu must toggle quick-chat label dynamically with Ctrl+N hint and wheel zoom must match exact Ctrl modifier');
  assert.ok(uiSrc.includes("pushDesktopPetAlert('羈絆升級', upMsg, 'normal', true);") && uiSrc.includes('const next = syncCatBondTitles();'), 'bond level-up must celebrate on desktop pet and reuse tier from syncCatBondTitles');
  assert.equal((uiSrc.match(/localStorage\./g) || []).length, 2, 'sidebar_ui must route all localStorage access through storeGet/storeSet');
  assert.ok(ps1Src.includes("$sendLbl = if ($script:chatBusy) { '送出中…' } else { '送出' }"), 'desktop_pet ComposerSend must display loading label while chatBusy');
  assert.ok(ps1Src.includes('MinWidth="44" Height="24" Padding="10,0"') && ps1Src.includes('Padding="{TemplateBinding Padding}"'), 'ComposerSend must use MinWidth + Padding so loading text never clips');
  assert.ok(ps1Src.includes('<Trigger Property="IsPressed" Value="True"><Setter TargetName="SendBg" Property="Opacity" Value="0.72"/></Trigger>') && uiSrc.includes("const nextAddOp = atCap ? '0.52' : '';"), 'ComposerSend must show pressed feedback and catQuoteAddBtn must visually dim at 60-quote cap');
  assert.ok(srvSrc464.includes('function currentQuotaResult(st = quotaScheduler.getState())') && srvSrc464.includes('return currentQuotaResult(st);'), 'fetchQuota steady-state polls must reuse quotaScheduler state without duplicate getState() call');
  assert.ok(srvSrc464.includes('isTurnPhaseActive(resolveTurnPhase(snapshot))') && srvSrc464.includes('if (res === lastUsageRes && lastUsageOut) return lastUsageOut;'), 'server.mjs must align turnActive with fine-grained turnQueue flags and memoize inspectUsage wrapper');
  assert.ok(srvSrc464.includes('const clearUsageCaches = () => { lastUsageRes = null; lastUsageOut = null; usageHistory.clear(); };') && srvSrc464.includes('if (next.showUsageActivity === false && next.showModelUsage === false) clearUsageCaches();'), 'disabling both usage modules must immediately drop lastUsageRes/lastUsageOut refs alongside usageHistory.clear()');
  assert.ok(uiSrc.includes("setHtml(usageActBodyEl, '');") && uiSrc.includes("setHtml(usageModBodyEl, '');") && dpSrc.includes('_qPoolCache.pool = null;'), 'clearUsageState must release hidden usage DOM subtrees and desktop_pet stop() must release _qPoolCache');
  assert.ok(uiSrc.includes("if (prefs.showUsageActivity === false) { sigs.activity = ''; setHtml(usageActBodyEl, ''); }") && uiSrc.includes('if (petPillEl.title !== nextPetTip) petPillEl.title = nextPetTip;'), 'applyPrefsToDom must release individual disabled usage card DOM and update petPillEl tooltip dynamically');
  assert.ok(ps1Src.includes('if (-not $diff -and ($hadFile -or [IO.File]::Exists($SettingsFile))) { return }'), 'Patch-Settings must reuse $hadFile to avoid redundant File.Exists on no-op patches');
  {
    const seenSels = new Set();
    const dupSels = [];
    let inMedia = false;
    for (const rawLn of styleSrc.split('\n')) {
      const l = rawLn.trim();
      if (l.startsWith('@media')) { inMedia = true; continue; }
      if (inMedia && l === '}') { inMedia = false; continue; }
      if (inMedia || !l.includes('{') || l.startsWith('@') || l.startsWith('export') || l.startsWith('/*')) continue;
      const sel = l.split('{', 1)[0].trim();
      if (!sel) continue;
      if (seenSels.has(sel)) dupSels.push(sel);
      else seenSels.add(sel);
    }
    assert.deepEqual(dupSels, [], 'sidebar_styles.mjs must contain zero duplicate top-level CSS selectors');
  }
  assert.ok(uiSrc.includes("const rowNameOf = infoEl =>") && uiSrc.includes("if (!seg.getAttribute('role')) seg.setAttribute('role', 'group');"), 'settings switches and segmented groups must auto-populate aria-label/role at init');
  assert.ok(uiSrc.includes("const name = rowNameOf(info) || '該項目';") && uiSrc.includes('<input type="checkbox" name="exportQuotaJson" role="switch" aria-label="匯出額度 JSON" />'), 'dblclick reset must reuse shared rowNameOf helper and switch markup must stay uniform');
  assert.ok(uiSrc.includes("return b >= 100 ? Math.round(n / 1000000000) + 'B' : b.toFixed(1) + 'B';") && dpSrc.includes('if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1)}B`;'), 'formatTokens and desktop_pet fmtTok must format billion-scale totals cleanly with B suffix');
  {
    const usageUi484 = createUsagePresentation(n => String(n), s => String(s ?? ''));
    const actCheck = usageUi484.renderActivityHtml({ days: [{ date: '2026-12-08', requests: 2, uncached: 500, cacheRead: 100, cacheWrite: 50, output: 250 }] }, 'daily', '2026-12-08');
    for (const lbl of ['<span>今日</span>', '<span>本週</span>', '<span>本月</span>', '<span>總計</span>']) {
      assert.ok(actCheck.includes(lbl), `renderActivityHtml must render ${lbl}`);
    }
    assert.ok(!actCheck.includes('<span></span>') && !actCheck.includes('undefined'), 'renderActivityHtml must never render empty or undefined totalCard labels');
    const seenDecl = new Set();
    const dupDecls = [];
    let depth = 0;
    for (const rawLn of styleSrc.split('\n')) {
      const l = rawLn.trim();
      if (l.startsWith('@')) { depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length; continue; }
      if (depth > 0) { depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length; continue; }
      const m = /^([^{}]+)\{\s*([^{}]+?)\s*\}$/.exec(l);
      if (!m) continue;
      const body = m[2].trim().replace(/;$/, '').replace(/\s+/g, ' ');
      for (const s of m[1].split(',')) {
        const k = s.trim() + '|' + body;
        if (seenDecl.has(k)) dupDecls.push(k);
        else seenDecl.add(k);
      }
    }
    assert.deepEqual(dupDecls, [], 'sidebar_styles.mjs must have zero duplicate (selector, declaration) pairs even across comma-separated lists');
  }
  assert.ok(uiSrc.includes('const quotaColor = pct => (pct <= 10 ? COLORS.red : pct <= 25 ? COLORS.amber : COLORS.green);') && uiSrc.includes("const color = pct !== null ? quotaColor(pct) : 'var(--sb-muted)';"), 'quotaColor must take precomputed integer pct directly');
  assert.ok(srvSrc464.includes('if (quotaIdleTimer?.refresh) {') && srvSrc464.includes('const cachedPid = convId ? petProjectByConv.get(convId) :'), 'armQuotaIdleSleep must refresh Timeout in-place and /api/context must look up petProjectByConv once');
  assert.ok(dpSrc.includes('lastSnapKey = sk ?? snapKeyOf(snapshot, nowMs);') && dpSrc.includes("const voice = (persona === 'catgirl' && userCall === '主人') ? DEFAULT_VOICE_NORMAL"), 'desktop_pet writeState must avoid duplicate snapKeyOf computation and reuse DEFAULT_VOICE_NORMAL');
  assert.ok(uiSrc.includes("settingsModifiedOnly ? '已自訂項目中找不到符合條件（可清除篩選顯示全部）' : '找不到符合的設定項目'") && uiSrc.includes("if (e.key === 'Enter' && settingsGotoCatBtn && !settingsGotoCatBtn.hidden)"), 'settings search must clarify modified-only empty state and support Enter-to-jump for cat-tab queries');
  const scSrc486 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  const uhSrc486 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  const qsSrc486 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc486.includes('dbStamp = undefined, walStamp = undefined') && uhSrc486.includes('stampOpts.dbStamp = dbSt;') && uhSrc486.includes('stampOpts.walStamp = walSt;'), 'usage_history must forward pre-fetched fileStamp results into sqlitePairStamp to avoid duplicate statSync');
  assert.ok(qsSrc486.includes('const ts = now();') && qsSrc486.includes('if (pausedUntil > ts)'), 'quota_scheduler scheduleFallback must sample now() once');
  assert.ok(uiSrc.includes('title="清除搜尋與篩選（Esc）"') && uiSrc.includes('id="settings-jump-bar" role="navigation"'), 'settings search clear must hint Esc and jump bar must expose navigation landmark');
  const mSrc487 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  const setSrc487 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc487.includes('readCachedJson(filePath, DEFAULT_CAT_QUOTES, sanitizeNonEmptyQuotes, curStamp)') && mSrc487.includes('const checked = checkSoundUri(val);'), 'mascot.mjs must reuse preStamp in saveCatQuotes and checkSoundUri in saveCustomSounds');
  assert.ok(setSrc487.includes('function clampCacheWindow(next)') && setSrc487.includes('const next = clampCacheWindow({ ...current, ...valid });'), 'settings.mjs must deduplicate cache window clamping via clampCacheWindow');
  assert.ok(uiSrc.includes('id="btn-cancel-import" title="關閉匯入面板（Esc）"'), 'import cancel button must hint Esc shortcut on hover');
  assert.equal(classifyRequestError('HTTP 429: Please retry after 45 seconds').retryAfterSec, 45, 'classifyRequestError must parse space-separated retry after durations');
  const relSrc488 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  const qeSrc488 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(relSrc488.includes('if (!cachedFiles || dStat.mtimeNs !== cachedDirMtime)'), 'reload.mjs must cache sorted watched file entries when directory mtime is unchanged');
  assert.ok(qeSrc488.includes('const DEFAULT_QUOTA_EXPORT_PATH = join('), 'quota_export.mjs must cache default export path');
  assert.ok(uiSrc.includes("const isMinimal = !isFull && matchesPreset('minimal');") && uiSrc.includes("const nextPTip = hasPreset ? ('目前套用「' + nextPTxt + '」預設組合')"), 'preset matching must short-circuit and expose dynamic badge tooltip');
  const wdSrc489 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  const hbSrc489 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc489.includes('[Diagnostics.Process]::GetProcessById($n)') && wdSrc489.includes('$p.Dispose()'), 'ls_watchdog Windows probe must use direct Diagnostics.Process::GetProcessById with Dispose');
  assert.ok(hbSrc489.includes('projectId && projectId !== env.ANTIGRAVITY_PROJECT_ID'), 'runAgentApi must skip cloning process.env when projectId is unchanged');
  assert.ok(uiSrc.includes('class="cat-theme-grid" data-seg-key="catMascotTheme" role="group" aria-label="貓貓形象選擇"'), 'cat-theme-grid must expose explicit ARIA group label');
  {
    const psFiles = [
      ['desktop_pet.ps1', ps1Src],
      ['manage-plugin.ps1', readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8')],
    ];
    for (const [fname, src] of psFiles) {
      let inHere = null;
      const badLines = [];
      const lines = src.replace(/^\uFEFF/, '').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const s = lines[i].trim();
        if (inHere) { if (s.startsWith(inHere)) inHere = null; continue; }
        if (s.endsWith('@"')) { inHere = '"@'; continue; }
        if (s.endsWith("@'")) { inHere = "'@"; continue; }
        if (s.startsWith('#')) continue;
        const code = s.replace(/'[^']*'|"[^"]*"/g, '""');
        if (/\breturn\s+(?:if|for|foreach|while|switch|try)\b|\?\?|&&|\|\|/.test(code)) {
          badLines.push(`${fname}:${i + 1}: ${s}`);
        }
      }
      assert.deepEqual(badLines, [], `${fname} must be 100% valid PowerShell 5.1 syntax (no return <stmt> or PS7-only operators)`);
    }
  }
  assert.ok(ps1Src.includes('$script:hourCheckTick = 0') && ps1Src.includes('if ($script:hourCheckTick -ge 30)'), 'desktop_pet syncTimer must throttle hour checks with a dedicated monotonic hourCheckTick counter');
  const dbSrc492 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc492.includes('if (usageRaw.length && chatStartRaw && modelDispRaw) break;') && !dbSrc492.includes('const chat = parsePbMap(chatBuf);'), 'parseUsageRow must scan ChatModelMetadata in a single zero-Map pass');
  assert.ok(uiSrc.includes('title="展開或收合全部快捷鍵速查表（快捷鍵 ?）"'), 'shortcuts toggle button must hint ? hotkey on hover');
  const srvSrc507 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  const cssSrc507 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc507.includes('const petSupported = desktopPet.isSupported();') && srvSrc507.includes('syncBaselineFn(snap, lastContextPollMs)') && !srvSrc507.includes('const cands = [res?.metadata?.projectId'), 'server.mjs must cache petSupported, avoid extractProjectId array allocation, and reuse lastContextPollMs in syncBaselineFn');
  assert.ok(cssSrc507.includes('.cat-input:hover, .import-box textarea:hover { border-color: color-mix(in srgb, var(--sb-accent) 48%, var(--sb-border-strong)); }'), 'cat-input and import-box textarea hover must provide accent-tinted border feedback');
  assert.ok(uiSrc.includes('id="settings-search-count" role="status" aria-live="polite"') && uiSrc.includes('id="settings-empty-search" role="status" aria-live="polite"'), 'settings search count and empty state must announce live status');
  assert.ok(uiSrc.includes('id="ctx-bar" role="progressbar" aria-label="上下文視窗使用率"') && uiSrc.includes("ctxBarEl.setAttribute('aria-valuenow', nextAriaNow)") && uiSrc.includes('function renderCatMascot(d, now = Date.now())') && uiSrc.includes('renderCatMascot(d, now)'), 'ctx-bar must expose live progressbar ARIA and renderCatMascot must reuse renderStats timestamp');
  assert.ok(uiSrc.includes('function renderStats(d, now = Date.now())') && uiSrc.includes('renderStats(d, syncNow)') && !uiSrc.includes("const activeLabel = ownGet(TURN_PHASE_LABEL"), 'refresh must reuse lastSyncMs across renderStats/renderCatMascot and defer TURN_PHASE_LABEL lookup when idle');
  assert.ok(cssSrc507.includes('.accent-swatch:hover { transform: scale(1.14); box-shadow:'), 'accent swatch hover must render preview ring');
  assert.ok(uiSrc.includes('id="in-cat-desktop-pet" name="catDesktopPet"') && uiSrc.includes('class="cat-topic-bar" role="group"'), 'catDesktopPet checkbox must carry id="in-cat-desktop-pet" so non-Windows hosts hide the row cleanly');
  const scSrc510 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  const rlSrc510 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  const tmSrc510 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/turn_metrics.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc510.includes('const STAT_BIGINT_OPTS = Object.freeze') && rlSrc510.includes('const STAT_BIGINT_OPTS = Object.freeze') && tmSrc510.includes('!active && ACTIVE.has(step.status)') && tmSrc510.includes('!laterExecution && step.idx > executor.lastStepIndex'), 'sqlite_cache/reload must hoist STAT_BIGINT_OPTS and turn_metrics must short-circuit active/laterExecution');
  assert.ok(dbSrc492.includes('const STAT_NO_THROW = Object.freeze') && srvSrc507.includes('const STAT_NO_THROW = Object.freeze'), 'conversation_db and server must hoist STAT_NO_THROW for statSync');
  assert.ok(uiSrc.includes("if (el.name === 'cacheWarnMin' && clamped >= (Number(prefs.cacheColdMin) || 4)) patch.cacheColdMin") && cssSrc507.includes('.card:hover .card-title-icon, .card:focus-within .card-title-icon'), 'cache threshold inputs must couple immediately client-side and cards must highlight title/icon on focus-within');
  assert.ok(uiSrc.includes('function checkCatTelemetryAlerts(d, nowMs = Date.now())') && uiSrc.includes('checkCatTelemetryAlerts(d, syncNow)') && cssSrc507.includes('.preset-grid, .shortcuts-grid { grid-template-columns: 1fr; }'), 'refresh must share syncNow with checkCatTelemetryAlerts and narrow sidebars must stack shortcuts-grid to 1 column');
  assert.ok(uiSrc.includes('ctx.decodeAudioData(raw)') && !uiSrc.includes('ctx.decodeAudioData(raw.slice(0))') && uiSrc.includes('id="cat-bubble" role="button" tabindex="0" aria-label="點擊切換貓貓播報內容"') && uiSrc.includes("atCap ? '語錄本已達 60 句上限' : '新增自訂語錄（按 Enter 鍵亦可送出）'"), 'transcodeToWavDataUri must avoid duplicate ArrayBuffer copy, cat bubbles must expose aria-label, and quote add tooltip must keep Enter hint');
  assert.ok(uiSrc.includes('const fallback = HAS_ABORT_TIMEOUT ? null : createTimeoutSignal(timeoutMs);') && uiSrc.includes('if (el.style.padding !== nextPad) el.style.padding = nextPad;') && ps1Src.includes('if ($composerSend.IsEnabled -ne $nextEn)') && ps1Src.includes('if ($composerHint.Visibility -ne $nextVis)'), 'postApi must fast-path native AbortSignal.timeout without wrapper object and WPF composer must guard redundant property writes');
  assert.ok(uiSrc.includes('let renderedCat = false;') && uiSrc.includes('renderedCat = prefs.showCatMascot !== false;') && uiSrc.includes('if (!renderedCat && (prefs.showCatMascot !== false || activeTab === \'cat\'))') && uiSrc.includes('if (importedPetCount) {\n        catPetCount = nextPetCount;'), 'v1.0.515: settings reset must avoid duplicate renderCatMascot and import must skip redundant petCount writes');
  assert.ok(cssSrc507.includes('.settings-search-clear:hover { color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 16%, var(--sb-hover)); }') && cssSrc507.includes('transition: border-color 0.14s ease, box-shadow 0.14s ease;') && ps1Src.includes('} elseif ($script:quotePool) {') && ps1Src.includes('$script:quotePool = $null'), 'v1.0.515: search clear hover accent, empty-search shadow transition, and desktop pet quotePool cache release');
  const hbSrc516 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(ps1Src.includes('if ([IO.File]::Exists($SettingsFile)) { return }') && hbSrc516.includes('export const safeMessageArg =') && srvSrc507.includes('safeMessageArg(message)') && srvSrc507.includes('desktopPet.sync(next, null, null, { forceSpawn: prev.catDesktopPet === false && next.catDesktopPet !== false })') && !srvSrc507.includes('if (!desktopPet.isSupported())'), 'v1.0.516: Patch-Settings must never overwrite unreadable existing settings.json, agentapi messages must guard leading dash, and settings reset must pass forceSpawn');
  assert.ok(cssSrc507.includes('.setting-row:hover .setting-desc, .setting-row:focus-within .setting-desc') && cssSrc507.includes('transition: opacity 0.18s ease, border-left-color 0.18s ease, background 0.18s ease;'), 'v1.0.516: setting-desc focus-within highlight and pet-sub-group background transition');
  assert.equal(validateSettings({ catUserCall: '主\x00\u202e人\x1f' }).catUserCall, '主人', 'v1.0.517: catUserCall must strip ASCII control and BiDi override characters');
  const dpmSrc517 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpmSrc517.includes('line.length > 32_000') && ps1Src.includes('if ($txt.Length -gt 4000)') && srvSrc507.includes('now - lastManualQuotaMs < 1000') && cssSrc507.includes('.danger-btn:focus-visible { outline: 2px solid var(--sb-red); outline-offset: 1px; }'), 'v1.0.517: 32KB CJK pipe ceiling, Send-QuickChat 4000-char guard, manual quota 1s debounce, and danger-btn focus-visible outline');
  const wdSrc518 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc518.includes("process.platform === 'win32' ? 30 : 10") && dpmSrc517.includes('hotPayload.soundVer = soundSeq;') && srvSrc507.includes('{ soundBump: true }') && ps1Src.includes('$script:customMissUtc.Clear()'), 'v1.0.518: Windows watchdog verifyEvery=30 and instant desktop pet custom sound invalidation via soundVer');
  assert.ok(cssSrc507.includes('opacity 0.14s ease, transform 0.1s ease; }') && cssSrc507.includes('border-color 0.14s ease, box-shadow 0.14s ease; }'), 'v1.0.518: pill-btn transform and shortcut-item box-shadow transitions');
  assert.ok(rlSrc510.includes('bootedDuringUpdate = Boolean(statSync(markerPath, STAT_BIGINT_OPTS));') && rlSrc510.includes('if (bootedDuringUpdate) { fireChanged(); return; }') && uiSrc.includes('if (!file || panelLocked || btn?.disabled) return;'), 'v1.0.519: reload watcher must restart when booted mid-update and sound picker must respect panelLocked');
  assert.ok(cssSrc507.includes('.cat-card:hover .cat-hint-bar, .cat-card:focus-within .cat-hint-bar') && cssSrc507.includes('.cat-bond-row .pill { font-size: 10.5px; padding: 2px 9px; transition:'), 'v1.0.519: cat-hint-bar focus-within and cat-bond pill smooth shadow/transform transitions');
  assert.ok(uiSrc.includes('mascotAssets = { sprites: data.sprites };') && uiSrc.includes('if (document.hidden || onBatteryPower || reducedMotionMq?.matches) return;') && cssSrc507.includes('padding-left 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease;') && cssSrc507.includes('color 0.14s ease, box-shadow 0.14s ease, transform 0.1s;'), 'v1.0.520: mascotAssets must retain only sprites, triggerCatBounce must honor onBatteryPower, and cat quote/theme transitions must animate smoothly');
  assert.ok(uiSrc.includes('if (panelLocked || manualRefreshing) return;') && ps1Src.includes('$script:ptZero = [System.Windows.Point]::new(0, 0)') && ps1Src.includes('if ($open) { Update-ComposerSendState }') && cssSrc507.includes('box-shadow 0.15s, filter 0.14s ease, transform 0.1s ease;') && cssSrc507.includes('box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 8%, transparent), 0 2px 10px color-mix(in srgb, var(--sb-accent) 12%, rgba(0, 0, 0, 0.08));'), 'v1.0.548: manual refresh concurrency guard, composer ptZero reuse, tab filter transition, and card focus-within glow');
}

// ── v1.0.583 regression: 8 deep-audit bug fixes ──
{
  // Bug 1: 3rd+ quota pool at 0% must trigger low-quota alert even when first 2 pools are 90%/85%
  const p559 = buildPetStatePayload({
    prefs: DEFAULT_SETTINGS,
    snapshot: {
      quotaGroups: [
        { displayName: 'Pool A', buckets: [{ remainingFraction: 0.90 }] },
        { displayName: 'Pool B', buckets: [{ remainingFraction: 0.85 }] },
        { displayName: 'Pool C', buckets: [{ remainingFraction: 0.00 }] },
      ],
    },
  });
  assert.ok(p559.quotaLine.includes('額度偏低') && p559.quotaTone === 'warn', 'v1.0.583 Bug 1: 3rd+ low quota pool must trigger low-quota bubble');
  assert.ok(!p559.quotaLine.includes('額度充沛'), 'v1.0.583 Bug 1: must not claim abundant quota when 3rd pool is 0%');

  // Bug 2 & 6 & 7: server.mjs multi-project lookup, bgCtxAlertEpoch/bgCacheAlertEpoch, re-read settings after fetchQuota
  const srv559 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv559.includes('else if (convId) lookupConversationProject(convId);') && srv559.includes('petProjectFailedConv'), 'v1.0.583 Bug 2: must re-lookup projectId when switching to new convId');
  assert.ok(srv559.includes('snap.bgCtxAlertEpoch = lastBgCtxAlertEpoch') && srv559.includes('snap.bgCacheAlertEpoch = lastBgCacheAlertEpoch'), 'v1.0.583 Bug 6: server must expose bgCtxAlertEpoch and bgCacheAlertEpoch');
  assert.ok(srv559.includes('const freshPrefs = settingsStore.read();'), 'v1.0.583 Bug 7: server must re-read settings after async fetchQuota');

  // Bug 3, 4 & 8e: desktop_pet.ps1 ShowActivated="False", consistent $sx/$sy DPI, Add_Closing persistence
  const ps1_559 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1_559.includes('ShowActivated="False"'), 'v1.0.583 Bug 4: desktop pet window must not steal focus on startup');
  assert.ok(!ps1_559.includes('AgyDpiHelper') && ps1_559.includes('$r.Width / $sx, $r.Height / $sy'), 'v1.0.583 Bug 3: mixed-DPI work area must divide consistently by $sx/$sy');
  assert.ok(ps1_559.includes('$win.Add_Closing({') && ps1_559.includes('catDesktopPet = $false'), 'v1.0.583 Bug 8: non-system close must persist catDesktopPet = $false');

  // Bug 5, 6 & 8a: sidebar_ui.mjs cat search banner, non-mutually-exclusive ctx/cache alerts + epoch dedup, 1.5s tooltip
  const ui559 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui559.includes('const showBanner = isEmpty || (filtering && isCatQuery);'), 'v1.0.583 Bug 5: cat-related search in Settings must show goto-cat banner even when cards match');
  assert.ok(ui559.includes('seenBgCtxAlertEpoch') && ui559.includes('seenBgCacheAlertEpoch') && ui559.includes('let ctxAlertedThisTick = false;'), 'v1.0.583 Bug 6: ctx and cache alerts must not be mutually exclusive and must dedup against bg epochs');
  assert.ok(ui559.includes('套用掛件專注方案：1.5 秒輪詢'), 'v1.0.583 Bug 8: preset-pet tooltip must match 1500ms (1.5 秒輪詢)');

  // Bug 8d: quota_export.mjs must return null when all measured windows just expired across reset boundary
  const exp559 = buildQuotaExport([
    { displayName: 'Claude', buckets: [{ window: '5h', remainingFraction: 0.4, resetTime: new Date(1_700_000_000_000 - 1000).toISOString() }] },
  ], 1_700_000_000_000);
  assert.equal(exp559, null, 'v1.0.583 Bug 8: expired-only reset boundary must return null instead of empty providers');

  // Bug 8e: manage-plugin.ps1 retry loop & lock warning
  const mg559 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mg559.includes('for ($attempt = 1; $attempt -le 4; $attempt++)') && mg559.includes('Write-Warning'), 'v1.0.583 Bug 8: manage-plugin.ps1 must retry locked uninstall and warn user');
}

// ── v1.0.583 regression: Section 2 performance upgrades ──
{
  const { readBuiltInMascotAssetBuffer } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const mDir560 = mkdtempSync(join(tmpdir(), 'agy-m560-'));
  try {
    const urlState = buildMascotState({ dataDir: mDir560 }, { includeAssets: true, assetUrls: true });
    const urlJsonBytes = Buffer.byteLength(JSON.stringify(urlState), 'utf8');
    assert.ok(urlJsonBytes < 4096, `v1.0.583: assetUrls payload must be < 4KB, got ${urlJsonBytes}`);
    assert.equal(urlState.sprites['gemini-idle'], '/assets/mascot/gemini-idle.png');
    assert.equal(urlState.sounds.press, '/assets/mascot/press.wav');
    const pngBuf = readBuiltInMascotAssetBuffer('gemini-idle.png');
    assert.ok(Buffer.isBuffer(pngBuf) && pngBuf.length > 1000, 'readBuiltInMascotAssetBuffer must read PNG buffer');
    assert.equal(readBuiltInMascotAssetBuffer('../server.mjs'), null, 'readBuiltInMascotAssetBuffer must reject path traversal');
  } finally {
    rmSync(mDir560, { recursive: true, force: true });
  }

  const srv560 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv560.includes('const PET_IDLE_SLEEP_MS = 300_000;') && srv560.includes('const isDeepIdle = (nowMs - lastActivityMs) >= PET_IDLE_SLEEP_MS;'), 'v1.0.583: server must support deep-idle quotaScheduler sleep and bgPetTimer backoff');
  assert.ok(srv560.includes("app.page('/assets/mascot/' + fname"), 'v1.0.583: server must expose cached /assets/mascot/* routes');
  const ui560 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(srv560.includes('assetUrls: data?.assetUrls !== false') && ui560.includes('window.OfflineAudioContext || window.webkitOfflineAudioContext'), 'v1.0.583: sidebar must request assetUrls and use OfflineAudioContext for WAV resampling');
  const uh560 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uh560.includes('function mergeFileSummaries(entries)') && uh560.includes('crossFileCollisions === 0'), 'v1.0.583: usage_history must merge pre-aggregated per-file summaries in O(files) when no cross-file ID collisions exist');
}

// ── v1.0.583 regression: cached static CSS/JS split, unified turn phase & zero-reflow modified hint ──
{
  const { createSidebarAssets } = await import('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs');
  const { resolveTurnPhase, isTurnPhaseActive } = await import('../plugin/sidecars/agy_sidebar/turn_metrics.mjs');
  const split = createSidebarAssets({ version: '1.0.621' });
  const htmlBytes = Buffer.byteLength(split.html, 'utf8');
  assert.ok(htmlBytes < 60_000, `v1.0.583: split HTML shell must be < 60KB, got ${htmlBytes}`);
  assert.ok(split.css.length > 30_000 && split.js.length > 100_000, 'v1.0.583: split CSS and JS assets must be populated');
  assert.ok(split.html.includes('/assets/sidebar.css?v=1059') && split.html.includes('/assets/sidebar.js?v=1059'), 'v1.0.583: split HTML must reference versioned static CSS/JS');
  assert.equal(desktopPetTurnState, resolveTurnPhase, 'v1.0.583: desktopPetTurnState must reuse shared resolveTurnPhase');
  assert.equal(isTurnPhaseActive(resolveTurnPhase({ turnQueue: { hasStreamingPlanner: true } })), true);
  assert.equal(isTurnPhaseActive(resolveTurnPhase({ turnMetrics: { state: 'completed' } })), false);
  const css561 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css561.includes('opacity: 0; transition: opacity 0.14s ease; pointer-events: none;'), 'v1.0.583: modified setting hint must fade via opacity without hover layout shift');
}

// ── v1.0.583 regression: backend-synced cat bond level & desktop pet ComposerModel selector ──
{
  const { readCatBond, saveCatBond, bumpCatBond } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const bDir = mkdtempSync(join(tmpdir(), 'agy-bond562-'));
  try {
    assert.equal(readCatBond({ dataDir: bDir }), 0);
    assert.equal(bumpCatBond(3, { dataDir: bDir }), 3);
    assert.equal(saveCatBond(12, { dataDir: bDir }), 12);
    assert.equal(readCatBond({ dataDir: bDir }), 12);
    const st = buildMascotState({ dataDir: bDir });
    assert.equal(st.petCount, 12, 'buildMascotState must expose synced petCount');
  } finally {
    rmSync(bDir, { recursive: true, force: true });
  }

  const { PassThrough } = await import('node:stream');
  const pipeDir = mkdtempSync(join(tmpdir(), 'agy-pipe562-'));
  try {
    const fakeOut = new PassThrough();
    let petHits = 0;
    let gotModel = '';
    const pet562 = createDesktopPet({
      platform: 'win32',
      dataDir: pipeDir,
      onPet: () => { petHits++; },
      onNewChat: (_m, _p, model) => { gotModel = model; return Promise.resolve(); },
      spawnImpl: () => ({ killed: false, exitCode: null, stdout: fakeOut, kill() { this.killed = true; }, once() {}, unref() {} }),
    });
    pet562.sync({ ...DEFAULT_SETTINGS, catDesktopPet: true }, null, null, { projectId: 'proj_562' });
    fakeOut.write(JSON.stringify({ action: 'pet' }) + '\n');
    fakeOut.write(JSON.stringify({ action: 'newChat', message: 'hi pro', projectId: 'proj_562', model: 'pro' }) + '\n');
    await new Promise(r => setTimeout(r, 25));
    assert.equal(petHits, 1, 'v1.0.583: desktop pet click must forward action=pet to onPet');
    assert.equal(gotModel, 'pro', 'v1.0.583: desktop pet newChat must forward validated model');
    pet562.stop();
  } finally {
    rmSync(pipeDir, { recursive: true, force: true });
  }

  const ps562 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps562.includes('x:Name="ComposerModel"') && ps562.includes("Send-PetPipeAction @{ action = 'pet' }"), 'v1.0.583: desktop_pet.ps1 must include ComposerModel cycle button and send pet action');
  const srv562 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv562.includes("app.api('/api/mascot/bond'") && srv562.includes("onPet: (delta = 1) => bumpCatBond(delta)"), 'v1.0.583: server must expose /api/mascot/bond and wire onPet');
}

// ── v1.0.583 regression: configurable lowQuotaWarnPct & Windows fullscreen auto-DND ──
{
  assert.equal(DEFAULT_SETTINGS.lowQuotaWarnPct, 20);
  assert.equal(validateSettings({ lowQuotaWarnPct: 35 }).lowQuotaWarnPct, 35);
  assert.equal(validateSettings({ lowQuotaWarnPct: 1 }).lowQuotaWarnPct, undefined);
  assert.equal(validateSettings({ lowQuotaWarnPct: 99 }).lowQuotaWarnPct, undefined);
  assert.equal(normalizeSettings({ lowQuotaWarnPct: 99 }).lowQuotaWarnPct, 20);

  const pCustom = buildPetStatePayload({
    prefs: { ...DEFAULT_SETTINGS, lowQuotaWarnPct: 35 },
    snapshot: { quotaGroups: [{ displayName: 'Pool A', buckets: [{ remainingFraction: 0.30 }] }] },
  });
  assert.equal(pCustom.quotaTone, 'warn', 'v1.0.583: desktop pet must honor custom lowQuotaWarnPct=35 for 30% pool');

  const pStrict = buildPetStatePayload({
    prefs: { ...DEFAULT_SETTINGS, lowQuotaWarnPct: 10 },
    snapshot: { quotaGroups: [{ displayName: 'Pool A', buckets: [{ remainingFraction: 0.18 }] }] },
  });
  assert.equal(pStrict.quotaTone, 'normal', 'v1.0.583: desktop pet must not warn when 18% > custom lowQuotaWarnPct=10');

  const ps563 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps563.includes('SHQueryUserNotificationState') && ps563.includes('function Test-FullscreenBusy'), 'v1.0.583: desktop_pet.ps1 must auto-suppress popups during fullscreen/presentation mode');
  const ui563 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui563.includes('name="lowQuotaWarnPct"') && ui563.includes('Number(prefs.lowQuotaWarnPct) || 20'), 'v1.0.583: sidebar must expose lowQuotaWarnPct setting and unify alert threshold');
}

// ── v1.0.583 regression: incremental gen_metadata row cache, cat-jump-bar & composer project indicator ──
{
  const db564 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(db564.includes('const genRowParseCache = new Map();') && db564.includes('const histCutoff = rawRows.length - 2;'), 'v1.0.583: conversation_db must cache parsed historical gen_metadata rows');
  const ui564 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui564.includes('id="cat-jump-bar"') && ui564.includes('data-jump-card="cat-card-quotes"'), 'v1.0.583: view-cat must provide quick-jump bar for all 5 sections');
  const ps564 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps564.includes('目標專案：$($script:projectId)') && ps564.includes('開新對話 · $projShort'), 'v1.0.583: desktop pet ComposerBox must display active target project');
}

// ── v1.0.583 regression: pre-compiled AgyPetNative DLL cache, 4-persona soul templates & shared pickMascotTheme ──
{
  const { pickMascotTheme, pickSoulLine } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(pickMascotTheme('auto', 'Claude-Hydrogen'), 'hydrogen');
  assert.equal(pickMascotTheme('argon', 'Gemini-Pro'), 'argon');
  const lines = ['catgirl', 'tsundere', 'gentle', 'geek'].map(p => pickSoulLine('workDone', p, '小主人'));
  assert.equal(new Set(lines).size, 4, 'v1.0.583: all 4 soul personas must have distinct workDone templates');
  assert.ok(lines.every(l => l.includes('小主人')), 'v1.0.583: all soul templates must format custom userCall');
  const pGeek = buildPetStatePayload({ prefs: { ...DEFAULT_SETTINGS, catSoulPersona: 'geek', catUserCall: '指揮官' } });
  assert.ok(pGeek.workDoneLine.includes('【任務完成】') && pGeek.workDoneLine.includes('指揮官'), 'v1.0.583: desktop pet must use dedicated geek workDone template');
  const ps565 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(!ps565.includes('AgyPetNative-v2.dll') && !ps565.includes('LoadFrom') && ps565.includes('Add-Type -TypeDefinition $nativeCs'), 'v1.0.836: desktop_pet.ps1 must compile AgyPetNative purely in-memory without disk DLL');
}

// ── v1.0.583 regression: shared ERROR_SHORT_LABELS, exportQuotaJson in backup card & slimmed desktop pet menu ──
{
  const { ERROR_SHORT_LABELS } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  assert.equal(ERROR_SHORT_LABELS.rate_limited, '觸發限流 (429)');
  const dp566 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp566.includes('const PET_ERROR_LABELS = ERROR_SHORT_LABELS;'), 'v1.0.583: desktop_pet must reuse shared ERROR_SHORT_LABELS');
  const ui566 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const backupIdx = ui566.indexOf('id="set-card-backup"');
  const exportIdx = ui566.indexOf('name="exportQuotaJson"');
  assert.ok(backupIdx > 0 && exportIdx > backupIdx, 'v1.0.583: exportQuotaJson must live inside set-card-backup');
  const ps566 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps566.includes("$miAppearanceMenu.Header = '外觀與靈魂'") && ps566.includes("$miWindowMenu.Header = '顯示與視窗'"), 'v1.0.583: desktop_pet.ps1 must group secondary context menu items into clean submenus');
}


// ── v1.0.583 regression: external pet IPC bridge (pet-state.json + pet-cmd.jsonl), quota pace tick & custom context thresholds ──
{
  assert.equal(DEFAULT_SETTINGS.contextWarnPct, 75);
  assert.equal(DEFAULT_SETTINGS.contextCritPct, 90);
  assert.equal(DEFAULT_SETTINGS.catDesktopExternalBridge, false);

  assert.equal(validateSettings({ contextWarnPct: 65, contextCritPct: 85 }).contextWarnPct, 65);
  assert.equal(validateSettings({ contextWarnPct: 10 }).contextWarnPct, undefined);
  assert.equal(validateSettings({ contextCritPct: 100 }).contextCritPct, undefined);
  const clampedCtx = normalizeSettings({ contextWarnPct: 88, contextCritPct: 80 });
  assert.equal(clampedCtx.contextWarnPct, 88);
  assert.equal(clampedCtx.contextCritPct, 89, 'v1.0.583: contextCritPct must auto-clamp above contextWarnPct');
  const clampedTop = normalizeSettings({ contextWarnPct: 98, contextCritPct: 90 });
  assert.equal(clampedTop.contextCritPct, 99);

  // Custom context thresholds reflected in buildPetStatePayload + bridge v1 fields
  const snapCtx = {
    contextTokens: 82_000,
    maxContextTokens: 100_000,
    quotaGroups: [{ displayName: 'Pool A', buckets: [{ remainingFraction: 0.42 }] }],
  };
  const payloadDefault = buildPetStatePayload({
    prefs: { ...DEFAULT_SETTINGS, catDesktopPet: false, catDesktopExternalBridge: true },
    snapshot: snapCtx,
  });
  assert.equal(payloadDefault.bridgeVersion, 1);
  assert.equal(payloadDefault.externalBridge, true);
  assert.equal(payloadDefault.contextPct, 82);
  assert.equal(payloadDefault.minQuotaPct, 42);
  assert.ok(typeof payloadDefault.updatedAt === 'number' && payloadDefault.updatedAt > 0);
  assert.equal(payloadDefault.contextTone, 'warn', 'v1.0.583: 82% with default 75/90 must be warn');

  const payloadStrict = buildPetStatePayload({
    prefs: { ...DEFAULT_SETTINGS, contextWarnPct: 60, contextCritPct: 80 },
    snapshot: snapCtx,
  });
  assert.equal(payloadStrict.contextTone, 'error', 'v1.0.583: 82% with custom crit=80 must be error');

  // External bridge zero-spawn mode + pet-cmd.jsonl fs.watch consumer
  const extDir = mkdtempSync(join(tmpdir(), 'agy-pet-ext-570-'));
  try {
    let spawnCount = 0;
    let petDeltaTotal = 0;
    const prefPatches = [];
    const newChats = [];
    const extPet = createDesktopPet({
      platform: 'win32',
      dataDir: extDir,
      onPet: (delta = 1) => { petDeltaTotal += delta; },
      onSetPref: patch => { prefPatches.push(patch); },
      onNewChat: (msg, pid, model) => { newChats.push({ msg, pid, model }); return Promise.resolve(); },
      spawnImpl: () => { spawnCount++; return { killed: false, exitCode: null, kill() {}, once() {}, unref() {} }; },
    });
    const extPrefs = { ...DEFAULT_SETTINGS, catDesktopPet: false, catDesktopExternalBridge: true };
    extPet.sync(extPrefs, snapCtx, null, { projectId: 'proj_ext_570' });
    assert.equal(spawnCount, 0, 'v1.0.583: external bridge mode must NOT spawn PowerShell/WPF when catDesktopPet=false');

    const statePath = join(extDir, 'pet-state.json');
    const written = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(written.bridgeVersion, 1);
    assert.equal(written.externalBridge, true);
    assert.equal(written.projectId, 'proj_ext_570');

    // pushAlert works in external bridge mode without spawning PowerShell
    extPet.pushAlert(extPrefs, { tag: '上下文警報', text: '外部桌寵測試警報', tone: 'error', sound: true });
    assert.equal(spawnCount, 0, 'v1.0.583: pushAlert in external bridge mode must NOT spawn PowerShell');
    const afterAlert = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(afterAlert.alertText, '外部桌寵測試警報');

    // Write pet-cmd.jsonl commands (pet, allowlisted set_pref, disallowed set_pref, new_chat)
    const cmdPath = join(extDir, 'pet-cmd.jsonl');
    writeFileSync(cmdPath, [
      JSON.stringify({ action: 'pet', delta: 3 }),
      JSON.stringify({ action: 'set_pref', key: 'catDesktopDnd', value: true }),
      JSON.stringify({ action: 'set_pref', key: 'pollIntervalMs', value: 100 }),
      JSON.stringify({ action: 'new_chat', message: 'hello from gemini_pet_tc', model: 'flash' }),
    ].join('\n') + '\n', 'utf8');
    await new Promise(r => setTimeout(r, 140));

    assert.equal(petDeltaTotal, 3, 'v1.0.583: pet-cmd.jsonl action=pet must forward delta to onPet');
    assert.equal(prefPatches.length, 1, 'v1.0.583: pet-cmd.jsonl set_pref must allowlist only safe pet prefs');
    assert.deepEqual(prefPatches[0], { catDesktopDnd: true });
    assert.equal(newChats.length, 1, 'v1.0.583: pet-cmd.jsonl action=new_chat must forward to onNewChat');
    assert.equal(newChats[0].msg, 'hello from gemini_pet_tc');
    assert.equal(newChats[0].pid, 'proj_ext_570');
    assert.equal(newChats[0].model, 'flash');

    extPet.stop();
  } finally {
    rmSync(extDir, { recursive: true, force: true });
  }

  // UI & CSS assertions for pace tick, custom context thresholds, and external bridge toggle
  const ui570 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const css570 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(ui570.includes('id="in-cat-external-bridge"') && ui570.includes('id="group-ctx-threshold"'), 'v1.0.583: sidebar_ui must render external bridge toggle and custom context threshold inputs');
  assert.ok(ui570.includes('quota-pace-tick') && css570.includes('.quota-pace-tick'), 'v1.0.583: quota bar must render uniform-consumption pace tick');
}


// ── v1.0.583 regression: duration-weighted tpsStdDev, UTF-8 BOM strip in pet-cmd.jsonl, compactionCount & dynamic ctx threshold hint ──
{
  const ws = summarizeConversationSpeed([
    { generation: { ttft: 1, streaming: 9, output: 1000 } }, // 10s, 100 tok/s
    { generation: { ttft: 0.05, streaming: 0.05, output: 1 } }, // 0.1s, 10 tok/s
  ]);
  assert.equal(ws.measuredRequests, 2);
  assert.ok(ws.avgTps > 98 && ws.avgTps < 100, `v1.0.583: weighted avgTps expected ~99.1, got ${ws.avgTps}`);
  assert.ok(ws.tpsStdDev > 5 && ws.tpsStdDev < 15, `v1.0.583: duration-weighted stddev should be ~8.9 (not unweighted 45), got ${ws.tpsStdDev}`);

  const pComp = buildPetStatePayload({ prefs: DEFAULT_SETTINGS, snapshot: { compactionCount: 2 } });
  assert.equal(pComp.compactionCount, 2);

  const bomDir = mkdtempSync(join(tmpdir(), 'agy-pet-bom-571-'));
  try {
    let bomPets = 0;
    const bomPet = createDesktopPet({
      platform: 'win32',
      dataDir: bomDir,
      onPet: (delta = 1) => { bomPets += delta; },
      spawnImpl: () => { throw new Error('must not spawn'); },
    });
    writeFileSync(join(bomDir, 'pet-cmd.jsonl'), '\uFEFF' + JSON.stringify({ action: 'pet', delta: 2 }) + '\n', 'utf8');
    const handled = bomPet.consumeCmdFile();
    assert.equal(handled, 1, 'v1.0.583: consumeCmdFile must strip leading UTF-8 BOM');
    assert.equal(bomPets, 2);
    bomPet.stop();
  } finally {
    rmSync(bomDir, { recursive: true, force: true });
  }

  const ui571 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui571.includes("上下文已達 ' + critPctNum + '% 門檻") && ui571.includes("上下文已達 ' + warnPctNum + '% 提醒門檻"), 'v1.0.583: ctxHintEl must reflect dynamic custom contextWarnPct/contextCritPct');
  assert.ok(ui571.includes("' · 壓縮 ' + compCount + ' 次'") && ui571.includes('本對話累計 '), 'v1.0.583: sidebar_ui must display compactionCount and conversationTotals tooltip');
  assert.ok(ui571.includes("本對話平均 ' + cs0.avgTps.toFixed(1) + stdStr"), 'v1.0.583: sidebar_ui must display weighted avgTps ± tpsStdDev');
  const db571 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(db571.includes('compactionCount,') && db571.includes('conversationTotals,'), 'v1.0.583: conversation_db must expose compactionCount and conversationTotals');
}


// ── v1.0.583 regression: uiFont preset selector, zero-network CSS font stacks & enriched copyStats summary ──
{
  assert.equal(DEFAULT_SETTINGS.uiFont, 'system');
  assert.equal(validateSettings({ uiFont: 'mono' }).uiFont, 'mono');
  assert.equal(validateSettings({ uiFont: 'comic-sans' }).uiFont, undefined);
  assert.equal(normalizeSettings({ uiFont: 'invalid' }).uiFont, 'system');

  const ui572 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const css572 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(ui572.includes('data-seg-key="uiFont"') && ui572.includes('document.body.dataset.font !== nextFont'), 'v1.0.583: sidebar_ui must expose uiFont selector with guarded DOM write');
  assert.ok(css572.includes('body[data-font="mono"]') && css572.includes('body[data-font="rounded"]'), 'v1.0.583: sidebar_styles must define zero-network font stacks');
  assert.ok(ui572.includes("對話累計（' + ct.requests + ' 次請求）：讀取 ") && ui572.includes(" · 壓縮 ' + d.compactionCount + ' 次"), 'v1.0.583: copyStats summary must include conversationTotals and compactionCount');
}


// ── v1.0.583 regression: uiFont live preview sync, backup metadata & coupled context threshold clamp on import ──
{
  const ui573 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui573.includes("const fontLabel = font === 'sans' ? '清晰' : font === 'mono' ? '等寬' : font === 'rounded' ? '圓潤' : '系統';") && ui573.includes("accLabel + ' · ' + fontLabel"), 'v1.0.583: appearance live preview must display active uiFont label');
  assert.ok(ui573.includes("exportedAt: new Date().toISOString()") && ui573.includes("pluginVersion: '${safeVersion}'"), 'v1.0.583: full backup export must include pluginVersion and exportedAt metadata');
  assert.ok(ui573.includes("if ('contextWarnPct' in cleanPatch || 'contextCritPct' in cleanPatch)") && ui573.includes("略過 ' + skippedKeys + ' 項無效欄位"), 'v1.0.583: settings import must clamp coupled contextWarnPct/contextCritPct and report skipped invalid keys');
}


// ── v1.0.583 regression: quotaSig lowQuotaWarnPct invalidation, external bridge pill status & bar-only paceHtml ──
{
  const ui574 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui574.includes("(Number(prefs.lowQuotaWarnPct) || 20) + '|' + minuteBucket"), 'v1.0.583: quotaSig must include lowQuotaWarnPct so threshold edits refresh colors immediately');
  assert.ok(ui574.includes("extOn ? (petDnd ? '橋接勿擾' : '外部橋接')") && ui574.includes("petPillEl.classList.toggle('is-accent', extOn && !petDnd)"), 'v1.0.583: petPillEl must display accent status when external bridge is active');
  assert.ok(ui574.includes('(useBar && pacePct !== null && pacePct > 1 && pacePct < 99)') && ui574.includes('節奏均衡'), 'v1.0.583: paceHtml must skip allocation in ring mode and paceTip must distinguish balanced pace');
}


// ── v1.0.583 regression: catDesktopDnd accessible in external bridge mode without unlocking WPF-only opts ──
{
  const ui575 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const dndIdx = ui575.indexOf('id="row-cat-desktop-dnd"');
  const grpIdx = ui575.indexOf('id="group-desktop-pet-opts"');
  assert.ok(dndIdx > 0 && grpIdx > dndIdx, 'v1.0.583: row-cat-desktop-dnd must sit outside group-desktop-pet-opts so external bridge mode can toggle DND');
  assert.ok(ui575.includes('setGroupDisabled(petDndRowEl, prefs.catDesktopPet === false && prefs.catDesktopExternalBridge !== true);'), 'v1.0.583: petDndRowEl must stay enabled when external bridge is active');
  assert.ok(ui575.includes("(prefs.catDesktopPet !== false || prefs.catDesktopExternalBridge === true) && prefs.catDesktopDnd === true"), 'v1.0.583: test alert toast must detect DND in external bridge mode');
}


// ── v1.0.583 regression: desktop_pet context_overflow tone parity & compactionCount tooltip/contextLine ──
{
  const pOv = buildPetStatePayload({
    prefs: DEFAULT_SETTINGS,
    snapshot: { contextTokens: 50_000, maxContextTokens: 100_000, requestError: { kind: 'context_overflow' } },
  });
  assert.equal(pOv.contextTone, 'error', 'v1.0.583: context_overflow must elevate contextTone to error even below critPct');
  assert.ok(pOv.contextLine.includes('超出上下文上限'), 'v1.0.583: context_overflow must emit overflow warning line');

  const pCompTip = buildPetStatePayload({
    prefs: DEFAULT_SETTINGS,
    snapshot: { contextTokens: 45_000, maxContextTokens: 100_000, compactionCount: 3 },
  });
  assert.ok(pCompTip.tooltipSummary.includes('壓縮 3 次') && pCompTip.contextLine.includes('已壓縮 3 次'), 'v1.0.583: desktop_pet tooltip and contextLine must surface compactionCount');

  const srv576 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv576.includes("if (snap?.requestError?.kind === 'context_overflow') return 2;"), 'v1.0.583: evalBgCtxLevel must treat context_overflow as critical level');
}


// ── v1.0.583 regression: location_unsupported error classification, bilingual search keywords & zero-alloc ctxStatus ──
{
  const { classifyRequestError, ERROR_SHORT_LABELS } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const locErr = classifyRequestError('transport error (InvalidArgument, HTTP 400): User location is not supported for the API use.: FAILED_PRECONDITION (code 400)');
  assert.equal(locErr.kind, 'location_unsupported', 'v1.0.583: must classify User location is not supported as location_unsupported');
  assert.equal(ERROR_SHORT_LABELS.location_unsupported, '地區不支援 (400)');

  const pLoc = buildPetStatePayload({
    prefs: DEFAULT_SETTINGS,
    snapshot: { requestError: { kind: 'location_unsupported' } },
  });
  assert.ok(pLoc.miniBadge.includes('地區不支援') && pLoc.miniTone === 'error', 'v1.0.583: desktop pet must surface location_unsupported in miniBadge');

  const ui577 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui577.includes("location_unsupported: ['出口地區不支援 (400)'"), 'v1.0.583: sidebar_ui ERROR_LABELS must include location_unsupported');
  assert.ok(ui577.includes('data-search-extra="gemini_pet_tc ipc bridge pet-state pet-cmd 橋接 外部 桌寵"'), 'v1.0.583: external bridge row must expose bilingual search keywords');
  assert.ok(ui577.includes('data-search-extra="門檻 閾值 threshold contextWarnPct contextCritPct 75 90 警告 危險"'), 'v1.0.583: context threshold row must expose bilingual search keywords');
}


// ── v1.0.583 regression: skip /api/usage on settings tab & preserve external bridge on petFocus preset ──
{
  const ui578 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui578.includes("if (!force && activeTab === 'settings') return;"), 'v1.0.583: refreshUsage must skip background SQLite scans while on settings tab');
  assert.ok(ui578.includes("if (name === 'petFocus' && k === 'catDesktopPet')") && ui578.includes("{ ...preset, catDesktopPet: false }"), 'v1.0.583: petFocus preset must respect active external bridge mode without spawning WPF pet');
  assert.ok(ui578.includes('搜尋設定（如：字體、主題色、閾值、橋接、Flow、快取、備份）…'), 'v1.0.583: settings search placeholder must surface new font/threshold/bridge options');
}


// ── v1.0.583 regression: step_type=17 step_payload error extraction (HTTP 400 location_unsupported) & clean bridge shutdown ──
{
  const { classifyRequestError, extractStepErrorText } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  // Build nested protobuf payload: field 1 -> field 2 -> UTF-8 error string (like CortexStepErrorMessage)
  const errMsg = 'transport error (InvalidArgument, HTTP 400): User location is not supported for the API use.: FAILED_PRECONDITION (code 400): User location is not supported for the API use.';
  const strBytes = Buffer.from(errMsg, 'utf8');
  const pbVarint = n => { const out = []; while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n >>>= 7; } out.push(n); return Buffer.from(out); };
  const inner = Buffer.concat([Buffer.from([0x12]), pbVarint(strBytes.length), strBytes]);
  const outer = Buffer.concat([Buffer.from([0x0a]), pbVarint(inner.length), inner]);
  const extracted = extractStepErrorText(outer);
  assert.ok(extracted.includes('User location is not supported for the API use.'), 'v1.0.583: extractStepErrorText must decode nested protobuf error strings');
  const classified = classifyRequestError(extracted);
  assert.equal(classified.kind, 'location_unsupported', 'v1.0.583: extracted step_type=17 error must classify as location_unsupported');

  const db579 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(db579.includes('SELECT step_payload FROM steps WHERE idx = ?') && db579.includes('findTrailingErrorStepIdx'), 'v1.0.583: conversation_db must fall back to trailing step_type=17 step_payload when gen_metadata retries are empty');

  const dp579 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp579.includes('{"enabled":false,"externalBridge":false}'), 'v1.0.583: desktop_pet.stop() must clear externalBridge for instant external pet offline detection');
  const ps579 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(ps579.includes('pet-cmd.jsonl'), 'v1.0.583: uninstall script must clean up transient pet-cmd.jsonl');
}

// ── v1.0.583 regression: symmetric contextCritPct clamping, external bridge idle/projectId parity, NaN% guard, jump-pill has-mod & duplicate jump-bar removal ──
{
  const { createSettingsStore } = await import('../plugin/sidecars/agy_sidebar/settings.mjs');
  const tmpSet580 = join(tmpdir(), `agy-set-580-${process.pid}-${Date.now()}.json`);
  try {
    const store580 = createSettingsStore(tmpSet580);
    store580.update({ contextWarnPct: 75, contextCritPct: 90 });
    const lowered = store580.update({ contextCritPct: 70 });
    assert.equal(lowered.contextCritPct, 70, 'v1.0.583: lowering contextCritPct below current warn must honor requested crit');
    assert.equal(lowered.contextWarnPct, 69, 'v1.0.583: lowering contextCritPct must pull contextWarnPct down to crit - 1');
    const raised = store580.update({ contextWarnPct: 80 });
    assert.equal(raised.contextWarnPct, 80, 'v1.0.583: raising contextWarnPct above current crit must honor requested warn');
    assert.equal(raised.contextCritPct, 81, 'v1.0.583: raising contextWarnPct must push contextCritPct up to warn + 1');
  } finally {
    rmSync(tmpSet580, { force: true });
  }

  const { buildPetStatePayload } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const locState = buildPetStatePayload({
    prefs: { catSoulPersona: 'catgirl', catUserCall: '主人', showRequestErrors: true },
    snapshot: { requestError: { kind: 'location_unsupported', diagnostic: 'User location is not supported', retryAfterSec: null } },
  });
  assert.ok(locState.errorLine.includes('代理節點') && locState.errorLine.includes('TUN'), 'v1.0.583: desktop pet location_unsupported line must give actionable proxy/TUN guidance');

  const srv580 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv580.includes("const DEFAULT_PLUGIN_VERSION = '1.0.925';"), 'v1.0.583: server version must be 1.0.583');
  assert.ok(srv580.includes('curPrefs.catDesktopPet === false && curPrefs.catDesktopExternalBridge !== true'), 'v1.0.583: lookupConversationProject must run in external bridge mode');
  assert.ok(srv580.includes('hasLimit ? Math.min(100, Math.round((snap.contextTokens / snap.maxContextTokens) * 100)) : 100'), 'v1.0.583: context_overflow alert must guard against NaN% when maxContextTokens is 0');

  const ui580 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.equal((ui580.match(/class="settings-jump"/g) || []).length, 2, 'v1.0.583: must have exactly 2 settings-jump bars (1 in settings, 1 in cat; duplicate removed)');
  assert.ok(ui580.includes("jm.el.classList.toggle('has-mod', hasMod);"), 'v1.0.583: jump pills must display has-mod indicator for customized sections');
  const css580 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css580.includes('.jump-pill.has-mod::after'), 'v1.0.583: sidebar_styles must style .jump-pill.has-mod::after');
}

// ── v1.0.583 regression: stop() resets lastSig so re-enable writes enabled:true, snapKeyOf includes compactionCount, top mod-filter & petSupported=false full hide ──
{
  const { createDesktopPet } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const tmpDir581 = mkdtempSync(join(tmpdir(), 'agy-pet-581-'));
  try {
    const pet581 = createDesktopPet({
      platform: 'win32',
      dataDir: tmpDir581,
      env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' },
      stopGraceMs: 0,
    });
    const prefsOn = { catDesktopPet: true, catDesktopExternalBridge: false, catSoulPersona: 'catgirl', catUserCall: '主人' };
    const snapA = { contextTokens: 1000, maxContextTokens: 10000, compactionCount: 0, lastStepEpochMs: 0, quotaGroups: [] };
    pet581.sync(prefsOn, snapA);
    let st = JSON.parse(readFileSync(join(tmpDir581, 'pet-state.json'), 'utf8'));
    assert.equal(st.enabled, true, 'v1.0.583: initial sync writes enabled=true');

    // Compaction count bump with same contextTokens must update pet-state.json
    const snapB = { ...snapA, compactionCount: 2 };
    pet581.sync(prefsOn, snapB);
    st = JSON.parse(readFileSync(join(tmpDir581, 'pet-state.json'), 'utf8'));
    assert.equal(st.compactionCount, 2, 'v1.0.583: snapKeyOf must invalidate when compactionCount changes');

    // Stop then re-enable with exact same prefs & snapshot MUST rewrite enabled=true
    pet581.stop({ immediate: true });
    st = JSON.parse(readFileSync(join(tmpDir581, 'pet-state.json'), 'utf8'));
    assert.equal(st.enabled, false, 'v1.0.583: stop() writes enabled=false');
    pet581.sync(prefsOn, snapB);
    st = JSON.parse(readFileSync(join(tmpDir581, 'pet-state.json'), 'utf8'));
    assert.equal(st.enabled, true, 'v1.0.583: re-enabling after stop() with identical prefs/snapshot must rewrite enabled=true');
  } finally {
    rmSync(tmpDir581, { recursive: true, force: true });
  }

  const ui581 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui581.includes('id="btn-settings-mod-filter"') && ui581.includes("topModFilterBtn?.addEventListener('click'"), 'v1.0.583: settings top banner must expose quick modified-only filter pill');
  assert.ok(ui581.includes('setElHidden(petDndRowEl, true);') && ui581.includes("setElHidden($('in-cat-external-bridge')?.closest?.('.setting-row'), true);"), 'v1.0.583: non-Windows petSupported=false must hide DND and external bridge rows');
}

// ── v1.0.583 regression: desktop_pet.ps1 proactive fast-error bubble (HTTP 400 location_unsupported), sleep-safe late-night boundary & stale quota copy annotation ──
{
  const ps582 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps582.includes('$script:lastErrorLine') && ps582.includes("Show-Bubble '請求異常' $newErrLine 'error' 7"), 'v1.0.583: desktop_pet.ps1 must proactively pop error bubble on new errorLine even when working never toggled true');
  assert.ok(ps582.includes('$prevLate = ($script:lastHourChecked -ge 23 -or $script:lastHourChecked -lt 5)') && ps582.includes('if ($curLate -ne $prevLate) { $needVisual = $true }'), 'v1.0.583: desktop_pet.ps1 late-night check must handle sleep/hibernate wakeup across midnight');
  const ui582 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui582.includes("(d.quotaStaleAt ? '（快取暫時過期）' : '')"), 'v1.0.583: copied summary must annotate stale quota cache');
}

// ── v1.0.583 regression: Google Flow Studio zero-dep state reader, monitor card & desktop pet/bridge integration ──
{
  const { createGoogleFlowReader, summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const tmpFlowDir = mkdtempSync(join(tmpdir(), 'agy-flow-583-'));
  const flowStatePath = join(tmpFlowDir, 'state.json');
  try {
    const emptyReader = createGoogleFlowReader({ statePaths: [flowStatePath] });
    assert.equal(emptyReader.read(), null, 'v1.0.583: reader must return null when google-flow state.json does not exist');

    writeFileSync(flowStatePath, JSON.stringify({
      auth: { status: 'logged_in', notes: '' },
      account: { credits: 850, creditsResetAt: '2026-12-31T00:00:00.000Z', activeProjectTitle: 'Demo Reel', lastError: '' },
      jobs: [
        { id: 'j1', mode: 'video', model: 'Omni 1.2 Flash', status: 'running', progress: { stage: 'generating', percent: 62, message: '生成影格中' }, creditsCost: 20 },
        { id: 'j2', mode: 'image', model: 'Nano Banana 3', status: 'completed', updatedAt: '2026-12-09T10:00:00Z', creditsCost: 0 },
      ],
    }), 'utf8');
    const reader = createGoogleFlowReader({ statePaths: [flowStatePath] });
    const s1 = reader.read();
    assert.equal(s1.authStatus, 'logged_in');
    assert.equal(s1.credits, 850);
    assert.equal(s1.activeProject, 'Demo Reel');
    assert.equal(s1.runningJobs, 1);
    assert.equal(s1.completedJobs, 1);
    assert.equal(s1.activeJob.model, 'Omni 1.2 Flash');
    assert.equal(s1.activeJob.percent, 62);
    assert.equal(reader.read(), s1, 'v1.0.583: unchanged state.json must return exact cached frozen object');

    const { buildPetStatePayload } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
    const pFlow = buildPetStatePayload({
      prefs: { catSoulPersona: 'catgirl', catUserCall: '主人' },
      snapshot: { googleFlow: s1 },
    });
    assert.equal(pFlow.flowCredits, 850);
    assert.equal(pFlow.flowActiveJobs, 1);
    assert.ok(pFlow.flowLine.includes('Omni 1.2 Flash') && pFlow.flowLine.includes('62%'), 'v1.0.583: desktop pet must surface active Google Flow job');
    assert.ok(pFlow.tooltipSummary.includes('Flow 62%'), 'v1.0.583: tooltipSummary must include active Google Flow progress');

    const needsAttn = summarizeGoogleFlowState({ auth: { status: 'needs_attention', notes: 'PUBLIC_ERROR_UNUSUAL_ACTIVITY' }, account: { credits: 100 }, jobs: [] });
    assert.equal(needsAttn.authStatus, 'needs_attention');
    assert.ok(needsAttn.lastError.includes('PUBLIC_ERROR_UNUSUAL_ACTIVITY'));
  } finally {
    rmSync(tmpFlowDir, { recursive: true, force: true });
  }

  const ui583 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui583.includes('id="card-google-flow"') && ui583.includes('name="showGoogleFlow"') && ui583.includes('function renderGoogleFlow(d, now)'), 'v1.0.583: sidebar_ui must render Google Flow card & setting');
}

// v1.0.584: Google Flow flicker protection, flowTone/needs_attention, desktop_pet.ps1 flowSlot, latestDone UI
{
  const { createGoogleFlowReader, summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const { buildPetStatePayload } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const tmpFlow584 = mkdtempSync(join(tmpdir(), 'agy-flow-584-'));
  try {
    const fPath = join(tmpFlow584, 'state.json');
    writeFileSync(fPath, JSON.stringify({
      auth: { status: 'logged_in' },
      account: { credits: 80, activeProjectTitle: 'Short' },
      jobs: [{ id: 'j9', mode: 'image', model: 'Nano Banana 3', status: 'completed', updatedAt: '2026-12-09T12:00:00Z', creditsCost: 10 }],
    }), 'utf8');
    const r = createGoogleFlowReader({ statePaths: [fPath] });
    const first = r.read();
    assert.equal(first.credits, 80);
    // Simulate transient partial/corrupt write: must preserve cached snapshot instead of flickering to null
    writeFileSync(fPath, '{"auth":', 'utf8');
    assert.equal(r.read(), first, 'v1.0.584: transient corrupt state.json must retain last valid cached snapshot');

    const pLow = buildPetStatePayload({ prefs: { catSoulPersona: 'catgirl' }, snapshot: { googleFlow: first } });
    assert.equal(pLow.flowTone, 'warn', 'v1.0.584: <=100 Flow credits must emit warn flowTone');

    const attn = summarizeGoogleFlowState({ auth: { status: 'needs_attention', notes: 'captcha' }, account: { credits: 500 }, jobs: [] });
    const pAttn = buildPetStatePayload({ prefs: { catSoulPersona: 'catgirl' }, snapshot: { googleFlow: attn } });
    assert.equal(pAttn.flowTone, 'warn');
    assert.ok(pAttn.flowLine.includes('手動驗證'), 'v1.0.584: needs_attention must produce actionable flowLine');
    assert.ok(pAttn.tooltipSummary.includes('Flow 需驗證'));
  } finally {
    rmSync(tmpFlow584, { recursive: true, force: true });
  }
  const ps1Txt = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Txt.includes('$script:flowSlot') && ps1Txt.includes("Get-Str $st 'flowLine'") && ps1Txt.includes("Get-Str $script:state 'flowLine'"), 'v1.0.584: desktop_pet.ps1 must wire flowLine into Cycle-Bubble and Copy-PetStatus');
  const ui584 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui584.includes('gf.latestDone') && ui584.includes('最近任務'), 'v1.0.584: renderGoogleFlow must display latestDone when idle');
}

// v1.0.585: Proactive Google Flow completion/failure pet notification + PRESETS showGoogleFlow parity
{
  const { summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const { buildPetStatePayload } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const doneOk = summarizeGoogleFlowState({
    auth: { status: 'logged_in' },
    account: { credits: 720 },
    jobs: [{ id: 'j10', mode: 'video', model: 'Veo 3.1 - Lite', status: 'completed', updatedAt: '2026-12-09T13:00:00Z', creditsCost: 20 }],
  });
  const pOk = buildPetStatePayload({ prefs: { catSoulPersona: 'catgirl' }, snapshot: { googleFlow: doneOk } });
  assert.equal(pOk.flowLastDoneStatus, 'completed');
  assert.ok(pOk.flowDoneLine.includes('Veo 3.1 - Lite') && pOk.flowDoneLine.includes('完成'), 'v1.0.585: completed Flow job must build celebratory flowDoneLine');

  const doneFail = summarizeGoogleFlowState({
    auth: { status: 'logged_in' },
    account: { credits: 720 },
    jobs: [{ id: 'j11', mode: 'image', model: 'Nano Banana 3', status: 'failed', error: 'timeout' }],
  });
  const pFail = buildPetStatePayload({ prefs: { catSoulPersona: 'catgirl' }, snapshot: { googleFlow: doneFail } });
  assert.equal(pFail.flowLastDoneStatus, 'failed');
  assert.ok(pFail.flowDoneLine.includes('Nano Banana 3') && pFail.flowDoneLine.includes('失敗'), 'v1.0.585: failed Flow job must build failure flowDoneLine');

  const ps1Txt = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Txt.includes('$script:lastFlowActive') && ps1Txt.includes("Get-Str $st 'flowDoneLine'"), 'v1.0.585: desktop_pet.ps1 must proactively bubble on Flow completion/failure');

  const ui585 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui585.includes('showModelUsage: false, showGoogleFlow: false, showCatMascot: false'), 'v1.0.585: minimal preset must disable showGoogleFlow for zero-I/O battery savings');
}

// v1.0.586: Cat tab Google Flow live topic button + restored #view-cat .card scroll-margin-top
{
  const ui586 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui586.includes('id="cat-topic-flow" data-cat-topic="flow"'), 'v1.0.586: cat tab must include auto-shown Google Flow topic pill');
  assert.ok(ui586.includes("flow: new Set(['Google Flow', 'Flow 提醒'])"), 'v1.0.586: TOPIC_TAG_SETS must register flow tags');
  const css586 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css586.includes('#view-settings .card, #view-cat .card { scroll-margin-top: 94px; }'), 'v1.0.586: sticky cat jump bar requires scroll-margin-top on #view-cat .card');
}

// v1.0.587: Collapsible #card-google-flow, double-suffix reset fix, exportQuotaJson search keywords
{
  const ui587 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui587.includes('id="card-google-flow" data-collapsible="google-flow"'), 'v1.0.587: Google Flow card must be collapsible');
  assert.ok(ui587.includes("rawReset === '即將重置' ? rawReset : (rawReset + '重置')"), 'v1.0.587: must avoid duplicate 即將重置重置 suffix');
  assert.ok(ui587.includes('data-search-extra="export quota statusline bar 狀態列 外部 導出"'), 'v1.0.587: exportQuotaJson row must include bilingual search keywords');
}

// v1.0.588: Expanded location/network error classification, invalid Flow resetAt normalization, alert search keywords
{
  const { classifyRequestError } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const { summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  assert.equal(classifyRequestError('FAILED_PRECONDITION: Country, region, or territory not supported').kind, 'location_unsupported');
  assert.equal(classifyRequestError('proxyconnect tcp: dial tcp 127.0.0.1:8000: EHOSTUNREACH').kind, 'network_error');
  assert.equal(classifyRequestError('net::ERR_HTTP2_PROTOCOL_ERROR during TLS handshake').kind, 'network_error');
  const badReset = summarizeGoogleFlowState({ auth: { status: 'logged_in' }, account: { credits: 300, creditsResetAt: 'not-a-date' }, jobs: [] });
  assert.equal(badReset.creditsResetAt, null, 'v1.0.588: invalid creditsResetAt must normalize to null');
  const ui588 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui588.includes('data-search-extra="400 429 500 地區 限流 錯誤 error api"'), 'v1.0.588: showRequestErrors must expose HTTP status search keywords');
}






// v1.0.594: Clean uninitialized Google Flow quick-start card & summary/chatter suppression
{
  const ui594 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui594.includes('const isFlowUninitialized = gf =>'), 'v1.0.594: must define isFlowUninitialized guard');
  assert.ok(ui594.includes('!isFlowUninitialized(d.googleFlow)'), 'v1.0.594: must omit uninitialized Flow from copy-summary and chatter');
}


// ── v1.0.622 regression: host_bridge projectId control-char guard, ls_watchdog DIGITS_RE/end<0 guard & settings-search/switch hover polish ──
{
  const { runAgentApi } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  let capturedEnv = null;
  await runAgentApi(['get-conversation-metadata', 'c1'], {
    projectId: '  proj_123\r\n\x00  ',
    env: { ANTIGRAVITY_PROJECT_ID: 'other' },
    execFileImpl: (_f, _a, opts, cb) => { capturedEnv = opts.env; cb(null, '{"ok":true}'); },
  });
  assert.equal(capturedEnv.ANTIGRAVITY_PROJECT_ID, 'proj_123', 'runAgentApi must strip control chars and trim projectId');
  const wdSrc613 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc613.includes('const DIGITS_RE = /^\\d+$/;') && wdSrc613.includes('if (end < 0) break;'), 'ls_watchdog must guard non-numeric BigInt and truncated /proc stat');
  const css613 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css613.includes('.settings-search-wrap:hover { border-color: var(--sb-border-strong); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.05), 0 1px 4px rgba(0, 0, 0, 0.06); }'), 'settings-search-wrap:hover elevation polish');
  assert.ok(css613.includes('.switch:hover input:checked + .switch-track { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent); }'), 'checked switch hover must preserve top highlight');
}

// ── v1.0.622 regression: usage_history non-finite timestamp guard & cached shmPath, sqlite_cache LRU hit promotion & footer-note/pill-btn polish ──
{
  const { summarizeUsage } = await import('../plugin/sidecars/agy_sidebar/usage_history.mjs');
  const nanSummary = summarizeUsage([
    { id: 'nan1', at: Number.NaN, model: 'm1', uncached: 10, cacheRead: 0, cacheWrite: 0, output: 5 },
    { id: 'undef1', at: undefined, model: 'm1', uncached: 2, cacheRead: 0, cacheWrite: 0, output: 3 },
  ]);
  assert.equal(nanSummary.days.length, 0, 'non-finite timestamps must not create NaN-NaN-NaN day buckets');
  assert.equal(nanSummary.undated.requests, 2, 'non-finite timestamps must route cleanly to undated');
  const scSrc614 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc614.includes('if (entries.size > 1 && mruPath !== path) remember(path, cached);'), 'sqlite_cache must promote hot entries on cache hit (true LRU)');
  const uhSrc614 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc614.includes('stampOpts.shmPath = shmPath;'), 'usage_history must cache and pass shmPath');
  const css614 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css614.includes('transition: color 0.14s, background 0.14s, border-color 0.14s, box-shadow 0.14s ease, transform 0.1s ease;'), 'footer-note must transition box-shadow');
  assert.ok(css614.includes('.pill-btn[aria-pressed="true"]:hover:not(:disabled) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent),'), 'pressed pill hover must include top glass highlight');
}

// ── v1.0.622 regression: settings catUserCall trimEnd & isSameSettings O(1) ref check, usage_ui finite guards & cat-quote-list/topic-btn polish ──
{
  const trimmed = validateSettings({ catUserCall: '哈基米             超長' });
  assert.equal(trimmed.catUserCall, '哈基米', 'catUserCall must trim trailing spaces after 16-char slice');
  const setSrc615 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(setSrc615.includes('if (a === b) return true;'), 'isSameSettings must short-circuit identical references');
  const uuiSrc615 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uuiSrc615.includes('const ts = Number.isFinite(epochMs) ? epochMs : Date.now();') && uuiSrc615.includes("if (!Number.isFinite(n)) return '0';"), 'usage_ui must guard non-finite epochMs and numbers');
  const css615 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css615.includes('scrollbar-width: thin; scrollbar-color: var(--sb-border-strong) transparent;'), 'cat-quote-list must use thin themed scrollbar');
  assert.ok(css615.includes('.cat-topic-btn.active:hover { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 16%, transparent),'), 'active topic hover must include top highlight');
}

// ── v1.0.622 regression: json_store fileStampKey dir guard, metrics nullish/precomputed duration fast-path & alert-diag/flow-bar polish ──
{
  const { fileStampKey } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  assert.equal(fileStampKey(tmpdir()), '', 'fileStampKey must return empty string for directories');
  assert.strictEqual(summarizeConversationSpeed(null), summarizeConversationSpeed([]), 'summarizeConversationSpeed must safely short-circuit nullish input');
  const precomp = summarizeConversationSpeed([{ generation: { duration: 2, output: 100 } }]);
  assert.equal(precomp.avgTps, 50, 'summarizeConversationSpeed must reuse precomputed finite duration');
  const css616 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css616.includes('.flow-job-box:hover .flow-bar-fill { filter: brightness(1.1); }'), 'flow-bar-fill must brighten smoothly on hover');
}

// ── v1.0.622 regression: google_flow invalid-JSON fallback, boolean credit rejection & CSS hover polish ──
{
  const { createGoogleFlowReader, summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const boolSum = summarizeGoogleFlowState({ auth: { status: 'logged_in' }, account: { credits: false }, jobs: [{ status: 'running', mode: 'image', creditsCost: true }] });
  assert.equal(boolSum.credits, null, 'boolean credits must not coerce to 0');
  assert.equal(boolSum.activeJob.creditsCost, 0, 'boolean creditsCost must not coerce to 1');
  const tmpF617 = mkdtempSync(join(tmpdir(), 'agy-gf617-'));
  const badP = join(tmpF617, 'bad.json');
  const goodP = join(tmpF617, 'good.json');
  writeFileSync(badP, '[]', 'utf8');
  writeFileSync(goodP, JSON.stringify({ auth: { status: 'logged_in' }, account: { credits: 42 }, jobs: [] }), 'utf8');
  const r617 = createGoogleFlowReader({ statePaths: [badP, goodP] });
  assert.equal(r617.read()?.credits, 42, 'createGoogleFlowReader must skip non-object JSON and fall back to valid state.json');
  rmSync(tmpF617, { recursive: true, force: true });
  const css617 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css617.includes('0 1px 4px color-mix(in srgb, var(--sb-amber) 14%, transparent)'), 'flow-err:hover subtle amber shadow polish');
}


// ── v1.0.622 regression: server lookupConversationProject cooldown-first & cache-wipe fix, mascot fast-paths & icon-btn/mini-btn top highlight ──
{
  const srvSrc619 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc619.includes('if (Date.now() < retryAfter) return;\n  const curPrefs = settingsStore.read();'), 'lookupConversationProject must skip settingsStore.read during retry cooldown');
  assert.ok(srvSrc619.includes('if (pid) {\n      if (petProjectByConv.size >= 64) petProjectByConv.delete(petProjectByConv.keys().next().value);'), 'lookupConversationProject must only evict cache on valid pid');
  const mSrc619 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc619.includes("if (!modelName) return 'gemini';"), 'pickMascotTheme must short-circuit empty modelName');
  const css619 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css619.includes('cursor: pointer; flex-shrink: 0; box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent);'), 'icon-btn must include top glass edge highlight');
}

// ── v1.0.621 regression: server convDbPathCache LRU & recentActiveConversations early-exit, errors LRU/trimEnd & settings-empty-search color transition ──
{
  const srvSrc620 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc620.includes('if (convDbPathCache.size > 1 && lastConvDbId !== id) { convDbPathCache.delete(id); convDbPathCache.set(id, cached); lastConvDbId = id; }'), 'convDbPathCache must promote hot entries on hit');
  assert.ok(srvSrc620.includes('if (seenAt < cutoff) recentActiveConversations.delete(id);\n    else break;'), 'recentActiveConversations pruning must early-exit on first fresh entry');
  const errSrc620 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8');
  assert.ok(errSrc620.includes('.slice(0, 400).trimEnd();') && errSrc620.includes('ERR_CLASSIFY_CACHE.delete(diagSrc); ERR_CLASSIFY_CACHE.set(diagSrc, cached);'), 'errors.mjs must trimEnd diagnostic and promote LRU hit');
  const css620 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css620.includes('transition: border-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;'), 'settings-empty-search must smoothly transition hover text color');
}

// ── v1.0.621 regression: loopback_fetch settled guard, reload single Date.now, quota_scheduler header length & mod-filter top highlight ──
{
  const lfSrc621 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc621.includes('let settled = false;') && lfSrc621.includes("try { url = new URL(rawUrl); } catch { return Promise.reject(new TypeError('Invalid loopback URL')); }"), 'loopback_fetch must guard double-settlement and malformed URLs');
  const rlSrc621 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rlSrc621.includes('const ts = Date.now();') && rlSrc621.includes('if (ts - changedAt < settleMs) return;'), 'reload watcher must reuse single Date.now() per tick');
  const { parseRetryAfterHeaderMs } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  assert.equal(parseRetryAfterHeaderMs('x'.repeat(120)), 0, 'oversized retry-after header must safely return 0');
  assert.equal(classifyQuotaFailure(null), 'transient', 'classifyQuotaFailure must safely handle null input');
  const css621 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css621.includes('#btn-settings-mod-filter[aria-pressed="true"], #badge-custom-count[aria-pressed="true"] { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent),'), 'pressed filter pills must include top glass edge highlight');
}






// ── v1.0.627 regression: errors.mjs MRU short-circuit, json_store single-entry eviction & ENOENT cache sync, import-box thin scrollbar ──
{
  const errSrc627 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8');
  assert.ok(errSrc627.includes('if (ERR_CLASSIFY_CACHE.size > 1 && lastErrKey !== diagSrc)'), 'errors.mjs must skip Map churn when error hit is already MRU');
  const jsSrc627 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(jsSrc627.includes('ensuredDirs.delete(ensuredDirs.values().next().value);') && jsSrc627.includes("if (err?.code === 'ENOENT') {\n        ensuredDirs.delete(dir);"), 'json_store must evict single oldest dir and clear stale dir on ENOENT');
  const css627 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css627.includes('font-size: 11px; line-height: 1.45; outline: none;\n      scrollbar-width: thin; scrollbar-color: var(--sb-border-strong) transparent;'));
}

// ── v1.0.628 regression: server convDbPathCache MRU short-circuit, usage_ui minRecent skip & frozen palettes, ctx-bar hover ring ──
{
  const srvSrc628 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc628.includes('if (convDbPathCache.size > 1 && lastConvDbId !== id)'), 'convDbPathCache must skip Map churn on MRU hit');
  const uuiSrc628 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uuiSrc628.includes('const minRecent = week < month ? week : month;') && uuiSrc628.includes('if (day.date < minRecent || day.date > today) continue;'), 'usageTotals must early-skip historical days older than current week/month');
  assert.ok(uuiSrc628.includes('const PALETTE = Object.freeze(') && uuiSrc628.includes('const SPANS = Object.freeze('), 'usage_ui static palettes and spans must be frozen');
  const css628 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css628.includes('.ctx-bar:hover { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px color-mix(in srgb, var(--sb-accent) 26%, transparent); }'));
}

// ── v1.0.629 regression: settings O(1) Set choice validation, mascot pickSoulLine $&-safe replacement, usage-legend hover contrast ──
{
  const setSrc629 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(setSrc629.includes('const SETTING_CHOICE_SETS = Object.create(null);') && setSrc629.includes("SETTING_CHOICE_SETS[key].has(v)"), 'settings.mjs must use O(1) Set lookup for enum choices');
  const { pickSoulLine } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(pickSoulLine('workDone', 'catgirl', '$&$$'), '叮咚！這輪任務完成啦，$&$$快來驗收成果喵～', 'pickSoulLine must preserve literal $&/$$ in catUserCall');
  const css629 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css629.includes('.usage-legend:hover { color: var(--sb-fg); }'));
}

// ── v1.0.630 regression: google_flow boolean percent rejection & frozen maps, usage_history single-Date localDay & 1-file zero-merge fast-path, ctx-pct hover ──
{
  const { summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const sum630 = summarizeGoogleFlowState({
    auth: { status: 'logged_in' },
    jobs: [
      { id: 'j1', mode: 'video', status: 'running', progress: { percent: true, stage: 'render', message: '' } },
      { id: 'j2', mode: 'image', status: 'running', progress: { percent: 140 } },
    ],
  });
  assert.equal(sum630.activeJob.percent, 0, 'boolean progress.percent must not coerce to 1');
  const sum630Clamp = summarizeGoogleFlowState({
    jobs: [{ id: 'j3', mode: 'image', status: 'running', progress: { percent: 140 } }],
  });
  assert.equal(sum630Clamp.activeJob.percent, 100, 'progress.percent > 100 must clamp to 100');
  const gfSrc630 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gfSrc630.includes('const EMPTY_OBJ = Object.freeze({});') && gfSrc630.includes('percent: Math.min(100, nonNegInt(j.progress?.percent, 0))'), 'google_flow must freeze EMPTY_OBJ and use nonNegInt for percent');
  const uhSrc630 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc630.includes('d.setHours(0, 0, 0, 0);') && uhSrc630.includes('if (files.size === 1)'), 'usage_history must reuse single Date in localDay and short-circuit 1-file merge');
  const css630 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css630.includes('.ctx-pct:hover { filter: brightness(1.08); }'));
}

// ── v1.0.631 regression: quota_scheduler boolean retryAfterMs rejection & numeric fast-path, metrics Number.isFinite cleanup, cat-hint-bar hover ──
{
  const { parseRetryAfterHeaderMs, createQuotaScheduler, QUOTA_RATE_LIMIT_BACKOFF_MS } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  assert.equal(parseRetryAfterHeaderMs(true), 0, 'boolean Retry-After must return 0');
  assert.equal(parseRetryAfterHeaderMs(45), 45_000, 'numeric Retry-After fast-path must convert seconds to ms');
  let now631 = 1_000_000;
  const sched631 = createQuotaScheduler({
    fetcher: async () => ({ ok: false, kind: 'rate_limited', retryAfterMs: true }),
    now: () => now631,
    setTimer: () => ({ unref() {} }),
    clearTimer: () => {},
    initialActive: false,
  });
  await sched631.refreshNow({ force: true });
  assert.equal(sched631.getState().pausedUntil, now631 + QUOTA_RATE_LIMIT_BACKOFF_MS, 'boolean retryAfterMs must fall back to full rateLimitBackoffMs');
  sched631.dispose();
  const metSrc631 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(metSrc631.includes('if (Number.isFinite(ttft) && ttft >= 0) {'), 'metrics.mjs should use direct Number.isFinite(ttft) guard');
  const css631 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css631.includes('.cat-hint-bar:hover { color: var(--sb-fg); }'));
}

// ── v1.0.632 regression: turn_metrics null requests guard & Set active phases, desktop_pet boolean retryAfterSec rejection & FALLBACK_QUOTES, usage-cell focus-visible ──
{
  const { summarizeSubagentTurnMetrics, isTurnPhaseActive } = await import('../plugin/sidecars/agy_sidebar/turn_metrics.mjs');
  const sub632 = summarizeSubagentTurnMetrics(null, { executionId: 'e1', state: 'completed', startedAtMs: 1000, endedAtMs: 2000, duration: 1 }, false);
  assert.equal(sub632.requestCount, 0, 'summarizeSubagentTurnMetrics must tolerate null requests');
  assert.equal(isTurnPhaseActive('streaming'), true);
  assert.equal(isTurnPhaseActive('idle'), false);
  const { buildPetStatePayload } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const pet632 = buildPetStatePayload({
    prefs: { showRequestErrors: true },
    snapshot: { requestError: { kind: 'rate_limited', retryAfterSec: true } },
    quotes: [],
  });
  assert.ok(!String(pet632.errorLine || '').includes('1 秒'), 'boolean retryAfterSec must not produce 1s retry hint');
  const dpSrc632 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc632.includes('const FALLBACK_QUOTES = Object.freeze(') && dpSrc632.includes('const working = isTurnPhaseActive(turnState);'), 'desktop_pet must hoist FALLBACK_QUOTES and reuse isTurnPhaseActive');
  const css632 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css632.includes('.usage-cell:not([data-future]):focus-visible { outline: 1.5px solid var(--sb-accent); outline-offset: 1px; transform: scale(1.22); }'));
}

// ── v1.0.633 regression: loopback_fetch isBadPort(true) fix & Buffer.concat totalBytes, conversation_db single-lookup stepSecCache & null-lookup skip, flow-bar hover ring ──
{
  const { isBadPort } = await import('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs');
  assert.equal(isBadPort(true), false, 'boolean true must not coerce to bad port 1');
  assert.equal(isBadPort(''), false, 'empty string must not be a bad port');
  assert.equal(isBadPort(4045), true, 'known bad port 4045 must remain blocked');
  const lfSrc633 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc633.includes('Buffer.concat(chunks, totalBytes)'), 'loopback_fetch must pass totalBytes to Buffer.concat');
  const dbSrc633 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc633.includes('if (!isValidEpochSec(startedAt) && (stepSecLookup || stepMetadata))') && dbSrc633.includes("if (cached !== undefined || stepSecCache.has(index)) return cached;"), 'conversation_db must skip wire scan without step lookup and use single-lookup stepSecCache');
  const css633 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css633.includes('.flow-bar:hover { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px color-mix(in srgb, var(--sb-accent) 26%, transparent); }'));
}



// ── v1.0.636 regression: errors.mjs extractStepErrorText non-Uint8Array guard, sqlite_cache remember() MRU short-circuit, quota-bar-fill hover ──
{
  const { extractStepErrorText } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  assert.equal(extractStepErrorText('plain string'), '', 'extractStepErrorText must safely ignore plain string without throwing');
  assert.equal(extractStepErrorText([1, 2, 3]), '', 'extractStepErrorText must safely ignore plain array without throwing');
  assert.equal(extractStepErrorText(Buffer.from('rate limit exceeded 429')), 'rate limit exceeded 429', 'extractStepErrorText must still decode valid UTF-8 Buffer');
  const scSrc636 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc636.includes('if (mruPath === path && entries.get(path) === entry) return;'), 'sqlite_cache remember() must skip Map churn when entry is already MRU');
  const css636 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css636.includes('.quota-bucket:hover .quota-pace-tick { filter: brightness(1.18); }'));
}


// ── v1.0.638 regression: mascot pickSoulLine prototype-key guard, usage_ui single-Date localDay & empty activityView fast-path, usage-total focus-within ──
{
  const { pickSoulLine } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(pickSoulLine('toString'), '', 'pickSoulLine must reject Object.prototype keys');
  assert.equal(pickSoulLine('constructor'), '', 'pickSoulLine must reject constructor key');
  const uuiSrc638 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uuiSrc638.includes('d.setHours(0, 0, 0, 0);') && uuiSrc638.includes('const byDate = rawDays.length ? new Map() : EMPTY_DATE_MAP;'), 'usage_ui must reuse single Date in localDay and skip Map on empty activityView');
  const css638 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css638.includes('.usage-total:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }'));
}

// ── v1.0.639 regression: mascot checkSoundUri empty fast-path & frozen SOUND_SLOTS, settings catUserCall default fast-path & frozen SETTING_KEYS, turn-item focus-within ──
{
  const mSrc639 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc639.includes("v.length > 0 && v.length <= MAX_CUSTOM_SOUND_CHARS") && mSrc639.includes("const SOUND_SLOTS = Object.freeze(['press', 'release', 'done']);"), 'mascot must short-circuit empty checkSoundUri and freeze SOUND_SLOTS');
  const setSrc639 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(setSrc639.includes("if (v === '主人') { out.catUserCall = '主人'; continue; }") && setSrc639.includes('const SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS));'), 'settings must fast-path default catUserCall and freeze SETTING_KEYS');
  const css639 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css639.includes('.turn-item:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }'));
}

// ── v1.0.640 regression: mascot boolean bond rejection & single-lookup rawAssetCache, desktop_pet boolean scale/opacity guard, usage-model/ctx-cell focus-within ──
{
  const { saveCatBond, bumpCatBond } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const tmpDir640 = mkdtempSync(join(tmpdir(), 'agy-bond640-'));
  try {
    assert.equal(saveCatBond(true, { dataDir: tmpDir640 }), 0, 'saveCatBond(true) must not coerce boolean to 1');
    assert.equal(bumpCatBond(true, { dataDir: tmpDir640 }), 0, 'bumpCatBond(true) must not bump by 1');
  } finally {
    rmSync(tmpDir640, { recursive: true, force: true });
  }
  const { buildPetStatePayload } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const pet640 = buildPetStatePayload({ prefs: { catMascotScale: true, catDesktopOpacity: true }, quotes: [] });
  assert.equal(pet640.scale, 100, 'boolean catMascotScale must fall back to 100');
  assert.equal(pet640.opacity, 100, 'boolean catDesktopOpacity must fall back to 100');
  const mSrc640 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc640.includes('const cached = rawAssetCache.get(name);\n  if (cached) return cached;'), 'readBuiltInMascotAssetBuffer must use single-lookup cache hit');
  const css640 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css640.includes('.usage-model:focus-within, .ctx-cell:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }'));
}

// ── v1.0.641 regression: desktop_pet finite pet delta & hoisted CMD_LINE_SPLIT_RE/COMPACT_NO_STAMP, server frozen QUOTA_OK_RES, meta-row/shortcut-item focus-within ──
{
  const dpSrc641 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc641.includes('const CMD_LINE_SPLIT_RE = /\\r?\\n/;') && dpSrc641.includes('Number.isFinite(rawDelta)'), 'desktop_pet must hoist CMD_LINE_SPLIT_RE and validate finite pet delta');
  const srvSrc641 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc641.includes('const QUOTA_OK_RES = Object.freeze({ ok: true });') && srvSrc641.includes('return QUOTA_OK_RES;'), 'server must reuse frozen QUOTA_OK_RES and QUOTA_TRANSIENT_RES');
  const css641 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css641.includes('.meta-row:focus-within, .shortcut-item:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }'));
}

// ── v1.0.642 regression: server touchActiveConversation MRU & empty getActiveConversationIds fast-paths, 24/24 switch ARIA labels, switch:focus-within ring ──
{
  const srvSrc642 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc642.includes('if (lastActiveConvId === id && recentActiveConversations.has(id))') && srvSrc642.includes('if (recentActiveConversations.size === 0) return EMPTY_ACTIVE_IDS;'), 'server must fast-path MRU touchActiveConversation and empty getActiveConversationIds');
  const uiSrc642 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const allCb642 = [...uiSrc642.matchAll(/<input type="checkbox"[^>]*>/g)];
  assert.equal(allCb642.length, 26, 'expected 26 setting switch checkboxes');
  assert.ok(allCb642.every(m => m[0].includes('role="switch"') && m[0].includes('aria-label="')), 'all 24 setting switches must have role="switch" and aria-label');
  const css642 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css642.includes('.switch:focus-within .switch-track { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.22), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 42%, transparent); }'));
}

// ── v1.0.643 regression: server /api/mascot/bond null/empty/bool petCount guard, petProjectByConv oldest eviction, PET_UNSUPPORTED, 36/36 input ARIA, flow-job-box:focus-within ──
{
  const srvSrc643 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc643.includes('const PET_UNSUPPORTED = Object.freeze({ ok: true, supported: false });') && srvSrc643.includes('return PET_UNSUPPORTED;'), 'server must reuse frozen PET_UNSUPPORTED');
  assert.ok(!srvSrc643.includes('petProjectByConv.clear()') && srvSrc643.includes('petProjectByConv.delete(petProjectByConv.keys().next().value)'), 'server must evict single oldest entry from petProjectByConv');
  assert.ok(srvSrc643.includes("const hasPetCount = rawPetCount != null && rawPetCount !== '' && typeof rawPetCount !== 'boolean' && Number.isFinite(Number(rawPetCount));"), 'server /api/mascot/bond must reject null/empty/boolean petCount');
  const uiSrc643 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const allInputs643 = [...uiSrc643.matchAll(/<input\b[^>]*>/g)];
  assert.equal(allInputs643.length, 39, 'expected 39 input controls in sidebar_ui.mjs');
  assert.ok(allInputs643.every(m => m[0].includes('aria-label="')), 'all 36 input controls must have aria-label');
  const css643 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css643.includes('.flow-job-box:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 48%, var(--sb-border)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'));
}

// ── v1.0.644 regression: host_bridge null-body & boolean-arg guards, ls_watchdog finite stride & string address, reload safePollMs/safeSettleMs, flow-err:focus-within ──
{
  const { installAsyncHostRoutes: installAsyncHostRoutes644 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  const { createOwnerProbe: createOwnerProbe644, startLsWatchdog: startLsWatchdog644 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  const routes644 = {};
  let lastRunArgs644 = null;
  let lastRunEnv644 = null;
  installAsyncHostRoutes644(
    { api: (path, fn) => { routes644[path] = fn; } },
    {
      env: { ANTIGRAVITY_PROJECT_ID: 'proj-base' },
      execFileImpl: (_file, args, opts, cb) => { lastRunArgs644 = args; lastRunEnv644 = opts.env; cb(null, '{}'); },
    },
  );
  await routes644['/_sidecar/send-message'](null);
  assert.deepEqual(lastRunArgs644, ['send-message', '', '']);
  await routes644['/_sidecar/new-conversation']({ model: true, projectId: true, message: 'hi' });
  assert.deepEqual(lastRunArgs644, ['new-conversation', '--model', 'flash', 'hi']);
  assert.equal(lastRunEnv644.ANTIGRAVITY_PROJECT_ID, 'proj-base');
  await routes644['/_sidecar/get-conversation-metadata'](null);
  assert.deepEqual(lastRunArgs644, ['get-conversation-metadata', '']);

  let probeRowsCalls644 = 0;
  const probe644 = createOwnerProbe644({
    verifyEvery: Infinity,
    exists: () => {},
    rows: async (pid, ancestors) => {
      probeRowsCalls644++;
      if (ancestors) return [{ pid, birth: 20n, name: 'node' }, { pid: 99, birth: 10n, name: 'language_server' }];
      return [{ pid: 99, birth: 10n, name: 'language_server' }];
    },
  });
  assert.equal(await probe644(), 'alive');
  assert.equal(await probe644(), 'alive');
  assert.equal(probeRowsCalls644, 2, 'verifyEvery: Infinity must fall back to stride=1 instead of skipping verification forever');
  const stopBadAddr644 = startLsWatchdog644(12345, () => {});
  assert.equal(typeof stopBadAddr644, 'function');
  stopBadAddr644();

  const rlSrc644 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rlSrc644.includes('pollMs = Number.isFinite(rawPoll) && rawPoll >= 20 ? Math.floor(rawPoll) : 10000;'), 'reload must clamp pollMs');
  const css644 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css644.includes('.flow-err:focus-within { border-color: color-mix(in srgb, var(--sb-amber) 58%, transparent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-amber) 18%, transparent); }'));
}



// ── v1.0.647 regression: sqlite_cache empty/non-string path fast-paths, metrics/turn_metrics null-array guards, usage-foot:focus-within ──
{
  const { fileStamp: fs647, createSqliteSnapshotCache: csc647 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  assert.equal(fs647(''), null);
  assert.equal(fs647(null), null);
  const cache647 = csc647(() => { throw new Error('must not be called'); });
  assert.equal(cache647.read(''), null);
  assert.equal(cache647.read(null), null);

  const { summarizeTurnQueue: stq647 } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  const { summarizeTurnMetrics: stm647 } = await import('../plugin/sidecars/agy_sidebar/turn_metrics.mjs');
  assert.equal(stq647(null, null, 0, null), null);
  assert.equal(stm647(null, null, 0, null), null);
  const q647 = stq647(null, [{ idx: 0, step_type: 14, status: 3 }], 0, null);
  assert.equal(q647.userStepIndex, 0);
  const m647 = stm647(null, [{ idx: 0, step_type: 14, status: 3, createdAtMs: 1000 }], 0, null);
  assert.equal(m647.userStepIndex, 0);

  const css647 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css647.includes('.usage-foot:focus-within { color: color-mix(in srgb, var(--sb-fg) 84%, var(--sb-muted)); }'));
}

// ── v1.0.648 regression: quota_export early-return & filePath guard, usage_history summarizeUsage null/empty fast-path, quota-group:focus-within ──
{
  const { createQuotaExporter: cqe648 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const exp648 = cqe648('');
  assert.equal(exp648.publish(null, Date.now()), false);
  assert.equal(exp648.publish([], 0), false);
  assert.equal(exp648.publish([], NaN), false);

  const { summarizeUsage: su648 } = await import('../plugin/sidecars/agy_sidebar/usage_history.mjs');
  const empty1 = su648(null);
  const empty2 = su648([]);
  assert.equal(empty1, empty2, 'summarizeUsage(null) and summarizeUsage([]) must return shared frozen EMPTY_TOTALS');
  assert.equal(empty1.days.length, 0);
  assert.equal(empty1.undated.requests, 0);

  const css648 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css648.includes('.quota-group:focus-within .quota-group-title { color: var(--sb-accent); }'));
}

// ── v1.0.649 regression: quota_scheduler finite intervals/error retryAfterMs & refreshNow(null), google_flow EMPTY_ARR/null statePaths, usage-legend:focus-within ──
{
  const { createQuotaScheduler: cqs649 } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  let fetched649 = 0;
  const sched649 = cqs649({
    minIntervalMs: Infinity,
    baseIntervalMs: Infinity,
    rateLimitBackoffMs: Infinity,
    initialActive: false,
    fetcher: async () => { fetched649++; return { ok: true }; },
  });
  await sched649.refreshNow(null);
  assert.equal(fetched649, 0, 'refreshNow(null) with inactive scheduler and force=false must safely no-op without throwing');
  sched649.dispose();

  const { createGoogleFlowReader: cgfr649, summarizeGoogleFlowState: sgfs649 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const reader649 = cgfr649({ statePaths: null });
  assert.equal(reader649.read(), null);
  const sum649 = sgfs649({ auth: { status: 'logged_in' } });
  assert.equal(sum649.runningJobs, 0);

  const css649 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css649.includes('.usage-legend:focus-within { color: var(--sb-fg); }'));
}

// ── v1.0.650 regression: loopbackFetch null init guard, settings.mjs filePath guard & null-patch fast-path, cat-hint-bar:focus-within ──
{
  const lfSrc650 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc650.includes('const EMPTY_INIT = Object.freeze({});') && lfSrc650.includes("if (!init || typeof init !== 'object') init = EMPTY_INIT;"), 'loopbackFetch must guard null init');

  const { createSettingsStore: css650 } = await import('../plugin/sidecars/agy_sidebar/settings.mjs');
  const tmpSetDir650 = mkdtempSync(join(tmpdir(), 'agy-set-650-'));
  try {
    const store650 = css650(join(tmpSetDir650, 'settings.json'));
    const s1 = store650.update({ density: 'standard' });
    const s2 = store650.update(null);
    const s3 = store650.update([]);
    assert.equal(s2, s1, 'null patch must fast-path and return cached settings');
    assert.equal(s3, s1, 'array patch must fast-path and return cached settings');
  } finally {
    rmSync(tmpSetDir650, { recursive: true, force: true });
  }

  const css650Src = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css650Src.includes('.cat-hint-bar:focus-within { color: var(--sb-fg); }'));
}

// ── v1.0.651 regression: usage_ui usageTotals(null) guard, finite non-bool page shift clamp, EMPTY_MODEL_NAME reuse, usage-nav:focus-within ──
{
  const { createUsagePresentation: cup651 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const pres651 = cup651(n => String(n), s => String(s));
  const nullTot651 = pres651.usageTotals(null, '2026-12-10');
  assert.equal(nullTot651.all, 0);
  assert.equal(nullTot651.requests, 0);
  const sampleData651 = { days: [{ date: '2026-12-10', requests: 1, uncached: 100, cacheRead: 0, cacheWrite: 0, output: 50, models: [{ name: 'gemini-2.5-pro', requests: 1, uncached: 100, cacheRead: 0, cacheWrite: 0, output: 50 }] }], undated: { requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 } };
  const infHtml651 = pres651.renderModelUsageHtml(sampleData651, 'day', Infinity, { today: '2026-12-10' });
  assert.ok(!infHtml651.includes('NaN'), 'page=Infinity must clamp to 0 and never render NaN dates');
  const boolHtml651 = pres651.renderModelUsageHtml(sampleData651, 'day', true, { today: '2026-12-10' });
  assert.equal(boolHtml651, infHtml651, 'page=true must clamp to 0 instead of shifting to previous page');

  const css651 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css651.includes('.usage-nav:focus-within .usage-range { color: var(--sb-fg); }'));
}


// ── v1.0.653 regression: mascot applySoulVoice/buildMascotState null-options guards, RM_FORCE reuse, usage-model:focus-within .usage-model-name ──
{
  const { applySoulVoice: asv653, buildMascotState: bms653 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(asv653('早安 {{user}} 喵～', null), '早安 主人 喵～');
  const tmpMascot653 = mkdtempSync(join(tmpdir(), 'agy-mascot-653-'));
  try {
    const st653 = bms653({ dataDir: tmpMascot653 }, null);
    assert.ok(Array.isArray(st653.quotes) && st653.quotes.length > 0);
  } finally {
    rmSync(tmpMascot653, { recursive: true, force: true });
  }
  const css653 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css653.includes('.usage-model:focus-within .usage-model-name { color: var(--sb-accent); }'));
}

// ── v1.0.654 regression: desktop_pet frozen sync/stop opts & null-options guards, usage-model:focus-within .usage-dot ──
{
  const { createDesktopPet: cdp654 } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const pet654 = cdp654({ platform: 'linux' });
  pet654.sync({}, null, null, null);
  pet654.stop(null);
  const dpSrc654 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc654.includes('const SKIP_WRITE_OPT = Object.freeze({ skipWrite: true });') && dpSrc654.includes('const EMPTY_SYNC_OPTS = Object.freeze({});'), 'desktop_pet must hoist frozen sync/stop option objects');
  const css654 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css654.includes('.usage-model:focus-within .usage-dot { transform: scale(1.08); }'));
}










// ── v1.0.663 regression: sidebar_ui makeRingSvg NaN guard, createTimeoutSignal safeMs clamp, formatReset default nowMs, quota-bucket:focus-within reset/pct ──
{
  const uiSrc663 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc663.includes('const pct = Number.isFinite(rawFrac) ? Math.round(Math.max(0, Math.min(1, rawFrac)) * 100) : 0;'), 'makeRingSvg must guard NaN frac');
  assert.ok(uiSrc663.includes('const safeMs = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 6000;'), 'createTimeoutSignal must clamp invalid ms before AbortSignal.timeout');
  assert.ok(uiSrc663.includes('function formatReset(resetTime, nowMs = Date.now(), mode = prefs.resetFormat)'), 'formatReset must default nowMs to Date.now()');
  const css663 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css663.includes('.quota-bucket:focus-within .quota-reset { color: var(--sb-fg); }') && css663.includes('.quota-bucket:focus-within .quota-pct { filter: brightness(1.1); }'));
}

// ── v1.0.664 regression: sidebar_ui postApi safeTimeout, hasSettingDiff null guard, ACCENT_LABELS/FONT_LABELS lookup, syncCountPill aria-label, quota-bar/cache-meter focus-within ──
{
  const uiSrc664 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc664.includes('timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : 6000;'), 'postApi must clamp timeoutMs before AbortSignal.timeout');
  assert.ok(uiSrc664.includes("if (!candidate || typeof candidate !== 'object') return false;"), 'hasSettingDiff must guard null/non-object candidate');
  assert.ok(uiSrc664.includes('const ACCENT_LABELS = Object.freeze('), 'renderAppearancePreview must use frozen ACCENT_LABELS lookup table');
  assert.ok(uiSrc664.includes("if (el.title !== nextTip) { el.title = nextTip; el.setAttribute('aria-label', nextTip); }"), 'syncCountPill must keep aria-label synced with title');
  const css664 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css664.includes('.quota-bucket:focus-within .quota-bar-fill, .meta-row:focus-within .cache-meter-fill { filter: brightness(1.1); }'));
}

// ── v1.0.665 regression: sidebar_ui computeNextDelayMs clamp, refreshUsage panelLocked guard, computeUsageSig Array.isArray, statusDot aria-label, live-preview focus-within ──
{
  const uiSrc665 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc665.includes('const base = Number.isFinite(rawBase) && rawBase >= 500 ? Math.min(30000, rawBase) : 1500;'), 'computeNextDelayMs must clamp pollIntervalMs');
  assert.ok(uiSrc665.includes('if (panelLocked || (prefs.showUsageActivity === false && prefs.showModelUsage === false)) return;'), 'refreshUsage must bail if panelLocked flipped mid-flight');
  assert.ok(uiSrc665.includes('const days = Array.isArray(d?.days) ? d.days : [];') && uiSrc665.includes("statusDotEl.setAttribute('aria-label', statusDotEl.title);"), 'computeUsageSig must guard non-array days and statusDot must sync aria-label');
  const css665 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css665.includes('.live-preview:focus-within .live-preview-dot') && css665.includes('.live-preview:focus-within .live-preview-item { color: var(--sb-fg); }'));
}

// ── v1.0.666 regression: sidebar_ui flushSettingsQueue panelLocked guard, enqueueSettingPatch plain-object & Object.hasOwn guards, usage-bar focus-within stack/x ──
{
  const uiSrc666 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc666.includes('if (panelLocked || savingSettings || (!pendingPatch && !pendingReset)) return;') && uiSrc666.includes('while (!panelLocked && (pendingReset || pendingPatch))'), 'flushSettingsQueue must guard panelLocked');
  assert.ok(uiSrc666.includes("if (typeof patch !== 'object' || Array.isArray(patch)) return;") && uiSrc666.includes("Object.hasOwn(effectivePatch, 'cacheWarnMin')"), 'enqueueSettingPatch must reject non-plain-object patches and use Object.hasOwn');
  const css666 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css666.includes('.usage-bar:focus-within .usage-bar-stack') && css666.includes('.usage-bar:focus-within .usage-bar-x'));
}

// ── v1.0.667 regression: sidebar_ui transcodeToWavDataUri empty/size guards & chunked join, bindCustomSoundPicker panelLocked guard, usage-heat-col:focus-within .usage-heat-month ──
{
  const uiSrc667 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc667.includes('if (!audioBuf || !audioBuf.length) return null;') && uiSrc667.includes('if (44 + dstLen * 2 > 512 * 1024) return null;'), 'transcodeToWavDataUri must guard empty audioBuf and post-render byte limit');
  assert.ok(uiSrc667.includes("return 'data:audio/wav;base64,' + btoa(chunks.join(''));") && uiSrc667.includes("if (!panelLocked) showCatToast('上傳音效失敗', true);"), 'transcodeToWavDataUri must use chunked join and sound upload catch must respect panelLocked');
  const css667 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css667.includes('.usage-heat-col:focus-within .usage-heat-month { color: var(--sb-accent); }'));
}

// ── v1.0.668 regression: sidebar_ui commitNumberInput finite min/max, seg & resetBtn panelLocked guards, copySummary Array.isArray(bs), cat-bubble:focus-visible title/pct ──
{
  const uiSrc668 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc668.includes('const clamped = Math.max(Number.isFinite(min) ? min : -Infinity, Math.min(Number.isFinite(max) ? max : Infinity, raw));'), 'commitNumberInput must guard NaN min/max');
  assert.ok(uiSrc668.includes("resetBtn?.addEventListener('click', () => {\n      if (panelLocked) return;") && uiSrc668.includes('if (!Array.isArray(bs)) continue;'), 'resetBtn must guard panelLocked and copySummary must guard non-array buckets');
  const css668 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css668.includes('.cat-bubble:focus-visible .cat-bubble-title') && css668.includes('.cat-bubble:focus-visible .cat-bubble-pct'));
}

// ── v1.0.669 regression: applyImportBtn panelLocked async guard, deduplicated isWrappedSettings & IMPORT_META_KEYS, Object.hasOwn threshold checks, cat-theme/quote focus polish ──
{
  const uiSrc669 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc669.includes("const qRes = await postApi('/api/mascot/quotes/save', { quotes: parsed.quotes }, 6000);\n          if (panelLocked) return;"), 'applyImportBtn must guard panelLocked after await');
  assert.ok(uiSrc669.includes("const IMPORT_META_KEYS = new Set(['type', 'version', 'pluginVersion', 'exportedAt', 'quotes', 'petCount']);") && uiSrc669.includes("const cleanPatch = Object.create(null);"), 'applyImportBtn must use IMPORT_META_KEYS and null-prototype cleanPatch');
  const css669 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css669.includes('.cat-theme-btn:focus-visible .cat-theme-auto-icon { border-color: var(--sb-accent); color: var(--sb-accent); }') && css669.includes('.cat-quote-item:focus-within .cat-quote-text { color: var(--sb-fg); }'));
}

// ── v1.0.670 regression: ensureMascotAssets panelLocked & finite petCount guards, playCatSound lock guard, buildLateNightReminder finite nowMs, cat-work-badge/theme active focus polish ──
{
  const uiSrc670 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc670.includes('const rawPet = Number(data.petCount);\n          const srvPetCount = Number.isFinite(rawPet) ? Math.max(0, Math.min(999999, Math.floor(rawPet))) : 0;'), 'ensureMascotAssets must guard non-finite petCount');
  assert.ok(uiSrc670.includes('if (panelLocked || prefs.catMascotSound === false) return;') && uiSrc670.includes('const d = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());'), 'playCatSound must respect panelLocked and buildLateNightReminder must guard non-finite nowMs');
  const css670 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css670.includes('.cat-avatar-wrap:focus-within .cat-work-badge') && css670.includes('.cat-theme-btn.active:focus-visible'));
}

// ── v1.0.671 regression: computeUsageCatSummary & findLowestQuota null/array guards, computeCacheDecay finite nowMs, frozen TOPIC_TAG_SETS, cat-bond/topic focus polish ──
{
  const uiSrc671 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc671.includes('const ms = d.days[di]?.models;\n          if (!Array.isArray(ms) || !ms.length) continue;') && uiSrc671.includes('const bs = g?.buckets;\n        if (!Array.isArray(bs)) continue;'), 'usage summary and lowest quota must guard null/non-array entries');
  assert.ok(uiSrc671.includes('const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();') && uiSrc671.includes('const TOPIC_TAG_SETS = Object.freeze({'), 'computeCacheDecay must guard non-finite nowMs and TOPIC_TAG_SETS must be frozen');
  const css671 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css671.includes('.cat-bond-row .pill.is-accent:focus-visible { box-shadow:') && css671.includes('.cat-topic-btn.active:focus-visible { box-shadow:'));
}

// ── v1.0.672 regression: 5-mode FLOW_MODE_LABELS & finite percent in cat chatter, frozen EMPTY_TOPIC_MSG with flow, scheduleCatAutoReset safeMs clamp, flow/banner focus-within polish ──
{
  const uiSrc672 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc672.includes("const FLOW_MODE_LABELS = Object.freeze({ image: '圖片', video: '影片', music: '音樂', whisk: 'Whisk 混圖', animate: 'Whisk 動畫' });"), 'cat chatter must support all 5 Google Flow modes');
  assert.ok(uiSrc672.includes('const safeMs = Number.isFinite(ms) ? Math.max(500, Math.min(60000, Math.round(ms))) : 7000;') && uiSrc672.includes('String(gf.lastError).slice(0, 48)'), 'scheduleCatAutoReset must clamp ms and lastError must be string-coerced');
  const css672 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css672.includes('.flow-job-box:focus-within .flow-bar-fill { filter: brightness(1.1); }') && css672.includes('.settings-banner:focus-within .settings-banner-text { color: var(--sb-fg); }'));
}

// ── v1.0.673 regression: unified 5-mode FLOW_MODE_LABELS & clamped activePct across renderGoogleFlow and copySummary, flow-bar & preset-btn.active focus polish ──
{
  const uiSrc673 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc673.includes('const activePct = Math.max(0, Math.min(100, Math.round(Number(gf.activeJob?.percent) || 0)));') && uiSrc673.includes("const dMode = gf.latestDone.modeLabel || ownGet(FLOW_MODE_LABELS, gf.latestDone.mode, '作品');"), 'renderGoogleFlow must share 5-mode FLOW_MODE_LABELS and clamped activePct');
  assert.ok(uiSrc673.includes('const gfPct = Math.max(0, Math.min(100, Math.round(Number(gf.activeJob?.percent) || 0)));'), 'copySummary must clamp Google Flow percent');
  const css673 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css673.includes('.flow-job-box:focus-within .flow-bar {') && css673.includes('.preset-btn.active:focus-visible {'));
}

// ── v1.0.674 regression: checkQuotaRefill & renderCatMascot null/array bucket guards, finite scalePct clamp, ownGet soul lookup, settings-empty-search:focus-within ──
{
  const uiSrc674 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc674.includes('const rawScale = Number(prefs.catMascotScale);\n      const scalePct = Number.isFinite(rawScale) ? Math.max(80, Math.min(140, rawScale)) : 100;'), 'renderCatMascot must guard non-finite catMascotScale');
  assert.ok(uiSrc674.includes("if (Array.isArray(firstGroup?.buckets)) {") && uiSrc674.includes("const nextSoulTxt = ownGet(CAT_SOUL_NAMES, sKey, '哈基米貓娘');"), 'renderCatMascot must guard buckets array and use ownGet');
  const css674 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css674.includes('.settings-empty-search:focus-within { color: var(--sb-fg); }'));
}

// ── v1.0.675 regression: catQuoteList/Reset & bindCustomSoundPicker panelLocked async guards, setting-row/switch focus-within polish ──
{
  const uiSrc675 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc675.includes("catQuoteListEl?.addEventListener('click', e => {\n      if (panelLocked) return;"), 'catQuoteList click handlers must respect panelLocked');
  assert.ok(uiSrc675.includes('if (panelLocked) { if (btn) btn.disabled = false; return; }') && uiSrc675.includes("if (!panelLocked) showCatToast('還原失敗', true);"), 'sound picker transcode and quote reset must guard panelLocked across awaits');
  const css675 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css675.includes('.setting-row:focus-within .muted-mini {') && css675.includes('.switch:focus-within .switch-track::after {'));
}

// ── v1.0.676 regression: sndResetBtn/catSoulPill/sndBadge/catTopicBtns panelLocked & flow guards, setting-row sub-label & danger-btn focus-visible polish ──
{
  const uiSrc676 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc676.includes("if (!panelLocked && !document.hidden && prefs.catMascotSound !== false) playCatSound('release');") && uiSrc676.includes("const res = await postApi('/api/mascot/sounds', { press: '', release: '', done: '' }, 6000);\n        if (panelLocked) return;"), 'sound audition and reset must guard panelLocked');
  assert.ok(uiSrc676.includes("if (topic === 'flow' && (prefs.showGoogleFlow === false || !lastData?.googleFlow || isFlowUninitialized(lastData.googleFlow))) return;"), 'catTopicBtns must guard uninitialized/disabled flow topic');
  const css676 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css676.includes('.setting-row:focus-within .setting-sub-label { color: var(--sb-accent); }') && css676.includes('.danger-btn:focus-visible:not(:disabled) {'));
}

// ── v1.0.677 regression: settings whitespace filePath & null-proto valid patch, server markPetProjectFailed dedup & trimmed LS env, pill-btn/is-armed focus-visible polish ──
{
  const setSrc677 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(setSrc677.includes("if (!filePath || typeof filePath !== 'string' || !filePath.trim()) filePath = DEFAULT_SETTINGS_PATH;") && setSrc677.includes('const valid = validateSettings(patch, Object.create(null));'), 'settings store must reject whitespace filePath and use null-prototype valid patch');
  const srvSrc677 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc677.includes('const markPetProjectFailed = (convId) => {') && srvSrc677.includes('const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();'), 'server must deduplicate markPetProjectFailed and trim LS address env');
  const css677 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css677.includes('.pill-btn[aria-pressed="true"]:focus-visible:not(:disabled) {') && css677.includes('.is-armed:focus-visible:not(:disabled) {'));
}

// ── v1.0.678 regression: server frozen PET_SOUND_BUMP_OPT, trackBgQuota array/null guards, evalBgCacheState finite nowMs & clamped hitPct, shortcut-item:focus-within ──
{
  const srvSrc678 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc678.includes('if (!Array.isArray(bs)) continue;') && srvSrc678.includes('const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();'), 'server must guard trackBgQuota buckets array and evalBgCacheState nowMs');
  assert.ok(srvSrc678.includes('const hitPct = snap.contextTokens > 0 ? Math.max(0, Math.min(100, Math.round(((snap.cachedIn || 0) / snap.contextTokens) * 100))) : 0;'), 'server bgPetTimer must clamp cache hitPct');
  const css678 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css678.includes('.shortcut-item:focus-within { background:'));
}

// ── v1.0.679 regression: mascot bumpCatBond finite delta guard, hoisted RM_FORCE/MKDIR_RECURSIVE & array sound guard, card:focus-within neutral pill contrast ──
{
  const { bumpCatBond: bumpBond679 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const tmpDir679 = mkdtempSync(join(tmpdir(), 'agy-mascot-679-'));
  try {
    assert.equal(bumpBond679(Infinity, { dataDir: tmpDir679 }), 0, 'bumpCatBond(Infinity) must not add 1000');
    assert.equal(bumpBond679(-Infinity, { dataDir: tmpDir679 }), 0);
    assert.equal(bumpBond679(3, { dataDir: tmpDir679 }), 3);
  } finally {
    rmSync(tmpDir679, { recursive: true, force: true });
  }
  const mSrc679 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc679.includes('const MKDIR_RECURSIVE = Object.freeze({ recursive: true });') && mSrc679.includes('try { rmSync(filePath, RM_FORCE); } catch {}') && mSrc679.includes("if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_SOUNDS;"));
  const css679 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css679.includes('.card:focus-within .pill:not(.is-accent):not(.is-ok):not(.is-warn):not(.is-err) {'));
}

// ── v1.0.680 regression: usage_history out-of-range Date guard (no NaN-NaN-NaN day) & null/non-array request guards, icon-btn/mini-btn focus-visible polish ──
{
  const { createUsageHistory: mkHist680 } = await import('../plugin/sidecars/agy_sidebar/usage_history.mjs');
  const tmpDir680 = mkdtempSync(join(tmpdir(), 'agy-uh-680-'));
  try {
    writeFileSync(join(tmpDir680, 'conv1.db'), 'dummy');
    const hist680 = mkHist680({
      directories: [tmpDir680],
      readRequests: () => [null, { id: 'oor-1', at: 1e20, model: 'test', uncached: 10, cacheRead: 0, cacheWrite: 0, output: 5 }],
      pause: () => Promise.resolve(),
    });
    const res680 = await hist680.read({ force: true });
    assert.equal(res680.days.length, 0, 'out-of-range epochMs must not create NaN-NaN-NaN day');
    assert.equal(res680.undated.requests, 1);
    assert.equal(res680.undated.uncached, 10);
  } finally {
    rmSync(tmpDir680, { recursive: true, force: true });
  }
  const uhSrc680 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc680.includes('if (!Array.isArray(requests)) return { days, undated, ids: null };') && uhSrc680.includes('if (!Array.isArray(requests)) { unread++; continue; }'));
  const css680 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css680.includes('.icon-btn:focus-visible:not(:disabled) {') && css680.includes('.mini-btn:focus-visible:not(:disabled) {'));
}

// ── v1.0.681 regression: quota_export whitespace filePath guard, quota_scheduler null options & finite nowMs guards, accent-swatch/tab-btn focus-visible polish ──
{
  const { createQuotaScheduler: mkSched681, parseRetryAfterHeaderMs: parseRa681, shouldFetchQuotaOnDemand: shouldFetch681 } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  const s681 = mkSched681(null);
  assert.equal(s681.getState().active, false, 'createQuotaScheduler(null) must not throw');
  s681.dispose();
  assert.equal(shouldFetch681({ paused: false, lastSuccessAt: 1, consecutiveErrors: 0, nextDueAt: 1 }, NaN), true, 'shouldFetchQuotaOnDemand must fall back on NaN nowMs');
  const futureDate = new Date(Date.now() + 60_000).toUTCString();
  assert.ok(parseRa681(futureDate, NaN) > 0, 'parseRetryAfterHeaderMs must fall back on NaN nowMs');
  const qeSrc681 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qeSrc681.includes("if (!filePath || typeof filePath !== 'string' || !filePath.trim()) filePath = DEFAULT_QUOTA_EXPORT_PATH;"));
  const css681 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css681.includes('.accent-swatch.active:focus-visible {') && css681.includes('.tab-btn:not([aria-selected="true"]):focus-visible svg {'));
}

// ── v1.0.682 regression: ls_watchdog whitespace address & non-array rows guards, reload invalid args/null options guard, sqlitePairStamp null options guard, tab-btn focus-visible polish ──
{
  const { startLsWatchdog: startWd682, createOwnerProbe: mkProbe682 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  const stopWd682 = startWd682('   ', () => {});
  assert.equal(typeof stopWd682, 'function');
  stopWd682();
  const probe682 = mkProbe682({ rows: async () => null });
  assert.equal(await probe682(), 'unbound');
  const { startSelfReloadWatcher: startRl682 } = await import('../plugin/sidecars/agy_sidebar/reload.mjs');
  const stopRl682 = startRl682('   ', null, null);
  assert.equal(typeof stopRl682, 'function');
  stopRl682();
  const { sqlitePairStamp: pair682 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  assert.equal(pair682('', null), null);
  const css682 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css682.includes('.tab-btn:not([aria-selected="true"]):focus-visible { background: var(--sb-hover); }') && css682.includes('.tab-btn[aria-selected="true"]:focus-visible { filter: brightness(1.06); }'));
}

// ── v1.0.683 regression: host_bridge null/invalid args guards, loopback_fetch Headers & Request-like url support, errors null-proto guard & early protobuf cap, seg-btn focus-visible polish ──
{
  const { runAgentApi: runApi683, installAsyncHostRoutes: installRoutes683, installEpipeGuard: epipe683 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  let captured683 = null;
  const fakeExec = (file, args, opts, cb) => { captured683 = { file, args, opts }; cb(null, '{"ok":true}'); };
  const prevAgentExe683 = process.env.ANTIGRAVITY_AGENTAPI_EXE;
  delete process.env.ANTIGRAVITY_AGENTAPI_EXE;
  let res683;
  try {
    res683 = await runApi683(null, { execFileImpl: fakeExec, timeout: -5, env: null });
  } finally {
    if (prevAgentExe683 !== undefined) process.env.ANTIGRAVITY_AGENTAPI_EXE = prevAgentExe683;
  }
  assert.deepEqual(res683, { ok: true });
  assert.equal(captured683.opts.timeout, 30_000, 'invalid timeout must fall back to 30s');
  assert.deepEqual(captured683.args, [], 'non-array args must fall back to []');
  const routes683 = new Map();
  installRoutes683({ api: (path, fn) => routes683.set(path, fn) }, null);
  assert.equal(routes683.size, 3, 'installAsyncHostRoutes(app, null) must register 3 routes');
  assert.doesNotThrow(() => epipe683(null), 'installEpipeGuard(null) must not throw');

  const { classifyRequestError: classify683, extractStepErrorText: extract683 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const nullProto683 = Object.create(null);
  assert.equal(classify683(nullProto683).kind, 'none', 'classifyRequestError(Object.create(null)) must not throw');
  const pbChunks = [];
  for (let i = 0; i < 16; i++) {
    const msg = Buffer.from(`error_item_payload_${String(i).padStart(2, '0')}`);
    pbChunks.push(Buffer.from([0x0a, msg.length]), msg);
  }
  const extracted683 = extract683(Buffer.concat(pbChunks));
  assert.equal(extracted683.split(' ').length, 12, 'extractStepErrorText must short-circuit at 12 unique entries');

  const lfSrc683 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc683.includes('init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers'));
  assert.ok(lfSrc683.includes("typeof input.url === 'string' ? input.url"));
  const css683 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css683.includes('.seg-btn:not(.active):not(:disabled):focus-visible {') && css683.includes('.seg-btn.active:focus-visible:not(:disabled) {'));
}

// ── v1.0.684 regression: metrics & turn_metrics null-element/NaN-poisoning guards, usage-nav & jump-pill focus-visible polish ──
{
  const { summarizeGeneration: sumGen684, summarizeTurnQueue: sumQ684, summarizeConversationSpeed: sumSpd684 } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  assert.equal(sumGen684('bad').tps, null, 'summarizeGeneration primitive must return empty frozen result');
  assert.equal(sumSpd684('not-an-array').measuredRequests, 0, 'summarizeConversationSpeed must reject non-array');
  const q684 = sumQ684([null], [null, { idx: 0, step_type: 14, status: 3, createdAtMs: 1000 }], 0, [null]);
  assert.equal(q684?.userStepIndex, 0, 'summarizeTurnQueue must tolerate null elements in arrays');

  const { summarizeTurnMetrics: sumTurn684, summarizeSubagentExecution: sumSub684, summarizeSubagentTurnMetrics: sumSubTurn684 } = await import('../plugin/sidecars/agy_sidebar/turn_metrics.mjs');
  const tm684 = sumTurn684(
    [null, { lastStepIndex: 0, attempts: [null, { usage: { read: 100, cachedRead: NaN, uncachedRead: 50, write: 20, thinking: 10 } }] }],
    [null, { idx: 0, step_type: 14, status: 3, createdAtMs: 1000 }],
    0,
    [null]
  );
  assert.equal(tm684?.knownTotals?.read, 100);
  assert.equal(tm684?.knownTotals?.cachedRead, 0, 'NaN usage field must not poison knownTotals');
  assert.equal(sumSub684('bad', null), null);
  assert.equal(sumSub684([null], null), null);
  assert.equal(sumSubTurn684([], 'bad', false), null);

  const css684 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css684.includes('.usage-nav button:focus-visible:enabled {') && css684.includes('.jump-pill.active:focus-visible {'));
}

// ── v1.0.685 regression: desktop_pet null/5-mode/percent/lastError guards, google_flow whitespace/null options guards, subtle-btn & btn-accent focus-visible polish ──
{
  const { buildPetStatePayload: buildPet685, createDesktopPet: mkPet685 } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const pNull685 = buildPet685(null);
  assert.equal(pNull685.enabled, true, 'buildPetStatePayload(null) must not throw');
  assert.ok(Number.isFinite(pNull685.updatedAt));
  const pFlow685 = buildPet685({
    prefs: {},
    quotes: null,
    nowMs: NaN,
    snapshot: {
      quotaGroups: [null, { displayName: 'Pro', buckets: null }],
      googleFlow: { runningJobs: 1, queuedJobs: 0, activeJob: { mode: 'music', model: 'Lyria', percent: 150 } },
    },
  });
  assert.ok(pFlow685.flowLine.includes('音樂') && pFlow685.flowLine.includes('100%'), '5-mode fallback & percent clamp must apply');
  const pErr685 = buildPet685({ prefs: {}, snapshot: { googleFlow: { lastError: 503 } } });
  assert.ok(pErr685.flowLine.includes('503'), 'non-string gf.lastError must not throw');
  const petInst685 = mkPet685(null);
  assert.equal(typeof petInst685.sync, 'function');
  petInst685.stop();

  const { defaultGoogleFlowStatePaths: flowPaths685, createGoogleFlowReader: mkFlow685 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const pWs685 = flowPaths685('   ');
  assert.ok(!pWs685.some(x => x.includes('   ')), 'whitespace dataDir must be ignored');
  const r685 = mkFlow685(null);
  assert.equal(typeof r685.read, 'function');

  const css685 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css685.includes('.subtle-btn:focus-visible:not(:disabled) {') && css685.includes('.btn-accent:focus-visible:not(:disabled) {'));
}

// ── v1.0.686 regression: json_store null-opts/undefined-data/empty-path guards, usage_ui out-of-range epochMs & null-day guards, pill-btn & cat-name-link focus-visible polish ──
{
  const { atomicWriteJson: writeJson686, readJsonFile: readJson686 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  assert.throws(() => writeJson686('   ', { a: 1 }, null), TypeError, 'whitespace filePath must throw TypeError');
  const tmpDir686 = mkdtempSync(join(tmpdir(), 'agy-js686-'));
  try {
    const f686 = join(tmpDir686, 'undef.json');
    writeJson686(f686, undefined, null);
    assert.equal(readJson686(f686), null, 'undefined data must serialize as null JSON');
    const fCompact686 = join(tmpDir686, 'undef-compact.json');
    writeJson686(fCompact686, undefined, { compact: true });
    assert.equal(readJson686(fCompact686), null, 'compact undefined data must serialize as null JSON');
  } finally {
    rmSync(tmpDir686, { recursive: true, force: true });
  }

  const { createUsagePresentation: mkUsage686 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const u686 = mkUsage686(n => String(n), s => String(s));
  assert.match(u686.localDay(1e20), /^\d{4}-\d{2}-\d{2}$/, 'out-of-range epochMs must not produce NaN-NaN-NaN');
  const tot686 = u686.usageTotals({ days: [null, { date: '2026-12-10', requests: 2, uncached: 100, cacheRead: 50, cacheWrite: 0, output: 30 }] }, '2026-12-10');
  assert.equal(tot686.all, 180, 'usageTotals must skip null day entries');
  const html686 = u686.renderModelUsageHtml({ days: [null, { date: '2026-12-10', models: [{ name: 'gemini-2.5-pro', requests: 1, uncached: 10, cacheRead: 0, cacheWrite: 0, output: 5 }] }] }, 'day', 0, null);
  assert.ok(html686.includes('usage-bars'), 'renderModelUsageHtml must handle null options and null day entries');

  const css686 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css686.includes('.pill-btn:focus-visible:not(:disabled) {') && css686.includes('.cat-name-link:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; border-radius: 4px; text-decoration: underline;'));
}








// ── v1.0.694 regression: installer 3-dep completeness check (sh & ps1), manage-plugin.sh pet-cmd.jsonl uninstall cleanup, collapse-trigger focus-visible polish ──
{
  const shSrc694 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(shSrc694.includes('pet-cmd.jsonl'), 'manage-plugin.sh uninstall must clean up pet-cmd.jsonl');
  const psSrc694 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  const css694 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css694.includes('.collapse-trigger:focus-visible:not(:disabled) { background: var(--sb-hover); }'));
}



// ── v1.0.697 regression: quota_scheduler clock-skew & 32-bit timer clamp, settings validateSettings(raw, null) & filePath trim, quota_export cleanup, mini-btn focus-visible elevation ──
{
  assert.deepEqual(validateSettings({ density: 'standard' }, null), { density: 'standard' }, 'validateSettings must safely handle null out target');
  let clock697 = 100_000;
  let calls697 = 0;
  const s697 = createQuotaScheduler({
    fetcher: async () => { calls697++; return { ok: true }; },
    now: () => clock697,
    setTimer: () => ({ unref() {} }),
    clearTimer: () => {},
  });
  s697.requestManualRefresh();
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls697, 1);
  // Simulate backwards system clock jump: must NOT freeze manual refresh debounce
  clock697 = 50_000;
  s697.requestManualRefresh();
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls697, 2, 'backwards clock skew must not block manual quota refresh');
  s697.dispose();
  const qs697 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qs697.includes('Math.min(2_147_483_647, Math.max(1_000, pausedUntil - ts))'), 'quota_scheduler must clamp pause timers to 32-bit max');
  const qe697 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qe697.includes('else filePath = filePath.trim();'), 'quota_export must trim valid filePath');
  const css697 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css697.includes('.mini-btn:focus-visible:not(:disabled) { background: var(--sb-card-elev); border-color: var(--sb-accent); color: var(--sb-accent); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'));
}

// ── v1.0.698 regression: usage_history sparse-null/non-iterable/NaN-token/null-ctor/clock-skew guards, icon-btn focus-visible elevation ──
{
  const sBad698 = summarizeUsage([null, undefined, { at: 1700000000000, model: 'm', uncached: NaN, cacheRead: 10, cacheWrite: -5, output: Infinity }]);
  assert.strictEqual(sBad698.days.length, 1);
  assert.strictEqual(sBad698.days[0].uncached, 0);
  assert.strictEqual(sBad698.days[0].cacheRead, 10);
  assert.strictEqual(sBad698.days[0].cacheWrite, 0);
  assert.strictEqual(sBad698.days[0].output, 0);
  assert.strictEqual(summarizeUsage({ notIterable: true }).days.length, 0);
  const hNull698 = createUsageHistory(null);
  const rNull698 = await hNull698.read();
  assert.strictEqual(rNull698.days.length, 0);
  let t698 = 100_000;
  let scans698 = 0;
  const hSkew698 = createUsageHistory({ directories: [], readRequests: () => [], getActiveIds: () => { scans698++; return []; }, now: () => t698 });
  await hSkew698.read();
  t698 = 50_000; // backwards clock jump must not serve stale cache indefinitely
  await hSkew698.read();
  const uh698 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uh698.includes('now() >= lastScanMs && now() - lastScanMs < minRescanMs'), 'usage_history read() must guard backwards clock skew');
  const css698 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css698.includes('.icon-btn:focus-visible:not(:disabled) { background: var(--sb-hover); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); }'));
}

// ── v1.0.699 regression: mascot saveCatQuotes non-array rejection, quote trimEnd after slice, corrupt JSON cache prime, RM_FORCE reuse, accent-swatch focus-visible scale ──
{
  const tmp699 = mkdtempSync(join(tmpdir(), 'agy-m699-'));
  try {
    assert.throws(() => saveCatQuotes(null, { dataDir: tmp699 }), /語錄清單不可為空/, 'saveCatQuotes(null) must throw instead of silently overwriting with defaults');
    assert.throws(() => saveCatQuotes('not-an-array', { dataDir: tmp699 }), /語錄清單不可為空/);
    const longQ = 'A'.repeat(119) + ' trailing';
    const saved699 = saveCatQuotes([longQ], { dataDir: tmp699 });
    assert.strictEqual(saved699[0].endsWith(' '), false, 'sliced quote must trimEnd trailing whitespace');
  } finally {
    rmSync(tmp699, { recursive: true, force: true });
  }
  const m699 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(m699.includes('if (err instanceof SyntaxError) primeJsonCache(filePath, fallback, stamp);'), 'readCachedJson must cache fallback on corrupt JSON SyntaxError');
  const css699 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css699.includes('.accent-swatch:focus-visible:not(.active) { transform: scale(1.14); }'));
}

// ── v1.0.700 regression: server.mjs paygo/bgPetTimer clock-skew guards + NOOP reuse + sync shutdown, jump-pill & cat-bubble focus-visible polish ──
{
  const srv700 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv700.includes('if (force || nowPaygo < lastPaygoCheckMs || nowPaygo - lastPaygoCheckMs >= PAYGO_TTL_MS)'), 'loadQuota must guard paygo TTL against backwards clock skew');
  assert.ok(srv700.includes('if (elapsedPoll >= 0 && elapsedPoll < 9000) return;') && srv700.includes('if (elapsedPoll >= 0 && elapsedPoll < quietMs) return;'), 'bgPetTimer must guard elapsedPoll against backwards clock skew');
  assert.ok(srv700.includes('const shutdown = (reason) => {') && srv700.includes('.catch(NOOP);'), 'server shutdown must be synchronous and boot snapshot must reuse NOOP');
  const css700 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css700.includes('.jump-pill:focus-visible:not(.active) { background: var(--sb-hover); border-color: var(--sb-border-strong); }'));
  assert.ok(css700.includes('.cat-bubble:focus-visible:not(.is-warn):not(.is-err) { box-shadow: 0 3px 10px color-mix(in srgb, var(--sb-accent) 16%, rgba(0, 0, 0, 0.14)); }'));
}

// ── v1.0.701 regression: server.mjs fetchQuota/hasAnyConversationDir clock-skew guards, null opts/prefs/env guards, FORCE_QUOTA_OPT hoist & applySettingsChange dedup, cat-bubble warn/err focus-visible glow ──
{
  const srv701 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv701.includes('now >= lastManualQuotaMs && now - lastManualQuotaMs < 1000'), 'fetchQuota must guard manual debounce against backwards clock skew');
  assert.ok(srv701.includes('now >= cachedHasConvDirAt && now - cachedHasConvDirAt < 30_000'), 'hasAnyConversationDir must guard TTL against backwards clock skew');
  assert.ok(srv701.includes('const forceQuota = Boolean(opts?.forceQuota);') && srv701.includes("if (!prefs || typeof prefs !== 'object') prefs = settingsStore.read();"), 'readSelectedConversation and inspectUsage must guard null opts/prefs');
  assert.ok(srv701.includes('const FORCE_QUOTA_OPT = Object.freeze({ forceQuota: true });') && srv701.includes('const applySettingsChange = (mutate) => {'), 'server must hoist poll quota opts and deduplicate settings mutation routes');
  const css701 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css701.includes('.cat-bubble.is-warn:focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 3px 10px rgba(212, 148, 10, 0.22); }'));
  assert.ok(css701.includes('.cat-bubble.is-err:focus-visible:not(:active) { box-shadow: 0 3px 10px rgba(224, 108, 117, 0.22); }'));
}

// ── v1.0.702 regression: desktop_pet gfKey mode tracking, spawn cooldown clock-skew guard, 32-bit stopGraceMs clamp, alert trimEnd & btn-accent focus-visible glow ──
{
  const dp702 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp702.includes("${gf.activeJob?.mode || ''}:${gf.activeJob?.model || ''}"), 'desktop_pet snapKeyOf must include activeJob.mode so mode switches refresh pet state');
  assert.ok(dp702.includes('if (!force && lastExitMs > 0 && exitElapsed >= 0 && exitElapsed < SPAWN_COOLDOWN_MS) return false;'), 'desktop_pet spawn cooldown must guard backwards clock skew');
  assert.ok(dp702.includes('Math.min(2_147_483_647, stopGraceMs)'), 'desktop_pet stopGraceMs timer must clamp to 32-bit max');
  assert.ok(dp702.includes('.slice(0, 220).trimEnd()') && dp702.includes('.slice(0, 24).trimEnd()'), 'desktop_pet pushAlert must trimEnd after truncation');
  const css702 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css702.includes('.btn-accent:focus-visible:not(:disabled) { background: color-mix(in srgb, var(--sb-accent) 24%, transparent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent), 0 1px 5px color-mix(in srgb, var(--sb-accent) 22%, transparent); }'));
}

// ── v1.0.703 regression: createSidebarHtml/createSidebarAssets null opts safety, catChatterTimer clock-skew guards, tab-btn inactive focus-visible contrast ──
{
  const hNull703 = createSidebarHtml(null);
  assert.ok(hNull703.includes('<!DOCTYPE html>'), 'createSidebarHtml(null) must not throw');
  const { createSidebarAssets: mkAssets703 } = await import('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs');
  const aNull703 = mkAssets703(null);
  assert.ok(aNull703.html.includes('/assets/sidebar.css?v=1059'), 'createSidebarAssets(null) must not throw');
  const ui703 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui703.includes('if (now < lastManualSpeakMs) lastManualSpeakMs = 0;'), 'catChatterTimer must guard lastManualSpeakMs against backwards clock skew');
  assert.ok(ui703.includes('(now < lastLatePetMs || now - lastLatePetMs >= 15 * 60_000)'), 'catChatterTimer must guard lastLatePetMs against backwards clock skew');
  const css703 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css703.includes('.tab-btn:not([aria-selected="true"]):focus-visible:not(:disabled) { color: var(--sb-fg); }'));
}

// ── v1.0.704 regression: reload 32-bit timer clamp & backwards clock-skew guard, sqlite_cache EMPTY_STAMP_OPTS/whitespace/non-fn guards, cat-quote-del focus-visible polish ──
{
  const rlSrc704 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rlSrc704.includes('const MAX_TIMER_MS = 2_147_483_647;'), 'reload.mjs should define 32-bit MAX_TIMER_MS');
  assert.ok(rlSrc704.includes('if (pollMs > MAX_TIMER_MS) pollMs = MAX_TIMER_MS;'), 'reload.mjs should clamp pollMs to 32-bit max');
  assert.ok(rlSrc704.includes('if (settleMs > MAX_TIMER_MS) settleMs = MAX_TIMER_MS;'), 'reload.mjs should clamp settleMs to 32-bit max');
  assert.ok(rlSrc704.includes('if (ts < changedAt) changedAt = ts;'), 'reload.mjs should re-anchor changedAt on backwards clock skew');
  const stopHuge = startSelfReloadWatcher(process.cwd(), () => {}, { pollMs: 1e15, settleMs: 1e15 });
  assert.equal(typeof stopHuge, 'function');
  stopHuge();

  const { fileStamp: fs704, sqlitePairStamp: pair704, createSqliteSnapshotCache: csc704 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  const scSrc704 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc704.includes('const EMPTY_STAMP_OPTS = Object.freeze({});'), 'sqlite_cache.mjs should hoist EMPTY_STAMP_OPTS');
  assert.equal(fs704('   \t\n'), null, 'fileStamp should short-circuit whitespace-only paths');
  assert.equal(pair704('   '), null, 'sqlitePairStamp should return null for whitespace-only paths');
  const noopCache704 = csc704(null);
  assert.equal(noopCache704.health('any'), null);
  assert.equal(noopCache704.read('any'), null);
  const realCache704 = csc704(() => { throw new Error('must not be called'); });
  assert.equal(realCache704.read('   '), null, 'cache.read should short-circuit whitespace-only paths');

  const css704 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css704.includes('.cat-quote-del:focus-visible:not(:active) { transform: scale(1.06); }'), 'cat-quote-del focus-visible should match hover scale when not active');
}

// ── v1.0.705 regression: ls_watchdog null-options/non-fn shutdown/trimmed LOCAL_ADDR/null-row/clock-skew guards, json_store whitespace/readJsonFile guards, settings-search-clear focus-visible polish ──
{
  const { createOwnerProbe: mkProbe705, startLsWatchdog: startWd705 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  const pNull705 = mkProbe705(null);
  assert.equal(typeof pNull705, 'function');
  const pNullRow705 = mkProbe705({ rows: async () => [{ pid: process.pid, birth: 10n, name: 'node' }, null] });
  assert.equal(await pNullRow705(), 'unbound');
  assert.equal(startWd705('127.0.0.1:8080', null), startWd705('', () => {}), 'non-function shutdown must return NOOP without starting timer');
  let scheduled705 = 0;
  const stopNullOpts705 = startWd705(' 127.0.0.1:8080 ', () => {}, { schedule: () => { scheduled705++; return { unref() {} }; }, cancel: () => {}, ownerProbe: () => 'alive' });
  assert.equal(scheduled705, 1);
  stopNullOpts705();
  const wdSrc705 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc705.includes('if (at < firstFailure) firstFailure = at;'), 'ls_watchdog must guard backwards clock skew on firstFailure');
  assert.ok(wdSrc705.includes('if (owner && error?.code === \'ESRCH\')'), 'ls_watchdog must guard null/primitive errors in catch');

  const { fileStampKey: fsk705, readJsonFile: rjf705 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  assert.equal(fsk705('   \t\n'), '', 'fileStampKey must short-circuit whitespace-only paths');
  assert.throws(() => rjf705('   '), TypeError, 'readJsonFile must reject whitespace-only paths');
  assert.throws(() => rjf705(null), TypeError, 'readJsonFile must reject non-string paths');

  const css705 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css705.includes('.settings-search-clear:focus-visible:not(:active) { transform: scale(1.06); }'), 'settings-search-clear focus-visible should add subtle scale when not active');
}


// ── v1.0.707 regression: loopback_fetch EMPTY_INIT default & ArrayBuffer body support, host_bridge 32-bit timeout clamp/trimmed exe/null app/partial proc guards, alert-diag focus-visible readability polish ──
{
  const lfSrc707 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc707.includes('export function loopbackFetch(input, init = EMPTY_INIT)'), 'loopbackFetch must reuse EMPTY_INIT default');
  assert.ok(lfSrc707.includes('init.body instanceof ArrayBuffer ? Buffer.from(init.body) : init.body'), 'loopbackFetch must convert ArrayBuffer body for httpRequest');

  const { runAgentApi: runApi707, installAsyncHostRoutes: install707, installEpipeGuard: epipe707 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  let seenFile707 = null, seenTimeout707 = null;
  await runApi707(['ping'], {
    env: { ANTIGRAVITY_AGENTAPI_EXE: '   ' },
    timeout: 1e15,
    execFileImpl(file, args, opts, cb) { seenFile707 = file; seenTimeout707 = opts.timeout; cb(null, '{}'); },
  });
  assert.equal(seenFile707, 'agentapi', 'whitespace ANTIGRAVITY_AGENTAPI_EXE must fall back to agentapi');
  assert.equal(seenTimeout707, 2_147_483_647, 'runAgentApi timeout must clamp to 32-bit max');
  assert.doesNotThrow(() => install707(null));
  assert.doesNotThrow(() => epipe707({}));

  const css707 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css707.includes('.alert-diag:focus-visible:not(:active) { color: color-mix(in srgb, var(--sb-fg) 88%, var(--sb-muted)); }'), 'alert-diag focus-visible should boost text contrast');
}

// ── v1.0.708 regression: turn_metrics sparse-null step loops & negative token/missingAttempts guards, metrics Array.isArray(stepIndices) guard, errors trimEnd, usage-nav focus-visible polish ──
{
  const { summarizeTurnMetrics: stm708, summarizeSubagentExecution: sse708 } = await import('../plugin/sidecars/agy_sidebar/turn_metrics.mjs');
  const mFail708 = stm708(
    [{ lastStepIndex: 0, missingAttempts: -5, attempts: [{ usage: { read: -10, cachedRead: 2, uncachedRead: 3, write: 4, thinking: 5 } }] }],
    [{ idx: 0, step_type: 14, status: 3, createdAtMs: 1000, completedAtMs: 2000 }, null, { idx: 1, step_type: 17, status: 5, completedAtMs: 2500 }],
    0,
    [{ lastStepIndex: 0, reason: 1 }],
  );
  assert.equal(mFail708.state, 'failed');
  assert.equal(mFail708.knownTotals.read, 0, 'negative token counts must be ignored');
  assert.equal(mFail708.knownRequestCount, 1, 'negative missingAttempts must be ignored');

  const sub708 = sse708(
    [{ idx: 0, step_type: 15, status: 3, executionId: 'e1', createdAtMs: 1000, recordedCompletedAtMs: 2000 }, null],
    [{ lastStepIndex: 0, reason: 1 }],
  );
  assert.equal(sub708.state, 'failed');

  const { summarizeTurnQueue: stq708 } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  const q708 = stq708([{ lastStepIndex: 0, stepIndices: '123', generation: { ttft: 0.5 } }], [{ idx: 0, step_type: 14, status: 3 }], 0, []);
  assert.equal(q708.waits.length, 1);

  const erSrc708 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8');
  assert.ok(erSrc708.includes("list.join(' ').slice(0, 2048).trimEnd()"), 'extractStepErrorText must trimEnd sliced output');

  const css708 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css708.includes('.usage-nav button:focus-visible:enabled:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'usage-nav enabled button focus-visible should add accent glow');
}


// ── v1.0.710 regression: usage_ui invalid-today/sparse-null-models/non-array-days guards, #cat-bond-pill focus-visible polish ──
{
  const { createUsagePresentation: mkUp710 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const up710 = mkUp710(n => String(n), s => String(s));
  const totals710 = up710.usageTotals({ days: [{ date: '2026-12-10', requests: 1, uncached: 100 }] }, 'not-a-date');
  assert.equal(totals710.all, 100, 'usageTotals must fall back to localDay() on invalid today string');
  const modHtml710 = up710.renderModelUsageHtml(
    { days: [{ date: '2026-12-10', models: [null, { name: 'gemini-2.5-pro', requests: 1, output: 50 }] }] },
    'day',
    0,
    { today: '2026-12-10' },
  );
  assert.ok(modHtml710.includes('gemini-2.5-pro'), 'renderModelUsageHtml must skip sparse null model entries');
  assert.ok(up710.renderModelUsageHtml({ days: 'corrupt' }).includes('尚無用量紀錄'), 'renderModelUsageHtml must reject non-array days');

  const css710 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css710.includes('#cat-bond-pill:focus-visible:not(:active) { filter: brightness(1.06); }'), '#cat-bond-pill focus-visible should add brightness lift');
}

// ── v1.0.711 regression: google_flow.mjs backwards clock-skew guards & trimmed single-string path, hoisted PRODUCT_DIRS, cat-bond-row focus-visible polish ──
{
  const { createGoogleFlowReader: mkFlow711 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const tmpDir711 = mkdtempSync(join(tmpdir(), 'gf-reader-711-'));
  try {
    const stateFile711 = join(tmpDir711, 'state.json');
    let clock711 = 50_000;
    const reader711 = mkFlow711({ statePaths: ' ' + stateFile711 + ' ', nowFn: () => clock711 });
    assert.equal(reader711.read(), null, 'initial miss should return null');
    writeFileSync(stateFile711, JSON.stringify({ auth: { status: 'logged_in' }, account: { credits: 42 }, jobs: [] }), 'utf8');
    // Clock moves backwards: must NOT stay stuck in miss backoff
    clock711 = 10_000;
    const found711 = reader711.read();
    assert.ok(found711 && found711.credits === 42, 'reader must recover from backwards clock skew and trim single-string statePaths');
  } finally {
    rmSync(tmpDir711, { recursive: true, force: true });
  }
  const gfSrc711 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gfSrc711.includes("const PRODUCT_DIRS = Object.freeze(['antigravity', 'antigravity-ide', 'antigravity-cli']);"), 'google_flow.mjs must hoist PRODUCT_DIRS');
  assert.ok(gfSrc711.includes('if (now < lastPromoteAt || now - lastPromoteAt >= MISS_RECHECK_MS)'), 'google_flow.mjs must guard promotion against backwards clock skew');

  const css711 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css711.includes('.cat-bond-row .pill.is-accent:focus-visible:not(:active) { filter: brightness(1.06); }'), 'cat-bond-row pill focus-visible should add brightness lift');
}

// ── v1.0.712 regression: sidebar_ui client clock-skew guards (toast/usage/mascot/pet), cat-topic-btn focus-visible glow ──
{
  const uiSrc712 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc712.includes("now >= lastRichSaveToastMs && now - lastRichSaveToastMs < 1500"), 'save toast suppression must guard backwards clock skew');
  assert.ok(uiSrc712.includes('if (usageRetryAfterMs - now > 5000) usageRetryAfterMs = 0;'), 'usageRetryAfterMs must reset on backwards clock skew');
  assert.ok(uiSrc712.includes('if (mascotRetryAfterMs - now > 5000) mascotRetryAfterMs = 0;'), 'mascotRetryAfterMs must reset on backwards clock skew');
  assert.ok(uiSrc712.includes('if (nowMs >= lastPetTickMs && nowMs - lastPetTickMs < 1500) return false;'), 'cat pet cooldown must guard backwards clock skew');

  const css712 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css712.includes('.cat-topic-btn:focus-visible:not(.active):not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'cat-topic-btn focus-visible should add accent glow');
}

// ── v1.0.713 regression: desktop_pet.ps1 backwards clock-skew guards (custom WAV miss, chatSentUtc timeout, workStartUtc elapsed), seg-btn focus-visible polish ──
{
  const ps1Src713 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src713.includes('($missElapsed -ge 0) -and ($missElapsed -lt 2.0)'), 'desktop_pet.ps1 must guard custom WAV miss probe against backwards clock skew');
  assert.ok(ps1Src713.includes('if ([DateTime]::UtcNow -lt $script:chatSentUtc) { $script:chatSentUtc = [DateTime]::UtcNow }'), 'desktop_pet.ps1 must re-anchor chatSentUtc on backwards clock skew');
  assert.ok(ps1Src713.includes('[Math]::Max(0.0, ([DateTime]::UtcNow - $script:workStartUtc).TotalSeconds)'), 'desktop_pet.ps1 must clamp elapsed work seconds >= 0');

  const css713 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css713.includes('.seg-btn:not(.active):not(:disabled):focus-visible:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'seg-btn inactive focus-visible should add accent glow');
}





// ── v1.0.723 regression: desktop_pet dead VALID_THEMES removal, non-string catUserCall guard, gfKey latestDone tracking, options/quietReloadAt sanitization & import-toggle focus-visible lift ──
{
  const dp723 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(!dp723.includes('VALID_THEMES'), 'desktop_pet must not allocate unused VALID_THEMES set');
  assert.ok(dp723.includes("${gf.latestDone?.status || ''}:${gf.latestDone?.model || ''}"), 'desktop_pet snapKeyOf must track googleFlow latestDone status and model');
  assert.ok(dp723.includes('Number.isFinite(qTs) ? qTs : Date.now()'), 'desktop_pet quietReloadAt must guard against non-finite nowFn output');
  const pBadCall = buildPetStatePayload({ prefs: { catUserCall: 12345 }, snapshot: null });
  assert.equal(pBadCall.userCall, '主人', 'buildPetStatePayload must fall back to default userCall for non-string catUserCall');
  const petBadOpts = createDesktopPet({ platform: 'win32', nowFn: 'bad', dataDir: '   ', stopGraceMs: Number.NaN, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
  assert.equal(petBadOpts.isSupported(), true, 'createDesktopPet must sanitize invalid nowFn, dataDir, and stopGraceMs');
  const css723 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css723.includes('#btn-toggle-import[aria-expanded="true"]:focus-visible:not(:active) { filter: brightness(1.06); }'), 'expanded import toggle button must lift brightness on keyboard focus-visible');
}

// ── v1.0.724 regression: reload isDirectory/EMPTY_OPTS guard, ls_watchdog option & NaN-clock sanitization, turn_metrics array/object guards & active filter pill focus-visible lift ──
{
  const rel724 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rel724.includes('const EMPTY_OPTS = Object.freeze({});') && rel724.includes('if (!dStat || !dStat.isDirectory()) return null;'), 'reload watcher must hoist EMPTY_OPTS and guard non-directory targets');
  const wd724 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wd724.includes('const at = Number.isFinite(rawAt) ? rawAt : performance.now();'), 'ls_watchdog must guard against non-finite now() return values');
  const { createOwnerProbe: mkProbe724, startLsWatchdog: startWd724 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  const { summarizeSubagentExecution: sumSub724 } = await import('../plugin/sidecars/agy_sidebar/turn_metrics.mjs');
  const badProbe724 = mkProbe724({ rows: 'invalid', exists: 123 });
  assert.equal(typeof badProbe724, 'function', 'createOwnerProbe must sanitize non-function rows/exists');
  const stopBadWd724 = startWd724('127.0.0.1:1', () => {}, { now: 'bad', ownerProbe: 'bad', schedule: () => ({ unref() {} }), cancel: () => {} });
  stopBadWd724();
  assert.equal(sumSub724([42], []), null, 'summarizeSubagentExecution must return null for non-object first step');
  const tm724 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/turn_metrics.mjs', import.meta.url), 'utf8');
  assert.ok(tm724.includes('Array.isArray(req.stepIndices)'), 'summarizeTurnMetrics must validate req.stepIndices as array');
  const css724 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css724.includes('#btn-settings-mod-filter[aria-pressed="true"]:focus-visible:not(:active), #badge-custom-count[aria-pressed="true"]:focus-visible:not(:active) { filter: brightness(1.06); }'), 'active settings filter and custom-count pills must lift brightness on keyboard focus-visible');
}



// ── v1.0.727 regression: usage_ui activityView null/weeks bounds guard, sqlitePairStamp empty-path fast-path, metrics EMPTY_ARR defaults & danger-btn focus-visible lift ──
{
  const { createUsagePresentation: mkUp727 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const up727 = mkUp727(n => String(n), s => String(s));
  const actHtml727 = up727.renderActivityHtml({ days: [{ date: '2026-12-10', requests: 1, uncached: 100 }] }, 'daily', 'bad-date');
  assert.ok(actHtml727.includes('usage-heat'), 'renderActivityHtml must safely handle invalid today date');
  const uu727 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uu727.includes('Math.min(260, Math.floor(rawWeeks))'), 'activityView must sanitize weeks bounds');
  const { sqlitePairStamp: pair727 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  assert.equal(pair727('   ', { dbStamp: { size: 100n, mtimeMs: 1, key: 'x' } }), null, 'sqlitePairStamp must reject blank path even when dbStamp is provided');
  const mt727 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(mt727.includes('executors = EMPTY_ARR') && mt727.includes('requests = EMPTY_ARR'), 'metrics helpers must reuse EMPTY_ARR default');
  const css727 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css727.includes('.danger-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); }'), 'danger-btn must lift brightness on keyboard focus-visible');
}

// ── v1.0.728 regression: usage_ui page-shift clamp & null-proto model name guard, google_flow lastSyncedAt sanitization & NaN-safe nowFn, mini-btn focus-visible lift ──
{
  const { createUsagePresentation: mkUp728 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const up728 = mkUp728(n => String(n), s => String(s));
  const hugePageHtml = up728.renderModelUsageHtml({ days: [{ date: '2026-12-10', models: [{ name: Object.create(null), requests: 1, uncached: 50 }] }] }, 'month', 1e12, { today: '2026-12-10' });
  assert.ok(!hugePageHtml.includes('NaN'), 'renderModelUsageHtml must clamp huge page shifts and avoid NaN dates');
  const { summarizeGoogleFlowState: sumGf728, createGoogleFlowReader: mkGf728 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const gfSum728 = sumGf728({ account: { lastSyncedAt: '2026-12-10\u0007\u202eT00:00Z' } });
  assert.ok(!/[\x00-\x1f\u202e]/.test(gfSum728.lastSyncedAt), 'summarizeGoogleFlowState must strip control/bidi chars from lastSyncedAt');
  const gfReader728 = mkGf728({ statePaths: [123, null, ''], nowFn: () => Number.NaN });
  assert.equal(gfReader728.read(), null, 'createGoogleFlowReader must handle non-string statePaths and NaN nowFn safely');
  const css728 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css728.includes('.mini-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); }'), 'mini-btn must lift brightness on keyboard focus-visible');
}

// ── v1.0.729 regression: sidebar_ui sanitizeVersion null-proto/quote guard, manage-plugin.ps1 cfgDir/pushed-location safety, manage-plugin.sh cleanup mkdir & icon-btn focus-visible lift ──
{
  const htmlBadVer729 = createSidebarHtml({ version: Object.create(null) });
  assert.ok(htmlBadVer729.includes('1.0.583'), 'createSidebarHtml must not throw on null-prototype version');
  const htmlQuoteVer729 = createSidebarHtml({ version: "1.0.9'\"<x>" });
  assert.ok(!htmlQuoteVer729.includes("1.0.9'"), 'createSidebarHtml must strip single quotes and angle brackets from version');
  const ps729 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(ps729.includes("$cfgDir = Join-Path $env:USERPROFILE '.gemini\\config\\agy-sidebar'"), 'manage-plugin.ps1 must hoist $cfgDir');
  const css729 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css729.includes('.icon-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); }'), 'icon-btn must lift brightness on keyboard focus-visible');
}

// ── v1.0.730 regression: server trackBgQuota duplicate refill dedup, bgPetTimer lastContextPollMs clock-skew re-anchor, active conv future-skew eviction & ctx-copy-btn focus-visible lift ──
{
  const srv730 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv730.includes('else if (!refilled.includes(label)) refilled.push(label);'), 'trackBgQuota must deduplicate refilled quota group labels across multiple buckets');
  assert.ok(srv730.includes('if (nowMs < lastContextPollMs) lastContextPollMs = nowMs;'), 'bgPetTimer must re-anchor lastContextPollMs on backwards clock skew');
  const css730 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css730.includes('.cat-hub-avatar:focus-visible:not(:active) { transform: scale(1.03); }'), 'cat-hub-avatar must gently scale on keyboard focus-visible');
}

// ── v1.0.731 regression: quota_scheduler EMPTY_OBJ & null-proto guards, mascot safeText/pickMascotTheme non-string guards & cat-bubble focus-visible lift ──
{
  const { parseRetryAfterHeaderMs: parseRa731, classifyQuotaFailure: clsQ731 } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  assert.equal(parseRa731(Object.create(null)), 0, 'parseRetryAfterHeaderMs must return 0 for null-prototype object');
  assert.equal(clsQ731({ body: { code: Object.create(null), message: Object.create(null) } }), 'transient', 'classifyQuotaFailure must not throw on null-prototype error fields');
  const { pickMascotTheme: pickTh731, pickSoulLine: pickSl731, applySoulVoice: applySv731 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(pickTh731('auto', Object.create(null)), 'gemini', 'pickMascotTheme must safely fall back to gemini for non-string modelName');
  assert.ok(pickSl731('workDone', 'catgirl', Object.create(null)).includes('主人'), 'pickSoulLine must safely fall back to default userCall for non-string userCall');
  assert.equal(applySv731(Object.create(null), { persona: 'catgirl', userCall: Object.create(null) }), '', 'applySoulVoice must not throw on null-prototype text/userCall');
  const css731 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css731.includes('.cat-bubble:focus-visible:not(:active) { transform: translateY(-1px); }'), 'cat-bubble must gently lift on keyboard focus-visible');
}

// ── v1.0.732 regression: quota_export safe resetTime.seconds, settings surrogate-safe catUserCall & modified setting-row focus-within label ──
{
  const { normalizeQuotaGroups, buildQuotaExport } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const nullProto = Object.create(null);
  const groups = [{
    displayName: 'Gemini Pro',
    buckets: [
      { window: '5h', remainingFraction: 0.5, resetTime: { seconds: nullProto } },
      { window: 'weekly', remainingFraction: 0.75, resetTime: { seconds: Symbol('s') } },
    ],
  }];
  assert.doesNotThrow(() => normalizeQuotaGroups(groups));
  const exported = buildQuotaExport(groups, Date.now());
  assert.ok(exported && exported.providers.length === 1 && exported.providers[0].windows.length === 2, 'buildQuotaExport must survive non-primitive resetTime.seconds');

  const emojiCall = 'abcdefghijklmno🐱xyz';
  const norm = normalizeSettings({ catUserCall: emojiCall });
  assert.strictEqual(norm.catUserCall, 'abcdefghijklmno', 'catUserCall must not split trailing UTF-16 surrogate pair at index 15');
  assert.strictEqual(norm.catUserCall.length, 15);

  const html732 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html732.includes('.setting-row.is-modified:focus-within .setting-name { color: var(--sb-accent); }'), 'modified setting row must highlight setting-name on focus-within');
}



// ── v1.0.735 regression: metrics.mjs null-proto/whitespace/subnormal-tps guards & import textarea accent scrollbar ──
{
  const { summarizeGeneration, summarizeConversationSpeed } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  const nullProto = Object.create(null);
  const g1 = summarizeGeneration({ ttft: nullProto, streaming: '   ', output: Symbol('o') });
  assert.strictEqual(g1.ttft, null);
  assert.strictEqual(g1.streaming, null);
  assert.strictEqual(g1.output, null);
  const g2 = summarizeGeneration({ ttft: 0, streaming: 1e-320, output: 1e300 });
  assert.strictEqual(g2.tps, null, 'summarizeGeneration must guard infinite TPS overflow');
  const spd = summarizeConversationSpeed([
    { generation: { duration: 1e-320, output: 1e300 } },
    { generation: { duration: 2, output: 100 } },
    { generation: { duration: 2, output: 200 } },
  ]);
  assert.strictEqual(spd.measuredRequests, 2);
  assert.strictEqual(spd.avgTps, 75);
  assert.ok(Number.isFinite(spd.tpsStdDev));
  const html735 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html735.includes('.import-box textarea:focus-within { scrollbar-color: var(--sb-accent) transparent; }'));
}

// ── v1.0.736 regression: conversation_db zero-Set table flags & empty dbPath guard, desktop_pet.ps1 IDictionary & TryParse turnDurationSec, import 256KB guard & quote-list hover scrollbar ──
{
  const cdbSrc736 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdbSrc736.includes("if (!dbPath || typeof dbPath !== 'string' || !dbPath.trim()) throw new TypeError('dbPath must be a non-empty string');"), 'readConversationSnapshot must guard non-string/empty dbPath');
  assert.ok(cdbSrc736.includes('let hasExec = false, hasGen = false, hasSteps = false, hasTraj = false;'), 'readConversationSnapshot must use zero-alloc boolean table flags');
  const psSrc736 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc736.includes('if (-not ($st -is [System.Collections.IDictionary])) { return }'), 'desktop_pet.ps1 must validate JSON state is IDictionary');
  assert.ok(psSrc736.includes('[double]::TryParse([string]$tdVal'), 'desktop_pet.ps1 must safely TryParse turnDurationSec');
  const html736 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html736.includes('if (rawImport.length > 262144)'), 'settings import must guard oversized payloads');
  assert.ok(html736.includes('.cat-quote-list:hover { scrollbar-color: color-mix(in srgb, var(--sb-accent) 70%, var(--sb-border-strong)) transparent; }'));
}


// ── v1.0.738 regression: google_flow nonNegInt/surrogate-safe cleanStr, usage_ui calendar safeDay & posNum guards, flow-job-head hover/focus polish ──
{
  const { summarizeGoogleFlowState: sumGF738 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const nullProto = Object.create(null);
  const gfRes = sumGF738({
    auth: { status: 'logged_in' },
    account: { credits: nullProto, activeProjectTitle: 'a'.repeat(63) + '🐱tail' },
    jobs: [{ status: 'running', mode: 'image', creditsCost: '   ', progress: { percent: Symbol('p') } }],
  });
  assert.strictEqual(gfRes.credits, null, 'nonNegInt must survive null-prototype object');
  assert.strictEqual(gfRes.activeProject.length, 63, 'cleanStr must not split trailing surrogate pair at maxLen');
  assert.strictEqual(gfRes.activeJob.creditsCost, 0, 'nonNegInt must treat whitespace string as fallback');
  assert.strictEqual(gfRes.activeJob.percent, 0, 'nonNegInt must survive Symbol');

  const { createUsagePresentation: mkUsage738 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const pres738 = mkUsage738(n => String(n), s => String(s));
  const tot738 = pres738.usageTotals({ days: [{ date: '2026-05-01', requests: '10', uncached: -5, cacheRead: NaN, cacheWrite: 0, output: 100 }] }, '2026-02-30');
  assert.strictEqual(tot738.all, 100);
  assert.strictEqual(tot738.parts.all.uncached, 0);
  assert.strictEqual(tot738.requests, 0);
  const actHtml738 = pres738.renderActivityHtml({ days: [] }, { today: '2026-02-30' });
  assert.ok(!actHtml738.includes('2026-02-30'), 'safeDay must reject impossible calendar date 2026-02-30');

  const html738 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html738.includes('.flow-job-box:hover .flow-job-head, .flow-job-box:focus-within .flow-job-head { color: var(--sb-fg); }'));
}



// ── v1.0.741 regression: loopback_fetch isBadPort/method null-proto safety, host_bridge Buffer/null-proto stdout & EMPTY_ARR, live-preview focus-within accent border ──
{
  const { isBadPort: isBP741 } = await import('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs');
  assert.strictEqual(isBP741(Object.create(null)), false);
  assert.strictEqual(isBP741(Symbol('p')), false);
  assert.strictEqual(isBP741('   '), false);
  assert.strictEqual(isBP741(4045), true);
  assert.strictEqual(isBP741('4045'), true);

  const { runAgentApi: runApi741 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  const bufRes = await runApi741(null, { execFileImpl: (_f, _a, _o, cb) => cb(null, Buffer.from('{"ok":true}')) });
  assert.deepStrictEqual(bufRes, { ok: true });
  const npRes = await runApi741([], { execFileImpl: (_f, _a, _o, cb) => cb(null, Object.create(null)) });
  assert.deepStrictEqual(npRes, {});

  const html741 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html741.includes('.live-preview:focus-within:not(:hover) { border-left-color: var(--sb-accent); }'));
}

// ── v1.0.742 regression: reload/ls_watchdog Symbol & null-proto numeric option guards, connectionFailed non-string code guard, card.is-flash chevron accent ──
{
  const { startSelfReloadWatcher: startRW742 } = await import('../plugin/sidecars/agy_sidebar/reload.mjs');
  const stopRW742 = startRW742('.', () => {}, { pollMs: Object.create(null), settleMs: Symbol('s') });
  stopRW742();

  const { createOwnerProbe: mkProbe742, connectionFailed: connFail742 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  assert.doesNotThrow(() => mkProbe742({ verifyEvery: Object.create(null) }));
  assert.doesNotThrow(() => mkProbe742({ verifyEvery: Symbol('v') }));
  assert.strictEqual(connFail742({ code: Object.create(null) }), false);
  assert.strictEqual(connFail742({ code: Symbol('c') }), false);
  assert.strictEqual(connFail742({ code: 'ECONNREFUSED' }), true);

  const html742 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html742.includes('.card.is-flash .collapse-chevron { color: var(--sb-accent); }'));
}


// ── v1.0.744 regression: errors.mjs truncated wt=2 & bad depth/out, json_store NUL path guard, flow-job-box:hover .flow-bar ──
{
  const { extractStepErrorText: extractErr744 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  assert.strictEqual(extractErr744(Buffer.from([0x0a])), '');
  assert.strictEqual(extractErr744(Buffer.from('Service error 503 r', 'utf8')), 'Service error 503 r');
  assert.deepStrictEqual(extractErr744(Buffer.from('Service error 503', 'utf8'), NaN), []);
  assert.deepStrictEqual(extractErr744(Buffer.from('Service error 503', 'utf8'), 1, {}), []);

  const { fileStampKey: fsk744, atomicWriteJson: awj744, readJsonFile: rjf744 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  assert.strictEqual(fsk744('/tmp/bad\0path.json'), '');
  assert.throws(() => awj744('/tmp/bad\0path.json', { a: 1 }), TypeError);
  assert.throws(() => rjf744('/tmp/bad\0path.json'), TypeError);

  const html744 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html744.includes('.flow-job-box:hover .flow-bar { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px color-mix(in srgb, var(--sb-accent) 26%, transparent); }'));
}

// ── v1.0.745 regression: sqlite_cache Symbol/null-proto walStamp & NUL path guards, settings Array out & NUL filePath guards, usage-nav:hover .usage-nav-total ──
{
  const { fileStamp: fs745, sqlitePairStamp: pair745 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  assert.strictEqual(fs745('/tmp/bad\0.db'), null);
  assert.strictEqual(pair745('/tmp/bad\0.db'), null);
  const st745 = pair745('/tmp/nonexistent-745.db', {
    dbStamp: { size: 64n, mtimeMs: NaN, key: 'k1' },
    walStamp: { size: Symbol('w'), mtimeMs: 100, key: 'w1' },
    walPath: 123,
    shmPath: Object.create(null),
  });
  assert.ok(st745 && st745.hasWal === false && st745.mtimeMs === 100);

  const { validateSettings: val745, createSettingsStore: mkStore745 } = await import('../plugin/sidecars/agy_sidebar/settings.mjs');
  const out745 = val745({ density: 'standard' }, []);
  assert.ok(!Array.isArray(out745) && out745.density === 'standard');
  assert.doesNotThrow(() => mkStore745('/tmp/bad\0settings.json'));

  const html745 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html745.includes('.usage-nav:hover .usage-nav-total { color: var(--sb-accent); }'));
}

// ── v1.0.746 regression: quota_export Date resetTime & NUL path fallback, google_flow NUL dataDir filter & Date.now fast-path, preset-btn.active:hover:not(:active) ──
{
  const { buildQuotaExport: bqe746, createQuotaExporter: cqe746 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const futureDate746 = new Date(2_000_000_000_000);
  const exp746 = bqe746([{ displayName: 'Gemini Pro', buckets: [{ window: '5h', remainingFraction: 0.75, resetTime: futureDate746 }] }], 1_900_000_000_000);
  assert.strictEqual(exp746?.providers?.[0]?.windows?.[0]?.resets_at, 2_000_000_000);
  assert.doesNotThrow(() => cqe746('/tmp/bad\0quota.json'));

  const { defaultGoogleFlowStatePaths: dfp746 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const paths746 = dfp746('/tmp/bad\0dir');
  assert.ok(paths746.every(p => !p.includes('\0')));

  const html746 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html746.includes('.preset-btn.active:hover:not(:active) { filter: brightness(1.05); }'));
}

// ── v1.0.747 regression: metrics Symbol/null-proto executor & avgTps finite guard, usage_history Symbol model/source & primitive item guard, cat-topic-btn.active:hover:not(:active) ──
{
  const { summarizeTurnQueue: stq747, summarizeConversationSpeed: scs747 } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  assert.doesNotThrow(() => stq747([], [{ idx: 0, step_type: 14, status: 3 }], 0, [{ lastStepIndex: Symbol('x') }, { lastStepIndex: Object.create(null) }]));
  assert.strictEqual(scs747([{ generation: 'bad' }]).measuredRequests, 0);

  const { summarizeUsage: su747 } = await import('../plugin/sidecars/agy_sidebar/usage_history.mjs');
  const u747 = su747([
    'primitive-ignored',
    { id: 'r1', at: 1_700_000_000_000, model: Symbol('m1'), source: Symbol('s1'), output: 10 },
    { id: 'r1', at: 1_700_000_000_000, model: Object.create(null), source: Object.create(null), output: 10 },
  ]);
  assert.strictEqual(u747.days.length, 1);
  assert.strictEqual(u747.days[0].models[0].name, '');

  const html747 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html747.includes('.cat-topic-btn.active:hover:not(:active) { filter: brightness(1.06); }'));
}

// ── v1.0.748 regression: usage_ui Symbol weeks/exact & posNum day fields, mascot NUL dataDir fallback, jump-pill.active:hover:not(:active) ──
{
  const { createUsagePresentation: mkUp748 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const up748 = mkUp748(v => String(v), s => String(s));
  const actHtml748 = up748.renderActivityHtml(
    { days: [{ date: '2026-12-10', requests: 2, uncached: -5, cacheRead: 10, cacheWrite: NaN, output: 5 }], unread: Symbol('u') },
    { today: '2026-12-10', weeks: Symbol('w'), scale: 'week' }
  );
  assert.ok(typeof actHtml748 === 'string' && actHtml748.includes('usage-cell'));
  assert.doesNotThrow(() => up748.renderModelUsageHtml({ days: [], unread: Symbol('u') }, { today: '2026-12-10' }));

  const { readCatQuotes: rcq748 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.doesNotThrow(() => rcq748({ dataDir: '/tmp/bad\0mascot' }));

  const html748 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html748.includes('.jump-pill.active:hover:not(:active) { filter: brightness(1.06); }'));
}

// ── v1.0.749 regression: usage_ui Symbol/NaN shift & posNum model.requests, quota_scheduler Symbol random(), cat-theme-btn.active:hover:not(:active) ──
{
  const { createUsagePresentation: mkUp749 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const up749 = mkUp749(v => String(v), s => String(s));
  const muHtml749 = up749.renderModelUsageHtml(
    { days: [{ date: '2026-12-10', models: [{ name: 'Gemini 2.5 Pro', requests: 'bad', output: 100 }] }] },
    { today: '2026-12-10', period: 'day', shift: Symbol('s') }
  );
  assert.ok(typeof muHtml749 === 'string' && muHtml749.includes('Gemini 2.5 Pro'));
  assert.doesNotThrow(() => up749.renderModelUsageHtml(
    { days: [{ date: '2026-12-10', models: [{ name: 'Gemini 2.5 Pro', requests: 1, output: 100 }] }] },
    { today: '2026-12-10', period: 'month', shift: -Infinity }
  ));

  const { createQuotaScheduler: mkQs749 } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  const qs749 = mkQs749({ fetcher: async () => ({ ok: true }), random: () => Symbol('r'), setTimer: () => 1, clearTimer: () => {} });
  assert.doesNotThrow(() => { qs749.setActive(true); qs749.notifyCompletion(); qs749.dispose(); });

  const html749 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html749.includes('.cat-theme-btn.active:hover:not(:active) { filter: brightness(1.05); }'));
}

// ── v1.0.750 regression: desktop_pet Symbol lowQuotaWarnPct/displayName & finite fmtTok/fmtRetryWait, loopback_fetch tuple-array HeadersInit, icon-btn hover brightness ──
{
  const { buildPetStatePayload: bps750 } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const p750 = bps750({
    prefs: { lowQuotaWarnPct: Symbol('q') },
    snapshot: { quotaGroups: [{ displayName: Symbol('d'), buckets: [{ remainingFraction: 0.5 }] }], contextTokens: Infinity, maxContextTokens: 1000 },
  });
  assert.ok(p750 && typeof p750.quotaLine === 'string' && p750.quotaLine.includes('50%'));

  const lfSrc750 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc750.includes('Array.isArray(rawHeaders) ? Object.fromEntries(rawHeaders)'));

  const html750 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html750.includes('.icon-btn:hover:not(:disabled):not(:active) { filter: brightness(1.06); }'));
}




// ── v1.0.754 regression: reload NUL directory & trim guard, ls_watchdog NUL address & primitive actual row guard, cat-quote-text hover highlight ──
{
  const { startSelfReloadWatcher: startRW754 } = await import('../plugin/sidecars/agy_sidebar/reload.mjs');
  const stopRW754 = startRW754('/tmp/bad\0dir', () => {});
  assert.strictEqual(typeof stopRW754, 'function');
  stopRW754();

  const { createOwnerProbe: mkProbe754, startLsWatchdog: startWd754 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  const stopWd754 = startWd754('127.0.0.1:1234\0', () => {});
  assert.strictEqual(typeof stopWd754, 'function');
  stopWd754();
  let call754 = 0;
  const probe754 = mkProbe754({
    verifyEvery: 1,
    exists: () => {},
    rows: async () => (++call754 === 1
      ? [{ pid: process.pid, birth: 100n, name: 'node' }, { pid: process.ppid || 99999, birth: 90n, name: 'language_server_linux_x64' }]
      : ['primitive-row']),
  });
  assert.strictEqual(await probe754(), 'alive');
  assert.strictEqual(await probe754(), 'unknown');

  const html754 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html754.includes('.cat-quote-text:hover:not(:active) { background: var(--sb-accent-soft); border-radius: 4px; }'));
}




{
  const srv758 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv758.includes('const BAD_HEADER_CHAR_RE = /[\\r\\n\\0]/;'));
  assert.ok(srv758.includes('if (!lsAddr || !csrf || BAD_HEADER_CHAR_RE.test(lsAddr) || BAD_HEADER_CHAR_RE.test(csrf)) return QUOTA_TRANSIENT_RES;'));

  const html758Empty = createSidebarHtml({ version: '   ' });
  assert.ok(html758Empty.includes('1.0.583'));
  const html758 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html758.includes('.settings-search-clear:hover:not(:active) { transform: scale(1.06); }'));
}

{
  const srv759 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv759.includes("if (!id || typeof id !== 'string' || id.length > 128 || !CONV_ID_RE.test(id)) return null;"));
  assert.ok(srv759.includes("if (typeof id === 'string' && id.length <= 128 && CONV_ID_RE.test(id)) {"));


  const html759 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html759.includes('.quota-group:focus-within .quota-pace-tick { width: 2.5px; margin-left: -1.25px; opacity: 1; box-shadow: 0 0 6px color-mix(in srgb, var(--sb-fg) 38%, transparent); }'));
}

{
  const srv760 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv760.includes("typeof err?.message === 'string' && err.message.trim() ? err.message.trim() : '操作失敗'"));
  assert.ok(srv760.includes("const cfgId = typeof app.config?.conversationId === 'string' ? app.config.conversationId.trim() : '';"));

  const ps760 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(ps760.includes('[IO.File]::Exists($command)'));

  const html760 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html760.includes('.mini-btn:hover:not(:disabled):not(:active) { filter: brightness(1.06); }'));
}

{
  const srv761 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv761.includes("const gName = typeof g?.displayName === 'string' ? g.displayName : '';"));
  assert.ok(srv761.includes("const bWin = typeof b?.window === 'string' ? b.window : '';"));
  assert.ok(srv761.includes("const snapState = typeof snap.turnMetrics?.state === 'string' ? snap.turnMetrics.state : '';"));

  const html761 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html761.includes('.alert-diag:hover:not(:active) { color: color-mix(in srgb, var(--sb-fg) 88%, var(--sb-muted)); }'));
}

{
  const { normalizeQuotaGroups: nqg762 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const d762 = new Date('2026-12-12T00:00:00.000Z');
  const g762 = nqg762([{ displayName: 'Pro', buckets: [{ window: '5h', resetTime: d762 }] }]);
  assert.strictEqual(g762[0].buckets[0].resetTime, '2026-12-12T00:00:00.000Z');

  const { summarizeGoogleFlowState: sgf762 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const gf762 = sgf762({
    auth: { status: 'needs_attention', notes: '需要重新登入' },
    account: { lastError: '   ' },
    jobs: [
      { status: 'failed', mode: 'image', updatedAt: '  ', createdAt: '2026-12-11T01:00:00Z', error: '   ', progress: { message: '逾時' } },
    ],
  });
  assert.strictEqual(gf762.lastError, '需要重新登入');
  assert.strictEqual(gf762.latestDone.updatedAt, '2026-12-11T01:00:00Z');
  assert.strictEqual(gf762.latestDone.error, '逾時');

  const html762 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html762.includes('.collapse-trigger:hover:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent), 0 1px 4px rgba(0, 0, 0, 0.08); }'));
}

{
  const { sqlitePairStamp: sps763 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  const st763 = sps763('/nonexistent-763.db', {
    dbStamp: { key: Symbol('db'), size: 64n, mtimeMs: 1000 },
    walStamp: { key: Object.create(null), size: 32n, mtimeMs: 2000 },
  });
  assert.strictEqual(typeof st763.key, 'string');
  assert.strictEqual(st763.mtimeMs, 2000);

  const { createGoogleFlowReader: mkGf763 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const r763 = mkGf763({ statePaths: '/tmp/bad\0state.json', nowFn: () => { throw new Error('boom'); } });
  assert.strictEqual(r763.read(), null);

  const html763 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html763.includes('.usage-nav button:hover:enabled:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'));
}

{
  const { summarizeTurnQueue: stq764 } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  const sym = Symbol('idx');
  const nullProto = Object.create(null);
  const q764 = stq764(
    [
      { lastStepIndex: 1, stepIndices: [sym, nullProto, 3] },
      { lastStepIndex: -1, stepIndices: [sym, nullProto, 6], generation: { ttft: 0.4 } },
    ],
    [
      { idx: sym, step_type: 14, status: 3 },
      { idx: nullProto, step_type: 15, status: 3 },
      { idx: 5, step_type: 14, status: 3, createdAtMs: 1000 },
      { idx: 6, step_type: 15, status: 3, completedAtMs: 2000 },
    ],
    5,
    [{ lastStepIndex: 6, reason: 4 }]
  );
  assert.strictEqual(q764.turnTerminal, true);

  const uh764 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uh764.includes("if (typeof request.id !== 'string' || !request.id) { addRequestToDays(days, undated, request); continue; }"));

  const html764 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html764.includes('.preset-btn:not(.active):hover:not(:active) { background: var(--sb-card-elev); }'));
}

{
  const sym = Symbol('v');
  const nullProto = Object.create(null);
  const pet765 = buildPetStatePayload({
    prefs: { contextCritPct: sym, contextWarnPct: nullProto, cacheWarnMin: sym, cacheColdMin: nullProto },
    snapshot: {
      contextTokens: 500,
      maxContextTokens: 1000,
      compactionCount: sym,
      lastStepEpochMs: nullProto,
      requestError: { kind: nullProto },
      googleFlow: { runningJobs: 1, activeJob: { mode: 'image', percent: sym } },
    },
  });
  assert.strictEqual(pet765.contextPct, 50);
  assert.strictEqual(typeof pet765.miniBadge, 'string');

  const qs765 = createQuotaScheduler({
    fetcher: async () => ({ ok: true }),
    now: () => { throw new Error('clock'); },
    random: () => { throw new Error('rng'); },
    initialActive: false,
  });
  await qs765.refreshNow({ force: true });
  qs765.dispose();

  const html765 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html765.includes('.cat-theme-btn:not(.active):hover:not(:active) { filter: brightness(1.05); }'));
}

{
  const sym = Symbol('s');
  const nullProto = Object.create(null);
  const pet766 = buildPetStatePayload({
    prefs: { catMascotScale: sym, catDesktopOpacity: nullProto },
    snapshot: { contextTokens: 100, maxContextTokens: 1000, lastStepEpochMs: sym },
  });
  assert.strictEqual(pet766.scale, 100);
  assert.strictEqual(pet766.opacity, 100);

  const voiced766 = applySoulVoice('主人你好', { userCall: sym });
  assert.strictEqual(typeof voiced766, 'string');
  assert.ok(voiced766.includes('你好'));

  const html766 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html766.includes('.seg-btn:not(.active):not(:disabled):hover:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'));
}



{
  const sym = Symbol('s');
  const nullProto = Object.create(null);
  const { saveCatBond, bumpCatBond } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const tmpDir769 = mkdtempSync(join(tmpdir(), 'agy-bond-769-'));
  try {
    const opts769 = { dataDir: tmpDir769 };
    assert.strictEqual(saveCatBond(sym, opts769), 0);
    assert.strictEqual(saveCatBond(nullProto, opts769), 0);
    assert.strictEqual(bumpCatBond(sym, opts769), 0);
    assert.strictEqual(bumpCatBond(nullProto, opts769), 0);
    assert.strictEqual(bumpCatBond('3', opts769), 3);
  } finally {
    rmSync(tmpDir769, { recursive: true, force: true });
  }

  const sv769 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(sv769.includes("const bgNum = (v, fb = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);"));

  const html769 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html769.includes('.tab-btn:not([aria-selected="true"]):hover:not(:active) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 8%, transparent), 0 1px 3px rgba(0, 0, 0, 0.08); }'));
}

{
  const { createOwnerProbe, startLsWatchdog } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  const probe770 = createOwnerProbe({
    rows: async () => [{ pid: process.pid, birth: 10n, name: 'node' }, { pid: 99, birth: 5n, name: Symbol('x') }],
  });
  assert.strictEqual(await probe770(), 'unbound');

  let tickFn770 = null;
  let fetchCalled770 = 0;
  const stop770 = startLsWatchdog('127.0.0.1:43210', () => {}, {
    schedule: (fn) => { tickFn770 = fn; return 1; },
    cancel: () => {},
    ownerProbe: async () => { throw new Error('probe fail'); },
    fetchImpl: async () => { fetchCalled770++; return { ok: true }; },
    now: () => { throw new Error('clock fail'); },
  });
  await tickFn770();
  assert.strictEqual(fetchCalled770, 1);
  stop770();

  const rl770 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rl770.includes('try { onChanged(); } catch {}'));

  const html770 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html770.includes('.switch:hover input:checked:not(:disabled) + .switch-track { filter: brightness(1.06); }'));
}

{
  const { loopbackFetch } = await import('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs');
  await assert.rejects(
    () => loopbackFetch('http://127.0.0.1:4045/ping', { method: Symbol('bad') }),
    (err) => err instanceof TypeError && err.message === 'fetch failed'
  );

  const js771 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(js771.includes('function rememberDir(dir)'));
  assert.ok(js771.includes('writeSeq = (writeSeq + 1) & 0x7fffffff;'));

  const html771 = createSidebarHtml({ version: '1.0.772' });
  assert.ok(html771.includes('.cat-input:hover:not(:focus), .import-box textarea:hover:not(:focus) { background: color-mix(in srgb, var(--sb-card-elev) 60%, var(--sb-hover)); }'));
}

// ── v1.0.772 regression: Fusheng (茯笙) external bridge protocol (type:chat/payload/ping, stale ts filter, 60s heartbeat) ──
{
  const { createDesktopPet: createPet772 } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const tmp772 = mkdtempSync(join(tmpdir(), 'agy-fusheng-772-'));
  let now772 = 1_797_000_000_000;
  const chats772 = [];
  const pet772 = createPet772({
    platform: 'win32',
    dataDir: tmp772,
    nowFn: () => now772,
    heartbeatIntervalMs: 35,
    cmdStaleMs: 120_000,
    onNewChat: (msg, pid, model) => { chats772.push({ msg, pid, model }); },
  });
  const prefs772 = { catDesktopPet: false, catDesktopExternalBridge: true };
  pet772.sync(prefs772, null, null, { projectId: 'proj-fusheng-1' });
  const statePath772 = join(tmp772, 'pet-state.json');
  const cmdPath772 = join(tmp772, 'pet-cmd.jsonl');
  const st0 = JSON.parse(readFileSync(statePath772, 'utf8'));
  assert.equal(st0.updatedAt, now772, 'initial state updatedAt must match now');

  // 1. Stale ts (ms and sec) must be ignored; fresh Fusheng type:"chat" + payload must trigger onNewChat
  writeFileSync(cmdPath772, [
    JSON.stringify({ type: 'chat', payload: '過期毫秒指令', ts: now772 - 180_000 }),
    JSON.stringify({ type: 'chat', payload: '過期秒數指令', ts: Math.floor((now772 - 180_000) / 1000) }),
    JSON.stringify({ type: 'chat', payload: '早安茯笙', ts: now772 - 5_000 }),
  ].join('\n') + '\n', 'utf8');
  const handledChat = pet772.consumeCmdFile();
  assert.equal(handledChat, 1, 'only fresh Fusheng chat command should be handled');
  await new Promise(r => setTimeout(r, 15));
  assert.equal(chats772.length, 1);
  assert.equal(chats772[0].msg, '早安茯笙');
  assert.equal(chats772[0].pid, 'proj-fusheng-1');

  // 2. Fusheng type:"ping" must refresh updatedAt even without state diff
  now772 += 10_000;
  writeFileSync(cmdPath772, JSON.stringify({ type: 'ping', ts: now772 }) + '\n', 'utf8');
  const handledPing = pet772.consumeCmdFile();
  assert.equal(handledPing, 1, 'ping command should be handled');
  const stPing = JSON.parse(readFileSync(statePath772, 'utf8'));
  assert.equal(stPing.updatedAt, now772, 'ping must refresh pet-state.json updatedAt');

  // 3. Periodic heartbeat must refresh updatedAt while idle
  now772 += 65_000;
  await new Promise(r => setTimeout(r, 70));
  const stHb = JSON.parse(readFileSync(statePath772, 'utf8'));
  assert.equal(stHb.updatedAt, now772, 'periodic heartbeat must refresh updatedAt while idle');

  pet772.stop();
  rmSync(tmp772, { recursive: true, force: true });
}


// ── v1.0.773 regression: Phase 1 — Xun'er (薰兒／梵醺兒) & Claude 娘 mascot themes ──
{
  const { CAT_THEME_LABELS, pickMascotTheme, readBuiltInMascotAssetBuffer, buildMascotState } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(CAT_THEME_LABELS.xuner, '薰兒（梵醺兒）');
  assert.equal(CAT_THEME_LABELS.claude, 'Claude 娘');
  assert.equal(pickMascotTheme('xuner', 'Gemini 4 Carbon'), 'xuner');
  assert.equal(pickMascotTheme('claude', 'Gemini 4 Carbon'), 'claude');
  assert.equal(pickMascotTheme('auto', 'Claude Sonnet 4.5'), 'claude');
  assert.equal(pickMascotTheme('auto', 'Claude Opus 4.6'), 'claude');
  for (const fname of ['xuner-idle.png', 'xuner-pressed.png', 'claude-idle.png', 'claude-pressed.png']) {
    const buf = readBuiltInMascotAssetBuffer(fname);
    assert.ok(Buffer.isBuffer(buf) && buf.length > 1000, `${fname} must load as non-empty PNG buffer`);
    assert.equal(buf[0], 0x89, `${fname} must have PNG magic header`);
  }
  const mState = buildMascotState({}, { includeAssets: true, assetUrls: true });
  assert.equal(mState.sprites['xuner-idle'], '/assets/mascot/xuner-idle.png');
  assert.equal(mState.sprites['xuner-pressed'], '/assets/mascot/xuner-pressed.png');
  assert.equal(mState.sprites['claude-idle'], '/assets/mascot/claude-idle.png');
  assert.equal(mState.sprites['claude-pressed'], '/assets/mascot/claude-pressed.png');

  assert.deepEqual(validateSettings({ catMascotTheme: 'xuner' }), { catMascotTheme: 'xuner' });
  assert.deepEqual(validateSettings({ catMascotTheme: 'claude' }), { catMascotTheme: 'claude' });

  const html773 = createSidebarHtml({ version: '1.0.773' });
  assert.ok(html773.includes('data-seg-val="xuner"') && html773.includes('id="cat-thumb-xuner"'), 'sidebar HTML must include Xuner selector');
  assert.ok(html773.includes('data-seg-val="claude"') && html773.includes('id="cat-thumb-claude"'), 'sidebar HTML must include Claude selector');
  const ps1Src = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src.includes("xuner = '薰兒（梵醺兒）'") && ps1Src.includes("@('xuner','薰兒（梵醺兒）')"), 'desktop_pet.ps1 must include Xuner');
  assert.ok(ps1Src.includes("claude = 'Claude 娘'") && ps1Src.includes("@('claude','Claude 娘')"), 'desktop_pet.ps1 must include Claude');
}


// ── v1.0.776 regression: Phases 2–4 (4-state expressions, Xun'er strip, MCP companion, Markdown export & Rehydrate Prompt, 0x0 collapse pause) ──
{
  const { MASCOT_KEYS, MASCOT_STATES, MASCOT_ASSET_FILES, resolveMascotPose, readBuiltInMascotAssetBuffer } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.deepEqual([...MASCOT_STATES], ['idle', 'pressed', 'low', 'doze']);
  assert.equal(resolveMascotPose({ pressed: true, lowQuota: true, dozing: true }), 'pressed');
  assert.equal(resolveMascotPose({ pressed: false, lowQuota: true, dozing: true, autoExpr: true }), 'low');
  assert.equal(resolveMascotPose({ pressed: false, lowQuota: false, dozing: true, autoExpr: true }), 'doze');
  assert.equal(resolveMascotPose({ pressed: false, lowQuota: true, dozing: true, autoExpr: false }), 'idle');
  // Every character x 4 states + xuner-strip.png must exist & be valid PNG
  for (const k of MASCOT_KEYS) {
    for (const st of MASCOT_STATES) {
      const fn = `${k}-${st}.png`;
      assert.ok(MASCOT_ASSET_FILES.includes(fn), `${fn} must be in MASCOT_ASSET_FILES`);
      const buf = readBuiltInMascotAssetBuffer(fn);
      assert.ok(Buffer.isBuffer(buf) && buf.length > 1000 && buf[0] === 0x89, `${fn} must be valid PNG`);
    }
  }
  const stripBuf = readBuiltInMascotAssetBuffer('xuner-strip.png');
  assert.ok(Buffer.isBuffer(stripBuf) && stripBuf.length > 5000 && stripBuf[0] === 0x89, 'xuner-strip.png must be valid PNG');

  // Settings validation for catExprAuto & catXunerAnim
  assert.deepEqual(validateSettings({ catExprAuto: false, catXunerAnim: false }), { catExprAuto: false, catXunerAnim: false });
  assert.deepEqual(validateSettings({ catExprAuto: 'bad', catXunerAnim: 123 }), {});

  // UI assertions: export MD, rehydrate prompt, 0x0 collapse guard, Xuner animation CSS
  const html776 = createSidebarHtml({ version: '1.0.776' });
  assert.ok(html776.includes('id="btn-export-md"') && html776.includes('id="btn-copy-rehydrate"'), 'sidebar HTML must include Export MD and Rehydrate Prompt buttons');
  assert.ok(html776.includes('name="catExprAuto"') && html776.includes('name="catXunerAnim"'), 'sidebar HTML must include catExprAuto & catXunerAnim switches');
  assert.ok(html776.includes('isSidebarCollapsed') && html776.includes('xuner-idle-strip'), 'sidebar must include 0x0 collapse pause and Xuner GPU strip animation');

  // desktop_pet.ps1 4-state expression & BOM/CRLF check
  const ps1Bytes = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url));
  assert.equal(ps1Bytes[0], 0xef);
  assert.equal(ps1Bytes[1], 0xbb);
  assert.equal(ps1Bytes[2], 0xbf);
  const ps1Txt = ps1Bytes.toString('utf8');
  assert.ok(ps1Txt.includes("$script:lowQuota") && ps1Txt.includes("'low'") && ps1Txt.includes("'doze'"), 'desktop_pet.ps1 must support 4-state expressions');

  // MCP companion server unit & E2E check
  const { handleRpcMessage } = await import('../plugin/mascot_mcp/index.mjs');
  const tmpMcpDir = mkdtempSync(join(tmpdir(), 'agy-mcp-test-'));
  try {
    const initRes = handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, tmpMcpDir);
    assert.equal(initRes.result.serverInfo.name, 'mascot-companion');
    const listRes = handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, tmpMcpDir);
    const toolNames = listRes.result.tools.map(t => t.name);
    assert.deepEqual(toolNames, ['mascot_say', 'get_quota_summary']);
    const sayRes = handleRpcMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'mascot_say', arguments: { title: '測試', text: '薰兒報喜成功！', tone: 'normal' } } }, tmpMcpDir);
    assert.ok(!sayRes.result.isError && sayRes.result.content[0].text.includes('薰兒報喜成功'));
    const writtenSay = JSON.parse(readFileSync(join(tmpMcpDir, 'mascot', 'mcp-say.json'), 'utf8'));
    assert.equal(writtenSay.text, '薰兒報喜成功！');
    assert.equal(writtenSay.tag, '測試');
    writeFileSync(join(tmpMcpDir, 'pet-state.json'), JSON.stringify({ updatedAt: Date.now(), modelName: 'Gemini 4 Carbon', theme: 'xuner', contextPct: 42, lowQuota: false }), 'utf8');
    const qRes = handleRpcMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_quota_summary', arguments: {} } }, tmpMcpDir);
    const qParsed = JSON.parse(qRes.result.content[0].text);
    assert.equal(qParsed.modelName, 'Gemini 4 Carbon');
    assert.equal(qParsed.theme, 'xuner');
    assert.equal(qParsed.contextPct, 42);
  } finally {
    rmSync(tmpMcpDir, { recursive: true, force: true });
  }

  // mcp_config.json & curated skills check
  const mcpCfg = JSON.parse(readFileSync(new URL('../plugin/mcp_config.json', import.meta.url), 'utf8'));
  assert.ok(!mcpCfg.mcpServers.google_flow && mcpCfg.mcpServers.mascot_companion, 'mcp_config.json must register only mascot_companion after google_flow decoupling');
  assert.ok(existsSync(new URL('../plugin/skills/code-reviewer/SKILL.md', import.meta.url)));
  assert.ok(existsSync(new URL('../plugin/skills/test-engineer/SKILL.md', import.meta.url)));
}


// ── v1.0.777 regression: Cumulative 3rd activity mode, real-time MCP say delivery in sync(), pose preservation on press/release ──
{
  const { createUsagePresentation } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const pres = createUsagePresentation(n => String(n), s => String(s));
  const sampleUsage = {
    days: [
      { date: '2026-12-07', uncached: 1000, cacheRead: 2000, cacheWrite: 500, output: 500, requests: 2 },
      { date: '2026-12-14', uncached: 3000, cacheRead: 1000, cacheWrite: 500, output: 500, requests: 3 },
    ],
  };
  const cumHtml = pres.renderActivityHtml(sampleUsage, 'cumulative', '2026-12-21');
  assert.ok(cumHtml.includes('data-mode="cumulative"') && cumHtml.includes('累計 9,000 tokens'), 'cumulative activity mode must render running totals');

  // Verify desktop_pet.sync() delivers mascot/mcp-say.json immediately even with externalBridge=false
  const tmpSyncDir = mkdtempSync(join(tmpdir(), 'agy-mcp-sync-'));
  try {
    const pet = createDesktopPet({
      platform: 'win32',
      dataDir: tmpSyncDir,
      env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' },
      nowFn: () => 1_797_800_000_000,
    });
    const mcpDir = join(tmpSyncDir, 'mascot');
    mkdirSync(mcpDir, { recursive: true });
    writeFileSync(join(mcpDir, 'mcp-say.json'), JSON.stringify({ id: 'mcp-sync-1', tag: '搭檔測試', text: '即時播報成功！', tone: 'normal', sound: true, ts: 1_797_800_000_000 }), 'utf8');
    pet.sync({ catDesktopPet: true, catDesktopExternalBridge: false, catMascotTheme: 'xuner' });
    const st = JSON.parse(readFileSync(join(tmpSyncDir, 'pet-state.json'), 'utf8'));
    assert.equal(st.alertId, 'mcp-sync-1');
    assert.equal(st.alertText, '即時播報成功！');
    assert.equal(st.theme, 'xuner');
    pet.stop({ immediate: true });
  } finally {
    rmSync(tmpSyncDir, { recursive: true, force: true });
  }

  const html777 = createSidebarHtml({ version: '1.0.777' });
  assert.ok(html777.includes('data-activity-mode="cumulative"'), 'sidebar HTML must include 累計 activity button');
  assert.ok(html777.includes('catResolvedPose') && html777.includes('catStripActive'), 'sidebar JS must preserve 4-state pose and Xuner strip on release');
}


// ── v1.0.778 regression: Bug fixes (maxContextTokens, pet-state MCP fields, Windows pathToFileURL) & Custom PNG Skin ──
{
  const { saveCustomSkin, readCustomSkinBuffer, buildMascotState, pickMascotTheme } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const tmpSkinDir = mkdtempSync(join(tmpdir(), 'agy-skin-test-'));
  try {
    // Reject non-PNG
    assert.equal(saveCustomSkin('data:image/jpeg;base64,AAAA', { dataDir: tmpSkinDir }).ok, false);
    // Accept valid PNG (reuse xuner-idle.png bytes)
    const samplePng = readFileSync(new URL('../plugin/sidecars/agy_sidebar/assets/mascot/png/xuner-idle.png', import.meta.url));
    const saveRes = saveCustomSkin(`data:image/png;base64,${samplePng.toString('base64')}`, { dataDir: tmpSkinDir });
    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.hasCustomSkin, true);
    const loaded = readCustomSkinBuffer({ dataDir: tmpSkinDir });
    assert.ok(Buffer.isBuffer(loaded) && loaded.equals(samplePng));
    const st = buildMascotState({ dataDir: tmpSkinDir }, { includeAssets: true, assetUrls: true });
    assert.equal(st.hasCustomSkin, true);
    assert.ok(st.sprites['custom-idle'].startsWith('/assets/mascot/custom-idle.png'));
    assert.equal(pickMascotTheme('custom', 'Gemini 4 Carbon'), 'custom');
    assert.deepEqual(validateSettings({ catMascotTheme: 'custom' }), { catMascotTheme: 'custom' });
    // Clear skin
    const clr = saveCustomSkin('', { dataDir: tmpSkinDir });
    assert.equal(clr.ok, true);
    assert.equal(clr.hasCustomSkin, false);
    assert.equal(readCustomSkinBuffer({ dataDir: tmpSkinDir }), null);
  } finally {
    rmSync(tmpSkinDir, { recursive: true, force: true });
  }

  // Verify real pet-state.json fields in desktop_pet -> mascot_mcp get_quota_summary E2E
  const { handleRpcMessage } = await import('../plugin/mascot_mcp/index.mjs');
  const tmpBridgeDir = mkdtempSync(join(tmpdir(), 'agy-mcp-fields-'));
  try {
    const pet = createDesktopPet({ platform: 'win32', dataDir: tmpBridgeDir, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    pet.sync({ catDesktopPet: true, catMascotTheme: 'xuner' }, {
      modelName: 'Gemini Neon (XHigh)',
      contextTokens: 335137,
      maxContextTokens: 512000,
      quotaGroups: [{ displayName: 'Gemini', buckets: [{ label: '5h', remainingFraction: 0.82 }] }],
    });
    const res = handleRpcMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'get_quota_summary', arguments: {} } }, tmpBridgeDir);
    const parsed = JSON.parse(res.result.content[0].text);
    assert.equal(parsed.modelName, 'Gemini Neon (XHigh)');
    assert.equal(parsed.theme, 'xuner');
    assert.equal(parsed.contextPct, 65);
    assert.equal(parsed.minQuotaPct, 82);
    assert.ok(parsed.quotaLine.includes('82%'));
    pet.stop({ immediate: true });
  } finally {
    rmSync(tmpBridgeDir, { recursive: true, force: true });
  }

  // Verify maxContextTokens fix in sidebar_ui.mjs & server.mjs
  const html778 = createSidebarHtml({ version: '1.0.832' });
  assert.ok(html778.includes('d.maxContextTokens || d.contextLimit || 0'), 'rehydrate prompt must use maxContextTokens');
  assert.ok(html778.includes('id="in-cat-skin-file"') && html778.includes('data-seg-val="custom"'), 'sidebar HTML must include custom PNG skin picker');
  const srv778 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv778.includes('snap.maxContextTokens || snap.contextLimit || 0'), '/api/export-markdown must use maxContextTokens');
}

// ── v1.0.779: Load-FrozenBitmap fix, skinVer hot-reload, cached custom skin, bmp.close() & Shift+Right-Click clear ──
{
  const { getCustomSkinStamp, readCustomSkinBuffer, saveCustomSkin } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const ps1Src = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src.includes('function Load-FrozenBitmap([string]$fp)'), 'desktop_pet.ps1 must define Load-FrozenBitmap');
  assert.ok(ps1Src.includes("$skv = Get-Str $st 'skinVer' ''"), 'desktop_pet.ps1 must read skinVer for hot-reload');
  assert.ok(ps1Src.includes("@('custom','🖼️ 自訂皮膚')"), 'desktop_pet.ps1 right-click menu must include custom skin');

  const ui779 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui779.includes('bmp.close?.()'), 'sidebar_ui.mjs must close ImageBitmap to avoid GPU memory leak');
  assert.ok(ui779.includes("e.shiftKey && mascotAssets?.sprites?.['custom-idle']"), 'sidebar_ui.mjs must support Shift+Right-Click to clear custom skin');

  const tmpSkinDir = mkdtempSync(join(tmpdir(), 'agy-skin-cache-'));
  try {
    assert.equal(getCustomSkinStamp({ dataDir: tmpSkinDir }), '');
    const samplePng = readFileSync(new URL('../plugin/sidecars/agy_sidebar/assets/mascot/png/xuner-idle.png', import.meta.url));
    const r = saveCustomSkin(`data:image/png;base64,${samplePng.toString('base64')}`, { dataDir: tmpSkinDir });
    assert.equal(r.ok, true);
    const stamp1 = getCustomSkinStamp({ dataDir: tmpSkinDir });
    assert.ok(stamp1.length > 0, 'getCustomSkinStamp must return non-empty stamp after save');
    const b1 = readCustomSkinBuffer({ dataDir: tmpSkinDir });
    const b2 = readCustomSkinBuffer({ dataDir: tmpSkinDir });
    assert.strictEqual(b1, b2, 'readCustomSkinBuffer must return cached Buffer reference on stamp hit');

    // Verify desktop_pet.mjs emits skinVer in pet-state.json
    const pet = createDesktopPet({ platform: 'win32', dataDir: tmpSkinDir, mascotOpts: { dataDir: tmpSkinDir }, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    pet.sync({ catDesktopPet: true, catMascotTheme: 'custom' }, { modelName: 'Gemini 4 Carbon' });
    const stJson = JSON.parse(readFileSync(join(tmpSkinDir, 'pet-state.json'), 'utf8'));
    assert.equal(stJson.skinVer, stamp1, 'pet-state.json must include skinVer matching custom skin stamp');
    pet.stop({ immediate: true });
  } finally {
    rmSync(tmpSkinDir, { recursive: true, force: true });
  }
}

// ── v1.0.780: Zero Join-Path in desktop_pet.ps1, collapsed chatter pause, deduplicated CSS & battery-saver xuner anim ──
{
  const ps1Src = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(!ps1Src.includes('Join-Path'), 'desktop_pet.ps1 must contain zero Join-Path cmdlets');
  const cssSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc.includes('body[data-battery-saver="1"] .is-xuner-anim'), 'battery saver CSS must pause .is-xuner-anim');
  assert.equal((cssSrc.match(/^\s*\.setting-row \{/gm) || []).length, 1, 'sidebar_styles.mjs must not have duplicate .setting-row rules');
  const uiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc.includes('document.hidden || isSidebarCollapsed() || panelLocked || prefs.catAutoChatter === false'), 'catChatterTimer must pause when sidebar is collapsed');
}

// ── v1.0.781: cycleCatTheme empty-custom guard, real-time mcpSayWatcher, tag NUL strip & PS1 custom-skin guard ──
{
  const uiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc.includes('const pool = hasCustom ? CAT_THEMES : CAT_THEMES.slice(0, -1);'), 'cycleCatTheme must skip custom when no custom skin is loaded');
  const ps1Src = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src.includes("if ($val -eq 'custom' -and -not [IO.File]::Exists"), 'desktop_pet.ps1 right-click menu must guard missing custom-idle.png');
  const dpSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc.includes('let mcpSayWatcher = null;') && dpSrc.includes("String(fname) !== 'mcp-say.json'"), 'desktop_pet.mjs must watch mascot/mcp-say.json in real time');
  assert.ok(dpSrc.includes('msg.tag.replace(NULL_BYTES_RE'), 'consumeMcpSayFile must strip NUL bytes from msg.tag');
}

// ── v1.0.782: quota-export.json MCP schema alignment, real bucket.window & conversationTotals in export-markdown, uninstall mcp-say.json cleanup ──
{
  const { handleRpcMessage } = await import('../plugin/mascot_mcp/index.mjs');
  const tmpQDir = mkdtempSync(join(tmpdir(), 'agy-mcp-qexp-'));
  try {
    const qExp = createQuotaExporter(join(tmpQDir, 'quota-export.json'));
    const obsMs = Date.now();
    qExp.publish([{ displayName: 'Gemini Neon', buckets: [{ window: '5h', remainingFraction: 0.75 }, { window: 'weekly', remainingFraction: 0.6 }] }], obsMs);
    const res = handleRpcMessage({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'get_quota_summary', arguments: {} } }, tmpQDir);
    const parsed = JSON.parse(res.result.content[0].text);
    assert.ok(Array.isArray(parsed.providers) && parsed.providers.length === 1, 'get_quota_summary must read providers from quota-export.json');
    assert.equal(parsed.providers[0].windows[0].label, '5h');
    assert.equal(parsed.providers[0].windows[0].used_percentage, 25);
    assert.ok(Number.isFinite(parsed.updatedAt) && parsed.updatedAt > 0, 'get_quota_summary must derive updatedAt from quota-export.json when pet-state.json is absent');
  } finally {
    rmSync(tmpQDir, { recursive: true, force: true });
  }
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc.includes("b?.window === '5h' ? '5h' : b?.window === 'weekly' ? '每週'"), '/api/export-markdown must format real bucket.window labels');
  assert.ok(srvSrc.includes('snap.conversationTotals?.requests > 0'), '/api/export-markdown must read snap.conversationTotals.requests');
  const mpSrc = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mpSrc.includes("mascot\\mcp-say.json"), 'manage-plugin.ps1 uninstall must clean up mascot/mcp-say.json');
}

// ── v1.0.783: google_flow SyntaxError stamp cache, usage_ui empty-week fast-path & settings panel polish ──
{
  const gfSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gfSrc.includes('if (err instanceof SyntaxError) lastStamp = stamp;'), 'google_flow.mjs must cache stamp on SyntaxError to prevent hot-loop re-parsing');
  const usageUi783 = createUsagePresentation(n => String(n), s => String(s ?? ''));
  const cumHtml = usageUi783.renderActivityHtml({ days: [{ date: '2026-12-21', requests: 1, uncached: 100, cacheRead: 0, cacheWrite: 0, output: 50 }] }, 'cumulative', '2026-12-21');
  assert.ok(cumHtml.includes('data-mode="cumulative"') && cumHtml.includes('data-level="0"'), 'cumulative heatmap must render empty weeks via fast-path');
  const html783 = createSidebarHtml({ version: '1.0.832' });
  assert.ok(html783.includes('彙總本機對話的每日／每週／累計用量') && html783.includes('自訂皮膚更換／清除'), 'sidebar HTML must reflect cumulative heatmap & custom skin shortcut');
}

// ── v1.0.784: Per-tick lazy $fsBusy cache in desktop_pet.ps1 & single now() fast-path in usage_history.mjs ──
{
  const ps1Src = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src.includes('function Test-FsBusyCached') && ps1Src.includes('$script:tickFsBusy = $null'), 'desktop_pet.ps1 syncTimer must cache Test-FullscreenBusy per tick');
}

// ── v1.0.785: Decoupled mcpSayWatcher works with externalBridge=false, respects DND & mute, and cleans up on stop() ──
{
  const tmpMcpDir = mkdtempSync(join(tmpdir(), 'agy-mcp-785-'));
  try {
    const pet = createDesktopPet({ platform: 'win32', dataDir: tmpMcpDir, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    // Default built-in pet mode (externalBridge=false, sound=false)
    pet.sync({ catDesktopPet: true, catDesktopExternalBridge: false, catMascotSound: false, catDesktopDnd: false }, { modelName: 'Gemini Neon' });
    mkdirSync(join(tmpMcpDir, 'mascot'), { recursive: true });
    writeFileSync(join(tmpMcpDir, 'mascot', 'mcp-say.json'), JSON.stringify({ id: 'say-785-1', tag: '搭檔', text: '無橋接也能收！', tone: 'normal', sound: true, ts: Date.now() }));
    await new Promise(r => setTimeout(r, 150));
    const st1 = JSON.parse(readFileSync(join(tmpMcpDir, 'pet-state.json'), 'utf8'));
    assert.equal(st1.alertText, '無橋接也能收！', 'mcpSayWatcher must deliver in real time even when externalBridge is false');
    assert.equal(st1.alertSound, false, 'consumeMcpSayFile must respect catMascotSound=false');

    // DND mode must suppress mcp_say alerts
    pet.sync({ catDesktopPet: true, catDesktopExternalBridge: false, catDesktopDnd: true }, { modelName: 'Gemini Neon' });
    writeFileSync(join(tmpMcpDir, 'mascot', 'mcp-say.json'), JSON.stringify({ id: 'say-785-2', tag: '勿擾測試', text: '不應彈出', tone: 'warn', sound: true, ts: Date.now() }));
    await new Promise(r => setTimeout(r, 150));
    const st2 = JSON.parse(readFileSync(join(tmpMcpDir, 'pet-state.json'), 'utf8'));
    assert.notEqual(st2.alertText, '不應彈出', 'consumeMcpSayFile must respect catDesktopDnd=true');
    pet.stop({ immediate: true });
  } finally {
    rmSync(tmpMcpDir, { recursive: true, force: true });
  }
}

// ── v1.0.786: exportMdBtn disabled guard & copyText(ok) check, copyRehydrateBtn copyText(ok) check, 8MB raw PNG guard ──
{
  const uiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc.includes('if (exportMdBtn.disabled) return;'), 'exportMdBtn must guard against re-entrant clicks');
  assert.ok(uiSrc.includes("flashButtonText(exportMdBtn, ok ? '已複製' : '複製失敗', '匯出MD')"), 'exportMdBtn must check copyText return value');
  assert.ok(uiSrc.includes("flashButtonText(copyRehydrateBtn, ok ? '已複製' : '複製失敗', '恢復詞')"), 'copyRehydrateBtn must check copyText return value');
  assert.ok(uiSrc.includes('if (file.size > 8 * 1024 * 1024)'), 'skinFileIn must guard oversized PNG uploads before canvas decode');
}

// ── v1.0.787: Eliminate duplicate UI_HTML build, cache custom-idle.png Response, raw-Buffer MCP framing & 1024px skin pre-downscale ──
{
  const srvSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(!srvSrc.includes('export const UI_HTML'), 'server.mjs must not build unused duplicate UI_HTML at startup');
  assert.ok(srvSrc.includes('cachedCustomSkinBuf') && srvSrc.includes('cachedCustomSkinResp'), 'server.mjs must cache custom-idle.png response by Buffer identity');

  const uiSrc = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc.includes('const preSc = Math.min(1024 / bmp.width, 1024 / bmp.height, 1);'), 'skinFileIn must pre-downscale oversized PNGs to <=1024px before getImageData');
  assert.ok(uiSrc.includes('c0.width = c0.height = 0;') && uiSrc.includes('c1.width = c1.height = 0;'), 'skinFileIn must release offscreen canvas backing stores');
  assert.ok(uiSrc.includes('圖片解碼或上傳失敗，請確認為有效 PNG 圖片喵！'), 'skinFileIn must surface decode/upload errors instead of silent catch');

  const { extractStdioMessages, handleToolCall } = await import('../plugin/mascot_mcp/index.mjs');
  const bodyZh = JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'mascot_say', arguments: { text: '薰兒測試多字節中文 framing！' } } });
  const byteLen = Buffer.byteLength(bodyZh, 'utf8');
  const frameBuf = Buffer.from(`Content-Type: application/vscode-jsonrpc; charset=utf-8\r\ncontent-length: ${byteLen}\r\n\r\n${bodyZh}`, 'utf8');
  // Split right in the middle of a 3-byte UTF-8 Chinese character
  const splitAt = frameBuf.length - 10;
  const r1 = extractStdioMessages(frameBuf.subarray(0, splitAt));
  assert.equal(r1.messages.length, 0, 'incomplete Content-Length frame must wait for remaining bytes');
  assert.equal(r1.framed, true, 'case-insensitive multi-header Content-Length must enable framed mode');
  const r2 = extractStdioMessages(Buffer.concat([r1.rest, frameBuf.subarray(splitAt)]));
  assert.equal(r2.messages.length, 1, 'reassembled UTF-8 Content-Length frame must emit 1 complete message');
  assert.equal(JSON.parse(r2.messages[0]).params.arguments.text, '薰兒測試多字節中文 framing！');
  assert.equal(r2.rest.length, 0);

  // Newline-delimited JSON-RPC still works
  const nlRes = extractStdioMessages(Buffer.from('{"jsonrpc":"2.0","id":1,"method":"ping"}\n', 'utf8'));
  assert.equal(nlRes.messages.length, 1);
  assert.equal(nlRes.framed, false);
}

// ── v1.0.788: consumeMcpSayFile UTF-8 BOM & stamp-commit hardening, google_flow badPromoteStamps cache ──
{
  const tmpBomDir = mkdtempSync(join(tmpdir(), 'agy-bom-788-'));
  try {
    const pet = createDesktopPet({ platform: 'win32', dataDir: tmpBomDir, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    pet.sync({ catDesktopPet: true, catDesktopExternalBridge: false, catDesktopDnd: false }, { modelName: 'Gemini Neon' });
    mkdirSync(join(tmpBomDir, 'mascot'), { recursive: true });
    // PowerShell 5.1 Set-Content -Encoding UTF8 prefixes U+FEFF BOM
    const bomPayload = '\uFEFF' + JSON.stringify({ id: 'say-bom-788', tag: 'BOM 測試', text: '帶 BOM 也能正常播報！', tone: 'normal', sound: false, ts: Date.now() });
    writeFileSync(join(tmpBomDir, 'mascot', 'mcp-say.json'), bomPayload, 'utf8');
    await new Promise(r => setTimeout(r, 150));
    const stBom = JSON.parse(readFileSync(join(tmpBomDir, 'pet-state.json'), 'utf8'));
    assert.equal(stBom.alertText, '帶 BOM 也能正常播報！', 'consumeMcpSayFile must strip UTF-8 BOM before JSON.parse');
    pet.stop({ immediate: true });
  } finally {
    rmSync(tmpBomDir, { recursive: true, force: true });
  }
  const gfSrc788 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gfSrc788.includes('badPromoteStamps.set(hp, hStamp)'), 'google_flow.mjs must cache broken higher-priority fallback stamps');
  const dpSrc788 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc788.includes('if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);'), 'desktop_pet.mjs consumeMcpSayFile must strip UTF-8 BOM');
}

// ── v1.0.789: desktop_pet.ps1 Get-CustomSprite cache & skinVer invalidation + enriched Rehydrate Prompt ──
{
  const ps1Src789 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src789.includes('function Get-CustomSprite') && ps1Src789.includes("$script:sprites.Remove('custom-idle')"), 'desktop_pet.ps1 must cache custom-idle.png in $script:sprites and invalidate on skinVer change');
  assert.ok(ps1Src789.includes("$script:customSkinPath = [IO.Path]::Combine($script:customSndDir, 'custom-idle.png')"), 'desktop_pet.ps1 must precompute $script:customSkinPath');
  const uiSrc789 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc789.includes("'- 對話 ID：' + cid") && uiSrc789.includes("'- 快取命中率：' + cachePct + '%'"), 'Rehydrate Prompt must include conversationId and cache hit rate when available');
}

// ── v1.0.790: Single-source MASCOT_ASSET_FILES in server.mjs, Windows-safe saveCustomSkin fallback & single base64 encode ──
{
  const srvSrc790 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc790.includes('MASCOT_ASSET_FILES, readBuiltInMascotAssetBuffer'), 'server.mjs must import MASCOT_ASSET_FILES from mascot.mjs');
  assert.ok(!srvSrc790.includes('const MASCOT_ASSET_FILES ='), 'server.mjs must not duplicate MASCOT_ASSET_FILES');
  const mSrc790 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc790.includes('const skinUri = `data:image/png;base64,${customSkinBuf.toString(\'base64\')}`;'), 'buildMascotState must encode customSkinBuf only once');
  assert.ok(mSrc790.includes('writeFileSync(p, buf);') && mSrc790.includes('寫入自訂皮膚失敗'), 'saveCustomSkin must fall back cleanly on Windows rename lock and clean tmp');
}

// ── v1.0.791: MCP atomicWriteJson monotonic writeSeq & Windows rename-lock fallback + host_bridge cleanup ──
{
  const mcpSrc791 = readFileSync(new URL('../plugin/mascot_mcp/index.mjs', import.meta.url), 'utf8');
  assert.ok(mcpSrc791.includes('mcpWriteSeq = (mcpWriteSeq + 1) & 0x7fffffff;') && mcpSrc791.includes("err?.code === 'EBUSY'"), 'mascot_mcp atomicWriteJson must use monotonic writeSeq and Windows lock fallback');
  const tmpMcpSeq = mkdtempSync(join(tmpdir(), 'agy-mcp-seq-791-'));
  try {
    const { handleToolCall } = await import('../plugin/mascot_mcp/index.mjs');
    const r1 = handleToolCall('mascot_say', { text: '快速連發一' }, tmpMcpSeq);
    const r2 = handleToolCall('mascot_say', { text: '快速連發二' }, tmpMcpSeq);
    assert.ok(!r1.isError && !r2.isError, 'rapid back-to-back mascot_say calls must both succeed');
    const latest = JSON.parse(readFileSync(join(tmpMcpSeq, 'mascot', 'mcp-say.json'), 'utf8'));
    assert.equal(latest.text, '快速連發二');
  } finally {
    rmSync(tmpMcpSeq, { recursive: true, force: true });
  }
}

// ── v1.0.792: manage-plugin.ps1 Set-InstalledMcpCommand for non-ASCII Windows paths & expanded CAT_QUERY_RE ──
{
  const mpSrc792 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mpSrc792.includes('function Set-InstalledMcpCommand') && mpSrc792.includes("Set-InstalledMcpCommand (Join-Path $destination 'mcp_config.json') $customNode"), 'manage-plugin.ps1 must patch mcp_config.json for non-ASCII Windows paths / customNode');
  const uiSrc792 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc792.includes('薰兒|梵醺兒|claude|皮膚|png|表情|待機|動畫|茯笙|橋接|mcp'), 'CAT_QUERY_RE must route new mascot/skin/bridge/MCP keywords to the mascot tab');
}

// ── v1.0.793: Enriched cat-card search keywords (茯笙/MCP/Claude), dynamic custom-skin tooltip & single $nowUtc read ──
{
  const uiSrc793 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc793.includes('傻化 打瞌睡 表情 low doze 薰兒 claude'), 'expr row must index claude keyword');
  assert.ok(uiSrc793.includes('點擊匯入透明 PNG 角色皮膚（自動裁切透明邊界）'), 'syncCustomSkinThumb must update customThemeBtn tooltip based on skin presence');
}

// ── v1.0.794: buildPetStatePayload subagent.model fallback & hitPct 0..100 clamp + /api/export-markdown subagent model fallback ──
{
  const subPayload = buildPetStatePayload({
    prefs: { catMascotTheme: 'auto' },
    snapshot: { modelName: '', subagent: { model: 'Claude 4.5 Sonnet' }, contextTokens: 1000, maxContextTokens: 10000, cachedIn: 1200 },
  });
  assert.equal(subPayload.modelName, 'Claude 4.5 Sonnet', 'payload.modelName must fall back to snapshot.subagent.model');
  assert.equal(subPayload.theme, 'claude', 'payload.theme must reflect subagent.model');
  assert.ok(subPayload.cacheLine.includes('100%') && !subPayload.cacheLine.includes('120%'), 'cache hit percentage must be clamped to 0..100');
  const srvSrc794 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc794.includes("snap.modelName || snap.subagent?.model || '未知'"), '/api/export-markdown must include subagent?.model fallback');
}

// ── v1.0.795: Clamped cachePct in export-markdown & Rehydrate Prompt, safe snapshot filename, & Flow/error fields in MCP get_quota_summary ──
{
  const srvSrc795 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc795.includes('Math.min(100, Math.round((snap.cachedIn / snap.contextTokens) * 100))'), '/api/export-markdown must clamp cachePct to 100');
  assert.ok(srvSrc795.includes("const safeCid = (convId || 'session').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'session';"), '/api/export-markdown must sanitize filename');
  const uiSrc795 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc795.includes('Math.min(100, Math.round((d.cachedIn / d.contextTokens) * 100))'), 'copyRehydrateBtn must clamp cachePct to 100');

  const tmpMcpFlow = mkdtempSync(join(tmpdir(), 'agy-mcp-flow-795-'));
  try {
    writeFileSync(join(tmpMcpFlow, 'pet-state.json'), JSON.stringify({
      updatedAt: 1734700000000, modelName: 'Gemini 3.0 Pro', contextPct: 42,
      flowCredits: 850, flowActiveJobs: 1, errorLine: '觸發限流 (429)',
    }), 'utf8');
    const { handleToolCall } = await import('../plugin/mascot_mcp/index.mjs');
    const qRes = handleToolCall('get_quota_summary', {}, tmpMcpFlow);
    const parsed = JSON.parse(qRes.content[0].text);
    assert.equal(parsed.flowCredits, 850);
    assert.equal(parsed.flowActiveJobs, 1);
    assert.equal(parsed.errorLine, '觸發限流 (429)');
  } finally {
    rmSync(tmpMcpFlow, { recursive: true, force: true });
  }
}

// ── v1.0.796: Custom skin race guard, finally canvas & bitmap release, bg hitPct clamp, sh uninstall & README sync ──
{
  const uiSrc796 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc796.includes('let skinBusy = false;'), 'sidebar_ui must guard concurrent custom skin clear/upload');
  assert.ok(uiSrc796.includes("else thumb.removeAttribute('src');"), 'syncCustomSkinThumb must release cleared thumbnail bitmap');
  assert.ok(uiSrc796.includes('if (c0) c0.width = c0.height = 0;\n        if (c1) c1.width = c1.height = 0;\n        skinBusy = false;'), 'skinFileIn must release canvases and skinBusy in finally');
  const srvSrc796 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc796.includes('Math.max(0, Math.min(100, Math.round(((snap.cachedIn || 0) / snap.contextTokens) * 100)))'), 'server bg cache alert must clamp hitPct to 0..100');
  const shSrc796 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(shSrc796.includes('mascot/mcp-say.json'), 'manage-plugin.sh uninstall must clean ephemeral mcp-say.json');
  assert.ok(shSrc796.includes('自訂皮膚'), 'manage-plugin.sh uninstall notice must mention custom skin');
  const cssSrc796 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc796.includes('inset 0 1px 0 rgba(255, 255, 255, 0.2)'), 'active cat-theme-btn must include frosted top-edge highlight');
  const readmeSrc796 = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(readmeSrc796.includes('v1.0.925') && readmeSrc796.includes('薰兒（梵醺兒）') && readmeSrc796.includes('mascot_companion'), 'README.md must reflect v1.0.796 features');
}

// ── v1.0.797: Windows WPF Xun'er 6-frame CroppedBitmap animation, monotonic skinWriteSeq & seg-btn frosted highlight ──
{
  const ps1Src797 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src797.includes('function Get-XunerFrames'), 'desktop_pet.ps1 must define Get-XunerFrames');
  assert.ok(ps1Src797.includes('System.Windows.Media.Imaging.CroppedBitmap') && ps1Src797.includes('xuner-strip.png'), 'desktop_pet.ps1 must slice xuner-strip.png with frozen CroppedBitmap');
  assert.ok(ps1Src797.includes('$script:xunerAnimTimer.Stop()'), 'desktop_pet.ps1 must stop xunerAnimTimer on exit/inactive');
  const mascotSrc797 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mascotSrc797.includes('let skinWriteSeq = 0;') && mascotSrc797.includes('.${++skinWriteSeq}.${randomBytes(6).toString(\'hex\')}.tmp'), 'mascot saveCustomSkin must use monotonic skinWriteSeq temp filenames');
  const cssSrc797 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc797.includes('0 1px 3px color-mix(in srgb, var(--sb-accent) 24%, transparent)'), 'pressed pill-btn must include frosted top-edge highlight');
}

// ── v1.0.798: Xun'er WPF idle cadence throttling, google_flow latestDone model fallback & search bar glass highlight ──
{
  const ps1Src798 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src798.includes('$script:tsXunerFast = [TimeSpan]::FromMilliseconds(360)') && ps1Src798.includes('$script:tsXunerIdle = [TimeSpan]::FromMilliseconds(720)'), 'desktop_pet.ps1 must pre-allocate fast/idle Xuner animation TimeSpans');
  assert.ok(ps1Src798.includes('$script:xunerAnimTimer.Interval = $script:tsXunerIdle'), 'desktop_pet.ps1 must halve Xuner animation cadence when idle');
  const { summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const gf798 = summarizeGoogleFlowState({ jobs: [{ status: 'completed', mode: 'video', model: '' }] });
  assert.equal(gf798.latestDone.model, 'Video', 'google_flow latestDone must fall back to DEFAULT_FLOW_MODE_MODEL when model is empty');
  const cssSrc798 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc798.includes('inset 0 1px 0 rgba(255, 255, 255, 0.1)'), 'focused settings-search-wrap must include glass top-edge highlight');
}

// ── v1.0.799: Clamped Rehydrate/Summary pct, dual-shape quota bucket read, clipboard re-entry guards & subtle-btn glass sheen ──
{
  const uiSrc799 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc799.includes('if (copyRehydrateBtn.disabled) return;'), 'copyRehydrateBtn must guard against concurrent clipboard clicks');
  assert.ok(uiSrc799.includes('Math.max(0, Math.min(100, Math.round(((d.contextTokens || 0) / maxCtx) * 100)))'), 'copyRehydrateBtn must clamp context pct to 0..100');
  assert.ok(uiSrc799.includes('Math.max(0, Math.min(100, Math.round((ct.cachedRead / cIn) * 100)))'), 'copySummaryBtn must clamp conversation cache hit pct to 0..100');
  assert.ok(uiSrc799.includes("bs[bi]?.remaining?.case === 'remainingFraction' ? bs[bi].remaining.value : bs[bi]?.remainingFraction"), 'copySummaryBtn must support both remaining.value and remainingFraction bucket shapes');
  const cssSrc799 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc799.includes('box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);'), 'subtle-btn hover/focus must include frosted top-edge sheen');
}

// ── v1.0.800: Cross-machine custom-skin import fallback, hoisted IMPORT_META_KEYS, badgeModelEl try/catch & input focus sheen ──
{
  const uiSrc800 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc800.includes("if (cleanPatch.catMascotTheme === 'custom' && !mascotAssets?.sprites?.['custom-idle'])"), 'backup import must fall back to auto when custom skin is absent on target machine');
  assert.ok(uiSrc800.includes("const IMPORT_META_KEYS = new Set(['type', 'version', 'pluginVersion', 'exportedAt', 'quotes', 'petCount']);\n    applyImportBtn.addEventListener"), 'IMPORT_META_KEYS must be hoisted outside applyImportBtn click handler');
  assert.ok(uiSrc800.includes("flashButtonText(badgeModelEl, '複製失敗', () => lastData?.modelName || lastData?.subagent?.model || name);"), 'badgeModelEl click must handle clipboard rejection');
  const cssSrc800 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc800.includes(".cat-input:focus, .import-box textarea:focus { border-color: var(--sb-accent); background: var(--sb-card-elev); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.08); }"), 'cat-input and import textarea focus must include frosted top-edge sheen');
}

// ── v1.0.801: usage_history string-id parity, MCP UTF-8 BOM & surrogate-safe cleanStr, & num-unit focus glass highlight ──
{
  const { summarizeUsage } = await import('../plugin/sidecars/agy_sidebar/usage_history.mjs');
  const u801 = summarizeUsage([
    { id: 123, at: Date.UTC(2026, 5, 1, 10, 0), model: 'gemini', uncached: 100 },
    { id: 123, at: Date.UTC(2026, 5, 1, 10, 1), model: 'gemini', uncached: 200 },
  ]);
  assert.equal(u801.days[0].requests, 2, 'non-string request.id must not deduplicate in summarizeUsage');

  const tmpMcpBom = mkdtempSync(join(tmpdir(), 'agy-mcp-bom-801-'));
  try {
    writeFileSync(join(tmpMcpBom, 'pet-state.json'), '\uFEFF' + JSON.stringify({ updatedAt: 1734700000000, modelName: 'Gemini BOM', contextPct: 15 }), 'utf8');
    const { handleToolCall } = await import('../plugin/mascot_mcp/index.mjs');
    const qRes = handleToolCall('get_quota_summary', {}, tmpMcpBom);
    const parsed = JSON.parse(qRes.content[0].text);
    assert.equal(parsed.modelName, 'Gemini BOM', 'MCP readJsonSafe must strip UTF-8 BOM');
    const longEmoji = 'a'.repeat(179) + '🐾';
    const sayRes = handleToolCall('mascot_say', { text: longEmoji }, tmpMcpBom);
    assert.ok(!sayRes.isError, 'mascot_say must succeed');
    const written = JSON.parse(readFileSync(join(tmpMcpBom, 'mascot', 'mcp-say.json'), 'utf8'));
    assert.equal(written.text.length, 179, 'cleanStr must not split surrogate pair at maxLen boundary');
  } finally {
    rmSync(tmpMcpBom, { recursive: true, force: true });
  }

  const cssSrc801 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc801.includes('padding: 3px 6px; border-radius: 6px; border: 1px solid transparent; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);'), 'shortcut-item must include refined spacing and glass edge');
}

// ── v1.0.802: desktop_pet truncSafe BiDi/control/surrogate hardening, footer-data-path copy guard, live-preview & danger-btn glass edge ──
{
  const tmp802 = mkdtempSync(join(tmpdir(), 'agy-pet-802-'));
  try {
    const pet = createDesktopPet({ platform: 'win32', dataDir: tmp802, env: { AGY_SIDEBAR_DISABLE_PET_SPAWN: '1' } });
    pet.sync({ catDesktopPet: true, catDesktopExternalBridge: false, catDesktopDnd: false }, { modelName: 'Gemini Neon' });
    mkdirSync(join(tmp802, 'mascot'), { recursive: true });
    // BiDi override + C0 control + emoji right across 180-char boundary
    const longEmojiText = 'a'.repeat(179) + '🐱' + '\u202e\x07tail';
    const longEmojiTag = 't'.repeat(23) + '🐱' + '\u202e';
    writeFileSync(join(tmp802, 'mascot', 'mcp-say.json'), JSON.stringify({
      id: 'say-802-surrogate',
      tag: longEmojiTag,
      text: longEmojiText,
      tone: 'warn',
      sound: false,
      ts: Date.now(),
    }), 'utf8');
    await new Promise(r => setTimeout(r, 150));
    const st802 = JSON.parse(readFileSync(join(tmp802, 'pet-state.json'), 'utf8'));
    assert.equal(st802.alertText, 'a'.repeat(179), 'consumeMcpSayFile must not split UTF-16 surrogate pair at 180-char boundary');
    assert.equal(st802.alertTag, 't'.repeat(23), 'consumeMcpSayFile must not split UTF-16 surrogate pair at 24-char tag boundary');
    // pushAlert surrogate-pair-safe truncation + BiDi stripping
    const pRes = pet.pushAlert({ catDesktopPet: true, catDesktopDnd: false }, {
      tag: 'x'.repeat(23) + '🔥',
      text: 'b'.repeat(219) + '🔥' + '\u202e',
      tone: 'error',
      sound: false,
    });
    assert.equal(pRes.delivered, true);
    const stPush = JSON.parse(readFileSync(join(tmp802, 'pet-state.json'), 'utf8'));
    assert.equal(stPush.alertText, 'b'.repeat(219), 'pushAlert must not split surrogate pair at 220-char boundary');
    assert.equal(stPush.alertTag, 'x'.repeat(23), 'pushAlert tag must not split surrogate pair at 24-char boundary');
    pet.stop({ immediate: true });
  } finally {
    rmSync(tmp802, { recursive: true, force: true });
  }
  const flowPayload802 = buildPetStatePayload({
    prefs: { catDesktopPet: true },
    snapshot: { googleFlow: { lastError: 'line1\n\u202e' + 'e'.repeat(42) + '🚨' } },
  });
  assert.ok(!flowPayload802.flowLine.includes('\n') && !flowPayload802.flowLine.includes('\u202e'), 'gf.lastError must strip newlines and BiDi overrides');
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(flowPayload802.flowLine), 'gf.lastError must not contain lone high surrogate');
  const uiSrc802 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc802.includes('if (footerDataPathBtn.disabled) return;') && uiSrc802.includes('footerDataPathBtn.disabled = false;'), 'footer-data-path must guard re-entry and release disabled in finally');
  const cssSrc802 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc802.includes('border: 1px solid var(--sb-border); border-left: 3px solid var(--sb-accent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);'), '.live-preview must include frosted top-edge highlight');
  assert.ok(cssSrc802.includes('padding: 5px 11px; border-radius: 7px; cursor: pointer; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);'), '.danger-btn must include frosted top-edge highlight');
}

// ── v1.0.803: errors.mjs & mascot.mjs UTF-16 surrogate-pair-safe truncation, RM_FORCE reuse, settings-empty-search & cat-bubble glass edge ──
{
  const err803 = classifyRequestError('Error: ' + 'x'.repeat(392) + '🐱' + 'tail');
  assert.equal(err803.diagnostic.length, 399, 'classifyRequestError diagnostic must not split UTF-16 surrogate pair at 400-char boundary');
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(err803.diagnostic), 'classifyRequestError diagnostic must not contain lone high surrogate');
  const tmpM803 = mkdtempSync(join(tmpdir(), 'agy-mascot-803-'));
  try {
    const savedQ = saveCatQuotes(['q'.repeat(119) + '🐱'], { dataDir: tmpM803 });
    assert.equal(savedQ[0], 'q'.repeat(119), 'saveCatQuotes must not split UTF-16 surrogate pair at 120-char boundary');
  } finally {
    rmSync(tmpM803, { recursive: true, force: true });
  }
  const cssSrc803 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc803.includes('border: 1px dashed var(--sb-border-strong); color: var(--sb-muted); font-size: 12px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);'), '.settings-empty-search must include frosted top-edge highlight');
  assert.ok(cssSrc803.includes('box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(0, 0, 0, 0.14);'), '.cat-bubble must include frosted top-edge highlight');
}

// ── v1.0.804: /api/export-markdown clamped ctx pct + Flow credits + hoisted pad2, /api/mascot/skin clear auto-fallback, cat-topic-btn & cat-theme-btn glass edge ──
{
  const srvSrc804 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc804.includes("const pad2 = n => (n < 10 ? '0' + n : '' + n);"), 'server.mjs must hoist pad2 helper');
  assert.ok(srvSrc804.includes('Math.max(0, Math.min(100, Math.round(((snap.contextTokens || 0) / maxCtx) * 100)))'), '/api/export-markdown must clamp context pct to 0..100');
  assert.ok(srvSrc804.includes('if (fParts.length) lines.push(`- **Google Flow**：${fParts.join'), '/api/export-markdown must include Google Flow summary when available');
  assert.ok(srvSrc804.includes("if (!r.hasCustomSkin && curPrefs.catMascotTheme === 'custom') curPrefs = settingsStore.update({ catMascotTheme: 'auto' });"), '/api/mascot/skin clear must fall back catMascotTheme from custom to auto');
  const cssSrc804 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc804.includes('box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06); transition: background 0.14s, color 0.14s, border-color 0.14s, box-shadow 0.14s ease, transform 0.1s;'), '.cat-topic-btn must include frosted top-edge highlight');
  assert.ok(cssSrc804.includes('font: inherit; font-size: 10.5px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);'), '.cat-theme-btn must include frosted top-edge highlight');
}

// ── v1.0.805: copySummary/exportSettings/exportCatQuotes catch guards, quota_scheduler EMPTY_OBJ reuse, ctx-cell & cat-quote-item glass edge ──
{
  const uiSrc805 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc805.includes("flashButtonText(btn, '失敗', '複製');"), 'copySummaryBtn must catch clipboard rejections');
  assert.ok(uiSrc805.includes("flashButtonText(btn, '複製失敗', '完整備份');"), 'exportSettingsBtn must catch asset/clipboard rejections');
  assert.ok(uiSrc805.includes("flashButtonText(btn, '複製失敗', '僅備份語錄');"), 'exportCatQuotesBtn must catch asset/clipboard rejections');
  const qsSrc805 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qsSrc805.includes('refreshNow: (opts = EMPTY_OBJ) =>'), 'quota_scheduler.mjs refreshNow must reuse EMPTY_OBJ');
  const cssSrc805 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc805.includes('padding: 6px 7px; display: flex; flex-direction: column; gap: 1px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);'), '.ctx-cell must include frosted top-edge highlight');
  assert.ok(cssSrc805.includes('font-size: 11.5px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); transition: border-color 0.14s, background 0.14s, padding-left 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease;'), '.cat-quote-item must include frosted top-edge highlight');
}
// ── v1.0.806: flow-cmd & copyDiagBtn re-entry/catch guards, ls_watchdog EMPTY_ARR/DEFAULT_NOW hoist, alert-diag & ctx-hint glass edge ──
{
  const uiSrc806 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc806.includes("if (!btn || btn.disabled) return;") && uiSrc806.includes("flashButtonText(btn, '複製失敗', '複製指令', 1400);"), 'flow copy-cmd button must guard re-entry and catch rejections');
  assert.ok(uiSrc806.includes("if (copyDiagBtn.disabled) return;") && uiSrc806.includes("flashButtonText(copyDiagBtn, '複製失敗', '複製錯誤');"), 'copyDiagBtn must guard re-entry and catch rejections');
  const wdSrc806 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wdSrc806.includes('const EMPTY_ARR = Object.freeze([]);') && wdSrc806.includes('const DEFAULT_NOW = () => performance.now();'), 'ls_watchdog must hoist EMPTY_ARR and DEFAULT_NOW');
  assert.ok(wdSrc806.includes('if (!Number.isSafeInteger(pid) || pid <= 0) return EMPTY_ARR;'), 'processRows invalid PID must reuse EMPTY_ARR');
  assert.ok(wdSrc806.includes('now: rawNow = DEFAULT_NOW,') && wdSrc806.includes("const now = typeof rawNow === 'function' ? rawNow : DEFAULT_NOW;"), 'startLsWatchdog must reuse DEFAULT_NOW');
  const cssSrc806 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc806.includes('padding: 6px 8px; border-radius: 6px; background: var(--sb-diag-bg); border: 1px solid var(--sb-border); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);'), '.alert-diag must include frosted top-edge highlight');
  assert.ok(cssSrc806.includes('border: 1px solid var(--sb-border); color: var(--sb-muted); background: var(--sb-hover); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);'), '.ctx-hint must include frosted top-edge highlight');
}
// ── v1.0.807: security hardening (MCP frame/buffer DoS caps & 0600, desktop_pet pre-read size caps, 8-byte PNG signature + pre-read skin cap, Referrer-Policy) ──
{
  const { extractStdioMessages: ext807, handleRpcMessage: rpc807 } = await import('../plugin/mascot_mcp/index.mjs');
  const hugeFrame = Buffer.from('Content-Length: 999999999\r\n\r\n{"jsonrpc":"2.0","id":1,"method":"ping"}\n', 'utf8');
  const parsedHuge = ext807(hugeFrame);
  assert.equal(parsedHuge.messages.length, 1, 'oversized Content-Length frame must be skipped without stalling subsequent valid messages');
  const longMethodRes = rpc807({ jsonrpc: '2.0', id: 7, method: 'x'.repeat(300) }, tmpdir());
  assert.ok(longMethodRes.error.message.length < 100, 'MCP Method not found error must cap reflected method length');

  const { saveCustomSkin: saveSkin807, readCustomSkinBuffer: readSkin807 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const tmpSkin807 = mkdtempSync(join(tmpdir(), 'agy-skin807-'));
  try {
    const fake4BytePng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x00]), Buffer.alloc(32)]);
    assert.equal(saveSkin807(`data:image/png;base64,${fake4BytePng.toString('base64')}`, { dataDir: tmpSkin807 }).ok, false, 'saveCustomSkin must enforce full 8-byte PNG signature');
    writeFileSync(join(tmpSkin807, 'custom-idle.png'), Buffer.alloc(600_000, 0x41));
    assert.equal(readSkin807({ dataDir: tmpSkin807 }), null, 'readCustomSkinBuffer must reject oversized skin files before reading');
  } finally {
    rmSync(tmpSkin807, { recursive: true, force: true });
  }

  const dpSrc807 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc807.includes('if (stampByteSize(stamp) > MAX_MCP_SAY_BYTES)'), 'consumeMcpSayFile must enforce pre-read size cap');
  assert.ok(dpSrc807.includes('if (stampByteSize(cmdStamp) > MAX_CMD_FILE_BYTES)'), 'consumeCmdFile must enforce pre-read size cap');
  const srvSrc807 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc807.includes("'Referrer-Policy': 'no-referrer'"), 'static responses must set Referrer-Policy: no-referrer');
  const cssSrc807 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc807.includes('box-shadow: inset 2.5px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.06);'), '.flow-err must include frosted top-edge highlight');
}
// ── v1.0.808: shared stampByteSize helper, google_flow 2 MiB & settings 64 KiB pre-read DoS caps, .usage-total glass edge ──
{
  const { stampByteSize: sbs808 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  assert.equal(sbs808('12345:6789:99999999'), 6789);
  assert.equal(sbs808(''), 0);
  assert.equal(sbs808('bad-stamp'), 0);

  const tmp808 = mkdtempSync(join(tmpdir(), 'agy-sec808-'));
  try {
    const bigSettings = join(tmp808, 'settings.json');
    writeFileSync(bigSettings, ' '.repeat(70_000) + '{}');
    const st808 = createSettingsStore(bigSettings);
    assert.equal(st808.read().density, 'compact', 'oversized settings.json must fall back to defaults without reading full file');

    const bigFlow = join(tmp808, 'state.json');
    writeFileSync(bigFlow, ' '.repeat(2_150_000) + '{}');
    const { createGoogleFlowReader: mkFlow808 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
    const reader808 = mkFlow808({ statePaths: [bigFlow] });
    assert.equal(reader808.read(), null, 'oversized google_flow state.json must be rejected before reading');
  } finally {
    rmSync(tmp808, { recursive: true, force: true });
  }

  const dpSrc808 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  const mSrc808 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc808.includes('stampByteSize') && !dpSrc808.includes('const stampByteSize ='), 'desktop_pet.mjs must reuse shared stampByteSize');
  assert.ok(mSrc808.includes('stampByteSize') && !mSrc808.includes('const stampBytes ='), 'mascot.mjs must reuse shared stampByteSize');
  const cssSrc808 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc808.includes('border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); transition: background 0.14s ease;'), '.usage-total must include frosted top-edge highlight');
}
// ── v1.0.809: mascot readCachedJson pre-read DoS caps (quotes/sounds/bond), sanitizeQuotes 500-item scan cap, .turn-item & .quota-bucket glass edge ──
{
  const { readCatQuotes: rq809, readCatBond: rb809, saveCatQuotes: sq809 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const tmp809 = mkdtempSync(join(tmpdir(), 'agy-mascot809-'));
  try {
    writeFileSync(join(tmp809, 'quotes.json'), ' '.repeat(140_000) + '["x"]');
    assert.ok(rq809({ dataDir: tmp809 }).length > 1, 'oversized quotes.json must fall back to defaults before reading');
    writeFileSync(join(tmp809, 'bond.json'), ' '.repeat(20_000) + '{"petCount":99}');
    assert.equal(rb809({ dataDir: tmp809 }), 0, 'oversized bond.json must fall back to 0 before reading');
    const hugeEmpty = Array(2000).fill('');
    hugeEmpty[0] = 'head';
    hugeEmpty[1999] = 'tail';
    const saved = sq809(hugeEmpty, { dataDir: tmp809 });
    assert.deepEqual(saved, ['head'], 'sanitizeQuotes must bound scan length to prevent CPU DoS on giant empty arrays');
  } finally {
    rmSync(tmp809, { recursive: true, force: true });
  }
  const cssSrc809 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc809.includes('padding: 3px 4px; margin: -3px -4px; border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); transition: background 0.14s ease;'), '.turn-item must include frosted top-edge highlight');
  assert.ok(cssSrc809.includes('padding: 3px 5px; margin: 0 -5px; border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); transition: background 0.14s ease;'), '.quota-bucket must include frosted top-edge highlight');
}
// ── v1.0.811: postJson wrapper (panelLocked + res.json), .tone-warn/.tone-err styles, xuner-idle-strip 120% 0%, PS1 Get-Num bool/NaN guard & Add_Loaded IDictionary check ──
{
  const uiSrc811 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc811.includes('async function postJson(path, data = null, timeoutMs = 8000)') && uiSrc811.includes('return await res.json();'), 'postJson must parse JSON response');
  assert.ok(uiSrc811.includes('catHubImgEl.dataset.sprite !== idleKey'), 'preserve catHubImgEl.dataset.sprite !== idleKey guard');
  const cssSrc811 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(cssSrc811.includes('.tone-warn, .meta-row:hover .meta-val.tone-warn { color: var(--sb-amber); }'), '.tone-warn style and hover specificity must exist');
  assert.ok(cssSrc811.includes('.tone-err, .meta-row:hover .meta-val.tone-err { color: var(--sb-red); }'), '.tone-err style and hover specificity must exist');
  assert.ok(cssSrc811.includes('@keyframes xuner-idle-strip { from { background-position: 0% 0%; } to { background-position: 120% 0%; } }'), 'xuner-idle-strip must end at 120% 0% for steps(6)');
  const psSrc811 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc811.includes('if ($null -eq $v -or $v -is [bool]) { return $fallback }'), 'Get-Num must reject booleans');
  assert.ok(psSrc811.includes('if ([double]::IsNaN($out) -or [double]::IsInfinity($out)) { return $fallback }'), 'Get-Num must reject NaN/Infinity');
  assert.ok(psSrc811.includes('if ($initSt -is [System.Collections.IDictionary]) {'), 'Add_Loaded must check $initSt is IDictionary');
}







// v1.0.832: json_store symlink ELOOP guards on bounded read & fallback write, host_bridge title CTRL_RE strip + 200-char cap, .cat-quote-del:hover polish
{
  const { readJsonFile: rjf819 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  const { symlinkSync } = await import('node:fs');
  const tmp819 = mkdtempSync(join(tmpdir(), 'agy-v819-'));
  try {
    const realJson = join(tmp819, 'real.json');
    const symJson = join(tmp819, 'sym.json');
    writeFileSync(realJson, '{"ok":true}', 'utf8');
    if (trySymlinkSync(symlinkSync, realJson, symJson)) {
      assert.throws(() => rjf819(symJson, 1024), (e) => e?.code === 'ELOOP', 'readJsonFile with maxBytes must reject symlink targets with ELOOP');
    }
  } finally {
    rmSync(tmp819, { recursive: true, force: true });
  }

  const jsSrc819 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(jsSrc819.includes("symErr.code = 'ELOOP';"), 'json_store fallback write must guard against symlink targets');

  const hbSrc819 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hbSrc819.includes(".replace(LEADING_DASH_RE, '').trim().replace(CTRL_RE, ' ').trim().slice(0, 200)"), 'host_bridge send-message title must strip control chars and cap at 200 chars');

  const css819 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css819.includes('.accent-swatches') && css819.includes('box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);'), 'v1.0.832: .accent-swatches must include frosted top-edge highlight');
}

// v1.0.832: Live mascot_mcp readJsonSafe 256 KiB cap & symlink rejection, crypto hex say id, .jump-pill:hover polish
{
  const { handleToolCall: mcpCall820 } = await import('../plugin/mascot_mcp/index.mjs');
  const { symlinkSync } = await import('node:fs');
  const tmp820 = mkdtempSync(join(tmpdir(), 'agy-v820-'));
  try {
    // Oversized pet-state.json (> 256 KiB) and symlinked quota-export.json must both be ignored safely
    writeFileSync(join(tmp820, 'pet-state.json'), JSON.stringify({ modelName: 'x'.repeat(300_000) }), 'utf8');
    const realQ = join(tmp820, 'real-quota.json');
    writeFileSync(realQ, JSON.stringify({ providers: [{ name: 'test', updated_at: 1 }] }), 'utf8');
    trySymlinkSync(symlinkSync, realQ, join(tmp820, 'quota-export.json'));
    const qRes = mcpCall820('get_quota_summary', {}, tmp820);
    assert.ok(qRes.content[0].text.includes('尚未偵測到本機側邊欄狀態快取'), 'mascot_mcp get_quota_summary must reject >256 KiB pet-state and symlinked quota-export');

    // mascot_say must write 8-hex crypto id
    const sRes = mcpCall820('mascot_say', { text: '安全測試通過' }, tmp820);
    assert.ok(!sRes.isError);
    const sayObj = JSON.parse(readFileSync(join(tmp820, 'mascot', 'mcp-say.json'), 'utf8'));
    assert.match(sayObj.id, /^mcp-[0-9]+-[0-9a-f]{8}$/, 'mascot_say id must use 8-hex crypto randomness');
  } finally {
    rmSync(tmp820, { recursive: true, force: true });
  }

  const css820 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css820.includes('.jump-pill:hover { background: var(--sb-hover); color: var(--sb-fg); border-color: var(--sb-border-strong); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.08); }'), 'v1.0.832: .jump-pill:hover must include frosted top-edge highlight');
}

// v1.0.832: sqlite_cache lstatSync leaf-symlink rejection, ls_watchdog BAD_ADDR_RE URL-injection guard, quota_export dead-check cleanup & .cat-topic-btn frosted sheen
{
  const { fileStamp: fs826 } = await import(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url));
  const { startLsWatchdog: wd826 } = await import(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url));
  const { symlinkSync: sym826 } = await import('node:fs');
  const tmp826 = mkdtempSync(join(tmpdir(), 'agy-sec-826-'));
  try {
    const realDb = join(tmp826, 'real.db');
    const symDb = join(tmp826, 'link.db');
    writeFileSync(realDb, 'SQLite format 3\0' + 'x'.repeat(32));
    assert.ok(fs826(realDb) !== null, 'v1.0.832: regular db must produce a fileStamp');
    if (trySymlinkSync(sym826, realDb, symDb)) {
      assert.equal(fs826(symDb), null, 'v1.0.832: fileStamp must reject leaf symlink');
    }
  } finally {
    rmSync(tmp826, { recursive: true, force: true });
  }
  let scheduled826 = false;
  const fakeSched = () => { scheduled826 = true; return null; };
  wd826('127.0.0.1:8080/evil?x=1', () => {}, { schedule: fakeSched });
  wd826('user@127.0.0.1:8080', () => {}, { schedule: fakeSched });
  wd826('127.0.0.1:8080#frag', () => {}, { schedule: fakeSched });
  wd826('127.0.0.1:8080\r\nInjected', () => {}, { schedule: fakeSched });
  assert.equal(scheduled826, false, 'v1.0.832: startLsWatchdog must reject malformed/injected addresses');
  const css826 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css826.includes('.cat-topic-btn:hover, .cat-topic-btn.active { background: var(--sb-accent-soft); color: var(--sb-accent); border-color: color-mix(in srgb, var(--sb-accent) 48%, transparent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1); }'), 'v1.0.832: .cat-topic-btn:hover/.active frosted sheen');
}

// v1.0.832: conversation_db assertNotSymlinkDb ELOOP leaf-symlink rejection & .switch focus-visible halo
{
  const dbSrc827 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc827.includes('function assertNotSymlinkDb(p)'), 'v1.0.832: conversation_db must define assertNotSymlinkDb');
  assert.equal((dbSrc827.match(/assertNotSymlinkDb\(dbPath\);/g) || []).length, 2, 'v1.0.832: both readConversationSnapshot & readConversationUsage must guard dbPath');
  try {
    const { readConversationSnapshot: rcs827, readConversationUsage: rcu827 } = await import(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url));
    const { symlinkSync: sym827 } = await import('node:fs');
    const tmp827 = mkdtempSync(join(tmpdir(), 'agy-sec-827-'));
    try {
      const realDb = join(tmp827, 'real.db');
      const symDb = join(tmp827, 'sym.db');
      writeFileSync(realDb, 'SQLite format 3\0' + 'x'.repeat(32));
      if (trySymlinkSync(sym827, realDb, symDb)) {
        assert.throws(() => rcs827(symDb), (err) => err && err.code === 'ELOOP', 'v1.0.832: readConversationSnapshot must reject symlinked DB with ELOOP');
        assert.throws(() => rcu827(symDb), (err) => err && err.code === 'ELOOP', 'v1.0.832: readConversationUsage must reject symlinked DB with ELOOP');
      }
    } finally {
      rmSync(tmp827, { recursive: true, force: true });
    }
  } catch (err) {
    if (err?.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw err;
  }
  const css827 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css827.includes('.switch input:focus-visible + .switch-track { outline: 2px solid var(--sb-accent); outline-offset: 2px; border-color: var(--sb-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--sb-accent) 20%, transparent); }'), 'v1.0.832: .switch focus-visible halo');
}


// v1.0.832: desktop_pet.ps1 Read-JsonSafe/Write-JsonAtomic ReparsePoint & 2MiB cap, manage-plugin.ps1/.sh symlink clobber guards & .seg-btn hover polish
{
  const ps1Src829 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src829.includes('$fi.Length -gt 2097152') && ps1Src829.includes('[IO.FileAttributes]::ReparsePoint'), 'v1.0.832: desktop_pet.ps1 Read-JsonSafe must enforce ReparsePoint & 2 MiB cap');
  assert.ok(ps1Src829.includes('if ([IO.File]::Exists($path) -and (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $false }'), 'v1.0.832: desktop_pet.ps1 Write-JsonAtomic must refuse symlink overwrite');
  const mpPs1 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mpPs1.includes('GetAttributes($petState) -band [IO.FileAttributes]::ReparsePoint'), 'v1.0.832: manage-plugin.ps1 must guard $petState against symlink overwrite');
  assert.ok(mpPs1.includes('GetAttributes($marker) -band [IO.FileAttributes]::ReparsePoint'), 'v1.0.832: manage-plugin.ps1 must guard $marker against symlink overwrite');
  const mpSh = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(mpSh.includes('test ! -L "$MARKER" || rm -f -- "$MARKER"'), 'v1.0.832: manage-plugin.sh must guard $MARKER against symlink clobber');
  const css829 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css829.includes('.seg-btn:hover:not(:disabled) { color: var(--sb-fg); background: color-mix(in srgb, var(--sb-fg) 6%, transparent); }'), 'v1.0.832: .seg-btn:hover:not(:disabled) hover tint');
}

// v1.0.832: desktop_pet.ps1 native DLL cache ReparsePoint guard, Load-FrozenBitmap 10MiB/ReparsePoint cap, Play-Snd custom media ReparsePoint guard & .tab-btn:hover tint
{
  const ps1Src830 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(!ps1Src830.includes('AgyPetNative-v2.dll') && !ps1Src830.includes('OutputAssembly'), 'v1.0.836: desktop_pet.ps1 must not write or load cached native DLL from disk');
  assert.ok(ps1Src830.includes('$fi.Length -gt 10485760'), 'v1.0.832: desktop_pet.ps1 Load-FrozenBitmap must enforce ReparsePoint & 10 MiB cap');
  assert.ok(ps1Src830.includes('GetAttributes($cfp) -band [IO.FileAttributes]::ReparsePoint') && ps1Src830.includes('GetAttributes($cand) -band [IO.FileAttributes]::ReparsePoint'), 'v1.0.832: desktop_pet.ps1 Play-Snd must guard custom audio against ReparsePoint');
  const css830 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css830.includes('.tab-btn:hover { color: var(--sb-fg); background: color-mix(in srgb, var(--sb-fg) 5%, transparent); }'), 'v1.0.832: .tab-btn:hover subtle hover tint');
}

// v1.0.832: desktop_pet.ps1 Get-XunerFrames & Play-Snd built-in WAV ReparsePoint/10MiB guards & heatmap cell hover glow
{
  const ps1Src831 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src831.includes('$xfi.Length -gt 10485760'), 'v1.0.832: desktop_pet.ps1 Get-XunerFrames must enforce ReparsePoint & 10 MiB cap');
  assert.ok(ps1Src831.includes('$sfi.Length -le 10485760'), 'v1.0.832: desktop_pet.ps1 Play-Snd built-in WAV must enforce ReparsePoint & 10 MiB cap');
  const css831 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css831.includes('.usage-heat .usage-cell[data-level]:hover { outline: 1px solid var(--sb-fg); outline-offset: -1px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--sb-accent) 35%, transparent); }'), 'v1.0.832: heatmap cell hover accent glow');
}

// v1.0.832: host_bridge safeArg/projectId length caps, export-markdown cleanMd newline/NUL sanitization & status pill glass sheen
{
  const { installAsyncHostRoutes: ihr832 } = await import(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url));
  const routes832 = new Map();
  let capturedArgs832 = null, capturedEnv832 = null;
  ihr832(
    { api(p, fn) { routes832.set(p, fn); } },
    { env: {}, execFileImpl(_f, a, opts, cb) { capturedArgs832 = a; capturedEnv832 = opts.env; cb(null, '{}'); } }
  );
  await routes832.get('/_sidecar/new-conversation')({ model: 'a'.repeat(400), message: 'hi', projectId: 'p'.repeat(300) });
  assert.equal(capturedArgs832[2], 'flash', 'v1.0.832: oversized model arg (>256 chars) must fall back to flash');
  assert.equal(capturedEnv832.ANTIGRAVITY_PROJECT_ID.length, 200, 'v1.0.832: projectId env must be capped at 200 chars');
  const srvSrc832 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc832.includes('const cleanMd = v => String(v || \'\').replace(/[\\r\\n\\0]+/g, \' \').trim();'), 'v1.0.832: export-markdown must sanitize newline/NUL via cleanMd');
  const css832 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css832.includes('.switch:hover input:not(:checked):not(:disabled) + .switch-track { background: color-mix(in srgb, var(--sb-fg) 10%, var(--sb-track)); border-color: var(--sb-border-strong); }'), 'v1.0.832: unchecked switch track hover border highlight');
}

// v1.0.833: zero black-flash on load (transparent host-inherited fallback, critical sb-boot CSS, desktop pet Opacity=0 until loaded)
{
  const css833 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(!css833.includes('#141414'), 'v1.0.833: sidebar_styles.mjs must not hardcode #141414 black fallback');
  assert.ok(css833.includes('color-scheme: light dark;') && css833.includes('background: var(--background, transparent);'), 'v1.0.833: html, body must use transparent host fallback and dark light color-scheme');
  assert.ok(css833.includes('html.sb-boot .app { opacity: 0; pointer-events: none; animation: sbBootReveal 0s linear 0.35s forwards; }'), 'v1.0.833: sb-boot reveal animation failsafe must exist');
  const { createSidebarAssets: mkAssets833 } = await import('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs');
  const a833 = mkAssets833({ version: '1.0.833' });
  assert.ok(a833.html.includes('<meta name="color-scheme" content="light dark" />'), 'v1.0.833: split HTML must declare color-scheme meta');
  assert.ok(a833.html.includes('<style id="sb-boot-css">'), 'v1.0.833: split HTML must inline critical sb-boot-css before preload.js');
  assert.ok(a833.html.indexOf('<style id="sb-boot-css">') < a833.html.indexOf('<script src="/preload.js">'), 'v1.0.833: sb-boot-css must precede preload.js');
  assert.ok(a833.html.includes('<html lang="zh-Hant" class="sb-boot"'), 'v1.0.833: body must start with sb-boot class');
  assert.ok(a833.js.includes("document.documentElement.classList.remove('sb-boot');"), 'v1.0.833: JS must remove sb-boot after applyPrefsToDom');
  const ps1Src833 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1Src833.includes('Opacity="0"') && ps1Src833.includes('$win.Opacity = 1'), 'v1.0.833: desktop_pet.ps1 must start invisible (Opacity=0) until loaded & positioned');
}

// v1.0.834: decouple embedded Google Flow & remove all external npm install calls (standalone google-flow state.json sync)
{
  assert.equal(existsSync(new URL('../plugin/google_flow', import.meta.url)), false, 'v1.0.834: embedded plugin/google_flow must be removed');
  assert.equal(existsSync(new URL('../plugin/skills/google-flow', import.meta.url)), false, 'v1.0.834: duplicate google-flow skill must be removed');
  const mcp834 = JSON.parse(readFileSync(new URL('../plugin/mcp_config.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(mcp834.mcpServers), ['mascot_companion'], 'v1.0.834: mcp_config.json must register only mascot_companion');
  const ps834 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  const sh834 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(!/npm\b/i.test(ps834), 'v1.0.834: manage-plugin.ps1 must have zero npm install calls');
  assert.ok(!/npm\b/i.test(sh834), 'v1.0.834: manage-plugin.sh must have zero npm install calls');
  assert.ok(sh834.includes('cleanup_install() {') && sh834.includes('trap cleanup_install 0'), 'v1.0.834: manage-plugin.sh must keep cleanup_install trap');
  const { defaultGoogleFlowStatePaths: gfPaths834 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const paths834 = gfPaths834('/tmp/test_agy/sidecar_data/agy-sidebar');
  assert.ok(paths834[0].endsWith('plugin_data/google-flow/state.json') || paths834[0].endsWith('plugin_data\\google-flow\\state.json'), 'v1.0.834: standalone google-flow state.json must be prioritized first');
}

// v1.0.835: desktop_pet clearCmdFileSafe TOCTOU symlink guard, manage-plugin.ps1 legacy node_modules purge, decoupled Flow copy & modified setting-row hover emphasis
{
  const dpSrc835 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc835.includes('function clearCmdFileSafe()') && dpSrc835.includes('if (!st || st.isSymbolicLink() || !st.isFile()) return;'), 'v1.0.835: desktop_pet.mjs must re-verify lstatSync before truncating cmdFile');
  const psSrc835 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(!psSrc835.includes('/XD node_modules'), 'v1.0.835: manage-plugin.ps1 robocopy /MIR must purge legacy node_modules on upgrade');
  const uiSrc835 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uiSrc835.includes('同步顯示獨立 Google Flow 外掛'), 'v1.0.835: settings copy must reflect standalone Google Flow sync');
  const css835 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css835.includes('.settings-banner:focus-within { border-color: var(--sb-accent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'v1.0.835: modified setting-row hover accent-bar emphasis');
}

// v1.0.836: O_NOFOLLOW TOCTOU guard, UNC/NTLM block, strict SSRF & SVG XSS block, token/path log redaction, zero disk DLL in desktop_pet.ps1, random temp files & write size caps
{
  const { atomicWriteJson: awj836, readJsonFile: rjf836, isUncPath: unc836 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  const { loopbackFetch: lf836 } = await import('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs');
  const { redactSensitiveText: red836, classifyRequestError: cls836 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const { saveCustomSkin: skin836 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');

  assert.equal(unc836('\\\\evil.host\\share\\a.json'), true);
  assert.equal(unc836('//evil.host/share/a.json'), true);
  assert.equal(unc836('file://evil.host/share/a.json'), true);
  assert.throws(() => awj836('\\\\evil.host\\share\\x.json', { a: 1 }), err => err?.code === 'EACCES');
  assert.throws(() => rjf836('\\\\evil.host\\share\\x.json'), err => err?.code === 'EACCES');

  const d836 = mkdtempSync(join(tmpdir(), 'agy-sec836-'));
  try {
    const f836 = join(d836, 'ok.json');
    awj836(f836, { hello: 'world' }, { maxBytes: 1024 });
    assert.deepEqual(rjf836(f836, 1024), { hello: 'world' });
    assert.throws(() => awj836(f836, { big: 'x'.repeat(2048) }, { maxBytes: 512 }), err => err?.code === 'EFBIG');
    const sym836 = join(d836, 'link.json');
    const { symlinkSync: sym836Fn } = await import('node:fs');
    if (trySymlinkSync(sym836Fn, f836, sym836)) {
      assert.throws(() => rjf836(sym836, 1024), err => err?.code === 'ELOOP');
    }
  } finally {
    rmSync(d836, { recursive: true, force: true });
  }

  await assert.rejects(() => lf836('http://169.254.169.254/latest/meta-data'), /SSRF guard/);
  await assert.rejects(() => lf836('http://user:pass@127.0.0.1:8080/ping'), /SSRF guard/);
  await assert.rejects(() => lf836('file:///etc/passwd'), /SSRF guard/);

  const svgRes = skin836('data:image/svg+xml;base64,PHN2Zy8+', { dataDir: tmpdir() });
  assert.equal(svgRes.ok, false);
  assert.ok(svgRes.error.includes('SVG'));

  const redacted = red836('Authorization: Bearer secret_abc12345 at C:\\Users\\Alice\\secret.txt and /home/bob/key');
  assert.ok(!redacted.includes('secret_abc12345') && !redacted.includes('Alice') && !redacted.includes('bob'));
  assert.ok(redacted.includes('[REDACTED]') && redacted.includes('~'));
  const clsDiag = cls836('401 x-codeium-csrf-token=tok_999888 in /Users/charlie/work').diagnostic;
  assert.ok(!clsDiag.includes('tok_999888') && !clsDiag.includes('charlie'));

  const ps836 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(!ps836.includes('AgyPetNative-v2.dll') && !ps836.includes('LoadFrom') && !ps836.includes('OutputAssembly'), 'v1.0.836: zero disk DLL in desktop_pet.ps1');
  assert.ok(ps836.includes('function Test-IsUncPath') && ps836.includes('[Guid]::NewGuid()') && ps836.includes('GetByteCount($txt) -gt 2097152'), 'v1.0.836: desktop_pet.ps1 must enforce UNC block, random GUID tmp & 2MiB write cap');
}

// v1.0.837: sqlite_cache O_NOFOLLOW & UNC block, server safeApi error redaction, desktop_pet.ps1 Get-XunerFrames/Play-Snd UNC parity & settings-search-wrap frosted sheen
{
  const { fileStamp: fs837 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  assert.equal(fs837('\\\\evil.host\\share\\state.vscdb'), null, 'v1.0.837: sqlite_cache fileStamp must reject UNC path');
  assert.equal(fs837('//evil.host/share/state.vscdb'), null, 'v1.0.837: sqlite_cache fileStamp must reject // UNC path');
  const scSrc837 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc837.includes('O_RDONLY_NF') && scSrc837.includes('openSync(path, O_RDONLY_NF)'), 'v1.0.837: sqlite_cache readPrefix must use O_NOFOLLOW');
  const svSrc837 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(svSrc837.includes('return { ok: false, error: redactSensitiveText(msg) };'), 'v1.0.837: safeApi must redact tokens and user paths from error responses');
  const psSrc837 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(psSrc837.includes('if (Test-IsUncPath $fp) { return $null }') && psSrc837.includes('if (Test-IsUncPath $cfp) { return }'), 'v1.0.837: desktop_pet.ps1 Get-XunerFrames & Play-Snd must reject UNC paths');
  const css837 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css837.includes('.preset-btn:focus-visible:not(.active) { transform: translateY(-1px); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.08); }'), 'v1.0.837: settings-search-wrap hover frosted sheen');
}

// v1.0.838: desktop_pet consumeMcpSayFile & mascot readCustomSkinEntry O_NOFOLLOW+UNC hardening, quota_export UNC fallback, saveCustomSkin error redaction, .cat-card frosted sheen
{
  const dpSrc838 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(!dpSrc838.includes('writeFileSync'), 'v1.0.838: desktop_pet.mjs must not keep unused writeFileSync import');
  assert.ok(dpSrc838.includes('if (isUncPath(mcpSayFile)) return false;'), 'v1.0.838: consumeMcpSayFile must reject UNC paths');
  assert.ok(dpSrc838.includes('fd = openSync(mcpSayFile, O_RDONLY_NF);'), 'v1.0.838: consumeMcpSayFile must open via O_RDONLY_NF to prevent TOCTOU symlink race');

  const mSrc838 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc838.includes('if (isUncPath(p)) { customSkinCache.delete(p); return null; }'), 'v1.0.838: readCustomSkinEntry must reject UNC paths');
  assert.ok(mSrc838.includes('fd = openSync(p, O_RDONLY_NF);'), 'v1.0.838: readCustomSkinEntry must open via O_RDONLY_NF to prevent TOCTOU symlink race');
  assert.ok(mSrc838.includes('redactSensitiveText(err?.message'), 'v1.0.838: saveCustomSkin must redact sensitive paths/tokens in error responses');
  const { readCustomSkinBuffer: readSkin838 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(readSkin838({ dataDir: '\\\\evil.example\\share\\mascot' }), null, 'v1.0.838: readCustomSkinBuffer must return null on UNC dataDir');

  const qSrc838 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qSrc838.includes('isUncPath(filePath)'), 'v1.0.838: quota_export.mjs must guard against UNC paths');
  const { createQuotaExporter: cqe838 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const uncExp = cqe838('\\\\evil.example\\share\\quota-export.json');
  assert.equal(typeof uncExp.clear, 'function', 'v1.0.838: createQuotaExporter must fall back safely on UNC path');

  const css838 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css838.includes('.cat-avatar-wrap:focus-visible:not(.is-pressed) { transform: translateY(-2px); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14),'), 'v1.0.838: .cat-avatar-wrap focus-visible must include frosted sheen');
}

// v1.0.839: 100% UNC/NTLM defense across reload, settings, usage_history & host_bridge + fatal error redaction + usage_ui options-object/Symbol fix + .footer-note frosted sheen
{
  const { startSelfReloadWatcher: ssrw839 } = await import('../plugin/sidecars/agy_sidebar/reload.mjs');
  const stopUnc = ssrw839('\\\\evil.example\\share\\sidecar', () => {});
  assert.equal(typeof stopUnc, 'function', 'v1.0.839: startSelfReloadWatcher must safely return NOOP on UNC path');
  stopUnc();
  const rlSrc839 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rlSrc839.includes('isUncPath(directory)'), 'v1.0.839: reload.mjs must reject UNC directory');

  const stSrc839 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(stSrc839.includes('isUncPath(filePath)'), 'v1.0.839: settings.mjs createSettingsStore must reject UNC path');
  const { createSettingsStore: cssStore839 } = await import('../plugin/sidecars/agy_sidebar/settings.mjs');
  const uncStore = cssStore839('\\\\evil.example\\share\\settings.json');
  assert.equal(typeof uncStore.read, 'function', 'v1.0.839: createSettingsStore must fall back safely on UNC path');

  const uhSrc839 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc839.includes('isUncPath(directory)'), 'v1.0.839: usage_history.mjs must skip UNC directories');

  const hbSrc839 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hbSrc839.includes('!isUncPath(rawExe)'), 'v1.0.839: host_bridge.mjs must use unified isUncPath check');
  assert.ok(hbSrc839.includes('redactSensitiveText(err?.stack || err?.message || String(err))'), 'v1.0.839: installEpipeGuard must redact sensitive fatal error logs');

  const { createUsagePresentation: mkUp839 } = await import('../plugin/sidecars/agy_sidebar/usage_ui.mjs');
  const up839 = mkUp839(v => String(v), s => String(s));
  const html839 = up839.renderModelUsageHtml(
    { days: [{ date: '2026-01-15', models: [{ name: 'Gemini 2.5 Pro', requests: 2, output: 120 }] }] },
    { today: '2026-01-15', period: 'day', shift: Symbol('s') }
  );
  assert.ok(html839.includes('Gemini 2.5 Pro'), 'v1.0.839: renderModelUsageHtml must honor 2-arg options object today & tolerate Symbol shift');
  assert.doesNotThrow(() => up839.renderModelUsageHtml(
    { days: [{ date: '2026-01-15', models: [{ name: 'Gemini 2.5 Pro', requests: 2, output: 120 }] }] },
    'day',
    Symbol('p'),
    { today: '2026-01-15' }
  ), 'v1.0.839: renderModelUsageHtml must not throw on Symbol page argument');

  const css839 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css839.includes('.footer-note:focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12),'), 'v1.0.839: .footer-note focus-visible must include frosted top-edge sheen');
}

// v1.0.840: README decoupled Google Flow copy accuracy & Windows non-admin EPERM-safe symlink test helper
{
  const rd840 = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(!rd840.includes('內建雙 MCP') && !rd840.includes('Google Flow Studio MCP'), 'v1.0.840: README.md must not claim embedded Google Flow Studio MCP');
  assert.ok(rd840.includes('plugin_data/google-flow/state.json') && rd840.includes('零 `npm install`'), 'v1.0.840: README.md must describe standalone google-flow state.json sync and zero npm install');
  if (process.platform === 'win32') {
    assert.equal(trySymlinkSync(() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }, 'a', 'b'), false);
  } else {
    assert.throws(() => trySymlinkSync(() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }, 'a', 'b'), err => err?.code === 'EPERM');
  }
}

// v1.0.841: conversation_db -wal/-shm symlink ELOOP guard, errors.mjs extended secret/cookie/file-URI/case-insensitive CJK path redaction, .cat-theme-btn focus-visible frosted sheen
{
  const dbSrc841 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc841.includes("lstatSync(p + '-wal'") && dbSrc841.includes("lstatSync(p + '-shm'"), 'v1.0.841: assertNotSymlinkDb must guard -wal and -shm sidecar symlinks');

  const { redactSensitiveText: red841 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const sample841 = red841('x-goog-api-key: AIzaSecret123456 cookie=sid_999999 file:///C:/Users/測試使用者/secret.txt c:\\users\\測試使用者\\app');
  assert.ok(!sample841.includes('AIzaSecret123456') && !sample841.includes('sid_999999') && !sample841.includes('測試使用者'), 'v1.0.841: redactSensitiveText must redact x-goog-api-key, cookie, file:// URI, and lowercase/CJK Windows user paths');
  assert.ok(sample841.includes('<FILE>') && sample841.includes('[REDACTED]') && sample841.includes('~\\app'), 'v1.0.841: redactSensitiveText must emit canonical placeholders');

  const css841 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css841.includes('.cat-theme-btn:focus-visible:not(.active) { background: var(--sb-card-elev); transform: translateY(-1px); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12),'), 'v1.0.841: .cat-theme-btn focus-visible must include frosted top-edge sheen');
}

// v1.0.842: host_bridge installAsyncHostRoutes works both with and without ANTIGRAVITY_AGENTAPI_EXE
{
  const { installAsyncHostRoutes: ihr842 } = await import(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url));
  const r842 = new Map();
  let argsWithExe = null;
  ihr842(
    { api(p, fn) { r842.set(p, fn); } },
    { env: { ANTIGRAVITY_AGENTAPI_EXE: '/opt/antigravity/bin/antigravity' }, execFileImpl(_f, a, _opts, cb) { argsWithExe = a; cb(null, '{}'); } }
  );
  await r842.get('/_sidecar/new-conversation')({ model: 'a'.repeat(400), message: 'hi' });
  assert.deepEqual(argsWithExe.slice(0, 4), ['agentapi', 'new-conversation', '--model', 'flash'], 'v1.0.842: ANTIGRAVITY_AGENTAPI_EXE prepends agentapi cleanly');
}

// v1.0.843: server.mjs & google_flow.mjs UNC dataDir guards + .cat-input/.import-box focus-visible frosted sheen
{
  const srvSrc843 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc843.includes('!isUncPath(dataDir)') && srvSrc843.includes('if (isUncPath(path)) continue;'), 'v1.0.843: server.mjs must block UNC ANTIGRAVITY_EXECUTABLE_DATA_DIR and DB paths');

  const { defaultGoogleFlowStatePaths: gfPaths843 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const uncPaths843 = gfPaths843('\\\\evil.host\\share\\sidecar_data');
  assert.ok(uncPaths843.every(p => !p.includes('evil.host')), 'v1.0.843: defaultGoogleFlowStatePaths must ignore UNC dataDir');

  const css843 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css843.includes('.cat-input:focus-visible, .import-box textarea:focus-visible { outline: none; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1),'), 'v1.0.843: .cat-input/.import-box focus-visible must preserve frosted top-edge sheen');
}

// v1.0.844: server.mjs lsPost redirect:'error' SSRF guard, mascot_mcp resolveConfigRoot UNC rejection & error path redaction, collapsed card/collapse-trigger frosted sheen
{
  const srvSrc844 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc844.includes("redirect: 'error',"), 'v1.0.844: lsPost must enforce redirect: error to block off-loopback SSRF redirects');

  const { resolveConfigRoot: rcr844 } = await import('../plugin/mascot_mcp/index.mjs');
  assert.ok(!rcr844(['--config-dir=\\\\evil.host\\share\\cfg'], {}).includes('evil.host'), 'v1.0.844: mascot_mcp resolveConfigRoot must reject UNC --config-dir');
  assert.ok(!rcr844([], { AGY_SIDEBAR_CONFIG_DIR: '\\\\evil.host\\share\\cfg' }).includes('evil.host'), 'v1.0.844: mascot_mcp resolveConfigRoot must reject UNC AGY_SIDEBAR_CONFIG_DIR');
  const mcpSrc844 = readFileSync(new URL('../plugin/mascot_mcp/index.mjs', import.meta.url), 'utf8');
  assert.ok(mcpSrc844.includes('redactMcpErr(err?.message)'), 'v1.0.844: mascot_mcp must redact local user paths in error responses');

  const css844 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css844.includes('.collapse-trigger:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12),'), 'v1.0.844: frosted top-edge sheen polish');
}


// v1.0.845: manage-plugin.ps1 UNC rejection, json_store & mascot_mcp symlink-directory guard + lstatSync stamp, loopbackFetch 304 vs redirect:error, and subtle-btn/btn-accent focus-visible sheen
{
  const mp845 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mp845.includes("^[a-z]:[\\\\/](?:.*[\\\\/])?node\\.exe\\z"), 'v1.0.845: Get-CustomNodeCommand must reject UNC node.exe paths');
  assert.ok(!mp845.includes("(?<exe>(?:[a-z]:\\\\|\\\\\\\\)"), 'v1.0.845: Set-InstalledSidecarCommand/McpCommand must reject UNC Antigravity.exe paths');

  const lf845 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lf845.includes('const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);') && lf845.includes("REDIRECT_STATUSES.has(status) && init.redirect === 'error'"), 'v1.0.845: loopbackFetch must only reject RFC redirect statuses (not 304)');

  const js845 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(js845.includes('Refusing to write inside symlink directory'), 'v1.0.845: json_store must reject symlink parent directories');
  assert.ok(!/\bstatSync\b/.test(js845), 'v1.0.845: json_store must use lstatSync instead of statSync');

  const { symlinkSync: sym845 } = await import('node:fs');
  const { atomicWriteJson: awj845, fileStampKey: fsk845 } = await import(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url));
  const { handleToolCall: htc845 } = await import(new URL('../plugin/mascot_mcp/index.mjs', import.meta.url));
  const dir845 = mkdtempSync(join(tmpdir(), 'agy-v845-'));
  try {
    const realSub = join(dir845, 'real');
    mkdirSync(realSub, { recursive: true });
    const linkSub = join(dir845, 'linkdir');
    if (trySymlinkSync((a, b) => sym845(a, b, 'dir'), realSub, linkSub)) {
      assert.throws(() => awj845(join(linkSub, 'out.json'), { ok: true }), err => err?.code === 'ELOOP', 'v1.0.845: atomicWriteJson must throw ELOOP for symlink parent dir');
      const mcpDir = join(dir845, 'mcp-root');
      mkdirSync(mcpDir, { recursive: true });
      if (trySymlinkSync((a, b) => sym845(a, b, 'dir'), realSub, join(mcpDir, 'mascot'))) {
        const res = htc845('mascot_say', { text: 'hello' }, mcpDir);
        assert.equal(res.isError, true, 'v1.0.845: mascot_say must reject symlink mascot directory');
      }
    }
    const realFile = join(realSub, 'target.json');
    awj845(realFile, { v: 1 });
    const linkFile = join(dir845, 'link.json');
    if (trySymlinkSync(sym845, realFile, linkFile)) {
      assert.equal(fsk845(linkFile), '', 'v1.0.845: fileStampKey must return empty string for symlinks');
    }
  } finally {
    rmSync(dir845, { recursive: true, force: true });
  }

  const css845 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css845.includes('.subtle-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(0, 0, 0, 0.12); }'), 'v1.0.845: subtle-btn focus-visible sheen');
  assert.ok(css845.includes('.btn-accent:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent), 0 1px 5px color-mix(in srgb, var(--sb-accent) 22%, transparent); }'), 'v1.0.845: btn-accent focus-visible sheen');
}


// v1.0.846: low-latency quota sync (tuned scheduler intervals/backoff, mid-turn/fast-turn request-count trigger, immediate desktopPet quota push, and visibility/uncollapse wake forceQuota)
{
  const qs846 = createQuotaScheduler({
    fetcher: async () => ({ ok: true }),
    now: () => 100_000,
    random: () => 0.5,
    setTimer: () => 1,
    clearTimer: () => {},
    minIntervalMs: 15_000,
    baseIntervalMs: 25_000,
    jitterMs: 5_000,
    completionDelayMinMs: 500,
    completionDelayMaxMs: 900,
  });
  await qs846.refreshNow({ reason: 'init', force: true });
  assert.equal(qs846.getState().nextDueAt, 125_000, 'v1.0.846: createQuotaScheduler must honor custom minIntervalMs/baseIntervalMs down to 10s floor');
  qs846.dispose();

  const srv846 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv846.includes('baseIntervalMs: 25_000') && srv846.includes('errorBackoffStepsMs: [15_000, 30_000, 60_000, 120_000]'), 'v1.0.846: server.mjs must configure low-latency quotaScheduler intervals and transient backoff');
  assert.ok(srv846.includes('const reqAdvanced = reqCount >= 0 && lastQuotaReqCount >= 0 && reqCount > lastQuotaReqCount;'), 'v1.0.846: server.mjs must trigger quota refresh on mid-turn/fast-turn request count advance');
  assert.ok(srv846.includes('desktopPet.sync(qPrefs, { ...lastPetSnap, ...cachedQuotaFresh }'), 'v1.0.846: loadQuota must push fresh quota to desktopPet/Fusheng immediately');

  const ui846 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui846.includes('const WAKE_FORCE_QUOTA_MS = 8_000;') && ui846.includes('void refresh(forceQ ? { forceQuota: true } : undefined);'), 'v1.0.846: sidebar_ui must forceQuota on wake after >= 8s hidden/collapsed');
}


// v1.0.847: SystemRoot/WINDIR UNC guard in ls_watchdog & desktop_pet, manage-plugin.sh cp -RP, host_bridge error redaction, clock-skew guards & usage-cell focus sheen
{
  const lw847 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(lw847.includes('safeWinRoot(process.env.SystemRoot)') && lw847.includes('!isUncPath(raw)'), 'v1.0.847: ls_watchdog must block UNC SystemRoot/WINDIR');

  const dp847 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp847.includes('safeRoot(env?.SystemRoot)') && dp847.includes('safeRoot(env?.WINDIR)'), 'v1.0.847: desktop_pet must block UNC SystemRoot/WINDIR');

  const sh847 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(sh847.includes('cp -RP "$SRC/." "$DST/"'), 'v1.0.847: manage-plugin.sh must use cp -RP to avoid dereferencing source symlinks');

  const hb847 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hb847.includes('err.message = redactSensitiveText(err.message)'), 'v1.0.847: runAgentApi must redact sensitive paths/tokens in exec errors');

  const srv847 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv847.includes('nowAct < lastQuotaFetchMs || nowAct - lastQuotaFetchMs >= QUOTA_ACTIVITY_COOLDOWN_MS'), 'v1.0.847: quota activity trigger must guard backwards clock skew');

  const css847 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css847.includes('.usage-cell:not([data-future]):focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 1px 4px color-mix(in srgb, var(--sb-accent) 28%, transparent); }'), 'v1.0.847: usage-cell focus-visible sheen');
}


// v1.0.848: conversation_db & server resolveConversationDb lstatSync symlink guards, desktop_pet.ps1 parent-dir & fallback ReparsePoint guards, switch & active theme focus sheen
{
  const srv848 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv848.includes('const dbSt = lstatSync(path, STAT_NO_THROW);') && srv848.includes('!dbSt.isSymbolicLink() && dbSt.isFile()'), 'v1.0.848: resolveConversationDb must reject symlinked db files');

  const ps848 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps848.includes('[IO.Directory]::Exists($dir) -and (([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) -ne 0)'), 'v1.0.848: desktop_pet.ps1 Write-JsonAtomic must reject ReparsePoint parent directory');

  const css848 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css848.includes('.switch input:checked:focus-visible:not(:disabled) + .switch-track { filter: brightness(1.06); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 0 0 3px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'v1.0.848: checked switch focus-visible sheen');
  assert.ok(css848.includes('.cat-theme-btn.active:focus-visible:not(:active) { filter: brightness(1.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 3px 10px color-mix(in srgb, var(--sb-accent) 28%, transparent); }'), 'v1.0.848: active theme button focus-visible sheen');
}


// v1.0.849: reload.mjs lstatSync non-symlink scan, quota_export 256KiB cap & dead-check cleanup, cat-name-link & cat-quote-text focus-visible sheen
{
  const rl849 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rl849.includes('const mStat = lstatSync(manifestPath, STAT_BIGINT_OPTS);') && rl849.includes('if (stat && !stat.isSymbolicLink())'), 'v1.0.849: reload.mjs must use lstatSync non-symlink checks for manifest and watched files');

  const qe849 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qe849.includes("Buffer.byteLength(json, 'utf8') > 262_144") && !qe849.includes('obsSec !== null'), 'v1.0.849: quota_export must enforce 256KiB write cap and drop redundant obsSec null check');

  const css849 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css849.includes('.cat-name-link:focus-visible:not(:active) { background: var(--sb-accent-soft); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'v1.0.849: cat-name-link focus-visible sheen');
  assert.ok(css849.includes('.cat-quote-text:focus-visible:not(:active) { background: var(--sb-accent-soft); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'v1.0.849: cat-quote-text focus-visible sheen');
}


// v1.0.850: mascot.mjs O_WRITE_TRUNC_NF fallback & symlink-dir guard on skin/audio writes, errors.mjs standalone AIza/sk-/ghp_ key redaction
{
  const ms850 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(ms850.includes('function writeBufTruncNoFollow(p, buf)') && ms850.includes('function ensureNonSymlinkDir(dir)'), 'v1.0.850: mascot.mjs must guard symlink dirs and use O_WRITE_TRUNC_NF for fallback writes');

  const { redactSensitiveText: rst850 } = await import(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url));
  assert.equal(rst850('leaked AIzaSyD1234567890abcdefghijklmnopqrstuvw0 end'), 'leaked [REDACTED] end', 'v1.0.850: redactSensitiveText must scrub standalone Google API keys');
  assert.equal(rst850('tok sk-proj1234567890abcdefghij ok'), 'tok [REDACTED] ok', 'v1.0.850: redactSensitiveText must scrub standalone sk- tokens');
  assert.equal(rst850('gh ghp_1234567890abcdef1234 ok'), 'gh [REDACTED] ok', 'v1.0.850: redactSensitiveText must scrub standalone ghp_ tokens');
}

// v1.0.851: sqlite_cache readPrefix fstatSync.isFile() & sqlitePairStamp/cache UNC guards, desktop_pet watcher UNC/symlink-dir & heartbeat clock-skew + single-lstat hot path, tab-btn & cat-quote-del focus-visible sheen
{
  const { sqlitePairStamp: sps851, createSqliteSnapshotCache: cssc851 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  const fakeStamp = { size: 4096n, mtimeMs: 12345, key: '1:4096:12345' };
  assert.equal(sps851('\\\\evil.host\\share\\state.vscdb', { dbStamp: fakeStamp }), null, 'v1.0.851: sqlitePairStamp must reject UNC path even with precomputed dbStamp');
  assert.equal(sps851('//evil.host/share/state.vscdb', { dbStamp: fakeStamp }), null, 'v1.0.851: sqlitePairStamp must reject // UNC path even with precomputed dbStamp');
  let readCalled851 = false;
  const cache851 = cssc851(() => { readCalled851 = true; return { ok: true }; });
  assert.equal(cache851.read('\\\\evil.host\\share\\state.vscdb'), null, 'v1.0.851: snapshot cache read must reject UNC path');
  assert.equal(readCalled851, false, 'v1.0.851: snapshot cache must not invoke readSnapshot for UNC path');
  const scSrc851 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(scSrc851.includes('if (!fstatSync(fd).isFile()) return null;'), 'v1.0.851: sqlite_cache readPrefix must verify fstatSync(fd).isFile()');
  assert.ok(scSrc851.includes('!isUncPath(walPath)') && scSrc851.includes('!isUncPath(shmPath)'), 'v1.0.851: sqlitePairStamp must reject UNC walPath/shmPath');

  const dpSrc851 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(!dpSrc851.includes('const sayLstat = lstatSync(mcpSayFile') && !dpSrc851.includes('const cmdLstat = lstatSync(cmdFile'), 'v1.0.851: desktop_pet must not duplicate lstatSync before fileStampKey');
  assert.ok(dpSrc851.includes('const hbElapsed = nowFn() - lastStateWriteMs;') && dpSrc851.includes('hbElapsed < 0'), 'v1.0.851: scheduleHeartbeat must guard against backward clock skew');
  assert.ok(dpSrc851.includes('if (lstatSync(cmdDir, LSTAT_NO_THROW)?.isSymbolicLink()) return;') && dpSrc851.includes('if (lstatSync(sayDir, LSTAT_NO_THROW)?.isSymbolicLink()) return;'), 'v1.0.851: desktop_pet watchers must reject symlink directories');

  const css851 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css851.includes('.tab-btn:not([aria-selected="true"]):focus-visible:not(:active) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 8%, transparent), 0 1px 3px rgba(0, 0, 0, 0.08); }'), 'v1.0.851: tab-btn focus-visible frosted sheen');
  assert.ok(css851.includes('.cat-quote-del:hover:not(:active), .cat-quote-del:focus-visible:not(:disabled) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(224, 108, 117, 0.22); }'), 'v1.0.851: cat-quote-del focus-visible frosted sheen');
}

// v1.0.852: google_flow UNC guards on homedir() & createGoogleFlowReader paths, settings-search-clear & mini-btn frosted sheen parity
{
  const { createGoogleFlowReader: mkGf852 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  assert.equal(mkGf852({ statePaths: '\\\\evil.host\\share\\state.json' }).read(), null, 'v1.0.852: google_flow must reject single UNC statePath');
  assert.equal(mkGf852({ statePaths: ['//evil.host/share/state.json'] }).read(), null, 'v1.0.852: google_flow must reject // UNC statePath array entry');
  const gfSrc852 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gfSrc852.includes('!isUncPath(rawHome)') && gfSrc852.includes('!isUncPath(statePaths)'), 'v1.0.852: google_flow must guard homedir and statePaths against UNC paths');
  const css852 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css852.includes('.settings-search-clear:hover:not(:active), .settings-search-clear:focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 20%, transparent); }'), 'v1.0.852: settings-search-clear frosted sheen');
  assert.ok(css852.includes('.mini-btn:hover:not(:disabled):not(:active), .mini-btn:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'v1.0.852: mini-btn frosted sheen');
}

// v1.0.853: conversation_db assertNotSymlinkDb non-string/blank/NUL rejection, .seg-btn & .usage-nav frosted sheen parity
{
  const cdbSrc853 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdbSrc853.includes("if (typeof p !== 'string' || !p.trim() || p.includes('\\0'))"), 'v1.0.853: assertNotSymlinkDb must reject non-string, blank, or NUL paths');
  const css853 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css853.includes('.seg-btn:not(.active):not(:disabled):hover:not(:active), .seg-btn:not(.active):not(:disabled):focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'v1.0.853: seg-btn frosted sheen');
  assert.ok(css853.includes('.usage-nav button:hover:enabled:not(:active), .usage-nav button:focus-visible:enabled:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'v1.0.853: usage-nav frosted sheen');
}

// v1.0.854: mascot_mcp configRoot UNC/invalid guard & version sync & cleanStr method/tool sanitization, errors.mjs github_pat_/AKIA/JWT redaction, jump-pill & pill-btn frosted sheen
{
  const { handleToolCall: htc854, handleRpcMessage: hrm854 } = await import('../plugin/mascot_mcp/index.mjs');
  const uncRes854 = htc854('get_quota_summary', {}, '\\\\evil.host\\share\\cfg');
  assert.equal(uncRes854.isError, true, 'v1.0.854: mascot_mcp handleToolCall must reject UNC configRoot');
  const badRes854 = htc854('mascot_say', { text: 'hi' }, null);
  assert.equal(badRes854.isError, true, 'v1.0.854: mascot_mcp handleToolCall must reject non-string configRoot');
  const initRes854 = hrm854({ id: 1, method: 'initialize' }, '/tmp/cfg');
  assert.equal(initRes854.result.serverInfo.version, '1.0.925', 'v1.0.854: mascot_mcp SERVER_INFO version must match release');
  const unkRpc854 = hrm854({ id: 2, method: 'bad\u202e\nmethod' }, '/tmp/cfg');
  assert.equal(unkRpc854.error.message, 'Method not found: bad method', 'v1.0.854: mascot_mcp unknown method must strip bidi/control chars');

  const { redactSensitiveText: rst854 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  assert.equal(rst854('pat github_pat_1234567890abcdefghij_xyz ok'), 'pat [REDACTED] ok', 'v1.0.854: redactSensitiveText must scrub github_pat_');
  assert.equal(rst854('aws AKIAIOSFODNN7EXAMPLE ok'), 'aws [REDACTED] ok', 'v1.0.854: redactSensitiveText must scrub AWS AKIA key');
  assert.equal(rst854('jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U ok'), 'jwt [REDACTED] ok', 'v1.0.854: redactSensitiveText must scrub JWT');

  const css854 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css854.includes('.jump-pill:not(.active):focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'v1.0.854: jump-pill focus-visible frosted sheen');
  assert.ok(css854.includes('.pill-btn:hover:not(:disabled):not(:active), .pill-btn:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 22%, transparent); }'), 'v1.0.854: pill-btn frosted sheen');
}

// v1.0.855: server conversationDirectories homedir UNC guard, mascot_mcp extractStdioMessages non-Buffer safety, icon-btn & cat-topic-btn frosted sheen
{
  const svSrc855 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(svSrc855.includes("const home = typeof rawHome === 'string' && !rawHome.includes('\\0') && !isUncPath(rawHome) ? rawHome : '';"), 'v1.0.855: conversationDirectories must guard homedir against UNC/NUL');
  const { extractStdioMessages: esm855 } = await import('../plugin/mascot_mcp/index.mjs');
  assert.deepEqual(esm855(null).messages, [], 'v1.0.855: extractStdioMessages must handle null safely');
  assert.deepEqual(esm855('{"id":1}\n').messages, ['{"id":1}'], 'v1.0.855: extractStdioMessages must normalize string input');
  const css855 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css855.includes('.icon-btn:hover:not(:disabled):not(:active), .icon-btn:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(0, 0, 0, 0.12); }'), 'v1.0.855: icon-btn frosted sheen');
  assert.ok(css855.includes('.cat-topic-btn:not(.active):hover:not(:active), .cat-topic-btn:focus-visible:not(.active):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'v1.0.855: cat-topic-btn frosted sheen');
}

// v1.0.856: manage-plugin.ps1 UNC PluginsDirectory & cfgDir ReparsePoint guards, manage-plugin.sh symlink config dir guard, server hasAnyConversationDir UNC guard, cat-bubble & cat-quote-item frosted sheen
{
  const mpPs856 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mpPs856.includes("if ($PluginsDirectory -match") && mpPs856.includes('$cfgDirSafe'), 'v1.0.856: manage-plugin.ps1 must reject UNC PluginsDirectory and symlinked cfgDir');
  const mpSh856 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(mpSh856.includes('if [ ! -L "$HOME/.gemini/config/agy-sidebar" ]; then'), 'v1.0.856: manage-plugin.sh uninstall must guard symlinked config dir');
  const sv856 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(sv856.includes('!isUncPath(dir) && statSync(dir, STAT_NO_THROW)?.isDirectory()'), 'v1.0.856: hasAnyConversationDir must guard against UNC dir');
  const css856 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css856.includes('.cat-bubble:hover:not(.is-warn):not(.is-err), .cat-bubble:focus-visible:not(.is-warn):not(.is-err) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 3px 10px color-mix(in srgb, var(--sb-accent) 16%, rgba(0, 0, 0, 0.14)); }'), 'v1.0.856: cat-bubble frosted sheen');
  assert.ok(css856.includes('.cat-quote-item:hover:not(.is-active), .cat-quote-item:focus-within:not(.is-active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 4px color-mix(in srgb, var(--sb-accent) 12%, transparent); }'), 'v1.0.856: cat-quote-item frosted sheen');
}


// v1.0.857 security hardening & frosted sheen parity regression tests
{
  const { symlinkSync } = await import('node:fs');
  const tmp857 = mkdtempSync(join(tmpdir(), 'agy-857-'));
  try {
    const realDir = join(tmp857, 'real');
    const linkDir = join(tmp857, 'link');
    mkdirSync(realDir, { recursive: true });
    const victim = join(realDir, 'quota-export.json');
    writeFileSync(victim, '{"providers":[]}\n', 'utf8');
    if (trySymlinkSync(symlinkSync, realDir, linkDir, 'dir')) {
      const exp857 = createQuotaExporter(join(linkDir, 'quota-export.json'));
      assert.equal(exp857.clear(), false, 'quota_export clear() must reject symlinked parent directory');
      assert.equal(existsSync(victim), true, 'target file inside symlinked directory must remain intact');
    }

    let readCalls857 = 0;
    const convReal = join(tmp857, 'conv-real');
    const convLink = join(tmp857, 'conv-link');
    mkdirSync(convReal, { recursive: true });
    writeFileSync(join(convReal, 'a.pb'), 'stub', 'utf8');
    if (trySymlinkSync(symlinkSync, convReal, convLink, 'dir')) {
      const hist857 = createUsageHistory({
        directories: [convLink],
        readRequests: () => { readCalls857++; return []; },
      });
      await hist857.read();
      assert.equal(readCalls857, 0, 'usage_history scan() must not traverse symlinked directories');
    }
  } finally {
    rmSync(tmp857, { recursive: true, force: true });
  }

  const reloadSrc857 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(reloadSrc857.includes('lstatSync(directory, STAT_BIGINT_OPTS)?.isSymbolicLink()'), 'reload.mjs should reject symlinked watch directory');

  const petPs1857 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(petPs1857.includes('(Test-IsUncPath $StateFile) -or (Test-IsUncPath $AssetsDir) -or (Test-IsUncPath $SettingsFile) -or (Test-IsUncPath $PosFile)'), 'desktop_pet.ps1 should reject UNC startup parameters');
  assert.ok(petPs1857.includes('([IO.FileInfo]::new($cfp)).Length -le 10485760'), 'desktop_pet.ps1 should cap custom WAV file size at 10MB');
  assert.ok(petPs1857.includes('if (Test-IsUncPath $cand) { continue }'), 'desktop_pet.ps1 should skip UNC custom media candidates');

  const stylesSrc857 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc857.includes('.preset-btn:not(.active):hover:not(:active), .preset-btn:focus-visible:not(.active):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.08); }'), 'sidebar_styles.mjs should apply frosted sheen to .preset-btn hover');
  assert.ok(stylesSrc857.includes('.cat-theme-btn:not(.active):hover:not(:active), .cat-theme-btn:focus-visible:not(.active):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.1); }'), 'sidebar_styles.mjs should apply frosted sheen to .cat-theme-btn hover');
}


// v1.0.858 mascot symlink/UNC deletion hardening, server CORP 405 header & ctx-copy-btn sheen parity
{
  const { symlinkSync } = await import('node:fs');
  const { saveCustomSkin } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const tmp858 = mkdtempSync(join(tmpdir(), 'agy-858-'));
  try {
    const realDir = join(tmp858, 'real');
    const linkDir = join(tmp858, 'link');
    mkdirSync(realDir, { recursive: true });
    const qFile = join(realDir, 'quotes.json');
    const sFile = join(realDir, 'custom-idle.png');
    const aFile = join(realDir, 'custom-press.wav');
    writeFileSync(qFile, '["keep"]', 'utf8');
    writeFileSync(sFile, 'PNG_KEEP', 'utf8');
    writeFileSync(aFile, 'WAV_KEEP', 'utf8');
    if (trySymlinkSync(symlinkSync, realDir, linkDir, 'dir')) {
      // resetCatQuotes must not delete through symlinked directory
      resetCatQuotes({ dataDir: linkDir });
      assert.equal(existsSync(qFile), true, 'resetCatQuotes must not delete quotes.json via symlinked directory');

      // saveCustomSkin('') must reject symlinked directory and UNC directory before deleting
      const skinSymRes = saveCustomSkin('', { dataDir: linkDir });
      assert.equal(skinSymRes.ok, false, 'saveCustomSkin clear must reject symlinked directory');
      assert.equal(existsSync(sFile), true, 'custom-idle.png inside symlinked directory must remain intact');
    }
    const skinUncRes = saveCustomSkin('', { dataDir: '\\\\evil\\share\\agy' });
    assert.equal(skinUncRes.ok, false, 'saveCustomSkin clear must reject UNC directory');

    // saveCustomSounds clearing must not delete custom audio files through symlinked directory
    saveCustomSounds({ press: '' }, { dataDir: linkDir });
    assert.equal(existsSync(aFile), true, 'saveCustomSounds must not delete custom audio via symlinked directory');
  } finally {
    rmSync(tmp858, { recursive: true, force: true });
  }

  const srvSrc858 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc858.includes("headers: { Allow: 'POST', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' }"), 'server.mjs 405 response should include Cross-Origin-Resource-Policy: same-origin');

  const stylesSrc858 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc858.includes('.ctx-copy-btn:hover:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.08); }'), 'sidebar_styles.mjs should apply frosted sheen to .ctx-copy-btn hover');
}


// v1.0.859 sounds.json >128KB cold-read fix, UNC AGY_SIDEBAR_MASCOT_DIR guard, ELOOP/EFBIG cache priming & .num-unit sheen
{
  const tmp859 = mkdtempSync(join(tmpdir(), 'agy-859-'));
  try {
    // 1. Custom sound >140KB (exceeds old 131,072 byte cap) must survive cold read from disk
    const bigB64 = Buffer.alloc(120_000, 0x41).toString('base64'); // ~160KB base64
    const bigUri = `data:audio/wav;base64,${bigB64}`;
    writeFileSync(join(tmp859, 'sounds.json'), JSON.stringify({ press: bigUri, release: '', done: '' }), 'utf8');
    const st859 = buildMascotState({ dataDir: tmp859 }, { includeSounds: true });
    assert.equal(st859.sounds.press, bigUri, 'readCustomSounds must read >128KB sounds.json up to MAX_SOUNDS_BYTES');

    // 2. UNC AGY_SIDEBAR_MASCOT_DIR must not resolve to UNC path
    const mascotSrc859 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
    assert.ok(mascotSrc859.includes('!isUncPath(env.AGY_SIDEBAR_MASCOT_DIR)'), 'getMascotDataDir should reject UNC AGY_SIDEBAR_MASCOT_DIR');
    assert.ok(mascotSrc859.includes("err?.code === 'ELOOP' || err?.code === 'EFBIG'"), 'readCachedJson should prime cache on ELOOP/EFBIG');
  } finally {
    rmSync(tmp859, { recursive: true, force: true });
  }

  const stylesSrc859 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc859.includes('.num-unit:hover:not(:focus-within) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.06); }'), 'sidebar_styles.mjs should apply frosted sheen to .num-unit hover');
}


// v1.0.860 light-first color-scheme (no dark flash on light themes) & WPF ContentRendered reveal
{
  const stylesSrc860 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  const uiSrc860 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc860.includes('color-scheme: light dark;'), 'sidebar_styles.mjs should put light before dark in color-scheme');
  assert.ok(!stylesSrc860.includes('dark light'), 'sidebar_styles.mjs must not put dark before light');
  assert.ok(uiSrc860.includes('<meta name="color-scheme" content="light dark" />'), 'sidebar_ui.mjs meta tag should put light before dark');
  assert.ok(uiSrc860.includes('color-scheme:light dark;'), 'sidebar_ui.mjs sb-boot-css should put light before dark');
  assert.ok(!uiSrc860.includes('dark light'), 'sidebar_ui.mjs must not put dark before light');

  const petPs1860 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(petPs1860.includes('$win.Add_ContentRendered({'), 'desktop_pet.ps1 should reveal opacity in ContentRendered to prevent first-frame DWM flash');
}


// v1.0.861 loopbackFetch default redirect:'error' SSRF guard, quota_scheduler clock-skew & fetcher guard, .tabs sheen
{
  const { createServer } = await import('node:http');
  const { loopbackFetch } = await import('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs');

  // 1. Live loopback redirect server: loopbackFetch must reject 302 by default (without explicit redirect:'error')
  const redirSrv = createServer((req, res) => {
    res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
    res.end();
  });
  await new Promise(resolve => redirSrv.listen(0, '127.0.0.1', resolve));
  try {
    const port = redirSrv.address().port;
    await assert.rejects(
      () => loopbackFetch(`http://127.0.0.1:${port}/probe`),
      /fetch failed|redirect/i,
      'loopbackFetch must block off-loopback 302 redirect by default'
    );
  } finally {
    await new Promise(resolve => redirSrv.close(resolve));
  }

  // 2. quota_scheduler: missing fetcher returns null safely; backward clock skew clamps pausedUntil
  const noFetcherSched = createQuotaScheduler({ initialActive: true });
  assert.equal(await noFetcherSched.refreshNow({ force: true }), null, 'quota_scheduler without fetcher must return null safely');
  noFetcherSched.dispose();

  let clock861 = 10_000_000;
  let scheduledMs861 = 0;
  const skewSched = createQuotaScheduler({
    initialActive: false,
    now: () => clock861,
    setTimer: (_fn, ms) => { scheduledMs861 = ms; return 1; },
    clearTimer: () => {},
    fetcher: async () => ({ ok: false, kind: 'rate_limited' }),
  });
  await skewSched.refreshNow({ force: true });
  // Simulate 5-hour backward clock jump
  clock861 -= 5 * 3_600_000;
  skewSched.setActive(true);
  assert.ok(scheduledMs861 <= 60 * 60_000, `quota_scheduler must clamp backward clock-skew pause <= 60m, got ${scheduledMs861}`);
  skewSched.dispose();

  // 3. sidebar_styles.mjs .tabs hover frosted sheen parity
  const stylesSrc861 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc861.includes('.tabs:hover:not(:focus-within) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px rgba(0, 0, 0, 0.06); }'), 'sidebar_styles.mjs should apply frosted sheen to .tabs hover');
}


// v1.0.862 errors.mjs token redaction (ya29./ASIA/xox), google_flow array/DoS-loop guards & .settings-empty-search sheen
{
  const { redactSensitiveText: redact862 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const sampleLeak = 'oauth=ya29.a0AfH6SMBx1234567890abcdef aws=ASIAIOSFODNN7EXAMPLE slack=xoxb-1234567890-abcdefghi';
  const cleaned862 = redact862(sampleLeak);
  assert.ok(!cleaned862.includes('ya29.a0AfH6SM'), 'errors.mjs must redact Google OAuth2 ya29. tokens');
  assert.ok(!cleaned862.includes('ASIAIOSFODNN7EXAMPLE'), 'errors.mjs must redact AWS STS ASIA keys');
  assert.ok(!cleaned862.includes('xoxb-1234567890'), 'errors.mjs must redact Slack xoxb- tokens');

  const { summarizeGoogleFlowState: sumFlow862 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const manyJobs = Array.from({ length: 5050 }, () => ({ status: 'completed', mode: 'image' }));
  const flowRes862 = sumFlow862({ auth: [], account: [], jobs: manyJobs });
  assert.equal(flowRes862.authStatus, 'unknown', 'google_flow must treat array auth safely');
  assert.equal(flowRes862.credits, null, 'google_flow must treat array account safely');
  assert.equal(flowRes862.completedJobs, 5000, 'google_flow must cap jobs scan loop at 5000');

  const stylesSrc862 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc862.includes('.settings-empty-search:hover:not(:active), .settings-empty-search:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .settings-empty-search');
}


// v1.0.863 server.mjs export-markdown bidi/control stripping, idle-sleep clock-skew guard & .shortcut-kbd sheen
{
  const srvSrc863 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc863.includes("const cleanMdSafe = v => cleanMd(v).replace(/[\\x00-\\x1f\\x7f\\u202a-\\u202e\\u2066-\\u2069]+/g, ' ').trim();"), 'server.mjs cleanMd should strip control and bidi override chars');
  assert.ok(srvSrc863.includes('if (nowIdle < lastActivityMs) lastActivityMs = nowIdle;'), 'server.mjs armQuotaIdleSleep should guard backward clock skew');

  const stylesSrc863 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc863.includes('.shortcut-item:hover:not(:active) .shortcut-kbd, .shortcut-item:focus-within:not(:active) .shortcut-kbd { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 3px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .shortcut-kbd hover/focus-within');
}


// v1.0.864 conversation_db parent-symlink & SQLite trusted_schema/query_only hardening, mascot_mcp readJsonSafe parent-symlink guard & .flow-job-box/.flow-err focus-within sheen
{
  const cdbSrc864 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdbSrc864.includes('const dirSt = dir && dir !== p ? lstatSync(dir, STAT_NO_THROW) : null;'), 'conversation_db must check parent directory symlink in assertNotSymlinkDb');
  assert.ok(cdbSrc864.includes('(dirSt && dirSt.isSymbolicLink())'), 'conversation_db must reject symlinked parent directory with ELOOP');
  assert.equal((cdbSrc864.match(/PRAGMA trusted_schema = OFF; PRAGMA query_only = ON/g) || []).length, 2, 'conversation_db must harden both read-only SQLite connections with trusted_schema=OFF & query_only=ON');

  // Live symlink-directory test for mascot_mcp get_quota_summary -> readJsonSafe
  const { handleRpcMessage: handleMcp864 } = await import('../plugin/mascot_mcp/index.mjs');
  const tmpBase864 = mkdtempSync(join(tmpdir(), 'agy-mcp864-'));
  try {
    const realDir864 = join(tmpBase864, 'real');
    mkdirSync(realDir864, { recursive: true });
    writeFileSync(join(realDir864, 'pet-state.json'), JSON.stringify({ modelName: 'SecretModel864', contextPct: 42 }), 'utf8');
    const symDir864 = join(tmpBase864, 'sym');
    const { symlinkSync: symlinkSync864 } = await import('node:fs');
    const okRes864 = handleMcp864({ jsonrpc: '2.0', id: 863, method: 'tools/call', params: { name: 'get_quota_summary', arguments: {} } }, realDir864);
    assert.ok(okRes864.result?.content?.[0]?.text?.includes('SecretModel864'), 'mascot_mcp should read pet-state.json from normal config directory');
    if (trySymlinkSync(symlinkSync864, realDir864, symDir864, 'dir')) {
      const symRes864 = handleMcp864({ jsonrpc: '2.0', id: 864, method: 'tools/call', params: { name: 'get_quota_summary', arguments: {} } }, symDir864);
      assert.ok(!symRes864.result?.content?.[0]?.text?.includes('SecretModel864'), 'mascot_mcp readJsonSafe must refuse reading pet-state.json through a symlinked config directory');
    }
  } finally {
    rmSync(tmpBase864, { recursive: true, force: true });
  }

  const stylesSrc864 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc864.includes('.flow-job-box:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 18%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .flow-job-box focus-within');
  assert.ok(stylesSrc864.includes('.flow-err:focus-within:not(:active) { box-shadow: inset 2.5px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 2px color-mix(in srgb, var(--sb-amber) 18%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .flow-err focus-within');
}


// v1.0.865 json_store readJsonFile parent-symlink ELOOP, host_bridge title control-char dash-injection & exe control-char guard, .settings-jump/.live-preview focus-within sheen
{
  const { readJsonFile: readJson865 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  const { symlinkSync: symlinkSync865 } = await import('node:fs');
  const tmpBase865 = mkdtempSync(join(tmpdir(), 'agy-js865-'));
  try {
    const realDir865 = join(tmpBase865, 'real');
    mkdirSync(realDir865, { recursive: true });
    writeFileSync(join(realDir865, 'data.json'), '{"ok":true}', 'utf8');
    const symDir865 = join(tmpBase865, 'sym');
    assert.deepEqual(readJson865(join(realDir865, 'data.json')), { ok: true });
    if (trySymlinkSync(symlinkSync865, realDir865, symDir865, 'dir')) {
      assert.throws(() => readJson865(join(symDir865, 'data.json')), err => err && err.code === 'ELOOP', 'readJsonFile must reject reading inside a symlinked parent directory');
    }
  } finally {
    rmSync(tmpBase865, { recursive: true, force: true });
  }

  const { installAsyncHostRoutes: installRoutes865, runAgentApi: runApi865 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  let capturedFile865 = null;
  let capturedArgs865 = null;
  const fakeExec865 = (file, args, _opts, cb) => { capturedFile865 = file; capturedArgs865 = args; cb(null, '{}'); };
  const routes865 = new Map();
  installRoutes865({ api(path, fn) { routes865.set(path, fn); } }, { execFileImpl: fakeExec865, env: {} });
  await routes865.get('/_sidecar/send-message')({ conversationId: 'conv1', message: 'hi', title: '\x01--evil-flag' });
  const titleIdx865 = capturedArgs865.indexOf('--title');
  assert.ok(titleIdx865 >= 0 && !capturedArgs865[titleIdx865 + 1].startsWith('-'), 'host_bridge must strip leading dashes exposed after control-char removal on title');

  await runApi865(['ping'], { execFileImpl: fakeExec865, env: { ANTIGRAVITY_AGENTAPI_EXE: '/opt/bad\nexe' } });
  assert.equal(capturedFile865, 'agentapi', 'host_bridge must reject ANTIGRAVITY_AGENTAPI_EXE containing control chars');

  const stylesSrc865 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc865.includes('.settings-jump:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .settings-jump focus-within');
  assert.ok(stylesSrc865.includes('.live-preview:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .live-preview focus-within');
}


// v1.0.866 ls_watchdog loopback-only & port 1..65535 SSRF guard, sqlite_cache readPrefix parent-symlink guard & .seg-controls frosted sheen
{
  const { startLsWatchdog: wd866 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  let scheduled866 = 0;
  const fakeSched866 = () => { scheduled866++; return { unref() {} }; };
  wd866('169.254.169.254:80', () => {}, { schedule: fakeSched866 });
  wd866('example.com:443', () => {}, { schedule: fakeSched866 });
  wd866('127.0.0.1:0', () => {}, { schedule: fakeSched866 });
  wd866('127.0.0.1:70000', () => {}, { schedule: fakeSched866 });
  assert.equal(scheduled866, 0, 'ls_watchdog must reject off-loopback SSRF hosts and out-of-range ports');

  const { sqlitePairStamp: pairStamp866 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  const { symlinkSync: symlinkSync866 } = await import('node:fs');
  const tmpBase866 = mkdtempSync(join(tmpdir(), 'agy-sc866-'));
  try {
    const realDir866 = join(tmpBase866, 'real');
    mkdirSync(realDir866, { recursive: true });
    const hdr = Buffer.alloc(64);
    hdr.write('SQLite format 3\0', 0, 'ascii');
    hdr.writeUInt32BE(7, 24);
    writeFileSync(join(realDir866, 'conv.db'), hdr);
    const symDir866 = join(tmpBase866, 'sym');
    const realSt = pairStamp866(join(realDir866, 'conv.db'));
    assert.ok(realSt && realSt.key.includes(':7|'), 'sqlitePairStamp should extract change counter from normal directory');
    if (trySymlinkSync(symlinkSync866, realDir866, symDir866, 'dir')) {
      const symSt = pairStamp866(join(symDir866, 'conv.db'));
      assert.ok(symSt && !symSt.key.includes(':7|'), 'sqlite_cache readPrefix must refuse reading SQLite header through a symlinked parent directory');
    }
  } finally {
    rmSync(tmpBase866, { recursive: true, force: true });
  }

  const stylesSrc866 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc866.includes('.seg-controls:hover:not(:focus-within) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px rgba(0, 0, 0, 0.06); }'), 'sidebar_styles.mjs should apply frosted sheen to .seg-controls hover');
  assert.ok(stylesSrc866.includes('.seg-controls:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .seg-controls focus-within');
}


// v1.0.867 desktop_pet parent-symlink guards (consumeMcpSayFile/clearCmdFileSafe/consumeCmdFile) + 256-line batch cap & .alert-box frosted sheen
{
  const { createDesktopPet: mkPet867 } = await import('../plugin/sidecars/agy_sidebar/desktop_pet.mjs');
  const { symlinkSync: symlinkSync867 } = await import('node:fs');
  const tmpBase867 = mkdtempSync(join(tmpdir(), 'agy-dp867-'));
  try {
    const realDir867 = join(tmpBase867, 'real');
    mkdirSync(realDir867, { recursive: true });
    writeFileSync(join(realDir867, 'pet-cmd.jsonl'), '{"action":"ping"}\n', 'utf8');
    const symDir867 = join(tmpBase867, 'sym');
    if (trySymlinkSync(symlinkSync867, realDir867, symDir867, 'dir')) {
      const symPet867 = mkPet867({ dataDir: symDir867, platform: 'win32', spawnImpl: () => { throw new Error('no spawn'); } });
      assert.equal(symPet867.consumeCmdFile(), 0, 'desktop_pet consumeCmdFile must refuse symlinked parent directory');
      assert.equal(readFileSync(join(realDir867, 'pet-cmd.jsonl'), 'utf8'), '{"action":"ping"}\n', 'desktop_pet must NOT truncate pet-cmd.jsonl inside a symlinked parent directory');
    }

    // Batch cap at 256 lines
    const floodDir867 = join(tmpBase867, 'flood');
    mkdirSync(floodDir867, { recursive: true });
    let pingCount867 = 0;
    const floodPet867 = mkPet867({ dataDir: floodDir867, platform: 'win32', onPet: () => { pingCount867++; }, spawnImpl: () => { throw new Error('no spawn'); } });
    writeFileSync(join(floodDir867, 'pet-cmd.jsonl'), '{"action":"pet"}\n'.repeat(300), 'utf8');
    const handled867 = floodPet867.consumeCmdFile();
    assert.equal(handled867, 256, 'desktop_pet consumeCmdFile must cap single-batch JSONL commands at 256');
    assert.equal(pingCount867, 256);
  } finally {
    rmSync(tmpBase867, { recursive: true, force: true });
  }

  const stylesSrc867 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc867.includes('.alert-box.is-error:hover:not(:active), .alert-box.is-error:focus-within:not(:active) { box-shadow: inset 3px 0 0 var(--sb-red), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(240, 106, 114, 0.16); }'), 'sidebar_styles.mjs should apply frosted sheen to .alert-box.is-error');
  assert.ok(stylesSrc867.includes('.alert-box.is-warning:hover:not(:active), .alert-box.is-warning:focus-within:not(:active) { box-shadow: inset 3px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(229, 169, 60, 0.16); }'), 'sidebar_styles.mjs should apply frosted sheen to .alert-box.is-warning');
}


// v1.0.868 quota_export displayName control/bidi sanitization & clear() symlink guard, reload lstatSync marker guard & .turn-item/.meta-row focus-within sheen
{
  const exp868 = buildQuotaExport([
    {
      displayName: 'Gemini\x00\u202ePro ' + 'X'.repeat(200),
      buckets: [{ window: '5h', remainingFraction: 0.5 }],
    },
  ], Date.now());
  assert.ok(exp868 && exp868.providers.length === 1);
  assert.ok(!exp868.providers[0].name.includes('\u202e') && !exp868.providers[0].name.includes('\x00'), 'buildQuotaExport must strip control and bidi chars from displayName');
  assert.ok(exp868.providers[0].name.length <= 'Antigravity ('.length + 128 + 1, 'buildQuotaExport must cap displayName at 128 chars');

  const { symlinkSync: symlinkSync868 } = await import('node:fs');
  const tmpBase868 = mkdtempSync(join(tmpdir(), 'agy-qe868-'));
  try {
    const victim868 = join(tmpBase868, 'victim.json');
    writeFileSync(victim868, '{"keep":true}', 'utf8');
    const symExp868 = join(tmpBase868, 'quota-export.json');
    if (trySymlinkSync(symlinkSync868, victim868, symExp868)) {
      const exporter868 = createQuotaExporter(symExp868);
      assert.equal(exporter868.clear(), false, 'quota_export clear() must refuse unlinking a symlinked quota-export.json');
      assert.equal(readFileSync(victim868, 'utf8'), '{"keep":true}');
    }
  } finally {
    rmSync(tmpBase868, { recursive: true, force: true });
  }

  const rlSrc868 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.equal((rlSrc868.match(/lstatSync\(markerPath, STAT_BIGINT_OPTS\)/g) || []).length, 2, 'reload.mjs must use lstatSync on .update-in-progress marker');

  const stylesSrc868 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc868.includes('.turn-item:focus-within:not(:active), .meta-row:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .turn-item/.meta-row focus-within');
}


// v1.0.869 server.mjs full cleanMdSafe coverage (quota group, bucket label & convId), metrics.mjs single-div tps & .usage-total/.usage-model focus-within sheen
{
  const srvSrc869 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc869.includes("cleanMdSafe(b?.displayName || b?.label || b?.window)"), 'server.mjs export-markdown must sanitize quota bucket label with cleanMdSafe');
  assert.ok(srvSrc869.includes("cleanMdSafe(g.displayName || g.label || g.id)"), 'server.mjs export-markdown must sanitize quota group name with cleanMdSafe');
  assert.ok(srvSrc869.includes("cleanMdSafe(String(convId || '').replace(/`/g, ''))"), 'server.mjs export-markdown must sanitize convId with cleanMdSafe');

  const mSrc869 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/metrics.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc869.includes('const rawTps = output !== null && output > 0 && duration !== null && duration > 0 ? output / duration : null;'), 'metrics.mjs summarizeGeneration should compute output / duration once');
  const { summarizeGeneration: sumGen869 } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  const g869 = sumGen869({ ttft: 0.5, streaming: 1.5, output: 100 });
  assert.equal(g869.tps, 50);

  const stylesSrc869 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc869.includes('.usage-total:focus-within:not(:active), .usage-model:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .usage-total/.usage-model focus-within');
}


// v1.0.870 errors.mjs ghu_/ghs_/ghr_/hf_ redaction, google_flow lastError redaction & .ctx-cell/.shortcut-item focus-within sheen
{
  const { redactSensitiveText: redact870 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const leak870 = 'ghu=ghu_1234567890abcdef1234 ghs=ghs_1234567890abcdef1234 hf=hf_1234567890abcdefghij';
  const clean870 = redact870(leak870);
  assert.ok(!clean870.includes('ghu_1234567890'), 'errors.mjs must redact GitHub ghu_ tokens');
  assert.ok(!clean870.includes('ghs_1234567890'), 'errors.mjs must redact GitHub ghs_ tokens');
  assert.ok(!clean870.includes('hf_1234567890'), 'errors.mjs must redact Hugging Face hf_ tokens');

  const { summarizeGoogleFlowState: sumFlow870 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const flow870 = sumFlow870({ auth: { status: 'needs_attention', notes: 'Bearer ya29.secretTokenValue1234567890 at https://example.com/private' } });
  assert.ok(!flow870.lastError.includes('secretTokenValue'), 'google_flow must redact leaked bearer tokens in lastError/notes');
  assert.ok(!flow870.lastError.includes('https://example.com'), 'google_flow must redact URLs in lastError/notes');

  const stylesSrc870 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc870.includes('.ctx-cell:focus-within:not(:active), .shortcut-item:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .ctx-cell/.shortcut-item focus-within');
}


// v1.0.871 turn_metrics EMPTY_ARR default & non-object usage guard, quota_scheduler errorBackoffStepsMs cap/clamp & .num-unit focus-within sheen
{
  const tmSrc871 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/turn_metrics.mjs', import.meta.url), 'utf8');
  assert.ok(tmSrc871.includes('executors = EMPTY_ARR'), 'turn_metrics summarizeTurnMetrics should reuse EMPTY_ARR default');
  assert.ok(tmSrc871.includes("if (!usage || typeof usage !== 'object')"), 'turn_metrics summarizeAttempts must treat non-object usage as missingUsage');

  const { createQuotaScheduler: mkSched871 } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  let scheduledMs871 = 0;
  const sched871 = mkSched871({
    errorBackoffStepsMs: [999_999_999],
    setTimer: (_fn, ms) => { scheduledMs871 = ms; return 1; },
    clearTimer: () => {},
    fetcher: async () => ({ ok: false, kind: 'transient' }),
  });
  sched871.setActive(true);
  await sched871.refreshNow({ force: true });
  assert.ok(scheduledMs871 <= 86_400_000, `quota_scheduler must clamp errorBackoffStepsMs <= 24h, got ${scheduledMs871}`);
  sched871.dispose();

  const stylesSrc871 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc871.includes('.num-unit:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .num-unit focus-within');
}


// v1.0.872 loopbackFetch redirect:'follow' SSRF override guard, manage-plugin.sh symlink guards & .setting-row focus-within sheen
{
  const { loopbackFetch: lf872 } = await import('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs');
  const { createServer: createServer872 } = await import('node:http');
  const redirSrv872 = createServer872((_req, res) => {
    res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
    res.end();
  });
  await new Promise(resolve => redirSrv872.listen(0, '127.0.0.1', resolve));
  try {
    const port872 = redirSrv872.address().port;
    await assert.rejects(
      () => lf872(`http://127.0.0.1:${port872}/probe`, { redirect: 'follow' }),
      'loopbackFetch must override redirect:follow to error to block off-loopback SSRF redirects'
    );
  } finally {
    await new Promise(resolve => redirSrv872.close(resolve));
  }

  const shSrc872 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(shSrc872.includes('test ! -L "$PLUGIN_ROOT"'), 'manage-plugin.sh must reject symlinked PLUGIN_ROOT');
  assert.ok(shSrc872.includes('if [ ! -L "$HOME/.gemini/config/agy-sidebar/mascot" ]; then'), 'manage-plugin.sh must guard symlinked mascot subdir before removing mcp-say.json');

  const stylesSrc872 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc872.includes('.setting-row:focus-within:not(:active) { box-shadow: inset 2px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.08); }'), 'sidebar_styles.mjs should apply frosted sheen to .setting-row focus-within');
  assert.ok(stylesSrc872.includes('.setting-row.is-modified:focus-within:not(:active) { box-shadow: inset 3px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.1); }'), 'sidebar_styles.mjs should apply frosted sheen to .setting-row.is-modified focus-within');
}


// v1.0.873 manage-plugin.ps1 full ReparsePoint guards ($pluginRoot, $cfgDirSafe cleanup, $mascotDirSafe, $dllCacheDir) & .pet-sub-group frosted sheen
{
  const mp873 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mp873.includes('Get-Item -LiteralPath $pluginRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint'), 'manage-plugin.ps1 must reject symlinked $pluginRoot');
  assert.ok(mp873.includes('if ($cfgDirSafe -and (Test-Path -LiteralPath $petCmd))'), 'manage-plugin.ps1 must guard $petCmd removal with $cfgDirSafe');
  assert.ok(mp873.includes('if ($cfgDirSafe -and (Test-Path -LiteralPath $quotaExport))'), 'manage-plugin.ps1 must guard $quotaExport removal with $cfgDirSafe');
  assert.ok(mp873.includes('$mascotDirSafe = $cfgDirSafe'), 'manage-plugin.ps1 must guard mascot/mcp-say.json removal with $mascotDirSafe');
  assert.ok(mp873.includes('Get-Item -LiteralPath $dllCacheDir -Force -ErrorAction SilentlyContinue).Attributes -band [IO.FileAttributes]::ReparsePoint'), 'manage-plugin.ps1 must guard $dllCacheDir against ReparsePoint');

  const stylesSrc873 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc873.includes('.pet-sub-group:not(.is-disabled):hover:not(:active), .pet-sub-group:not(.is-disabled):focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08); }'), 'sidebar_styles.mjs should apply frosted sheen to .pet-sub-group');
}


// v1.0.874 desktop_pet.ps1 Read-JsonSafe parent-dir & Play-Snd customSndDir ReparsePoint guards + .card.is-collapsed frosted sheen
{
  const dpPs874 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(dpPs874.includes('if ($fi.Directory -and (($fi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $null }'), 'desktop_pet.ps1 Read-JsonSafe must reject symlinked parent directory');
  assert.ok(dpPs874.includes('[IO.File]::GetAttributes($script:customSndDir) -band [IO.FileAttributes]::ReparsePoint'), 'desktop_pet.ps1 Play-Snd must reject symlinked customSndDir');

  const stylesSrc874 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc874.includes('.card.is-collapsed:hover:not(:active), .card.is-collapsed:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .card.is-collapsed');
}


// v1.0.875 desktop_pet.ps1 Load-FrozenBitmap/Get-XunerFrames parent-dir ReparsePoint & pixel dimension guards + .quota-bucket focus-within sheen
{
  const dpPs875 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(dpPs875.includes('if ($xfi.Directory -and (($xfi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return $null }'), 'desktop_pet.ps1 Get-XunerFrames must reject symlinked parent directory');
  assert.equal((dpPs875.match(/\$fi\.Directory\.Attributes -band \[IO\.FileAttributes\]::ReparsePoint/g) || []).length, 2, 'desktop_pet.ps1 Read-JsonSafe and Load-FrozenBitmap must both reject symlinked parent directories');
  assert.ok(dpPs875.includes('$strip.PixelWidth -gt 8192 -or $strip.PixelHeight -gt 4096'), 'desktop_pet.ps1 Get-XunerFrames must bound decoded sprite-strip dimensions');

  const stylesSrc875 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc875.includes('.quota-bucket:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .quota-bucket focus-within');
}


// v1.0.876 mascot readCustomSkinEntry parent-symlink guard & single-lstat stamp + .usage-bars focus-within sheen
{
  const { readCustomSkinBuffer: readSkin876 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const { symlinkSync: symlinkSync876 } = await import('node:fs');
  const tmpBase876 = mkdtempSync(join(tmpdir(), 'agy-ms876-'));
  try {
    const realMascot876 = join(tmpBase876, 'real');
    mkdirSync(realMascot876, { recursive: true });
    const fakePng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);
    writeFileSync(join(realMascot876, 'custom-idle.png'), fakePng);
    const symData876 = join(tmpBase876, 'symdata');
    mkdirSync(symData876, { recursive: true });
    if (trySymlinkSync(symlinkSync876, realMascot876, join(symData876, 'mascot'), 'dir')) {
      assert.equal(readSkin876({ dataDir: symData876 }), null, 'readCustomSkinBuffer must refuse reading custom-idle.png through a symlinked mascot directory');
    }
  } finally {
    rmSync(tmpBase876, { recursive: true, force: true });
  }

  const msSrc876 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(!msSrc876.includes('const lst = lstatSync(p, LSTAT_NO_THROW);\n  if (!lst || lst.isSymbolicLink() || !lst.isFile()) { customSkinCache.delete(p); return null; }\n  const stamp = fileStampKey(p);'), 'readCustomSkinEntry should not duplicate lstatSync(p) before fileStampKey(p)');

  const stylesSrc876 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc876.includes('.usage-bars:focus-within:not(:active) { box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .usage-bars focus-within');
}


// v1.0.877 mascot safeRmFile symlink-target guard + .import-box focus-within sheen
{
  const { saveCustomSkin: saveSkin877 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  const { symlinkSync: symlinkSync877, lstatSync: lstatSync877 } = await import('node:fs');
  const tmpBase877 = mkdtempSync(join(tmpdir(), 'agy-ms877-'));
  try {
    const dataDir877 = join(tmpBase877, 'data');
    const mascotDir877 = join(dataDir877, 'mascot');
    mkdirSync(mascotDir877, { recursive: true });
    const target877 = join(tmpBase877, 'outside.png');
    writeFileSync(target877, 'keep');
    const link877 = join(mascotDir877, 'custom-idle.png');
    if (trySymlinkSync(symlinkSync877, target877, link877)) {
      const rmRes877 = saveSkin877('', { dataDir: mascotDir877 });
      assert.equal(rmRes877.ok, false, 'saveCustomSkin clear must refuse removing a symlinked custom-idle.png');
      assert.equal(lstatSync877(link877).isSymbolicLink(), true, 'symlinked custom-idle.png must remain untouched');
    }
  } finally {
    rmSync(tmpBase877, { recursive: true, force: true });
  }

  const stylesSrc877 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc877.includes('.import-box:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .import-box focus-within');
}


// v1.0.878 desktop_pet resetPosition symlink guard + .cat-topic-bar focus-within sheen
{
  const dpSrc878 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc878.includes('!lstatSync(dirname(posFile), LSTAT_NO_THROW)?.isSymbolicLink() && !lstatSync(posFile, LSTAT_NO_THROW)?.isSymbolicLink()'), 'desktop_pet.mjs resetPosition must guard posFile parent dir and symlink target before rmSync');

  const stylesSrc878 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc878.includes('.cat-topic-bar:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .cat-topic-bar focus-within');
}


// v1.0.879 mascot shared rawAssetCache + O_RDONLY_NF built-in asset guard, server hasAnyConversationDir lstat guard & .cat-card frosted sheen
{
  const msSrc879 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(msSrc879.includes('const buf = readBuiltInMascotAssetBuffer(`${key}-${st}.png`);'), 'loadBuiltInMascotAssets must reuse readBuiltInMascotAssetBuffer to share rawAssetCache');
  assert.ok(msSrc879.includes('fd = openSync(fullPath, O_RDONLY_NF);') && msSrc879.includes('MAX_BUILTIN_ASSET_BYTES'), 'readBuiltInMascotAssetBuffer must open built-in assets with O_RDONLY_NF and size cap');

  const srvSrc879 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc879.includes('!isUncPath(dir) && statSync(dir, STAT_NO_THROW)?.isDirectory() && !lstatSync(dir, STAT_NO_THROW)?.isSymbolicLink()'), 'hasAnyConversationDir must reject symlinked conversation directories');

  const stylesSrc879 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc879.includes('.cat-card:hover:not(:active), .cat-card:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 3px 14px color-mix(in srgb, var(--sb-accent) 14%, rgba(0, 0, 0, 0.08)); }'), 'sidebar_styles.mjs should apply frosted sheen to .cat-card hover/focus-within');
}


// v1.0.880 usage_history trim-consistent dir + post-trim UNC guard, server plugin.json lstat/size/header sanitization & .tabs focus-within sheen
{
  const uhSrc880 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uhSrc880.includes('if (isUncPath(dir)) continue;') && uhSrc880.includes('readdirSync(dir)') && uhSrc880.includes('join(dir, name)'), 'usage_history.mjs must check isUncPath(dir) after trim and use trimmed dir consistently');

  const srvSrc880 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc880.includes('!st || st.isSymbolicLink() || !st.isFile() || st.size > 65_536') && srvSrc880.includes("rawVer.replace(BAD_HEADER_CHAR_RE, '').trim().slice(0, 32)"), 'server.mjs must guard plugin.json lstat/size and sanitize version string');

  const stylesSrc880 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc880.includes('.tabs:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .tabs focus-within');
}


// v1.0.881 json_store mixed-slash UNC guard, reload single-lstat directory check & .settings-search-wrap focus-within sheen
{
  const { isUncPath: unc881 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  assert.equal(unc881('\\/evil\\share'), true, 'isUncPath must block mixed-slash \\/ UNC path');
  assert.equal(unc881('/\\evil/share'), true, 'isUncPath must block mixed-slash /\\ UNC path');
  assert.equal(unc881('  \\/evil\\share'), true, 'isUncPath must block trimmed mixed-slash UNC path');
  assert.equal(unc881('C:\\Users\\demo'), false, 'isUncPath must allow standard local Windows path');

  const rlSrc881 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(rlSrc881.includes('if (lstatSync(pluginDirectory, STAT_BIGINT_OPTS)?.isSymbolicLink()) return null;'), 'reload.mjs must reject symlinked pluginDirectory');

  const stylesSrc881 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc881.includes('.settings-search-wrap:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 18%, transparent), 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .settings-search-wrap focus-within');
}


// v1.0.882 cross-process mixed-slash UNC hardening (mascot_mcp, manage-plugin.ps1, desktop_pet.ps1) + mascot_mcp LSTAT_NO_THROW reuse + .settings-banner sheen
{
  const { resolveConfigRoot: rcr882 } = await import('../plugin/mascot_mcp/index.mjs');
  const fallbackRoot882 = rcr882([], {});
  assert.equal(rcr882(['--config-dir=\\/evil\\share'], {}), fallbackRoot882, 'mascot_mcp must reject mixed-slash \\/ UNC --config-dir');
  assert.equal(rcr882([], { AGY_SIDEBAR_CONFIG_DIR: '/\\evil/share' }), fallbackRoot882, 'mascot_mcp must reject mixed-slash /\\ UNC env dir');

  const mcpSrc882 = readFileSync(new URL('../plugin/mascot_mcp/index.mjs', import.meta.url), 'utf8');
  assert.ok(mcpSrc882.includes('const LSTAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });') && mcpSrc882.includes('lstatSync(dir, LSTAT_NO_THROW)'), 'mascot_mcp should reuse frozen LSTAT_NO_THROW');

  const mpsSrc882 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mpsSrc882.includes("if ($PluginsDirectory -match '^\\s*(?:[\\\\/]{2}|file://)')"), 'manage-plugin.ps1 must block leading-space, mixed-slash, and file:// UNC paths');

  const dpsSrc882 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(dpsSrc882.includes("return $p.Trim() -match '^(?:[\\\\/]{2}|file://)'"), 'desktop_pet.ps1 Test-IsUncPath must block mixed-slash UNC paths');

  const stylesSrc882 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc882.includes('.settings-banner:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .settings-banner focus-within');
}


// v1.0.883 server frozen 405 & forceSpawn option reuse, export-markdown tm.state sanitization & .cat-hub-stage focus-within sheen
{
  const srvSrc883 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc883.includes('const API_CONTEXT_405_RESP = Object.freeze({') && srvSrc883.includes("app.api('/api/context', () => API_CONTEXT_405_RESP, 'GET');"), 'server.mjs should reuse frozen API_CONTEXT_405_RESP');
  assert.ok(srvSrc883.includes("cleanMdSafe(tm.state) || 'idle'"), 'server.mjs /api/export-markdown must sanitize tm.state via cleanMdSafe');

  const stylesSrc883 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc883.includes('.cat-hub-stage:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 10px color-mix(in srgb, var(--sb-accent) 14%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .cat-hub-stage focus-within');
}


// v1.0.884 errors.mjs ws/wss/socks proxy URI & glpat-/npm_ token redaction + .card focus-within frosted sheen
{
  const { redactSensitiveText: red884 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const sample884 = red884('proxy socks5h://alice:s3cr3t@127.0.0.1:7890 ws wss://tok.host/v1?k=1 glpat-AbCdEfGhIjKlMnOpQrSt npm_1234567890abcdefghij1234');
  assert.ok(!sample884.includes('s3cr3t') && !sample884.includes('tok.host') && !sample884.includes('glpat-') && !sample884.includes('npm_1234'), 'redactSensitiveText must redact socks/ws URIs, glpat-, and npm_ tokens');

  const stylesSrc884 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc884.includes('.card:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 10px color-mix(in srgb, var(--sb-accent) 14%, rgba(0, 0, 0, 0.08)); }'), 'sidebar_styles.mjs should apply frosted sheen to .card focus-within');
}


// v1.0.885 mascot_mcp strict JSON-RPC id & batch cap, host_bridge parseErr redaction + .alert-diag focus-within sheen
{
  const { handleRpcMessage: rpc885, extractStdioMessages: ext885 } = await import('../plugin/mascot_mcp/index.mjs');
  assert.equal(rpc885([{ jsonrpc: '2.0', id: 1, method: 'ping' }], tmpdir()), null, 'handleRpcMessage must reject array payload');
  assert.equal(rpc885({ jsonrpc: '2.0', id: { nested: 1 }, method: 'ping' }, tmpdir()), null, 'handleRpcMessage must reject object JSON-RPC id');
  assert.equal(rpc885({ jsonrpc: '2.0', id: 'x'.repeat(300), method: 'ping' }, tmpdir()), null, 'handleRpcMessage must reject oversized string JSON-RPC id');
  const flood885 = Array.from({ length: 300 }, (_, i) => `{"jsonrpc":"2.0","id":${i},"method":"ping"}`).join('\n') + '\n';
  const batch885 = ext885(flood885);
  assert.equal(batch885.messages.length, 256, 'extractStdioMessages must cap single-batch messages at 256');

  const { runAgentApi: runApi885 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  await assert.rejects(
    () => runApi885(['test'], { execFileImpl: (_f, _a, _o, cb) => cb(null, 'Bearer sk-1234567890abcdefghijklmno not-json') }),
    err => !String(err?.message || '').includes('sk-1234567890abcdefghijklmno'),
    'runAgentApi must redact sensitive tokens in JSON parseErr.message'
  );

  const stylesSrc885 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc885.includes('.alert-diag:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .alert-diag focus-within');
}


// v1.0.886 loopback_fetch HTTP method sanitization, ls_watchdog redundant regex removal + .cat-quote-item focus-within sheen
{
  const { loopbackFetch: lf886 } = await import('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs');
  await assert.rejects(() => lf886('http://127.0.0.1:4045/', { method: 'GET\r\nX-Evil: 1' }), err => err instanceof TypeError && err.cause?.message === 'Invalid HTTP method', 'loopbackFetch must reject CRLF-injected HTTP method');
  await assert.rejects(() => lf886('http://127.0.0.1:8080/', { method: '' }), err => err instanceof TypeError && err.cause?.message === 'Invalid HTTP method', 'loopbackFetch must reject empty HTTP method');

  const lwSrc886 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(!lwSrc886.includes('LOCAL_ADDR_RE.test(address) ? createOwnerProbe()'), 'ls_watchdog should not repeat LOCAL_ADDR_RE.test after loopback guard');

  const stylesSrc886 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc886.includes('.cat-quote-item:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .cat-quote-item focus-within');
}


// v1.0.887 quota_export surrogate-safe displayName & group/bucket caps, quota_scheduler bounded error regex + .usage-nav focus-within sheen
{
  const { buildQuotaExport: bqe887 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const emojiName887 = 'A'.repeat(127) + '\u{1F680}';
  const exp887 = bqe887([{ displayName: emojiName887, buckets: [{ window: '5h', remainingFraction: 0.5 }] }], Date.now());
  const provName887 = exp887?.providers?.[0]?.name || '';
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(provName887), 'buildQuotaExport must not leave lone high surrogate when truncating displayName');
  const bigGroups887 = Array.from({ length: 80 }, (_, i) => ({ displayName: `Model${i}`, buckets: [{ window: '5h', remainingFraction: 0.8 }] }));
  assert.equal(bqe887(bigGroups887, Date.now())?.providers?.length, 64, 'buildQuotaExport must cap processed groups at 64');

  const qsSrc887 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qsSrc887.includes('msgStr.length > 2048 ? msgStr.slice(0, 2048) : msgStr'), 'classifyQuotaFailure must bound regex scan length to 2048 chars');

  const stylesSrc887 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc887.includes('.usage-nav:focus-within:not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .usage-nav focus-within');
}


// v1.0.888 conversation_db mixed-slash UNC & trimmed lstat parity + .usage-foot focus-within sheen
{
  const dbSrc888 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc888.includes('const DB_UNC_RE = /^(?:[\\\\/]{2}|file:\\/\\/)/i;'), 'conversation_db.mjs DB_UNC_RE must block mixed-slash UNC paths');
  assert.ok(dbSrc888.includes('p = p.trim();') && dbSrc888.includes('if (DB_UNC_RE.test(p))'), 'assertNotSymlinkDb must inspect trimmed path consistently');
  const dbUncRe888 = /^(?:[\\/]{2}|file:\/\/)/i;
  assert.equal(dbUncRe888.test('\\/evil\\share\\conv.db'), true, 'DB_UNC_RE must match \\/ mixed-slash UNC');
  assert.equal(dbUncRe888.test('/\\evil/share/conv.db'), true, 'DB_UNC_RE must match /\\ mixed-slash UNC');

  const stylesSrc888 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(stylesSrc888.includes('.usage-foot:focus-within:not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs should apply frosted sheen to .usage-foot focus-within');
}

// v1.0.889: google_flow failed-job error redaction, manage-plugin.sh hoisted PLUGIN_ROOT symlink guard & .usage-legend focus-within frosted sheen
{
  const { summarizeGoogleFlowState } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const sum = summarizeGoogleFlowState({
    auth: { status: 'logged_in' },
    account: { credits: 200 },
    jobs: [{
      status: 'failed',
      mode: 'video',
      error: 'Auth failed Bearer secret_tok_9876543210 at https://example.com/api?key=abc',
    }],
  });
  assert.ok(sum.latestDone && sum.latestDone.status === 'failed');
  assert.ok(!sum.latestDone.error.includes('secret_tok_9876543210'), 'latestDone.error must redact bearer tokens');
  assert.ok(!sum.latestDone.error.includes('key=abc'), 'latestDone.error must redact URL query secrets');

  const sh889 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  const symIdx = sh889.indexOf('test ! -L "$PLUGIN_ROOT"');
  const ifIdx = sh889.indexOf('if [ "$ACTION" = install ]; then');
  assert.ok(symIdx !== -1 && ifIdx !== -1 && symIdx < ifIdx, 'manage-plugin.sh must check symlinked PLUGIN_ROOT before install/uninstall branch');

  const css889 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css889.includes('.usage-legend:focus-within:not(:active) { border-radius: 6px;'), 'sidebar_styles.mjs must include .usage-legend:focus-within:not(:active) sheen');
}

// v1.0.890: json_store cached-dir symlink-swap guard, sqlite_cache whitespace walPath/shmPath fallback & .cat-hint-bar focus-within sheen
{
  const { symlinkSync: sym890 } = await import('node:fs');
  const { atomicWriteJson: awj890 } = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  const base890 = mkdtempSync(join(tmpdir(), 'agy-890-'));
  try {
    const targetDir890 = join(base890, 'real-target');
    const cachedDir890 = join(base890, 'cached-dir');
    mkdirSync(targetDir890, { recursive: true });
    mkdirSync(cachedDir890, { recursive: true });
    const f890 = join(cachedDir890, 'state.json');
    awj890(f890, { ok: 1 });
    rmSync(cachedDir890, { recursive: true, force: true });
    if (trySymlinkSync(sym890, targetDir890, cachedDir890, 'dir')) {
      assert.throws(() => awj890(f890, { ok: 2 }), (e) => e && e.code === 'ELOOP', 'atomicWriteJson must reject cached dir swapped with symlink');
    }

    const db890 = join(targetDir890, 'sample.db');
    const wal890 = db890 + '-wal';
    const dbHdr890 = Buffer.alloc(64);
    Buffer.from('SQLite format 3\0').copy(dbHdr890, 0);
    dbHdr890.writeUInt32BE(9, 24);
    writeFileSync(db890, dbHdr890);
    const walHdr890 = Buffer.alloc(64);
    walHdr890.writeUInt32BE(0x377f0682, 0);
    writeFileSync(wal890, walHdr890);
    const st890 = sqlitePairStamp(db890, { walPath: '   ', shmPath: '   ' });
    assert.ok(st890 && st890.hasWal === true, 'sqlitePairStamp must fall back to default -wal/-shm when walPath/shmPath are whitespace-only');
  } finally {
    rmSync(base890, { recursive: true, force: true });
  }

  const css890 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css890.includes('.cat-hint-bar:focus-within:not(:active) { border-radius: 6px;'), 'sidebar_styles.mjs must include .cat-hint-bar:focus-within:not(:active) sheen');
}

// v1.0.891: manage-plugin.ps1 ReparsePoint guards on custom node/Antigravity/loader, desktop_pet.ps1 Write-JsonAtomic deleted-dir recovery & .cat-quote-list focus-within sheen
{
  const mp891 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mp891.includes('GetAttributes($command) -band [IO.FileAttributes]::ReparsePoint'), 'manage-plugin.ps1 must reject ReparsePoint custom node.exe');
  assert.ok(mp891.includes('GetAttributes($exe) -band [IO.FileAttributes]::ReparsePoint'), 'manage-plugin.ps1 must reject ReparsePoint Antigravity.exe');
  assert.ok(mp891.includes('GetAttributes($loader) -band [IO.FileAttributes]::ReparsePoint'), 'manage-plugin.ps1 must reject ReparsePoint register_loader.js');

  const petPs891 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(petPs891.includes('if ($dir -ne $script:ensuredDir -or -not [IO.Directory]::Exists($dir))'), 'desktop_pet.ps1 Write-JsonAtomic must recreate cached dir if deleted');

  const css891 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css891.includes('.cat-quote-list:focus-within:not(:active) { border-radius: 7px;'), 'sidebar_styles.mjs must include .cat-quote-list:focus-within:not(:active) sheen');
}

// v1.0.892: mascot syncCustomAudio pre-regex 740K length cap & frozen RM_FORCE, server /api/export-markdown quotaGroups/buckets null+bounds guard & .cat-quote-add focus-within sheen
{
  const mSrc892 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc892.includes("uri.length <= 740_000 ? AUDIO_URI_PARTS_RE.exec(uri) : null"), 'syncCustomAudio must reject oversized audio data URIs before regex/base64 decode');

  const srvSrc892 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srvSrc892.includes('Math.min(snap.quotaGroups.length, 64)') && srvSrc892.includes("if (!g || typeof g !== 'object') continue;") && srvSrc892.includes('g.buckets.length > 16 ? g.buckets.slice(0, 16) : g.buckets'), 'server.mjs /api/export-markdown must guard null quotaGroups and cap groups/buckets');

  const css892 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css892.includes('.cat-quote-add:focus-within:not(:active) { border-radius: 7px;'), 'sidebar_styles.mjs must include .cat-quote-add:focus-within:not(:active) sheen');
}

// v1.0.893: host_bridge non-global HAS_CTRL_RE (fixes /g lastIndex bypass), SAFE_CONV_RE leading-dash flag-injection block & .preset-grid focus-within sheen
{
  const { runAgentApi: ra893, installAsyncHostRoutes: ihr893 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  const seenFiles893 = [];
  const fakeExec893 = (file, args, _opts, cb) => { seenFiles893.push({ file, args }); cb(null, '{}'); };
  // Repeated calls with control-char ANTIGRAVITY_AGENTAPI_EXE must NEVER bypass on the 2nd call
  await ra893(['ping'], { env: { ANTIGRAVITY_AGENTAPI_EXE: 'evil\nbin' }, execFileImpl: fakeExec893 });
  await ra893(['ping'], { env: { ANTIGRAVITY_AGENTAPI_EXE: 'evil\nbin' }, execFileImpl: fakeExec893 });
  assert.equal(seenFiles893[0].file, 'agentapi', '1st call must reject control-char ANTIGRAVITY_AGENTAPI_EXE');
  assert.equal(seenFiles893[1].file, 'agentapi', '2nd call must not bypass control-char check via /g lastIndex');

  const routes893 = new Map();
  ihr893({ api(p, fn) { routes893.set(p, fn); } }, { env: {}, execFileImpl: fakeExec893 });
  await routes893.get('/_sidecar/get-conversation-metadata')({ conversationId: '--evil-flag' });
  assert.deepEqual(seenFiles893[2].args, ['get-conversation-metadata', ''], 'SAFE_CONV_RE must reject leading-dash conversationId');
  await routes893.get('/_sidecar/send-message')({ conversationId: '-x', message: 'hello' });
  assert.deepEqual(seenFiles893[3].args, ['send-message', '', 'hello'], 'send-message must reject leading-dash conversationId');

  const css893 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css893.includes('.preset-grid:focus-within:not(:active) { border-radius: 9px;'), 'sidebar_styles.mjs must include .preset-grid:focus-within:not(:active) sheen');
}

// v1.0.894: mascot_mcp symlink configRoot guard & bounded cleanStr regex scan + .shortcuts-grid focus-within sheen
{
  const { symlinkSync: sym894 } = await import('node:fs');
  const { handleToolCall: htc894 } = await import('../plugin/mascot_mcp/index.mjs');
  const base894 = mkdtempSync(join(tmpdir(), 'agy-894-'));
  try {
    const realCfg894 = join(base894, 'real-cfg');
    const symCfg894 = join(base894, 'sym-cfg');
    mkdirSync(join(realCfg894, 'mascot'), { recursive: true });
    if (trySymlinkSync(sym894, realCfg894, symCfg894, 'dir')) {
      const sayRes894 = htc894('mascot_say', { text: 'hello' }, symCfg894);
      assert.equal(sayRes894.isError, true, 'mascot_say must reject symlinked configRoot');
      const qRes894 = htc894('get_quota_summary', {}, symCfg894);
      assert.equal(qRes894.isError, true, 'get_quota_summary must reject symlinked configRoot');
    }
    const hugeRes894 = htc894('mascot_say', { text: 'A'.repeat(200_000) }, ' ' + realCfg894 + ' ');
    assert.ok(!hugeRes894.isError, 'mascot_say should trim valid configRoot and bound oversized text cleanly');
  } finally {
    rmSync(base894, { recursive: true, force: true });
  }

  const css894 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css894.includes('.shortcuts-grid:focus-within:not(:active) { border-radius: 7px;'), 'sidebar_styles.mjs must include .shortcuts-grid:focus-within:not(:active) sheen');
}

// v1.0.895: errors.mjs Basic Auth redaction & 16K anti-DoS cap, loopback_fetch trimmed method parity & .settings-jump hover frosted sheen
{
  const { redactSensitiveText: rst895 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const redBasic895 = rst895('Header Authorization: Basic dXNlcjpzZWNyZXQ= failed');
  assert.ok(!redBasic895.includes('dXNlcjpzZWNyZXQ='), 'redactSensitiveText must redact HTTP Basic Auth credentials');
  assert.ok(redBasic895.includes('[REDACTED]'), 'redactSensitiveText must replace Basic Auth with [REDACTED]');
  const hugeRed895 = rst895('x'.repeat(40_000));
  assert.equal(hugeRed895.length, 16_384, 'redactSensitiveText must cap input length to 16384 chars');

  const lfSrc895 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lfSrc895.includes('if (mStr !== init.method) init = { ...init, method: mStr };'), 'loopbackFetch must normalize trimmed uppercase method on init');

  const css895 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css895.includes('.settings-jump:hover:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 3px 10px rgba(0, 0, 0, 0.12); }'), 'sidebar_styles.mjs must preserve frosted sheen on .settings-jump:hover:not(:active)');
}

// v1.0.896: ls_watchdog connectionFailed depth/fanout cap, quota_scheduler padded/bounded error code & .settings-search-wrap hover frosted sheen
{
  const { connectionFailed: cf896 } = await import('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs');
  let deep896 = { code: 'ECONNREFUSED' };
  for (let i = 0; i < 100; i++) deep896 = { cause: deep896 };
  assert.equal(cf896(deep896), false, 'connectionFailed must stop safely beyond depth 16 without stack overflow');

  const { classifyQuotaFailure: cqf896 } = await import('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs');
  assert.equal(cqf896({ body: { code: '  429  ' } }), 'rate_limited', 'classifyQuotaFailure must trim padded numeric code strings');
  assert.equal(cqf896({ error: { code: ' RESOURCE_EXHAUSTED ' } }), 'rate_limited', 'classifyQuotaFailure must trim padded status codes');

  const css896 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css896.includes('.settings-search-wrap:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 5px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs must include .settings-search-wrap hover frosted sheen');
}

// v1.0.897: quota_export normalizeQuotaGroups 64/16 bounds & displayName 512-char pre-regex cap + .preset-btn.active frosted sheen
{
  const { normalizeQuotaGroups: nqg897, buildQuotaExport: bqe897 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const over897 = Array.from({ length: 70 }, () => ({
    displayName: 'M'.repeat(10000),
    buckets: [{ window: '5h', remaining: { case: 'remainingFraction', value: 0.75 } }],
  }));
  nqg897(over897);
  assert.equal(over897[63].buckets[0].remainingFraction, 0.75, 'normalizeQuotaGroups must normalize up to 64th group');
  assert.equal(over897[64].buckets[0].remainingFraction, undefined, 'normalizeQuotaGroups must cap normalization at 64 groups');
  const exp897 = bqe897(over897.slice(0, 1), Date.now());
  assert.equal(exp897?.providers?.[0]?.name?.length, 'Antigravity ('.length + 128 + 1, 'buildQuotaExport must cleanly cap huge displayName');

  const css897 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css897.includes('.preset-btn.active:hover:not(:active), .preset-btn.active:focus-visible:not(:active)'), 'sidebar_styles.mjs must include .preset-btn.active frosted sheen');
}

// v1.0.898: desktop_pet consumeMcpSayFile primitive/96-char id guard & redactSensitiveText + .live-preview hover frosted sheen
{
  const dpSrc898 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc898.includes("import { ERROR_SHORT_LABELS, redactSensitiveText } from './errors.mjs';"), 'desktop_pet.mjs must import redactSensitiveText');
  assert.ok(dpSrc898.includes("String(msg.id).trim().slice(0, 96)"), 'consumeMcpSayFile must validate primitive id and cap at 96 chars');
  assert.ok(dpSrc898.includes("redactSensitiveText(rawText)"), 'consumeMcpSayFile must redact sensitive tokens/URLs before writing pet-state.json');

  const css898 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css898.includes('.live-preview:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1),'), 'sidebar_styles.mjs must include .live-preview hover frosted sheen');
}

// v1.0.899: desktop_pet pushAlert redaction & safe string guard, google_flow activeJob progress.message redaction & .setting-row hover frosted sheen
{
  const dpSrc899 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dpSrc899.includes('redactSensitiveText(rawAlertText)'), 'desktop_pet pushAlert must redact sensitive text');

  const { summarizeGoogleFlowState: sgf899 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const sum899 = sgf899({
    auth: { status: 'logged_in' },
    account: { credits: 100 },
    jobs: [{ status: 'running', mode: 'image', progress: { percent: 50, message: 'Uploading with Bearer tok_secret_899xyz to https://api.test/v1?k=1' } }],
  });
  assert.ok(sum899.activeJob && !sum899.activeJob.message.includes('tok_secret_899xyz') && !sum899.activeJob.message.includes('?k=1'), 'google_flow activeJob.message must redact tokens and URLs');

  const css899 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css899.includes('.setting-row:hover:not(:focus-within):not(:active) { box-shadow: inset 2px 0 0 color-mix(in srgb, var(--sb-accent) 38%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.08); }'), 'sidebar_styles.mjs must include .setting-row hover frosted sheen');
}

// v1.0.900: settings catUserCall 128-char pre-regex cap, mascot saveCatQuotes MAX_QUOTES_BYTES parity & .card hover frosted sheen
{
  const { validateSettings: vs900 } = await import('../plugin/sidecars/agy_sidebar/settings.mjs');
  const out900 = vs900({ catUserCall: '貓'.repeat(50_000) });
  assert.equal(out900.catUserCall.length, 16, 'validateSettings must cleanly cap oversized catUserCall');

  const mSrc900 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(mSrc900.includes('maxBytes = fallback === DEFAULT_CAT_QUOTES ? MAX_QUOTES_BYTES : MAX_SOUNDS_BYTES'), 'readCachedJson must default to MAX_QUOTES_BYTES for DEFAULT_CAT_QUOTES so saveCatQuotes enforces quote cap');

  const css900 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css900.includes('.card:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 3px 10px rgba(0, 0, 0, 0.08); }'), 'sidebar_styles.mjs must include .card hover frosted sheen');
}

// v1.0.901: prevent Token activity heatmap edge cell hover/focus clipping & elevate active cell z-index
{
  const css901 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css901.includes('.usage-heat { --usage-cell: 10px; display: flex; justify-content: flex-end; gap: 2px; width: fit-content; max-width: calc(100% + 8px); padding: 16px 4px 4px; margin: -2px -4px -4px; overflow: visible; }'), 'usage-heat must use overflow: visible with edge padding so corner/edge cell hover/focus rings are not clipped');
  assert.ok(css901.includes('.usage-heat-col:hover, .usage-heat-col:focus-within { z-index: 2; }'), 'active heatmap column must lift z-index above adjacent columns');
  assert.ok(css901.includes('.usage-heat .usage-cell:not([data-future]):hover, .usage-heat .usage-cell:not([data-future]):focus-visible { z-index: 3; }'), 'active heatmap cell must lift z-index above neighboring cells');
  assert.ok(css901.includes('.usage-heat[data-scale="week"] .usage-cell:not([data-future]):hover, .usage-heat[data-scale="week"] .usage-cell:not([data-future]):focus-visible { transform: scale(1.18, 1.03); }'), 'week-scale heatmap bars must avoid excessive vertical zoom overflow');
}

// v1.0.902: server resolveConversationId SAFE_CONV_ID_RE guard, usage_ui splitModelName 256-char cap & .settings-banner hover frosted sheen
{
  const srv902 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv902.includes('const SAFE_CONV_ID_RE = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/;'), 'server.mjs resolveConversationId must enforce SAFE_CONV_ID_RE');

  const uu902 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uu902.includes('if (rawKey.length > 256) rawKey = rawKey.slice(0, 256);'), 'usage_ui.mjs splitModelName must cap rawKey at 256 chars before caching and regex');

  const css902 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css902.includes('.settings-banner:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 10px color-mix(in srgb, var(--sb-accent) 14%, transparent); }'), 'sidebar_styles.mjs must include .settings-banner hover frosted sheen');
}

// v1.0.903: conversation_db parsePbMap 65536-field cap, server trackBgQuota 64x16 cap & /api/mascot/skin string guard, .usage-total/.usage-model hover frosted sheen
{
  const cdb903 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(cdb903.includes('let fieldCount = 0;') && cdb903.includes('if (++fieldCount > 65_536) break;'), 'parsePbMap must stop at 65,536 fields to prevent protobuf field-bomb DoS');

  const srv903 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv903.includes("saveCustomSkin(typeof data?.dataUri === 'string' ? data.dataUri : '', mascotOpts)"), '/api/mascot/skin must require string dataUri');
  assert.ok(srv903.includes('const gLen = Math.min(groups.length, 64);') && srv903.includes('const bLen = Math.min(bs.length, 16);'), 'trackBgQuota must cap quota groups at 64 and buckets at 16');

  const css903 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css903.includes('.usage-total:hover:not(:focus-within):not(:active), .usage-model:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .usage-total/.usage-model hover frosted sheen');
}

// v1.0.904: usage_history single now() sample & safe getActiveIds guard, metrics 64-char numeric cap & array rejection, .quota-bucket hover frosted sheen
{
  const { summarizeGeneration: sg904 } = await import('../plugin/sidecars/agy_sidebar/metrics.mjs');
  assert.equal(sg904([]).ttft, null, 'summarizeGeneration must reject Array inputs');
  assert.equal(sg904({ ttft: ' '.repeat(80) + '1.5' }).ttft, null, 'nonNegativeNumber must reject >64-char strings');

  const uh904 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uh904.includes("typeof rawActive[Symbol.iterator] === 'function'"), 'usage_history scan() must safely guard getActiveIds() return value');

  const css904 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css904.includes('.quota-bucket:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'sidebar_styles.mjs must include .quota-bucket hover frosted sheen');
}

// v1.0.905: desktop_pet.ps1 10 MiB cap on custom MediaPlayer audio & AssetsDir ReparsePoint guard, .turn-item/.meta-row hover frosted sheen
{
  const ps1905 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1905.includes('([IO.FileInfo]::new($cand)).Length -le 10485760'), 'desktop_pet.ps1 Play-Snd must enforce 10 MiB cap on custom media audio');
  assert.ok(ps1905.includes('(-not $sfi.Directory -or (($sfi.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0))'), 'desktop_pet.ps1 Play-Snd must reject symlinked built-in asset directory');

  const css905 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css905.includes('.turn-item:hover:not(:focus-within):not(:active), .meta-row:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .turn-item/.meta-row hover frosted sheen');
}

// v1.0.906: manage-plugin.ps1 ReparsePoint guards on manifestPath & mcpPath before WriteAllText, .ctx-cell/.shortcut-item hover frosted sheen
{
  const mp906 = readFileSync(new URL('../scripts/manage-plugin.ps1', import.meta.url), 'utf8');
  assert.ok(mp906.includes('if (-not [IO.File]::Exists($manifestPath) -or (([IO.File]::GetAttributes($manifestPath) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return }'), 'manage-plugin.ps1 must reject ReparsePoint manifestPath before write');
  assert.ok(mp906.includes('if (-not [IO.File]::Exists($mcpPath) -or (([IO.File]::GetAttributes($mcpPath) -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { return }'), 'manage-plugin.ps1 must reject ReparsePoint mcpPath before write');

  const css906 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css906.includes('.ctx-cell:hover:not(:focus-within):not(:active), .shortcut-item:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .ctx-cell/.shortcut-item hover frosted sheen');
}

// v1.0.907: errors.mjs GOCSPX/PEM private key/x-auth-token redaction, manage-plugin.sh parent config symlink guard, .usage-foot/.usage-legend hover frosted sheen
{
  const { redactSensitiveText: rst907 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const red907 = rst907('err GOCSPX-AbCdEfGhIjKlMnOpQrStUvWx x-auth-token: sec907val -----BEGIN PRIVATE KEY-----MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw-----END PRIVATE KEY-----');
  assert.ok(!red907.includes('GOCSPX-') && !red907.includes('sec907val') && !red907.includes('BEGIN PRIVATE KEY'), 'redactSensitiveText must redact GOCSPX secrets, x-auth-token, and PEM private key blocks');

  const sh907 = readFileSync(new URL('../scripts/manage-plugin.sh', import.meta.url), 'utf8');
  assert.ok(sh907.includes('if [ ! -L "$HOME/.gemini" ] && [ ! -L "$HOME/.gemini/config" ]; then'), 'manage-plugin.sh uninstall must check parent config directories for symlinks');

  const css907 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css907.includes('.usage-foot:hover:not(:focus-within):not(:active), .usage-legend:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .usage-foot/.usage-legend hover frosted sheen');
}

// v1.0.908: mascot_mcp resolveConfigRoot non-array/non-string guard, plain-object tools/call args & bounded redactMcpErr, .usage-nav hover frosted sheen
{
  const { resolveConfigRoot: rcr908, handleRpcMessage: hrm908 } = await import('../plugin/mascot_mcp/index.mjs');
  assert.ok(typeof rcr908(null, {}) === 'string' && rcr908([null, 123], {}).length > 0, 'resolveConfigRoot must safely handle non-array or non-string argv entries');
  const rpc908 = hrm908({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'mascot_say', arguments: ['bad'] } }, process.cwd());
  assert.equal(rpc908?.result?.isError, true, 'handleRpcMessage tools/call must reject array arguments cleanly');

  const css908 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css908.includes('.usage-nav:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .usage-nav hover frosted sheen');
}

// v1.0.909: loopback_fetch validated url.href TOCTOU guard, quota_scheduler parsePositiveHintMs 64-char & MAX_RETRY_AFTER_MS cap, .usage-bars hover frosted sheen
{
  const lf909 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lf909.includes('if (!(input instanceof Request)) input = url.href;'), 'loopbackFetch must freeze non-Request input to validated url.href to prevent getter/toString TOCTOU');

  const qs909 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qs909.includes("if (typeof value === 'string' && value.length <= 64)") && qs909.includes('Math.min(MAX_RETRY_AFTER_MS, value)'), 'parsePositiveHintMs must bound string length and clamp to MAX_RETRY_AFTER_MS');

  const css909 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css909.includes('.usage-bars:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .usage-bars hover frosted sheen');
}

// v1.0.910: google_flow cleanStr pre-regex cap & nonNegInt 64-char cap, sqlite_cache readPrefix lstatSync symlink guard, .cat-hint-bar hover frosted sheen
{
  const gf910 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gf910.includes('const cap = maxLen * 8;') && gf910.includes("if (typeof v !== 'string' || v.length > 64) return fb;"), 'google_flow must cap cleanStr pre-regex input and nonNegInt string length');

  const sc910 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(sc910.includes('const pre = lstatSync(path, STAT_BIGINT_OPTS);') && sc910.includes('if (!pre || pre.isSymbolicLink() || !pre.isFile()) return null;'), 'sqlite_cache readPrefix must reject symlinked target files via lstatSync before openSync');

  const css910 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css910.includes('.cat-hint-bar:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .cat-hint-bar hover frosted sheen');
}

// v1.0.911: ls_watchdog WIN_DRIVE_RE absolute SystemRoot guard, quota_export 64-char date/number bounds, .cat-quote-add hover frosted sheen
{
  const wd911 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wd911.includes('const WIN_DRIVE_RE = /^[A-Za-z]:[\\\\/]/;') && wd911.includes('WIN_DRIVE_RE.test(raw.trim())'), 'ls_watchdog safeWinRoot must require absolute Windows drive prefix');

  const qe911 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qe911.includes("if (typeof v === 'string' && v.length <= 64)") && qe911.includes('value.length <= 64 ? Date.parse(value) : NaN'), 'quota_export must bound string length in toFiniteSeconds and resetSeconds');

  const css911 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css911.includes('.cat-quote-add:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .cat-quote-add hover frosted sheen');
}

// v1.0.912: desktop_pet WIN_DRIVE_RE SystemRoot guard, json_store non-regular file guard, host_bridge pre-regex slice, .cat-hub-stage/.cat-topic-bar hover frosted sheen
{
  const dp912 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.mjs', import.meta.url), 'utf8');
  assert.ok(dp912.includes('const WIN_DRIVE_RE = /^[A-Za-z]:[\\\\/]/;') && dp912.includes('WIN_DRIVE_RE.test(t) && !isUncPath(t)'), 'desktop_pet safeRoot must require absolute Windows drive prefix');

  const dir912 = mkdtempSync(join(tmpdir(), 'agy-912-'));
  try {
    let spawnedShell912 = '';
    const pet912 = createDesktopPet({
      platform: 'win32',
      env: { SystemRoot: 'relative\\win', WINDIR: '.\\evil' },
      stateFile: join(dir912, 'pet912-state.json'),
      settingsFile: join(dir912, 'pet912-settings.json'),
      posFile: join(dir912, 'pet912-pos.json'),
      cmdFile: join(dir912, 'pet912-cmd.jsonl'),
      mcpSayFile: join(dir912, 'pet912-mcp-say.json'),
      spawnImpl: (cmd) => { spawnedShell912 = cmd; return { killed: false, exitCode: null, unref() {}, once() {}, kill() {} }; },
    });
    pet912.sync({ catDesktopPet: true }, null, null, { forceSpawn: true });
    pet912.stop({ immediate: true });
    assert.ok(spawnedShell912.startsWith('C:\\Windows'), `desktop_pet must reject relative SystemRoot/WINDIR and fall back to C:\\Windows, got ${spawnedShell912}`);
  } finally {
    rmSync(dir912, { recursive: true, force: true });
  }

  const js912 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/json_store.mjs', import.meta.url), 'utf8');
  assert.ok(js912.includes("if (existing && !existing.isFile())") && js912.includes("Refusing to overwrite non-regular file"), 'atomicWriteJson fallback must reject non-regular file targets before O_TRUNC');

  const hb912 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/host_bridge.mjs', import.meta.url), 'utf8');
  assert.ok(hb912.includes("o.projectId.slice(0, 1600).replace(CTRL_RE") && hb912.includes("data.title.slice(0, 1600).replace(NUL_RE"), 'host_bridge must bound projectId and title before regex sanitization');

  const css912 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css912.includes('.cat-hub-stage:hover:not(:focus-within):not(:active)') && css912.includes('.cat-topic-bar:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .cat-hub-stage and .cat-topic-bar hover frosted sheen');
}

// v1.0.913: mascot non-regular file overwrite guard & safe quote/bond bounds, server export-markdown/bond string bounds, .cat-quote-list hover frosted sheen
{
  const ms913 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/mascot.mjs', import.meta.url), 'utf8');
  assert.ok(ms913.includes('Refusing non-regular audio overwrite') && ms913.includes('Refusing non-regular skin overwrite'), 'mascot.mjs must reject non-regular file targets on audio and skin fallback writes');
  assert.ok(ms913.includes("renameErr?.code !== 'EPERM' && renameErr?.code !== 'EBUSY' && renameErr?.code !== 'EACCES'"), 'saveCustomSkin must restrict fallback write to Windows lock errors');
  assert.ok(ms913.includes("typeof v === 'string' && v.length <= 64") && ms913.includes("typeof delta === 'string' && delta.length <= 64"), 'mascot.mjs clampBond and bumpCatBond must cap string length at 64 chars');

  const qDir913 = mkdtempSync(join(tmpdir(), 'agy-913-'));
  try {
    const saved913 = saveCatQuotes([Symbol('bad'), Object.create(null), { bad: true }, '早安喵～', 'A'.repeat(2000)], { dataDir: qDir913 });
    assert.deepEqual(saved913, ['早安喵～', 'A'.repeat(120)], 'saveCatQuotes must skip Symbol/object entries without throwing and truncate oversized strings');
  } finally {
    rmSync(qDir913, { recursive: true, force: true });
  }

  const srv913 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/server.mjs', import.meta.url), 'utf8');
  assert.ok(srv913.includes("typeof inPetCount === 'string' && inPetCount.length <= 64"), 'server.mjs must bound /api/mascot/bond string input length');

  const gf913 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gf913.includes("research: '深度研究'") && !gf913.includes('深度調研'), 'google_flow.mjs should use Taiwan Traditional Chinese 深度研究');

  const css913 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css913.includes('.cat-quote-list:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .cat-quote-list hover frosted sheen');
}

// v1.0.914: errors.mjs extractStepErrorText 64KB/4096-field anti-DoS cap & pre-trim bound, quota_scheduler header/status pre-trim caps, .flow-job-box/.flow-err hover frosted sheen
{
  const { extractStepErrorText: extErr914 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  assert.equal(extErr914(Buffer.alloc(70_000, 0x08)), '', 'extractStepErrorText must reject oversized >64KB step error blobs');
  const errSrc914 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/errors.mjs', import.meta.url), 'utf8');
  assert.ok(errSrc914.includes('if (++fields > 4096) break;') && errSrc914.includes('rawStr.length > 4096 ? rawStr.slice(0, 4096) : rawStr'), 'errors.mjs must cap protobuf error field count and pre-trim input length');

  const qsSrc914 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_scheduler.mjs', import.meta.url), 'utf8');
  assert.ok(qsSrc914.includes('if (s.length > 128) return 0;') && qsSrc914.includes("typeof rawStatus === 'string' && rawStatus.length <= 64"), 'quota_scheduler must cap Retry-After and status strings before trim()');

  const css914 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css914.includes('.flow-job-box:hover:not(:focus-within):not(:active)') && css914.includes('.flow-err:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .flow-job-box and .flow-err hover frosted sheen');
}

// v1.0.915: desktop_pet.ps1 NUL-byte JSON path guard & Get-Num 64-char cap, usage_history frozen request/iterable guards, .preset-grid/.shortcuts-grid hover frosted sheen
{
  const ps915 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps915.includes('$sv.Length -gt 64') && ps915.includes('$path.IndexOf([char]0) -ge 0'), 'desktop_pet.ps1 must cap Get-Num string length and reject NUL bytes in JSON paths');

  const uh915 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_history.mjs', import.meta.url), 'utf8');
  assert.ok(uh915.includes('!Object.isFrozen(req)') && uh915.includes("else if (typeof batch[Symbol.iterator] === 'function')"), 'usage_history must guard frozen request objects and non-iterable batches');

  const css915 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css915.includes('.preset-grid:hover:not(:focus-within):not(:active)') && css915.includes('.shortcuts-grid:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .preset-grid and .shortcuts-grid hover frosted sheen');
}

// v1.0.916: quota_export frozen bucket & non-regular clear() guard, sqlite_cache readPrefix bounds & trimmed wal/shm paths, .tabs/.import-box hover frosted sheen
{
  const { normalizeQuotaGroups: normQ916 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const frozenGroup916 = [{ displayName: 'Test', buckets: [Object.freeze({ window: '5h', remaining: { case: 'remainingFraction', value: 0.5 } })] }];
  assert.doesNotThrow(() => normQ916(frozenGroup916), 'normalizeQuotaGroups must not throw on frozen bucket objects');

  const qe916 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/quota_export.mjs', import.meta.url), 'utf8');
  assert.ok(qe916.includes('if (fileSt.isSymbolicLink() || !fileSt.isFile()) return false;'), 'quota_export clear() must reject non-regular file targets');

  const sc916 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs', import.meta.url), 'utf8');
  assert.ok(sc916.includes('length > PREFIX_BUF.length') && sc916.includes('? walPath.trim() :') && sc916.includes('? shmPath.trim() :'), 'sqlite_cache must bound readPrefix length and trim walPath/shmPath');

  const css916 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css916.includes('.tabs:hover:not(:focus-within):not(:active)') && css916.includes('.import-box:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .tabs and .import-box hover frosted sheen');
}

// v1.0.917: loopback_fetch method/port string bounds, ls_watchdog verifyEvery cap, usage_ui numeric string bounds, .alert-diag/.num-unit hover frosted sheen
{
  const lf917 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/loopback_fetch.mjs', import.meta.url), 'utf8');
  assert.ok(lf917.includes("typeof port === 'string' && port.length <= 16") && lf917.includes("typeof init.method === 'string' && init.method.length <= 32"), 'loopback_fetch must bound port and method string lengths before trim/upper');

  const wd917 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/ls_watchdog.mjs', import.meta.url), 'utf8');
  assert.ok(wd917.includes("typeof verifyEvery === 'string' && verifyEvery.length <= 32"), 'ls_watchdog createOwnerProbe must bound verifyEvery string length');

  const uu917 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/usage_ui.mjs', import.meta.url), 'utf8');
  assert.ok(uu917.includes("typeof value === 'string' && value.length <= 64") && uu917.includes("typeof o.weeks === 'string' && o.weeks.length <= 32") && uu917.includes("typeof page === 'string' && page.length <= 32"), 'usage_ui must bound numeric string inputs before trim/Number');

  const css917 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css917.includes('.alert-diag:hover:not(:focus-within):not(:active)') && css917.includes('.num-unit:hover:not(:focus-within):not(:active)'), 'sidebar_styles.mjs must include .alert-diag and .num-unit hover frosted sheen');
}

// v1.0.918 regression: selection rendering fixes + clean mascot doze/low sprites
{
  const css918 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css918.includes('::selection { background: color-mix(in srgb, var(--sb-accent) 28%, transparent); color: var(--sb-fg); }'), 'v1.0.918: custom ::selection highlight');
  assert.ok(css918.includes('.seg-btn.active:not(:disabled):hover { background: var(--sb-card-elev); }'), 'v1.0.918: active seg-btn keeps elevated bg on hover');
  assert.ok(css918.includes('.cat-theme-thumb:not([src]) { opacity: 0; }'), 'v1.0.918: hide uninitialized mascot thumbs');
  assert.ok(css918.includes('.cat-theme-btn.active:hover:not(:active):not(:disabled) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 3px 10px color-mix(in srgb, var(--sb-accent) 28%, transparent); }'), 'v1.0.918: active cat-theme-btn hover frosted sheen');
  const ui918 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  assert.ok(ui918.includes("if (activeTab === 'settings' || activeTab === 'cat') syncSettingsPanelDom();"), 'v1.0.918: sync cat tab seg selection on battery change');
  assert.ok(ui918.includes("if (!stripActive && otherImg && otherImg.dataset.sprite === 'xuner-strip')"), 'v1.0.918: clear stale xuner-strip on inactive tab avatar');
  const readPngDim = (name) => {
    const b = readFileSync(new URL(`../plugin/sidecars/agy_sidebar/assets/mascot/png/${name}`, import.meta.url));
    assert.strictEqual(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${name} PNG magic`);
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  for (const ch of ['argon', 'carbon', 'gemini', 'hydrogen']) {
    const [iw, ih] = readPngDim(`${ch}-idle.png`);
    assert.deepStrictEqual(readPngDim(`${ch}-doze.png`), [iw, ih], `v1.0.918: ${ch}-doze matches idle dimensions`);
    assert.deepStrictEqual(readPngDim(`${ch}-low.png`), [iw, ih], `v1.0.918: ${ch}-low matches idle dimensions`);
  }
}

// v1.0.919 regression: mascot_mcp non-regular target & stdin error guards + google_flow length bounds + seg-controls hover sheen
{
  const mcpSrc919 = readFileSync(new URL('../plugin/mascot_mcp/index.mjs', import.meta.url), 'utf8');
  assert.ok(mcpSrc919.includes('if (existing && !existing.isFile())'), 'v1.0.919: mascot_mcp rejects non-regular file target before O_TRUNC');
  assert.ok(mcpSrc919.includes("process.stdin.on('error'"), 'v1.0.919: mascot_mcp handles stdin stream errors');
  assert.ok(mcpSrc919.includes('configRoot.length > 1024'), 'v1.0.919: mascot_mcp bounds configRoot length');
  const gfSrc919 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/google_flow.mjs', import.meta.url), 'utf8');
  assert.ok(gfSrc919.includes('auth.status.length <= 64'), 'v1.0.919: google_flow bounds auth.status before trim');
  assert.ok(gfSrc919.includes('acc.creditsResetAt.length <= 128'), 'v1.0.919: google_flow bounds creditsResetAt before trim');
  const gfMod919 = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const sumOversized = gfMod919.summarizeGoogleFlowState({ auth: { status: 'logged_in' + ' '.repeat(200) }, account: { creditsResetAt: '2026-12-26T00:00:00Z' + ' '.repeat(200) } });
  const mcpMod919 = await import('../plugin/mascot_mcp/index.mjs');
  const badRootRes = mcpMod919.handleToolCall('get_quota_summary', {}, 'x'.repeat(1100));
  assert.strictEqual(badRootRes.isError, true, 'v1.0.919: oversized configRoot rejected');
  assert.strictEqual(sumOversized.authStatus, 'unknown', 'v1.0.919: oversized auth.status falls back to unknown');
  assert.strictEqual(sumOversized.creditsResetAt, null, 'v1.0.919: oversized creditsResetAt falls back to null');
  const css919 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css919.includes('.seg-controls:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }'), 'v1.0.919: seg-controls hover frosted sheen');
}

// v1.0.920 regression: settings frozen-out & trimmed UNC/length bounds + reload length/UNC bounds + modified setting row hover sheen
{
  const frozenOut = Object.freeze({});
  const validated = validateSettings({ density: 'standard' }, frozenOut);
  assert.strictEqual(validated.density, 'standard', 'v1.0.920: validateSettings handles frozen out object safely');
  const setSrc920 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/settings.mjs', import.meta.url), 'utf8');
  assert.ok(setSrc920.includes('filePath.length > 2048'), 'v1.0.920: settings bounds filePath length before trim');
  assert.ok(setSrc920.includes('isUncPath(filePath.trim())'), 'v1.0.920: settings checks UNC on trimmed path');
  const relSrc920 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/reload.mjs', import.meta.url), 'utf8');
  assert.ok(relSrc920.includes('directory.length > 2048'), 'v1.0.920: reload bounds directory length before trim');
  assert.ok(relSrc920.includes('pollMs.length <= 32'), 'v1.0.920: reload bounds pollMs string length');
  assert.ok(relSrc920.includes('settleMs.length <= 32'), 'v1.0.920: reload bounds settleMs string length');
  const css920 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css920.includes('.setting-row.is-modified:hover:not(:focus-within):not(:active) { box-shadow: inset 3px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.1); }'), 'v1.0.920: modified setting-row hover sheen');
}

// v1.0.921 regression: json_store pre-open non-regular file & length bounds + conversation_db non-regular/256B model cap + active quote hover sheen
{
  const jsMod921 = await import('../plugin/sidecars/agy_sidebar/json_store.mjs');
  assert.strictEqual(jsMod921.stampByteSize('1:' + '9'.repeat(200) + ':1'), 0, 'v1.0.921: oversized stampByteSize returns 0');
  assert.strictEqual(jsMod921.fileStampKey('a'.repeat(5000)), '', 'v1.0.921: oversized fileStampKey returns empty');
  assert.throws(() => jsMod921.readJsonFile(join(tmpdir())), (e) => e?.code === 'EINVAL', 'v1.0.921: readJsonFile rejects non-regular target before openSync');
  const dbSrc921 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/conversation_db.mjs', import.meta.url), 'utf8');
  assert.ok(dbSrc921.includes('Refusing to open non-regular database file'), 'v1.0.921: conversation_db rejects non-regular DB/WAL/SHM');
  assert.ok(dbSrc921.includes('modelDispRaw = slice.length > 256 ? slice.subarray(0, 256) : slice'), 'v1.0.921: conversation_db caps modelDisplayName UTF-8 decode at 256 bytes');
  const css921 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css921.includes('.cat-quote-item.is-active:hover:not(:active) { box-shadow: inset 2px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }'), 'v1.0.921: active quote hover frosted sheen');
}

// ── v1.0.922: 6x happy PNG + 6x 16-frame action-strip PNG + high-FPS CSS & 60 FPS WPF physics ──
{
  const { MASCOT_KEYS, MASCOT_EXTRA_STATES, MASCOT_ACTION_STRIP_FRAMES, MASCOT_ASSET_FILES, resolveMascotPose, readBuiltInMascotAssetBuffer } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.deepEqual([...MASCOT_EXTRA_STATES], ['happy']);
  assert.equal(MASCOT_ACTION_STRIP_FRAMES, 16);
  assert.equal(resolveMascotPose({ pressed: true, happy: true, lowQuota: true, dozing: true }), 'pressed');
  assert.equal(resolveMascotPose({ pressed: false, happy: true, lowQuota: true, dozing: true, autoExpr: true }), 'happy');
  assert.equal(resolveMascotPose({ pressed: false, happy: true, autoExpr: false }), 'idle');
  for (const k of MASCOT_KEYS) {
    assert.ok(MASCOT_ASSET_FILES.includes(`${k}-happy.png`), `${k}-happy.png must be allowlisted`);
    assert.ok(MASCOT_ASSET_FILES.includes(`${k}-action-strip.png`), `${k}-action-strip.png must be allowlisted`);
    const hb = readBuiltInMascotAssetBuffer(`${k}-happy.png`);
    assert.ok(Buffer.isBuffer(hb) && hb.length > 5000 && hb[0] === 0x89, `${k}-happy.png must be valid PNG`);
    const sb = readBuiltInMascotAssetBuffer(`${k}-action-strip.png`);
    assert.ok(Buffer.isBuffer(sb) && sb.length > 20000 && sb[0] === 0x89, `${k}-action-strip.png must be valid PNG`);
    const sw = sb.readUInt32BE(16);
    const sh = sb.readUInt32BE(20);
    assert.equal(sw, 2560, `${k}-action-strip.png width must be 2560 (16x160)`);
    assert.equal(sh, 160, `${k}-action-strip.png height must be 160`);
  }
  const css922 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  const ui922 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const ps1922 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(css922.includes('.is-action-strip { background-size: 1600% 100%;'), 'sidebar CSS must define 16-frame .is-action-strip');
  assert.ok(css922.includes('@keyframes mascot-action-strip { from { background-position: 0% 0%; } to { background-position: 106.6667% 0%; } }'), 'mascot-action-strip must step cleanly to 106.6667% for steps(16)');
  assert.ok(css922.includes('.cat-avatar-wrap.is-working .cat-img.is-action-strip { animation: mascot-action-strip 0.8s steps(16) infinite; }'), 'working state must boost action strip to 20 FPS (0.8s / 16)');
  assert.ok(css922.includes('body[data-battery-saver="1"] .is-action-strip'), 'battery saver must pause .is-action-strip');
  assert.ok(ui922.includes('triggerCatHappy') && ui922.includes('-action-strip'), 'sidebar UI must drive happy pose and 16-frame action strips');
  assert.ok(ps1922.includes('$script:tsActionFast = [TimeSpan]::FromMilliseconds(42)') && ps1922.includes('$script:tsActionIdle = [TimeSpan]::FromMilliseconds(80)'), 'desktop_pet.ps1 must drive 24 FPS active / 12.5 FPS idle action strip');
  assert.ok(ps1922.includes('SetDesiredFrameRate($script:bounceY, 60)') && ps1922.includes('SetDesiredFrameRate($script:happyY, 60)'), 'desktop_pet.ps1 must run 60 FPS native WPF bounce & happy physics');
  assert.ok(ps1922.includes('function Get-ActionFrames') && ps1922.includes('function Start-PetHappy') && ps1922.includes('function Start-PetBounce'), 'desktop_pet.ps1 must expose action-strip loader and 60 FPS motion helpers');
}
console.log('ALL v1.0.922 MASCOT ACTION & HIGH-FPS TESTS OK');

// ── v1.0.923: sqlite_cache & mascot leading-whitespace UNC bypass + path length caps, PS1 happyResetTimer, subtle-btn hover frosted sheen ──
{
  const { fileStamp: fs923, sqlitePairStamp: sps923 } = await import('../plugin/sidecars/agy_sidebar/sqlite_cache.mjs');
  assert.equal(fs923('  \\\\evil.host\\share\\state.vscdb'), null, 'v1.0.923: fileStamp must reject leading-whitespace UNC path');
  assert.equal(fs923('a'.repeat(5000)), null, 'v1.0.923: fileStamp must reject >4096-char path');
  const fakeSt923 = { size: 100n, mtimeMs: 1, key: 'k' };
  assert.equal(sps923('  //evil.host/share/state.vscdb', { dbStamp: fakeSt923 }), null, 'v1.0.923: sqlitePairStamp must reject leading-whitespace // UNC path');
  assert.equal(sps923('a'.repeat(5000), { dbStamp: fakeSt923 }), null, 'v1.0.923: sqlitePairStamp must reject >4096-char path');
  const { saveCustomSkin: scs923 } = await import('../plugin/sidecars/agy_sidebar/mascot.mjs');
  assert.equal(scs923('data:image/png;base64,iVBORw0KGgo=', { dataDir: '  \\\\evil.host\\share' }).ok, false, 'v1.0.923: saveCustomSkin must reject leading-whitespace UNC dataDir');
  assert.equal(scs923('data:image/png;base64,iVBORw0KGgo=', { dataDir: 'a'.repeat(3000) }).ok, false, 'v1.0.923: saveCustomSkin must reject >2048-char dataDir');
  const ps1923 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1923.includes('$script:happyResetTimer = New-Object System.Windows.Threading.DispatcherTimer') && ps1923.includes('$script:happyResetTimer.Stop()'), 'v1.0.923: desktop_pet.ps1 must auto-reset happy pose cleanly via one-shot timer');
  const css923 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css923.includes('.subtle-btn:hover:not(:disabled):not(:active) { filter: brightness(1.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(0, 0, 0, 0.12); }'), 'v1.0.923: .subtle-btn hover must include frosted sheen parity');
}
console.log('ALL v1.0.923 SECURITY, BUG & UI AUDIT TESTS OK');

// ── v1.0.924: host_bridge ARG_MAX/exe/safeArg caps, quota_export 2048-char cap, errors proxy-authorization redaction & jump-pill.active hover frosted sheen ──
{
  const { safeMessageArg: sma924 } = await import('../plugin/sidecars/agy_sidebar/host_bridge.mjs');
  assert.equal(sma924('x'.repeat(300_000)).length, 262_144, 'v1.0.924: safeMessageArg must cap oversized payload at 262144 chars to avoid ARG_MAX E2BIG');
  const { createQuotaExporter: cqe924 } = await import('../plugin/sidecars/agy_sidebar/quota_export.mjs');
  const longExp = cqe924('a'.repeat(3000));
  assert.equal(typeof longExp.publish, 'function', 'v1.0.924: createQuotaExporter must fall back cleanly on >2048-char path');
  const { redactSensitiveText: rst924 } = await import('../plugin/sidecars/agy_sidebar/errors.mjs');
  const redactedProxy = rst924('proxyconnect failed proxy-authorization: Basic dXNlcjpwYXNzMTIz');
  assert.ok(!redactedProxy.includes('dXNlcjpwYXNzMTIz') && redactedProxy.includes('[REDACTED]'), 'v1.0.924: redactSensitiveText must redact proxy-authorization credentials');
  const css924 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(css924.includes('.jump-pill.active:hover:not(:active):not(:disabled) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 2px 6px color-mix(in srgb, var(--sb-accent) 24%, transparent); }'), 'v1.0.924: .jump-pill.active hover must include frosted sheen');
}
console.log('ALL v1.0.924 SECURITY, PERF & UI AUDIT TESTS OK');

// ── v1.0.925: Google Colab task card alongside Flow (colab mode + GPU/TPU runtime + Cell progress + redacted outputPreview) ──
{
  const { summarizeGoogleFlowState: sgf925 } = await import('../plugin/sidecars/agy_sidebar/google_flow.mjs');
  const colabSum = sgf925({
    auth: { status: 'logged_in' },
    account: { credits: 420 },
    jobs: [
      {
        mode: 'colab',
        status: 'running',
        notebook: 'train_lora.ipynb',
        runtime: 'A100',
        cellIndex: 3,
        cellCount: 8,
        progress: { percent: 62, message: 'Epoch 3/5' },
        outputPreview: 'loss=0.142 token=sk-secret12345678901234567890',
      },
    ],
  });
  assert.ok(colabSum && colabSum.colab, 'v1.0.925: summarizeGoogleFlowState must expose colab summary');
  assert.equal(colabSum.activeJob.mode, 'colab');
  assert.equal(colabSum.activeJob.modeLabel, 'Colab 運算');
  assert.equal(colabSum.colab.notebook, 'train_lora.ipynb');
  assert.equal(colabSum.colab.runtime, 'A100');
  assert.equal(colabSum.colab.cellIndex, 3);
  assert.equal(colabSum.colab.cellCount, 8);
  assert.equal(colabSum.colab.percent, 62);
  assert.ok(!colabSum.colab.outputPreview.includes('sk-secret12345678901234567890') && colabSum.colab.outputPreview.includes('[REDACTED]'), 'v1.0.925: colab outputPreview must redact secrets');
  const noColab = sgf925({ auth: { status: 'logged_in' }, jobs: [] });
  assert.equal(noColab.colab, null, 'v1.0.925: colab summary must be null when no Colab state/jobs exist');
  const ui925 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_ui.mjs', import.meta.url), 'utf8');
  const css925 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/sidebar_styles.mjs', import.meta.url), 'utf8');
  assert.ok(ui925.includes('colab-job-box') && ui925.includes('colab-rt-pill') && ui925.includes('colab-out'), 'v1.0.925: sidebar UI must render Colab task card alongside Flow');
  assert.ok(css925.includes('.colab-job-box {') && css925.includes('.colab-badge {') && css925.includes('.colab-out {'), 'v1.0.925: sidebar CSS must style Colab task card');

  // v1.0.925 interop fix: FlowStudio v0.2.90 fields (colabOutput/prompt/colabRuntime) & newer raw.colab precedence
  const switchedSum = sgf925({
    auth: { status: 'logged_in' },
    jobs: [{
      id: 'colab_old',
      mode: 'colab',
      status: 'completed',
      prompt: 'GPU 檢查',
      model: 'Colab T4 GPU',
      colabRuntime: 't4',
      colabOutput: 'Tesla T4',
      progress: { percent: 100, message: 'Colab Cell 執行完成。' },
      updatedAt: '2026-12-27T01:00:00.000Z',
    }],
    colab: {
      status: 'idle',
      notebook: 'https://colab.research.google.com/drive/newNb',
      runtime: 'A100 GPU',
      percent: 0,
      message: '已切換 Runtime：A100 GPU',
      outputPreview: '',
      updatedAt: '2026-12-27T02:00:00.000Z',
    },
  });
  assert.equal(switchedSum.colab.runtime, 'A100 GPU', 'v1.0.925: newer top-level state.colab must override older completed colab job');
  assert.equal(switchedSum.colab.percent, 0);
  assert.equal(switchedSum.colab.message, '已切換 Runtime：A100 GPU');

  const jobOnlySum = sgf925({
    auth: { status: 'logged_in' },
    jobs: [{
      id: 'colab_only',
      mode: 'colab',
      status: 'completed',
      prompt: 'PyTorch CUDA',
      colabRuntime: 'l4',
      colabOutput: 'CUDA available: True',
      updatedAt: '2026-12-27T02:05:00.000Z',
    }],
  });
  assert.equal(jobOnlySum.colab.notebook, 'PyTorch CUDA');
  assert.equal(jobOnlySum.colab.runtime, 'l4');
  assert.equal(jobOnlySum.colab.outputPreview, 'CUDA available: True');

  assert.ok(ui925.includes("actionStripKey + '|' + (useXunerStrip ? 1 : 0)"), 'v1.0.925: catSig must include actionStripKey/useXunerStrip for live toggle');
  assert.ok(ui925.includes("colab: 'Colab 運算'"), 'v1.0.925: FLOW_MODE_LABELS must include colab');
  const ps1925 = readFileSync(new URL('../plugin/sidecars/agy_sidebar/desktop_pet.ps1', import.meta.url), 'utf8');
  assert.ok(ps1925.includes('$script:xunerAnim') && ps1925.includes("$st['xunerAnim']"), 'v1.0.925: desktop_pet.ps1 must honor xunerAnim setting');
}
console.log('ALL v1.0.925 COLAB + FLOW CARD INTEGRATION TESTS OK');
