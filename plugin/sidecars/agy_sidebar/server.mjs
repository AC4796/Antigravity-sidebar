import { lstatSync, readFileSync, statSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSidebarAssets, PANEL_VERSION } from './sidebar_ui.mjs';
import { isTurnPhaseActive, resolveTurnPhase } from './turn_metrics.mjs';
import { readConversationSnapshot, readConversationUsage } from './conversation_db.mjs';
import { createSettingsStore } from './settings.mjs';
import { summarizeGeneration } from './metrics.mjs';
import { classifyRequestError, redactSensitiveText } from './errors.mjs';
import { createSqliteSnapshotCache } from './sqlite_cache.mjs';
import { isUncPath } from './json_store.mjs';
import { startLsWatchdog } from './ls_watchdog.mjs';
import { loopbackFetch } from './loopback_fetch.mjs';
import { startSelfReloadWatcher } from './reload.mjs';
import { installAsyncHostRoutes, installEpipeGuard, runAgentApi, safeMessageArg } from './host_bridge.mjs';
import { createUsageHistory } from './usage_history.mjs';
import { createDesktopPet, extractProjectId, isProjectId } from './desktop_pet.mjs';
import { createQuotaExporter, normalizeQuotaGroups } from './quota_export.mjs';
import { createGoogleFlowReader } from './google_flow.mjs';
import { classifyQuotaFailure, createQuotaScheduler, parseRetryAfterHeaderMs, shouldFetchQuotaOnDemand } from './quota_scheduler.mjs';
import {
  buildMascotState,
  resetCatQuotes,
  saveCatQuotes,
  saveCustomSounds,
  applySoulVoice,
  bumpCatBond,
  MASCOT_ASSET_FILES, readBuiltInMascotAssetBuffer, readCustomSkinBuffer, saveCustomSkin,
  readCatBond,
  saveCatBond,
} from './mascot.mjs';

const sidecarDir = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PLUGIN_VERSION = '1.0.925';
const pad2 = n => (n < 10 ? '0' + n : '' + n);
const QUOTA_SUFFIX_RE = /\s*Quota$/i;
const NOOP = () => {};
const QUOTA_MANUAL_OPT = Object.freeze({ reason: 'manual', force: true });
const QUOTA_ONDEMAND_OPT = Object.freeze({ reason: 'on-demand', force: true });
const FORCE_QUOTA_OPT = Object.freeze({ forceQuota: true });
const NO_FORCE_QUOTA_OPT = Object.freeze({ forceQuota: false });
const QUOTA_OK_RES = Object.freeze({ ok: true });
const QUOTA_TRANSIENT_RES = Object.freeze({ ok: false, kind: 'transient' });
const BAD_HEADER_CHAR_RE = /[\r\n\0]/;
const pluginVersion = (() => {
  try {
    const manifestPath = resolve(sidecarDir, '../../plugin.json');
    const st = lstatSync(manifestPath, STAT_NO_THROW);
    if (!st || st.isSymbolicLink() || !st.isFile() || st.size > 65_536) return DEFAULT_PLUGIN_VERSION;
    const rawVer = JSON.parse(readFileSync(manifestPath, 'utf8'))?.version;
    const cleanVer = typeof rawVer === 'string' ? rawVer.replace(BAD_HEADER_CHAR_RE, '').trim().slice(0, 32) : '';
    return cleanVer || DEFAULT_PLUGIN_VERSION;
  } catch {
    return DEFAULT_PLUGIN_VERSION;
  }
})();

const settingsStore = createSettingsStore();
const quotaExporter = createQuotaExporter();
const googleFlowReader = createGoogleFlowReader();
let lastProjectId = isProjectId(process.env.ANTIGRAVITY_PROJECT_ID) ? process.env.ANTIGRAVITY_PROJECT_ID : '';
const petProjectByConv = new Map();
const petProjectFailedConv = new Map();
let petProjectLookupBusy = false;
const markPetProjectFailed = (convId) => {
  if (petProjectFailedConv.size >= 64) petProjectFailedConv.delete(petProjectFailedConv.keys().next().value);
  petProjectFailedConv.set(convId, Date.now() + 15_000);
};
const lookupConversationProject = (convId) => {
  if (!petSupported || typeof convId !== 'string' || !convId || petProjectLookupBusy || petProjectByConv.has(convId)) return;
  let retryAfter = petProjectFailedConv.get(convId) || 0;
  if (retryAfter > 0 && retryAfter - Date.now() > 15_000) retryAfter = 0;
  if (Date.now() < retryAfter) return;
  const curPrefs = settingsStore.read();
  if (curPrefs.catDesktopPet === false && curPrefs.catDesktopExternalBridge !== true) return;
  petProjectLookupBusy = true;
  runAgentApi(['get-conversation-metadata', convId], { timeout: 5_000 }).then(meta => {
    const pid = extractProjectId(meta);
    if (pid) {
      if (petProjectByConv.size >= 64) petProjectByConv.delete(petProjectByConv.keys().next().value);
      petProjectFailedConv.delete(convId);
      petProjectByConv.set(convId, pid);
      lastProjectId = pid;
      desktopPet.sync(settingsStore.read(), null, null, { projectId: pid });
    } else {
      markPetProjectFailed(convId);
    }
  }).catch(() => {
    markPetProjectFailed(convId);
  }).finally(() => { petProjectLookupBusy = false; });
};
const desktopPet = createDesktopPet({
  onNewChat: (message, projectId, model = 'flash') => runAgentApi(['new-conversation', '--model', model || 'flash', safeMessageArg(message)], { projectId, timeout: 15_000 }),
  onPet: (delta = 1) => bumpCatBond(delta),
  onSetPref: patch => settingsStore.update(patch),
});
const petSupported = desktopPet.isSupported();

