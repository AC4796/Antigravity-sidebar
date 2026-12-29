import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileStampKey, isUncPath, readJsonFile, stampByteSize } from './json_store.mjs';
import { redactSensitiveText } from './errors.mjs';

const MAX_FLOW_STATE_BYTES = 2_097_152;

const VALID_AUTH = new Set(['logged_in', 'needs_attention', 'logged_out', 'unknown']);
const CTRL_RE = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g;
const MISS_RECHECK_MS = 10_000;

const VALID_FLOW_MODES = new Set(['image', 'video', 'music', 'whisk', 'animate', 'research', 'colab']);
const DEFAULT_FLOW_MODE_MODEL = Object.freeze({ video: 'Video', music: 'Flow Music', whisk: 'Google Whisk', animate: 'Whisk Animate', research: 'Gemini Deep Research', colab: 'Google Colab', image: 'Image' });
const FLOW_MODE_LABEL = Object.freeze({ video: '影片', music: '音樂', whisk: 'Whisk 混圖', animate: 'Whisk 動畫', research: '深度研究', colab: 'Colab 運算', image: '圖片' });
const VALID_COLAB_STATUS = new Set(['running', 'queued', 'connected', 'completed', 'failed', 'idle']);
const EMPTY_OBJ = Object.freeze({});
const EMPTY_ARR = Object.freeze([]);
const PRODUCT_DIRS = Object.freeze(['antigravity', 'antigravity-ide', 'antigravity-cli']);
function normFlowMode(m) { return VALID_FLOW_MODES.has(m) ? m : 'image'; }

function cleanStr(v, maxLen = 120) {
  if (typeof v !== 'string' || !v) return '';
  const cap = maxLen * 8;
  const raw = v.length > cap ? v.slice(0, cap) : v;
  let s = raw.replace(CTRL_RE, ' ').trim();
  if (s.length > maxLen) {
    const last = s.charCodeAt(maxLen - 1);
    s = s.slice(0, (last >= 0xD800 && last <= 0xDBFF) ? maxLen - 1 : maxLen).trimEnd();
  }
  return s;
}
function nonNegInt(v, fb) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : fb;
  if (typeof v !== 'string' || v.length > 64) return fb;
  const t = v.trim();
  if (!t) return fb;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fb;
}

export function defaultGoogleFlowStatePaths(dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
  const out = [];
  const pushUnique = p => { if (p && !out.includes(p)) out.push(p); };
  const dirStr = typeof dataDir === 'string' && !dataDir.includes('\0') && !isUncPath(dataDir) ? dataDir.trim() : '';
  if (dirStr) {
    const root = resolve(dirStr);
    let found = false;
    for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
      if (basename(dir) === 'sidecar_data') {
        pushUnique(join(dirname(dir), 'plugin_data', 'google-flow', 'state.json'));
        pushUnique(join(dirname(dir), 'plugin_data', 'agy-sidebar', 'state.json'));
        found = true;
        break;
      }
    }
    if (!found) {
      pushUnique(join(root, 'plugin_data', 'google-flow', 'state.json'));
      pushUnique(join(root, 'plugin_data', 'agy-sidebar', 'state.json'));
    }
  }
  const rawHome = homedir();
  const home = typeof rawHome === 'string' && !rawHome.includes('\0') && !isUncPath(rawHome) ? rawHome : '';
  if (home) for (const product of PRODUCT_DIRS) {
    pushUnique(join(home, '.gemini', product, 'plugin_data', 'google-flow', 'state.json'));
    pushUnique(join(home, '.gemini', product, 'plugin_data', 'agy-sidebar', 'state.json'));
  }
  return out;
}

