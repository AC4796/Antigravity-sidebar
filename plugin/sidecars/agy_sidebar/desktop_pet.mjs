import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { closeSync, constants as fsConstants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, watch } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, fileStampKey, isUncPath, readJsonFile, stampByteSize } from './json_store.mjs';
const O_NOFOLLOW = fsConstants.O_NOFOLLOW || 0;
const O_RDONLY_NF = fsConstants.O_RDONLY | O_NOFOLLOW;
const O_WRITE_TRUNC_NF = fsConstants.O_WRONLY | fsConstants.O_TRUNC | O_NOFOLLOW;
import { ERROR_SHORT_LABELS, redactSensitiveText } from './errors.mjs';
import { isTurnPhaseActive, resolveTurnPhase } from './turn_metrics.mjs';
import {
  CAT_SOUL_GREET,
  DEFAULT_CAT_QUOTES,
  applySoulVoice,
  formatCatLine,
  pickMascotTheme,
  pickSoulLine,
  getCustomSkinStamp,
  readCatQuotes,
} from './mascot.mjs';

const sidecarDir = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(homedir(), '.gemini', 'config', 'agy-sidebar');
const STATE_FILE = join(DATA_DIR, 'pet-state.json');
const CMD_FILE = join(DATA_DIR, 'pet-cmd.jsonl');
const EXTERNAL_PREF_ALLOWLIST = new Set(['catDesktopDnd', 'catMascotSound']);
const QUOTES_FILE = join(DATA_DIR, 'pet-quotes.json');
const POS_FILE = join(DATA_DIR, 'pet-pos.json');
const SETTINGS_FILE = join(DATA_DIR, 'settings.json');
const ASSETS_DIR = join(sidecarDir, 'assets', 'mascot');
const PS1_SCRIPT = join(sidecarDir, 'desktop_pet.ps1');

const PET_ERROR_LABELS = ERROR_SHORT_LABELS;

const VALID_CHAT_MODELS = new Set(['flash', 'pro', 'sonnet', 'opus']);
const VALID_ACCENTS = new Set(['blue', 'violet', 'emerald', 'amber', 'rose']);
const QUOTA_SUFFIX_RE = /\s*Quota$/i;
const DEFAULT_QUOTE_SET = new Set(DEFAULT_CAT_QUOTES);
const SPAWN_COOLDOWN_MS = 4000;
const NULL_BYTES_RE = /\x00+/g;
const PROJECT_ID_RE = /^[\w-]{1,128}$/;
const WIN_DRIVE_RE = /^[A-Za-z]:[\\/]/;
export const isProjectId = value => typeof value === 'string' && PROJECT_ID_RE.test(value);
const pickObjProjectId = o => {
  if (!o || typeof o !== 'object') return '';
  const m = o.metadata;
  if (m) {
    if (isProjectId(m.projectId)) return m.projectId;
    if (isProjectId(m.project_id)) return m.project_id;
  }
  if (isProjectId(o.projectId)) return o.projectId;
  if (isProjectId(o.project_id)) return o.project_id;
  const c = o.conversation;
  if (c) {
    const cm = c.metadata;
    if (cm) {
      if (isProjectId(cm.projectId)) return cm.projectId;
      if (isProjectId(cm.project_id)) return cm.project_id;
    }
    if (isProjectId(c.projectId)) return c.projectId;
    if (isProjectId(c.project_id)) return c.project_id;
  }
  return '';
};
export const extractProjectId = res => {
  if (!res || typeof res !== 'object') return '';
  const r = res.response && typeof res.response === 'object' ? res.response : null;
  const cm = r?.conversationMetadata || r?.conversation_metadata || res.conversationMetadata || res.conversation_metadata || null;
  return pickObjProjectId(cm)
    || pickObjProjectId(r)
    || pickObjProjectId(res)
    || (isProjectId(r?.project?.id) ? r.project.id : '')
    || (isProjectId(res.project?.id) ? res.project.id : '');
};

export const desktopPetTurnState = resolveTurnPhase;
const NO_ALERT_DELIVERED = Object.freeze({ ok: true, delivered: false });
const EMPTY_ALERT_ERR = Object.freeze({ ok: false, error: '提醒內容不可為空' });
const PET_UNSUPPORTED_RES = Object.freeze({ ok: true, supported: false });
const PET_RESET_OK_RES = Object.freeze({ ok: true, supported: true });
const ALERT_CTRL_BIDI_RE = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g;
function dropLoneHigh(s) {
  if (!s) return s;
  const c = s.charCodeAt(s.length - 1);
  return (c >= 0xD800 && c <= 0xDBFF) ? s.slice(0, -1).trimEnd() : s;
}
function truncSafe(s, maxLen) {
  if (s.length <= maxLen) return s;
  const code = s.charCodeAt(maxLen - 1);
  return s.slice(0, (code >= 0xD800 && code <= 0xDBFF) ? maxLen - 1 : maxLen).trimEnd();
}
const DEFAULT_VOICE_NORMAL = Object.freeze({ persona: 'catgirl', userCall: '主人', kind: 'normal' });
const DEFAULT_VOICE_QUOTE = Object.freeze({ persona: 'catgirl', userCall: '主人', kind: 'quote' });
const FALLBACK_QUOTES = Object.freeze(['今天也是元氣滿滿的寫扣好日子喵～']);
const CMD_LINE_SPLIT_RE = /\r?\n/;
const COMPACT_NO_STAMP = Object.freeze({ compact: true, wantStamp: false });
const EMPTY_PREFS = Object.freeze({});
const MODE_600 = Object.freeze({ mode: 0o600 });
const RM_FORCE = Object.freeze({ force: true });
const LSTAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });
const MKDIR_RECURSIVE = Object.freeze({ recursive: true });
const SKIP_WRITE_OPT = Object.freeze({ skipWrite: true });
const FORCE_SKIP_WRITE_OPT = Object.freeze({ force: true, skipWrite: true });
const KEEP_CMD_OPT = Object.freeze({ keepCmdWatcher: true });
const EMPTY_SYNC_OPTS = Object.freeze({});
const EMPTY_ARR = Object.freeze([]);
const FLOW_MODE_FALLBACK = Object.freeze({ video: '影片', music: '音樂', whisk: 'Whisk 混圖', animate: 'Whisk 動畫', research: '深度研究', colab: 'Colab 運算', image: '圖片' });
const _qPoolCache = { ref: null, persona: '', userCall: '', len: -1, pool: null };

const pickTheme = pickMascotTheme;

