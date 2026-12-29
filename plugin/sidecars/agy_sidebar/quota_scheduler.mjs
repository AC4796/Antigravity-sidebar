const QUOTA_BASE_INTERVAL_MS = 60_000;
const QUOTA_JITTER_MS = 15_000;
const QUOTA_MIN_INTERVAL_MS = 30_000;
const QUOTA_FOCUS_COOLDOWN_MS = 30_000;
const QUOTA_DEBOUNCE_MS = 1_000;
const QUOTA_COMPLETION_DELAY_MIN_MS = 1_500;
const QUOTA_COMPLETION_DELAY_MAX_MS = 2_500;
export const QUOTA_RATE_LIMIT_BACKOFF_MS = 15 * 60_000;
export const QUOTA_ERROR_BACKOFF_STEPS_MS = Object.freeze([2 * 60_000, 5 * 60_000, 10 * 60_000]);

const RATE_LIMIT_MSG_RE = /\b(?:403|429)\b|permission_denied|resource_exhausted|too many requests|rate.?limit/i;

export function shouldFetchQuotaOnDemand(state, nowMs = Date.now()) {
  if (!state || state.paused) return false;
  if (!state.lastSuccessAt && !state.consecutiveErrors) return true;
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  return state.nextDueAt > 0 && safeNow >= state.nextDueAt;
}

const MAX_RETRY_AFTER_MS = 86_400_000;
const EMPTY_OBJ = Object.freeze({});
const FORCE_OPT = Object.freeze({ force: true });
const NO_FORCE_OPT = Object.freeze({ force: false });

function parsePositiveHintMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.min(MAX_RETRY_AFTER_MS, value) : 0;
  if (typeof value === 'string' && value.length <= 64) {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? Math.min(MAX_RETRY_AFTER_MS, n) : 0;
  }
  return 0;
}

export function parseRetryAfterHeaderMs(value, nowMs = Date.now()) {
  if (value == null || typeof value === 'boolean') return 0;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.min(MAX_RETRY_AFTER_MS, Math.round(value * 1000)) : 0;
  let raw;
  try { const s = typeof value === 'string' ? value : String(value); if (s.length > 128) return 0; raw = s.trim(); } catch { return 0; }
  if (!raw || raw.length > 64) return 0;
  const sec = Number(raw);
  if (Number.isFinite(sec)) return sec > 0 ? Math.min(MAX_RETRY_AFTER_MS, Math.round(sec * 1000)) : 0;
  const dateMs = Date.parse(raw);
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  return Number.isFinite(dateMs) && dateMs > safeNow ? Math.min(MAX_RETRY_AFTER_MS, dateMs - safeNow) : 0;
}

export function classifyQuotaFailure(input = {}) {
  if (!input || typeof input !== 'object') return 'transient';
  const rawStatus = input.status ?? input.error?.status ?? input.error?.httpStatus ?? 0;
  const status = typeof rawStatus === 'number' ? rawStatus : (typeof rawStatus === 'string' && rawStatus.length <= 64 && rawStatus.trim() ? Number(rawStatus) : 0);
  if (status === 403 || status === 429) return 'rate_limited';
  const rawCodeVal = input?.body?.code ?? input?.body?.error?.code ?? input?.body?.error?.status ??
    input?.error?.code ?? input?.error?.rawCode ?? '';
  if (rawCodeVal !== '') {
    let rawCode = '';
    try { const s = typeof rawCodeVal === 'string' ? rawCodeVal : String(rawCodeVal); rawCode = s.length <= 64 ? s.trim().toLowerCase() : ''; } catch {}
    if (rawCode === 'permission_denied' || rawCode === 'resource_exhausted' || rawCode === '403' || rawCode === '429') {
      return 'rate_limited';
    }
  }
  const msgVal = input?.body?.message ?? input?.body?.error?.message ?? input?.error?.message ?? '';
  if (msgVal !== '') {
    let msgStr = '';
    try { msgStr = typeof msgVal === 'string' ? msgVal : String(msgVal); } catch {}
    if (msgStr && RATE_LIMIT_MSG_RE.test(msgStr.length > 2048 ? msgStr.slice(0, 2048) : msgStr)) return 'rate_limited';
  }
  return 'transient';
}

