// 繁體中文精簡版：Token 活動熱力圖與按模型統計（純側邊欄使用，v1.3.0）
export function createUsagePresentation(formatTokens, escapeHtml) {
  const WEEKS = 53;
  const COUNTERS = ['uncached', 'cacheRead', 'cacheWrite', 'output'];
  const MODEL_COLORS = ['#3b82f6', '#e86a24', '#10b981', '#a855f7', '#eab308', '#ec4899', '#14b8a6', '#94a3b8'];

  const pad = value => String(value).padStart(2, '0');
  const toDate = day => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))));
  const toDay = date => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  const addDays = (day, count) => {
    const date = toDate(day);
    date.setUTCDate(date.getUTCDate() + count);
    return toDay(date);
  };
  const weekStart = day => addDays(day, -((toDate(day).getUTCDay() + 6) % 7));
  const localDay = (epochMs = Date.now()) => {
    const date = new Date(epochMs);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };
  const emptyParts = () => ({ requests: 0, uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
  const addParts = (target, source = {}) => {
    target.requests += source.requests || 0;
    for (const key of COUNTERS) target[key] += source[key] || 0;
  };
  const tokensOf = (bucket = {}) => (bucket.uncached || 0) + (bucket.cacheRead || 0) + (bucket.cacheWrite || 0) + (bucket.output || 0);
  const exact = value => Number(value || 0).toLocaleString('en-US');
  const breakdownLine = bucket =>
    `非快取輸入 ${exact(bucket.uncached)} · 快取讀取 ${exact(bucket.cacheRead)} · 快取寫入 ${exact(bucket.cacheWrite)} · 輸出 ${exact(bucket.output)}`;

  function usageTotals(data = {}, today = localDay()) {
    const week = weekStart(today);
    const month = today.slice(0, 7);
    const parts = { today: emptyParts(), week: emptyParts(), month: emptyParts(), all: emptyParts() };
    if (data.undated) addParts(parts.all, data.undated);
    let since = '';
    for (const day of data.days || []) {
      addParts(parts.all, day);
      since ||= day.date;
      if (day.date > today) continue;
      if (day.date === today) addParts(parts.today, day);
      if (day.date >= week) addParts(parts.week, day);
      if (day.date.slice(0, 7) === month) addParts(parts.month, day);
    }
    return { parts, since };
  }

  function levelScale(values) {
    const positive = values.filter(v => v > 0).sort((a, b) => a - b);
    if (!positive.length) return () => 0;
    const at = q => positive[Math.min(positive.length - 1, Math.floor((positive.length - 1) * q))];
    const cuts = [at(0.25), at(0.5), at(0.75)];
    return value => {
      if (value <= 0) return 0;
      if (value <= cuts[0]) return 1;
      if (value <= cuts[1]) return 2;
      if (value <= cuts[2]) return 3;
      return 4;
    };
  }

  function normalizeModelFamily(rawName) {
    const name = String(rawName || '').trim();
    if (!name) return '未知模型';
    return name.replace(/\s*\((?:low|medium|high|max|minimal|default|thinking)\)\s*$/i, '').trim() || name;
  }

  function renderActivityHtml(data, mode = 'daily', maxWeeks = 26) {
    if (!data) return '<div class="usage-empty">正在讀取本機對話…</div>';
    const today = localDay();
    const { parts, since } = usageTotals(data, today);
    const hasAny = tokensOf(parts.all) > 0;
    const summaryCards = [
      ['今日', parts.today],
      ['本週', parts.week],
      ['本月', parts.month],
      ['累計', parts.all],
    ].map(([label, bucket]) => {
      const tip = `${label}：${exact(bucket.requests)} 次請求\n${breakdownLine(bucket)}${label === '累計' && since ? `\n始於 ${since}（僅統計現存本機對話）` : ''}`;
      return `<div class="usage-stat" title="${escapeHtml(tip)}"><span class="usage-stat-label">${label}</span><span class="usage-stat-val">${formatTokens(tokensOf(bucket))}</span></div>`;
    }).join('');

    if (!hasAny) {
      return `<div class="usage-stats-grid">${summaryCards}</div><div class="usage-empty">尚無用量記錄。</div>`;
    }

    const dayMap = new Map((data.days || []).map(d => [d.date, d]));
    const visibleWeeks = Math.max(8, Math.min(WEEKS, maxWeeks));
    const currentWeekStart = weekStart(today);
    const firstWeekStart = addDays(currentWeekStart, -(visibleWeeks - 1) * 7);

    let gridHtml = '';
    if (mode === 'weekly') {
      const weeks = [];
      for (let w = 0; w < visibleWeeks; w++) {
        const ws = addDays(firstWeekStart, w * 7);
        const bucket = emptyParts();
        for (let d = 0; d < 7; d++) {
          const entry = dayMap.get(addDays(ws, d));
          if (entry) addParts(bucket, entry);
        }
        weeks.push({ start: ws, end: addDays(ws, 6), bucket, tokens: tokensOf(bucket) });
      }
      const level = levelScale(weeks.map(w => w.tokens));
      gridHtml = `<div class="usage-week-strip">${weeks.map(w => {
        const tip = `${w.start} ~ ${w.end}\n${formatTokens(w.tokens)} tokens · ${exact(w.bucket.requests)} 次請求\n${breakdownLine(w.bucket)}`;
        return `<i class="usage-cell usage-week-cell" data-level="${level(w.tokens)}" title="${escapeHtml(tip)}"></i>`;
      }).join('')}</div>`;
    } else {
      const cells = [];
      for (let w = 0; w < visibleWeeks; w++) {
        const ws = addDays(firstWeekStart, w * 7);
        for (let d = 0; d < 7; d++) {
          const day = addDays(ws, d);
          const future = day > today;
          const bucket = dayMap.get(day) || emptyParts();
          cells.push({ day, future, bucket, tokens: tokensOf(bucket) });
        }
      }
      const level = levelScale(cells.filter(c => !c.future).map(c => c.tokens));
      const cols = [];
      for (let w = 0; w < visibleWeeks; w++) {
        const colCells = cells.slice(w * 7, w * 7 + 7).map(c => {
          if (c.future) return '<i class="usage-cell usage-cell-future"></i>';
          const tip = `${c.day}\n${formatTokens(c.tokens)} tokens · ${exact(c.bucket.requests)} 次請求\n${breakdownLine(c.bucket)}`;
          return `<i class="usage-cell" data-level="${level(c.tokens)}" title="${escapeHtml(tip)}"></i>`;
        }).join('');
        cols.push(`<div class="usage-col">${colCells}</div>`);
      }
      gridHtml = `<div class="usage-heat-grid">${cols.join('')}</div>`;
    }

    const unreadNote = data.unread > 0 ? `<div class="usage-note">有 ${data.unread} 個對話檔案暫時無法讀取。</div>` : '';
    return `
      <div class="usage-stats-grid">${summaryCards}</div>
      ${gridHtml}
      <div class="usage-legend"><span>少</span>${[0, 1, 2, 3, 4].map(l => `<i class="usage-cell" data-level="${l}"></i>`).join('')}<span>多</span></div>
      ${unreadNote}
    `;
  }

  function renderModelUsageHtml(data, granularity = 'day', page = 0) {
    if (!data) return '<div class="usage-empty">正在讀取本機對話…</div>';
    const today = localDay();
    const dayMap = new Map((data.days || []).map(d => [d.date, d]));
    const slots = [];
    const safePage = Math.max(0, Number(page) || 0);

    if (granularity === 'day') {
      const count = 14;
      const end = addDays(today, -safePage * count);
      for (let i = count - 1; i >= 0; i--) {
        const d = addDays(end, -i);
        slots.push({ key: d, shortLabel: d.slice(5), fullLabel: d, days: [d] });
      }
    } else if (granularity === 'week') {
      const count = 12;
      const currentWs = weekStart(today);
      const endWs = addDays(currentWs, -safePage * count * 7);
      for (let i = count - 1; i >= 0; i--) {
        const ws = addDays(endWs, -i * 7);
        const days = Array.from({ length: 7 }, (_, offset) => addDays(ws, offset));
        slots.push({ key: ws, shortLabel: ws.slice(5), fullLabel: `${ws} ~ ${addDays(ws, 6)}`, days });
      }
    } else {
      const count = 12;
      const now = new Date();
      const baseYear = now.getFullYear();
      const baseMonth = now.getMonth() - safePage * count;
      for (let i = count - 1; i >= 0; i--) {
        const dt = new Date(Date.UTC(baseYear, baseMonth - i, 1));
        const ym = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`;
        const matchingDays = (data.days || []).filter(d => d.date.startsWith(ym)).map(d => d.date);
        slots.push({ key: ym, shortLabel: `${dt.getUTCMonth() + 1}月`, fullLabel: ym, days: matchingDays });
      }
    }

    const familyTotals = new Map();
    const slotModels = slots.map(slot => {
      const map = new Map();
      let total = 0;
      for (const d of slot.days) {
        const entry = dayMap.get(d);
        if (!entry) continue;
        for (const m of entry.models || []) {
          const family = normalizeModelFamily(m.name);
          const tok = tokensOf(m);
          if (tok <= 0) continue;
          const cur = map.get(family) || { ...emptyParts() };
          addParts(cur, m);
          map.set(family, cur);
          familyTotals.set(family, (familyTotals.get(family) || 0) + tok);
          total += tok;
        }
      }
      return { ...slot, map, total };
    });

    const grandTotal = [...familyTotals.values()].reduce((a, b) => a + b, 0);
    const rangeLabel = slots.length ? `${slots[0].shortLabel} – ${slots.at(-1).shortLabel}` : '';
    if (grandTotal <= 0) {
      return `<div class="model-range-label">${escapeHtml(rangeLabel)}</div><div class="usage-empty">這段時間沒有用量。</div>`;
    }

    const sortedFamilies = [...familyTotals.entries()].sort((a, b) => b[1] - a[1]);
    const topFamilies = sortedFamilies.slice(0, 7).map(([name]) => name);
    const hasOther = sortedFamilies.length > 7;
    const colorOf = name => {
      const idx = topFamilies.indexOf(name);
      return idx >= 0 ? MODEL_COLORS[idx] : MODEL_COLORS[7];
    };
    const maxSlotTotal = Math.max(...slotModels.map(s => s.total), 1);

    const barsHtml = slotModels.map(slot => {
      const rawSegs = [];
      const tipLines = [slot.fullLabel];
      if (slot.total > 0) {
        for (const fam of topFamilies) {
          const b = slot.map.get(fam);
          if (!b) continue;
          const tok = tokensOf(b);
          rawSegs.push({ pct: Math.max(2, (tok / maxSlotTotal) * 100), color: colorOf(fam) });
          tipLines.push(`${fam}：${formatTokens(tok)}（${exact(b.requests)} 次請求）`);
        }
        if (hasOther) {
          let otherTok = 0;
          let otherReq = 0;
          for (const [fam, b] of slot.map) {
            if (topFamilies.includes(fam)) continue;
            otherTok += tokensOf(b);
            otherReq += b.requests || 0;
          }
          if (otherTok > 0) {
            rawSegs.push({ pct: Math.max(2, (otherTok / maxSlotTotal) * 100), color: MODEL_COLORS[7] });
            tipLines.push(`其他模型：${formatTokens(otherTok)}（${exact(otherReq)} 次請求）`);
          }
        }
      } else {
        tipLines.push('無用量');
      }
      // 防止多模型最小高度加總超過 100% 造成柱狀條溢出
      const sumPct = rawSegs.reduce((s, item) => s + item.pct, 0);
      const norm = sumPct > 100 ? 100 / sumPct : 1;
      const segments = rawSegs.map(item =>
        `<i style="height:${(item.pct * norm).toFixed(1)}%;background:${item.color}"></i>`
      ).join('');
      return `<div class="model-bar-col" title="${escapeHtml(tipLines.join('\n'))}"><div class="model-bar-track">${segments}</div></div>`;
    }).join('');

    const legendEntries = topFamilies.map(name => [name, familyTotals.get(name) || 0, colorOf(name)]);
    if (hasOther) {
      const otherSum = sortedFamilies.slice(7).reduce((s, [, v]) => s + v, 0);
      legendEntries.push(['其他模型', otherSum, MODEL_COLORS[7]]);
    }
    const legendHtml = legendEntries.map(([name, tok, color]) => {
      const share = Math.round((tok / grandTotal) * 100);
      return `<div class="model-legend-row"><span class="model-legend-name"><i class="dot" style="background:${color}"></i>${escapeHtml(name)}</span><span class="model-legend-val">${formatTokens(tok)} <small>(${share}%)</small></span></div>`;
    }).join('');

    const midLabel = slots.length > 2 ? slots[Math.floor(slots.length / 2)].shortLabel : '';
    const axisHtml = slots.length
      ? `<div class="model-axis mono"><span>${escapeHtml(slots[0].shortLabel)}</span><span>${escapeHtml(midLabel)}</span><span>${escapeHtml(slots.at(-1).shortLabel)}</span></div>`
      : '';

    return `
      <div class="model-range-label">${escapeHtml(rangeLabel)} · 總計 ${formatTokens(grandTotal)}</div>
      <div class="model-bars">${barsHtml}</div>
      ${axisHtml}
      <div class="model-legend">${legendHtml}</div>
    `;
  }

  return { localDay, renderActivityHtml, renderModelUsageHtml };
}