export function summarizeGoogleFlowState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const auth = raw.auth && typeof raw.auth === 'object' && !Array.isArray(raw.auth) ? raw.auth : EMPTY_OBJ;
  const acc = raw.account && typeof raw.account === 'object' && !Array.isArray(raw.account) ? raw.account : EMPTY_OBJ;
  const rawAuth = typeof auth.status === 'string' && auth.status.length <= 64 ? auth.status.trim() : 'unknown';
  const authStatus = VALID_AUTH.has(rawAuth) ? rawAuth : 'unknown';
  const credits = nonNegInt(acc.credits, null);
  const rawResetAt = typeof acc.creditsResetAt === 'string' && acc.creditsResetAt.length <= 128 ? acc.creditsResetAt.trim().slice(0, 64) : '';
  const creditsResetAt = rawResetAt && Number.isFinite(Date.parse(rawResetAt)) ? rawResetAt : null;
  const activeProject = cleanStr(acc.activeProjectTitle, 64);
  const lastSyncedAt = cleanStr(acc.lastSyncedAt, 64) || null;
  const rawLastError = cleanStr(acc.lastError, 180) || (authStatus === 'needs_attention' ? cleanStr(auth.notes, 180) : '');
  const lastError = rawLastError ? cleanStr(redactSensitiveText(rawLastError), 180) : '';

  let runningJobs = 0;
  let queuedJobs = 0;
  let completedJobs = 0;
  let failedJobs = 0;
  let activeJob = null;
  let latestDone = null;
  let colabRunning = 0;
  let colabQueued = 0;
  let colabCompleted = 0;
  let colabFailed = 0;
  let colabActive = null;
  let colabLatest = null;

  const jobs = Array.isArray(raw.jobs) ? raw.jobs : EMPTY_ARR;
  const jobLimit = jobs.length > 5000 ? 5000 : jobs.length;
  const parseColabJob = (j, st) => {
    const rawOut = cleanStr(j.outputPreview || j.colabOutput || j.stdout || j.output, 200);
    const rawMsg = cleanStr(j.progress?.message || j.message, 96);
    const rawErr = cleanStr(j.error, 120);
    return Object.freeze({
      status: st,
      notebook: cleanStr(j.notebook || j.notebookTitle || j.title || j.prompt || j.colabNotebookUrl, 80),
      runtime: cleanStr(j.runtime || j.colabRuntime || j.accelerator || j.gpuName || j.model, 28) || 'CPU',
      cellIndex: nonNegInt(j.cellIndex, 0),
      cellCount: nonNegInt(j.cellCount, 0),
      percent: Math.min(100, nonNegInt(j.progress?.percent ?? j.percent, st === 'completed' ? 100 : 0)),
      message: rawMsg ? cleanStr(redactSensitiveText(rawMsg), 96) : '',
      outputPreview: rawOut ? cleanStr(redactSensitiveText(rawOut), 200) : '',
      error: rawErr ? cleanStr(redactSensitiveText(rawErr), 120) : '',
      updatedAt: cleanStr(j.updatedAt, 40) || cleanStr(j.createdAt, 40),
    });
  };
  for (let i = 0; i < jobLimit; i++) {
    const j = jobs[i];
    if (!j || typeof j !== 'object') continue;
    const st = j.status;
    const isColab = j.mode === 'colab';
    if (isColab) {
      if (st === 'running') { colabRunning++; if (!colabActive || colabActive.status !== 'running') colabActive = parseColabJob(j, 'running'); }
      else if (st === 'queued') { colabQueued++; if (!colabActive) colabActive = parseColabJob(j, 'queued'); }
      else if (st === 'completed') { colabCompleted++; if (!colabLatest) colabLatest = parseColabJob(j, 'completed'); }
      else if (st === 'failed') { colabFailed++; if (!colabLatest) colabLatest = parseColabJob(j, 'failed'); }
    }
    if (st === 'running') {
      runningJobs++;
      if (!activeJob || activeJob.status !== 'running') {
        const mode = normFlowMode(j.mode);
        activeJob = Object.freeze({
          mode,
          modeLabel: FLOW_MODE_LABEL[mode],
          model: cleanStr(j.model, 48) || DEFAULT_FLOW_MODE_MODEL[mode],
          status: 'running',
          percent: Math.min(100, nonNegInt(j.progress?.percent, 0)),
          stage: cleanStr(j.progress?.stage, 32),
          message: (() => { const m = cleanStr(j.progress?.message, 96); return m ? cleanStr(redactSensitiveText(m), 96) : ''; })(),
          creditsCost: nonNegInt(j.creditsCost, 0),
        });
      }
    } else if (st === 'queued') {
      queuedJobs++;
      if (!activeJob) {
        const mode = normFlowMode(j.mode);
        activeJob = Object.freeze({
          mode,
          modeLabel: FLOW_MODE_LABEL[mode],
          model: cleanStr(j.model, 48) || DEFAULT_FLOW_MODE_MODEL[mode],
          status: 'queued',
          percent: 0,
          stage: 'queued',
          message: (() => { const m = cleanStr(j.progress?.message, 96); return m ? cleanStr(redactSensitiveText(m), 96) : '等待執行'; })(),
          creditsCost: nonNegInt(j.creditsCost, 0),
        });
      }
    } else if (st === 'completed') {
      completedJobs++;
      if (!latestDone) {
        const mode = normFlowMode(j.mode);
        latestDone = Object.freeze({
          mode,
          modeLabel: FLOW_MODE_LABEL[mode],
          model: cleanStr(j.model, 48) || DEFAULT_FLOW_MODE_MODEL[mode],
          status: 'completed',
          updatedAt: cleanStr(j.updatedAt, 40) || cleanStr(j.createdAt, 40),
          creditsCost: nonNegInt(j.creditsCost, 0),
          error: '',
        });
      }
    } else if (st === 'failed') {
      failedJobs++;
      if (!latestDone) {
        const mode = normFlowMode(j.mode);
        const rawJobErr = cleanStr(j.error, 120) || cleanStr(j.progress?.message, 120);
        latestDone = Object.freeze({
          mode,
          modeLabel: FLOW_MODE_LABEL[mode],
          model: cleanStr(j.model, 48) || DEFAULT_FLOW_MODE_MODEL[mode],
          status: 'failed',
          updatedAt: cleanStr(j.updatedAt, 40) || cleanStr(j.createdAt, 40),
          creditsCost: 0,
          error: rawJobErr ? cleanStr(redactSensitiveText(rawJobErr), 120) : '',
        });
      }
    }
  }

  const rawColab = raw.colab && typeof raw.colab === 'object' && !Array.isArray(raw.colab) ? raw.colab : null;
  const colabPick = colabActive || colabLatest;
  let colab = null;
  if (rawColab || colabPick) {
    const rcStatus = typeof rawColab?.status === 'string' && VALID_COLAB_STATUS.has(rawColab.status.trim()) ? rawColab.status.trim() : '';
    const rcUpdatedAt = cleanStr(rawColab?.updatedAt, 40);
    const rcTs = rcUpdatedAt ? Date.parse(rcUpdatedAt) : NaN;
    const pickTs = colabPick?.updatedAt ? Date.parse(colabPick.updatedAt) : NaN;
    const preferRawColab = Boolean(
      !colabActive &&
      rawColab &&
      (!colabPick || (Number.isFinite(rcTs) && (!Number.isFinite(pickTs) || rcTs >= pickTs)))
    );
    const rcOut = cleanStr(rawColab?.outputPreview || rawColab?.stdout || rawColab?.output, 200);
    const rcMsg = cleanStr(rawColab?.message, 96);
    const rcErr = cleanStr(rawColab?.error, 120);
    const rcNotebook = cleanStr(rawColab?.notebook || rawColab?.notebookTitle, 80);
    const rcRuntime = cleanStr(rawColab?.runtime || rawColab?.accelerator || rawColab?.gpuName, 28);
    if (preferRawColab) {
      const cStatus = rcStatus || 'idle';
      colab = Object.freeze({
        status: cStatus,
        notebook: rcNotebook,
        runtime: rcRuntime || 'CPU',
        cellIndex: nonNegInt(rawColab?.cellIndex, 0),
        cellCount: nonNegInt(rawColab?.cellCount, 0),
        percent: Math.min(100, nonNegInt(rawColab?.percent, cStatus === 'completed' ? 100 : 0)),
        message: rcMsg ? cleanStr(redactSensitiveText(rcMsg), 96) : '',
        outputPreview: rcOut ? cleanStr(redactSensitiveText(rcOut), 200) : '',
        error: rcErr ? cleanStr(redactSensitiveText(rcErr), 120) : '',
        updatedAt: rcUpdatedAt,
        runningJobs: colabRunning,
        queuedJobs: colabQueued,
        completedJobs: colabCompleted,
        failedJobs: colabFailed,
      });
    } else {
      const cStatus = colabActive?.status || rcStatus || colabLatest?.status || 'idle';
      colab = Object.freeze({
        status: cStatus,
        notebook: colabPick?.notebook || rcNotebook,
        runtime: colabPick?.runtime || rcRuntime || 'CPU',
        cellIndex: colabPick?.cellIndex || nonNegInt(rawColab?.cellIndex, 0),
        cellCount: colabPick?.cellCount || nonNegInt(rawColab?.cellCount, 0),
        percent: colabPick ? colabPick.percent : Math.min(100, nonNegInt(rawColab?.percent, cStatus === 'completed' ? 100 : 0)),
        message: colabPick?.message || (rcMsg ? cleanStr(redactSensitiveText(rcMsg), 96) : ''),
        outputPreview: colabPick?.outputPreview || (rcOut ? cleanStr(redactSensitiveText(rcOut), 200) : ''),
        error: colabPick?.error || (rcErr ? cleanStr(redactSensitiveText(rcErr), 120) : ''),
        updatedAt: colabPick?.updatedAt || rcUpdatedAt,
        runningJobs: colabRunning,
        queuedJobs: colabQueued,
        completedJobs: colabCompleted,
        failedJobs: colabFailed,
      });
    }
  }

  return Object.freeze({
    authStatus,
    credits,
    creditsResetAt,
    activeProject,
    lastSyncedAt,
    lastError,
    runningJobs,
    queuedJobs,
    completedJobs,
    failedJobs,
    activeJob,
    latestDone,
    colab,
  });
}