function conversationDirectories(dataDir) {
  if (typeof dataDir === 'string' && !dataDir.includes('\0') && dataDir.trim() && !isUncPath(dataDir)) {
    const root = resolve(dataDir.trim());
    for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
      if (basename(dir) === 'sidecar_data') return [join(dirname(dir), 'conversations')];
    }
    return [join(root, 'conversations')];
  }
  const rawHome = homedir();
  const home = typeof rawHome === 'string' && !rawHome.includes('\0') && !isUncPath(rawHome) ? rawHome : '';
  if (!home) return [];
  return ['antigravity', 'antigravity-ide', 'antigravity-cli'].map(product =>
    join(home, '.gemini', product, 'conversations'));
}

const conversationDirs = conversationDirectories(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR);

const NO_QUOTA = Object.freeze({ quotaGroups: Object.freeze([]), cloudPaygo: false, quotaStaleAt: null, quotaPausedUntil: 0 });
let cachedQuota = null;
let cachedQuotaFresh = null;
let cachedQuotaStale = null;
let lastQuotaFetchMs = 0;
let lastPaygoCheckMs = 0;
const PAYGO_TTL_MS = 60_000;
let cachedCsrf = '';
let cachedQuotaHeaders = null;
let cachedLsAddr = '';
let cachedQuotaUrl = '';
let cachedStatusUrl = '';

const lsPost = (url, headers) => loopbackFetch(url, {
  method: 'POST',
  headers,
  body: '{}',
  redirect: 'error',
  signal: AbortSignal.timeout(3000),
});

async function loadQuota({ force = false } = {}) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  if (!lsAddr || !csrf || BAD_HEADER_CHAR_RE.test(lsAddr) || BAD_HEADER_CHAR_RE.test(csrf)) return QUOTA_TRANSIENT_RES;
  if (csrf !== cachedCsrf) {
    cachedCsrf = csrf;
    cachedQuotaHeaders = Object.freeze({ 'Content-Type': 'application/json', 'x-codeium-csrf-token': csrf });
  }
  if (lsAddr !== cachedLsAddr) {
    cachedLsAddr = lsAddr;
    const base = `http://${lsAddr}/exa.language_server_pb.LanguageServerService/`;
    cachedQuotaUrl = base + 'RetrieveUserQuotaSummary';
    cachedStatusUrl = base + 'GetUserStatus';
  }
  try {
    const res = await lsPost(cachedQuotaUrl, cachedQuotaHeaders);
    if (!res.ok) {
      const retryAfterMs = parseRetryAfterHeaderMs(res.headers?.get?.('retry-after'));
      let body = null;
      try { body = await res.json(); } catch { res.body?.cancel?.().catch(NOOP); }
      return { ok: false, status: res.status, body, kind: classifyQuotaFailure({ status: res.status, body }), retryAfterMs };
    }
    const data = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return QUOTA_TRANSIENT_RES;
    const groups = data?.response?.groups ?? data?.groups;
    const quotaGroups = normalizeQuotaGroups(groups);
    let cloudPaygo = false;
    if (quotaGroups.length === 0) {
      cloudPaygo = cachedQuota?.cloudPaygo ?? false;
      const nowPaygo = Date.now();
      if (force || nowPaygo < lastPaygoCheckMs || nowPaygo - lastPaygoCheckMs >= PAYGO_TTL_MS) {
        try {
          const status = await lsPost(cachedStatusUrl, cachedQuotaHeaders);
          if (status.ok) {
            cloudPaygo = (await status.json())?.userStatus?.userTier?.id === 'agy-business-paygo-tier';
            lastPaygoCheckMs = nowPaygo;
          } else {
            status.body?.cancel?.().catch(NOOP);
          }
        } catch {}
      }
    }
    cachedQuota = { quotaGroups, cloudPaygo };
    lastQuotaFetchMs = Date.now();
    const qPrefs = settingsStore.read();
    if (qPrefs.exportQuotaJson === true) quotaExporter.publish(quotaGroups, lastQuotaFetchMs);
    cachedQuotaFresh = Object.freeze({ quotaGroups, cloudPaygo, quotaStaleAt: null, quotaPausedUntil: 0 });
    cachedQuotaStale = Object.freeze({ quotaGroups, cloudPaygo, quotaStaleAt: lastQuotaFetchMs, quotaPausedUntil: 0 });
    if (lastPetSnap && (qPrefs.catDesktopPet !== false || qPrefs.catDesktopExternalBridge === true)) {
      desktopPet.sync(qPrefs, { ...lastPetSnap, ...cachedQuotaFresh }, null, { projectId: lastProjectId });
    }
    return QUOTA_OK_RES;
  } catch (error) {
    return { ok: false, error, kind: classifyQuotaFailure({ error }) };
  }
}

const quotaScheduler = createQuotaScheduler({
  fetcher: loadQuota,
  initialActive: false,
  minIntervalMs: 15_000,
  baseIntervalMs: 25_000,
  jitterMs: 5_000,
  focusCooldownMs: 8_000,
  completionDelayMinMs: 500,
  completionDelayMaxMs: 900,
  errorBackoffStepsMs: [15_000, 30_000, 60_000, 120_000],
});

let cachedQuotaPaused = null;
let cachedQuotaPausedBase = null;
let cachedQuotaPausedUntil = 0;

function currentQuotaResult(st = quotaScheduler.getState()) {
  if (st.paused) {
    const base = cachedQuotaStale || NO_QUOTA;
    if (cachedQuotaPaused && cachedQuotaPausedBase === base && cachedQuotaPausedUntil === st.pausedUntil) {
      return cachedQuotaPaused;
    }
    cachedQuotaPausedBase = base;
    cachedQuotaPausedUntil = st.pausedUntil;
    cachedQuotaPaused = Object.freeze({ ...base, quotaPausedUntil: st.pausedUntil });
    return cachedQuotaPaused;
  }
  if (st.consecutiveErrors > 0) return cachedQuotaStale || NO_QUOTA;
  return cachedQuotaFresh || NO_QUOTA;
}

