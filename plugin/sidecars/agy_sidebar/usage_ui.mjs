// 參考 agy-capsule 原專案還原的高品質繁體中文圖表：Token 活動熱力圖與按模型堆疊柱狀圖
export function createUsagePresentation(formatTokens, escapeHtml) {
  const T = {
    usageToday: '今日',
    usageThisWeek: '本週',
    usageThisMonth: '本月',
    usageAllTime: '總計',
    usageAllTimeNote: '僅統計現存本機對話（刪除對話後數字會相應減少）。',
    usageUncached: '非快取輸入',
    usageCacheRead: '快取讀取',
    usageCacheWrite: '快取寫入',
    usageOutput: '輸出',
    usageLess: '少',
    usageMore: '多',
    usageLoading: '正在讀取本機對話…',
    usageEmpty: '尚無用量紀錄。',
    usageOlder: '更早',
    usageNewer: '更晚',
    usageUnknownModel: '未知模型',
    usageOtherModels: '其他模型',
    usageDefaultTier: '預設',
    usageNoneInRange: '這段時間沒有用量。',
  };

  const WEEKS = 53;
  const monthName = new Intl.DateTimeFormat('zh-TW', { month: 'short', timeZone: 'UTC' });
  const MONTH_LABELS = Object.freeze(Array.from({ length: 12 }, (_, i) => escapeHtml(monthName.format(new Date(Date.UTC(2024, i, 1))))));
  const HEAT_LEGEND_HTML = '<i class="usage-cell" data-level="0"></i><i class="usage-cell" data-level="1"></i><i class="usage-cell" data-level="2"></i><i class="usage-cell" data-level="3"></i><i class="usage-cell" data-level="4"></i>';
  const HEAT_LEGEND_BLOCK = `<span class="usage-legend">${escapeHtml(T.usageLess)}${HEAT_LEGEND_HTML}${escapeHtml(T.usageMore)}</span>`;
  const FUTURE_CELL = Object.freeze({ future: true });
  const EMPTY_DATE_MAP = new Map();
  const EMPTY_DATA = Object.freeze({});
  const EMPTY_MODEL_NAME = Object.freeze({ key: '', family: '', tier: '', isDisplay: false });
  const PALETTE = Object.freeze(['#388bfd', '#e86a24', '#00b386', '#d4940a', '#a371f7', '#e06c75']);
  const SERIES_COLORS = [...PALETTE, 'rgba(142, 142, 147, 0.55)'];
  const SPANS = Object.freeze({ day: 14, week: 12, month: 12 });
  const TIER_LABEL = Object.freeze({
    off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium',
    high: 'High', xhigh: 'XHigh', extra: 'Extra', max: 'Max', thinking: 'Thinking',
  });
  const PAREN_TIER_RE = /^(.*?)\s*\((?:thinking[\s,/-]+)?(off|minimal|low|medium|high|xhigh|extra|max)(?:\s+thinking)?\)$/i;
  const PAREN_THINK_RE = /^(.*?)\s*\((thinking)\)$/i;
  const SLUG_TIER_RE = /^([^\s()]+?)(?:-thinking)?-(off|minimal|low|medium|high|xhigh|extra|max)(?:-thinking)?$/i;
  const SLUG_THINK_RE = /^([^\s()]+)-(thinking)$/i;

  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const pad = value => (value < 10 ? '0' + value : '' + value);
  const toDate = day => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)));
  const toDay = date => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  const addMonths = (month, count) => {
    const total = (+month.slice(0, 4)) * 12 + (+month.slice(5, 7) - 1) + count;
    const y = Math.floor(total / 12);
    return `${y}-${pad(total - y * 12 + 1)}`;
  };
  const weekStart = day => {
    const date = toDate(day);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return toDay(date);
  };
  let _uDayStart = 0;
  let _uDayEnd = 0;
  let _uDayStr = '';
  const localDay = (epochMs = Date.now()) => {
    const ts = Number.isFinite(epochMs) ? epochMs : Date.now();
    if (ts >= _uDayStart && ts < _uDayEnd) return _uDayStr;
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return localDay(Date.now());
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
    d.setHours(0, 0, 0, 0);
    _uDayStart = d.getTime();
    d.setDate(day + 1);
    _uDayEnd = d.getTime();
    _uDayStr = `${y}-${pad(m + 1)}-${pad(day)}`;
    return _uDayStr;
  };
  const emptyParts = () => ({ requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
  const safeDay = value => (typeof value === 'string' && DAY_RE.test(value) && toDay(toDate(value)) === value ? value : localDay());
  const posNum = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const addParts = (target, source = EMPTY_DATA) => {
    if (!source || typeof source !== 'object') return;
    target.requests += posNum(source.requests);
    target.uncached += posNum(source.uncached);
    target.cacheRead += posNum(source.cacheRead);
    target.cacheWrite += posNum(source.cacheWrite);
    target.output += posNum(source.output);
  };
  const tokensOf = (bucket = EMPTY_DATA) =>
    (!bucket || typeof bucket !== 'object' ? 0 : posNum(bucket.uncached) + posNum(bucket.cacheRead) + posNum(bucket.cacheWrite) + posNum(bucket.output));
  const fmtInt = new Intl.NumberFormat('en-US');
  const exact = value => { const n = typeof value === 'number' ? value : (typeof value === 'string' && value.length <= 64 && value.trim() ? Number(value.trim()) : 0); if (!Number.isFinite(n)) return '0'; return n >= 0 && n < 1000 && Number.isInteger(n) ? '' + n : fmtInt.format(n); };
  const requestsText = count => exact(count) + ' 次請求';
  const unreadNote = count => usageNote(exact(count) + ' 個對話檔案未能讀取。');
  const breakdownLine = bucket =>
    `${T.usageUncached} ${exact(bucket.uncached)} · ${T.usageCacheRead} ${exact(bucket.cacheRead)} · ${T.usageCacheWrite} ${exact(bucket.cacheWrite)} · ${T.usageOutput} ${exact(bucket.output)}`;

  let _lastTotalsData = null;
  let _lastTotalsToday = '';
  let _lastTotalsVal = null;
  function usageTotals(data = EMPTY_DATA, today = localDay()) {
    if (!data || typeof data !== 'object') data = EMPTY_DATA;
    today = safeDay(today);
    if (data === _lastTotalsData && today === _lastTotalsToday && _lastTotalsVal) return _lastTotalsVal;
    const week = weekStart(today);
    const month = today.slice(0, 7);
    const minRecent = week < month ? week : month;
    const parts = { today: emptyParts(), week: emptyParts(), month: emptyParts(), all: emptyParts() };
    if (data.undated) addParts(parts.all, data.undated);
    const days = Array.isArray(data.days) ? data.days : EMPTY_USAGE_ARR;
    let since = '';
    for (let i = 0; i < days.length; i++) {
      const day = days[i];
      if (!day || typeof day.date !== 'string') continue;
      if (!since) since = day.date;
      addParts(parts.all, day);
        if (day.date < minRecent || day.date > today) continue;
        if (day.date === today) addParts(parts.today, day);
        if (day.date >= week) addParts(parts.week, day);
      if (day.date.startsWith(month)) addParts(parts.month, day);
    }
    const out = {
      today: tokensOf(parts.today),
      week: tokensOf(parts.week),
      month: tokensOf(parts.month),
      all: tokensOf(parts.all),
      requests: parts.all.requests,
      since,
      parts,
    };
    _lastTotalsData = data;
    _lastTotalsToday = today;
    _lastTotalsVal = out;
    return out;
  }

  // 與原專案一致的平方根 4 階熱力分級，避免單日極端值壓扁其他格子
  const heatLevel = (tokens, max) => (tokens > 0 && max > 0 ? Math.min(4, Math.max(1, Math.ceil(Math.sqrt(tokens / max) * 4))) : 0);

  function activityView(data = EMPTY_DATA, opts = EMPTY_DATA) {
    if (!data || typeof data !== 'object') data = EMPTY_DATA;
    const o = opts && typeof opts === 'object' ? opts : EMPTY_DATA;
    const today = safeDay(o.today);
    const scale = o.scale === 'cumulative' ? 'cumulative' : (o.scale === 'week' || o.scale === 'weekly' ? 'week' : 'day');
    const rawWeeks = typeof o.weeks === 'number' ? o.weeks : (typeof o.weeks === 'string' && o.weeks.length <= 32 && o.weeks.trim() ? Number(o.weeks.trim()) : NaN);
    const weeks = Number.isFinite(rawWeeks) && rawWeeks >= 1 ? Math.min(260, Math.floor(rawWeeks)) : WEEKS;
    const rawDays = Array.isArray(data.days) ? data.days : EMPTY_USAGE_ARR;
    const byDate = rawDays.length ? new Map() : EMPTY_DATE_MAP;
    if (rawDays.length) for (let i = 0; i < rawDays.length; i++) {
      const rd = rawDays[i];
      if (rd && typeof rd.date === 'string') byDate.set(rd.date, rd);
    }
    const cur = toDate(today);
    cur.setUTCDate(cur.getUTCDate() - ((cur.getUTCDay() + 6) % 7) - 7 * (weeks - 1));
    const isWeek = scale === 'week' || scale === 'cumulative';
    const isCum = scale === 'cumulative';
    let runningTokens = 0, runningReqs = 0, runningUncached = 0, runningCacheRead = 0, runningCacheWrite = 0, runningOutput = 0;
    const columns = new Array(weeks);
    let max = 0;
    let prevMonth = '';
    for (let week = 0; week < weeks; week++) {
      let from = '';
      let to = '';
      const days = isWeek ? null : new Array(7);
      let wTokens = 0, wReqs = 0, wUncached = 0, wCacheRead = 0, wCacheWrite = 0, wOutput = 0;
      for (let offset = 0; offset < 7; offset++) {
        const date = toDay(cur);
        if (offset === 0) from = date;
        if (offset === 6) to = date;
        const isFuture = date > today;
        const day = isFuture ? null : byDate.get(date);
        if (day) {
          const tok = tokensOf(day);
          const reqs = posNum(day.requests);
          const uncached = posNum(day.uncached);
          const cacheRead = posNum(day.cacheRead);
          const cacheWrite = posNum(day.cacheWrite);
          const output = posNum(day.output);
          if (isWeek) {
            wTokens += tok; wReqs += reqs; wUncached += uncached;
            wCacheRead += cacheRead; wCacheWrite += cacheWrite; wOutput += output;
          } else {
            if (tok > max) max = tok;
            days[offset] = { from: date, to: date, tokens: tok, requests: reqs, uncached, cacheRead, cacheWrite, output, future: false };
          }
        } else if (!isWeek) {
          days[offset] = isFuture ? FUTURE_CELL : { from: date, to: date, tokens: 0, level: 0, future: false };
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      let cells;
      if (isWeek) {
        if (isCum) {
          runningTokens += wTokens; runningReqs += wReqs; runningUncached += wUncached;
          runningCacheRead += wCacheRead; runningCacheWrite += wCacheWrite; runningOutput += wOutput;
          if (runningTokens > max) max = runningTokens;
          cells = [{ from, to, tokens: runningTokens, weekDelta: wTokens, requests: runningReqs, uncached: runningUncached, cacheRead: runningCacheRead, cacheWrite: runningCacheWrite, output: runningOutput, future: false }];
        } else {
          if (wTokens > max) max = wTokens;
          cells = [{ from, to, tokens: wTokens, requests: wReqs, uncached: wUncached, cacheRead: wCacheRead, cacheWrite: wCacheWrite, output: wOutput, future: false }];
        }
      } else {
        cells = days;
      }
      const monthKey = from.slice(0, 7);
      columns[week] = {
        month: week > 0 && monthKey !== prevMonth ? monthKey : '',
        cells,
      };
      prevMonth = monthKey;
    }
    for (let c = 0; c < weeks; c++) {
      const cells = columns[c].cells;
      for (let i = 0; i < cells.length; i++) { const cl = cells[i]; if (!cl.future) cl.level = cl.tokens > 0 ? heatLevel(cl.tokens, max) : 0; }
    }
    return { scale: isCum ? 'cumulative' : (isWeek ? 'week' : 'day'), columns };
  }

  const usageNote = text => `<div class="usage-note">${escapeHtml(text)}</div>`;
  const LOADING_HTML = usageNote(T.usageLoading);
  const EMPTY_NOTE_HTML = usageNote(T.usageEmpty);
  const NONE_IN_RANGE_HTML = usageNote(T.usageNoneInRange);
  const totalTip = (value, part, extra = '') => {
    const base = value > 0
      ? `${exact(value)} tokens · ${requestsText(part.requests)}\n${breakdownLine(part)}`
      : '0 tokens';
    return extra ? `${base}\n${extra}` : base;
  };
  const totalCard = (key, value, part, extra = '') =>
    `<div class="usage-total" title="${escapeHtml(totalTip(value, part, extra))}"><span>${escapeHtml(T[key])}</span><b>${formatTokens(value)}</b></div>`;
  const span = item => (item.from === item.to ? item.from : `${item.from} – ${item.to}`);
  const cellTip = item => (item.tokens
    ? `${span(item)} · ${item.weekDelta !== undefined ? '累計 ' : ''}${exact(item.tokens)} tokens${item.weekDelta > 0 ? `（當週 +${exact(item.weekDelta)}）` : ''} · ${requestsText(item.requests)}\n${breakdownLine(item)}`
    : span(item));
  const cell = item => {
    if (item.future) return '<i class="usage-cell" data-future></i>';
    if (!item.tokens && item.from === item.to) return '<i class="usage-cell" data-level="0" title="' + item.from + '"></i>';
    if (!item.tokens) return '<i class="usage-cell" data-level="0" title="' + item.from + ' – ' + item.to + '"></i>';
    return `<i class="usage-cell" data-level="${item.level}" title="${escapeHtml(cellTip(item))}"></i>`;
  };
  let _actCache = null;
  function renderActivityHtml(data, mode = 'daily', today = localDay()) {
    const scale = mode === 'cumulative' ? 'cumulative' : (mode === 'weekly' || mode === 'week' ? 'week' : 'day');
    if (!data || typeof data !== 'object') return LOADING_HTML;
    today = safeDay(today);
    if (_actCache && _actCache.data === data && _actCache.scale === scale && _actCache.today === today) return _actCache.html;
    const unreadCount = posNum(data.unread); const unread = unreadCount > 0 ? unreadNote(unreadCount) : '';
    const totals = usageTotals(data, today);
    if (!totals.requests) {
      const emptyHtml = unread ? (EMPTY_NOTE_HTML + unread) : EMPTY_NOTE_HTML;
      _actCache = { data, scale, today, html: emptyHtml };
      return emptyHtml;
    }

    const view = activityView(data, { today, scale });
    const reqStr = requestsText(totals.requests);
    const since = totals.since ? ('始於 ' + totals.since + ' · ' + reqStr) : reqStr;

    let heatCols = '';
    for (let ci = 0; ci < view.columns.length; ci++) {
      const column = view.columns[ci];
      heatCols += '<div class="usage-heat-col">';
      if (column.month) heatCols += '<span class="usage-heat-month">' + MONTH_LABELS[Number(column.month.slice(5)) - 1] + '</span>';
      for (let ki = 0; ki < column.cells.length; ki++) heatCols += cell(column.cells[ki]);
      heatCols += '</div>';
    }
    const html = `<div class="usage-totals">${totalCard('usageToday', totals.today, totals.parts.today)}${totalCard('usageThisWeek', totals.week, totals.parts.week)}${totalCard('usageThisMonth', totals.month, totals.parts.month)}${totalCard('usageAllTime', totals.all, totals.parts.all, T.usageAllTimeNote)}</div>`
      + `<div class="usage-heat" data-scale="${view.scale === 'cumulative' ? 'week' : view.scale}" data-mode="${view.scale}" role="img" aria-label="Token 活動">${heatCols}</div>`
      + `<div class="usage-foot"><span>${escapeHtml(since)}</span>${HEAT_LEGEND_BLOCK}</div>`
      + unread;
    _actCache = { data, scale, today, html };
    return html;
  }

  const MODELS_PREFIX_RE = /^models\//i;
  const HAS_WS_RE = /\s/;
  const SLUG_SEP_RE = /[\s._-]+/g;
  const DISPLAY_NAME_RE = /\s|[A-Z]/;
  const modelNameCache = new Map();
  function splitModelName(raw) {
    let rawKey;
    if (typeof raw === 'string') rawKey = raw;
    else { try { rawKey = String(raw || ''); } catch { rawKey = ''; } }
    if (rawKey.length > 256) rawKey = rawKey.slice(0, 256);
    const hit = modelNameCache.get(rawKey);
    if (hit) return hit;
    const trimmed = rawKey.trim().replace(MODELS_PREFIX_RE, '').trim();
    let result;
    if (!trimmed) {
      result = EMPTY_MODEL_NAME;
    } else {
      let family = trimmed;
      let tier = '';
      let match = PAREN_TIER_RE.exec(trimmed) || PAREN_THINK_RE.exec(trimmed);
      if (match && match[1].trim()) {
        family = match[1].trim();
        tier = TIER_LABEL[match[2].toLowerCase()] || match[2];
      } else if (!HAS_WS_RE.test(trimmed)) {
        match = SLUG_TIER_RE.exec(trimmed) || SLUG_THINK_RE.exec(trimmed);
        if (match && match[1].length >= 2) {
          family = match[1];
          tier = TIER_LABEL[match[2].toLowerCase()] || match[2];
        }
      }
      const key = family.toLowerCase().replace(SLUG_SEP_RE, '-');
      const isDisplay = DISPLAY_NAME_RE.test(family);
      result = { key, family, tier, isDisplay };
    }
    if (modelNameCache.size >= 256) modelNameCache.delete(modelNameCache.keys().next().value);
    modelNameCache.set(rawKey, result);
    return result;
  }

  function usagePeriods(today, period, shift) {
    const unit = SPANS[period] ? period : 'day';
    const count = SPANS[unit];
    const out = new Array(count);
    if (unit === 'month') {
      const firstMonth = addMonths(today.slice(0, 7), count * shift - count + 1);
      const cur = toDate(firstMonth + '-01');
      for (let i = 0; i < count; i++) {
        const y = cur.getUTCFullYear();
        const m = cur.getUTCMonth() + 1;
        const month = `${y}-${pad(m)}`;
        cur.setUTCMonth(cur.getUTCMonth() + 1);
        const endDate = new Date(cur.getTime() - 86_400_000);
        out[i] = { from: month + '-01', to: toDay(endDate), name: month, label: String(m) };
      }
      return out;
    }
    const step = unit === 'week' ? 7 : 1;
    const cur = toDate(today);
    const weekOffset = unit === 'week' ? -((cur.getUTCDay() + 6) % 7) : 0;
    cur.setUTCDate(cur.getUTCDate() + weekOffset + step * (count * shift - count + 1));
    for (let i = 0; i < count; i++) {
      const from = toDay(cur);
      const fromM = cur.getUTCMonth() + 1;
      const fromD = cur.getUTCDate();
      let to = from;
      if (step > 1) {
        cur.setUTCDate(cur.getUTCDate() + step - 1);
        to = toDay(cur);
        cur.setUTCDate(cur.getUTCDate() + 1);
      } else {
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      out[i] = {
        from,
        to,
        name: from === to ? from : `${from} – ${to}`,
        label: unit === 'week' ? `${fromM}/${fromD}` : String(fromD),
      };
    }
    return out;
  }

  let _lastRankData = null;
  let _lastRankToday = '';
  let _lastRankCache = null;
  function getModelRanking(data, today) {
    if (data && data === _lastRankData && today === _lastRankToday && _lastRankCache) return _lastRankCache;
    const rawDays = Array.isArray(data.days) ? data.days : EMPTY_USAGE_ARR;
    const days = rawDays.length && rawDays.at(-1)?.date > today ? rawDays.filter(day => day && typeof day.date === 'string' && !(day.date > today)) : rawDays;
    const allTime = new Map();
    const familyLabel = new Map();
    for (let di = 0; di < days.length; di++) {
      const day = days[di];
      if (!day || typeof day.date !== 'string') continue;
      const dModels = day.models;
      if (!Array.isArray(dModels)) continue;
      for (let mi = 0; mi < dModels.length; mi++) {
        const model = dModels[mi];
        if (!model || typeof model !== 'object') continue;
        const parsed = splitModelName(model.name);
        allTime.set(parsed.key, (allTime.get(parsed.key) || 0) + tokensOf(model));
        const existing = familyLabel.get(parsed.key);
        if (!existing || (parsed.isDisplay && !existing.isDisplay) || (parsed.isDisplay === existing.isDisplay && parsed.family < existing.family)) {
          familyLabel.set(parsed.key, { name: parsed.family, isDisplay: parsed.isDisplay });
        }
      }
    }
    const sorted = [...allTime].sort(cmpAllTimeDesc);
    const ranked = new Array(sorted.length);
    const slotOf = new Map();
    for (let i = 0; i < sorted.length; i++) {
      const key = sorted[i][0];
      ranked[i] = key;
      slotOf.set(key, i < PALETTE.length ? i : PALETTE.length);
    }
    _lastRankData = data;
    _lastRankToday = today;
    _lastRankCache = { days, familyLabel, ranked, slotOf };
    return _lastRankCache;
  }

  const EMPTY_USAGE_ARR = Object.freeze([]);
  const cmpAllTimeDesc = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
  const cmpTierDesc = (a, b) => b.tokens - a.tokens || (a.tier < b.tier ? -1 : a.tier > b.tier ? 1 : 0);
  const cmpFamilyDesc = (a, b) => b.tokens - a.tokens || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const cmpModelDesc = (a, b) => (a.name === null) - (b.name === null) || b.tokens - a.tokens;
  function modelView(data = EMPTY_DATA, opts = EMPTY_DATA) {
    if (!data || typeof data !== 'object') data = EMPTY_DATA;
    const { today: rawToday = localDay(), period = 'day', shift = 0 } = (opts && typeof opts === 'object' ? opts : EMPTY_DATA);
    const today = safeDay(rawToday);
    const unit = SPANS[period] ? period : 'day';
    const { days, familyLabel, ranked, slotOf } = getModelRanking(data, today);
    const seriesLen = SERIES_COLORS.length;
    const series = new Array(seriesLen);
    for (let i = 0; i < seriesLen; i++) {
      const isPalette = i < PALETTE.length;
      const key = isPalette ? ranked[i] : null;
      series[i] = {
        key,
        name: key === null ? null : (key === undefined ? undefined : familyLabel.get(key)?.name ?? ''),
        color: SERIES_COLORS[i],
        requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0,
        tiersMap: null,
        familiesMap: null,
      };
    }
    const safeShift = typeof shift === 'number' && Number.isFinite(shift) ? Math.max(-1000, Math.min(0, Math.trunc(shift))) : 0;
    const bars = usagePeriods(today, unit, safeShift);
    for (let i = 0; i < bars.length; i++) {
      bars[i].tokens = 0;
      bars[i].requests = 0;
      bars[i].parts = null;
    }
    const pageParts = emptyParts();
    const minFrom = bars[0].from;
    const maxTo = bars.at(-1).to;
    let barIdx = 0;
    let firstDate = '';
    for (let di = 0; di < days.length; di++) {
      const day = days[di];
      if (!day || typeof day.date !== 'string') continue;
      if (!firstDate) firstDate = day.date;
      if (day.date < minFrom) continue;
      if (day.date > maxTo) break;
      while (barIdx < bars.length && bars[barIdx].to < day.date) barIdx++;
      const bar = bars[barIdx];
      if (!bar || day.date < bar.from) continue;
      const dModels = day.models;
      if (!Array.isArray(dModels)) continue;
      for (let mi = 0; mi < dModels.length; mi++) {
        const model = dModels[mi];
        if (!model || typeof model !== 'object') continue;
        const parsed = splitModelName(model.name);
        const slot = slotOf.get(parsed.key);
        if (slot === undefined) continue;
        const tokens = tokensOf(model);
        (bar.parts || (bar.parts = new Array(seriesLen).fill(0)))[slot] += tokens;
        bar.tokens += tokens;
        bar.requests += posNum(model.requests);
        addParts(pageParts, model);
        const entry = series[slot];
        addParts(entry, model);
        if (slot < PALETTE.length) {
          const tm = entry.tiersMap || (entry.tiersMap = new Map());
          let tierBucket = tm.get(parsed.tier);
          if (!tierBucket) { tierBucket = emptyParts(); tm.set(parsed.tier, tierBucket); }
          addParts(tierBucket, model);
        } else {
          const fm = entry.familiesMap || (entry.familiesMap = new Map());
          let famBucket = fm.get(parsed.key);
          if (!famBucket) {
            famBucket = { name: familyLabel.get(parsed.key)?.name ?? '', requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
            fm.set(parsed.key, famBucket);
          }
          addParts(famBucket, model);
        }
      }
    }
    const finalized = new Array(seriesLen);
    const models = [];
    for (let i = 0; i < seriesLen; i++) {
      const entry = series[i];
      let tiers = EMPTY_USAGE_ARR;
      if (entry.tiersMap && entry.tiersMap.size) {
        tiers = [];
        for (const [tier, b] of entry.tiersMap) {
          const tok = tokensOf(b);
          if (tok > 0) tiers.push({ tier, tokens: tok, requests: b.requests, uncached: b.uncached, cacheRead: b.cacheRead, cacheWrite: b.cacheWrite, output: b.output });
        }
        if (tiers.length > 1) tiers.sort(cmpTierDesc);
      }
      let families = EMPTY_USAGE_ARR;
      if (entry.familiesMap && entry.familiesMap.size) {
        families = [];
        for (const b of entry.familiesMap.values()) {
          const tok = tokensOf(b);
          if (tok > 0) families.push({ name: b.name, tokens: tok, requests: b.requests, uncached: b.uncached, cacheRead: b.cacheRead, cacheWrite: b.cacheWrite, output: b.output });
        }
        if (families.length > 1) families.sort(cmpFamilyDesc);
      }
      const item = {
        key: entry.key,
        name: entry.name,
        color: entry.color,
        requests: entry.requests,
        uncached: entry.uncached,
        cacheRead: entry.cacheRead,
        cacheWrite: entry.cacheWrite,
        output: entry.output,
        tokens: tokensOf(entry),
        tiers,
        families,
      };
      finalized[i] = item;
      if (item.tokens > 0) models.push(item);
    }
    if (models.length > 1) models.sort(cmpModelDesc);
    let maxBar = 0;
    for (let i = 0; i < bars.length; i++) if (bars[i].tokens > maxBar) maxBar = bars[i].tokens;
    const first = bars[0], last = bars[bars.length - 1];
    const start = unit === 'month' ? first.name : first.from;
    const end = unit === 'month' ? last.name : last.to;
    return {
      bars,
      series: finalized,
      max: maxBar,
      tokens: tokensOf(pageParts),
      requests: pageParts.requests,
      parts: pageParts,
      models,
      range: `${start} – ${end.slice(0, 4) === start.slice(0, 4) ? end.slice(5) : end}`,
      older: Boolean(firstDate && first.from > firstDate),
      newer: shift < 0,
    };
  }

  const seriesNameOf = entry => (entry.name === null ? T.usageOtherModels : entry.name || T.usageUnknownModel);
  const navStepBtn = (delta, label, enabled) => {
    const esc = escapeHtml(label);
    return `<button type="button" data-usage-shift="${delta}" aria-label="${esc}" title="${esc}"${enabled ? '' : ' disabled'}>${delta < 0 ? '‹' : '›'}</button>`;
  };
  const modelRowTip = entry => {
    let tip = `${breakdownLine(entry)} · ${requestsText(entry.requests)}`;
    const totalTok = entry.tokens || 0;
    if (entry.name === null && entry.families.length) {
      for (let i = 0; i < entry.families.length; i++) {
        const fam = entry.families[i];
        const pct = totalTok > 0 ? Math.round(fam.tokens / totalTok * 100) : 0;
        tip += `\n${fam.name || T.usageUnknownModel}：${exact(fam.tokens)} (${pct}%) · ${requestsText(fam.requests)}`;
      }
    } else if (entry.tiers.length) {
      let hasTier = false;
      for (let i = 0; i < entry.tiers.length; i++) if (entry.tiers[i].tier) { hasTier = true; break; }
      if (hasTier) for (let i = 0; i < entry.tiers.length; i++) {
        const item = entry.tiers[i];
        const pct = totalTok > 0 ? Math.round(item.tokens / totalTok * 100) : 0;
        tip += `\n${item.tier || T.usageDefaultTier}：${exact(item.tokens)} (${pct}%) · ${requestsText(item.requests)}`;
      }
    }
    return tip;
  };
  let _modCache = null;
  function renderModelUsageHtml(data, period = 'day', page = 0, opts) {
    if (period && typeof period === 'object' && opts === undefined) {
      opts = period;
      period = opts.period ?? 'day';
      page = typeof opts.shift === 'number' && Number.isFinite(opts.shift) ? -opts.shift : (opts.page ?? 0);
    }
    const { showUnread = false, today: rawToday = localDay() } = (opts && typeof opts === 'object' ? opts : EMPTY_DATA);
    if (!data || typeof data !== 'object') return LOADING_HTML;
    const today = safeDay(rawToday);
    const unit = SPANS[period] ? period : 'day';
    const rawPage = typeof page === 'number' ? page : (typeof page === 'string' && page.length <= 32 ? Number(page) : 0);
    const shift = -(Number.isFinite(rawPage) && rawPage > 0 ? Math.min(1000, Math.floor(rawPage)) : 0);
    if (_modCache && _modCache.data === data && _modCache.unit === unit && _modCache.shift === shift && _modCache.showUnread === showUnread && _modCache.today === today) return _modCache.html;
    const unreadCount = showUnread ? posNum(data.unread) : 0; const unread = unreadCount > 0 ? unreadNote(unreadCount) : '';
    if (!Array.isArray(data.days) || !data.days.length) {
      const emptyHtml = unread ? (EMPTY_NOTE_HTML + unread) : EMPTY_NOTE_HTML;
      _modCache = { data, unit, shift, showUnread, today, html: emptyHtml };
      return emptyHtml;
    }

    const view = modelView(data, { today, period: unit, shift });
    const stride = unit === 'week' ? 2 : 1;
    const barCount = view.bars.length;
    const totalTip = view.tokens > 0
      ? `${exact(view.tokens)} tokens · ${requestsText(view.requests)}\n${breakdownLine(view.parts)}`
      : '0 tokens';

    let barsHtml = '';
    for (let bi = 0; bi < barCount; bi++) {
      const item = view.bars[bi];
      const weight = (item.tokens > 0 && view.max > 0) ? Math.max(1, Math.round(item.tokens / view.max * 1000)) : 0;
      let tip = item.name;
      let stackHtml = '';
      if (item.tokens && item.parts) {
        tip += ' · ' + exact(item.tokens) + ' tokens · ' + requestsText(item.requests);
        let segs = '';
        for (let slot = 0; slot < item.parts.length; slot++) {
          const tokens = item.parts[slot];
          if (!tokens) continue;
          tip += '\n' + seriesNameOf(view.series[slot]) + '：' + exact(tokens);
          segs += '<i style="flex:' + Math.max(1, Math.round(tokens / item.tokens * 1000)) + ' 0 0;background:' + view.series[slot].color + '"></i>';
        }
        stackHtml = '<span class="usage-bar-stack" style="flex:' + weight + ' 0 0">' + segs + '</span>';
      }
      barsHtml += '<div class="usage-bar" title="' + escapeHtml(tip) + '"><span style="flex:' + (1000 - weight) + ' 0 0"></span>'
        + stackHtml
        + ((barCount - 1 - bi) % stride === 0 ? '<span class="usage-bar-x">' + escapeHtml(item.label) + '</span>' : '')
        + '</div>';
    }
    let modelsHtml = '';
    for (let mi = 0; mi < view.models.length; mi++) {
      const entry = view.models[mi];
      modelsHtml += `<div class="usage-model" title="${escapeHtml(modelRowTip(entry))}">`
        + `<span class="usage-dot" style="background:${entry.color}"></span>`
        + `<span class="usage-model-name">${escapeHtml(seriesNameOf(entry))}</span>`
        + `<span class="usage-model-share">${view.tokens > 0 ? Math.round(entry.tokens / view.tokens * 100) : 0}%</span>`
        + `<span class="usage-model-tokens">${formatTokens(entry.tokens)}</span></div>`;
    }
    const rangeEsc = escapeHtml(view.range);
    const html = `<div class="usage-nav">${navStepBtn(-1, T.usageOlder, view.older)}<span class="usage-range" title="${rangeEsc}">${rangeEsc}</span>${navStepBtn(1, T.usageNewer, view.newer)}`
      + `<span class="usage-nav-total" title="${escapeHtml(totalTip)}">${formatTokens(view.tokens)} · ${escapeHtml(requestsText(view.requests))}</span></div>`
      + `<div class="usage-bars" role="img" aria-label="按模型統計">${barsHtml}</div>`
      + (modelsHtml ? `<div class="usage-models">${modelsHtml}</div>` : NONE_IN_RANGE_HTML)
      + unread;
    _modCache = { data, unit, shift, showUnread, today, html };
    return html;
  }

  function clearCache() {
    _uDayStart = 0;
    _uDayEnd = 0;
    _uDayStr = '';
    _lastTotalsData = null;
    _lastTotalsToday = '';
    _lastTotalsVal = null;
    _actCache = null;
    _modCache = null;
    _lastRankData = null;
    _lastRankToday = '';
    _lastRankCache = null;
    modelNameCache.clear();
  }

  return { localDay, usageTotals, renderActivityHtml, renderModelUsageHtml, clearCache };
}