const finNum = (v, fb = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const fmtTok = n => {
  const v = typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}K`;
  return String(Math.round(v));
};

const fmtRetryWait = sec => {
  if (typeof sec !== 'number' || !Number.isFinite(sec)) sec = 0;
  else if (sec > 86400) sec = 86400;
  const s = Math.max(1, Math.ceil(Number(sec) || 0));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} 分 ${s % 60} 秒` : `${m} 分`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} 時 ${m % 60} 分` : `${h} 時`;
};

export function buildPetStatePayload(opts) {
  const { prefs = null, snapshot = null, resetPosId = '', alert = null, quotes = EMPTY_ARR, projectId = '', chatFeedback = null, nowMs: rawNowMs = Date.now() } = (opts && typeof opts === 'object' ? opts : EMPTY_SYNC_OPTS);
  const nowMs = Number.isFinite(rawNowMs) ? rawNowMs : Date.now();
  const safeQuotes = Array.isArray(quotes) ? quotes : EMPTY_ARR;
  const userCall = (typeof prefs?.catUserCall === 'string' ? prefs.catUserCall.trim() : '') || '主人';
  const persona = Object.hasOwn(CAT_SOUL_GREET, prefs?.catSoulPersona) ? prefs.catSoulPersona : 'catgirl';
  const themePref = prefs?.catMascotTheme || 'auto';
  const activeModel = (typeof snapshot?.modelName === 'string' && snapshot.modelName) ? snapshot.modelName : (typeof snapshot?.subagent?.model === 'string' ? snapshot.subagent.model : '');
  const theme = pickTheme(themePref, activeModel);
  const rawTurnState = desktopPetTurnState(snapshot);
  const turnState = prefs?.catWorkCompanion !== false ? rawTurnState : 'idle';
  const working = isTurnPhaseActive(turnState);
  const isDefaultVoice = persona === 'catgirl' && userCall === '主人';
  const voiceNormal = isDefaultVoice ? DEFAULT_VOICE_NORMAL : { persona, userCall, kind: 'normal' };
  const voiceQuote = isDefaultVoice ? DEFAULT_VOICE_QUOTE : { persona, userCall, kind: 'quote' };

  const tipParts = [];

  // Quota line + global lowest quota (single pass over quotaGroups)
  let quotaLine = '';
  let quotaTone = 'normal';
  let minAllQuota = Infinity;
  const groups = Array.isArray(snapshot?.quotaGroups) ? snapshot.quotaGroups : null;
  let lowQuota = false;
  if (snapshot?.cloudPaygo) {
    quotaLine = applySoulVoice('目前為按量計費模式，無固定額度池喵～', voiceNormal);
    tipParts.push('按量計費');
  } else if (groups && groups.length) {
    let qPart0 = '';
    let qPart1 = '';
    const lowQuotaPct = typeof prefs?.lowQuotaWarnPct === 'number' && Number.isFinite(prefs.lowQuotaWarnPct) && prefs.lowQuotaWarnPct > 0 ? prefs.lowQuotaWarnPct : 20;
    let low = false;
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const bs = g && Array.isArray(g.buckets) ? g.buckets : null;
      if (!bs) continue;
      let minP = Infinity;
      for (let bi = 0; bi < bs.length; bi++) {
        const b = bs[bi];
        const frac = b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction;
        if (Number.isFinite(frac)) {
          const p = Math.round(Math.max(0, Math.min(1, frac)) * 100);
          if (p < minP) minP = p;
        }
      }
      if (Number.isFinite(minP)) {
        if (minP < minAllQuota) minAllQuota = minP;
        if (minP <= lowQuotaPct) { low = true; lowQuota = true; }
        if (!qPart1) {
          const label = `${(typeof g.displayName === 'string' && g.displayName ? g.displayName : '額度').replace(QUOTA_SUFFIX_RE, '')} ${minP}%`;
          if (!qPart0) qPart0 = label;
          else qPart1 = label;
        }
      }
    }
    if (qPart0) {
      const joined = qPart1 ? `${qPart0} · ${qPart1}` : qPart0;
      quotaLine = applySoulVoice(`${joined}（${low ? '額度偏低要省著用喵！' : '額度充沛放心寫扣喵～'}）`, voiceNormal);
      if (low) quotaTone = 'warn';
      tipParts.push(`額度 ${qPart0}`);
    }
  }

  // Context line
  let contextLine = '';
  let contextTone = 'normal';
  const ctx = snapshot?.contextTokens || 0;
  const maxCtx = snapshot?.maxContextTokens || 0;
  const ctxPct = (ctx > 0 && maxCtx > 0) ? Math.round((ctx / maxCtx) * 100) : -1;
  const compCount = Math.max(0, finNum(snapshot?.compactionCount, 0));
  const ctxOverflow = snapshot?.requestError?.kind === 'context_overflow';
  if (ctxOverflow && prefs?.showContextWarnings !== false) {
    if (ctxPct >= 0) tipParts.push(`上下文 ${ctxPct}%` + (compCount > 0 ? `（壓縮 ${compCount} 次）` : ''));
    contextLine = applySoulVoice('主人小心！剛剛的請求超出上下文上限啦，快開新對話或壓縮一下喵！', voiceNormal);
    contextTone = 'error';
  } else if (ctxPct >= 0) {
    const pct = ctxPct;
    const rem = fmtTok(Math.max(0, maxCtx - ctx));
    const compSuffix = compCount > 0 ? `，已壓縮 ${compCount} 次` : '';
    tipParts.push(`上下文 ${pct}%` + (compCount > 0 ? `（壓縮 ${compCount} 次）` : ''));
    const ctxCritPct = finNum(prefs?.contextCritPct, 90) || 90;
    const ctxWarnPct = finNum(prefs?.contextWarnPct, 75) || 75;
    if (prefs?.showContextWarnings !== false && pct >= ctxCritPct) {
      contextLine = applySoulVoice(`主人小心！上下文已達 ${pct}%（剩 ${rem}${compSuffix}），快開新對話或壓縮喵！`, voiceNormal);
      contextTone = 'error';
    } else if (prefs?.showContextWarnings !== false && pct >= ctxWarnPct) {
      contextLine = applySoulVoice(`上下文已用 ${pct}%（剩 ${rem}${compSuffix}），記得適時整理脈絡喵～`, voiceNormal);
      contextTone = 'warn';
    } else {
      contextLine = applySoulVoice(`目前上下文 ${pct}%（剩 ${rem}${compSuffix}），空間寬敞放心衝刺喵！`, voiceNormal);
    }
  }

  // Cache line
  let cacheLine = '';
  let cacheTone = 'normal';
  if (ctx > 0) {
    const hitPct = Math.max(0, Math.min(100, Math.round(((snapshot?.cachedIn || 0) / ctx) * 100)));
    tipParts.push(`快取 ${hitPct}%`);
    const lastMs = finNum(snapshot?.lastStepEpochMs, 0);
    const idleSec = lastMs > 0 ? Math.max(0, (nowMs - lastMs) / 1000) : 0;
    const warnSec = (finNum(prefs?.cacheWarnMin, 3) || 3) * 60;
    const coldSec = (finNum(prefs?.cacheColdMin, 4) || 4) * 60;
    if (prefs?.showCacheWarnings !== false && lastMs > 0 && idleSec >= coldSec) {
      cacheLine = applySoulVoice('快取命中已冷卻過期，下一輪會重新讀取上下文喵～', voiceNormal);
      cacheTone = 'warn';
    } else if (prefs?.showCacheWarnings !== false && lastMs > 0 && idleSec >= warnSec) {
      const remMin = Math.max(1, Math.ceil((coldSec - idleSec) / 60));
      cacheLine = applySoulVoice(`主人注意！目前 ${hitPct}% 快取約剩 ${remMin} 分鐘就要消失囉喵！`, voiceNormal);
      cacheTone = 'warn';
    } else {
      cacheLine = applySoulVoice(hitPct > 0 ? `目前快取命中率 ${hitPct}%，連續對話最省額度喵～` : '目前快取剛暖機（0%），下一輪續問就會開始省額度囉喵～', voiceNormal);
    }
  }

  const srcQuotes = safeQuotes.length ? safeQuotes : FALLBACK_QUOTES;
  let quotePool;
  let greeting, resetGreeting, workDoneLine, workFailLine;
  if (_qPoolCache.ref === safeQuotes && _qPoolCache.persona === persona && _qPoolCache.userCall === userCall && _qPoolCache.len === safeQuotes.length && _qPoolCache.pool) {
    quotePool = _qPoolCache.pool;
    greeting = _qPoolCache.greeting;
    resetGreeting = _qPoolCache.resetGreeting;
    workDoneLine = _qPoolCache.workDoneLine;
    workFailLine = _qPoolCache.workFailLine;
  } else {
    quotePool = new Array(srcQuotes.length);
    for (let i = 0; i < srcQuotes.length; i++) {
      const q = srcQuotes[i];
      quotePool[i] = DEFAULT_QUOTE_SET.has(q) ? applySoulVoice(q, voiceQuote) : formatCatLine(q, userCall);
    }
    greeting = formatCatLine(CAT_SOUL_GREET[persona], userCall);
    resetGreeting = pickSoulLine('resetGreeting', persona, userCall);
    workDoneLine = pickSoulLine('workDone', persona, userCall);
    workFailLine = pickSoulLine('workFail', persona, userCall);
    _qPoolCache.ref = safeQuotes;
    _qPoolCache.persona = persona;
    _qPoolCache.userCall = userCall;
    _qPoolCache.len = safeQuotes.length;
    _qPoolCache.pool = quotePool;
    _qPoolCache.greeting = greeting;
    _qPoolCache.resetGreeting = resetGreeting;
    _qPoolCache.workDoneLine = workDoneLine;
    _qPoolCache.workFailLine = workFailLine;
  }
  const quoteLine = quotePool[0];
  const reqErrKind = (prefs?.showRequestErrors !== false && typeof snapshot?.requestError?.kind === 'string') ? snapshot.requestError.kind : '';
  const errLabel = (reqErrKind && Object.hasOwn(PET_ERROR_LABELS, reqErrKind)) ? PET_ERROR_LABELS[reqErrKind] : '';
  const rawRetrySec = snapshot?.requestError?.retryAfterSec;
  const retrySec = typeof rawRetrySec === 'number' ? rawRetrySec : (typeof rawRetrySec === 'string' && rawRetrySec.trim() ? Number(rawRetrySec) : NaN);
  const retryHint = (reqErrKind === 'rate_limited' || reqErrKind === 'quota_exhausted' || reqErrKind === 'service_unavailable') && Number.isFinite(retrySec) && retrySec > 0 ? `（建議 ${fmtRetryWait(retrySec)}後重試）` : '';
  const gf = snapshot?.googleFlow;
  const flowCredits = (gf && Number.isFinite(gf.credits)) ? gf.credits : -1;
  const flowActiveJobs = gf ? ((gf.runningJobs || 0) + (gf.queuedJobs || 0)) : 0;
  let flowLine = '';
  let flowTone = 'normal';
  const flowLastDoneStatus = gf?.latestDone?.status || '';
  const flowDoneModel = gf?.latestDone?.model ? `（${gf.latestDone.model}）` : '';
  const flowDoneLine = (flowActiveJobs > 0 || flowLastDoneStatus)
    ? (flowLastDoneStatus === 'failed'
      ? applySoulVoice(`嗚嗚……Google Flow${flowDoneModel}生成失敗了，主人快去檢查一下喵！`, voiceNormal)
      : applySoulVoice(`叮咚！Google Flow${flowDoneModel}生成完成啦，主人快去看看作品喵～`, voiceNormal))
    : '';
  if (gf) {
    if (flowActiveJobs > 0 && gf.activeJob) {
      const mTag = gf.activeJob.modeLabel || (Object.hasOwn(FLOW_MODE_FALLBACK, gf.activeJob.mode) ? FLOW_MODE_FALLBACK[gf.activeJob.mode] : '圖片');
      const pct = Math.max(0, Math.min(100, Math.round(finNum(gf.activeJob.percent, 0))));
      const mName = gf.activeJob.model ? `${gf.activeJob.model} ` : '';
      flowLine = gf.activeJob.mode === 'colab'
        ? applySoulVoice(`Google Colab 正在執行運算（${mName}${pct}%）喵～`, voiceNormal)
        : applySoulVoice(`Google Flow 正在生成${mTag}（${mName}${pct}%）喵～`, voiceNormal);
      tipParts.push(gf.activeJob.mode === 'colab' ? `Colab ${pct}%` : `Flow ${pct}%`);
    } else if (gf.colab && (gf.colab.status === 'running' || gf.colab.status === 'queued')) {
      const pct = Math.max(0, Math.min(100, Math.round(finNum(gf.colab.percent, 0))));
      const rt = gf.colab.runtime ? `${gf.colab.runtime} ` : '';
      flowLine = applySoulVoice(`Google Colab 正在執行運算（${rt}${pct}%）喵～`, voiceNormal);
      tipParts.push(`Colab ${pct}%`);
    } else if (gf.authStatus === 'needs_attention') {
      flowTone = 'warn';
      flowLine = applySoulVoice('Google Flow 需要手動驗證帳號才能繼續生成喵！', voiceNormal);
      tipParts.push('Flow 需驗證');
    } else if (gf.lastError) {
      flowTone = 'warn';
      const safeFlowErr = truncSafe(String(gf.lastError).replace(ALERT_CTRL_BIDI_RE, ' ').trim(), 48);
      flowLine = applySoulVoice(`Google Flow 發生異常：${safeFlowErr || '未知錯誤'}喵！`, voiceNormal);
      tipParts.push('Flow 異常');
    } else if (flowCredits === 0) {
      flowTone = 'warn';
      flowLine = applySoulVoice('Google Flow 積分已用完（0 積分），等待重置中喵！', voiceNormal);
      tipParts.push('Flow 0分');
    } else if (flowCredits > 0) {
      if (flowCredits <= 100) flowTone = 'warn';
      flowLine = applySoulVoice(`Google Flow 剩餘 ${flowCredits} 積分喵～`, voiceNormal);
      tipParts.push(`Flow ${flowCredits}分`);
    }
  }
  const errorLine = errLabel ? applySoulVoice(
    reqErrKind === 'location_unsupported'
      ? `嗚嗚……剛剛發生「${errLabel}」，請切換美／日／新／台代理節點並確認開啟 TUN 喵！`
      : `嗚嗚……剛剛發生「${errLabel}」${retryHint}，主人記得檢查一下喵！`,
    voiceNormal
  ) : '';
  if (errLabel) tipParts.unshift(`異常：${errLabel}`);
  const tooltipSummary = tipParts.length
    ? `哈基米貓貓 · ${tipParts.join(' ｜ ')}（左鍵戳我／中鍵喚回視窗／右鍵選單）`
    : '哈基米貓貓掛件（左鍵戳我聽數據，中鍵喚回視窗，右鍵選單）';
  let miniBadge = '';
  if (errLabel) {
    miniBadge = `異常 · ${errLabel}`;
  } else {
    const qPart = snapshot?.cloudPaygo ? '按量' : (Number.isFinite(minAllQuota) ? `額度 ${minAllQuota}%` : '');
    const cPart = ctxPct >= 0 ? `文 ${ctxPct}%` : '';
    miniBadge = qPart && cPart ? `${qPart} · ${cPart}` : (qPart || cPart);
  }
  const miniTone = (errLabel || contextTone === 'error') ? 'error' : (quotaTone === 'warn' || contextTone === 'warn' || cacheTone === 'warn') ? 'warn' : 'normal';

  return {
    bridgeVersion: 1,
    enabled: prefs?.catDesktopPet !== false,
    externalBridge: Boolean(prefs?.catDesktopExternalBridge),
    updatedAt: nowMs,
    contextPct: ctxPct,
    compactionCount: compCount,
    minQuotaPct: Number.isFinite(minAllQuota) ? minAllQuota : -1,
    flowCredits,
    flowActiveJobs,
    flowLine,
    flowTone,
    flowLastDoneStatus,
    flowDoneLine,
    modelName: activeModel,
    theme,
    themePref,
    lowQuota,
    autoExpr: prefs?.catExprAuto !== false,
    xunerAnim: prefs?.catXunerAnim !== false,
    accentColor: VALID_ACCENTS.has(prefs?.accentColor) ? prefs.accentColor : 'blue',
    persona,
    userCall,
    scale: Math.max(80, Math.min(140, finNum(prefs?.catMascotScale, 100) || 100)),
    opacity: Math.max(50, Math.min(100, finNum(prefs?.catDesktopOpacity, 100) || 100)),
    topmost: prefs?.catDesktopTopmost !== false,
    showBadge: prefs?.catDesktopBadge !== false,
    dnd: Boolean(prefs?.catDesktopDnd),
    locked: Boolean(prefs?.catDesktopLocked),
    lateNightRemind: prefs?.catLateNightRemind !== false,
    workCompanion: prefs?.catWorkCompanion !== false,
    miniBadge,
    miniTone,
    sound: prefs?.catMascotSound !== false,
    soundPreset: prefs?.catSoundPreset === 'knock' ? 'knock' : 'duck',
    working,
    turnState,
    projectId: isProjectId(projectId) ? projectId : '',
    chatResultId: chatFeedback?.id || '',
    chatResult: chatFeedback?.status || '',
    chatResultText: chatFeedback?.text || '',
    turnDurationSec: Number.isFinite(snapshot?.turnMetrics?.duration) ? Math.round(snapshot.turnMetrics.duration) : -1,
    quotaLine,
    quotaTone,
    contextLine,
    contextTone,
    cacheLine,
    cacheTone,
    errorLine,
    quoteLine,
    quotePool,
    greeting,
    resetGreeting,
    workDoneLine,
    workFailLine,
    tooltipSummary,
    resetPosId,
    alertId: alert?.id || '',
    alertTag: alert?.tag || '',
    alertText: alert?.text || '',
    alertTone: alert?.tone || 'warn',
    alertSound: Boolean(alert?.sound),
  };
}

export function createDesktopPet(opts) {
  const { mascotOpts = {}, platform = process.platform, spawnImpl = spawn, nowFn: rawNowFn = Date.now, dataDir: rawDataDir = DATA_DIR, env = process.env, onNewChat = null, onPet = null, onSetPref = null, stopGraceMs: rawStopGraceMs = 1800, heartbeatIntervalMs: rawHeartbeatMs = 60_000, cmdStaleMs: rawCmdStaleMs = 120_000 } = (opts && typeof opts === 'object' ? opts : EMPTY_SYNC_OPTS);
  const nowFn = typeof rawNowFn === 'function' ? rawNowFn : Date.now;
  const dataDir = (typeof rawDataDir === 'string' && !rawDataDir.includes('\0') && rawDataDir.trim()) ? rawDataDir : DATA_DIR;
  const parsedStopGrace = finNum(rawStopGraceMs, NaN);
  const stopGraceMs = Number.isFinite(parsedStopGrace) ? Math.max(0, Math.floor(parsedStopGrace)) : 1800;
  const parsedHeartbeat = finNum(rawHeartbeatMs, NaN);
  const heartbeatIntervalMs = Number.isFinite(parsedHeartbeat) && parsedHeartbeat > 0 ? Math.min(2_147_483_647, Math.floor(parsedHeartbeat)) : 60_000;
  const parsedCmdStale = finNum(rawCmdStaleMs, NaN);
  const cmdStaleMs = Number.isFinite(parsedCmdStale) && parsedCmdStale > 0 ? Math.floor(parsedCmdStale) : 120_000;
  const resolvedMascotOpts = (dataDir !== DATA_DIR && !mascotOpts?.dataDir) ? { ...mascotOpts, dataDir: join(dataDir, 'mascot') } : mascotOpts;
  const stateFile = dataDir === DATA_DIR ? STATE_FILE : join(dataDir, 'pet-state.json');
  const cmdFile = dataDir === DATA_DIR ? CMD_FILE : join(dataDir, 'pet-cmd.jsonl');
  const mcpSayFile = join(resolvedMascotOpts?.dataDir || join(dataDir, 'mascot'), 'mcp-say.json');
  let lastMcpSayId = '';
  let lastMcpSayStamp = '';
  let cmdWatcher = null;
  let cmdDebounce = null;
  let mcpSayWatcher = null;
  let mcpSayDebounce = null;
  let heartbeatTimer = null;
  let lastStateWriteMs = 0;
  const quotesFile = dataDir === DATA_DIR ? QUOTES_FILE : join(dataDir, 'pet-quotes.json');
  const posFile = dataDir === DATA_DIR ? POS_FILE : join(dataDir, 'pet-pos.json');
  const settingsFile = dataDir === DATA_DIR ? SETTINGS_FILE : join(dataDir, 'settings.json');
  let child = null;
  let stoppingProc = null;
  let stoppingTimer = null;
  let lastSig = '';
  let lastPayload = null;
  let lastPayloadKeyCount = 0;
  let lastPrefs = null;
  let lastQuotes = null;
  let lastWrittenResetId = '';
  let lastWrittenSkinVer = '';
  let lastWrittenQuotePool = null;
  let lastSnapKey = '';
  let lastSnapshot = null;
  let resetSeq = 0;
  let soundSeq = 0;
  let alertSeq = 0;
  let lastResetPosId = '';
  let lastAlert = null;
  let lastProjectId = '';
  let lastChatFeedback = null;
  let chatSeq = 0;
  let chatPending = false;
  let lastExitMs = 0;
  let intentionalStop = false;
  let quietStartChecked = false;
  let quietStartActive = false;
  let pendingRespawnPrefs = null;
  let pendingRespawnUntil = 0;

  const isWin = platform === 'win32';

  function snapKeyOf(s, nowMs) {
    if (!s) return '';
    const ctx = s.contextTokens || 0;
    const lastMs = finNum(s.lastStepEpochMs, 0);
    const decayMin = (ctx > 0 && lastMs > 0) ? Math.floor(Math.max(0, nowMs - lastMs) / 60000) : 0;
    const gf = s.googleFlow;
    const gfKey = gf ? `${gf.authStatus || ''}:${gf.credits ?? ''}:${gf.runningJobs || 0}:${gf.queuedJobs || 0}:${gf.completedJobs || 0}:${gf.failedJobs || 0}:${gf.activeJob?.mode || ''}:${gf.activeJob?.model || ''}:${gf.activeJob?.percent ?? ''}:${gf.latestDone?.status || ''}:${gf.latestDone?.model || ''}:${gf.lastError || ''}:${gf.colab?.status || ''}:${gf.colab?.runtime || ''}:${gf.colab?.percent ?? ''}:${gf.colab?.updatedAt || ''}` : '';
    return `${s.modelName || ''}|${s.subagent?.model || ''}|${ctx}|${s.maxContextTokens || 0}|${s.compactionCount || 0}|${s.cachedIn || 0}|${lastMs}|${decayMin}|${s.cloudPaygo ? 1 : 0}|${desktopPetTurnState(s)}|${Number.isFinite(s.turnMetrics?.duration) ? Math.round(s.turnMetrics.duration) : -1}|${s.requestError?.kind || ''}|${s.requestError?.retryAfterSec ?? ''}|${lastProjectId}|${gfKey}`;
  }

  function writeState(prefs, snapshot = null, alert = null, { projectId = '', chatFeedback = null, soundBump = false, forceHeartbeat = false } = {}) {
    if (!isWin) return;
    const nowMs = nowFn();
    if (forceHeartbeat && lastSig && !snapshot && !alert && !projectId && !chatFeedback && !soundBump) {
      try {
        const rawText = `${lastSig.length > 2 ? `${lastSig.slice(0, -1)},` : '{'}"updatedAt":${finNum(nowMs, 0)}}`;
        atomicWriteJson(stateFile, null, { rawText, wantStamp: false });
        lastStateWriteMs = nowMs;
      } catch {}
      return;
    }
    const quotes = readCatQuotes(resolvedMascotOpts);
    const skinVer = getCustomSkinStamp(resolvedMascotOpts);
    const nextPid = isProjectId(projectId) ? projectId : lastProjectId;
    const pidChanged = nextPid !== lastProjectId;
    if (pidChanged) lastProjectId = nextPid;
    if (chatFeedback) lastChatFeedback = chatFeedback;
    let sk = null;
    if (soundBump) soundSeq++;
    if (!forceHeartbeat && !alert && !pidChanged && !chatFeedback && !soundBump && lastSig && prefs === lastPrefs && quotes === lastQuotes && lastResetPosId === lastWrittenResetId && skinVer === lastWrittenSkinVer) {
      if (!snapshot) return;
      sk = snapKeyOf(snapshot, nowMs);
      if (sk === lastSnapKey && snapshot.quotaGroups === lastSnapshot?.quotaGroups) return;
    }
    if (snapshot) {
      lastSnapshot = snapshot;
      lastSnapKey = sk ?? snapKeyOf(snapshot, nowMs);
    }
    if (alert) lastAlert = alert;
    if (!quietStartChecked) {
      quietStartChecked = true;
      try {
        const prevSt = readJsonFile(stateFile, 131_072);
        const qAt = finNum(prevSt?.quietReloadAt, 0);
        if (qAt > 0 && nowMs - qAt >= 0 && nowMs - qAt < 20_000) quietStartActive = true;
      } catch {}
    }
    const payload = buildPetStatePayload({ prefs, snapshot: lastSnapshot, resetPosId: lastResetPosId, alert: lastAlert, quotes, projectId: lastProjectId, chatFeedback: lastChatFeedback, nowMs });
    if (quietStartActive) payload.quietStart = true;
    const { quotePool, updatedAt, ...hotPayload } = payload;
    if (soundSeq > 0) hotPayload.soundVer = soundSeq;
    if (skinVer) hotPayload.skinVer = skinVer;
    if (quotePool !== lastWrittenQuotePool) {
      try {
        atomicWriteJson(quotesFile, { quotes: quotePool }, COMPACT_NO_STAMP);
        lastWrittenQuotePool = quotePool;
      } catch {}
    }
    let keyCount = 0;
    let same = Boolean(lastPayload);
    for (const k in hotPayload) {
      keyCount++;
      if (same && hotPayload[k] !== lastPayload[k]) same = false;
    }
    if (same && keyCount === lastPayloadKeyCount) {
      lastPrefs = prefs;
      lastQuotes = quotes;
      lastWrittenResetId = lastResetPosId;
      lastWrittenSkinVer = skinVer;
      return;
    }
    const sig = JSON.stringify(hotPayload);
    if (sig === lastSig) {
      lastPayload = hotPayload;
      lastPayloadKeyCount = keyCount;
      lastPrefs = prefs;
      lastQuotes = quotes;
      lastWrittenResetId = lastResetPosId;
      lastWrittenSkinVer = skinVer;
      return;
    }
    try {
      const rawText = `${sig.length > 2 ? `${sig.slice(0, -1)},` : '{'}"updatedAt":${finNum(updatedAt, 0)}}`;
      atomicWriteJson(stateFile, null, { rawText, wantStamp: false });
      lastSig = sig;
      lastStateWriteMs = nowMs;
      lastPayload = hotPayload;
      lastPayloadKeyCount = keyCount;
      lastPrefs = prefs;
      lastQuotes = quotes;
      lastWrittenResetId = lastResetPosId;
      lastWrittenSkinVer = skinVer;
    } catch {}
  }

  function isStaleCommand(msg) {
    if (msg.ts == null) return false;
    const rawTs = finNum(msg.ts, 0);
    if (rawTs <= 0) return false;
    const tsMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
    const age = nowFn() - tsMs;
    return Number.isFinite(age) && age > cmdStaleMs;
  }

  function handlePetCommand(msg, guardSpawned = null) {
    if (!msg || typeof msg !== 'object') return false;
    if (isStaleCommand(msg)) return false;
    if (msg.type === 'ping' || msg.action === 'ping') {
      writeState(lastPrefs || EMPTY_PREFS, null, null, { forceHeartbeat: true });
      return true;
    }
    if (msg.action === 'pet' || msg.type === 'pet') {
      const rawDelta = typeof msg.delta === 'boolean' ? 1 : finNum(msg.delta, 1);
      const delta = Number.isFinite(rawDelta) ? Math.max(1, Math.min(20, Math.floor(rawDelta) || 1)) : 1;
      if (typeof onPet === 'function') { try { onPet(delta); } catch {} }
      return true;
    }
    if ((msg.action === 'setPref' || msg.action === 'set_pref') && typeof msg.key === 'string' && EXTERNAL_PREF_ALLOWLIST.has(msg.key) && typeof msg.value === 'boolean') {
      if (typeof onSetPref === 'function') {
        try {
          const updated = onSetPref({ [msg.key]: msg.value });
          if (updated) writeState(updated);
        } catch {}
      }
      return true;
    }
    const isChatCmd = msg.action === 'newChat' || msg.action === 'new_chat' || msg.type === 'chat';
    if (!isChatCmd || chatPending || typeof onNewChat !== 'function') return false;
    const text = typeof msg.message === 'string' ? msg.message.replace(NULL_BYTES_RE, '').trim() : (typeof msg.payload === 'string' ? msg.payload.replace(NULL_BYTES_RE, '').trim() : '');
    const reqPid = isProjectId(msg.projectId) ? msg.projectId : lastProjectId;
    const reqModel = (typeof msg.model === 'string' && VALID_CHAT_MODELS.has(msg.model)) ? msg.model : 'flash';
    const curPrefs = lastPrefs || EMPTY_PREFS;
    const userCall = (typeof curPrefs.catUserCall === 'string' ? curPrefs.catUserCall.trim() : '') || '主人';
    const persona = Object.hasOwn(CAT_SOUL_GREET, curPrefs.catSoulPersona) ? curPrefs.catSoulPersona : 'catgirl';
    const voice = (persona === 'catgirl' && userCall === '主人') ? DEFAULT_VOICE_NORMAL : { persona, userCall, kind: 'normal' };
    if (!text || text.length > 4000) {
      const errMsg = text ? '訊息超過 4000 字上限，請精簡後再送出喔喵！' : '要先輸入訊息內容才能開新對話喔喵～';
      writeState(curPrefs, null, null, { chatFeedback: { id: `chat-${nowFn()}-${++chatSeq}`, status: 'error', text: applySoulVoice(errMsg, voice) } });
      return true;
    }
    if (!isProjectId(reqPid)) {
      writeState(curPrefs, null, null, { chatFeedback: { id: `chat-${nowFn()}-${++chatSeq}`, status: 'error', text: applySoulVoice('還沒偵測到目前專案，請先在 Antigravity 裡開一下側邊欄喵！', voice) } });
      return true;
    }
    chatPending = true;
    Promise.resolve().then(() => onNewChat(text, reqPid, reqModel)).then(() => {
      if (guardSpawned && child !== guardSpawned) return;
      writeState(lastPrefs || curPrefs, null, null, { chatFeedback: { id: `chat-${nowFn()}-${++chatSeq}`, status: 'sent', text: applySoulVoice('新對話已送出！快切回 Antigravity 看看成果喵～', voice) } });
    }).catch(() => {
      if (guardSpawned && child !== guardSpawned) return;
      writeState(lastPrefs || curPrefs, null, null, { chatFeedback: { id: `chat-${nowFn()}-${++chatSeq}`, status: 'error', text: applySoulVoice('嗚嗚……開新對話沒有成功，請回 Antigravity 檢查一下喵！', voice) } });
    }).finally(() => { chatPending = false; });
    return true;
  }

  const MAX_MCP_SAY_BYTES = 32_768;
  const MAX_CMD_FILE_BYTES = 262_144;

  function consumeMcpSayFile() {
    if (isUncPath(mcpSayFile)) return false;
    if (lstatSync(dirname(mcpSayFile), LSTAT_NO_THROW)?.isSymbolicLink()) return false;
    const stamp = fileStampKey(mcpSayFile);
    if (!stamp || stamp === lastMcpSayStamp) return false;
    if (stampByteSize(stamp) > MAX_MCP_SAY_BYTES) { lastMcpSayStamp = stamp; return false; }
    let raw = '';
    let fd = -1;
    try {
      fd = openSync(mcpSayFile, O_RDONLY_NF);
      const fst = fstatSync(fd);
      if (!fst.isFile() || fst.size > MAX_MCP_SAY_BYTES) { lastMcpSayStamp = stamp; return false; }
      raw = readFileSync(fd, 'utf8');
    } catch { return false; } finally { if (fd >= 0) try { closeSync(fd); } catch {} }
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    if (!raw || !raw.trim()) return false;
    let msg;
    try { msg = JSON.parse(raw); } catch (err) {
      if (err instanceof SyntaxError) lastMcpSayStamp = stamp;
      return false;
    }
    lastMcpSayStamp = stamp;
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;
    const idStr = (typeof msg.id === 'string' || (typeof msg.id === 'number' && Number.isFinite(msg.id))) ? String(msg.id).trim().slice(0, 96) : '';
    if (!idStr || idStr === lastMcpSayId) return false;
    if (isStaleCommand(msg)) { lastMcpSayId = idStr; return false; }
    const rawText = typeof msg.text === 'string' ? (msg.text.length > 1440 ? msg.text.slice(0, 1440) : msg.text) : '';
    const text = rawText ? truncSafe(redactSensitiveText(rawText).replace(NULL_BYTES_RE, '').replace(ALERT_CTRL_BIDI_RE, ' ').trim(), 180) : '';
    if (!text) return false;
    lastMcpSayId = idStr;
    if (lastPrefs?.catDesktopDnd === true) return false;
    const cleanTag = typeof msg.tag === 'string' ? truncSafe(msg.tag.replace(NULL_BYTES_RE, '').replace(ALERT_CTRL_BIDI_RE, '').trim(), 24) : '';
    const tag = cleanTag || '搭檔播報';
    const tone = msg.tone === 'error' || msg.tone === 'warn' ? msg.tone : 'normal';
    const sound = msg.sound !== false && lastPrefs?.catMascotSound !== false;
    writeState(lastPrefs || EMPTY_PREFS, null, { id: lastMcpSayId, tag, text, tone, sound });
    return true;
  }

  function clearCmdFileSafe() {
    if (isUncPath(cmdFile)) return;
    if (lstatSync(dirname(cmdFile), LSTAT_NO_THROW)?.isSymbolicLink()) return;
    const st = lstatSync(cmdFile, LSTAT_NO_THROW);
    if (!st || st.isSymbolicLink() || !st.isFile()) return;
    let fd = -1;
    try { fd = openSync(cmdFile, O_WRITE_TRUNC_NF, 0o600); } catch {} finally { if (fd >= 0) try { closeSync(fd); } catch {} }
  }

  function consumeCmdFile() {
    if (isUncPath(cmdFile)) return 0;
    if (lstatSync(dirname(cmdFile), LSTAT_NO_THROW)?.isSymbolicLink()) return 0;
    const cmdStamp = fileStampKey(cmdFile);
    if (!cmdStamp) return 0;
    if (stampByteSize(cmdStamp) > MAX_CMD_FILE_BYTES) {
      clearCmdFileSafe();
      return consumeMcpSayFile() ? 1 : 0;
    }
    let raw = '';
    let fd = -1;
    try {
      fd = openSync(cmdFile, O_RDONLY_NF);
      const fst = fstatSync(fd);
      if (!fst.isFile() || fst.size > MAX_CMD_FILE_BYTES) return 0;
      raw = readFileSync(fd, 'utf8');
    } catch { return 0; } finally { if (fd >= 0) try { closeSync(fd); } catch {} }
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    if (!raw || !raw.trim()) return 0;
    clearCmdFileSafe();
    const lines = raw.slice(0, 65_536).split(CMD_LINE_SPLIT_RE);
    let handled = 0;
    if (consumeMcpSayFile()) handled++;
    const maxCmdLines = Math.min(lines.length, 256);
    for (let i = 0; i < maxCmdLines; i++) {
      const ln = lines[i].trim();
      if (!ln || ln.length > 32_000) continue;
      let msg;
      try { msg = JSON.parse(ln); } catch { continue; }
      if (handlePetCommand(msg, null)) handled++;
    }
    return handled;
  }

  function scheduleHeartbeat() {
    if (heartbeatTimer || !isWin) return;
    heartbeatTimer = setTimeout(() => {
      heartbeatTimer = null;
      if (!cmdWatcher) return;
      consumeMcpSayFile();
      const hbElapsed = nowFn() - lastStateWriteMs;
      if (lastSig && lastPrefs?.catDesktopExternalBridge === true && (hbElapsed >= heartbeatIntervalMs || hbElapsed < 0)) {
        writeState(lastPrefs, null, null, { forceHeartbeat: true });
      }
      scheduleHeartbeat();
    }, heartbeatIntervalMs);
    heartbeatTimer.unref?.();
  }

  function stopHeartbeat() {
    if (heartbeatTimer) { clearTimeout(heartbeatTimer); heartbeatTimer = null; }
  }

  function ensureCmdWatcher() {
    if (cmdWatcher) {
      scheduleHeartbeat();
      return;
    }
    if (isUncPath(cmdFile)) return;
    try {
      const cmdDir = dirname(cmdFile);
      if (lstatSync(cmdDir, LSTAT_NO_THROW)?.isSymbolicLink()) return;
      mkdirSync(cmdDir, MKDIR_RECURSIVE);
      if (lstatSync(cmdDir, LSTAT_NO_THROW)?.isSymbolicLink()) return;
      const watcher = watch(cmdDir, (_ev, fname) => {
        if (fname && String(fname) !== 'pet-cmd.jsonl') return;
        if (cmdDebounce) return;
        cmdDebounce = setTimeout(() => { cmdDebounce = null; consumeCmdFile(); }, 50);
        cmdDebounce.unref?.();
      });
      watcher.on?.('error', () => { stopCmdWatcher(); });
      watcher.unref?.();
      cmdWatcher = watcher;
      scheduleHeartbeat();
      consumeCmdFile();
    } catch {}
  }

  function stopCmdWatcher() {
    stopHeartbeat();
    if (cmdDebounce) { clearTimeout(cmdDebounce); cmdDebounce = null; }
    if (cmdWatcher) { try { cmdWatcher.close(); } catch {} cmdWatcher = null; }
  }

  function ensureMcpSayWatcher() {
    if (mcpSayWatcher || !isWin) return;
    if (isUncPath(mcpSayFile)) return;
    try {
      const sayDir = dirname(mcpSayFile);
      if (lstatSync(sayDir, LSTAT_NO_THROW)?.isSymbolicLink()) return;
      mkdirSync(sayDir, MKDIR_RECURSIVE);
      if (lstatSync(sayDir, LSTAT_NO_THROW)?.isSymbolicLink()) return;
      const sw = watch(sayDir, (_ev, fname) => {
        if (fname && String(fname) !== 'mcp-say.json') return;
        if (mcpSayDebounce) return;
        mcpSayDebounce = setTimeout(() => { mcpSayDebounce = null; consumeMcpSayFile(); }, 50);
        mcpSayDebounce.unref?.();
      });
      sw.on?.('error', () => { if (mcpSayWatcher === sw) { try { sw.close(); } catch {} mcpSayWatcher = null; } });
      sw.unref?.();
      mcpSayWatcher = sw;
    } catch {}
  }

  function stopMcpSayWatcher() {
    if (mcpSayDebounce) { clearTimeout(mcpSayDebounce); mcpSayDebounce = null; }
    if (mcpSayWatcher) { try { mcpSayWatcher.close(); } catch {} mcpSayWatcher = null; }
  }

  function ensureRunning(prefs, { force = false, skipWrite = false } = {}) {
    if (!isWin || prefs?.catDesktopPet === false || env?.AGY_SIDEBAR_DISABLE_PET_SPAWN === '1') return false;
    if (child && !child.killed && child.exitCode === null) {
      if (force) {
        pendingRespawnPrefs = prefs;
        pendingRespawnUntil = nowFn() + 1500;
      }
      return true;
    }
    const exitElapsed = nowFn() - lastExitMs;
    if (!force && lastExitMs > 0 && exitElapsed >= 0 && exitElapsed < SPAWN_COOLDOWN_MS) return false;
    if (!skipWrite) writeState(prefs);
    const safeRoot = (raw) => { if (typeof raw !== 'string' || raw.includes('\0')) return ''; const t = raw.trim(); return t && WIN_DRIVE_RE.test(t) && !isUncPath(t) ? t : ''; };
    const shell = join(safeRoot(env?.SystemRoot) || safeRoot(env?.WINDIR) || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    flushStoppingProc();
    try {
      intentionalStop = false;
      const spawned = spawnImpl(shell, [
        '-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden',
        '-ExecutionPolicy', 'Bypass', '-File', PS1_SCRIPT,
        '-ParentPid', String(process.pid),
        '-StateFile', stateFile,
        '-AssetsDir', ASSETS_DIR,
        '-SettingsFile', settingsFile,
        '-PosFile', posFile,
      ], { windowsHide: true, stdio: ['ignore', typeof onNewChat === 'function' ? 'pipe' : 'ignore', 'ignore'], detached: false });
      child = spawned;
      spawned.unref?.();
      let rl = null;
      if (spawned.stdout && typeof onNewChat === 'function') {
        rl = createInterface({ input: spawned.stdout });
        rl.on('line', line => {
          if (child !== spawned || !line || line.length > 32_000) return;
          let msg;
          try { msg = JSON.parse(line); } catch { return; }
          handlePetCommand(msg, spawned);
        });
      }
      let done = false;
      const onDone = () => {
        if (done) return;
        done = true;
        rl?.close();
        if (stoppingProc === spawned) {
          if (stoppingTimer) { clearTimeout(stoppingTimer); stoppingTimer = null; }
          stoppingProc = null;
        }
        if (child === spawned) child = null;
        const ts = nowFn();
        if (!intentionalStop && pendingRespawnPrefs && ts <= pendingRespawnUntil) {
          const rp = pendingRespawnPrefs;
          pendingRespawnPrefs = null;
          pendingRespawnUntil = 0;
          lastExitMs = 0;
          ensureRunning(rp, FORCE_SKIP_WRITE_OPT);
          return;
        }
        pendingRespawnPrefs = null;
        pendingRespawnUntil = 0;
        if (!intentionalStop) lastExitMs = ts;
      };
      spawned.once?.('exit', onDone);
      spawned.once?.('error', onDone);
      return true;
    } catch {
      child = null;
      return false;
    }
  }

  function flushStoppingProc() {
    if (stoppingTimer) {
      clearTimeout(stoppingTimer);
      stoppingTimer = null;
    }
    if (stoppingProc) {
      const p = stoppingProc;
      stoppingProc = null;
      if (!p.killed && p.exitCode === null) {
        try { p.kill(); } catch {}
      }
    }
  }

  function stop(stopOpts) {
    const { quietReload = false, immediate = false, keepCmdWatcher = false } = (stopOpts && typeof stopOpts === 'object' ? stopOpts : EMPTY_SYNC_OPTS);
    if (!keepCmdWatcher) { stopCmdWatcher(); stopMcpSayWatcher(); }
    intentionalStop = true;
    lastExitMs = 0;
    pendingRespawnPrefs = null;
    pendingRespawnUntil = 0;
    quietStartActive = false;
    if (isWin) {
      const qTs = nowFn();
      const rawText = quietReload ? `{"enabled":false,"externalBridge":false,"quietReloadAt":${Number.isFinite(qTs) ? qTs : Date.now()}}` : '{"enabled":false,"externalBridge":false}';
      try { atomicWriteJson(stateFile, null, { rawText, wantStamp: false }); } catch {}
      lastPayloadKeyCount = 0;
    }
    const prevChild = child;
    child = null;
    flushStoppingProc();
    if (prevChild && !prevChild.killed && prevChild.exitCode === null) {
      if (immediate || stopGraceMs <= 0) {
        try { prevChild.kill(); } catch {}
      } else {
        stoppingProc = prevChild;
        stoppingTimer = setTimeout(() => {
          stoppingTimer = null;
          if (stoppingProc === prevChild) {
            stoppingProc = null;
            if (!prevChild.killed && prevChild.exitCode === null) {
              try { prevChild.kill(); } catch {}
            }
          }
        }, Math.min(2_147_483_647, stopGraceMs));
        stoppingTimer.unref?.();
      }
    }
    lastSig = '';
    lastStateWriteMs = 0;
    lastPayload = null;
    lastPrefs = null;
    lastQuotes = null;
    lastSnapshot = null;
    lastAlert = null;
    lastChatFeedback = null;
    chatPending = false;
    lastSnapKey = '';
    lastWrittenResetId = '';
    lastWrittenSkinVer = '';
    lastWrittenQuotePool = null;
    _qPoolCache.ref = null;
    _qPoolCache.pool = null;
  }

  function sync(prefs, snapshot = null, alert = null, syncOpts) {
    const { forceSpawn = false, projectId = '', soundBump = false } = (syncOpts && typeof syncOpts === 'object' ? syncOpts : EMPTY_SYNC_OPTS);
    if (!isWin) return;
    if (prefs?.catDesktopPet === false) {
      if (prefs?.catDesktopExternalBridge === true) {
        if (child) stop(KEEP_CMD_OPT);
        ensureCmdWatcher();
        ensureMcpSayWatcher();
        writeState(prefs, snapshot, alert, (projectId || soundBump) ? { projectId, soundBump } : EMPTY_SYNC_OPTS);
        consumeMcpSayFile();
        return;
      }
      if (child || lastSig || cmdWatcher || mcpSayWatcher) stop();
      return;
    }
    if (prefs?.catDesktopExternalBridge === true) ensureCmdWatcher();
    else stopCmdWatcher();
    ensureMcpSayWatcher();
    if (forceSpawn) lastExitMs = 0;
    writeState(prefs, snapshot, alert, (projectId || soundBump) ? { projectId, soundBump } : EMPTY_SYNC_OPTS);
    consumeMcpSayFile();
    ensureRunning(prefs, forceSpawn ? FORCE_SKIP_WRITE_OPT : SKIP_WRITE_OPT);
  }

  function pushAlert(prefs, data = {}) {
    const petActive = prefs?.catDesktopPet !== false || prefs?.catDesktopExternalBridge === true;
    if (!isWin || !petActive || prefs?.catDesktopDnd === true) return NO_ALERT_DELIVERED;
    const rawAlertText = typeof data?.text === 'string' ? (data.text.length > 1760 ? data.text.slice(0, 1760) : data.text) : '';
    const text = rawAlertText ? dropLoneHigh(redactSensitiveText(rawAlertText).replace(ALERT_CTRL_BIDI_RE, ' ').trim().slice(0, 220).trimEnd()) : '';
    if (!text) return EMPTY_ALERT_ERR;
    const tone = data?.tone === 'error' || data?.tone === 'normal' ? data.tone : 'warn';
    const rawAlertTag = typeof data?.tag === 'string' ? (data.tag.length > 192 ? data.tag.slice(0, 192) : data.tag) : '';
    const alert = {
      id: `alert-${nowFn()}-${++alertSeq}`,
      tag: (rawAlertTag ? dropLoneHigh(rawAlertTag.replace(ALERT_CTRL_BIDI_RE, '').trim().slice(0, 24).trimEnd()) : '') || '貓貓提醒',
      text,
      tone,
      sound: data?.sound !== false && prefs?.catMascotSound !== false,
    };
    writeState(prefs, lastSnapshot, alert);
    if (prefs?.catDesktopPet !== false) ensureRunning(prefs, SKIP_WRITE_OPT);
    return { ok: true, delivered: true, alertId: alert.id };
  }

  function resetPosition(prefs) {
    if (!isWin) return PET_UNSUPPORTED_RES;
    lastResetPosId = `reset-${nowFn()}-${++resetSeq}`;
    try {
      if (!lstatSync(dirname(posFile), LSTAT_NO_THROW)?.isSymbolicLink() && !lstatSync(posFile, LSTAT_NO_THROW)?.isSymbolicLink()) {
        rmSync(posFile, RM_FORCE);
      }
    } catch {}
    const enabledPrefs = prefs?.catDesktopPet === true ? prefs : { ...prefs, catDesktopPet: true };
    writeState(enabledPrefs);
    ensureRunning(enabledPrefs, FORCE_SKIP_WRITE_OPT);
    return PET_RESET_OK_RES;
  }

  return { sync, stop, pushAlert, resetPosition, consumeCmdFile, isSupported: () => isWin };
}
