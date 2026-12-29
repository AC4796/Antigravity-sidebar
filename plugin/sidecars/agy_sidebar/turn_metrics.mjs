// One user message, including queued time. No steps-as-requests or token estimates.
const ACTIVE = new Set([1, 2, 8, 9, 11]);
const CANCELLED = new Set([6, 12]);
const NON_END_REASONS = new Set([0, 7, 12]);
const INTERRUPTED_REASONS = new Set([2, 3, 6, 11]);
const SKIP_LATER_TYPES = new Set([14, 17, 101]);
const SKIP_WORK_TYPES = new Set([17, 23, 101]);
const EMPTY_ARR = Object.freeze([]);
const timestamp = value => Number.isFinite(value) && value > 0 ? value : null;
const subagentCancelTime = step => timestamp(step.terminalAtMs) || timestamp(step.recordedCompletedAtMs);
const subagentDoneTime = step => timestamp(step.recordedCompletedAtMs) || timestamp(step.terminalAtMs);

function summarizeAttempts(requests, ambiguous, minStepIndex = -Infinity, base = null) {
  let attemptCount = 0;
  let missing = 0;
  let pending = false;
  let missingUsage = 0;
  const knownTotals = { read: 0, cachedRead: 0, uncachedRead: 0, write: 0, thinking: 0 };
  let nullMask = 0;

  const reqLen = Array.isArray(requests) ? requests.length : 0;
  for (let i = 0; i < reqLen; i++) {
    const req = requests[i];
    if (!req || typeof req !== 'object') continue;
    if (minStepIndex > -Infinity && typeof req.lastStepIndex === 'number' && req.lastStepIndex < minStepIndex) continue;
    if (Number.isFinite(req.missingAttempts) && req.missingAttempts > 0) missing += Math.floor(req.missingAttempts);
    if (req.pendingAttempt) pending = true;
    const attempts = req.attempts;
    if (!Array.isArray(attempts)) continue;
    for (let j = 0; j < attempts.length; j++) {
      attemptCount++;
      const usage = attempts[j]?.usage;
      if (!usage || typeof usage !== 'object') {
        nullMask = 31;
        missingUsage++;
        continue;
      }
      let anyNull = false;
      const r = usage.read;
      if (r === null) { nullMask |= 1; anyNull = true; } else if (typeof r === 'number' && Number.isFinite(r) && r >= 0) knownTotals.read += r;
      const cr = usage.cachedRead;
      if (cr === null) { nullMask |= 2; anyNull = true; } else if (typeof cr === 'number' && Number.isFinite(cr) && cr >= 0) knownTotals.cachedRead += cr;
      const ur = usage.uncachedRead;
      if (ur === null) { nullMask |= 4; anyNull = true; } else if (typeof ur === 'number' && Number.isFinite(ur) && ur >= 0) knownTotals.uncachedRead += ur;
      const w = usage.write;
      if (w === null) { nullMask |= 8; anyNull = true; } else if (typeof w === 'number' && Number.isFinite(w) && w >= 0) knownTotals.write += w;
      const th = usage.thinking;
      if (th === null) { nullMask |= 16; anyNull = true; } else if (typeof th === 'number' && Number.isFinite(th) && th >= 0) knownTotals.thinking += th;
      if (anyNull) missingUsage++;
    }
  }

  const incomplete = ambiguous || pending || missing > 0;
  const out = base || {};
  out.requestCount = ambiguous || pending ? null : attemptCount + missing;
  out.knownRequestCount = attemptCount + missing;
  out.missingUsageRequests = missing + missingUsage;
  out.pending = pending;
  out.associationIncomplete = ambiguous;
  out.knownTotals = knownTotals;
  out.read = incomplete || (nullMask & 1) ? null : knownTotals.read;
  out.cachedRead = incomplete || (nullMask & 2) ? null : knownTotals.cachedRead;
  out.uncachedRead = incomplete || (nullMask & 4) ? null : knownTotals.uncachedRead;
  out.write = incomplete || (nullMask & 8) ? null : knownTotals.write;
  out.thinking = incomplete || (nullMask & 16) ? null : knownTotals.thinking;
  return out;
}