let lastManualQuotaMs = 0;
async function fetchQuota(force = false) {
  const now = Date.now();
  const st = quotaScheduler.getState();
  if (force) {
    if (!st.paused && lastQuotaFetchMs > 0 && now >= lastManualQuotaMs && now - lastManualQuotaMs < 1000) return currentQuotaResult(st);
    lastManualQuotaMs = now;
    await quotaScheduler.refreshNow(QUOTA_MANUAL_OPT);
    return currentQuotaResult();
  }
  if (shouldFetchQuotaOnDemand(st, now)) {
    await quotaScheduler.refreshNow(QUOTA_ONDEMAND_OPT);
    return currentQuotaResult();
  }
  return currentQuotaResult(st);
}

const CONV_ID_RE = /^[0-9a-zA-Z_-]+$/;
const STAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });
const convDbPathCache = new Map();
let lastConvDbId = null;
function resolveConversationDb(id, bypassCache = false) {
  if (!id || typeof id !== 'string' || id.length > 128 || !CONV_ID_RE.test(id)) return null;
  if (!bypassCache) {
    const cached = convDbPathCache.get(id);
    if (cached) {
      if (convDbPathCache.size > 1 && lastConvDbId !== id) { convDbPathCache.delete(id); convDbPathCache.set(id, cached); lastConvDbId = id; }
      return cached;
    }
  } else {
    convDbPathCache.delete(id);
    if (lastConvDbId === id) lastConvDbId = null;
  }
  for (const dir of conversationDirs) {
    const path = join(dir, `${id}.db`);
    if (isUncPath(path)) continue;
    const dbSt = lstatSync(path, STAT_NO_THROW);
    if (dbSt && !dbSt.isSymbolicLink() && dbSt.isFile()) {
      if (convDbPathCache.size >= 32) convDbPathCache.delete(convDbPathCache.keys().next().value);
      convDbPathCache.set(id, path);
      lastConvDbId = id;
      return path;
    }
  }
  return null;
}

const EMPTY_ERROR = Object.freeze(classifyRequestError());
const EMPTY_GENERATION = Object.freeze(summarizeGeneration());

async function makeEmptyContextResult(health = null, forceQuota = false, prefs = settingsStore.read()) {
  return {
    health,
    uiVersion: PANEL_VERSION,
    prefsVersion: settingsStore.version(),
    prefs,
    modelName: '',
    totalRequests: 0,
    compactionCount: 0,
    conversationTotals: null,
    turnQueue: null,
    turnMetrics: null,
    requestError: EMPTY_ERROR,
    generation: EMPTY_GENERATION,
    conversationSpeed: null,
    cachedIn: 0,
    uncachedIn: 0,
    contextTokens: 0,
    maxContextTokens: 0,
    lastStepEpochMs: 0,
    turn0Tokens: 0,
    totalOutputTokens: 0,
    totalThinkingTokens: 0,
    googleFlow: prefs.showGoogleFlow !== false ? googleFlowReader.read() : null,
    ...await fetchQuota(forceQuota),
  };
}

const ACTIVE_CONV_TTL_MS = 60_000;
const recentActiveConversations = new Map();
let lastActiveConvId = null;
const EMPTY_ACTIVE_IDS = Object.freeze([]);
function touchActiveConversation(id) {
  if (typeof id === 'string' && id.length <= 128 && CONV_ID_RE.test(id)) {
    const now = Date.now();
    if (lastActiveConvId === id && recentActiveConversations.has(id)) {
      recentActiveConversations.set(id, now);
      return;
    }
    recentActiveConversations.delete(id);
    recentActiveConversations.set(id, now);
    lastActiveConvId = id;
    if (recentActiveConversations.size > 16) {
      const cutoff = now - ACTIVE_CONV_TTL_MS;
      for (const [entryId, seenAt] of recentActiveConversations) {
        if (seenAt < cutoff) recentActiveConversations.delete(entryId);
        else break;
      }
      while (recentActiveConversations.size > 32) {
        recentActiveConversations.delete(recentActiveConversations.keys().next().value);
      }
    }
  }
}
function getActiveConversationIds() {
  if (recentActiveConversations.size === 0) return EMPTY_ACTIVE_IDS;
  const cutoff = Date.now() - ACTIVE_CONV_TTL_MS;
  for (const [id, seenAt] of recentActiveConversations) {
    if (seenAt < cutoff) recentActiveConversations.delete(id);
    else break;
  }
  return recentActiveConversations.size ? [...recentActiveConversations.keys()] : EMPTY_ACTIVE_IDS;
}

let cachedHasConvDir = null;
let cachedHasConvDirAt = 0;
function hasAnyConversationDir() {
  const now = Date.now();
  if (cachedHasConvDir !== null && now >= cachedHasConvDirAt && now - cachedHasConvDirAt < 30_000) return cachedHasConvDir;
  cachedHasConvDir = conversationDirs.some(dir => !isUncPath(dir) && statSync(dir, STAT_NO_THROW)?.isDirectory() && !lstatSync(dir, STAT_NO_THROW)?.isSymbolicLink());
  cachedHasConvDirAt = now;
  return cachedHasConvDir;
}
const conversationCache = createSqliteSnapshotCache(readConversationSnapshot);

const usageHistory = createUsageHistory({
  directories: conversationDirs,
  readRequests: readConversationUsage,
  getActiveIds: getActiveConversationIds,
});

async function syncEmptyContextResult(health, forceQuota, prefs) {
  const emptyOut = await makeEmptyContextResult(health, forceQuota, prefs);
  const freshPrefs = settingsStore.read();
  emptyOut.prefs = freshPrefs;
  emptyOut.prefsVersion = settingsStore.version();
  desktopPet.sync(freshPrefs, emptyOut, null, { projectId: lastProjectId });
  return emptyOut;
}

