// 單次模型請求的生成速度與首字等待統計（精簡版：已移除底欄膠囊專用的 turnSpeed）
const nonNegativeNumber = value => {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || value.length > 64) return null;
  const t = value.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const EMPTY_GENERATION_RESULT = Object.freeze({
  requestIndex: null, ttft: null, streaming: null, duration: null, output: null, reply: null, thinking: null, tps: null,
});

export function summarizeGeneration(raw = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_GENERATION_RESULT;
  const ttft = nonNegativeNumber(raw.ttft);
  const streaming = nonNegativeNumber(raw.streaming);
  const duration = ttft !== null && streaming !== null ? ttft + streaming : null;
  const output = nonNegativeNumber(raw.output);
  const reply = nonNegativeNumber(raw.reply);
  const thinking = nonNegativeNumber(raw.thinking);
  const splitMatches = output !== null && reply !== null && thinking !== null && output === reply + thinking;
  const rawTps = output !== null && output > 0 && duration !== null && duration > 0 ? output / duration : null;
  return {
    requestIndex: raw.requestIndex ?? null,
    ttft, streaming, duration, output,
    reply: splitMatches ? reply : null,
    thinking: splitMatches ? thinking : null,
    tps: rawTps !== null && Number.isFinite(rawTps) ? rawTps : null,
  };
}

const ACTIVE_STEP_STATUSES = new Set([1, 2, 8, 9, 11]);
const PENDING_PLANNER_STATUSES = new Set([1, 2]);
const CANCELLED_STATUSES = new Set([6, 12]);
const SKIP_LATER_TYPES = new Set([14, 17, 101]);
const NON_END_REASONS = new Set([0, 7, 12]);
const validEpoch = value => Number.isFinite(value) && value > 0 ? value : null;
const EMPTY_ARR = Object.freeze([]);

export function summarizeTurnQueue(requests, steps, userStepIndex, executors = EMPTY_ARR, childExecution = false) {
  if (!Number.isInteger(userStepIndex) || !Array.isArray(steps)) return null;
  const reqs = Array.isArray(requests) ? requests : EMPTY_ARR;
  const execs = Array.isArray(executors) ? executors : EMPTY_ARR;
  let priorPlannerLinks = null;
  let currentPlannerLinks = null;
  if (!childExecution && reqs.length) {
    for (let r = 0; r < reqs.length; r++) {
      const request = reqs[r];
      if (!request) continue;
      const input = request.lastStepIndex;
      if (!Number.isInteger(input) || input < 0) continue;
      const stepIndices = request.stepIndices;
      if (!Array.isArray(stepIndices) || !stepIndices.length) continue;
      const isPrior = input < userStepIndex;
      for (let i = 0; i < stepIndices.length; i++) {
        if (typeof stepIndices[i] === 'number' && stepIndices[i] > userStepIndex) {
          if (isPrior) (priorPlannerLinks || (priorPlannerLinks = new Set())).add(stepIndices[i]);
          else (currentPlannerLinks || (currentPlannerLinks = new Set())).add(stepIndices[i]);
        }
      }
    }
  }
  const hasPriorLinks = Boolean(priorPlannerLinks && priorPlannerLinks.size);

  let executor = null;
  for (let i = execs.length - 1; i >= 0; i--) {
    if (execs[i] && typeof execs[i] === 'object' && Number.isInteger(execs[i].lastStepIndex) && execs[i].lastStepIndex >= userStepIndex) {
      executor = execs[i];
      break;
    }
  }

  let plannerSteps = null;
  let plannerIndices = null;
  let lastNonSkipStep = null;
  let user = null;
  let active = false;
  let finalStep = null;
  let laterExecution = false;
  let allUserSteps = true;
  let hasActiveTool = false;
  let hasStreamingPlanner = false;
  let hasPriorActivePlanner = false;
  let pendingPlanner = null;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    if (step.step_type === 15 && hasPriorLinks && priorPlannerLinks.has(step.idx) && !(currentPlannerLinks && currentPlannerLinks.has(step.idx))) {
      if (ACTIVE_STEP_STATUSES.has(step.status)) hasPriorActivePlanner = true;
      continue;
    }
    if (typeof step.idx !== 'number' || step.idx < userStepIndex) continue;
    const st = step.step_type;
    const status = step.status;
    if (!(st === 14 && status === 11) && st !== 101 && st !== 17) lastNonSkipStep = step;
    if (st === 14) {
      if (step.idx === userStepIndex && !user) user = step;
    } else {
      allUserSteps = false;
      if (ACTIVE_STEP_STATUSES.has(status)) {
        active = true;
        if (st !== 15) hasActiveTool = true;
      }
      if (st === 15) {
        (plannerSteps || (plannerSteps = [])).push(step);
        if (status === 8) hasStreamingPlanner = true;
        if (PENDING_PLANNER_STATUSES.has(status)) pendingPlanner = step;
      }
    }
    if (executor) {
      if (step.idx === executor.lastStepIndex && !finalStep) finalStep = step;
      if (step.idx > executor.lastStepIndex && !SKIP_LATER_TYPES.has(st)) laterExecution = true;
    }
  }
  if (!user && !childExecution) return null;

  const executionMatches = finalStep && (!executor.executionId || !finalStep.executionId || executor.executionId === finalStep.executionId);
  const executorEnded = Boolean(executor && executionMatches && !laterExecution && !NON_END_REASONS.has(executor.reason));
  const turnTerminal = childExecution ? executorEnded : !active && (
    executorEnded || (CANCELLED_STATUSES.has(user?.status) && allUserSteps)
  );

  let coveredSteps = null;
  let waits = null;
  for (let i = 0; i < reqs.length; i++) {
    const request = reqs[i];
    if (!request) continue;
    const input = request.lastStepIndex;
    const links = Array.isArray(request.stepIndices) ? request.stepIndices : EMPTY_ARR;
    if (!childExecution) {
      if (Number.isInteger(input) && input >= 0) {
        if (input < userStepIndex) continue;
      } else {
        if (!plannerSteps) continue;
        if (!plannerIndices) {
          plannerIndices = new Set();
          for (let k = 0; k < plannerSteps.length; k++) plannerIndices.add(plannerSteps[k].idx);
        }
        let hasPlanner = false;
        let hasBadLink = false;
        for (let j = 0; j < links.length; j++) {
          const idx = links[j];
          if (typeof idx !== 'number') continue;
          if (plannerIndices.has(idx)) hasPlanner = true;
          if (idx <= userStepIndex || (hasPriorLinks && priorPlannerLinks.has(idx) && !(currentPlannerLinks && currentPlannerLinks.has(idx)))) { hasBadLink = true; break; }
        }
        if (!hasPlanner || hasBadLink) continue;
      }
    }
    const ttft = request.generation?.ttft;
    if (Number.isFinite(ttft) && ttft >= 0) {
      (waits || (waits = [])).push(ttft);
      if (links.length) {
        if (!coveredSteps) coveredSteps = new Set();
        for (let j = 0; j < links.length; j++) coveredSteps.add(links[j]);
      }
    }
  }
  if (plannerSteps) {
    for (let i = 0; i < plannerSteps.length; i++) {
      const step = plannerSteps[i];
      if (coveredSteps?.has(step.idx)) continue;
      const created = validEpoch(step.createdAtMs);
      const generating = validEpoch(step.generatingAtMs);
      if (created && generating && generating >= created) {
        (waits || (waits = [])).push((generating - created) / 1000);
      }
    }
  }

  const waitingPendingPlanner = Boolean(pendingPlanner && !coveredSteps?.has(pendingPlanner.idx) && !validEpoch(pendingPlanner.generatingAtMs));
  let waitingSinceMs = null;
  if (!turnTerminal && !hasActiveTool && !hasStreamingPlanner) {
    if (pendingPlanner) {
      if (waitingPendingPlanner) {
        waitingSinceMs = validEpoch(pendingPlanner.createdAtMs);
      }
    } else if (!childExecution && !hasPriorActivePlanner && lastNonSkipStep) {
      if (lastNonSkipStep.step_type === 14) {
        waitingSinceMs = validEpoch(lastNonSkipStep.inputStartedAtMs);
      } else if (lastNonSkipStep.step_type !== 15 || lastNonSkipStep.status === 3) {
        waitingSinceMs = validEpoch(lastNonSkipStep.recordedCompletedAtMs) || validEpoch(lastNonSkipStep.terminalAtMs);
      }
    }
  }

  return {
    userStepIndex,
    waits: waits || EMPTY_ARR,
    waitingSinceMs,
    hasPendingPlanner: waitingPendingPlanner,
    hasStreamingPlanner,
    hasActiveTool,
    turnTerminal,
    isActive: active,
  };
}