export function summarizeTurnMetrics(requests, steps, userStepIndex, executors = EMPTY_ARR) {
  if (!Number.isInteger(userStepIndex) || !Array.isArray(steps)) return null;
  if (!Array.isArray(requests)) requests = EMPTY_ARR;
  if (!Array.isArray(executors)) executors = EMPTY_ARR;
  let executor = null;
  for (let i = executors.length - 1; i >= 0; i--) {
    const ex = executors[i];
    if (ex && typeof ex === 'object' && typeof ex.lastStepIndex === 'number' && ex.lastStepIndex >= userStepIndex) { executor = ex; break; }
  }
  let scopeStartIdx = -1;
  let user = null;
  let active = false;
  let finalStep = null;
  let laterExecution = false;
  let allUserSteps = true;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object' || typeof step.idx !== 'number' || step.idx < userStepIndex) continue;
    if (scopeStartIdx < 0) scopeStartIdx = i;
    const st = step.step_type;
    if (st === 14) {
      if (step.idx === userStepIndex && !user) user = step;
    } else {
      allUserSteps = false;
      if (!active && ACTIVE.has(step.status)) active = true;
    }
    if (executor) {
      if (step.idx === executor.lastStepIndex && !finalStep) finalStep = step;
      if (!laterExecution && step.idx > executor.lastStepIndex && !SKIP_LATER_TYPES.has(st)) laterExecution = true;
    }
  }
  if (!user) return null;
  let ambiguous = false;
  for (let i = 0; i < requests.length; i++) {
    const req = requests[i];
    if (req && typeof req === 'object' && typeof req.lastStepIndex === 'number' && req.lastStepIndex < 0 && Array.isArray(req.stepIndices)) {
      for (let j = 0; j < req.stepIndices.length; j++) {
        if (typeof req.stepIndices[j] === 'number' && req.stepIndices[j] > userStepIndex) { ambiguous = true; break; }
      }
      if (ambiguous) break;
    }
  }
  let state = 'unknown';
  let endedAtMs = null;
  if (user.status === 11) state = 'queued';
  else if (active) state = 'running';
  else if (executor && finalStep && !laterExecution && !NON_END_REASONS.has(executor.reason) && (!executor.executionId || !finalStep.executionId || executor.executionId === finalStep.executionId)) {
    state = executor.reason === 1 ? 'failed' : INTERRUPTED_REASONS.has(executor.reason) ? 'interrupted' : 'completed';
    if (executor.reason === 2) {
      // Last DONE step may predate cancellation. Never pretend it is cancel time.
      const lastCompleted = timestamp(finalStep.completedAtMs) || timestamp(finalStep.terminalAtMs);
      for (let i = scopeStartIdx; i < steps.length; i++) {
        const step = steps[i];
        if (!step || typeof step !== 'object' || typeof step.idx !== 'number' || step.idx < userStepIndex || !CANCELLED.has(step.status)) continue;
        if (executor.executionId && step.executionId && step.executionId !== executor.executionId) continue;
        const t = timestamp(step.terminalAtMs) || timestamp(step.completedAtMs);
        if (t && (!lastCompleted || t >= lastCompleted) && (!endedAtMs || t > endedAtMs)) endedAtMs = t;
      }
    } else {
      let errorStep = null;
      if (executor.reason === 1) {
        for (let i = steps.length - 1; i >= scopeStartIdx; i--) {
          const step = steps[i];
          if (step && typeof step === 'object' && typeof step.idx === 'number' && step.idx >= executor.lastStepIndex && step.step_type === 17) { errorStep = step; break; }
        }
      }
      const end = errorStep || finalStep;
      endedAtMs = timestamp(end?.completedAtMs) || timestamp(end?.terminalAtMs);
    }
  } else if (CANCELLED.has(user.status) && allUserSteps) {
    state = 'interrupted';
    endedAtMs = timestamp(user.terminalAtMs);
  }
  const startedAtMs = timestamp(user.createdAtMs);
  if (startedAtMs && endedAtMs && endedAtMs < startedAtMs) endedAtMs = null;
  return summarizeAttempts(requests, ambiguous, userStepIndex, {
    userStepIndex, state, startedAtMs, endedAtMs,
    duration: startedAtMs && endedAtMs ? (endedAtMs - startedAtMs) / 1000 : null,
  });
}