export function createGoogleFlowReader(opts) {
  const o = opts && typeof opts === 'object' ? opts : EMPTY_OBJ;
  const statePaths = o.statePaths !== undefined ? o.statePaths : defaultGoogleFlowStatePaths();
  const rawNowFn = typeof o.nowFn === 'function' ? o.nowFn : Date.now;
  const nowFn = rawNowFn === Date.now ? Date.now : () => { try { const ts = rawNowFn(); return Number.isFinite(ts) ? ts : Date.now(); } catch { return Date.now(); } };
  const paths = Array.isArray(statePaths) ? statePaths : (typeof statePaths === 'string' && statePaths.length <= 2048 && statePaths.trim() && !statePaths.includes('\0') && !isUncPath(statePaths) ? [statePaths.trim()] : EMPTY_ARR);
  let resolvedPath = '';
  let resolvedIdx = -1;
  let lastStamp = '';
  let cached = null;
  let lastMissAt = 0;
  let lastPromoteAt = 0;
  const badPromoteStamps = new Map();

  function read() {
    if (resolvedPath) {
      if (resolvedIdx > 0) {
        const now = nowFn();
        if (now < lastPromoteAt || now - lastPromoteAt >= MISS_RECHECK_MS) {
          lastPromoteAt = now;
          for (let i = 0; i < resolvedIdx; i++) {
            const hp = paths[i];
            if (typeof hp !== 'string' || !hp || isUncPath(hp)) continue;
            const hStamp = fileStampKey(hp);
            if (!hStamp || badPromoteStamps.get(hp) === hStamp || stampByteSize(hStamp) > MAX_FLOW_STATE_BYTES) continue;
            try {
              const hParsed = summarizeGoogleFlowState(readJsonFile(hp, MAX_FLOW_STATE_BYTES));
              if (hParsed) {
                badPromoteStamps.delete(hp);
                resolvedPath = hp;
                resolvedIdx = i;
                lastStamp = hStamp;
                cached = hParsed;
                return cached;
              }
              badPromoteStamps.set(hp, hStamp);
            } catch (err) {
              if (err instanceof SyntaxError || err?.code === 'ELOOP' || err?.code === 'EFBIG') badPromoteStamps.set(hp, hStamp);
              continue;
            }
          }
        }
      }
      const stamp = fileStampKey(resolvedPath);
      if (stamp) {
        if (stamp === lastStamp) return cached;
        if (stampByteSize(stamp) > MAX_FLOW_STATE_BYTES) { lastStamp = stamp; return cached; }
        try {
          const parsed = summarizeGoogleFlowState(readJsonFile(resolvedPath, MAX_FLOW_STATE_BYTES));
          if (parsed) {
            cached = parsed;
            lastStamp = stamp;
          } else if (!cached) {
            lastStamp = stamp;
          }
          return cached;
        } catch (err) {
          if (err instanceof SyntaxError) lastStamp = stamp;
          else if (err?.code === 'ELOOP' || err?.code === 'EFBIG') lastStamp = stamp;
          return cached;
        }
      }
      resolvedPath = '';
      resolvedIdx = -1;
      lastStamp = '';
      cached = null;
    }
    const now = nowFn();
    if (lastMissAt > 0 && now >= lastMissAt && now - lastMissAt < MISS_RECHECK_MS) return null;
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      if (typeof p !== 'string' || !p || isUncPath(p)) continue;
      const stamp = fileStampKey(p);
      if (!stamp || stampByteSize(stamp) > MAX_FLOW_STATE_BYTES) continue;
      try {
        const parsed = summarizeGoogleFlowState(readJsonFile(p, MAX_FLOW_STATE_BYTES));
        if (!parsed) continue;
        resolvedPath = p;
        resolvedIdx = i;
        lastStamp = stamp;
        cached = parsed;
        lastMissAt = 0;
        lastPromoteAt = now;
        return cached;
      } catch {
        continue;
      }
    }
    lastMissAt = now;
    return null;
  }

  return { read };
}
