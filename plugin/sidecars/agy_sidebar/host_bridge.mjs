import { execFile } from 'node:child_process';
import { isUncPath } from './json_store.mjs';
import { redactSensitiveText } from './errors.mjs';

// sidecar_sdk runs `agentapi` with execFileSync for its built-in /_sidecar/* routes.
// The panel preload calls get-conversation-metadata on every conversation switch,
// which could block this sidecar for ~20 s. Same commands, async.
const CTRL_RE = /[\x00-\x1f\x7f]+/g;
const HAS_CTRL_RE = /[\x00-\x1f\x7f]/;

export function runAgentApi(args, opts) {
  const o = opts && typeof opts === 'object' ? opts : EMPTY_OBJ;
  const safeArgs = Array.isArray(args) ? args : EMPTY_ARR;
  const env = o.env && typeof o.env === 'object' ? o.env : process.env;
  const safeTimeout = Number.isFinite(o.timeout) && o.timeout > 0 ? Math.max(1, Math.min(Math.floor(o.timeout), 2_147_483_647)) : 30_000;
  const execFileImpl = typeof o.execFileImpl === 'function' ? o.execFileImpl : execFile;
  const projectId = typeof o.projectId === 'string' ? o.projectId.slice(0, 1600).replace(CTRL_RE, '').trim().slice(0, 200) : '';
  const childEnv = (projectId && projectId !== env.ANTIGRAVITY_PROJECT_ID) ? { ...env, ANTIGRAVITY_PROJECT_ID: projectId } : env;
  const rawExe = typeof env.ANTIGRAVITY_AGENTAPI_EXE === 'string' && env.ANTIGRAVITY_AGENTAPI_EXE.length <= 2048 && !env.ANTIGRAVITY_AGENTAPI_EXE.includes('\0') ? env.ANTIGRAVITY_AGENTAPI_EXE.trim() : '';
  const exe = rawExe && !HAS_CTRL_RE.test(rawExe) && !isUncPath(rawExe) ? rawExe : '';
  const file = exe || 'agentapi';
  const execArgs = exe ? ['agentapi', ...safeArgs] : safeArgs;
  return new Promise((resolve, reject) => {
    execFileImpl(file, execArgs, { encoding: 'utf-8', env: childEnv, windowsHide: true, timeout: safeTimeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) { if (typeof err.message === 'string' && err.message) { try { err.message = redactSensitiveText(err.message); } catch {} } reject(err); return; }
      try {
        const raw = typeof stdout === 'string' ? stdout : Buffer.isBuffer(stdout) ? stdout.toString('utf8') : '';
        const out = (raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw).trim();
        resolve(out ? JSON.parse(out) : {});
      } catch (parseErr) {
        if (typeof parseErr?.message === 'string' && parseErr.message) { try { parseErr.message = redactSensitiveText(parseErr.message); } catch {} }
        reject(parseErr);
      }
    });
  });
}

// Call after app.run(): the SDK looks up handlers per request, so these replace its sync ones.
const SAFE_MODEL_RE = /^[a-zA-Z0-9._:/][a-zA-Z0-9._:/-]*$/;
const SAFE_CONV_RE = /^(?:[a-zA-Z0-9_][a-zA-Z0-9_-]*)?$/;
const LEADING_DASH_RE = /^-+/;
const NUL_RE = /\x00+/g;
const EMPTY_OBJ = Object.freeze({});
const EMPTY_ARR = Object.freeze([]);
const safeArg = (v, re, fb = '') => { if (typeof v === 'string' && v.length > 1024) return fb; if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) return fb; const s = String(v).trim(); return s.length <= 256 && re.test(s) ? s : fb; };
export const safeMessageArg = v => { let raw; try { raw = String(v ?? ''); } catch { raw = ''; } if (raw.length > 262_144) raw = raw.slice(0, 262_144); const s = raw.replace(NUL_RE, ''); return s.startsWith('-') ? ' ' + s : s; };

const optProject = data => (typeof data.projectId === 'string' && data.projectId.length <= 1600 && data.projectId.trim() ? { projectId: data.projectId } : null);

export function installAsyncHostRoutes(app, options = EMPTY_OBJ) {
  if (!app || typeof app.api !== 'function') return;
  if (!options || typeof options !== 'object') options = EMPTY_OBJ;
  const run = (args, extra) => runAgentApi(args, extra ? { ...options, ...extra } : options);
  app.api('/_sidecar/send-message', (raw) => {
    const data = raw && typeof raw === 'object' ? raw : EMPTY_OBJ;
    const args = ['send-message'];
    const rawTitle = typeof data.title === 'string' && data.title.length <= 1600 ? String(data.title).replace(NUL_RE, '').trim().replace(LEADING_DASH_RE, '').trim().replace(CTRL_RE, ' ').trim().slice(0, 200) : (typeof data.title === 'string' ? data.title.slice(0, 1600).replace(NUL_RE, '').trim().replace(LEADING_DASH_RE, '').trim().replace(CTRL_RE, ' ').trim().slice(0, 200) : '');
    const title = rawTitle.replace(LEADING_DASH_RE, '').trim();
    if (title) args.push('--title', title);
    args.push(safeArg(data.conversationId, SAFE_CONV_RE), safeMessageArg(data.message));
    return run(args, optProject(data));
  }, 'POST');
  app.api('/_sidecar/new-conversation', (raw) => {
    const data = raw && typeof raw === 'object' ? raw : EMPTY_OBJ;
    return run(['new-conversation', '--model', safeArg(data.model, SAFE_MODEL_RE, 'flash'), safeMessageArg(data.message)], optProject(data));
  }, 'POST');
  app.api('/_sidecar/get-conversation-metadata', (raw) => {
    const data = raw && typeof raw === 'object' ? raw : EMPTY_OBJ;
    return run(['get-conversation-metadata', safeArg(data.conversationId, SAFE_CONV_RE)]);
  }, 'POST');
}

// The host may close our stdio pipes; a stray EPIPE must not take the sidecar down
// (restart_policy: always would restart the sidebar unnecessarily).
const isEpipe = err => err?.code === 'EPIPE' || err?.code === 'ERR_STREAM_DESTROYED';
export function installEpipeGuard(proc = process) {
  if (!proc || typeof proc !== 'object') return;
  for (const stream of [proc.stdout, proc.stderr]) {
    stream?.on?.('error', err => { if (!isEpipe(err)) throw err; });
  }
  const fatal = err => {
    if (isEpipe(err)) return;
    try { console.error('[agy-sidebar] 嚴重錯誤：', redactSensitiveText(err?.stack || err?.message || String(err))); } catch {}
    proc.exit?.(1);
  };
  if (typeof proc.on === 'function') {
    proc.on('uncaughtException', fatal);
    proc.on('unhandledRejection', fatal);
  }
}