// A child can receive work from its parent without a USER_INPUT step. Callers
// supply only steps and executor records attributed to its latest execution.
export function summarizeSubagentExecution(steps, executors) {
  if (!Array.isArray(steps) || !steps.length) return null;
  const first = steps[0];
  if (!first || typeof first !== 'object') return null;
  const lastExec = Array.isArray(executors) && executors.length ? executors[executors.length - 1] : null;
  const executor = lastExec && typeof lastExec === 'object' ? lastExec : undefined;
  const execLastIdx = executor ? executor.lastStepIndex : null;
  let lastWork = null;
  let finalStep = null;
  let hasActive = false;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    if (!SKIP_WORK_TYPES.has(step.step_type)) lastWork = step;
    if (executor && !finalStep && step.idx === execLastIdx) finalStep = step;
    if (!hasActive && ACTIVE.has(step.status)) hasActive = true;
  }
  const confirmed = finalStep && (!lastWork || (typeof lastWork.idx === 'number' && typeof finalStep.idx === 'number' && lastWork.idx <= finalStep.idx)) && !NON_END_REASONS.has(executor.reason);
  let state = 'unknown';
  let endedAtMs = null;
  if (confirmed) {
    state = executor.reason === 1 ? 'failed' : INTERRUPTED_REASONS.has(executor.reason) ? 'interrupted' : 'completed';
    if (state === 'interrupted') {
      // A completed step is not proof of when the execution was interrupted.
      const lastDoneAt = CANCELLED.has(finalStep.status) ? null : subagentDoneTime(finalStep);
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        if (!step || typeof step !== 'object') continue;
        const time = CANCELLED.has(step.status) && typeof step.idx === 'number' && typeof finalStep.idx === 'number' && step.idx >= finalStep.idx ? subagentCancelTime(step) : null;
        if (time && (!lastDoneAt || time >= lastDoneAt) && (!endedAtMs || time > endedAtMs)) endedAtMs = time;
      }
    } else {
      let end = null;
      if (state === 'failed') {
        for (let i = steps.length - 1; i >= 0; i--) {
          const step = steps[i];
          if (step && typeof step === 'object' && step.step_type === 17 && typeof step.idx === 'number' && typeof finalStep.idx === 'number' && step.idx >= finalStep.idx) { end = step; break; }
        }
      }
      endedAtMs = subagentDoneTime(end || finalStep);
    }
  } else if (lastWork && CANCELLED.has(lastWork.status)) {
    state = 'interrupted';
    endedAtMs = subagentCancelTime(lastWork);
  } else if (hasActive) {
    state = first.status === 11 ? 'queued' : 'running';
  }
  const startedAtMs = timestamp(first.createdAtMs);
  if (startedAtMs && endedAtMs && endedAtMs < startedAtMs) endedAtMs = null;
  return {
    executionId: first.executionId, state, startedAtMs, endedAtMs,
    duration: startedAtMs && endedAtMs ? (endedAtMs - startedAtMs) / 1000 : null,
  };
}

export function summarizeSubagentTurnMetrics(requests, execution, associationIncomplete) {
  if (!execution || typeof execution !== 'object') return null;
  return summarizeAttempts(requests, associationIncomplete, -Infinity, { ...execution });
}

export function resolveTurnPhase(snapshot) {
  if (!snapshot) return 'idle';
  const state = snapshot.turnMetrics?.state;
  if (state === 'queued' || state === 'completed' || state === 'failed' || state === 'interrupted') return state;
  const q = snapshot.turnQueue;
  if (q?.hasStreamingPlanner) return 'streaming';
  if (q?.hasActiveTool) return 'running';
  if (q?.hasPendingPlanner) return 'thinking';
  if (q && !q.turnTerminal && Number.isFinite(q.waitingSinceMs) && q.waitingSinceMs > 0) return 'waiting';
  if (state === 'running' || q?.isActive) return 'running';
  return 'idle';
}

const ACTIVE_TURN_PHASES = new Set(['streaming', 'running', 'thinking', 'waiting', 'queued']);
export function isTurnPhaseActive(phase) {
  return ACTIVE_TURN_PHASES.has(phase);
}
