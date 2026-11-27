import { readdirSync, readFileSync, statSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSidebarHtml, PANEL_VERSION } from './sidebar_ui.mjs';
import { readConversationSnapshot, readConversationUsage } from './conversation_db.mjs';
import { createSettingsStore } from './settings.mjs';
import { summarizeGeneration } from './metrics.mjs';
import { classifyRequestError } from './errors.mjs';
import { createSqliteSnapshotCache } from './sqlite_cache.mjs';
import { startLsWatchdog } from './ls_watchdog.mjs';
import { loopbackFetch } from './loopback_fetch.mjs';
import { startSelfReloadWatcher } from './reload.mjs';
import { installAsyncHostRoutes, installEpipeGuard } from './host_bridge.mjs';
import { createUsageHistory } from './usage_history.mjs';

const sidecarDir = dirname(fileURLToPath(import.meta.url));
const pluginVersion = (() => {
  try {
    return JSON.parse(readFileSync(resolve(sidecarDir, '../../plugin.json'), 'utf8')).version || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

const settingsStore = createSettingsStore();

function conversationDirectories(dataDir) {
  if (dataDir) {
    const root = resolve(dataDir);
    for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
      if (basename(dir) === 'sidecar_data') return [join(dirname(dir), 'conversations')];
    }
    return [join(root, 'conversations')];
  }
  return ['antigravity', 'antigravity-ide', 'antigravity-cli'].map(product =>
    join(homedir(), '.gemini', product, 'conversations'));
}

const conversationDirs = conversationDirectories(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR);

const NO_QUOTA = { quotaGroups: [], cloudPaygo: false, quotaStaleAt: null };
let cachedQuota = null;
let lastQuotaFetchMs = 0;
const QUOTA_TTL_MS = 10_000;
let quotaPromise = null;

async function fetchQuota(force = false) {
  const now = Date.now();
  if (!force && cachedQuota && now - lastQuotaFetchMs < QUOTA_TTL_MS) {
    return { ...cachedQuota, quotaStaleAt: null };
  }
  if (quotaPromise) return quotaPromise;
  quotaPromise = loadQuota();
  try { return await quotaPromise; }
  finally { quotaPromise = null; }
}

async function loadQuota() {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const fallback = () => (cachedQuota ? { ...cachedQuota, quotaStaleAt: lastQuotaFetchMs || null } : NO_QUOTA);
  if (!lsAddr || !csrf) return fallback();
  const request = method => loopbackFetch(`http://${lsAddr}/exa.language_server_pb.LanguageServerService/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-codeium-csrf-token': csrf },
    body: '{}',
    signal: AbortSignal.timeout(3000),
  });
  try {
    const res = await request('RetrieveUserQuotaSummary');
    if (!res.ok) return fallback();
    const data = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return fallback();
    const groups = data?.response?.groups ?? data?.groups;
    const quotaGroups = Array.isArray(groups) ? groups : [];
    let cloudPaygo = false;
    if (quotaGroups.length === 0) {
      cloudPaygo = cachedQuota?.cloudPaygo ?? false;
      try {
        const status = await request('GetUserStatus');
        if (status.ok) cloudPaygo = (await status.json())?.userStatus?.userTier?.id === 'agy-business-paygo-tier';
      } catch {}
    }
    cachedQuota = { quotaGroups, cloudPaygo };
    lastQuotaFetchMs = Date.now();
    return { ...cachedQuota, quotaStaleAt: null };
  } catch {
    return fallback();
  }
}

function resolveConversationDb(id, allowLatest = false) {
  if (id) {
    if (typeof id !== 'string' || !/^[0-9a-zA-Z_-]+$/.test(id)) return null;
    for (const dir of conversationDirs) {
      const path = join(dir, `${id}.db`);
      if (statSync(path, { throwIfNoEntry: false })?.isFile()) return path;
    }
    return null;
  }
  if (!allowLatest) return null;
  const dir = conversationDirs.find(path => statSync(path, { throwIfNoEntry: false })?.isDirectory());
  if (!dir) return null;
  let latest = null, newest = -Infinity;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.db')) continue;
    const path = join(dir, file);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.mtimeMs > newest) { latest = path; newest = stat.mtimeMs; }
  }
  return latest;
}

async function makeEmptyContextResult(health = null, forceQuota = false) {
  return {
    health,
    uiVersion: PANEL_VERSION,
    prefsVersion: settingsStore.version(),
    prefs: settingsStore.read(),
    modelName: '',
    totalRequests: 0,
    turnQueue: null,
    turnMetrics: null,
    requestError: classifyRequestError(),
    generation: summarizeGeneration(),
    cachedIn: 0,
    uncachedIn: 0,
    contextTokens: 0,
    maxContextTokens: 0,
    lastStepEpochMs: 0,
    turn0Tokens: 0,
    totalOutputTokens: 0,
    totalThinkingTokens: 0,
    ...await fetchQuota(forceQuota),
  };
}

const ACTIVE_CONV_TTL_MS = 60_000;
const recentActiveConversations = new Map();
function touchActiveConversation(id) {
  if (typeof id === 'string' && /^[0-9a-zA-Z_-]+$/.test(id)) {
    const now = Date.now();
    recentActiveConversations.set(id, now);
    if (recentActiveConversations.size > 16) {
      const cutoff = now - ACTIVE_CONV_TTL_MS;
      for (const [entryId, seenAt] of recentActiveConversations) {
        if (seenAt < cutoff) recentActiveConversations.delete(entryId);
      }
    }
  }
}
function getActiveConversationIds() {
  const cutoff = Date.now() - ACTIVE_CONV_TTL_MS;
  for (const [id, seenAt] of recentActiveConversations) {
    if (seenAt < cutoff) recentActiveConversations.delete(id);
  }
  return [...recentActiveConversations.keys()];
}

const conversationCache = createSqliteSnapshotCache(readConversationSnapshot);

const usageHistory = createUsageHistory({
  directories: conversationDirs,
  readRequests: readConversationUsage,
  getActiveIds: getActiveConversationIds,
});

export async function readSelectedConversation(convId, { forceQuota = false } = {}) {
  touchActiveConversation(convId);
  const dbPath = resolveConversationDb(convId, false);
  const prefs = settingsStore.read();
  if (!dbPath) {
    const hasDir = conversationDirs.some(dir => statSync(dir, { throwIfNoEntry: false })?.isDirectory());
    return makeEmptyContextResult(hasDir ? null : { code: 'S3' }, forceQuota);
  }
  touchActiveConversation(basename(dbPath, '.db'));
  const snapshot = conversationCache.read(dbPath, prefs.showTurnMetrics !== false);
  const health = conversationCache.health(dbPath);
  if (!snapshot) return makeEmptyContextResult(health, forceQuota);
  return {
    health,
    uiVersion: PANEL_VERSION,
    prefsVersion: settingsStore.version(),
    ...snapshot,
    prefs,
    ...await fetchQuota(forceQuota),
  };
}

export async function inspectUsage(prefs = settingsStore.read(), activeConversationId = '', force = false) {
  if (prefs.showUsageActivity === false && prefs.showModelUsage === false) return { enabled: false };
  return { enabled: true, ...await usageHistory.read({ activeId: activeConversationId, force }) };
}

export const UI_HTML = createSidebarHtml({ version: pluginVersion });

export async function startPanel(loadSdk = () => import('sidecar_sdk'), env = process.env) {
  if (!env.ANTIGRAVITY_SIDECAR_UI_TOKEN?.trim()) {
    console.error('[agy-sidebar] 側邊欄未啟動：宿主未提供授權權杖');
    return null;
  }
  const { SidecarApp } = await loadSdk();
  const app = new SidecarApp();
  app.page('/', () => UI_HTML);
  app.page('/ui.html', () => UI_HTML);
  app.api('/api/context', () => ({
    status: 405,
    headers: { Allow: 'POST' },
    contentType: 'application/json',
    body: JSON.stringify({ uiVersion: PANEL_VERSION }),
  }), 'GET');
  const resolveConversationId = data =>
    (typeof data?.conversationId === 'string' && data.conversationId.trim()) || app.config?.conversationId || '';
  app.api('/api/context', async (data) =>
    readSelectedConversation(resolveConversationId(data), { forceQuota: data?.forceQuota === true }), 'POST');
  app.api('/api/usage', (data) =>
    inspectUsage(settingsStore.read(), resolveConversationId(data), data?.force === true), 'POST');
  app.api('/api/settings', (data) => settingsStore.update(data), 'POST');
  app.api('/api/settings/reset', () => settingsStore.reset(), 'POST');
  const ready = app.run();
  installAsyncHostRoutes(app);
  await ready;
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
    const shutdown = async (reason) => {
      if (stopping) return;
      stopping = true;
      stopLsWatchdog();
      stopWatching();
      console.log('[agy-sidebar] 正在重啟/停止：', reason);
      process.exit(0);
    };
    const stopWatching = startSelfReloadWatcher(sidecarDir, () => void shutdown('外掛檔案已變更'));
    const stopLsWatchdog = startLsWatchdog(process.env.ANTIGRAVITY_LS_ADDRESS, shutdown);
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void shutdown(signal));
    if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) await startPanel();
  }
}