const EMPTY_CONVERSATION_SPEED = Object.freeze({ avgTps: null, tpsStdDev: null, measuredRequests: 0 });

export function summarizeConversationSpeed(requests = EMPTY_ARR) {
  if (!Array.isArray(requests) || !requests.length) return EMPTY_CONVERSATION_SPEED;
  let totalOutput = 0;
  let totalDuration = 0;
  let measuredRequests = 0;
  let wMean = 0;
  let wM2 = 0;
  for (let i = 0; i < requests.length; i++) {
    const request = requests[i];
    if (request?.requestError?.kind && request.requestError.kind !== 'none') continue;
    const raw = request?.generation;
    if (!raw || typeof raw !== 'object') continue;
    let duration;
    if (typeof raw.duration === 'number' && Number.isFinite(raw.duration)) {
      duration = raw.duration;
    } else {
      const ttft = nonNegativeNumber(raw.ttft);
      const streaming = nonNegativeNumber(raw.streaming);
      if (ttft === null || streaming === null) continue;
      duration = ttft + streaming;
    }
    if (!(duration > 0)) continue;
    const output = nonNegativeNumber(raw.output);
    if (!(output > 0)) continue;
    const tps = output / duration;
    if (!Number.isFinite(tps)) continue;
    totalOutput += output;
    totalDuration += duration;
    measuredRequests++;
    // Duration-weighted online variance (West's algorithm) so tiny tool calls do not skew speed variance
    const delta = tps - wMean;
    wMean += (duration / totalDuration) * delta;
    wM2 += duration * delta * (tps - wMean);
  }
  if (measuredRequests === 0) return EMPTY_CONVERSATION_SPEED;
  const avgTps = totalOutput / totalDuration;
  return {
    avgTps: Number.isFinite(avgTps) ? avgTps : null,
    tpsStdDev: measuredRequests >= 2 ? Math.sqrt(Math.max(0, wM2 / totalDuration)) : null,
    measuredRequests,
  };
}