const S3_HEALTH = Object.freeze({ code: 'S3' });
let lastTurnActive = false;
let lastPetSnap = null;
let lastQuotaConvId = '';
let lastQuotaReqCount = -1;
let lastQuotaStepMs = 0;
const QUOTA_ACTIVITY_COOLDOWN_MS = 8_000;
export async function readSelectedConversation(convId, opts) {
  const forceQuota = Boolean(opts?.forceQuota);
  const prefs = settingsStore.read();
  if (!convId) return syncEmptyContextResult(hasAnyConversationDir() ? null : S3_HEALTH, forceQuota, prefs);
  touchActiveConversation(convId);
  const dbPath = resolveConversationDb(convId);
  if (!dbPath) return syncEmptyContextResult(hasAnyConversationDir() ? null : S3_HEALTH, forceQuota, prefs);
  const incTurn = prefs.showTurnMetrics !== false;
  let snapshot = conversationCache.read(dbPath, incTurn);
  let activeDbPath = dbPath;
  if (!snapshot && convDbPathCache.has(convId)) {
    const freshPath = resolveConversationDb(convId, true);
    if (freshPath && freshPath !== dbPath) {
      activeDbPath = freshPath;
      snapshot = conversationCache.read(freshPath, incTurn);
    }
  }
  const health = conversationCache.health(activeDbPath);
  if (!snapshot) return syncEmptyContextResult(health, forceQuota, prefs);
  const turnActive = isTurnPhaseActive(resolveTurnPhase(snapshot));
  if (lastTurnActive && !turnActive) quotaScheduler.notifyCompletion();
  lastTurnActive = turnActive;
  const reqCount = Number.isFinite(snapshot.totalRequests) ? snapshot.totalRequests : -1;
  const stepMs = Number.isFinite(snapshot.lastStepEpochMs) ? snapshot.lastStepEpochMs : 0;
  if (convId !== lastQuotaConvId) {
    lastQuotaConvId = convId;
    lastQuotaReqCount = reqCount;
    lastQuotaStepMs = stepMs;
  } else {
    const reqAdvanced = reqCount >= 0 && lastQuotaReqCount >= 0 && reqCount > lastQuotaReqCount;
    const stepAdvanced = !turnActive && stepMs > 0 && lastQuotaStepMs > 0 && stepMs > lastQuotaStepMs;
    if (reqAdvanced) lastQuotaReqCount = reqCount;
    if (stepMs > lastQuotaStepMs) lastQuotaStepMs = stepMs;
    const nowAct = Date.now();
    if ((reqAdvanced || stepAdvanced) && (lastQuotaFetchMs === 0 || nowAct < lastQuotaFetchMs || nowAct - lastQuotaFetchMs >= QUOTA_ACTIVITY_COOLDOWN_MS)) {
      quotaScheduler.notifyCompletion();
    }
  }
  const quotaRes = await fetchQuota(forceQuota);
  const freshPrefs = settingsStore.read();
  const out = {
    health,
    uiVersion: PANEL_VERSION,
    prefsVersion: settingsStore.version(),
    ...snapshot,
    googleFlow: freshPrefs.showGoogleFlow !== false ? googleFlowReader.read() : null,
    prefs: freshPrefs,
    ...quotaRes,
  };
  lastPetSnap = out;
  desktopPet.sync(freshPrefs, out, null, { projectId: lastProjectId });
  return out;
}

const DISABLED_USAGE = Object.freeze({ enabled: false });
let lastUsageRes = null;
let lastUsageOut = null;
const clearUsageCaches = () => { lastUsageRes = null; lastUsageOut = null; usageHistory.clear(); };
export async function inspectUsage(prefs, activeConversationId = '', force = false) {
  if (!prefs || typeof prefs !== 'object') prefs = settingsStore.read();
  if (prefs.showUsageActivity === false && prefs.showModelUsage === false) {
    lastUsageRes = null;
    lastUsageOut = null;
    return DISABLED_USAGE;
  }
  const res = await usageHistory.read({ activeId: activeConversationId, force });
  if (res === lastUsageRes && lastUsageOut) return lastUsageOut;
  lastUsageRes = res;
  lastUsageOut = { enabled: true, ...res };
  return lastUsageOut;
}