// Recursive-setTimeout quota scheduler:
// - Never uses setInterval; computes 60s +/- 15s (clamped >= 30s) per cycle.
// - Cancels pending timers immediately when inactive; schedules nothing while inactive.
// - Single in-flight lock; 1s debounce on rapid manual triggers; 1.5s-2.5s delay on completion hooks.
// - 403/429 pauses automatic polling for 15m (manual refresh recovers immediately); transient errors back off 2m -> 5m -> 10m.
export function createQuotaScheduler(options = EMPTY_OBJ) {
  if (!options || typeof options !== 'object') options = EMPTY_OBJ;
  const fetcher = typeof options.fetcher === 'function' ? options.fetcher : null;
  const rawNow = typeof options.now === 'function' ? options.now : Date.now;
  const now = rawNow === Date.now ? Date.now : () => { try { const t = rawNow(); return Number.isFinite(t) ? t : Date.now(); } catch { return Date.now(); } };
  const random = typeof options.random === 'function' ? options.random : Math.random;
  const setTimer = typeof options.setTimer === 'function' ? options.setTimer : ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = typeof options.clearTimer === 'function' ? options.clearTimer : (id => clearTimeout(id));
  const minIntervalMs = Math.max(10_000, parsePositiveHintMs(options.minIntervalMs) || QUOTA_MIN_INTERVAL_MS);
  const baseIntervalMs = Math.max(minIntervalMs, parsePositiveHintMs(options.baseIntervalMs) || QUOTA_BASE_INTERVAL_MS);
  const jitterMs = Math.max(0, Math.min(baseIntervalMs - minIntervalMs, Number.isFinite(options.jitterMs) ? options.jitterMs : QUOTA_JITTER_MS));
  const focusCooldownMs = Math.max(0, Number.isFinite(options.focusCooldownMs) ? options.focusCooldownMs : QUOTA_FOCUS_COOLDOWN_MS);
  const debounceMs = Math.max(0, Number.isFinite(options.debounceMs) ? options.debounceMs : QUOTA_DEBOUNCE_MS);
  const completionDelayMinMs = Math.max(0, Number.isFinite(options.completionDelayMinMs) ? options.completionDelayMinMs : QUOTA_COMPLETION_DELAY_MIN_MS);
  const completionDelayMaxMs = Math.max(completionDelayMinMs, Number.isFinite(options.completionDelayMaxMs) ? options.completionDelayMaxMs : QUOTA_COMPLETION_DELAY_MAX_MS);
  const rateLimitBackoffMs = Math.max(minIntervalMs, parsePositiveHintMs(options.rateLimitBackoffMs) || QUOTA_RATE_LIMIT_BACKOFF_MS);
  const rawSteps = Array.isArray(options.errorBackoffStepsMs)
    ? options.errorBackoffStepsMs.slice(0, 16).map(parsePositiveHintMs).filter(v => v > 0).map(v => Math.min(MAX_RETRY_AFTER_MS, v))
    : null;
  const errorBackoffStepsMs = rawSteps && rawSteps.length > 0
    ? rawSteps
    : QUOTA_ERROR_BACKOFF_STEPS_MS;
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;

  let disposed = false;
  let active = Boolean(options.initialActive);
  let inFlight = null;
  let pollTimer = null;
  let triggerTimer = null;
  let lastSuccessAt = 0;
  let lastManualAt = 0;
  let nextDueAt = 0;
  let consecutiveErrors = 0;
  let pausedUntil = 0;
  let pausedReason = null;

  const safeUnit = () => {
    try {
      const v = random();
      return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
    } catch { return 0; }
  };
  const sampleFallbackDelay = () => {
    const offset = (safeUnit() * 2 - 1) * jitterMs;
    return Math.max(minIntervalMs, Math.round(baseIntervalMs + offset));
  };

  const sampleCompletionDelay = () => Math.round(completionDelayMinMs + safeUnit() * (completionDelayMaxMs - completionDelayMinMs));

  const clearPollTimer = () => {
    if (pollTimer !== null) { clearTimer(pollTimer); pollTimer = null; }
  };
  const clearTriggerTimer = () => {
    if (triggerTimer !== null) { clearTimer(triggerTimer); triggerTimer = null; }
  };
  const clearAllTimers = () => { clearPollTimer(); clearTriggerTimer(); };
  const isPaused = () => pausedUntil > now();

  const emitUpdate = () => {
    if (onUpdate) { try { onUpdate(getState()); } catch {} }
  };

  const scheduleFallback = (overrideDelayMs = null, nowMs = now()) => {
    clearPollTimer();
    if (disposed || !active) return;
    const ts = nowMs;
    if (pausedUntil > ts) {
      const maxPauseMs = Math.max(rateLimitBackoffMs, 60 * 60_000);
      if (pausedUntil - ts > maxPauseMs) pausedUntil = ts + maxPauseMs;
      const waitMs = Math.min(2_147_483_647, Math.max(1_000, pausedUntil - ts));
      nextDueAt = ts + waitMs;
      pollTimer = setTimer(() => {
        pollTimer = null;
        if (disposed || !active) return;
        if (isPaused()) { scheduleFallback(); return; }
        pausedUntil = 0;
        pausedReason = null;
        emitUpdate();
        void executeFetch('pause-expired');
      }, waitMs);
      if (typeof pollTimer?.unref === 'function') pollTimer.unref();
      return;
    }
    const delayMs = Number.isFinite(overrideDelayMs) && overrideDelayMs >= 0
      ? Math.min(2_147_483_647, Math.round(overrideDelayMs))
      : sampleFallbackDelay();
    nextDueAt = ts + delayMs;
    pollTimer = setTimer(() => {
      pollTimer = null;
      if (disposed || !active || isPaused()) return;
      void executeFetch('fallback');
    }, delayMs);
    if (typeof pollTimer?.unref === 'function') pollTimer.unref();
  };

  const executeFetch = async (reason = 'manual', fetchOpts = EMPTY_OBJ) => {
    const force = Boolean(fetchOpts?.force);
    if (disposed || !fetcher) return null;
    if (!force && !active) return null;
    if (!force && isPaused()) return null;
    if (inFlight) return inFlight;

    clearPollTimer();
    clearTriggerTimer();
    if (reason === 'manual') {
      lastManualAt = now();
      if (force && pausedUntil > 0) {
        pausedUntil = 0;
        pausedReason = null;
        consecutiveErrors = 0;
        emitUpdate();
      }
    }

    const run = (async () => {
      let result;
      try {
        result = await fetcher({ reason, force });
      } catch (error) {
        result = { ok: false, kind: classifyQuotaFailure({ error }), retryAfterMs: parsePositiveHintMs(error?.retryAfterMs), error };
      }
      if (disposed) return result;

      const ts = now();
      if (result && result.ok) {
        lastSuccessAt = ts;
        consecutiveErrors = 0;
        pausedUntil = 0;
        pausedReason = null;
        const nextDelay = sampleFallbackDelay();
        nextDueAt = ts + nextDelay;
        if (active) scheduleFallback(nextDelay, ts);
        emitUpdate();
        return result;
      }

      const kind = result?.kind || classifyQuotaFailure(result);
      if (kind === 'rate_limited') {
        const hintMs = parsePositiveHintMs(result?.retryAfterMs);
        const waitMs = hintMs > 0
          ? Math.max(minIntervalMs, Math.min(60 * 60_000, Math.round(hintMs)))
          : rateLimitBackoffMs;
        pausedUntil = ts + waitMs;
        pausedReason = 'rate_limited';
        nextDueAt = pausedUntil;
        consecutiveErrors += 1;
        if (active) scheduleFallback(null, ts);
        emitUpdate();
        return result;
      }

      consecutiveErrors += 1;
      const stepIdx = Math.min(consecutiveErrors - 1, errorBackoffStepsMs.length - 1);
      const hintMs = parsePositiveHintMs(result?.retryAfterMs);
      const backoffMs = hintMs > 0
        ? Math.max(errorBackoffStepsMs[stepIdx], Math.min(60 * 60_000, Math.round(hintMs)))
        : errorBackoffStepsMs[stepIdx];
      nextDueAt = ts + backoffMs;
      if (active) scheduleFallback(backoffMs, ts);
      emitUpdate();
      return result;
    })();

    inFlight = run;
    try { return await run; }
    finally { if (inFlight === run) inFlight = null; }
  };

  const setActive = (nextActive) => {
    const flag = Boolean(nextActive);
    if (disposed || flag === active) return;
    active = flag;
    if (!active) { clearAllTimers(); return; }
    const ts = now();
    if (pausedUntil > ts) { scheduleFallback(null, ts); return; }
    if (pausedUntil > 0 && pausedUntil <= ts) {
      pausedUntil = 0;
      pausedReason = null;
      emitUpdate();
    }
    if (consecutiveErrors > 0 && nextDueAt > ts) {
      const maxErrWait = Math.max(errorBackoffStepsMs[errorBackoffStepsMs.length - 1], 60 * 60_000);
      scheduleFallback(Math.min(nextDueAt - ts, maxErrWait), ts);
      return;
    }
    if (lastSuccessAt === 0 || ts < lastSuccessAt || ts - lastSuccessAt >= focusCooldownMs) {
      void executeFetch('focus');
      return;
    }
    const remaining = nextDueAt > ts ? nextDueAt - ts : sampleFallbackDelay();
    scheduleFallback(Math.min(remaining, baseIntervalMs + jitterMs), ts);
  };

  const scheduleDebounced = (delayMs, reason, { force = false } = EMPTY_OBJ) => {
    if (disposed) return;
    if (!force && (!active || isPaused())) return;
    clearTriggerTimer();
    triggerTimer = setTimer(() => {
      triggerTimer = null;
      if (disposed) return;
      if (!force && (!active || isPaused())) return;
      void executeFetch(reason, force ? FORCE_OPT : NO_FORCE_OPT);
    }, Number.isFinite(delayMs) ? Math.min(2_147_483_647, Math.max(0, Math.round(delayMs))) : 0);
    if (typeof triggerTimer?.unref === 'function') triggerTimer.unref();
  };

  const notifyCompletion = () => {
    if (disposed || !active || isPaused()) return;
    scheduleDebounced(sampleCompletionDelay(), 'completion');
  };

  const requestManualRefresh = () => {
    if (disposed) return;
    const ts = now();
    if (pausedUntil > 0) {
      pausedUntil = 0;
      pausedReason = null;
      consecutiveErrors = 0;
      emitUpdate();
    }
    if (inFlight) return;
    const elapsed = ts - lastManualAt;
    if (debounceMs > 0 && lastManualAt > 0 && elapsed >= 0 && elapsed < debounceMs) {
      scheduleDebounced(debounceMs - elapsed, 'manual', FORCE_OPT);
      return;
    }
    lastManualAt = ts;
    void executeFetch('manual', FORCE_OPT);
  };

  const getState = () => {
    const paused = pausedUntil > now();
    return {
      active,
      disposed,
      inFlight: Boolean(inFlight),
      lastSuccessAt,
      nextDueAt,
      consecutiveErrors,
      paused,
      pausedUntil: paused ? pausedUntil : 0,
      pausedReason: paused ? pausedReason : null,
    };
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    active = false;
    clearAllTimers();
  };

  if (active) void executeFetch('init');

  return {
    setActive,
    notifyCompletion,
    requestManualRefresh,
    refreshNow: (opts = EMPTY_OBJ) => executeFetch(opts?.reason || 'direct', opts?.force ? FORCE_OPT : NO_FORCE_OPT),
    getState,
    dispose,
  };
}