export const UI_ASSETS = createSidebarAssets({ version: pluginVersion });
const UI_VERSION_BODY = JSON.stringify({ uiVersion: PANEL_VERSION });
const API_CONTEXT_405_RESP = Object.freeze({
  status: 405,
  headers: { Allow: 'POST', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' },
  contentType: 'application/json',
  body: UI_VERSION_BODY,
});

function safeApi(fn) {
  return async (data) => {
    try {
      return await fn(data);
    } catch (err) {
      const msg = typeof err?.message === 'string' && err.message.trim() ? err.message.trim() : '操作失敗';
      return { ok: false, error: redactSensitiveText(msg) };
    }
  };
}

export async function startPanel(loadSdk = () => import('sidecar_sdk'), env = process.env, mascotOpts = {}) {
  if (!env?.ANTIGRAVITY_SIDECAR_UI_TOKEN?.trim()) {
    console.error('[agy-sidebar] 側邊欄未啟動：宿主未提供授權權杖');
    return null;
  }
  const { SidecarApp, Response: SidecarResponse } = await loadSdk();
  const makeStaticResp = (body, contentType, cacheControl, status = 200) => {
    const headers = cacheControl
      ? { 'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Resource-Policy': 'same-origin' }
      : { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Resource-Policy': 'same-origin' };
    return SidecarResponse
      ? new SidecarResponse(body, { contentType, status, headers })
      : { body, contentType, status, headers };
  };
  const STATIC_CSS_RESP = makeStaticResp(UI_ASSETS.css, 'text/css; charset=utf-8', 'public, max-age=31536000, immutable');
  const STATIC_JS_RESP = makeStaticResp(UI_ASSETS.js, 'application/javascript; charset=utf-8', 'public, max-age=31536000, immutable');
  const app = new SidecarApp();
  app.page('/', () => UI_ASSETS.html);
  app.page('/ui.html', () => UI_ASSETS.html);
  app.page('/assets/sidebar.css', () => STATIC_CSS_RESP);
  app.page('/assets/sidebar.js', () => STATIC_JS_RESP);
  const mascotRespCache = new Map();
  const STATIC_NOT_FOUND_RESP = makeStaticResp('Not Found', 'text/plain; charset=utf-8', '', 404);
  for (const fname of MASCOT_ASSET_FILES) {
    const contentType = fname.endsWith('.png') ? 'image/png' : 'audio/wav';
    app.page('/assets/mascot/' + fname, () => {
      const cached = mascotRespCache.get(fname);
      if (cached) return cached;
      const buf = readBuiltInMascotAssetBuffer(fname);
      if (!buf) return STATIC_NOT_FOUND_RESP;
      const resp = makeStaticResp(buf, contentType, 'public, max-age=86400, immutable');
      mascotRespCache.set(fname, resp);
      return resp;
    });
  }
  let cachedCustomSkinBuf = null;
  let cachedCustomSkinResp = null;
  app.page('/assets/mascot/custom-idle.png', () => {
    const buf = readCustomSkinBuffer(mascotOpts);
    if (!buf) { cachedCustomSkinBuf = null; cachedCustomSkinResp = null; return STATIC_NOT_FOUND_RESP; }
    if (buf === cachedCustomSkinBuf && cachedCustomSkinResp) return cachedCustomSkinResp;
    cachedCustomSkinBuf = buf;
    cachedCustomSkinResp = makeStaticResp(buf, 'image/png', 'no-store');
    return cachedCustomSkinResp;
  });
  app.api('/api/context', () => API_CONTEXT_405_RESP, 'GET');
  let lastConvId = '';
  let lastContextPollMs = 0;
  let lastActivityMs = Date.now();
  let lastBgRefillEpoch = 0;
  let lastBgCtxAlertEpoch = 0;
  let lastBgCacheAlertEpoch = 0;
  let syncBaselineFn = null;
  let quotaIdleTimer = null;
  const PET_IDLE_SLEEP_MS = 300_000;
  const armQuotaIdleSleep = () => {
    lastActivityMs = Date.now();
    if (quotaIdleTimer?.refresh) {
      quotaIdleTimer.refresh();
      return;
    }
    if (quotaIdleTimer) clearTimeout(quotaIdleTimer);
    quotaIdleTimer = setTimeout(() => {
      quotaIdleTimer = null;
      const p = settingsStore.read();
      const nowIdle = Date.now();
      if (nowIdle < lastActivityMs) lastActivityMs = nowIdle;
      if (!petSupported || (p.catDesktopPet === false && p.catDesktopExternalBridge !== true) || (nowIdle - lastActivityMs >= PET_IDLE_SLEEP_MS)) {
        quotaScheduler.setActive(false);
      }
    }, 60_000);
    quotaIdleTimer.unref?.();
    app.quotaIdleTimer = quotaIdleTimer;
  };
  const SAFE_CONV_ID_RE = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/;
  const resolveConversationId = data => {
    const cfgId = typeof app.config?.conversationId === 'string' ? app.config.conversationId.trim() : '';
    const validCfgId = cfgId && cfgId.length <= 128 && SAFE_CONV_ID_RE.test(cfgId) ? cfgId : '';
    const rawDataId = typeof data?.conversationId === 'string' ? data.conversationId.trim() : '';
    const validDataId = rawDataId && rawDataId.length <= 128 && SAFE_CONV_ID_RE.test(rawDataId) ? rawDataId : '';
    const id = validDataId || validCfgId;
    if (id) lastConvId = id;
    return id;
  };
  app.api('/api/context', async (data) => {
    lastContextPollMs = Date.now();
    quotaScheduler.setActive(true);
    armQuotaIdleSleep();
    const convId = resolveConversationId(data);
    const pidCandidate = data?.projectId || app.config?.projectId || '';
    if (isProjectId(pidCandidate)) {
      lastProjectId = pidCandidate;
      if (convId) { if (petProjectByConv.size >= 64 && !petProjectByConv.has(convId)) petProjectByConv.delete(petProjectByConv.keys().next().value); petProjectByConv.set(convId, pidCandidate); }
    } else {
      const cachedPid = convId ? petProjectByConv.get(convId) : '';
      if (cachedPid) lastProjectId = cachedPid;
      else if (convId) lookupConversationProject(convId);
    }
    const snap = await readSelectedConversation(convId, data?.forceQuota === true ? FORCE_QUOTA_OPT : NO_FORCE_QUOTA_OPT);
    if (syncBaselineFn && snap) syncBaselineFn(snap, lastContextPollMs);
    if (snap) {
      snap.petSupported = petSupported;
      if (lastBgRefillEpoch > 0) snap.bgRefillEpoch = lastBgRefillEpoch;
      if (lastBgCtxAlertEpoch > 0) snap.bgCtxAlertEpoch = lastBgCtxAlertEpoch;
      if (lastBgCacheAlertEpoch > 0) snap.bgCacheAlertEpoch = lastBgCacheAlertEpoch;
    }
    return snap;
  }, 'POST');
  app.api('/api/usage', (data) =>
    inspectUsage(settingsStore.read(), resolveConversationId(data), data?.force === true), 'POST');
  app.api('/api/export-markdown', safeApi(async (data) => {
    const convId = resolveConversationId(data);
    const snap = await readSelectedConversation(convId, NO_FORCE_QUOTA_OPT);
    if (!snap) return { ok: false, error: '尚無可匯出的對話快照' };
    const d = new Date();
    const nowStr = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    const maxCtx = snap.maxContextTokens || snap.contextLimit || 0;
    const pct = maxCtx > 0 ? Math.max(0, Math.min(100, Math.round(((snap.contextTokens || 0) / maxCtx) * 100))) : 0;
    const cachePct = (snap.contextTokens > 0 && snap.cachedIn > 0) ? Math.min(100, Math.round((snap.cachedIn / snap.contextTokens) * 100)) : null;
    const cleanMd = v => String(v || '').replace(/[\r\n\0]+/g, ' ').trim();
    const cleanMdSafe = v => cleanMd(v).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
    const lines = [
      '# Antigravity 對話監控快照',
      '',
      `- **匯出時間**：${nowStr}`,
      `- **對話 ID**：\`${(cleanMdSafe(String(convId || '').replace(/`/g, ''))) || '未鎖定'}\``,
      `- **目前模型**：${cleanMdSafe(snap.modelName || snap.subagent?.model || '未知') || '未知'}`,
      `- **上下文占用**：${snap.contextTokens ?? 0} / ${maxCtx} (${pct}%)${snap.compactionCount > 0 ? `（已壓縮 ${snap.compactionCount} 次）` : ''}`,
    ];
    if (cachePct !== null) lines.push(`- **快取命中**：${snap.cachedIn} tokens (${cachePct}%)`);
    if (snap.turnMetrics) {
      const tm = snap.turnMetrics;
      lines.push(`- **本輪狀態**：${cleanMdSafe(tm.state) || 'idle'}${Number.isFinite(tm.duration) ? `（耗時 ${tm.duration.toFixed(1)}s）` : ''}`);
    }
    if (snap.conversationTotals?.requests > 0) {
      const avgTps = Number.isFinite(snap.conversationSpeed?.avgTps) && snap.conversationSpeed.avgTps > 0 ? `，均速 ${snap.conversationSpeed.avgTps.toFixed(1)} tok/s` : '';
      lines.push(`- **對話累計**：${snap.conversationTotals.requests} 次請求${avgTps}`);
    }
    if (snap.googleFlow) {
      const gf = snap.googleFlow;
      const fJobs = (gf.runningJobs || 0) + (gf.queuedJobs || 0);
      const fParts = [];
      if (Number.isFinite(gf.credits)) fParts.push(`剩餘 ${gf.credits} 積分`);
      if (fJobs > 0) fParts.push(`進行中 ${fJobs} 項`);
      if (fParts.length) lines.push(`- **Google Flow**：${fParts.join(' · ')}`);
    }
    if (Array.isArray(snap.quotaGroups) && snap.quotaGroups.length > 0) {
      lines.push('', '## 模型額度摘要');
      const qLimit = Math.min(snap.quotaGroups.length, 64);
      for (let gi = 0; gi < qLimit; gi++) {
        const g = snap.quotaGroups[gi];
        if (!g || typeof g !== 'object') continue;
        const bList = Array.isArray(g.buckets) ? (g.buckets.length > 16 ? g.buckets.slice(0, 16) : g.buckets) : [];
        const bStr = bList.map(b => {
          const frac = b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction;
          const p = Number.isFinite(frac) ? `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%` : '—';
          const wLabel = b?.window === '5h' ? '5h' : b?.window === 'weekly' ? '每週' : (cleanMdSafe(b?.displayName || b?.label || b?.window) || '額度');
          return `${wLabel} ${p}`;
        }).join(' · ');
        lines.push(`- **${cleanMdSafe(g.displayName || g.label || g.id) || '模型'}**：${bStr || '—'}`);
      }
    }
    const safeCid = (convId || 'session').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'session';
    return { ok: true, filename: `agy-snapshot-${safeCid}.md`, markdown: lines.join('\n') };
  }), 'POST');
  const syncQuotaExport = (wasExporting, next) => {
    if (wasExporting && !next.exportQuotaJson) quotaExporter.clear();
    else if (!wasExporting && next.exportQuotaJson && cachedQuota && lastQuotaFetchMs > 0) quotaExporter.publish(cachedQuota.quotaGroups, lastQuotaFetchMs);
    if (next.showUsageActivity === false && next.showModelUsage === false) clearUsageCaches();
  };
  const applySettingsChange = (mutate) => {
    const prev = settingsStore.read();
    const wasExporting = prev.exportQuotaJson === true;
    const next = mutate();
    syncQuotaExport(wasExporting, next);
    desktopPet.sync(next, null, null, { forceSpawn: prev.catDesktopPet === false && next.catDesktopPet !== false });
    return next;
  };
  app.api('/api/settings', safeApi(data => applySettingsChange(() => settingsStore.update(data))), 'POST');
  app.api('/api/settings/reset', safeApi(() => applySettingsChange(() => settingsStore.reset())), 'POST');
  const PET_UNSUPPORTED = Object.freeze({ ok: true, supported: false });
  app.api('/api/mascot/pet/alert', safeApi(data => (petSupported ? desktopPet.pushAlert(settingsStore.read(), data) : PET_UNSUPPORTED)), 'POST');
  app.api('/api/mascot/pet/reset-pos', safeApi(() => {
    if (!petSupported) return PET_UNSUPPORTED;
    const next = settingsStore.update({ catDesktopPet: true });
    return desktopPet.resetPosition(next);
  }), 'POST');
  app.api('/api/mascot/assets', safeApi(data => buildMascotState(mascotOpts, { includeAssets: true, assetUrls: data?.assetUrls !== false })), 'POST');
  app.api('/api/mascot/quotes/save', safeApi(data => {
    saveCatQuotes(data?.quotes, mascotOpts); if (petSupported) desktopPet.sync(settingsStore.read());
    return buildMascotState(mascotOpts);
  }), 'POST');
  app.api('/api/mascot/quotes/reset', safeApi(() => {
    resetCatQuotes(mascotOpts); if (petSupported) desktopPet.sync(settingsStore.read());
    return buildMascotState(mascotOpts);
  }), 'POST');
  app.api('/api/mascot/skin', safeApi(data => {
    const r = saveCustomSkin(typeof data?.dataUri === 'string' ? data.dataUri : '', mascotOpts);
    if (!r.ok) return r;
    let curPrefs = settingsStore.read();
    if (!r.hasCustomSkin && curPrefs.catMascotTheme === 'custom') curPrefs = settingsStore.update({ catMascotTheme: 'auto' });
    if (petSupported) desktopPet.sync(curPrefs);
    return { ...buildMascotState(mascotOpts, { includeAssets: true, assetUrls: data?.assetUrls !== false }), hasCustomSkin: r.hasCustomSkin };
  }), 'POST');
  app.api('/api/mascot/sounds', safeApi(data => {
    saveCustomSounds(data, mascotOpts);
    if (petSupported) desktopPet.sync(settingsStore.read(), null, null, { soundBump: true });
    return buildMascotState(mascotOpts, { includeSounds: true, assetUrls: data?.assetUrls !== false });
  }), 'POST');
  app.api('/api/mascot/bond', safeApi(data => {
    const inPetCount = data?.petCount;
    const rawPetCount = typeof inPetCount === 'number' ? inPetCount : (typeof inPetCount === 'string' && inPetCount.length <= 64 ? inPetCount.trim() : null);
    const hasPetCount = rawPetCount != null && rawPetCount !== '' && typeof rawPetCount !== 'boolean' && Number.isFinite(Number(rawPetCount));
    const petCount = hasPetCount && Number(rawPetCount) >= 0
      ? saveCatBond(Math.min(1_000_000, Math.max(readCatBond(mascotOpts), Math.floor(Number(rawPetCount)))), mascotOpts)
      : bumpCatBond(data?.delta ?? 1, mascotOpts);
    return { ok: true, petCount };
  }), 'POST');

  const ready = app.run();
  installAsyncHostRoutes(app);
  await ready;
  const bootPrefs = settingsStore.read();
  if (bootPrefs.exportQuotaJson !== true) quotaExporter.clear();
  desktopPet.sync(bootPrefs);
  if (petSupported) {
    let bgPetBusy = false;
    let bgLastCtxLevel = 0;
    let bgLastCacheState = 'fresh';
    const bgQuotaFracs = new Map();
    let lastBgQuotaGroups = null;
    const EMPTY_REFILLED = Object.freeze([]);
    const trackBgQuota = (snap, prefs) => {
      if (prefs?.catRefillAlert === false) {
        if (bgQuotaFracs.size) bgQuotaFracs.clear();
        lastBgQuotaGroups = null;
        return EMPTY_REFILLED;
      }
      const groups = snap?.quotaGroups;
      if (!Array.isArray(groups)) return EMPTY_REFILLED;
      if (groups === lastBgQuotaGroups) return EMPTY_REFILLED;
      lastBgQuotaGroups = groups;
      let refilled = null;
      const gLen = Math.min(groups.length, 64);
      for (let gi = 0; gi < gLen; gi++) {
        const g = groups[gi];
        const bs = g?.buckets;
        if (!Array.isArray(bs)) continue;
        const bLen = Math.min(bs.length, 16);
        for (let bi = 0; bi < bLen; bi++) {
          const b = bs[bi];
          if (!b) continue;
          const frac = b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction;
          if (!Number.isFinite(frac)) continue;
          const gName = typeof g?.displayName === 'string' ? g.displayName : '';
          const bWin = typeof b?.window === 'string' ? b.window : '';
          const key = `${gName}|${bWin}`;
          const prev = bgQuotaFracs.get(key);
          if (bgQuotaFracs.size > 64 && !bgQuotaFracs.has(key)) bgQuotaFracs.clear();
          bgQuotaFracs.set(key, frac);
          if (prev !== undefined && prev < 0.995 && frac >= 0.999) {
            const label = (gName || '模型額度').replace(QUOTA_SUFFIX_RE, '');
            if (!refilled) refilled = [label];
            else if (!refilled.includes(label)) refilled.push(label);
          }
        }
      }
      return refilled || EMPTY_REFILLED;
    };
    const bgNum = (v, fb = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
    const evalBgCtxLevel = (snap, prefs) => {
      if (snap?.requestError?.kind === 'context_overflow') return 2;
      const ctxTok = bgNum(snap?.contextTokens, 0);
      const maxTok = bgNum(snap?.maxContextTokens, 0);
      if (!(ctxTok > 0 && maxTok > 0)) return 0;
      const ratio = ctxTok / maxTok;
      const critR = (bgNum(prefs?.contextCritPct, 90) || 90) / 100;
      const warnR = (bgNum(prefs?.contextWarnPct, 75) || 75) / 100;
      return ratio >= critR ? 2 : ratio >= warnR ? 1 : 0;
    };
    const evalBgCacheState = (snap, prefs, nowMs) => {
      const ctxTok = bgNum(snap?.contextTokens, 0);
      const lastStep = bgNum(snap?.lastStepEpochMs, 0);
      if (!(ctxTok > 0) || !(lastStep > 0)) return 'fresh';
      const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
      const idleSec = Math.max(0, (safeNow - lastStep) / 1000);
      const coldSec = (bgNum(prefs?.cacheColdMin, 4) || 4) * 60;
      const warnSec = (bgNum(prefs?.cacheWarnMin, 3) || 3) * 60;
      return idleSec >= coldSec ? 'cold' : idleSec >= warnSec ? 'warn' : 'fresh';
    };
    syncBaselineFn = (snap, nowMs = Date.now()) => {
      const p = snap?.prefs || settingsStore.read();
      bgLastCtxLevel = evalBgCtxLevel(snap, p);
      bgLastCacheState = evalBgCacheState(snap, p, nowMs);
      trackBgQuota(snap, p);
    };
    if (bootPrefs.catDesktopPet !== false || bootPrefs.catDesktopExternalBridge === true) {
      void readSelectedConversation(app.config?.conversationId || '').then(snap => { if (snap) syncBaselineFn(snap); }).catch(NOOP);
    }
    let bgLastSnapSig = '';
    let bgIdleSkip = 0;
    const bgPetTimer = setInterval(async () => {
      if (bgPetBusy) return;
      const nowMs = Date.now();
      if (nowMs < lastContextPollMs) lastContextPollMs = nowMs;
      const elapsedPoll = nowMs - lastContextPollMs;
      if (elapsedPoll >= 0 && elapsedPoll < 9000) return;
      const prefs = settingsStore.read();
      if (prefs.catDesktopPet === false && prefs.catDesktopExternalBridge !== true) {
        desktopPet.sync(prefs);
        if (elapsedPoll >= 60_000) quotaScheduler.setActive(false);
        return;
      }
      if (nowMs < lastActivityMs) lastActivityMs = nowMs;
      const isDeepIdle = (nowMs - lastActivityMs) >= PET_IDLE_SLEEP_MS;
      if (isDeepIdle) {
        quotaScheduler.setActive(false);
        if (++bgIdleSkip < 6) return; // 5s * 6 = 30s slow-poll while deeply idle
        bgIdleSkip = 0;
      } else {
        bgIdleSkip = 0;
      }
      const quietMs = Math.max(9000, (bgNum(prefs.pollIntervalMs, 1500) || 1500) * 5);
      if (elapsedPoll >= 0 && elapsedPoll < quietMs) return;
      bgPetBusy = true;
      try {
        const snap = await readSelectedConversation(lastConvId || app.config?.conversationId || '');
        if (!snap) return;
        const snapState = typeof snap.turnMetrics?.state === 'string' ? snap.turnMetrics.state : '';
        const snapSig = `${bgNum(snap.contextTokens, 0)}|${bgNum(snap.totalRequests, 0)}|${bgNum(snap.compactionCount, 0)}|${snapState}|${bgNum(snap.lastStepEpochMs, 0)}`;
        if (snapSig !== bgLastSnapSig) {
          bgLastSnapSig = snapSig;
          lastActivityMs = nowMs;
          quotaScheduler.setActive(true);
        }
        let voiceOpts = null;
        const getVoiceOpts = () => voiceOpts || (voiceOpts = { persona: prefs.catSoulPersona || 'catgirl', userCall: prefs.catUserCall || '主人' });
        const ctxLevel = evalBgCtxLevel(snap, prefs);
        if (prefs.catAutoChatter !== false && prefs.showContextWarnings !== false && ctxLevel > bgLastCtxLevel) {
          lastBgCtxAlertEpoch++;
          const hasLimit = snap.maxContextTokens > 0;
          const pct = hasLimit ? Math.min(100, Math.round((snap.contextTokens / snap.maxContextTokens) * 100)) : 100;
          const overflowMsg = snap.requestError?.kind === 'context_overflow' && !hasLimit
            ? '主人小心！上下文已經超出模型上限啦，趕快開新對話或壓縮一下喵！'
            : `主人小心！上下文已經 ${pct}% 快滿出來啦，趕快開新對話或壓縮一下喵！`;
          desktopPet.pushAlert(prefs, ctxLevel >= 2 ? {
            tag: '上下文警報',
            text: applySoulVoice(overflowMsg, getVoiceOpts()),
            tone: 'error',
            sound: true,
          } : {
            tag: '上下文提醒',
            text: applySoulVoice(`提醒一下～上下文已經用掉 ${pct}% 囉，記得適時整理對話喵！`, getVoiceOpts()),
            tone: 'warn',
            sound: false,
          });
        }
        bgLastCtxLevel = ctxLevel;
        const cacheState = evalBgCacheState(snap, prefs, nowMs);
        if (prefs.catAutoChatter !== false && prefs.showCacheWarnings !== false && cacheState !== bgLastCacheState && (cacheState === 'warn' || cacheState === 'cold')) {
          lastBgCacheAlertEpoch++;
          const hitPct = snap.contextTokens > 0 ? Math.max(0, Math.min(100, Math.round(((snap.cachedIn || 0) / snap.contextTokens) * 100))) : 0;
          desktopPet.pushAlert(prefs, cacheState === 'cold' ? {
            tag: '快取已冷卻',
            text: applySoulVoice('嗚嗚……快取已經過期冷卻囉，下一輪會重新讀取上下文喵～', getVoiceOpts()),
            tone: 'warn',
            sound: false,
          } : {
            tag: '快取將過期',
            text: applySoulVoice(hitPct > 0 ? `主人注意！目前 ${hitPct}% 快取快要冷卻過期囉，現在續問最省額度喵！` : '主人注意！目前的對話快取快要冷卻過期囉，現在續問就能開始省額度喵！', getVoiceOpts()),
            tone: 'warn',
            sound: true,
          });
        }
        bgLastCacheState = cacheState;
        const refilled = trackBgQuota(snap, prefs);
        if (prefs.catRefillAlert !== false && refilled.length) {
          lastBgRefillEpoch++;
          desktopPet.pushAlert(prefs, {
            tag: '滿血復活',
            text: applySoulVoice(`叮咚！${refilled.length > 1 ? `${refilled[0]} 等 ${refilled.length} 組` : refilled[0]} 額度滿血復活到 100% 囉，主人又可以盡情開工了喵！✨`, getVoiceOpts()),
            tone: 'normal',
            sound: true,
          });
        }
      } catch {
      } finally {
        bgPetBusy = false;
      }
    }, 5000);
    bgPetTimer.unref?.();
    app.bgPetTimer = bgPetTimer;
  }
  return app;
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  installEpipeGuard();
  if (process.env.ANTIGRAVITY_LS_ADDRESS || process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    let stopping = false;
    let activeApp = null;
    const shutdown = (reason) => {
      if (stopping) return;
      stopping = true;
      if (activeApp?.bgPetTimer) clearInterval(activeApp.bgPetTimer);
      if (activeApp?.quotaIdleTimer) clearTimeout(activeApp.quotaIdleTimer);
      quotaScheduler.dispose();
      desktopPet.stop({ quietReload: reason === '外掛檔案已變更', immediate: true });
      stopLsWatchdog();
      stopWatching();
      console.log('[agy-sidebar] 正在重啟/停止：', redactSensitiveText(reason));
      process.exit(0);
    };
    const stopWatching = startSelfReloadWatcher(sidecarDir, () => void shutdown('外掛檔案已變更'));
    const stopLsWatchdog = startLsWatchdog(process.env.ANTIGRAVITY_LS_ADDRESS, shutdown);
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void shutdown(signal));
    if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) activeApp = await startPanel();
  }
}
