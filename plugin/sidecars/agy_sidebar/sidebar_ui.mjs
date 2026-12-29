import { DEFAULT_SETTINGS, SETTING_CHOICES, SETTING_RANGES } from './settings.mjs';
import { createUsagePresentation } from './usage_ui.mjs';
import { CAT_SOUL_GREET, CAT_SOUL_NAMES, CAT_THEME_LABELS, DEFAULT_CAT_QUOTES, createSoulVoiceEngine } from './mascot.mjs';
import { SIDEBAR_CSS } from './sidebar_styles.mjs';

export const PANEL_VERSION = 1059;

const MINIFIED_CSS = SIDEBAR_CSS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const VERSION_STRIP_RE = /[<>&"'\x00-\x1f\x7f]/g;
function sanitizeVersion(v, fb) {
  let raw;
  try { raw = String(v ?? fb); } catch { raw = fb; }
  const cleaned = raw.replace(VERSION_STRIP_RE, '').trim();
  return cleaned || fb;
}
let _cachedHtmlVer = '';
let _cachedHtmlOut = '';

export function createSidebarHtml(opts) {
  const version = opts?.version ?? '1.0.583';
  const safeVersion = sanitizeVersion(version, '1.0.583');
  if (_cachedHtmlOut && safeVersion === _cachedHtmlVer) return _cachedHtmlOut;
  const rawHtml = `<!DOCTYPE html>
<html lang="zh-Hant" class="sb-boot">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <title>哈基米</title>
  <script src="/preload.js"></script>
  <style>
${MINIFIED_CSS}
  </style>
</head>
<body data-density="${DEFAULT_SETTINGS.density}" data-accent="${DEFAULT_SETTINGS.accentColor}" data-font="${DEFAULT_SETTINGS.uiFont}">
  <div class="app">
    <div id="auth-notice" class="alert-box is-error" role="alert" hidden>
      <div class="alert-title">面板驗證失敗</div>
      <div class="alert-detail">無法通過 Antigravity 宿主驗證，請重新開啟側邊欄或重啟 Antigravity。</div>
    </div>

    <div id="main-content" class="view-stack">
      <div class="topbar">
        <div class="tabs" role="tablist" aria-label="側邊欄分頁">
          <button type="button" class="tab-btn" id="tab-stats" role="tab" aria-selected="true" aria-controls="view-stats" tabindex="0" data-tab="stats" title="快捷鍵 1 · 即時監控與額度">統計</button>
          <button type="button" class="tab-btn" id="tab-cat" role="tab" aria-selected="false" aria-controls="view-cat" tabindex="-1" data-tab="cat" title="快捷鍵 2 · 貓貓掛件與靈魂語氣">貓貓</button>
          <button type="button" class="tab-btn" id="tab-settings" role="tab" aria-selected="false" aria-controls="view-settings" tabindex="-1" data-tab="settings" title="快捷鍵 3 · 面板與備份設定">設定</button>
        </div>
        <span class="status-dot is-pending" id="status-dot" title="連線中…"></span>
        <button type="button" class="icon-btn" id="btn-refresh" title="立即重新整理（快捷鍵 R）" aria-label="重新整理">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
            <polyline points="21 3 21 9 15 9"/>
          </svg>
        </button>
      </div>

      <div id="health-box" class="alert-box is-warning" role="status" hidden>
        <div class="alert-title" id="health-title"></div>
        <div class="alert-detail" id="health-body"></div>
      </div>

      <section id="view-stats" class="view-stack" role="tabpanel" aria-labelledby="tab-stats">
        <div id="alert-box" class="alert-box" role="alert" hidden>
          <div class="alert-head">
            <div class="alert-title" id="alert-title"></div>
            <span class="inline-gap">
              <button type="button" class="mini-btn" id="btn-copy-diag" title="複製系統診斷摘要供回報問題" hidden>複製錯誤</button>
              <button type="button" class="mini-btn" id="btn-dismiss-alert" title="暫時隱藏此警示" aria-label="暫時隱藏此警示">✕</button>
            </span>
          </div>
          <div class="alert-detail" id="alert-detail"></div>
          <div class="alert-diag" id="alert-diag" tabindex="0" hidden></div>
        </div>

        <div class="card cat-card" id="card-mascot">
          <div class="cat-stage">
            <button type="button" class="cat-avatar-wrap" id="cat-avatar-btn" title="左鍵切換額度／貓貓語錄 · 右鍵快速換裝" aria-label="哈基米貓貓掛件">
              <img class="cat-img" id="cat-img" alt="哈基米貓貓" draggable="false" decoding="async" />
              <span class="cat-work-badge" id="cat-work-badge" hidden aria-label="模型執行中">
                <i class="cat-work-dot"></i><i class="cat-work-dot"></i><i class="cat-work-dot"></i>
              </span>
            </button>
            <div class="cat-bubble-col">
              <div class="cat-bubble" id="cat-bubble" role="button" tabindex="0" aria-label="點擊切換貓貓播報內容">
                <div class="cat-bubble-title"><span id="cat-name" class="cat-name-link" title="點擊前往貓貓專屬設定頁">星光貓貓</span><span class="mono text-muted" id="cat-mode-tag">額度快報</span></div>
                <div id="cat-bubble-body">點我查看額度或聽我說句話喵～</div>
              </div>
              <div class="cat-hint-bar">
                <span class="cat-bubble-dots" aria-hidden="true"><i></i><i></i></span>
                <span>左鍵互動 · 右鍵換裝</span>
              </div>
            </div>
          </div>
        </div>

        <div class="card" id="card-context">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg></span>
              <span class="card-title">上下文視窗</span>
              <span class="pill is-accent" id="badge-subagent" hidden>子代理</span>
              <button type="button" class="pill is-ok pill-btn" id="badge-cat" aria-label="前往貓貓分頁設定人格與形象" title="點擊前往貓貓分頁設定人格與形象" hidden></button>
            </span>
            <span class="inline-gap ctx-quick-actions"><button type="button" class="pill pill-btn" id="badge-model" aria-label="複製目前模型名稱" hidden></button><button type="button" class="ctx-copy-btn" id="btn-copy-summary" title="複製目前對話監控摘要">複製</button><button type="button" class="ctx-copy-btn" id="btn-export-md" title="匯出目前對話監控快照（Markdown）並複製">匯出MD</button><button type="button" class="ctx-copy-btn" id="btn-copy-rehydrate" title="複製壓縮後上下文恢復提示詞（Rehydrate Prompt）">恢復詞</button></span>
          </div>
          <div class="ctx-main" id="ctx-overview">
            <span class="ctx-pct mono" id="ctx-pct">0%</span>
            <span class="ctx-sub mono">
              <span id="ctx-frac">0 / --</span>
              <span id="ctx-status">新對話</span>
            </span>
          </div>
          <div class="ctx-bar" id="ctx-bar" role="progressbar" aria-label="上下文視窗使用率" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="ctx-seg turn0" id="seg-turn0"></div>
            <div class="ctx-seg read" id="seg-read"></div>
            <div class="ctx-seg think" id="seg-think"></div>
            <div class="ctx-seg out" id="seg-out"></div>
          </div>
          <div class="ctx-hint" id="ctx-hint" hidden></div>

          <div class="ctx-grid" id="ctx-breakdown">
            <div class="ctx-cell" title="系統提示詞與首輪初始輸入">
              <span class="ctx-cell-label"><i class="dot turn0"></i>首輪</span>
              <span class="ctx-cell-val mono" id="val-turn0">0</span>
              <span class="ctx-cell-pct mono" id="pct-turn0">0%</span>
            </div>
            <div class="ctx-cell" title="對話歷史與工具回傳讀取量">
              <span class="ctx-cell-label"><i class="dot read"></i>讀取</span>
              <span class="ctx-cell-val mono" id="val-read">0</span>
              <span class="ctx-cell-pct mono" id="pct-read">0%</span>
            </div>
            <div class="ctx-cell" title="模型思考（Thinking）token">
              <span class="ctx-cell-label"><i class="dot think"></i>思考</span>
              <span class="ctx-cell-val mono" id="val-think">0</span>
              <span class="ctx-cell-pct mono" id="pct-think">0%</span>
            </div>
            <div class="ctx-cell" title="模型回覆與工具呼叫輸出">
              <span class="ctx-cell-label"><i class="dot out"></i>寫入</span>
              <span class="ctx-cell-val mono" id="val-out">0</span>
              <span class="ctx-cell-pct mono" id="pct-out">0%</span>
            </div>
          </div>

          <div class="meta-row" id="row-cache">
            <span class="meta-label">
              <span id="cache-icon"></span>
              <span>快取命中率</span>
            </span>
            <span class="meta-val mono">
              <span class="cache-meter" id="cache-meter" hidden><span class="cache-meter-fill" id="cache-meter-fill"></span></span>
              <span id="cache-pct">0%</span>
              <span id="cache-countdown" class="muted-mini"></span>
            </span>
          </div>

          <div class="meta-row" id="row-req">
            <span class="meta-label">最近請求</span>
            <span class="meta-val mono">
              <span id="req-timing" class="text-muted">—</span>
              <span id="req-speed">—</span>
            </span>
          </div>

          <div class="turn-grid" id="row-turn">
            <div class="turn-item" title="從最近一則使用者訊息開始的總耗時">
              <span class="turn-item-label">本輪耗時</span>
              <span class="turn-item-val mono" id="turn-elapsed">—</span>
            </div>
            <div class="turn-item" title="本輪發出的模型請求次數（含重試）">
              <span class="turn-item-label">請求次數</span>
              <span class="turn-item-val mono" id="turn-reqs">—</span>
            </div>
            <div class="turn-item" title="本輪累計思考 token">
              <span class="turn-item-label">本輪思考</span>
              <span class="turn-item-val mono" id="turn-think">—</span>
            </div>
            <div class="turn-item" title="本輪累計回覆與工具呼叫 token">
              <span class="turn-item-label">本輪寫入</span>
              <span class="turn-item-val mono" id="turn-write">—</span>
            </div>
          </div>
        </div>

        <div class="card" id="card-quota">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
              <span class="card-title">模型額度</span>
              <span class="pill mono" id="quota-min-badge" hidden></span>
            </span>
            <button type="button" class="pill is-warn pill-btn" id="quota-stale-badge" aria-label="額度資料暫時過期，點擊立即重新整理" title="額度資料暫時過期，點擊立即重新整理" hidden></button>
          </div>
          <div class="quota-list" id="quota-list">
            <div class="usage-empty">尚無額度資料。</div>
          </div>
        </div>

        <div class="card" id="card-google-flow" data-collapsible="google-flow" hidden>
          <div class="card-head">
            <span class="card-title-group">
              <button type="button" class="collapse-trigger" data-collapse-btn="google-flow" aria-expanded="true">
                <svg class="collapse-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>
                <span class="card-title">Google Flow</span>
              </button>
              <span class="pill mono" id="flow-project-pill" hidden></span>
            </span>
            <span class="pill mono" id="flow-status-pill">待檢測</span>
          </div>
          <div class="card-body" id="flow-body"></div>
        </div>

        <div class="card" id="card-usage-activity" data-collapsible="usage-activity">
          <div class="card-head">
            <button type="button" class="collapse-trigger" data-collapse-btn="usage-activity" aria-expanded="true">
              <svg class="collapse-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="card-title">Token 活動</span>
            </button>
            <div role="group" class="seg-controls" aria-label="Token 活動統計粒度">
              <button type="button" class="seg-btn active" data-activity-mode="daily">每日</button>
              <button type="button" class="seg-btn" data-activity-mode="weekly">每週</button>
              <button type="button" class="seg-btn" data-activity-mode="cumulative">累計</button>
            </div>
          </div>
          <div class="card-body usage-card-body" id="usage-activity-body"><div class="usage-note">正在讀取本機對話…</div></div>
        </div>

        <div class="card" id="card-usage-model" data-collapsible="usage-model">
          <div class="card-head">
            <button type="button" class="collapse-trigger" data-collapse-btn="usage-model" aria-expanded="true">
              <svg class="collapse-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="card-title">按模型統計</span>
            </button>
            <div role="group" class="seg-controls" aria-label="模型統計粒度" title="切換日／週／月統計（點擊目前項目可回到最新區間）">
              <button type="button" class="seg-btn active" data-model-gran="day">日</button>
              <button type="button" class="seg-btn" data-model-gran="week">週</button>
              <button type="button" class="seg-btn" data-model-gran="month">月</button>
            </div>
          </div>
          <div class="card-body usage-card-body" id="usage-model-body"><div class="usage-note">正在讀取本機對話…</div></div>
        </div>
      </section>

      <section id="view-cat" class="view-stack" role="tabpanel" aria-labelledby="tab-cat" hidden>
        <div class="settings-banner">
          <span class="settings-banner-text">左鍵戳貓貓互動 · 右鍵快速換裝 · 深夜溫柔催睡喵</span>
          <span class="pill is-ok" id="cat-toast" role="status" aria-live="polite" hidden>已套用</span>
        </div>
        <div class="card cat-card" id="cat-hub-card">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3.1-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z"/></svg></span>
              <span class="card-title" id="cat-hub-name">星光貓貓</span>
              <span class="pill is-accent" id="cat-hub-mode-tag">額度快報</span>
            </span>
            <div role="group" class="seg-controls" aria-label="貓貓播報模式">
              <button type="button" class="seg-btn active" data-cat-mode="quota">額度</button>
              <button type="button" class="seg-btn" data-cat-mode="data">數據</button>
              <button type="button" class="seg-btn" data-cat-mode="turn">本輪</button>
              <button type="button" class="seg-btn" data-cat-mode="quote">語錄</button>
            </div>
          </div>
          <div class="cat-hub-stage">
            <div class="cat-bubble" id="cat-hub-bubble" role="button" tabindex="0" aria-label="點擊切換貓貓播報內容">
              <div id="cat-hub-bubble-body">點我查看額度、側邊欄數據或聽我說句話喵～</div>
            </div>
            <span class="cat-bubble-dots" aria-hidden="true"><i></i><i></i></span>
            <button type="button" class="cat-avatar-wrap cat-hub-avatar" id="cat-hub-btn" title="左鍵戳貓貓切換播報 · 右鍵快速換裝" aria-label="貓貓互動立繪">
              <img class="cat-img" id="cat-hub-img" alt="哈基米貓貓" draggable="false" decoding="async" />
              <span class="cat-work-badge" id="cat-hub-work-badge" hidden aria-label="模型執行中">
                <i class="cat-work-dot"></i><i class="cat-work-dot"></i><i class="cat-work-dot"></i>
              </span>
            </button>
            <div class="cat-bond-row">
              <button type="button" class="pill pill-btn mono" id="cat-bond-pill" title="點擊查看貓貓羈絆進度">Lv.1 初見貓奴</button>
            </div>
            <div class="cat-topic-bar" role="group" aria-label="點擊讓貓貓播報指定指標">
              <button type="button" class="cat-topic-btn" data-cat-topic="context">上下文</button>
              <button type="button" class="cat-topic-btn" data-cat-topic="cache">快取狀態</button>
              <button type="button" class="cat-topic-btn" data-cat-topic="avgCache">平均命中率</button>
              <button type="button" class="cat-topic-btn" data-cat-topic="tokens">Token 活動</button>
              <button type="button" class="cat-topic-btn" data-cat-topic="model">模型統計</button>
              <button type="button" class="cat-topic-btn" id="cat-topic-flow" data-cat-topic="flow" hidden>Google Flow</button>
            </div>
          </div>
        </div>

        <div class="settings-jump" id="cat-jump-bar" role="navigation" aria-label="貓貓分區快速跳轉">
          <button type="button" class="jump-pill" data-jump-card="cat-card-look">外觀</button>
          <button type="button" class="jump-pill" data-jump-card="cat-card-soul">靈魂</button>
          <button type="button" class="jump-pill" data-jump-card="cat-card-alerts">提醒</button>
          <button type="button" class="jump-pill" data-jump-card="cat-card-sound">音效</button>
          <button type="button" class="jump-pill" data-jump-card="cat-card-quotes">語錄本</button>
        </div>

        <div class="card" id="cat-card-look">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg></span>
              <span class="card-title">角色形象與縮放</span>
            </span>
            <span class="inline-gap">
              <button type="button" class="pill mono pill-btn" id="cat-theme-pill" title="點擊快速循環切換貓貓外觀">跟隨模型</button>
              <button type="button" class="pill pill-btn" id="btn-cat-pet-reset" title="將 Windows 桌面懸浮貓貓掛件喚出並置於螢幕右下角">喚出掛件</button>
            </span>
          </div>
          <div class="cat-theme-grid" data-seg-key="catMascotTheme" role="group" aria-label="貓貓形象選擇">
            <button type="button" class="cat-theme-btn" data-seg-val="auto" title="依目前對話模型自動換裝"><span class="cat-theme-auto-icon">✨</span><span>跟隨</span></button>
            <button type="button" class="cat-theme-btn" data-seg-val="gemini" title="固定為星光貓貓"><img class="cat-theme-thumb" id="cat-thumb-gemini" alt="星光" decoding="async" /><span>星光</span></button>
            <button type="button" class="cat-theme-btn" data-seg-val="hydrogen" title="固定為 Hydrogen 貓貓"><img class="cat-theme-thumb" id="cat-thumb-hydrogen" alt="Hydrogen" decoding="async" /><span>Hydrogen</span></button>
            <button type="button" class="cat-theme-btn" data-seg-val="carbon" title="固定為 Carbon 貓貓"><img class="cat-theme-thumb" id="cat-thumb-carbon" alt="Carbon" decoding="async" /><span>Carbon</span></button>
            <button type="button" class="cat-theme-btn" data-seg-val="argon" title="固定為 Argon 貓貓"><img class="cat-theme-thumb" id="cat-thumb-argon" alt="Argon" decoding="async" /><span>Argon</span></button>
            <button type="button" class="cat-theme-btn" data-seg-val="claude" title="固定為 Claude 娘"><img class="cat-theme-thumb" id="cat-thumb-claude" alt="Claude 娘" decoding="async" /><span>Claude 娘</span></button>
            <button type="button" class="cat-theme-btn" data-seg-val="xuner" title="固定為薰兒（梵醺兒）"><img class="cat-theme-thumb" id="cat-thumb-xuner" alt="薰兒" decoding="async" /><span>薰兒</span></button>
            <button type="button" class="cat-theme-btn" data-seg-val="custom" id="cat-theme-custom-btn" title="左鍵套用／右鍵更換皮膚／Shift+右鍵清除"><img class="cat-theme-thumb" id="cat-thumb-custom" alt="自訂" decoding="async" hidden /><span class="cat-theme-auto-icon" id="cat-custom-icon">＋</span><span>自訂</span></button>
          </div>
          <input type="file" id="in-cat-skin-file" accept="image/png" aria-label="匯入自訂透明 PNG 角色皮膚" hidden />
          <div class="setting-list">
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">桌面懸浮寵物掛件（Windows） <span class="pill mono pet-status-pill" id="cat-pet-status-pill">已啟用</span></span><span class="setting-desc">於螢幕顯示透明可拖曳貓貓與氣泡，中鍵喚回視窗、右鍵換裝／快速開新對話</span></span>
              <label class="switch"><input type="checkbox" id="in-cat-desktop-pet" name="catDesktopPet" role="switch" aria-label="桌面懸浮寵物掛件（Windows）" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row" data-search-extra="gemini_pet_tc ipc bridge pet-state pet-cmd 橋接 外部 桌寵">
              <span class="setting-info"><span class="setting-name">外部掛件雙向橋接</span><span class="setting-desc">關閉內建桌寵時持續寫入 pet-state.json 並監聽 pet-cmd.jsonl，供外部桌寵（如 gemini_pet_tc）雙向聯動</span></span>
              <label class="switch"><input type="checkbox" id="in-cat-external-bridge" name="catDesktopExternalBridge" role="switch" aria-label="外部掛件雙向橋接" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row" data-search-extra="傻化 打瞌睡 表情 low doze 薰兒 claude">
              <span class="setting-info"><span class="setting-name">低額度傻化與深夜打瞌睡表情</span><span class="setting-desc">額度偏低自動切換流口水傻化表情，深夜閒置自動垂耳打瞌睡</span></span>
              <label class="switch"><input type="checkbox" name="catExprAuto" role="switch" aria-label="低額度傻化與深夜打瞌睡表情" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row" data-search-extra="薰兒 梵醺兒 動畫 精靈表 xuner">
              <span class="setting-info"><span class="setting-name">動態待機幀動畫</span><span class="setting-desc">啟用貓娘 16 幀待機微動畫（省電模式自動停用，關閉可降耗）</span></span>
              <label class="switch"><input type="checkbox" name="catXunerAnim" role="switch" aria-label="動態待機幀動畫" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row" id="row-cat-desktop-dnd">
              <span class="setting-info"><span class="setting-name">桌面掛件勿擾模式</span><span class="setting-desc">錄影或簡報時暫停內建桌寵與外部橋接主動提醒，手動點擊仍正常</span></span>
              <label class="switch"><input type="checkbox" name="catDesktopDnd" role="switch" aria-label="桌面掛件勿擾模式" /><span class="switch-track"></span></label>
            </div>
            <div class="pet-sub-group" id="group-desktop-pet-opts">
              <div class="setting-row">
                <span class="setting-info"><span class="setting-name">掛件底部迷你狀態膠囊</span><span class="setting-desc">於桌面貓貓下方即時顯示剩餘額度與上下文百分比</span></span>
                <label class="switch"><input type="checkbox" name="catDesktopBadge" role="switch" aria-label="掛件底部迷你狀態膠囊" /><span class="switch-track"></span></label>
              </div>
              <div class="setting-row">
                <span class="setting-info"><span class="setting-name">鎖定掛件位置（防誤拖）</span><span class="setting-desc">固定於目前座標，點擊僅觸發捏捏與播報不移動</span></span>
                <label class="switch"><input type="checkbox" name="catDesktopLocked" role="switch" aria-label="鎖定掛件位置（防誤拖）" /><span class="switch-track"></span></label>
              </div>
              <div class="setting-row">
                <span class="setting-info"><span class="setting-name">桌面掛件永遠置頂</span><span class="setting-desc">全螢幕看影片或簡報時可暫時取消置頂</span></span>
                <label class="switch"><input type="checkbox" name="catDesktopTopmost" role="switch" aria-label="桌面掛件永遠置頂" /><span class="switch-track"></span></label>
              </div>
              <div class="setting-row">
                <span class="setting-info"><span class="setting-name">桌面掛件透明度</span><span class="setting-desc">寫程式不擋畫面，滑鼠移入自動恢復 100%</span></span>
                <div role="group" class="seg-controls" data-seg-key="catDesktopOpacity" data-seg-type="number" aria-label="桌面掛件透明度">
                  <button type="button" class="seg-btn" data-seg-val="70">70%</button>
                  <button type="button" class="seg-btn" data-seg-val="85">85%</button>
                  <button type="button" class="seg-btn" data-seg-val="100">100%</button>
                </div>
              </div>
            </div>
            <div class="setting-row setting-row-col">
              <span class="setting-info"><span class="setting-name">立繪縮放大小</span><span class="setting-desc">調整掛件與主舞台大小（桌面掛件也支援 Ctrl+滾輪縮放）</span></span>
              <div role="group" class="seg-controls seg-full" data-seg-key="catMascotScale" data-seg-type="number" aria-label="立繪縮放大小">
                <button type="button" class="seg-btn" data-seg-val="80">80%</button>
                <button type="button" class="seg-btn" data-seg-val="100">100%</button>
                <button type="button" class="seg-btn" data-seg-val="120">120%</button>
                <button type="button" class="seg-btn" data-seg-val="140">140%</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">統計頁頂部顯示掛件</span><span class="setting-desc">關閉時僅在「貓貓」分頁顯示，極致省畫面</span></span>
              <label class="switch"><input type="checkbox" name="showCatMascot" role="switch" aria-label="統計頁頂部顯示掛件" /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

        <div class="card" id="cat-card-soul">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2Z"/></svg></span>
              <span class="card-title">貓貓靈魂人格（說話語氣）</span>
            </span>
            <button type="button" class="pill is-ok pill-btn" id="cat-soul-pill" title="點擊試聽目前靈魂語氣招呼語">哈基米貓娘</button>
          </div>
          <div class="setting-list">
            <div class="setting-row setting-row-col">
              <span class="setting-info"><span class="setting-name">說話風格</span><span class="setting-desc">僅作用於貓貓掛件的播報與語錄，零 Token 消耗、不干擾模型</span></span>
              <div role="group" class="seg-controls seg-full" data-seg-key="catSoulPersona" aria-label="說話風格">
                <button type="button" class="seg-btn" data-seg-val="catgirl">貓娘</button>
                <button type="button" class="seg-btn" data-seg-val="tsundere">傲嬌</button>
                <button type="button" class="seg-btn" data-seg-val="gentle">溫柔</button>
                <button type="button" class="seg-btn" data-seg-val="geek">工程</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">貓貓對你的稱呼</span><span class="setting-desc">自動套用於所有播報、深夜提醒與語錄 {{user}}</span></span>
              <input type="text" class="cat-input cat-call-input" name="catUserCall" id="cat-user-call-input" maxlength="16" placeholder="主人" aria-label="貓貓對你的稱呼" autocomplete="off" />
            </div>
          </div>
        </div>

        <div class="card" id="cat-card-alerts">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg></span>
              <span class="card-title">陪伴、提醒與深夜護肝</span>
            </span>
            <span class="inline-gap">
              <button type="button" class="pill mono pill-btn" id="count-cat-alerts" title="點擊一鍵全開／全關貓貓陪伴與提醒">4/4</button>
              <button type="button" class="pill pill-btn" id="btn-cat-test-alert" title="立即試聽提示音並體驗貓貓播報提醒">測試提醒</button>
            </span>
          </div>
          <div class="setting-list">
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">不時主動播報數據</span><span class="setting-desc">主動提醒上下文快滿、快取將過期，並輪播平均命中率、Token 活動與模型統計喵</span></span>
              <label class="switch"><input type="checkbox" name="catAutoChatter" role="switch" aria-label="不時主動播報數據" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">深夜護肝睡覺提醒</span><span class="setting-desc">23:00–05:00 溫柔提醒主人早點去睡覺喵</span></span>
              <label class="switch"><input type="checkbox" name="catLateNightRemind" role="switch" aria-label="深夜護肝睡覺提醒" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">額度滿血回滿提醒</span><span class="setting-desc">額度從消耗恢復至 100% 時歡呼播報並響鈴</span></span>
              <label class="switch"><input type="checkbox" name="catRefillAlert" role="switch" aria-label="額度滿血回滿提醒" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">幹活呼吸與狀態角標</span><span class="setting-desc">AI 生成時輕呼吸亮起三點角標，結束輕彈跳</span></span>
              <label class="switch"><input type="checkbox" name="catWorkCompanion" role="switch" aria-label="幹活呼吸與狀態角標" /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

        <div class="card" id="cat-card-sound">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></span>
              <span class="card-title">互動音效與自訂聲音</span>
            </span>
            <button type="button" class="pill pill-btn" id="cat-sound-badge" title="點擊立即試聽目前音效">預設1 · 小黃鴨</button>
          </div>
          <div class="setting-list">
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">啟用戳貓貓音效</span><span class="setting-desc">按下與鬆開貓貓時播放可愛音效</span></span>
              <label class="switch"><input type="checkbox" name="catMascotSound" role="switch" aria-label="啟用戳貓貓音效" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row setting-row-col" id="row-cat-sound-preset">
              <span class="setting-info"><span class="setting-name">內建預設音效</span><span class="setting-desc">在小黃鴨與清脆敲擊兩組預設音之間切換</span></span>
              <div role="group" class="seg-controls seg-full" data-seg-key="catSoundPreset" aria-label="內建預設音效">
                <button type="button" class="seg-btn" data-seg-val="duck">預設1 · 小黃鴨</button>
                <button type="button" class="seg-btn" data-seg-val="knock">預設2 · 敲擊</button>
              </div>
            </div>
          </div>
          <div class="action-btn-row">
            <button type="button" class="subtle-btn" id="btn-cat-snd-press" title="選擇自訂按下音效（桌面掛件支援 WAV/MP3/M4A，側邊欄另支援 OGG，小於 512KB）">自訂按下音</button>
            <button type="button" class="subtle-btn" id="btn-cat-snd-release" title="選擇自訂鬆開音效（桌面掛件支援 WAV/MP3/M4A，側邊欄另支援 OGG，小於 512KB）">自訂鬆開音</button>
            <button type="button" class="subtle-btn" id="btn-cat-snd-done" title="選擇自訂任務完成與提醒音效（支援 WAV/MP3/M4A/OGG，小於 512KB）">自訂提醒音</button>
            <button type="button" class="subtle-btn ml-auto" id="btn-cat-snd-reset" title="移除自訂音檔並還原目前選定的內建預設音效">還原預設音</button>
            <input type="file" id="cat-file-press" accept=".wav,.mp3,.m4a,.ogg,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/*" aria-label="選擇自訂按下音效檔案" hidden />
            <input type="file" id="cat-file-release" accept=".wav,.mp3,.m4a,.ogg,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/*" aria-label="選擇自訂鬆開音效檔案" hidden />
            <input type="file" id="cat-file-done" accept=".wav,.mp3,.m4a,.ogg,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/*" aria-label="選擇自訂提醒音效檔案" hidden />
          </div>
        </div>

        <div class="card" id="cat-card-quotes">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span>
              <span class="card-title">貓貓個人語錄本</span>
            </span>
            <span class="inline-gap">
              <span class="pill mono" id="cat-quote-count">12 句</span>
              <button type="button" class="pill pill-btn" id="btn-cat-quote-rand" title="隨機抽一句語錄讓側邊欄與桌面貓貓立刻說">抽一句</button>
              <button type="button" class="pill pill-btn" id="btn-cat-quote-reset" title="還原內建繁體中文貓貓語錄">還原</button>
            </span>
          </div>
          <div class="cat-quote-add">
            <input type="text" class="cat-input" id="cat-quote-input" maxlength="120" placeholder="新增語錄（支援 {{user}} 稱呼，按 Enter 加入）…" aria-label="新增貓貓語錄" autocomplete="off" />
            <button type="button" class="subtle-btn btn-accent" id="btn-cat-quote-add" title="新增自訂語錄（按 Enter 鍵亦可送出）">新增</button>
          </div>
          <div class="cat-quote-list" id="cat-quote-list" role="list" aria-label="貓貓個人語錄清單"></div>
        </div>
      </section>

      <section id="view-settings" class="view-stack" role="tabpanel" aria-labelledby="tab-settings" hidden>
        <div class="settings-banner">
          <span class="settings-banner-text">變更即時生效 · 自動防抖儲存</span>
          <span class="inline-gap">
            <span class="pill is-ok" id="save-toast" role="status" aria-live="polite" hidden>已自動儲存</span>
            <button type="button" class="pill mono pill-btn" id="btn-settings-mod-filter" aria-pressed="false" title="點擊切換僅顯示已自訂設定項目" hidden>已改 0</button>
            <button type="button" class="pill pill-btn" id="btn-shortcuts-toggle" aria-expanded="false" aria-controls="shortcuts-card" title="展開或收合全部快捷鍵速查表（快捷鍵 ?）">快捷鍵</button>
          </span>
        </div>
        <div class="card" id="shortcuts-card" role="region" aria-label="快捷鍵速查表" hidden>
          <div class="shortcuts-grid">
            <span class="shortcut-item"><span>切換分頁</span><kbd class="shortcut-kbd">1 / 2 / 3</kbd></span>
            <span class="shortcut-item"><span>立即重整</span><kbd class="shortcut-kbd">R</kbd></span>
            <span class="shortcut-item"><span>快捷鍵速查</span><kbd class="shortcut-kbd">?</kbd></span>
            <span class="shortcut-item"><span>還原單一設定</span><kbd class="shortcut-kbd">雙擊已改項目</kbd></span>
            <span class="shortcut-item"><span>戳貓貓換播報</span><kbd class="shortcut-kbd">左鍵 / C</kbd></span>
            <span class="shortcut-item"><span>換裝／靜音</span><kbd class="shortcut-kbd">右鍵 / M</kbd></span>
            <span class="shortcut-item"><span>搜尋設定／清空</span><kbd class="shortcut-kbd">/ / Esc</kbd></span>
            <span class="shortcut-item"><span>桌面掛件縮放／收合</span><kbd class="shortcut-kbd">Ctrl+滾輪 / Esc</kbd></span>
            <span class="shortcut-item"><span>桌寵喚回主視窗</span><kbd class="shortcut-kbd">中鍵點擊</kbd></span>
            <span class="shortcut-item"><span>桌寵新對話／重設縮放</span><kbd class="shortcut-kbd">Ctrl+N / Ctrl+0</kbd></span>
            <span class="shortcut-item"><span>自訂皮膚更換／清除</span><kbd class="shortcut-kbd">右鍵 / Shift+右鍵</kbd></span>
          </div>
        </div>
        <div class="settings-search-wrap">
          <span class="settings-search-icon" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></span>
          <input type="text" class="settings-search-input" id="settings-search-input" placeholder="搜尋設定（如：字體、主題色、閾值、橋接、Flow、快取、備份）…" aria-label="搜尋設定項目" autocomplete="off" />
          <kbd class="shortcut-kbd" id="settings-search-kbd" title="按 / 鍵快速聚焦搜尋">/</kbd>
          <span class="pill mono" id="settings-search-count" role="status" aria-live="polite" hidden>0 項</span>
          <button type="button" class="settings-search-clear" id="btn-settings-search-clear" title="清除搜尋與篩選（Esc）" aria-label="清除搜尋與篩選" hidden>✕</button>
        </div>
        <div class="settings-jump" id="settings-jump-bar" role="navigation" aria-label="設定分區快速跳轉">
          <button type="button" class="jump-pill" data-jump-card="set-card-preset">快速模式</button>
          <button type="button" class="jump-pill" data-jump-card="set-card-modules">監控區塊</button>
          <button type="button" class="jump-pill" data-jump-card="set-card-alerts">提醒警示</button>
          <button type="button" class="jump-pill" data-jump-card="set-card-appearance">外觀效能</button>
          <button type="button" class="jump-pill" data-jump-card="set-card-backup">備份重置</button>
        </div>

        <div class="card" id="set-card-preset">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg></span>
              <span class="card-title">快速模式</span>
            </span>
            <span class="pill" id="badge-preset">完整監控</span>
          </div>
          <div class="preset-grid" role="group" aria-label="一鍵預設方案">
            <button type="button" class="preset-btn" id="preset-full" data-preset="full" title="套用完整監控方案：1.5 秒輪詢，開啟全部明細、速度與歷史用量圖表">
              <span class="preset-title">⚡ 完整監控</span>
              <span class="preset-desc">開啟明細、速度、本輪與歷史圖表</span>
            </button>
            <button type="button" class="preset-btn" id="preset-minimal" data-preset="minimal" title="套用極簡省電方案：3 秒輪詢，僅保留核心 Context 與額度並釋放歷史用量記憶體">
              <span class="preset-title">🍃 極簡省電</span>
              <span class="preset-desc">僅留核心進度條與額度、3秒輪詢</span>
            </button>
            <button type="button" class="preset-btn" id="preset-pet" data-preset="petFocus" title="套用掛件專注方案：1.5 秒輪詢，啟用桌面貓貓與核心額度並關閉歷史圖表">
              <span class="preset-title">🐾 掛件專注</span>
              <span class="preset-desc">桌面貓貓＋核心額度、關歷史圖表</span>
            </button>
          </div>
        </div>

        <div class="card" id="set-card-modules">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg></span>
              <span class="card-title">監控區塊</span>
            </span>
            <button type="button" class="pill mono pill-btn" id="count-modules" title="點擊一鍵全開／全關監控區塊">6/6</button>
          </div>
          <div class="setting-list">
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">上下文明細</span><span class="setting-desc">顯示首輪、讀取、思考、寫入四項分布</span></span>
              <label class="switch"><input type="checkbox" name="showContextBreakdown" role="switch" aria-label="上下文明細" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">最近請求速度</span><span class="setting-desc">顯示首字延遲、總耗時與 tok/s</span></span>
              <label class="switch"><input type="checkbox" name="showRequestMetrics" role="switch" aria-label="最近請求速度" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">本輪統計</span><span class="setting-desc">顯示目前回合的耗時、請求數與產出</span></span>
              <label class="switch"><input type="checkbox" name="showTurnMetrics" role="switch" aria-label="本輪統計" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row" data-search-extra="累計 cumulative 熱力圖 token 活動">
              <span class="setting-info"><span class="setting-name">Token 活動熱力圖</span><span class="setting-desc">彙總本機對話的每日／每週／累計用量</span></span>
              <label class="switch"><input type="checkbox" name="showUsageActivity" role="switch" aria-label="Token 活動熱力圖" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">按模型統計用量</span><span class="setting-desc">依模型系列顯示日／週／月堆疊柱狀圖</span></span>
              <label class="switch"><input type="checkbox" name="showModelUsage" role="switch" aria-label="按模型統計用量" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row" data-search-extra="google flow studio music whisk animate credits 積分 生圖 影片 音樂 混圖 動畫 nano banana omni veo">
              <span class="setting-info"><span class="setting-name">Google Flow 積分與任務</span><span class="setting-desc">同步顯示獨立 Google Flow 外掛的剩餘點數、生成進度與桌寵報喜</span></span>
              <label class="switch"><input type="checkbox" name="showGoogleFlow" role="switch" aria-label="Google Flow 積分與任務" /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

        <div class="card" id="set-card-alerts">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg></span>
              <span class="card-title">提醒與警示</span>
            </span>
            <button type="button" class="pill mono pill-btn" id="count-alerts" title="點擊一鍵全開／全關提醒與警示">5/5</button>
          </div>
          <div class="setting-list">
            <div class="setting-row setting-row-col" data-search-extra="門檻 閾值 threshold contextWarnPct contextCritPct 75 90 警告 危險">
              <div class="row-between">
                <span class="setting-info"><span class="setting-name">上下文過載提醒</span><span class="setting-desc">上下文達閾值時變黃／變紅並主動提醒</span></span>
                <label class="switch"><input type="checkbox" name="showContextWarnings" role="switch" aria-label="上下文過載提醒" /><span class="switch-track"></span></label>
              </div>
              <div class="setting-sub-row">
                <span class="setting-sub-label">變黃／變紅閾值</span>
                <div class="num-group" id="group-ctx-threshold">
                  <label class="num-unit"><input type="number" name="contextWarnPct" min="30" max="98" inputmode="numeric" aria-label="上下文變黃百分比" /><span>%</span></label>
                  <span class="muted-mini">／</span>
                  <label class="num-unit"><input type="number" name="contextCritPct" min="35" max="99" inputmode="numeric" aria-label="上下文變紅百分比" /><span>%</span></label>
                </div>
              </div>
            </div>
            <div class="setting-row setting-row-col" data-search-extra="cache ttl 門檻 閾值 分鐘">
              <div class="row-between">
                <span class="setting-info"><span class="setting-name">快取過期提醒</span><span class="setting-desc">距離上一輪達閾值時變黃／變紅</span></span>
                <label class="switch"><input type="checkbox" name="showCacheWarnings" role="switch" aria-label="快取過期提醒" /><span class="switch-track"></span></label>
              </div>
              <div class="setting-sub-row">
                <span class="setting-sub-label">變黃／過期閾值</span>
                <div class="num-group" id="group-cache-threshold">
                  <label class="num-unit"><input type="number" name="cacheWarnMin" min="1" max="998" inputmode="numeric" aria-label="快取變黃分鐘數" /><span>分</span></label>
                  <span class="muted-mini">／</span>
                  <label class="num-unit"><input type="number" name="cacheColdMin" min="2" max="999" inputmode="numeric" aria-label="快取過期分鐘數" /><span>分</span></label>
                </div>
              </div>
            </div>
            <div class="setting-row" data-search-extra="400 429 500 地區 限流 錯誤 error api">
              <span class="setting-info"><span class="setting-name">請求失敗提醒</span><span class="setting-desc">於頂部顯示 API 錯誤與一鍵複製診斷</span></span>
              <label class="switch"><input type="checkbox" name="showRequestErrors" role="switch" aria-label="請求失敗提醒" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">首字等待提醒</span><span class="setting-desc">等待模型回應達閾值時顯示警告</span></span>
              <div class="setting-controls">
                <div class="num-group" id="group-queue-threshold">
                  <label class="num-unit"><input type="number" name="queueWarnSec" min="1" max="999" inputmode="numeric" aria-label="首字等待秒數閾值" /><span>秒</span></label>
                </div>
                <label class="switch"><input type="checkbox" name="showQueueWarnings" role="switch" aria-label="首字等待提醒" /><span class="switch-track"></span></label>
              </div>
            </div>
            <div class="setting-row" data-search-extra="quota 額度 百分比 閾值 threshold">
              <span class="setting-info"><span class="setting-name">低額度警示門檻</span><span class="setting-desc">任一模型池低於此百分比時觸發貓貓與桌寵低額度提醒</span></span>
              <div class="num-group">
                <label class="num-unit"><input type="number" name="lowQuotaWarnPct" min="5" max="50" inputmode="numeric" aria-label="低額度警示百分比門檻" /><span>%</span></label>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">隱藏不存在的額度視窗</span><span class="setting-desc">省略該額度池未提供的 5 小時或每週項目</span></span>
              <label class="switch"><input type="checkbox" name="hideUnavailableQuota" role="switch" aria-label="隱藏不存在的額度視窗" /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

        <div class="card" id="set-card-appearance">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>
              <span class="card-title">外觀與效能</span>
            </span>
            <span class="pill mono" id="badge-poll-rate">1.5s</span>
          </div>
          <div class="live-preview" id="appearance-preview" aria-label="樣式即時預覽"></div>
          <div class="setting-list">
            <div class="setting-row" data-search-extra="星海藍 霓光紫 翡翠綠 琥珀金 櫻桃玫紅 blue violet emerald amber rose">
              <span class="setting-info"><span class="setting-name">強調主題色</span><span class="setting-desc">一鍵切換面板、熱力圖與桌寵的強調配色</span></span>
              <div class="seg-controls accent-swatches" data-seg-key="accentColor" role="group" aria-label="強調主題色">
                <button type="button" class="seg-btn accent-swatch" data-seg-val="blue" style="--sw:#388bfd" title="星海藍（預設）" aria-label="星海藍"></button>
                <button type="button" class="seg-btn accent-swatch" data-seg-val="violet" style="--sw:#8b5cf6" title="霓光紫" aria-label="霓光紫"></button>
                <button type="button" class="seg-btn accent-swatch" data-seg-val="emerald" style="--sw:#10b981" title="翡翠綠" aria-label="翡翠綠"></button>
                <button type="button" class="seg-btn accent-swatch" data-seg-val="amber" style="--sw:#e5991b" title="琥珀金" aria-label="琥珀金"></button>
                <button type="button" class="seg-btn accent-swatch" data-seg-val="rose" style="--sw:#f43f5e" title="櫻桃玫紅" aria-label="櫻桃玫紅"></button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">介面密度</span></span>
              <div role="group" class="seg-controls" data-seg-key="density" aria-label="介面密度">
                <button type="button" class="seg-btn" data-seg-val="compact">緊湊</button>
                <button type="button" class="seg-btn" data-seg-val="standard">標準</button>
              </div>
            </div>
            <div class="setting-row" data-search-extra="字體 字型 font sans mono rounded 等寬 圓潤 清晰 系統">
              <span class="setting-info"><span class="setting-name">介面字體</span><span class="setting-desc">本機零下載切換閱讀與程式碼字體</span></span>
              <div role="group" class="seg-controls" data-seg-key="uiFont" aria-label="介面字體">
                <button type="button" class="seg-btn" data-seg-val="system">系統</button>
                <button type="button" class="seg-btn" data-seg-val="sans">清晰</button>
                <button type="button" class="seg-btn" data-seg-val="mono">等寬</button>
                <button type="button" class="seg-btn" data-seg-val="rounded">圓潤</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">額度圖形</span></span>
              <div role="group" class="seg-controls" data-seg-key="quotaIndicator" aria-label="額度圖形">
                <button type="button" class="seg-btn" data-seg-val="ring">圓環</button>
                <button type="button" class="seg-btn" data-seg-val="bar">長條</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">快取圖形</span></span>
              <div role="group" class="seg-controls" data-seg-key="cacheIndicator" aria-label="快取圖形">
                <button type="button" class="seg-btn" data-seg-val="icon">圖示</button>
                <button type="button" class="seg-btn" data-seg-val="ring">圓環</button>
                <button type="button" class="seg-btn" data-seg-val="bar">進度條</button>
              </div>
            </div>
            <div class="setting-row setting-row-col">
              <span class="setting-info"><span class="setting-name">重置倒數</span><span class="setting-desc">切換模型額度重置時間為英文簡寫或中文</span></span>
              <div role="group" class="seg-controls seg-full" data-seg-key="resetFormat" aria-label="重置倒數">
                <button type="button" class="seg-btn" data-seg-val="compact" title="英文簡寫">4h 55m</button>
                <button type="button" class="seg-btn" data-seg-val="localized" title="繁體中文">4小時55分</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">更新頻率</span><span class="setting-desc">閒置與隱藏時會自動降頻省電</span></span>
              <div role="group" class="seg-controls" data-seg-key="pollIntervalMs" data-seg-type="number" aria-label="更新頻率">
                <button type="button" class="seg-btn" data-seg-val="1000">1秒</button>
                <button type="button" class="seg-btn" data-seg-val="1500">1.5秒</button>
                <button type="button" class="seg-btn" data-seg-val="3000">3秒</button>
              </div>
            </div>
          </div>
        </div>

        <div class="card" id="set-card-backup">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span>
              <span class="card-title">備份、匯出與重置</span>
            </span>
            <button type="button" class="pill mono pill-btn" id="badge-custom-count" aria-pressed="false" title="點擊切換僅顯示已自訂項目">預設值</button>
          </div>
          <div class="setting-list">
            <div class="setting-row" data-search-extra="export quota statusline bar 狀態列 外部 導出">
              <span class="setting-info"><span class="setting-name">匯出額度 JSON</span><span class="setting-desc">每次額度更新自動寫入 quota-export.json，供外部狀態列或腳本讀取</span></span>
              <label class="switch"><input type="checkbox" name="exportQuotaJson" role="switch" aria-label="匯出額度 JSON" /><span class="switch-track"></span></label>
            </div>
          </div>
          <div class="action-btn-row">
            <button type="button" class="subtle-btn" id="btn-export-settings" title="一鍵複製完整備份 JSON（含全部設定、貓貓語錄與羈絆次數）">完整備份</button>
            <button type="button" class="subtle-btn" id="btn-export-cat-quotes" title="僅複製貓貓個人語錄本 JSON">僅備份語錄</button>
            <button type="button" class="subtle-btn" id="btn-toggle-import" aria-expanded="false" aria-controls="import-box" title="支援自動辨識完整備份、設定或貓貓語錄 JSON">匯入 JSON</button>
            <button type="button" class="danger-btn ml-auto" id="btn-reset-settings" title="連續點擊兩次恢復全部預設設定">恢復預設</button>
          </div>
          <div class="import-box" id="import-box" role="region" aria-label="匯入設定 JSON" hidden>
            <textarea id="import-textarea" spellcheck="false" aria-label="備份 JSON 內容" placeholder="貼上「完整備份 JSON」、「設定 JSON」或「貓貓語錄 JSON」，系統會自動辨識還原…"></textarea>
            <div class="action-btn-row flex-end">
              <button type="button" class="subtle-btn" id="btn-cancel-import" title="關閉匯入面板（Esc）">取消</button>
              <button type="button" class="subtle-btn btn-accent" id="btn-apply-import" title="套用貼上的 JSON（快捷鍵 Ctrl+Enter）">套用匯入</button>
            </div>
          </div>
        </div>

        <div class="settings-empty-search" id="settings-empty-search" role="status" aria-live="polite" hidden><span id="settings-empty-msg">找不到符合的設定項目</span><span class="action-btn-row"><button type="button" class="subtle-btn btn-accent" id="btn-empty-goto-cat" title="切換至貓貓分頁並捲動至符合項目（按 Enter 亦可）" hidden>前往貓貓分頁</button><button type="button" class="subtle-btn" id="btn-clear-empty-search" title="清空搜尋關鍵字與僅顯示已變更篩選（按 Esc 亦可）">清除篩選</button></span></div>
        <button type="button" class="footer-note" id="footer-data-path" title="點擊複製資料目錄路徑">哈基米 v${safeVersion} · 資料目錄 ~/.gemini/config/agy-sidebar/</button>
      </section>
    </div>
  </div>

  <script>
  (() => {
    const PANEL_VERSION = ${PANEL_VERSION};
    const DEFAULT_SETTINGS = ${JSON.stringify(DEFAULT_SETTINGS)};
    const SETTING_CHOICES = ${JSON.stringify(SETTING_CHOICES)};
    const SETTING_RANGES = ${JSON.stringify(SETTING_RANGES)};
    const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);
    const CAT_TAB_KEY_SET = new Set(['catDesktopPet', 'catDesktopExternalBridge', 'catExprAuto', 'catXunerAnim', 'catDesktopOpacity', 'catDesktopTopmost', 'catDesktopBadge', 'catDesktopDnd', 'catDesktopLocked', 'showCatMascot', 'catMascotTheme', 'catMascotScale', 'catMascotSound', 'catSoundPreset', 'catSoulPersona', 'catUserCall', 'catRefillAlert', 'catWorkCompanion', 'catLateNightRemind', 'catAutoChatter']);
    const SETTINGS_TAB_KEYS = SETTING_KEYS.filter(k => !CAT_TAB_KEY_SET.has(k));
    const CAT_TAB_KEYS = SETTING_KEYS.filter(k => CAT_TAB_KEY_SET.has(k));
    const SETTING_MOD_KEYS = ['showContextBreakdown', 'showRequestMetrics', 'showTurnMetrics', 'showUsageActivity', 'showModelUsage', 'showGoogleFlow'];
    const SETTING_ALERT_KEYS = ['showContextWarnings', 'showCacheWarnings', 'showRequestErrors', 'showQueueWarnings', 'hideUnavailableQuota'];
    const SETTING_CAT_ALERT_KEYS = ['catAutoChatter', 'catLateNightRemind', 'catRefillAlert', 'catWorkCompanion'];
    const QUOTA_WINDOW_ORDER = { '5h': 0, weekly: 1 };
    const createUsagePresentation = ${createUsagePresentation.toString()};

    const PRESETS = {
      full: {
        showContextBreakdown: true, showRequestMetrics: true, showTurnMetrics: true,
        showUsageActivity: true, showModelUsage: true, showGoogleFlow: true, showCatMascot: true, pollIntervalMs: 1500,
      },
      minimal: {
        showContextBreakdown: false, showRequestMetrics: false, showTurnMetrics: false,
        showUsageActivity: false, showModelUsage: false, showGoogleFlow: false, showCatMascot: false, pollIntervalMs: 3000,
      },
      petFocus: {
        showContextBreakdown: false, showRequestMetrics: true, showTurnMetrics: false,
        showUsageActivity: false, showModelUsage: false, showGoogleFlow: true, showCatMascot: false, catDesktopPet: true, pollIntervalMs: 1500,
      },
    };
    const ownGet = (obj, k, fb = undefined) => (obj && Object.hasOwn(obj, k) ? obj[k] : fb);
    const cmpQuotaWindow = (a, b) => ownGet(QUOTA_WINDOW_ORDER, a.window, 2) - ownGet(QUOTA_WINDOW_ORDER, b.window, 2);
    const _htmlCache = new WeakMap();
    function setHtml(el, html) {
      if (!el || _htmlCache.get(el) === html) return;
      _htmlCache.set(el, html);
      el.innerHTML = html;
    }

    const ERROR_LABELS = {
      quota_exhausted: ['額度已耗盡', '目前模型的可用額度已用盡，請稍候或切換其他模型。'],
      rate_limited: ['觸發限流 (429)', '請求過於頻繁，請稍候再試。'],
      request_timeout: ['請求逾時', '單次請求等待回應逾時，不代表整輪已停止。'],
      network_error: ['網路連線中斷', '與伺服器的連線中斷或重設。'],
      auth_error: ['驗證異常', '登入憑證或存取權限無效，請確認帳號狀態。'],
      service_unavailable: ['服務暫時忙碌', '遠端模型服務目前負載過高或暫時無法使用。'],
      context_overflow: ['上下文超出上限', '目前對話的輸入量已超過模型上限，請開啟新對話或精簡內容。'],
      location_unsupported: ['出口地區不支援 (400)', '目前出口 IP 地區不支援 API，請切換美／日／新／台代理節點並確認開啟 TUN 模式。'],
      unknown: ['請求失敗', '模型請求發生未分類的錯誤。'],
    };

    const HEALTH_TEXT = {
      S2: ['側邊欄連線逾時', '連續多次無法從本機外掛後端取得資料，請確認 Antigravity 是否正常運作。'],
      S3: ['找不到對話資料目錄', '尚未在預設路徑找到本機對話資料庫，發起對話後將自動顯示。'],
      S4: ['對話資料庫讀取異常', '無法讀取目前對話的 SQLite 資料庫，可能正被佔用或檔案受損。'],
    };

    const ESC_HTML_RE = /[&<>"']/;
    const ESC_HTML_ALL_RE = /[&<>"']/g;
    const ESC_HTML_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    const escHtmlChar = ch => ESC_HTML_MAP[ch];
    function escapeHtml(text) {
      const s = String(text ?? '');
      return ESC_HTML_RE.test(s) ? s.replace(ESC_HTML_ALL_RE, escHtmlChar) : s;
    }

    function formatTokens(value) {
      if (value === null || value === undefined || value === '' || typeof value === 'boolean') return '—';
      const num = Number(value);
      if (!Number.isFinite(num)) return '—';
      const n = Math.max(0, num);
      if (n < 1000) return String(Math.round(n));
      const k = Math.round(n / 100) / 10;
      if (k < 100) return k.toFixed(1) + 'K';
      const kInt = Math.round(n / 1000);
      if (kInt < 1000) return kInt + 'K';
      const m = Math.round(n / 100000) / 10;
      if (m < 100) return m.toFixed(1) + 'M';
      const mInt = Math.round(n / 1000000);
      if (mInt < 1000) return mInt + 'M';
      const b = Math.round(n / 100000000) / 10;
      return b >= 100 ? Math.round(n / 1000000000) + 'B' : b.toFixed(1) + 'B';
    }

    function formatDuration(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return '—';
      const s = Math.floor(seconds);
      if (s < 60) return s + ' 秒';
      const m = Math.floor(s / 60);
      if (m < 10) return s % 60 ? m + ' 分 ' + (s % 60) + ' 秒' : m + ' 分';
      if (m < 60) return m + ' 分';
      const h = Math.floor(m / 60);
      const rem = m % 60;
      return h < 10 && rem ? h + ' 時 ' + rem + ' 分' : h + ' 時';
    }

    function formatReset(resetTime, nowMs = Date.now(), mode = prefs.resetFormat) {
      if (!resetTime && resetTime !== 0) return '—';
      const targetMs = typeof resetTime === 'number' ? resetTime : Date.parse(resetTime);
      const diffMs = targetMs - nowMs;
      if (!Number.isFinite(diffMs)) return '—';
      if (diffMs <= 0) return '即將重置';
      const totalMin = Math.floor(diffMs / 60000);
      const d = Math.floor(totalMin / 1440);
      const h = Math.floor((totalMin % 1440) / 60);
      const m = totalMin % 60;
      if (mode === 'localized') {
        if (d > 0) return h > 0 ? (d + '天' + h + '小時') : (d + '天');
        if (h > 0) return m > 0 ? (h + '小時' + m + '分') : (h + '小時');
        return Math.max(1, m) + '分鐘';
      }
      if (d > 0) return d + 'd ' + (h < 10 ? '0' + h : h) + 'h';
      if (h > 0) return h + 'h ' + (m < 10 ? '0' + m : m) + 'm';
      return Math.max(1, m) + 'm';
    }

    const _ringCache = new Map();
    const RING_R = 6.5;
    const RING_C = 2 * Math.PI * RING_R;
    const RING_C_STR = RING_C.toFixed(2);
    function makeRingSvg(frac, color, size = 15) {
      const rawFrac = Number(frac);
      const pct = Number.isFinite(rawFrac) ? Math.round(Math.max(0, Math.min(1, rawFrac)) * 100) : 0;
      const key = pct + '|' + color + '|' + size;
      const hit = _ringCache.get(key);
      if (hit) return hit;
      const offset = RING_C * (1 - pct / 100);
      const svg = '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 18 18" style="transform:rotate(-90deg);flex-shrink:0">'
        + '<circle cx="9" cy="9" r="' + RING_R + '" fill="none" stroke="var(--sb-track)" stroke-width="2.3"/>'
        + (pct > 0 ? '<circle cx="9" cy="9" r="' + RING_R + '" fill="none" stroke="' + color + '" stroke-width="2.3" stroke-linecap="round" stroke-dasharray="' + RING_C_STR + '" stroke-dashoffset="' + offset.toFixed(2) + '"/>' : '')
        + '</svg>';
      if (_ringCache.size >= 128) _ringCache.delete(_ringCache.keys().next().value);
      _ringCache.set(key, svg);
      return svg;
    }

    const COLORS = { green: '#3fb950', amber: '#e5a93c', red: '#f06a72' };
    const quotaColor = pct => (pct <= 10 ? COLORS.red : pct <= 25 ? COLORS.amber : COLORS.green);

    const formatWindowLabel = (w, fallback = '額度') => (w === '5h' ? '5 小時' : w === 'weekly' ? '每週' : (w || fallback));
    function formatGroupTitle(raw) {
      const s = String(raw || '').trim();
      if (s === 'Gemini Models') return 'Gemini';
      if (s.toLowerCase().startsWith('claude')) return 'Claude';
      return s || '未命名額度池';
    }

    const NOOP = () => {};
    const reducedMotionMq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const scrollBehavior = () => ((reducedMotionMq?.matches || onBatteryPower) ? 'auto' : 'smooth');
    const HAS_ABORT_TIMEOUT = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
    function createTimeoutSignal(ms) {
      const safeMs = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 6000;
      if (HAS_ABORT_TIMEOUT) {
        return { signal: AbortSignal.timeout(safeMs), clear: NOOP };
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), safeMs);
      return { signal: ctrl.signal, clear: () => clearTimeout(timer) };
    }

    async function copyText(text) {
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(text); return true; } catch {}
      }
      const prevFocus = document.activeElement;
      let ta = null;
      try {
        ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
        document.body.appendChild(ta);
        ta.select();
        return document.execCommand('copy');
      } catch {
        return false;
      } finally {
        ta?.remove();
        if (prevFocus && prevFocus !== document.body) { try { prevFocus.focus({ preventScroll: true }); } catch {} }
      }
    }

    const CACHE_SVGS = {
      ok: '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 6.5 4.8 9.2 10 3"/></svg>',
      okGreen: '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#3fb950" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 6.5 4.8 9.2 10 3"/></svg>',
      warn: '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#e5a93c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="4.8"/><polyline points="6 3.5 6 6 7.8 7.2"/></svg>',
      cold: '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#f06a72" stroke-width="2" stroke-linecap="round"><line x1="2.2" y1="2.2" x2="9.8" y2="9.8"/><line x1="9.8" y1="2.2" x2="2.2" y2="9.8"/></svg>',
    };

    const _btnTimers = new WeakMap();
    function flashButtonText(btn, tempText, restoreText, ms = 1500) {
      if (!btn) return;
      const prev = _btnTimers.get(btn);
      if (prev) clearTimeout(prev);
      btn.textContent = tempText;
      _btnTimers.set(btn, setTimeout(() => {
        _btnTimers.delete(btn);
        if (btn.textContent === tempText) btn.textContent = typeof restoreText === 'function' ? restoreText() : restoreText;
      }, ms));
    }

    const usageUi = createUsagePresentation(formatTokens, escapeHtml);
    const fmtInt = new Intl.NumberFormat('en-US');
    const fmtTime = new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const fmtDateTime = new Intl.DateTimeFormat('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

    let prefs = { ...DEFAULT_SETTINGS };
    let lastPrefsVersion = -1;
    let activeTab = 'stats';
    let activityMode = 'daily';
    let modelGran = 'day';
    const storeGet = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const storeSet = (key, val) => { try { localStorage.setItem(key, val); } catch {} };
    const savedAct = storeGet('agy_sidebar_activity_mode');
    if (savedAct === 'daily' || savedAct === 'weekly' || savedAct === 'cumulative') activityMode = savedAct;
    const savedGran = storeGet('agy_sidebar_model_gran');
    if (savedGran === 'day' || savedGran === 'week' || savedGran === 'month') modelGran = savedGran;
    let modelPage = 0;
    let lastData = null;
    let usageData = null;
    let lastUsageFetchMs = 0;
    let usageRetryAfterMs = 0;
    let panelLocked = false;
    let refreshing = false;
    let queuedForceRefresh = false;
    let refreshFailures = 0;
    let lastDotState = '';
    let lastDotText = '';
    let lastSyncMs = 0;
    let petUiHidden = false;
    let conversationId = null;
    let conversationEpoch = 0;
    let pollTimer = null;

    let settingsEpoch = 0;
    let savingSettings = false;
    let pendingPatch = null;
    let pendingReset = false;
    let usageRefreshing = false;
    let lastUsageDataSig = '';
    const armedConfirmers = [];
    function createConfirmArmer(btnId, idleLabel, armedLabel, ms = 3000) {
      let armed = false;
      let timer = null;
      const disarm = () => {
        if (!armed) return;
        armed = false;
        clearTimeout(timer); timer = null;
        const b = $(btnId);
        if (b) { b.textContent = idleLabel; b.classList.remove('is-armed'); }
      };
      const arm = () => {
        for (let i = 0; i < armedConfirmers.length; i++) {
          if (armedConfirmers[i] !== api) armedConfirmers[i].disarm();
        }
        armed = true;
        const b = $(btnId);
        if (b) { b.textContent = armedLabel; b.classList.add('is-armed'); }
        clearTimeout(timer);
        timer = setTimeout(disarm, ms);
      };
      const api = { isArmed: () => armed, arm, disarm };
      armedConfirmers.push(api);
      return api;
    }
    const resetSettingsArmer = createConfirmArmer('btn-reset-settings', '恢復預設', '確定重置？');
    const resetQuotesArmer = createConfirmArmer('btn-cat-quote-reset', '還原', '確定還原？');
    const resetSoundsArmer = createConfirmArmer('btn-cat-snd-reset', '還原預設音', '確定還原？');
    let dismissedAlertSig = '';
    let currentAlertDismissKey = '';

    const sigs = { ctx: '', cache: '', req: '', turn: '', alert: '', quota: '', flow: '', health: '', activity: '', model: '' };
    const SIG_KEYS = Object.keys(sigs);
    const _elCache = new Map();
    const $ = id => { let el = _elCache.get(id); if (!el) { el = document.getElementById(id); if (el) _elCache.set(id, el); } return el; };
    const $$ = sel => [...document.querySelectorAll(sel)];
    const tabBtns = $$('.tab-btn');
    const settingInputs = $$('#view-settings input[name], #view-cat input[name]');
    const rowNameOf = infoEl => { const nameEl = infoEl?.querySelector('.setting-name'); return (nameEl?.firstChild?.nodeValue || nameEl?.textContent || '').trim(); };
    const settingInputMeta = settingInputs.map(el => {
      const row = el.closest('.setting-row');
      const infoEl = row?.querySelector('.setting-info') || null;
      if (el.type === 'checkbox' && !el.getAttribute('aria-label')) { const nm = rowNameOf(infoEl); if (nm) el.setAttribute('aria-label', nm); }
      return { el, key: el.name, row, infoEl };
    });
    const settingSegItems = $$('#view-settings [data-seg-key], #view-cat [data-seg-key]').map(seg => {
      const btns = [...seg.querySelectorAll('[data-seg-val]')];
      const row = seg.closest('.setting-row');
      const infoEl = row?.querySelector('.setting-info') || null;
      if (!seg.getAttribute('role')) seg.setAttribute('role', 'group');
      if (!seg.getAttribute('aria-label')) { const nm = rowNameOf(infoEl); if (nm) seg.setAttribute('aria-label', nm); }
      return {
        seg,
        key: seg.dataset.segKey,
        isNum: seg.dataset.segType === 'number',
        btns,
        row,
        infoEl,
      };
    });
    const actModeBtns = $$('[data-activity-mode]');
    const modGranBtns = $$('[data-model-gran]');

    let _cachedSearch = null;
    let _cachedParams = null;
    function getUrlParams() {
      const s = window.location.search;
      if (s !== _cachedSearch) { _cachedSearch = s; _cachedParams = new URLSearchParams(s); }
      return _cachedParams;
    }

    function currentConversationId() {
      return window.sidecar?.conversationId ?? getUrlParams().get('conversationId') ?? '';
    }

    const JSON_ONLY_HEADERS = Object.freeze({ 'Content-Type': 'application/json' });
    const EMPTY_JSON_BODY = '{}';
    let cachedAuthToken = '';
    let cachedAuthHeaders = null;
    let authTokenChecked = false;
    async function postApi(path, data = null, timeoutMs = 6000) {
      if (!authTokenChecked) {
        authTokenChecked = true;
        cachedAuthToken = getUrlParams().get('token') || '';
        if (cachedAuthToken) cachedAuthHeaders = Object.freeze({ 'Content-Type': 'application/json', 'X-Sidecar-Token': cachedAuthToken });
      }
      const headers = cachedAuthHeaders || JSON_ONLY_HEADERS;
      timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : 6000;
      const fallback = HAS_ABORT_TIMEOUT ? null : createTimeoutSignal(timeoutMs);
      const signal = fallback ? fallback.signal : AbortSignal.timeout(timeoutMs);
      try {
        const res = await (window.sidecar?.fetch || fetch)(path, {
          method: 'POST', redirect: 'error', signal, headers, body: data ? JSON.stringify(data) : EMPTY_JSON_BODY,
        });
        if (res.status === 401 || res.status === 403) {
          panelLocked = true;
          pendingPatch = null;
          pendingReset = false;
          stopPolling();
          if (typeof stopCatChatter === 'function') stopCatChatter();
          if (typeof disarmConfirmations === 'function') disarmConfirmations();
          if (typeof clearJumpFlash === 'function') clearJumpFlash();
          if (catAutoResetTimer) { clearTimeout(catAutoResetTimer); catAutoResetTimer = null; }
          $('main-content').hidden = true;
          $('auth-notice').hidden = false;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res;
      } finally {
        if (fallback) fallback.clear();
      }
    }
    async function postJson(path, data = null, timeoutMs = 8000) {
      if (panelLocked) return null;
      const res = await postApi(path, data, timeoutMs);
      if (panelLocked) return null;
      return await res.json();
    }

    function showToast(el, text, ms = 1800, isErr = false) {
      if (!el) return;
      if (el.textContent !== text) el.textContent = text;
      el.classList.toggle('is-err', Boolean(isErr));
      el.classList.toggle('is-ok', !isErr);
      el.hidden = false;
      const prev = _btnTimers.get(el);
      if (prev) clearTimeout(prev);
      _btnTimers.set(el, setTimeout(() => { _btnTimers.delete(el); el.hidden = true; }, ms));
    }

    let lastRichSaveToastMs = 0;
    const catToastEl = $('cat-toast'), saveToastEl = $('save-toast'), appearancePreviewEl = $('appearance-preview');
    const viewStatsEl = $('view-stats'), viewCatEl = $('view-cat'), viewSettingsEl = $('view-settings');
    const sndBadgeEl = $('cat-sound-badge'), pressBtn = $('btn-cat-snd-press'), relBtn = $('btn-cat-snd-release'), doneBtn = $('btn-cat-snd-done'), sndResetBtn = $('btn-cat-snd-reset');
    const catQuoteListEl = $('cat-quote-list'), catQuoteCountEl = $('cat-quote-count'), catQuoteResetBtn = $('btn-cat-quote-reset'), catQuoteAddBtn = $('btn-cat-quote-add');
    const catQuoteInputEl = $('cat-quote-input'), petResetBtn = $('btn-cat-pet-reset'), refreshBtn = $('btn-refresh');
    function showSaveToast(text = '已自動儲存', isErr = false) {
      const now = Date.now();
      if (!isErr && text === '已自動儲存' && now >= lastRichSaveToastMs && now - lastRichSaveToastMs < 1500) return;
      if (isErr || text !== '已自動儲存') lastRichSaveToastMs = now;
      showToast(activeTab === 'cat' ? catToastEl : saveToastEl, text, 1800, isErr);
    }

    const ACCENT_LABELS = Object.freeze({ blue: '星海藍', violet: '霓光紫', emerald: '翡翠綠', amber: '琥珀金', rose: '櫻桃玫紅' });
    let lastPreviewSig = '';
    function renderAppearancePreview() {
      const el = appearancePreviewEl;
      if (!el) return;
      const pollSec = (Number(prefs.pollIntervalMs) || 1500) / 1000;
      const acc = prefs.accentColor || 'blue';
      const font = prefs.uiFont || 'system';
      const pSig = prefs.density + '|' + acc + '|' + font + '|' + prefs.quotaIndicator + '|' + prefs.cacheIndicator + '|' + prefs.resetFormat + '|' + pollSec + '|' + (onBatteryPower ? 1 : 0);
      if (pSig === lastPreviewSig) return;
      lastPreviewSig = pSig;
      const nextPad = prefs.density === 'standard' ? '10px 12px' : '7px 10px';
      if (el.style.padding !== nextPad) el.style.padding = nextPad;
      const quotaVis = prefs.quotaIndicator === 'bar'
        ? '<span class="quota-bar-track" style="width:44px"><span class="quota-bar-fill" style="width:78%;background:' + COLORS.green + '"></span></span>'
        : makeRingSvg(0.78, COLORS.green, 14);
      const cacheVis = prefs.cacheIndicator === 'bar'
        ? '<span class="cache-meter" style="width:38px"><span class="cache-meter-fill" style="width:45%;background:' + COLORS.green + '"></span></span>'
        : prefs.cacheIndicator === 'ring'
          ? makeRingSvg(0.45, COLORS.green, 14)
          : CACHE_SVGS.okGreen;
      const resetSample = prefs.resetFormat === 'localized' ? '4小時55分' : '4h 55m';
      const densLabel = prefs.density === 'standard' ? '標準' : '緊湊';
      const accLabel = ownGet(ACCENT_LABELS, acc, '星海藍');
      const fontLabel = font === 'sans' ? '清晰' : font === 'mono' ? '等寬' : font === 'rounded' ? '圓潤' : '系統';
      setHtml(el, '<span class="text-muted"><span class="live-preview-dot" aria-hidden="true"></span>預覽 · ' + densLabel + ' · ' + accLabel + ' · ' + fontLabel + '</span>'
        + '<span class="live-preview-item mono">' + quotaVis + '<span>78% · ' + resetSample + '</span></span>'
        + '<span class="live-preview-item mono">' + cacheVis + '<span>85% · ' + (onBatteryPower ? '🔋' : '') + pollSec + 's</span></span>');
    }

    const PRESET_ENTRIES = { full: Object.entries(PRESETS.full), minimal: Object.entries(PRESETS.minimal), petFocus: Object.entries(PRESETS.petFocus) };
    function matchesPreset(name) {
      const entries = ownGet(PRESET_ENTRIES, name);
      if (!entries) return false;
      for (let i = 0; i < entries.length; i++) {
        const k = entries[i][0];
        if (name === 'petFocus' && k === 'catDesktopPet') {
          if (prefs.catDesktopPet !== true && prefs.catDesktopExternalBridge !== true) return false;
          continue;
        }
        if (prefs[k] !== entries[i][1]) return false;
      }
      return true;
    }

    function countDiffKeys(keys) {
      let n = 0;
      for (let i = 0; i < keys.length; i++) if (prefs[keys[i]] !== DEFAULT_SETTINGS[keys[i]]) n++;
      return n;
    }
    function hasSettingDiff(candidate, checkOwn = false) {
      if (!candidate || typeof candidate !== 'object') return false;
      for (let i = 0; i < SETTING_KEYS.length; i++) {
        const k = SETTING_KEYS[i];
        if ((!checkOwn || Object.hasOwn(candidate, k)) && candidate[k] !== prefs[k]) return true;
      }
      return false;
    }
    const pFullEl = $('preset-full');
    const pMinEl = $('preset-minimal');
    const pPetEl = $('preset-pet');
    const pBadge = $('badge-preset');
    const ctxGrp = $('group-ctx-threshold');
    const cacheGrp = $('group-cache-threshold');
    const queueGrp = $('group-queue-threshold');
    const countModulesEl = $('count-modules');
    const countAlertsEl = $('count-alerts');
    const countCatAlertsEl = $('count-cat-alerts');
    const pollBadge = $('badge-poll-rate');
    const customEl = $('badge-custom-count');
    const topModFilterBtn = $('btn-settings-mod-filter');
    const resetBtn = $('btn-reset-settings');
    function syncCountPill(el, keys) {
      if (!el) return;
      let on = 0;
      for (let i = 0; i < keys.length; i++) if (prefs[keys[i]] !== false) on++;
      const nextTxt = on + '/' + keys.length;
      if (el.textContent !== nextTxt) el.textContent = nextTxt;
      const nextCls = 'pill mono pill-btn' + (on === keys.length ? ' is-ok' : on === 0 ? ' is-warn' : '');
      if (el.className !== nextCls) el.className = nextCls;
      const nextTip = on === keys.length ? ('目前全開（' + nextTxt + '）· 點擊一鍵全關') : ('目前開啟 ' + nextTxt + ' 項 · 點擊一鍵全開');
      if (el.title !== nextTip) { el.title = nextTip; el.setAttribute('aria-label', nextTip); }
    }
    function syncPresetBtn(el, on) { if (!el) return; el.classList.toggle('active', on); const a = on ? 'true' : 'false'; if (el.getAttribute('aria-pressed') !== a) el.setAttribute('aria-pressed', a); }
    const jumpPillMeta = [];
    for (const jp of $$('[data-jump-card]')) {
      const card = $(jp.dataset.jumpCard);
      if (card) jumpPillMeta.push({ el: jp, rows: [...card.querySelectorAll('.setting-row')] });
    }
    let settingsDomDirty = true;
    function syncSettingsPanelDom() {
      settingsDomDirty = false;
      for (let i = 0; i < settingInputMeta.length; i++) {
        const { el, key, row, infoEl } = settingInputMeta[i];
        if (!Object.hasOwn(prefs, key)) continue;
        if (el.type === 'checkbox') {
          const nextChk = Boolean(prefs[key]);
          if (el.checked !== nextChk) el.checked = nextChk;
        } else if (document.activeElement !== el) {
          const nextVal = String(prefs[key]);
          if (el.value !== nextVal) el.value = nextVal;
        }
        if (row && key !== 'cacheWarnMin' && key !== 'cacheColdMin' && key !== 'queueWarnSec' && key !== 'contextWarnPct' && key !== 'contextCritPct') {
          const extraMod = (key === 'showContextWarnings' && (prefs.contextWarnPct !== DEFAULT_SETTINGS.contextWarnPct || prefs.contextCritPct !== DEFAULT_SETTINGS.contextCritPct))
            || (key === 'showCacheWarnings' && (prefs.cacheWarnMin !== DEFAULT_SETTINGS.cacheWarnMin || prefs.cacheColdMin !== DEFAULT_SETTINGS.cacheColdMin))
            || (key === 'showQueueWarnings' && prefs.queueWarnSec !== DEFAULT_SETTINGS.queueWarnSec);
          syncModifiedRow(row, infoEl, prefs[key] !== DEFAULT_SETTINGS[key] || extraMod);
        }
      }

      for (let i = 0; i < settingSegItems.length; i++) {
        const item = settingSegItems[i];
        const current = String(prefs[item.key]);
        for (let j = 0; j < item.btns.length; j++) {
          const btn = item.btns[j];
          const isAct = btn.dataset.segVal === current;
          btn.classList.toggle('active', isAct);
          const nextAria = isAct ? 'true' : 'false';
          if (btn.getAttribute('aria-pressed') !== nextAria) btn.setAttribute('aria-pressed', nextAria);
        }
        if (item.row) syncModifiedRow(item.row, item.infoEl, prefs[item.key] !== DEFAULT_SETTINGS[item.key]);
      }
      for (let i = 0; i < jumpPillMeta.length; i++) {
        const jm = jumpPillMeta[i];
        let hasMod = false;
        for (let j = 0; j < jm.rows.length; j++) {
          if (jm.rows[j].classList.contains('is-modified')) { hasMod = true; break; }
        }
        jm.el.classList.toggle('has-mod', hasMod);
      }

      const isFull = matchesPreset('full');
      const isMinimal = !isFull && matchesPreset('minimal');
      const isPet = !isFull && !isMinimal && matchesPreset('petFocus');
      syncPresetBtn(pFullEl, isFull);
      syncPresetBtn(pMinEl, isMinimal);
      syncPresetBtn(pPetEl, isPet);
      if (pBadge) {
        const hasPreset = isFull || isMinimal || isPet;
        const nextPTxt = isFull ? '完整監控' : isMinimal ? '極簡省電' : isPet ? '掛件專注' : '自訂';
        if (pBadge.textContent !== nextPTxt) pBadge.textContent = nextPTxt;
        const nextPCls = 'pill' + (hasPreset ? ' is-accent' : '');
        if (pBadge.className !== nextPCls) pBadge.className = nextPCls;
        const nextPTip = hasPreset ? ('目前套用「' + nextPTxt + '」預設組合') : '目前為自訂組合，點擊下方按鈕可快速切換';
        if (pBadge.title !== nextPTip) pBadge.title = nextPTip;
      }
      setGroupDisabled(ctxGrp, prefs.showContextWarnings === false);
      setGroupDisabled(cacheGrp, prefs.showCacheWarnings === false);
      setGroupDisabled(queueGrp, prefs.showQueueWarnings === false);
      syncCountPill(countModulesEl, SETTING_MOD_KEYS);
      syncCountPill(countAlertsEl, SETTING_ALERT_KEYS);
      syncCountPill(countCatAlertsEl, SETTING_CAT_ALERT_KEYS);
      if (pollBadge) {
        const baseMs = Number(prefs.pollIntervalMs) || 1500;
        const idleMs = Math.max(2500, baseMs * 2);
        const nextPollTxt = (onBatteryPower ? '🔋 ' : '') + (baseMs / 1000) + 's';
        if (pollBadge.textContent !== nextPollTxt) pollBadge.textContent = nextPollTxt;
        const nextPollTitle = onBatteryPower
          ? ('電池省電：生成中 ' + (Math.round(baseMs * 1.25) / 1000) + ' 秒 · 閒置 ' + (Math.round(idleMs * 1.5) / 1000) + ' 秒 · 隱藏自動休眠')
          : ('生成中 ' + (baseMs / 1000) + ' 秒 · 閒置 ' + (idleMs / 1000) + ' 秒 · 隱藏自動休眠');
        if (pollBadge.title !== nextPollTitle) pollBadge.title = nextPollTitle;
      }
      const setDiffCount = countDiffKeys(SETTINGS_TAB_KEYS);
      const catDiffCount = countDiffKeys(CAT_TAB_KEYS);
      const totalDiffCount = setDiffCount + catDiffCount;
      let filterRefreshed = false;
      if (customEl) {
        if (setDiffCount === 0 && settingsModifiedOnly) {
          settingsModifiedOnly = false;
          applySettingsFilter(settingsSearchInput?.value || '');
          filterRefreshed = true;
        }
        let nextCustomTxt, nextCustomTitle;
        if (setDiffCount > 0) {
          nextCustomTxt = settingsModifiedOnly ? ('篩選：已自訂 ' + setDiffCount + ' 項') : ('已自訂 ' + setDiffCount + ' 項');
          nextCustomTitle = '設定分頁已變更 ' + setDiffCount + ' 項' + (catDiffCount > 0 ? ('（另有 ' + catDiffCount + ' 項位於貓貓分頁）') : '') + '，點擊可切換僅顯示已自訂項目';
        } else if (catDiffCount > 0) {
          nextCustomTxt = '貓貓自訂 ' + catDiffCount + ' 項';
          nextCustomTitle = '目前 ' + catDiffCount + ' 項改動皆位於「貓貓」分頁，點擊直接前往檢視';
        } else {
          nextCustomTxt = '預設值';
          nextCustomTitle = '所有設定均為預設值';
        }
        if (customEl.textContent !== nextCustomTxt) customEl.textContent = nextCustomTxt;
        if (customEl.title !== nextCustomTitle) customEl.title = nextCustomTitle;
        const nextCustomCls = 'pill mono pill-btn' + (totalDiffCount > 0 ? ' is-accent' : '');
        if (customEl.className !== nextCustomCls) customEl.className = nextCustomCls;
        const nextPressed = settingsModifiedOnly ? 'true' : 'false';
        if (customEl.getAttribute('aria-pressed') !== nextPressed) customEl.setAttribute('aria-pressed', nextPressed);
      }
      if (topModFilterBtn) {
        const hideTopMod = setDiffCount === 0;
        if (topModFilterBtn.hidden !== hideTopMod) topModFilterBtn.hidden = hideTopMod;
        if (!hideTopMod) {
          const nextTopTxt = settingsModifiedOnly ? ('只看已改 ' + setDiffCount) : ('已改 ' + setDiffCount);
          if (topModFilterBtn.textContent !== nextTopTxt) topModFilterBtn.textContent = nextTopTxt;
          const nextTopCls = 'pill mono pill-btn' + (settingsModifiedOnly ? ' is-accent' : '');
          if (topModFilterBtn.className !== nextTopCls) topModFilterBtn.className = nextTopCls;
          const nextTopPressed = settingsModifiedOnly ? 'true' : 'false';
          if (topModFilterBtn.getAttribute('aria-pressed') !== nextTopPressed) topModFilterBtn.setAttribute('aria-pressed', nextTopPressed);
        }
      }
      const nextResetOp = totalDiffCount > 0 ? '' : '0.52';
      if (resetBtn) {
        if (resetBtn.style.opacity !== nextResetOp) resetBtn.style.opacity = nextResetOp;
        const nextResetTip = totalDiffCount > 0 ? ('將 ' + totalDiffCount + ' 項自訂設定還原為預設值') : '所有設定目前皆為預設值';
        if (resetBtn.title !== nextResetTip) resetBtn.title = nextResetTip;
      }
      if (!filterRefreshed && activeTab === 'settings' && typeof applySettingsFilter === 'function' && (settingsModifiedOnly || settingsSearchInput?.value)) {
        applySettingsFilter(settingsSearchInput?.value || '');
      }
      if (activeTab === 'settings') renderAppearancePreview();
    }

    const petPillEl = $('cat-pet-status-pill');
    const petOptsGrpEl = $('group-desktop-pet-opts'), petDndRowEl = $('row-cat-desktop-dnd');
    const sndPresetRowEl = $('row-cat-sound-preset');
    const ctxBreakdownEl = $('ctx-breakdown');
    const rowReqEl = $('row-req');
    const rowTurnEl = $('row-turn');
    const cardUsageActEl = $('card-usage-activity');
    const cardUsageModEl = $('card-usage-model');
    const cardMascotEl = $('card-mascot');
    const segTurn0El = $('seg-turn0'), segReadEl = $('seg-read'), segThinkEl = $('seg-think'), segOutEl = $('seg-out');
    const ctxBarEl = $('ctx-bar');
    const valTurn0El = $('val-turn0'), valReadEl = $('val-read'), valThinkEl = $('val-think'), valOutEl = $('val-out');
    const pctTurn0El = $('pct-turn0'), pctReadEl = $('pct-read'), pctThinkEl = $('pct-think'), pctOutEl = $('pct-out');
    const cacheIconEl = $('cache-icon'), cacheMeterEl = $('cache-meter'), cacheMeterFillEl = $('cache-meter-fill');
    const cachePctEl = $('cache-pct'), cacheCountdownEl = $('cache-countdown'), rowCacheEl = $('row-cache');
    const reqTimingEl = $('req-timing'), reqSpeedEl = $('req-speed');
    const turnElapsedEl = $('turn-elapsed'), turnReqsEl = $('turn-reqs'), turnThinkEl = $('turn-think'), turnWriteEl = $('turn-write');
    const ctxPctEl = $('ctx-pct'), ctxFracEl = $('ctx-frac'), ctxStatusEl = $('ctx-status'), ctxHintEl = $('ctx-hint');
    const badgeSubagentEl = $('badge-subagent'), badgeCatEl = $('badge-cat'), badgeModelEl = $('badge-model');
    const alertBoxEl = $('alert-box'), alertDiagEl = $('alert-diag'), alertTitleEl = $('alert-title'), alertDetailEl = $('alert-detail');
    const copyDiagBtn = $('btn-copy-diag');
    const healthBoxEl = $('health-box'), healthTitleEl = $('health-title'), healthBodyEl = $('health-body');
    const quotaStaleBadgeEl = $('quota-stale-badge'), quotaMinBadgeEl = $('quota-min-badge'), quotaListEl = $('quota-list');
    const usageActBodyEl = $('usage-activity-body'), usageModBodyEl = $('usage-model-body');
    const hNameEl = $('cat-hub-name'), hBub = $('cat-hub-bubble'), hTagEl = $('cat-hub-mode-tag'), hBubBodyEl = $('cat-hub-bubble-body');
    const cNameEl = $('cat-name'), cBubEl = $('cat-bubble'), cTagEl = $('cat-mode-tag'), cBubBodyEl = $('cat-bubble-body');
    const statusDotEl = $('status-dot');
    const catHubBtnEl = $('cat-hub-btn'), catAvatarBtnEl = $('cat-avatar-btn');
    const catHubImgEl = $('cat-hub-img'), catImgEl = $('cat-img');
    const catHubWorkBadgeEl = $('cat-hub-work-badge'), catWorkBadgeEl = $('cat-work-badge');
    const catThemePillEl = $('cat-theme-pill'), catSoulPillEl = $('cat-soul-pill');
    const fmtCtxPct = (v, ctx, maxCtx) => (maxCtx > 0 ? Math.round((v / maxCtx) * 100) + '%' : (ctx === 0 ? '0%' : '--%'));
    const setSegW = (el, scale, v) => {
      const nextW = scale > 0 && v > 0 ? (v * scale).toFixed(2) + '%' : '0%';
      if (el && el.style.width !== nextW) el.style.width = nextW;
    };
    const setElHidden = (el, h) => { if (el && el.hidden !== h) el.hidden = h; };
    const setGroupDisabled = (el, dis) => { if (!el) return; el.classList.toggle('is-disabled', dis); if ('inert' in el && el.inert !== dis) el.inert = dis; };
    const syncModifiedRow = (row, infoEl, isMod) => {
      row.classList.toggle('is-modified', isMod);
      const nextTip = isMod ? '雙擊還原此項預設值' : '';
      if (infoEl && infoEl.title !== nextTip) infoEl.title = nextTip;
    };
    function applyPrefsToDom() {
      if (petPillEl) {
        const petOn = prefs.catDesktopPet !== false;
        const extOn = !petOn && prefs.catDesktopExternalBridge === true;
        const petDnd = (petOn || extOn) && prefs.catDesktopDnd === true;
        const lockTag = (petOn && prefs.catDesktopLocked === true) ? ' · 🔒' : '';
        const nextPetTxt = (extOn ? (petDnd ? '橋接勿擾' : '外部橋接') : !petOn ? '已隱藏' : petDnd ? '勿擾中' : '已啟用') + lockTag;
        if (petPillEl.textContent !== nextPetTxt) petPillEl.textContent = nextPetTxt;
        petPillEl.classList.toggle('is-ok', petOn && !petDnd);
        petPillEl.classList.toggle('is-accent', extOn && !petDnd);
        petPillEl.classList.toggle('is-warn', petDnd);
        const nextPetTip = extOn
          ? (petDnd ? '外部桌寵橋接勿擾中（仍同步 pet-state.json，暫停主動警報）' : '外部桌寵橋接運行中（持續同步 pet-state.json 並監聽 pet-cmd.jsonl）')
          : !petOn ? '桌面懸浮貓貓已停用'
          : petDnd ? '桌寵勿擾中（暫停主動彈泡，左鍵仍可互動）'
          : ('桌寵運行中' + (prefs.catDesktopLocked === true ? '（位置已鎖定）' : ''));
        if (petPillEl.title !== nextPetTip) petPillEl.title = nextPetTip;
      }
      setGroupDisabled(petOptsGrpEl, prefs.catDesktopPet === false);
      setGroupDisabled(petDndRowEl, prefs.catDesktopPet === false && prefs.catDesktopExternalBridge !== true);
      setGroupDisabled(sndPresetRowEl, prefs.catMascotSound === false);
      const nextDensity = prefs.density || 'compact';
      if (document.body.dataset.density !== nextDensity) document.body.dataset.density = nextDensity;
      const nextAccent = prefs.accentColor || 'blue';
      if (document.body.dataset.accent !== nextAccent) document.body.dataset.accent = nextAccent;
      const nextFont = prefs.uiFont || 'system';
      if (document.body.dataset.font !== nextFont) document.body.dataset.font = nextFont;
      setElHidden(ctxBreakdownEl, prefs.showContextBreakdown === false);
      setElHidden(rowReqEl, prefs.showRequestMetrics === false);
      setElHidden(rowTurnEl, prefs.showTurnMetrics === false || !lastData?.turnMetrics);
      setElHidden(cardUsageActEl, prefs.showUsageActivity === false);
      if (prefs.showUsageActivity === false) { sigs.activity = ''; setHtml(usageActBodyEl, ''); }
      setElHidden(cardUsageModEl, prefs.showModelUsage === false);
      if (prefs.showModelUsage === false) { sigs.model = ''; setHtml(usageModBodyEl, ''); }
      const usageOff = prefs.showUsageActivity === false && prefs.showModelUsage === false;
      if (usageOff) { if (usageData || usageCatSummary || lastUsageDataSig) clearUsageState(); }
      else if (!usageCatSummary && usageData && typeof computeUsageCatSummary === 'function') usageCatSummary = computeUsageCatSummary(usageData);
      if (typeof syncCatTopicButtons === 'function') syncCatTopicButtons();
      const mascotOn = prefs.showCatMascot !== false;
      setElHidden(cardMascotEl, !mascotOn);
      if (mascotOn || activeTab === 'cat') { void ensureMascotAssets(); if (activeTab === 'stats' || activeTab === 'cat') renderCatMascot(lastData); else lastCatSig = ''; }
      if (typeof syncCatChatterTimer === 'function') syncCatChatterTimer();
      if (activeTab === 'settings' || activeTab === 'cat') syncSettingsPanelDom();
      else settingsDomDirty = true;
      if (activeTab === 'cat' && mascotAssets) syncMascotThumbsAndMeta();
      else catTabMetaDirty = true;
    }

    function invalidateRenderSigs() {
      for (let i = 0; i < SIG_KEYS.length; i++) sigs[SIG_KEYS[i]] = '';
    }
    function clearUsageState() {
      usageData = null;
      usageCatSummary = null;
      lastUsageDataSig = '';
      sigs.activity = '';
      sigs.model = '';
      usageUi.clearCache?.();
      setHtml(usageActBodyEl, '');
      setHtml(usageModBodyEl, '');
    }

    async function flushSettingsQueue() {
      if (panelLocked || savingSettings || (!pendingPatch && !pendingReset)) return;
      savingSettings = true;
      try {
        while (!panelLocked && (pendingReset || pendingPatch)) {
          if (pendingReset) {
            pendingReset = false;
            pendingPatch = null;
            const reqEpoch = settingsEpoch;
            try {
              const res = await postApi('/api/settings/reset', null, 5000);
              const saved = await res.json();
              if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.ok === false) {
                throw new Error(saved?.error || 'reset_failed');
              }
              let renderedCat = false;
              if (reqEpoch === settingsEpoch && !pendingPatch && !pendingReset) {
                prefs = { ...DEFAULT_SETTINGS, ...saved };
                applyPrefsToDom();
                invalidateRenderSigs();
                lastAlertCtxLevel = 0;
                lastAlertCacheState = 'fresh';
                if (activeTab === 'stats') {
                  if (lastData) {
                    renderStats(lastData);
                    renderedCat = prefs.showCatMascot !== false;
                  }
                  renderUsage(true);
                }
              }
              showSaveToast('已恢復預設');
              if (!renderedCat && (prefs.showCatMascot !== false || activeTab === 'cat')) {
                lastCatSig = '';
                renderCatMascot(lastData);
              }
              lastUsageFetchMs = 0;
              usageRetryAfterMs = 0;
              if (activeTab === 'stats' || activeTab === 'cat') void refreshUsage(true);
              scheduleNextPoll();
            } catch {
              lastPrefsVersion = -1;
              if (!panelLocked) showSaveToast('儲存失敗', true);
            }
            continue;
          }
          const patch = pendingPatch;
          pendingPatch = null;
          const reqEpoch = settingsEpoch;
          try {
            const res = await postApi('/api/settings', patch, 5000);
            const saved = await res.json();
            if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.ok === false) {
              throw new Error(saved?.error || 'save_failed');
            }
            if (reqEpoch === settingsEpoch && !pendingPatch && !pendingReset) {
              const nextPrefs = { ...DEFAULT_SETTINGS, ...saved };
              if (hasSettingDiff(nextPrefs)) {
                prefs = nextPrefs;
                applyPrefsToDom();
              }
            }
            showSaveToast('已自動儲存');
            if (prefs.showUsageActivity === false && prefs.showModelUsage === false) {
              clearUsageState();
            } else if (patch.showUsageActivity === true || patch.showModelUsage === true) {
              lastUsageFetchMs = 0;
              usageRetryAfterMs = 0;
              if (activeTab === 'stats' || activeTab === 'cat') void refreshUsage(true);
            }
            if (Object.hasOwn(patch, 'pollIntervalMs')) scheduleNextPoll();
          } catch {
            lastPrefsVersion = -1;
            if (!panelLocked) showSaveToast('儲存失敗', true);
          }
        }
      } finally {
        savingSettings = false;
      }
    }

    function enqueueSettingPatch(patch) {
      if (!patch || panelLocked) return;
      if (typeof patch !== 'object' || Array.isArray(patch)) return;
      let hasDiff = false;
      for (const k in patch) { if (Object.hasOwn(patch, k) && prefs[k] !== patch[k]) { hasDiff = true; break; } }
      if (!hasDiff) return;
      settingsEpoch++;
      const effectivePatch = { ...patch };
      prefs = { ...prefs, ...effectivePatch };
      if (Object.hasOwn(effectivePatch, 'cacheWarnMin') && prefs.cacheColdMin <= prefs.cacheWarnMin) {
        prefs.cacheColdMin = Math.min(999, prefs.cacheWarnMin + 1);
        effectivePatch.cacheColdMin = prefs.cacheColdMin;
      } else if (Object.hasOwn(effectivePatch, 'cacheColdMin') && prefs.cacheColdMin <= prefs.cacheWarnMin) {
        prefs.cacheWarnMin = Math.max(1, prefs.cacheColdMin - 1);
        effectivePatch.cacheWarnMin = prefs.cacheWarnMin;
      }
      if (Object.hasOwn(effectivePatch, 'contextWarnPct') && prefs.contextCritPct <= prefs.contextWarnPct) {
        prefs.contextCritPct = Math.min(99, prefs.contextWarnPct + 1);
        effectivePatch.contextCritPct = prefs.contextCritPct;
      } else if (Object.hasOwn(effectivePatch, 'contextCritPct') && prefs.contextCritPct <= prefs.contextWarnPct) {
        prefs.contextWarnPct = Math.max(30, prefs.contextCritPct - 1);
        effectivePatch.contextWarnPct = prefs.contextWarnPct;
      }
      applyPrefsToDom();
      invalidateRenderSigs();
      if (activeTab === 'stats') {
        if (lastData) renderStats(lastData);
        renderUsage();
      }
      pendingPatch = { ...(pendingPatch || {}), ...effectivePatch };
      void flushSettingsQueue();
    }

    const syncCtxCell = (valEl, pctEl, str, pctStr, prefix, raw) => {
      if (valEl.textContent !== str) valEl.textContent = str;
      if (valEl._raw !== raw) { valEl._raw = raw; valEl.parentElement.title = prefix + fmtInt.format(raw) + ' tokens'; }
      if (pctEl.textContent !== pctStr) pctEl.textContent = pctStr;
    };
    function renderStats(d, now = Date.now()) {

      // 1. 上下文視窗
      const ctx = d.contextTokens || 0;
      const maxCtx = d.maxContextTokens || 0;
      const hasMax = maxCtx > 0;
      const overflow = d.requestError?.kind === 'context_overflow';
      const ctxCritR = (Number(prefs.contextCritPct) || 90) / 100;
      const ctxWarnR = (Number(prefs.contextWarnPct) || 75) / 100;
      const tone = prefs.showContextWarnings === false ? ''
        : (overflow || (hasMax && ctx / maxCtx >= ctxCritR)) ? 'error'
        : (hasMax && ctx / maxCtx >= ctxWarnR) ? 'warning' : '';
      const turn0 = d.turn0Tokens || 0;
      const out = d.totalOutputTokens || 0;
      const think = d.totalThinkingTokens || 0;
      const read = Math.max(0, ctx - turn0 - out - think);
      const modelName = d.modelName || d.subagent?.model || '';
      const isSubagent = Boolean(d.subagent);
      const totalReqs = Number(d.totalRequests) || 0;
      const compCount = Math.max(0, Number(d.compactionCount) || 0);
      const ct = d.conversationTotals;
      const ctKey = ct ? (ct.read + ':' + ct.write + ':' + ct.thinking) : '';

      const showBreakdown = prefs.showContextBreakdown !== false;
      const ctxSig = ctx + '|' + maxCtx + '|' + tone + '|' + turn0 + '|' + read + '|' + think + '|' + out + '|' + modelName + '|' + (isSubagent ? 1 : 0) + '|' + totalReqs + '|' + compCount + '|' + ctKey + '|' + Math.round(ctxWarnR * 100) + '|' + Math.round(ctxCritR * 100) + '|' + (prefs.showCatMascot !== false ? (prefs.catSoulPersona || 'catgirl') : '') + '|' + (showBreakdown ? 1 : 0);
      if (ctxSig !== sigs.ctx) {
        sigs.ctx = ctxSig;
        const pctNum = hasMax ? Math.round((ctx / maxCtx) * 100) : 0;
        const pctExact = hasMax ? Math.min(100, (ctx / maxCtx) * 100) : 0;
        const sum = turn0 + read + think + out;
        const scale = sum > 0 ? pctExact / sum : 0;
        const nextPctTxt = hasMax ? pctNum + '%' : (ctx === 0 ? '0%' : '--%');
        if (ctxPctEl.textContent !== nextPctTxt) ctxPctEl.textContent = nextPctTxt;
        const nextPctCls = 'ctx-pct mono' + (tone ? ' tone-' + tone : '');
        if (ctxPctEl.className !== nextPctCls) ctxPctEl.className = nextPctCls;
        const nextPctTitle = ctx > 0
          ? fmtInt.format(ctx) + (hasMax ? ' / ' + fmtInt.format(maxCtx) + ' tokens（剩餘 ' + fmtInt.format(Math.max(0, maxCtx - ctx)) + '）' : ' tokens')
          : '尚無上下文資料';
        if (ctxPctEl.title !== nextPctTitle) ctxPctEl.title = nextPctTitle;
        const nextAriaNow = String(Math.min(100, Math.max(0, pctNum)));
        if (ctxBarEl.getAttribute('aria-valuenow') !== nextAriaNow) ctxBarEl.setAttribute('aria-valuenow', nextAriaNow);

        const remTokStr = (ctx > 0 && hasMax) ? formatTokens(Math.max(0, maxCtx - ctx)) : '';
        const nextFrac = formatTokens(ctx) + ' / ' + (hasMax ? formatTokens(maxCtx) : '--');
        if (ctxFracEl.textContent !== nextFrac) ctxFracEl.textContent = nextFrac;
        let nextStatus = '新對話';
        if (ctx > 0) {
          let s = remTokStr ? ('剩餘 ' + remTokStr) : '';
          if (totalReqs > 0) s = s ? (s + ' · ' + totalReqs + ' 次請求') : (totalReqs + ' 次請求');
          if (compCount > 0) s = s ? (s + ' · 壓縮 ' + compCount + ' 次') : ('壓縮 ' + compCount + ' 次');
          nextStatus = s || '統計中';
        }
        if (ctxStatusEl.textContent !== nextStatus) ctxStatusEl.textContent = nextStatus;
        let nextStatusTitle = '';
        if (ct && ct.requests > 0) {
          const cIn = (ct.cachedRead || 0) + (ct.uncachedRead || 0);
          const cHit = cIn > 0 ? ('（快取 ' + Math.round((ct.cachedRead / cIn) * 100) + '%）') : '';
          nextStatusTitle = '本對話累計 ' + ct.requests + ' 次請求：讀取 ' + formatTokens(ct.read) + cHit + '、輸出 ' + formatTokens(ct.write) + (ct.thinking > 0 ? ('、思考 ' + formatTokens(ct.thinking)) : '') + (compCount > 0 ? (' · 已壓縮 ' + compCount + ' 次') : '');
        }
        if (ctxStatusEl.title !== nextStatusTitle) ctxStatusEl.title = nextStatusTitle;

        const critPctNum = Math.round(ctxCritR * 100);
        const warnPctNum = Math.round(ctxWarnR * 100);
        let nextHintCls = '';
        let nextHintTxt = '';
        if (ctx <= 0) {
          nextHintCls = 'ctx-hint';
          nextHintTxt = '尚無本機上下文資料（新對話送出第一筆請求後自動顯示；純雲端無本機紀錄之對話不提供統計）。';
        } else if (overflow && prefs.showContextWarnings !== false) {
          nextHintCls = 'ctx-hint tone-error';
          nextHintTxt = '最近一次請求已超出模型上下文上限，建議開啟新對話或進行壓縮。';
        } else if (tone === 'error') {
          nextHintCls = 'ctx-hint tone-error';
          nextHintTxt = '上下文已達 ' + critPctNum + '% 門檻（目前 ' + pctNum + '%，剩餘 ' + remTokStr + '），建議開啟新對話或進行壓縮。';
        } else if (tone === 'warning') {
          nextHintCls = 'ctx-hint tone-warning';
          nextHintTxt = '上下文已達 ' + warnPctNum + '% 提醒門檻（目前 ' + pctNum + '%，剩餘 ' + remTokStr + '）。';
        }
        if (nextHintTxt) {
          if (ctxHintEl.className !== nextHintCls) ctxHintEl.className = nextHintCls;
          if (ctxHintEl.textContent !== nextHintTxt) ctxHintEl.textContent = nextHintTxt;
          if (ctxHintEl.hidden) ctxHintEl.hidden = false;
        } else if (!ctxHintEl.hidden) {
          ctxHintEl.hidden = true;
        }

        if (badgeSubagentEl.hidden === isSubagent) badgeSubagentEl.hidden = !isSubagent;
        if (badgeCatEl) {
          const catOn = prefs.showCatMascot !== false;
          if (badgeCatEl.hidden === catOn) badgeCatEl.hidden = !catOn;
          if (catOn) {
            const pKey = prefs.catSoulPersona || 'catgirl';
            const pName = Object.hasOwn(CAT_SOUL_NAMES, pKey) ? CAT_SOUL_NAMES[pKey] : '哈基米貓娘';
            const nextCatTxt = '🐾 ' + pName;
            if (badgeCatEl.textContent !== nextCatTxt) badgeCatEl.textContent = nextCatTxt;
          }
        }
        const hideModel = !modelName;
        if (badgeModelEl.hidden !== hideModel) badgeModelEl.hidden = hideModel;
        if (modelName) {
          if (badgeModelEl.textContent !== modelName) badgeModelEl.textContent = modelName;
          const nextModelTitle = '點擊複製模型名稱：' + modelName;
          if (badgeModelEl.title !== nextModelTitle) badgeModelEl.title = nextModelTitle;
        }

        setSegW(segTurn0El, scale, turn0);
        setSegW(segReadEl, scale, read);
        setSegW(segThinkEl, scale, think);
        setSegW(segOutEl, scale, out);
        const t0Str = formatTokens(turn0);
        const rdStr = formatTokens(read);
        const thStr = formatTokens(think);
        const outStr = formatTokens(out);
        const nextBarTitle = ctx > 0
          ? ('首輪 ' + t0Str + ' · 讀取 ' + rdStr + ' · 思考 ' + thStr + ' · 寫入 ' + outStr)
          : '尚無上下文資料';
        if (ctxBarEl.title !== nextBarTitle) ctxBarEl.title = nextBarTitle;

        if (showBreakdown) {
          syncCtxCell(valTurn0El, pctTurn0El, t0Str, fmtCtxPct(turn0, ctx, maxCtx), '系統提示詞與首輪初始輸入：', turn0);
          syncCtxCell(valReadEl, pctReadEl, rdStr, fmtCtxPct(read, ctx, maxCtx), '對話歷史與工具回傳讀取量：', read);
          syncCtxCell(valThinkEl, pctThinkEl, thStr, fmtCtxPct(think, ctx, maxCtx), '模型思考（Thinking）：', think);
          syncCtxCell(valOutEl, pctOutEl, outStr, fmtCtxPct(out, ctx, maxCtx), '模型回覆寫入量：', out);
        }
      }

      // 2. 快取狀態（共用 computeCacheDecay，關閉過期提醒時自動隱藏冷卻進度條）
      const cached = d.cachedIn || 0;
      const hitPct = ctx > 0 ? Math.round((cached / ctx) * 100) : 0;
      const decay = computeCacheDecay(d, now);
      const indicator = decay.warnEnabled ? (prefs.cacheIndicator || 'icon') : 'icon';
      const cacheState = decay.state;
      const remMin = decay.remMin;
      const progress = decay.progress;
      const progressBucket = indicator === 'icon' ? 0 : Math.round(progress * 50);

      const cacheSig = hitPct + '|' + cached + '|' + ctx + '|' + indicator + '|' + cacheState + '|' + remMin + '|' + progressBucket;
      if (cacheSig !== sigs.cache) {
        sigs.cache = cacheSig;
        let cacheColor = COLORS.green;
        let iconSvg = CACHE_SVGS.ok;
        let countdown = '';
        let valStyleColor = '';
        let valDeco = 'none';
        let valOp = '1';

        if (cacheState === 'cold') {
          cacheColor = COLORS.red;
          iconSvg = CACHE_SVGS.cold;
          valDeco = 'line-through';
          valOp = '0.55';
          countdown = '已過期';
        } else if (cacheState === 'warn') {
          cacheColor = COLORS.amber;
          iconSvg = CACHE_SVGS.warn;
          valStyleColor = COLORS.amber;
          countdown = '約 ' + remMin + ' 分後過期';
        } else if (ctx > 0 && hitPct >= 80) {
          valStyleColor = 'var(--sb-green)';
        }

        setHtml(cacheIconEl, indicator === 'bar' ? '' : indicator === 'ring' ? makeRingSvg(progress, cacheColor, 14) : iconSvg);
        const hideMeter = indicator !== 'bar';
        if (cacheMeterEl.hidden !== hideMeter) cacheMeterEl.hidden = hideMeter;
        if (!hideMeter) {
          const nextW = (progress * 100).toFixed(1) + '%';
          if (cacheMeterFillEl.style.width !== nextW) cacheMeterFillEl.style.width = nextW;
          if (cacheMeterFillEl.style.background !== cacheColor) cacheMeterFillEl.style.background = cacheColor;
        }
        const nextPctTxt = ctx > 0 ? (hitPct + '%') : '—';
        if (cachePctEl.textContent !== nextPctTxt) cachePctEl.textContent = nextPctTxt;
        if (cachePctEl.style.color !== valStyleColor) cachePctEl.style.color = valStyleColor;
        if (cachePctEl.style.textDecoration !== valDeco) cachePctEl.style.textDecoration = valDeco;
        const nextOp = ctx > 0 ? valOp : '0.6';
        if (cachePctEl.style.opacity !== nextOp) cachePctEl.style.opacity = nextOp;
        if (cacheCountdownEl.textContent !== countdown) cacheCountdownEl.textContent = countdown;
        const nextCacheTitle = ctx > 0
          ? '快取讀取：' + formatTokens(cached) + ' / ' + formatTokens(ctx) + ' tokens' + (countdown ? ('（' + countdown + '）') : '')
          : '尚無快取資料';
        if (rowCacheEl.title !== nextCacheTitle) rowCacheEl.title = nextCacheTitle;
      }

      // 3. 最近請求
      const showReq = prefs.showRequestMetrics !== false;
      if (!showReq) {
        sigs.req = 'hidden';
      } else {
        const g = d.generation;
        const cs0 = d.conversationSpeed;
        const reqSig = g ? (g.ttft + '|' + g.duration + '|' + g.tps + '|' + g.output + '|' + g.reply + '|' + g.thinking + '|' + (cs0?.measuredRequests || 0) + '|' + (Number.isFinite(cs0?.avgTps) ? Math.round(cs0.avgTps * 10) : -1)) : 'none';
        if (reqSig !== sigs.req) {
        sigs.req = reqSig;
        const hasTtft = Number.isFinite(g?.ttft);
        const hasDur = Number.isFinite(g?.duration);
        const hasTps = Number.isFinite(g?.tps);
        if (g && (hasTtft || hasTps)) {
          const timing = hasTtft && hasDur
            ? '首字 ' + g.ttft.toFixed(1) + 's–' + g.duration.toFixed(1) + 's'
            : (hasTtft ? '首字 ' + g.ttft.toFixed(1) + 's' : '—');
          if (reqTimingEl.textContent !== timing) reqTimingEl.textContent = timing;
          const nextSpeed = hasTps ? g.tps.toFixed(1) + ' tok/s' : '—';
          if (reqSpeedEl.textContent !== nextSpeed) reqSpeedEl.textContent = nextSpeed;
          const outStr = (Number.isFinite(g.output) && g.output > 0) ? ('總產出 ' + fmtInt.format(g.output) + ' tokens') : '';
          const splitStr = (Number.isFinite(g.reply) && Number.isFinite(g.thinking)) ? ('回覆 ' + fmtInt.format(g.reply) + ' · 思考 ' + fmtInt.format(g.thinking)) : '';
          const stdStr = (Number.isFinite(cs0?.tpsStdDev) && cs0.tpsStdDev >= 0.05) ? (' ± ' + cs0.tpsStdDev.toFixed(1)) : '';
          const avgStr = (Number.isFinite(cs0?.avgTps) && cs0.avgTps > 0 && cs0.measuredRequests >= 2) ? ('本對話平均 ' + cs0.avgTps.toFixed(1) + stdStr + ' tok/s（' + cs0.measuredRequests + ' 次）') : '';
          const baseReqTitle = outStr && splitStr ? (outStr + '（' + splitStr + '）') : (outStr || splitStr || timing);
          const nextReqTitle = avgStr ? (baseReqTitle + ' · ' + avgStr) : baseReqTitle;
          if (rowReqEl.title !== nextReqTitle) rowReqEl.title = nextReqTitle;
        } else {
          if (reqTimingEl.textContent !== '—') reqTimingEl.textContent = '—';
          if (reqSpeedEl.textContent !== '—') reqSpeedEl.textContent = '—';
          if (rowReqEl.title !== '尚無最近請求速度資料') rowReqEl.title = '尚無最近請求速度資料';
        }
        }
      }

      // 4. 本輪統計
      const tm = d.turnMetrics;
      const showTurn = prefs.showTurnMetrics !== false && Boolean(tm);
      let elapsedVal = null;
      let elapsedKey = -1;
      if (showTurn) {
        elapsedVal = tm.duration;
        if ((tm.state === 'running' || tm.state === 'queued' || tm.state === 'unknown') && tm.startedAtMs > 0) {
          elapsedVal = now >= tm.startedAtMs ? (now - tm.startedAtMs) / 1000 : null;
        }
        if (Number.isFinite(elapsedVal) && elapsedVal >= 0) elapsedKey = Math.floor(elapsedVal);
      }
      const turnState = showTurn ? (tm.state || 'unknown') : '';
      const activePhase = (showTurn && (turnState === 'running' || turnState === 'queued')) ? getTurnPhase(d) : '';
      const turnSig = showTurn ? (elapsedKey + '|' + turnState + '|' + activePhase + '|' + tm.requestCount + '|' + tm.thinking + '|' + tm.write) : 'hidden';
      if (turnSig !== sigs.turn) {
        sigs.turn = turnSig;
        if (rowTurnEl.hidden === showTurn) rowTurnEl.hidden = !showTurn;
        if (showTurn) {
          const elapsedText = formatDuration(elapsedVal);
          if (turnElapsedEl.textContent !== elapsedText) turnElapsedEl.textContent = elapsedText;
          const nextElColor = (turnState === 'running' || turnState === 'queued') ? 'var(--sb-accent)' : '';
          if (turnElapsedEl.style.color !== nextElColor) turnElapsedEl.style.color = nextElColor;
          const nextTurnTitle = activePhase ? (ownGet(TURN_PHASE_LABEL, activePhase, '本輪進行中') + '（含思考與工具耗時）')
            : turnState === 'failed' ? '本輪執行失敗'
            : turnState === 'interrupted' ? '本輪已中斷' : '本輪統計摘要';
          if (rowTurnEl.title !== nextTurnTitle) rowTurnEl.title = nextTurnTitle;
          const nextReqs = Number.isFinite(tm.requestCount) ? String(tm.requestCount) : '—';
          if (turnReqsEl.textContent !== nextReqs) turnReqsEl.textContent = nextReqs;
          const nextThink = formatTokens(tm.thinking);
          if (turnThinkEl.textContent !== nextThink) turnThinkEl.textContent = nextThink;
          const nextWrite = formatTokens(tm.write);
          if (turnWriteEl.textContent !== nextWrite) turnWriteEl.textContent = nextWrite;
        }
      }

      // 5. 錯誤與首字等待警示（簽章比對通過才組裝 DOM，零穩態配置）
      const errKind = d.requestError?.kind || 'none';
      let alertPayload = 'none';
      let alertDismissKey = '';
      let alertMode = 0; // 1 = error, 2 = queue wait
      let alertRetrySec = 0;
      let alertDiag = '';
      let alertCount = 0;
      let alertRounded = 0;
      let alertLiveHit = false;
      let alertThreshold = 30;
      if (prefs.showRequestErrors !== false && Object.hasOwn(ERROR_LABELS, errKind)) {
        alertMode = 1;
        alertRetrySec = (errKind === 'rate_limited' || errKind === 'quota_exhausted' || errKind === 'service_unavailable') && typeof d.requestError?.retryAfterSec === 'number' && d.requestError.retryAfterSec > 0
          ? d.requestError.retryAfterSec : 0;
        alertDiag = d.requestError?.diagnostic || '';
        alertPayload = 'err|' + errKind + '|' + alertRetrySec + '|' + alertDiag;
        alertDismissKey = 'err|' + errKind + '|' + alertDiag;
      } else if (prefs.showQueueWarnings !== false && d.turnQueue) {
        alertThreshold = prefs.queueWarnSec || 30;
        const tq = d.turnQueue;
        let slowCount = 0;
        if (Array.isArray(tq.waits)) {
          for (let i = 0; i < tq.waits.length; i++) {
            const v = tq.waits[i];
            if (Number.isFinite(v) && v >= alertThreshold) slowCount++;
          }
        }
        const canLive = Boolean(!tq.turnTerminal && Number.isFinite(tq.waitingSinceMs) && tq.waitingSinceMs > 0 && tq.hasPendingPlanner);
        const liveSec = canLive ? Math.max(0, (now - tq.waitingSinceMs) / 1000) : 0;
        alertLiveHit = canLive && liveSec >= alertThreshold;
        alertCount = slowCount + (alertLiveHit ? 1 : 0);
        if (alertCount > 0) {
          alertMode = 2;
          alertRounded = Math.round(liveSec);
          alertPayload = 'wait|' + alertCount + '|' + (alertLiveHit ? alertRounded : 0) + '|' + alertThreshold;
          alertDismissKey = 'wait|' + alertCount + '|' + alertThreshold + '|' + (alertLiveHit ? tq.waitingSinceMs : 0);
        }
      }
      currentAlertDismissKey = alertDismissKey;
      if (alertPayload !== sigs.alert) {
        sigs.alert = alertPayload;
        if (!alertMode || (alertDismissKey && alertDismissKey === dismissedAlertSig)) {
          if (!alertBoxEl.hidden) alertBoxEl.hidden = true;
        } else {
          if (alertMode === 1) {
            const [title, baseDetail] = ERROR_LABELS[errKind];
            if (alertBoxEl.className !== 'alert-box is-error') alertBoxEl.className = 'alert-box is-error';
            if (alertTitleEl.textContent !== title) alertTitleEl.textContent = title;
            const nextDetail = alertRetrySec > 0 ? (baseDetail + '（建議 ' + formatDuration(alertRetrySec) + '後重試）') : baseDetail;
            if (alertDetailEl.textContent !== nextDetail) alertDetailEl.textContent = nextDetail;
            if (alertDiagEl.textContent !== alertDiag) alertDiagEl.textContent = alertDiag;
            const hideDiag = !alertDiag;
            if (alertDiagEl.hidden !== hideDiag) alertDiagEl.hidden = hideDiag;
            if (copyDiagBtn.hidden !== hideDiag) copyDiagBtn.hidden = hideDiag;
          } else {
            if (alertBoxEl.className !== 'alert-box is-warning') alertBoxEl.className = 'alert-box is-warning';
            const nextTitle = '首字等待過久' + (alertCount > 1 ? ' ×' + alertCount : '');
            if (alertTitleEl.textContent !== nextTitle) alertTitleEl.textContent = nextTitle;
            const nextDetail = alertLiveHit
              ? ('目前正等待模型回應（約 ' + formatDuration(alertRounded) + '）。')
              : ('本輪曾出現 ' + alertCount + ' 次超過 ' + alertThreshold + ' 秒的首字等待。');
            if (alertDetailEl.textContent !== nextDetail) alertDetailEl.textContent = nextDetail;
            if (alertDiagEl.textContent) alertDiagEl.textContent = '';
            if (!alertDiagEl.hidden) alertDiagEl.hidden = true;
            if (!copyDiagBtn.hidden) copyDiagBtn.hidden = true;
          }
          if (alertBoxEl.hidden) alertBoxEl.hidden = false;
        }
      }

      // 6. 額度、Google Flow 與貓貓掛件
      renderQuota(d, now);
      renderGoogleFlow(d, now);
      if (prefs.showCatMascot !== false) renderCatMascot(d, now);

      // 7. 健康狀態
      const code = refreshFailures >= 5 ? 'S2' : (d.health?.code || '');
      if (code !== sigs.health) {
        sigs.health = code;
        if (code && Object.hasOwn(HEALTH_TEXT, code)) {
          healthTitleEl.textContent = HEALTH_TEXT[code][0] + '（' + code + '）';
          healthBodyEl.textContent = HEALTH_TEXT[code][1];
          if (healthBoxEl.hidden) healthBoxEl.hidden = false;
        } else if (!healthBoxEl.hidden) {
          healthBoxEl.hidden = true;
        }
      }
    }

    const flowCardEl = $('card-google-flow');
    const flowStatusPillEl = $('flow-status-pill');
    const flowProjPillEl = $('flow-project-pill');
    const flowBodyEl = $('flow-body');
    const catTopicFlowEl = $('cat-topic-flow');
    const isFlowUninitialized = gf => Boolean(gf && gf.authStatus === 'unknown' && gf.credits === null && !gf.activeProject && !gf.lastError && !gf.runningJobs && !gf.queuedJobs && !gf.completedJobs && !gf.failedJobs && !gf.colab);
    const FLOW_MODE_LABELS = Object.freeze({ image: '圖片', video: '影片', music: '音樂', whisk: 'Whisk 混圖', animate: 'Whisk 動畫', research: '深度研究', colab: 'Colab 運算' });
    function renderGoogleFlow(d, now) {
      const gf = prefs.showGoogleFlow !== false ? d?.googleFlow : null;
      const uninit = isFlowUninitialized(gf);
      setElHidden(catTopicFlowEl, !gf || uninit);
      if (!gf) {
        setElHidden(flowCardEl, true);
        sigs.flow = '';
        return;
      }
      setElHidden(flowCardEl, false);
      const isCollapsed = Boolean(flowCardEl?.classList.contains('is-collapsed'));
      const resetBucket = gf.creditsResetAt ? Math.floor(now / 60000) : 0;
      const cb = gf.colab;
      const cbSig = cb ? (cb.status + '|' + cb.notebook + '|' + cb.runtime + '|' + cb.cellIndex + '/' + cb.cellCount + '|' + cb.percent + '|' + cb.message + '|' + cb.outputPreview + '|' + cb.error) : '';
      const fSig = (isCollapsed ? '1|' : '0|') + gf.authStatus + '|' + (gf.credits ?? '') + '|' + (gf.creditsResetAt || '') + '|' + (gf.activeProject || '') + '|' + gf.runningJobs + '|' + gf.queuedJobs + '|' + gf.completedJobs + '|' + gf.failedJobs + '|' + (gf.activeJob?.mode || '') + '|' + (gf.activeJob?.model || '') + '|' + (gf.activeJob?.percent ?? '') + '|' + (gf.activeJob?.message || '') + '|' + (gf.latestDone?.status || '') + '|' + (gf.latestDone?.mode || '') + '|' + (gf.latestDone?.model || '') + '|' + (gf.latestDone?.creditsCost || 0) + '|' + (gf.latestDone?.updatedAt || '') + '|' + (gf.latestDone?.error || '') + '|' + (gf.lastError || '') + '|' + cbSig + '|' + resetBucket + '|' + (prefs.resetFormat || 'compact');
      if (fSig === sigs.flow) return;
      sigs.flow = fSig;
      const activeJobs = (gf.runningJobs || 0) + (gf.queuedJobs || 0);
      const activePct = Math.max(0, Math.min(100, Math.round(Number(gf.activeJob?.percent) || 0)));
      let stTxt = uninit ? '未啟用' : '待檢測', stCls = 'pill mono';
      if (gf.runningJobs > 0 && gf.activeJob) { stTxt = '生成中 ' + activePct + '%'; stCls = 'pill mono is-accent'; }
      else if (gf.queuedJobs > 0) { stTxt = '佇列 ' + gf.queuedJobs; stCls = 'pill mono is-accent'; }
      else if (gf.authStatus === 'logged_in') { stTxt = '已登入'; stCls = 'pill mono is-ok'; }
      else if (gf.authStatus === 'needs_attention') { stTxt = '需手動驗證'; stCls = 'pill mono is-warn'; }
      else if (gf.authStatus === 'logged_out') { stTxt = '未登入'; stCls = 'pill mono is-warn'; }
      if (flowStatusPillEl) {
        if (flowStatusPillEl.textContent !== stTxt) flowStatusPillEl.textContent = stTxt;
        if (flowStatusPillEl.className !== stCls) flowStatusPillEl.className = stCls;
      }
      if (flowProjPillEl) {
        const hasProj = Boolean(gf.activeProject);
        setElHidden(flowProjPillEl, !hasProj);
        if (hasProj) {
          if (flowProjPillEl.textContent !== gf.activeProject) flowProjPillEl.textContent = gf.activeProject;
          const pTitle = 'Google Flow 專案：' + gf.activeProject;
          if (flowProjPillEl.title !== pTitle) flowProjPillEl.title = pTitle;
        }
      }
      if (isCollapsed) return;
      if (uninit) {
        setHtml(flowBodyEl, '<div class="row-between"><span class="muted-mini">於對話輸入「開啟 Google Flow」即可使用生圖／影片／音樂／Whisk</span><button type="button" class="subtle-btn" data-copy-flow-cmd="開啟 Google Flow" title="一鍵複製指令，貼到對話即可開啟 Google Flow Studio">複製指令</button></div>');
        return;
      }
      const parts = [];
      const credStr = Number.isFinite(gf.credits) ? (gf.credits.toLocaleString('en-US') + ' 積分') : '--';
      const credTone = Number.isFinite(gf.credits) ? (gf.credits <= 0 ? ' tone-err' : gf.credits <= 100 ? ' tone-warn' : '') : '';
      const rawReset = gf.creditsResetAt ? formatReset(gf.creditsResetAt, now) : '';
      const resetSuffix = rawReset && rawReset !== '—' ? (' <span class="muted-mini">· ' + escapeHtml(rawReset === '即將重置' ? rawReset : (rawReset + '重置')) + '</span>') : '';
      parts.push('<div class="meta-row"><span class="meta-label">剩餘積分</span><span class="meta-val mono' + credTone + '">' + escapeHtml(credStr) + resetSuffix + '</span></div>');
      if (activeJobs > 0 && gf.activeJob && gf.activeJob.mode !== 'colab') {
        const modeLbl = gf.activeJob.modeLabel || ownGet(FLOW_MODE_LABELS, gf.activeJob.mode, '作品');
        const pct = activePct;
        parts.push('<div class="flow-job-box"><div class="flow-job-head"><span>' + escapeHtml(modeLbl) + (gf.activeJob.model ? (' · ' + escapeHtml(gf.activeJob.model)) : '') + '</span><span class="mono">' + pct + '%</span></div><div class="flow-bar"><div class="flow-bar-fill" style="width:' + pct + '%"></div></div>' + (gf.activeJob.message ? ('<span class="muted-mini">' + escapeHtml(gf.activeJob.message) + '</span>') : '') + '</div>');
      }
      if (cb) {
        const cbPct = Math.max(0, Math.min(100, Math.round(Number(cb.percent) || 0)));
        const cbActive = cb.status === 'running' || cb.status === 'queued';
        const cbCellTxt = cb.cellIndex > 0 ? ('Cell ' + cb.cellIndex + (cb.cellCount >= cb.cellIndex ? ('/' + cb.cellCount) : '')) : '';
        const cbStateTxt = cb.status === 'running' ? (cbCellTxt ? (cbCellTxt + ' · ' + cbPct + '%') : (cbPct + '%'))
          : cb.status === 'queued' ? '排隊中'
          : cb.status === 'connected' ? '已連線'
          : cb.status === 'completed' ? (cbCellTxt ? (cbCellTxt + ' 完成') : '執行完成')
          : cb.status === 'failed' ? '執行失敗' : '待機中';
        const cbTitle = cb.notebook || 'Colab Notebook';
        parts.push('<div class="colab-job-box">'
          + '<div class="colab-job-head">'
          + '<span style="display:inline-flex;align-items:center;gap:5px;min-width:0;"><span class="colab-badge">Colab</span><span class="colab-rt-pill mono">' + escapeHtml(cb.runtime || 'CPU') + '</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + escapeHtml(cbTitle) + '">' + escapeHtml(cbTitle) + '</span></span>'
          + '<span class="mono' + (cb.status === 'failed' ? ' tone-warn' : '') + '" style="flex-shrink:0;">' + escapeHtml(cbStateTxt) + '</span>'
          + '</div>'
          + (cbActive ? ('<div class="colab-bar"><div class="colab-bar-fill" style="width:' + cbPct + '%"></div></div>') : '')
          + (cb.message ? ('<span class="muted-mini">' + escapeHtml(cb.message) + '</span>') : '')
          + (cb.outputPreview ? ('<div class="colab-out mono" title="' + escapeHtml(cb.outputPreview) + '">' + escapeHtml(cb.outputPreview) + '</div>') : '')
          + (cb.error ? ('<div class="flow-err">⚠ ' + escapeHtml(cb.error) + '</div>') : '')
          + '</div>');
      }
      const summaryStr = '進行中 ' + activeJobs + ' · 完成 ' + (gf.completedJobs || 0) + (gf.failedJobs > 0 ? (' · 失敗 ' + gf.failedJobs) : '');
      parts.push('<div class="meta-row"><span class="meta-label">任務佇列</span><span class="meta-val mono text-muted">' + summaryStr + '</span></div>');
      if (activeJobs === 0 && gf.latestDone) {
        const dMode = gf.latestDone.modeLabel || ownGet(FLOW_MODE_LABELS, gf.latestDone.mode, '作品');
        const dFail = gf.latestDone.status === 'failed';
        const dCost = !dFail && gf.latestDone.creditsCost > 0 ? (' · -' + gf.latestDone.creditsCost + '分') : '';
        const dErrAttr = dFail && gf.latestDone.error ? (' title="' + escapeHtml(gf.latestDone.error) + '"') : '';
        parts.push('<div class="meta-row"><span class="meta-label">最近任務</span><span class="meta-val mono' + (dFail ? ' tone-warn' : ' text-muted') + '"' + dErrAttr + '>' + (dFail ? '失敗' : '完成') + ' · ' + escapeHtml(dMode) + (gf.latestDone.model ? (' · ' + escapeHtml(gf.latestDone.model)) : '') + dCost + '</span></div>');
      }
      if (gf.lastError) parts.push('<div class="flow-err">⚠ ' + escapeHtml(gf.lastError) + '</div>');
      else if (gf.authStatus === 'logged_out') parts.push('<div class="row-between"><span class="muted-mini">於對話輸入「開啟 Google Flow」即可登入使用</span><button type="button" class="subtle-btn" data-copy-flow-cmd="開啟 Google Flow" title="一鍵複製指令，貼到對話即可登入 Google Flow">複製指令</button></div>');
      setHtml(flowBodyEl, parts.join(''));
    }
    if (flowBodyEl) {
      flowBodyEl.addEventListener('click', async (e) => {
        const btn = e.target?.closest?.('[data-copy-flow-cmd]');
        if (!btn || btn.disabled) return;
        btn.disabled = true;
        try {
          const ok = await copyText(btn.dataset.copyFlowCmd || '開啟 Google Flow');
          flashButtonText(btn, ok ? '已複製' : '複製失敗', '複製指令', 1400);
        } catch {
          flashButtonText(btn, '複製失敗', '複製指令', 1400);
        } finally {
          btn.disabled = false;
        }
      });
    }

    function renderQuota(d, now) {
      const staleAt = Number.isFinite(d.quotaStaleAt) ? d.quotaStaleAt : 0;
      const pausedUntil = Number.isFinite(d.quotaPausedUntil) && d.quotaPausedUntil > now ? d.quotaPausedUntil : 0;
      const groups = Array.isArray(d.quotaGroups) ? d.quotaGroups : null;
      const hideUnavail = prefs.hideUnavailableQuota !== false;
      let hasReset = false;
      let groupSig = '';
      if (!d.cloudPaygo && groups) {
        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          groupSig += ';' + (g.displayName || '');
          const bs = g?.buckets;
          if (!Array.isArray(bs)) continue;
          for (let bi = 0; bi < bs.length; bi++) {
            const b = bs[bi];
            if (b.resetTime && (!hideUnavail || Number.isFinite(b.remainingFraction))) hasReset = true;
            groupSig += ',' + (b.window || '') + ':' + (b.remainingFraction ?? '') + ':' + (b.resetTime || '');
          }
        }
      }
      const minuteBucket = (!d.cloudPaygo && hasReset) ? Math.floor(now / 60000) : 0;
      const quotaSig = (d.cloudPaygo ? '1' : '0') + '|' + staleAt + '|' + pausedUntil + '|' + prefs.quotaIndicator + '|' + (prefs.resetFormat || 'compact') + '|' + (hideUnavail ? '1' : '0') + '|' + (Number(prefs.lowQuotaWarnPct) || 20) + '|' + minuteBucket + groupSig;
      if (quotaSig === sigs.quota) return;
      sigs.quota = quotaSig;

      if (pausedUntil) {
        const nextStale = '限流暫停 · 點擊重試';
        if (quotaStaleBadgeEl.textContent !== nextStale) quotaStaleBadgeEl.textContent = nextStale;
        const nextTitle = '額度查詢觸發 403/429 限流，已自動暫停輪詢至 ' + fmtTime.format(pausedUntil) + '（點擊可手動重試）';
        if (quotaStaleBadgeEl.title !== nextTitle) quotaStaleBadgeEl.title = nextTitle;
        if (quotaStaleBadgeEl.hidden) quotaStaleBadgeEl.hidden = false;
      } else if (staleAt) {
        const nextStale = '上次更新 ' + fmtTime.format(staleAt);
        if (quotaStaleBadgeEl.textContent !== nextStale) quotaStaleBadgeEl.textContent = nextStale;
        if (quotaStaleBadgeEl.title !== '點擊立即重試更新額度') quotaStaleBadgeEl.title = '點擊立即重試更新額度';
        if (quotaStaleBadgeEl.hidden) quotaStaleBadgeEl.hidden = false;
      } else if (!quotaStaleBadgeEl.hidden) {
        quotaStaleBadgeEl.hidden = true;
      }

      if (d.cloudPaygo) {
        if (quotaMinBadgeEl && !quotaMinBadgeEl.hidden) quotaMinBadgeEl.hidden = true;
        setHtml(quotaListEl, '<div class="usage-empty">目前為 Google Cloud 按量計費，無訂閱額度池。</div>');
        return;
      }
      if (!groups || !groups.length) {
        if (quotaMinBadgeEl && !quotaMinBadgeEl.hidden) quotaMinBadgeEl.hidden = true;
        setHtml(quotaListEl, '<div class="usage-empty">尚無額度資料。</div>');
        return;
      }
      let minPct = Infinity;
      let minLabel = '';
      let visibleFiniteCount = 0;
      const useBar = prefs.quotaIndicator === 'bar';
      let html = '';
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        const rawBuckets = g.buckets;
        if (!rawBuckets || !rawBuckets.length) continue;
        const sorted = rawBuckets.length === 2
          ? (cmpQuotaWindow(rawBuckets[0], rawBuckets[1]) > 0 ? [rawBuckets[1], rawBuckets[0]] : rawBuckets)
          : rawBuckets.length > 2 ? [...rawBuckets].sort(cmpQuotaWindow) : rawBuckets;
        const title = formatGroupTitle(g.displayName);
        let rows = '';
        for (let bi = 0; bi < sorted.length; bi++) {
          const b = sorted[bi];
          const hasFrac = Number.isFinite(b.remainingFraction);
          if (!hasFrac && hideUnavail) continue;
          const frac = hasFrac ? Math.max(0, Math.min(1, b.remainingFraction)) : 0;
          const pct = hasFrac ? Math.round(frac * 100) : null;
          const color = pct !== null ? quotaColor(pct) : 'var(--sb-muted)';
          const label = formatWindowLabel(b.window, b.displayName || '額度');
          if (pct !== null) { visibleFiniteCount++; if (pct < minPct) { minPct = pct; minLabel = title + ' ' + label; } }
          const resetMs = b.resetTime ? Date.parse(b.resetTime) : NaN;
          const resetShort = Number.isFinite(resetMs) ? formatReset(resetMs, now, prefs.resetFormat) : '—';
          const winDurMs = b.window === '5h' ? 5 * 3600_000 : b.window === 'weekly' ? 7 * 86400_000 : 0;
          const pacePct = (winDurMs > 0 && Number.isFinite(resetMs) && resetMs > now)
            ? Math.round(Math.max(0, Math.min(100, ((resetMs - now) / winDurMs) * 100)))
            : null;
          const paceTip = (pacePct !== null && pct !== null)
            ? (' · 勻速基準 ' + pacePct + '%（' + (Math.abs(pct - pacePct) <= 2 ? '節奏均衡' : pct > pacePct ? '剩餘充裕' : '消耗偏快') + '）')
            : '';
          const tip = (Number.isFinite(resetMs) ? '重置時間：' + fmtDateTime.format(resetMs) : '尚無重置時間') + paceTip;
          const paceHtml = (useBar && pacePct !== null && pacePct > 1 && pacePct < 99)
            ? '<i class="quota-pace-tick ' + ((pct ?? 0) >= pacePct ? 'is-behind' : 'is-ahead') + '" style="left:' + pacePct + '%"></i>'
            : '';
          const visual = useBar
            ? '<span class="quota-bar-track"><span class="quota-bar-fill" style="width:' + (pct ?? 0) + '%;background:' + color + '"></span>' + paceHtml + '</span>'
            : makeRingSvg(hasFrac ? frac : 0, color, 15);
          rows += '<div class="quota-bucket" title="' + escapeHtml(tip) + '">'
            + '<span class="quota-left">' + visual + '<span>' + escapeHtml(label) + '</span></span>'
            + '<span class="quota-right mono"><span class="quota-reset">' + escapeHtml(resetShort) + '</span><span class="quota-pct" style="color:' + color + '">' + (pct === null ? '--%' : pct + '%') + '</span></span>'
            + '</div>';
        }
        if (rows) html += '<div class="quota-group"><div class="quota-group-title">' + escapeHtml(title) + '</div>' + rows + '</div>';
      }
      if (quotaMinBadgeEl) {
        if (visibleFiniteCount >= 2 && Number.isFinite(minPct)) {
          const nextMinTxt = '最低 ' + minPct + '%';
          if (quotaMinBadgeEl.textContent !== nextMinTxt) quotaMinBadgeEl.textContent = nextMinTxt;
          const nextMinTitle = '目前最低額度：' + minLabel + '（' + minPct + '%）';
          if (quotaMinBadgeEl.title !== nextMinTitle) quotaMinBadgeEl.title = nextMinTitle;
          const nextMinCls = 'pill mono ' + (minPct <= 10 ? 'is-err' : minPct <= 25 ? 'is-warn' : 'is-ok');
          if (quotaMinBadgeEl.className !== nextMinCls) quotaMinBadgeEl.className = nextMinCls;
          if (quotaMinBadgeEl.hidden) quotaMinBadgeEl.hidden = false;
        } else if (!quotaMinBadgeEl.hidden) {
          quotaMinBadgeEl.hidden = true;
        }
      }
      setHtml(quotaListEl, html || '<div class="usage-empty">尚無可顯示的額度視窗。</div>');
    }

    function renderUsage(force = false) {
      if (activeTab !== 'stats') return;
      const needAct = prefs.showUsageActivity !== false && !cardUsageActEl?.classList.contains('is-collapsed');
      const needMod = prefs.showModelUsage !== false && !cardUsageModEl?.classList.contains('is-collapsed');
      if (!needAct && !needMod) return;
      const todayKey = usageUi.localDay();
      const dataKey = usageData ? lastUsageDataSig : 'loading';
      if (needAct) {
        const actSig = todayKey + '|' + activityMode + '|' + dataKey;
        if (force || actSig !== sigs.activity) {
          sigs.activity = actSig;
          setHtml(usageActBodyEl, usageUi.renderActivityHtml(usageData, activityMode, todayKey));
        }
      }
      if (needMod) {
        const showUnread = prefs.showUsageActivity === false;
        const modSig = todayKey + '|' + modelGran + '|' + modelPage + '|' + (showUnread ? 1 : 0) + '|' + dataKey;
        if (force || modSig !== sigs.model) {
          sigs.model = modSig;
          setHtml(usageModBodyEl, usageUi.renderModelUsageHtml(usageData, modelGran, modelPage, { showUnread, today: todayKey }));
        }
      }
    }

    function computeUsageSig(d, todayKey = usageUi.localDay(), totals = usageUi.usageTotals(d || {}, todayKey)) {
      const days = Array.isArray(d?.days) ? d.days : [];
      return todayKey + '|' + days.length + '|' + (days.at(-1)?.date || '') + '|' + totals.requests + '|' + totals.all + '|' + (d?.unread || 0);
    }

    async function refreshUsage(force = false) {
      if (panelLocked || document.hidden || usageRefreshing) return;
      if (prefs.showUsageActivity === false && prefs.showModelUsage === false) return;
      const actCollapsed = prefs.showUsageActivity === false || cardUsageActEl?.classList.contains('is-collapsed');
      const modCollapsed = prefs.showModelUsage === false || cardUsageModEl?.classList.contains('is-collapsed');
      if (!force && activeTab === 'settings') return;
      if (!force && activeTab === 'stats' && actCollapsed && modCollapsed && (prefs.catAutoChatter === false || prefs.showCatMascot === false)) return;
      const now = Date.now();
      if (usageRetryAfterMs - now > 5000) usageRetryAfterMs = 0;
      if (!force && (now < usageRetryAfterMs || (now >= lastUsageFetchMs && now - lastUsageFetchMs < (onBatteryPower ? 40000 : 20000)))) return;
      usageRefreshing = true;
      try {
        const res = await postApi('/api/usage', { conversationId: currentConversationId(), force }, 25000);
        const d = await res.json();
        lastUsageFetchMs = Date.now();
        usageRetryAfterMs = 0;
        if (panelLocked || (prefs.showUsageActivity === false && prefs.showModelUsage === false)) return;
        if (d?.enabled) {
          if (!d.days?.length) modelPage = 0;
          const todayKey = usageUi.localDay();
          const totals = usageUi.usageTotals(d, todayKey);
          const nextSig = computeUsageSig(d, todayKey, totals);
          const sigChanged = nextSig !== lastUsageDataSig;
          if (sigChanged || !usageData) usageData = d;
          if (sigChanged || !usageCatSummary) {
            lastUsageDataSig = nextSig;
            usageCatSummary = computeUsageCatSummary(d, todayKey, totals);
          }
          if (sigChanged) renderUsage(true);
          else if (force) renderUsage(false);
        }
      } catch {
        usageRetryAfterMs = Date.now() + 5000;
      } finally { usageRefreshing = false; }
    }

    function getTurnPhase(d) {
      const st = d?.turnMetrics?.state;
      if (st === 'queued') return 'queued';
      if (st === 'completed' || st === 'failed' || st === 'interrupted') return '';
      const q = d?.turnQueue;
      if (q?.hasStreamingPlanner) return 'streaming';
      if (q?.hasActiveTool) return 'running';
      if (q?.hasPendingPlanner) return 'thinking';
      if (q && !q.turnTerminal && q.waitingSinceMs > 0) return 'waiting';
      if (st === 'running' || q?.isActive) return 'running';
      return '';
    }
    const TURN_PHASE_LABEL = Object.freeze({ queued: '模型排隊中', thinking: '模型思考中', streaming: '模型輸出中', running: '模型幹活中', waiting: '等待下一輪回應中' });
    function isTurnActive(d) {
      return Boolean(getTurnPhase(d));
    }

    let onBatteryPower = false;
    if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
      navigator.getBattery().then(bat => {
        const syncBat = () => {
          const next = bat.charging === false && (bat.dischargingTime !== Infinity || bat.level < 0.55);
          if (next === onBatteryPower) return;
          onBatteryPower = next;
          if (next) document.body.dataset.batterySaver = '1';
          else delete document.body.dataset.batterySaver;
          if (activeTab === 'settings' || activeTab === 'cat') syncSettingsPanelDom();
          else settingsDomDirty = true;
          if (typeof syncCatChatterTimer === 'function') syncCatChatterTimer();
          scheduleNextPoll();
        };
        syncBat();
        bat.addEventListener?.('chargingchange', syncBat);
        bat.addEventListener?.('dischargingtimechange', syncBat);
        bat.addEventListener?.('levelchange', syncBat);
      }).catch(() => {});
    }

    function computeNextDelayMs() {
      const rawBase = Number(prefs.pollIntervalMs);
      const base = Number.isFinite(rawBase) && rawBase >= 500 ? Math.min(30000, rawBase) : 1500;
      if (refreshFailures > 0) return Math.min(15000, base * (1 + Math.min(refreshFailures, 5)));
      if (activeTab === 'settings') return Math.max(8000, base * 4);
      if (isTurnActive(lastData)) return onBatteryPower ? Math.round(base * 1.25) : base;
      const idle = activeTab === 'cat' ? Math.max(3000, base * 2) : Math.max(2500, base * 2);
      return onBatteryPower ? Math.round(idle * 1.5) : idle;
    }

    function stopPolling() {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    }

    const isSidebarCollapsed = () => (typeof window !== 'undefined' && window.innerWidth === 0 && window.innerHeight === 0);
    let wasCollapsed = false;
    let hiddenSinceMs = 0;
    const WAKE_FORCE_QUOTA_MS = 8_000;
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        const col = isSidebarCollapsed();
        if (col) { if (!wasCollapsed && !hiddenSinceMs) hiddenSinceMs = Date.now(); wasCollapsed = true; stopPolling(); if (typeof stopCatChatter === 'function') stopCatChatter(); return; }
        if (wasCollapsed && !document.hidden && !panelLocked) { const nowWake = Date.now(); const forceQ = hiddenSinceMs > 0 && (nowWake < hiddenSinceMs || nowWake - hiddenSinceMs >= WAKE_FORCE_QUOTA_MS); hiddenSinceMs = 0; wasCollapsed = false; void refresh(forceQ ? { forceQuota: true } : undefined); if (typeof syncCatChatterTimer === 'function') syncCatChatterTimer(); }
        else wasCollapsed = false;
      }, { passive: true });
    }

    function scheduleNextPoll() {
      stopPolling();
      if (panelLocked || document.hidden || isSidebarCollapsed()) { wasCollapsed = isSidebarCollapsed(); return; }
      pollTimer = setTimeout(() => { void refresh(); }, computeNextDelayMs());
    }

    async function refresh({ forceQuota = false, forceUsage = false } = {}) {
      if (panelLocked) return;
      if (refreshing) {
        if (forceQuota || forceUsage) queuedForceRefresh = true;
        return;
      }
      if ((document.hidden || isSidebarCollapsed()) && !forceQuota) { wasCollapsed = isSidebarCollapsed(); return; }
      refreshing = true;
      const convId = currentConversationId();
      if (convId !== conversationId) {
        conversationId = convId;
        conversationEpoch++;
        lastUsageFetchMs = 0;
        dismissedAlertSig = '';
        lastAlertCtxLevel = 0;
        lastAlertCacheState = 'fresh';
        invalidateRenderSigs();
      }
      const reqConvEpoch = conversationEpoch;
      const usageOn = prefs.showUsageActivity !== false || prefs.showModelUsage !== false;
      if (usageOn && (activeTab === 'stats' || (forceUsage && activeTab !== 'settings') || (activeTab === 'cat' && !usageCatSummary))) void refreshUsage(forceUsage);
      try {
        const res = await postApi('/api/context', { conversationId: convId, forceQuota }, 6000);
        const d = await res.json();
        if (reqConvEpoch !== conversationEpoch || panelLocked) return;
        if (d?.uiVersion && d.uiVersion !== PANEL_VERSION) {
          window.location.reload();
          return;
        }
        refreshFailures = 0;
        lastData = d;
        if (d?.petSupported === false && !petUiHidden) {
          petUiHidden = true;
          setElHidden(petResetBtn, true);
          setElHidden(petOptsGrpEl, true);
          setElHidden(petDndRowEl, true);
          setElHidden(petPillEl, true);
          setElHidden($('in-cat-desktop-pet')?.closest?.('.setting-row'), true);
          setElHidden($('in-cat-external-bridge')?.closest?.('.setting-row'), true);
        }
        if (statusDotEl) {
          const phase = getTurnPhase(d);
          const active = Boolean(phase);
          const staleQ = Boolean(d?.quotaStaleAt);
          const nextCls = 'status-dot' + (active ? ' is-active' : (staleQ ? ' is-warn' : ''));
          if (statusDotEl.className !== nextCls) statusDotEl.className = nextCls;
          lastSyncMs = Date.now();
          const stateText = active ? (ownGet(TURN_PHASE_LABEL, phase, '模型生成中') + (onBatteryPower ? '（電池省電輪詢）' : '（高速輪詢）')) : (staleQ ? '額度快取暫時過期（點擊重整同步）' : (onBatteryPower ? '已連線（電池省電模式）' : '已連線（閒置省電模式）'));
          const dotKey = stateText + '|' + Math.floor(lastSyncMs / 60000);
          if (dotKey !== lastDotState) {
            lastDotState = dotKey;
            lastDotText = stateText;
            statusDotEl.title = stateText + ' · 上次同步 ' + fmtTime.format(lastSyncMs);
            statusDotEl.setAttribute('aria-label', statusDotEl.title);
          }
        }
        if (!savingSettings && !pendingPatch && !pendingReset && d?.prefs) {
          const pv = Number(d.prefsVersion);
          if (!Number.isFinite(pv) || pv !== lastPrefsVersion) {
            const prevActivity = prefs.showUsageActivity !== false;
            const prevModel = prefs.showModelUsage !== false;
            if (Number.isFinite(pv)) lastPrefsVersion = pv;
            const changed = hasSettingDiff(d.prefs, true);
            if (changed) {
              prefs = { ...prefs, ...d.prefs };
              applyPrefsToDom();
              invalidateRenderSigs();
            }
            if (prefs.showUsageActivity === false && prefs.showModelUsage === false) {
              clearUsageState();
            }
            const activityTurnedOn = !prevActivity && prefs.showUsageActivity !== false;
            const modelTurnedOn = !prevModel && prefs.showModelUsage !== false;
            if (activityTurnedOn || modelTurnedOn) {
              lastUsageFetchMs = 0;
              usageRetryAfterMs = 0;
              renderUsage(true);
              if (activeTab === 'stats') void refreshUsage(true);
            }
          }
        }
        const syncNow = lastSyncMs || Date.now();
        checkQuotaRefill(d);
        checkCatTelemetryAlerts(d, syncNow);
        if (activeTab === 'stats') renderStats(d, syncNow);
        else if (activeTab === 'cat') renderCatMascot(d, syncNow);
      } catch {
        if (reqConvEpoch !== conversationEpoch || panelLocked) return;
        refreshFailures++;
        lastDotState = '';
        lastDotText = '';
        if (statusDotEl) { if (statusDotEl.className !== 'status-dot is-warn') statusDotEl.className = 'status-dot is-warn'; statusDotEl.title = '連線重試中（第 ' + refreshFailures + ' 次）'; }
        if (activeTab === 'stats') {
          if (lastData) renderStats(lastData);
          else if (refreshFailures >= 5 && sigs.health !== 'S2') {
            sigs.health = 'S2';
            healthTitleEl.textContent = HEALTH_TEXT.S2[0] + '（S2）';
            healthBodyEl.textContent = HEALTH_TEXT.S2[1];
            if (healthBoxEl.hidden) healthBoxEl.hidden = false;
          }
        }
      } finally {
        refreshing = false;
        if (panelLocked) {
          queuedForceRefresh = false;
        } else if (queuedForceRefresh) {
          queuedForceRefresh = false;
          void refresh({ forceQuota: true, forceUsage: true });
        } else {
          scheduleNextPoll();
        }
      }
    }

    let catPressed = false;
    let catLastDataTag = '';
    let auditionReleaseTimer = null;
    function disarmConfirmations() {
      for (const a of armedConfirmers) a.disarm();
      if (catPressed) {
        catPressed = false;
        catAvatarBtnEl?.classList.remove('is-pressed');
        catHubBtnEl?.classList.remove('is-pressed');
        const idleKey = catResolvedTheme + '-idle';
        const idleSrc = mascotAssets?.sprites?.[idleKey];
        const poseKey = catResolvedTheme + '-' + catResolvedPose;
        const poseSrc = mascotAssets?.sprites?.[poseKey] || idleSrc;
        const targetKey = mascotAssets?.sprites?.[poseKey] ? poseKey : idleKey;
        if (poseSrc) {
          if (catImgEl && !catStripActive && catImgEl.dataset.sprite !== targetKey) { catImgEl.dataset.sprite = targetKey; catImgEl.src = poseSrc; }
          if (catHubImgEl && !catStripActive && (catHubImgEl.dataset.sprite !== idleKey || catHubImgEl.dataset.sprite !== targetKey)) { catHubImgEl.dataset.sprite = targetKey; catHubImgEl.src = poseSrc; }
        }
        lastCatSig = '';
      }
      if (auditionReleaseTimer) { clearTimeout(auditionReleaseTimer); auditionReleaseTimer = null; }
      if (refreshSpinTimer) { clearTimeout(refreshSpinTimer); refreshSpinTimer = null; refreshBtn?.classList.remove('spinning'); }
      if (typeof clearJumpFlash === 'function') clearJumpFlash();
    }

    function switchTab(target) {
      if (target !== 'stats' && target !== 'cat' && target !== 'settings') return;
      if (target === activeTab) return;
      disarmConfirmations();
      activeTab = target;
      for (const b of tabBtns) {
        const isSel = b.dataset.tab === target;
        const nextSel = isSel ? 'true' : 'false';
        if (b.getAttribute('aria-selected') !== nextSel) b.setAttribute('aria-selected', nextSel);
        const nextIdx = isSel ? 0 : -1;
        if (b.tabIndex !== nextIdx) b.tabIndex = nextIdx;
      }
      setElHidden(viewStatsEl, target !== 'stats');
      setElHidden(viewCatEl, target !== 'cat');
      setElHidden(viewSettingsEl, target !== 'settings');
      if (window.scrollY) window.scrollTo(0, 0);
      if (target === 'stats') {
        if (lastData) renderStats(lastData);
        else if (prefs.showCatMascot !== false) renderCatMascot(null);
        renderUsage();
        void refresh();
      } else if (target === 'cat') {
        if (settingsDomDirty) syncSettingsPanelDom();
        if (catTabMetaDirty && mascotAssets) syncMascotThumbsAndMeta();
        if (!mascotAssets) void ensureMascotAssets();
        if (!usageCatSummary && (prefs.showUsageActivity !== false || prefs.showModelUsage !== false)) void refreshUsage(false);
        lastCatSig = '';
        renderCatMascot(lastData);
        scheduleNextPoll();
      } else {
        if (settingsDomDirty) syncSettingsPanelDom();
        else renderAppearancePreview();
        scheduleNextPoll();
      }
      if (typeof syncCatChatterTimer === 'function') syncCatChatterTimer();
    }

    for (let i = 0; i < tabBtns.length; i++) {
      const btn = tabBtns[i];
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
      btn.addEventListener('keydown', e => {
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (i + 1) % tabBtns.length;
        else if (e.key === 'ArrowLeft') nextIdx = (i + tabBtns.length - 1) % tabBtns.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabBtns.length - 1;
        if (nextIdx < 0) return;
        e.preventDefault();
        const next = tabBtns[nextIdx];
        switchTab(next.dataset.tab);
        next.focus();
      });
    }

    let refreshSpinTimer = null;
    let manualRefreshing = false;
    async function triggerManualRefresh() {
      if (panelLocked || manualRefreshing) return;
      manualRefreshing = true;
      const btn = refreshBtn;
      clearTimeout(refreshSpinTimer);
      btn.classList.add('spinning');
      try {
        dismissedAlertSig = '';
        invalidateRenderSigs();
        await refresh({ forceQuota: true, forceUsage: true });
      } finally {
        manualRefreshing = false;
        refreshSpinTimer = setTimeout(() => { refreshSpinTimer = null; btn?.classList.remove('spinning'); }, 350);
      }
    }
    statusDotEl?.addEventListener('pointerenter', () => { if (lastSyncMs && lastDotText) statusDotEl.title = lastDotText + ' · 上次同步 ' + fmtTime.format(lastSyncMs); });
    refreshBtn?.addEventListener('click', () => { void triggerManualRefresh(); });
    quotaStaleBadgeEl.addEventListener('click', () => { void triggerManualRefresh(); });

    $('btn-dismiss-alert').addEventListener('click', () => { dismissedAlertSig = currentAlertDismissKey || sigs.alert; alertBoxEl.hidden = true; });
    copyDiagBtn.addEventListener('click', async () => {
      if (copyDiagBtn.disabled) return;
      const text = alertDiagEl.textContent || '';
      if (!text) return;
      copyDiagBtn.disabled = true;
      try {
        const ok = await copyText(text);
        flashButtonText(copyDiagBtn, ok ? '已複製' : '複製失敗', '複製錯誤');
      } catch {
        flashButtonText(copyDiagBtn, '複製失敗', '複製錯誤');
      } finally {
        copyDiagBtn.disabled = false;
      }
    });

    for (const btn of $$('[data-preset]')) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.preset;
        const preset = Object.hasOwn(PRESETS, key) ? PRESETS[key] : null;
        if (!preset) return;
        const label = key === 'full' ? '完整監控' : key === 'minimal' ? '極簡省電' : '掛件專注';
        if (matchesPreset(key)) { showSaveToast('目前已是' + label); return; }
        const patch = (key === 'petFocus' && prefs.catDesktopExternalBridge === true && prefs.catDesktopPet === false)
          ? { ...preset, catDesktopPet: false }
          : preset;
        enqueueSettingPatch(patch);
        showSaveToast('已切換至' + label);
      });
    }

    for (const btn of actModeBtns) {
      const initAct = btn.dataset.activityMode === activityMode;
      btn.classList.toggle('active', initAct);
      btn.setAttribute('aria-pressed', String(initAct));
      btn.addEventListener('click', () => {
        if (btn.dataset.activityMode === activityMode) return;
        activityMode = btn.dataset.activityMode;
        storeSet('agy_sidebar_activity_mode', activityMode);
        for (const b of actModeBtns) {
          const isSel = b === btn;
          b.classList.toggle('active', isSel);
          b.setAttribute('aria-pressed', String(isSel));
        }
        renderUsage(false);
      });
    }

    for (const btn of modGranBtns) {
      const initGran = btn.dataset.modelGran === modelGran;
      btn.classList.toggle('active', initGran);
      btn.setAttribute('aria-pressed', String(initGran));
      btn.addEventListener('click', () => {
        if (btn.dataset.modelGran === modelGran && modelPage === 0) return;
        modelGran = btn.dataset.modelGran;
        modelPage = 0;
        storeSet('agy_sidebar_model_gran', modelGran);
        for (const b of modGranBtns) {
          const isSel = b === btn;
          b.classList.toggle('active', isSel);
          b.setAttribute('aria-pressed', String(isSel));
        }
        renderUsage(false);
      });
    }

    $('usage-model-body').addEventListener('click', e => {
      const btn = e.target.closest('[data-usage-shift]');
      if (!btn || btn.disabled) return;
      const delta = Number(btn.dataset.usageShift);
      if (delta < 0) modelPage++;
      else if (delta > 0 && modelPage > 0) modelPage--;
      else return;
      renderUsage(false);
    });

    const CTRL_WS_RE = /[\\r\\n\\t]+/g;
    const cleanUserCall = v => String(v ?? '').replace(CTRL_WS_RE, ' ').trim().slice(0, 16);
    function commitNumberInput(el) {
      const trimmed = String(el.value ?? '').trim();
      const raw = trimmed === '' ? NaN : Math.round(Number(trimmed));
      if (!Number.isFinite(raw)) { el.value = String(prefs[el.name]); return; }
      const min = el.min !== '' ? Number(el.min) : -Infinity;
      const max = el.max !== '' ? Number(el.max) : Infinity;
      const clamped = Math.max(Number.isFinite(min) ? min : -Infinity, Math.min(Number.isFinite(max) ? max : Infinity, raw));
      el.value = String(clamped);
      if (clamped === prefs[el.name]) return;
      const patch = { [el.name]: clamped };
      if (el.name === 'cacheWarnMin' && clamped >= (Number(prefs.cacheColdMin) || 4)) patch.cacheColdMin = Math.min(999, clamped + 1);
      else if (el.name === 'cacheColdMin' && clamped <= (Number(prefs.cacheWarnMin) || 3)) patch.cacheWarnMin = Math.max(1, clamped - 1);
      else if (el.name === 'contextWarnPct' && clamped >= (Number(prefs.contextCritPct) || 90)) patch.contextCritPct = Math.min(99, clamped + 1);
      else if (el.name === 'contextCritPct' && clamped <= (Number(prefs.contextWarnPct) || 75)) patch.contextWarnPct = Math.max(30, clamped - 1);
      enqueueSettingPatch(patch);
    }

    for (const el of settingInputs) {
      el.addEventListener('change', () => {
        if (el.type === 'checkbox') enqueueSettingPatch({ [el.name]: el.checked });
        else if (el.type === 'number') commitNumberInput(el);
        else if (el.type === 'text') {
          const v = cleanUserCall(el.value) || DEFAULT_SETTINGS[el.name] || '';
          el.value = v;
          if (v === prefs[el.name]) return;
          enqueueSettingPatch({ [el.name]: v });
          if (el.name === 'catUserCall') {
            showCatToast('貓貓現在會叫你「' + v + '」囉喵！');
            speakCat(applySoulVoice('好耶！以後我就叫你「{{user}}」囉喵～'), { tag: '稱呼已更新', ms: 4500, sound: true });
          }
        }
      });
      if (el.type === 'text') {
        el.title = '雙擊還原預設稱呼（' + (DEFAULT_SETTINGS[el.name] || '主人') + '）';
        el.addEventListener('keydown', e => {
          if (e.isComposing) return;
          if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
          else if (e.key === 'Escape') { e.preventDefault(); el.value = String(prefs[el.name] || ''); el.blur(); }
        });
        el.addEventListener('dblclick', () => {
          const defVal = DEFAULT_SETTINGS[el.name];
          if (typeof defVal === 'string' && prefs[el.name] !== defVal) {
            el.value = defVal;
            enqueueSettingPatch({ [el.name]: defVal });
            showCatToast('已還原預設稱呼「' + defVal + '」喵');
            if (el.name === 'catUserCall') {
              speakCat(applySoulVoice('好耶！恢復叫你「{{user}}」囉喵～'), { tag: '稱呼已還原', ms: 4000, sound: true });
            }
          }
        });
      }
      if (el.type === 'number') {
        el.title = '雙擊還原預設值（' + DEFAULT_SETTINGS[el.name] + '）';
        el.addEventListener('keydown', e => {
          if (e.isComposing) return;
          if (e.key === 'Enter') { e.preventDefault(); commitNumberInput(el); el.blur(); }
          else if (e.key === 'Escape') { e.preventDefault(); el.value = String(prefs[el.name]); el.blur(); }
        });
        el.addEventListener('dblclick', () => {
          const defVal = DEFAULT_SETTINGS[el.name];
          if (typeof defVal === 'number' && prefs[el.name] !== defVal) {
            el.value = String(defVal);
            commitNumberInput(el);
            showSaveToast('已還原預設閾值');
          }
        });
      }
    }

    for (const item of settingSegItems) {
      for (const btn of item.btns) {
        btn.addEventListener('click', () => {
          if (panelLocked) return;
          const val = item.isNum ? Number(btn.dataset.segVal) : btn.dataset.segVal;
          const changed = prefs[item.key] !== val;
          if (changed) enqueueSettingPatch({ [item.key]: val });
          if (item.key === 'catMascotTheme') {
            triggerCatBounce();
            playCatSound('tap');
          } else if (item.key === 'catSoulPersona' && Object.hasOwn(CAT_SOUL_GREET, val)) {
            speakCat(formatCatLine(CAT_SOUL_GREET[val]), { mode: 'quote', ms: 6000, sound: true });
          } else if (item.key === 'catSoundPreset') {
            syncMascotThumbsAndMeta();
            triggerCatBounce();
            playCatSound('tap');
          }
        });
      }
    }

    resetBtn?.addEventListener('click', () => {
      if (panelLocked) return;
      if (!hasSettingDiff(DEFAULT_SETTINGS)) {
        showSaveToast('目前已經是預設值');
        return;
      }
      if (!resetSettingsArmer.isArmed()) { resetSettingsArmer.arm(); return; }
      resetSettingsArmer.disarm();
      settingsEpoch++;
      pendingPatch = null;
      pendingReset = true;
      setImportBoxOpen(false);
      prefs = { ...DEFAULT_SETTINGS };
      lastCatSig = '';
      lastAlertCtxLevel = 0;
      lastAlertCacheState = 'fresh';
      applyPrefsToDom();
      invalidateRenderSigs();
      if (activeTab === 'stats') {
        if (lastData) renderStats(lastData);
        renderUsage(true);
      }
      void flushSettingsQueue();
    });

    const skinFileIn = $('in-cat-skin-file');
    const customThemeBtn = $('cat-theme-custom-btn');
    const syncCustomSkinThumb = () => {
      const thumb = $('cat-thumb-custom');
      const icon = $('cat-custom-icon');
      const src = mascotAssets?.sprites?.['custom-idle'] || '';
      if (thumb) { thumb.hidden = !src; if (src) thumb.src = src; else thumb.removeAttribute('src'); }
      if (icon) icon.hidden = Boolean(src);
      if (customThemeBtn) customThemeBtn.title = src ? '左鍵套用／右鍵更換皮膚／Shift+右鍵清除' : '點擊匯入透明 PNG 角色皮膚（自動裁切透明邊界）';
    };
    customThemeBtn?.addEventListener('click', (e) => {
      if (!mascotAssets?.sprites?.['custom-idle']) {
        e.stopImmediatePropagation();
        skinFileIn?.click();
      }
    }, true);
    let skinBusy = false;
    customThemeBtn?.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      if (skinBusy) return;
      if (e.shiftKey && mascotAssets?.sprites?.['custom-idle']) {
        skinBusy = true;
        try {
          const res = await postJson('/api/mascot/skin', { dataUri: '' }, 8000);
          if (res?.ok) {
            mascotAssets = res;
            syncCustomSkinThumb();
            if (prefs.catMascotTheme === 'custom') enqueueSettingPatch({ catMascotTheme: 'auto' });
            lastCatSig = '';
            renderCatMascot(lastData);
            speakCat(applySoulVoice('已清除自訂皮膚並恢復預設換裝喵～'), { tag: '自訂皮膚', mode: 'quote', ms: 3200, sound: true });
          }
        } catch {}
        finally { skinBusy = false; }
        return;
      }
      skinFileIn?.click();
    });
    skinFileIn?.addEventListener('change', async () => {
      const file = skinFileIn.files?.[0];
      skinFileIn.value = '';
      if (!file || skinBusy) return;
      if (file.size > 8 * 1024 * 1024) {
        speakCat('原始圖片超過 8 MB，請先縮小後再匯入喵！', { tag: '匯入失敗', mode: 'data', ms: 4000, sound: false });
        return;
      }
      skinBusy = true;
      let c0 = null, c1 = null;
      try {
        const bmp = await createImageBitmap(file);
        c0 = document.createElement('canvas');
        const g0 = c0.getContext('2d');
        try {
          const preSc = Math.min(1024 / bmp.width, 1024 / bmp.height, 1);
          c0.width = Math.max(1, Math.round(bmp.width * preSc));
          c0.height = Math.max(1, Math.round(bmp.height * preSc));
          g0.drawImage(bmp, 0, 0, c0.width, c0.height);
        } finally {
          bmp.close?.();
        }
        const imgd = g0.getImageData(0, 0, c0.width, c0.height).data;
        let x0 = c0.width, y0 = c0.height, x1 = 0, y1 = 0;
        for (let y = 0; y < c0.height; y++) {
          for (let x = 0; x < c0.width; x++) {
            if (imgd[(y * c0.width + x) * 4 + 3] > 8) {
              if (x < x0) x0 = x; if (y < y0) y0 = y;
              if (x > x1) x1 = x; if (y > y1) y1 = y;
            }
          }
        }
        if (x1 < x0 || y1 < y0) { x0 = 0; y0 = 0; x1 = c0.width - 1; y1 = c0.height - 1; }
        const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
        const sc = Math.min(220 / cw, 220 / ch, 1);
        c1 = document.createElement('canvas');
        c1.width = Math.max(1, Math.round(cw * sc));
        c1.height = Math.max(1, Math.round(ch * sc));
        c1.getContext('2d').drawImage(c0, x0, y0, cw, ch, 0, 0, c1.width, c1.height);
        const dataUri = c1.toDataURL('image/png');
        c0.width = c0.height = 0;
        c1.width = c1.height = 0;
        const res = await postJson('/api/mascot/skin', { dataUri }, 12000);
        if (res?.ok && res.sprites) {
          mascotAssets = res;
          syncCustomSkinThumb();
          enqueueSettingPatch({ catMascotTheme: 'custom' });
          lastCatSig = '';
          renderCatMascot(lastData);
          speakCat(applySoulVoice('自訂透明 PNG 皮膚套用成功，已同步至桌面掛件喵！'), { tag: '自訂皮膚', mode: 'quote', ms: 3500, sound: true });
        } else if (res?.error) {
          speakCat(res.error, { tag: '匯入失敗', mode: 'data', ms: 4000, sound: false });
        }
      } catch {
        speakCat('圖片解碼或上傳失敗，請確認為有效 PNG 圖片喵！', { tag: '匯入失敗', mode: 'data', ms: 4000, sound: false });
      } finally {
        if (c0) c0.width = c0.height = 0;
        if (c1) c1.width = c1.height = 0;
        skinBusy = false;
      }
    });
    const copySummaryBtn = $('btn-copy-summary');
    const exportMdBtn = $('btn-export-md');
    const copyRehydrateBtn = $('btn-copy-rehydrate');
    exportMdBtn?.addEventListener('click', async () => {
      if (exportMdBtn.disabled) return;
      exportMdBtn.disabled = true;
      try {
        const res = await postJson('/api/export-markdown', { conversationId: currentConversationId() }, 8000);
        if (res?.ok && res.markdown) {
          const ok = await copyText(res.markdown);
          flashButtonText(exportMdBtn, ok ? '已複製' : '複製失敗', '匯出MD');
        } else {
          flashButtonText(exportMdBtn, '無資料', '匯出MD');
        }
      } catch {
        flashButtonText(exportMdBtn, '失敗', '匯出MD');
      } finally {
        exportMdBtn.disabled = false;
      }
    });
    copyRehydrateBtn?.addEventListener('click', async () => {
      if (copyRehydrateBtn.disabled) return;
      copyRehydrateBtn.disabled = true;
      const d = lastData || {};
      const maxCtx = d.maxContextTokens || d.contextLimit || 0;
      const pct = maxCtx > 0 ? Math.max(0, Math.min(100, Math.round(((d.contextTokens || 0) / maxCtx) * 100))) : 0;
      const compStr = (Number(d.compactionCount) || 0) > 0 ? ('（已壓縮 ' + d.compactionCount + ' 次）') : '';
      const cid = currentConversationId();
      const cachePct = (d.contextTokens > 0 && d.cachedIn > 0) ? Math.min(100, Math.round((d.cachedIn / d.contextTokens) * 100)) : null;
      const lines = [
        '請根據我們目前的進度無縫接續開發（壓縮後上下文恢復）：',
        ...(cid ? ['- 對話 ID：' + cid] : []),
        '- 當前模型：' + (d.modelName || d.subagent?.model || '未鎖定'),
        '- 當前上下文占用：' + (d.contextTokens ?? 0) + ' / ' + maxCtx + ' (' + pct + '%)' + compStr,
        ...(cachePct !== null ? ['- 快取命中率：' + cachePct + '%'] : []),
        '- 請先簡述已完成的修改檔案、測試狀態與尚未完成項目，再直接繼續執行下一步，勿重複重做已完成步驟。',
      ];
      const prompt = lines.join('\\n');
      try {
        const ok = await copyText(prompt);
        flashButtonText(copyRehydrateBtn, ok ? '已複製' : '複製失敗', '恢復詞');
      } catch {
        flashButtonText(copyRehydrateBtn, '失敗', '恢復詞');
      } finally {
        copyRehydrateBtn.disabled = false;
      }
    });
    copySummaryBtn.addEventListener('click', async () => {
      const btn = copySummaryBtn;
      if (btn.disabled) return;
      if (!lastData) { flashButtonText(btn, '尚無資料', '複製'); return; }
      btn.disabled = true;
      try {
      const d = lastData;
      const lines = ['【哈基米摘要】'];
      if (prefs.showRequestErrors !== false && d.requestError?.kind && Object.hasOwn(ERROR_LABELS, d.requestError.kind)) {
        const rSec = typeof d.requestError.retryAfterSec === 'number' && d.requestError.retryAfterSec > 0 ? ('（建議 ' + d.requestError.retryAfterSec + ' 秒後重試）') : '';
        lines.push('異常：' + ERROR_LABELS[d.requestError.kind][0] + rSec);
      }
      lines.push('模型：' + (d.modelName || d.subagent?.model || '未知'));
      const compNote = (Number(d.compactionCount) || 0) > 0 ? (' · 壓縮 ' + d.compactionCount + ' 次') : '';
      lines.push('上下文：' + ctxPctEl.textContent + '（' + ctxFracEl.textContent + compNote + '）');
      const ct = d.conversationTotals;
      if (ct && ct.requests > 0) {
        const cIn = (ct.cachedRead || 0) + (ct.uncachedRead || 0);
        const cHit = cIn > 0 ? ('，快取 ' + Math.max(0, Math.min(100, Math.round((ct.cachedRead / cIn) * 100))) + '%') : '';
        lines.push('對話累計（' + ct.requests + ' 次請求）：讀取 ' + formatTokens(ct.read) + cHit + ' · 輸出 ' + formatTokens(ct.write) + (ct.thinking > 0 ? (' · 思考 ' + formatTokens(ct.thinking)) : ''));
      }
      lines.push('快取命中率：' + cachePctEl.textContent);
      const reqT = reqTimingEl.textContent;
      const reqS = reqSpeedEl.textContent;
      if (prefs.showRequestMetrics !== false && (reqT !== '—' || reqS !== '—')) {
        const cs = d.conversationSpeed;
        const stdS = (Number.isFinite(cs?.tpsStdDev) && cs.tpsStdDev >= 0.05) ? (' ± ' + cs.tpsStdDev.toFixed(1)) : '';
        const avgS = (Number.isFinite(cs?.avgTps) && cs.avgTps > 0 && cs.measuredRequests >= 2) ? ('（對話均速 ' + cs.avgTps.toFixed(1) + stdS + ' tok/s）') : '';
        lines.push('最近請求：' + reqT + ' · ' + reqS + avgS);
      }
      if (prefs.showTurnMetrics !== false && d.turnMetrics && turnElapsedEl.textContent !== '—') {
        const tp = getTurnPhase(d);
        const tTag = tp ? ('（' + ownGet(TURN_PHASE_LABEL, tp, '進行中') + '）') : (d.turnMetrics.state === 'failed' ? '（失敗）' : d.turnMetrics.state === 'interrupted' ? '（已中斷）' : '');
        lines.push('本輪' + tTag + '：' + turnElapsedEl.textContent + ' · ' + turnReqsEl.textContent + ' 次請求');
      }
      if (d.cloudPaygo) {
        lines.push('額度：按量計費');
      } else if (Array.isArray(d.quotaGroups) && d.quotaGroups.length) {
        const qParts = [];
        for (let gi = 0; gi < d.quotaGroups.length; gi++) {
          const g = d.quotaGroups[gi];
          let minFrac = Infinity;
          const bs = g.buckets;
          if (!bs) continue;
          for (let bi = 0; bi < bs.length; bi++) {
            const rf = bs[bi]?.remaining?.case === 'remainingFraction' ? bs[bi].remaining.value : bs[bi]?.remainingFraction;
            if (Number.isFinite(rf) && rf < minFrac) minFrac = rf;
          }
          if (Number.isFinite(minFrac)) qParts.push(formatGroupTitle(g.displayName) + ' ' + Math.round(Math.max(0, Math.min(1, minFrac)) * 100) + '%');
        }
        if (qParts.length) lines.push('額度：' + qParts.join(' / ') + (d.quotaStaleAt ? '（快取暫時過期）' : ''));
      }
      if (prefs.showGoogleFlow !== false && d.googleFlow && !isFlowUninitialized(d.googleFlow)) {
        const gf = d.googleFlow;
        const gfCred = Number.isFinite(gf.credits) ? (gf.credits + ' 積分') : '積分未知';
        const gfAct = (gf.runningJobs || 0) + (gf.queuedJobs || 0);
        const gfPct = Math.max(0, Math.min(100, Math.round(Number(gf.activeJob?.percent) || 0)));
        const gfProg = gf.runningJobs > 0 && gf.activeJob ? (' · 生成中 ' + (gf.activeJob.model ? gf.activeJob.model + ' ' : '') + gfPct + '%') : '';
        const gfErr = gf.lastError ? (' · 異常：' + gf.lastError) : '';
        lines.push('Google Flow：' + gfCred + '（進行中 ' + gfAct + ' / 完成 ' + (gf.completedJobs || 0) + '）' + gfProg + gfErr);
      }
      if (usageCatSummary?.todayTok > 0) lines.push('今日用量：' + formatTokens(usageCatSummary.todayTok) + ' tokens（' + usageCatSummary.todayReqs + ' 次請求）');
      if (usageCatSummary?.avgCacheHitPct !== null && usageCatSummary?.avgCacheHitPct !== undefined) lines.push('平均快取命中率：' + usageCatSummary.avgCacheHitPct + '%');
      if (usageCatSummary?.topModel) lines.push('主力模型：' + usageCatSummary.topModel + '（' + usageCatSummary.topModelPct + '%）');
      const ok = await copyText(lines.join('\\n'));
      flashButtonText(btn, ok ? '已複製' : '失敗', '複製');
      } catch {
        flashButtonText(btn, '失敗', '複製');
      } finally {
        btn.disabled = false;
      }
    });

    const exportSettingsBtn = $('btn-export-settings');
    exportSettingsBtn.addEventListener('click', async () => {
      const btn = exportSettingsBtn;
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        if (!mascotAssets) await ensureMascotAssets();
        const payload = { type: 'agy-sidebar-backup', version: 2, pluginVersion: '${safeVersion}', exportedAt: new Date().toISOString(), settings: prefs, ...(catQuotes.length ? { quotes: catQuotes } : {}), petCount: catPetCount };
        const ok = await copyText(JSON.stringify(payload, null, 2));
        flashButtonText(btn, ok ? '已複製備份' : '複製失敗', '完整備份');
        showSaveToast(ok ? ('已複製完整備份（含 ' + catQuotes.length + ' 句語錄）') : '複製失敗', !ok);
      } catch {
        flashButtonText(btn, '複製失敗', '完整備份');
        showSaveToast('複製失敗', true);
      } finally {
        btn.disabled = false;
      }
    });
    const exportCatQuotesBtn = $('btn-export-cat-quotes');
    exportCatQuotesBtn?.addEventListener('click', async () => {
      const btn = exportCatQuotesBtn;
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        if (!mascotAssets) await ensureMascotAssets();
        const payload = { type: 'agy-sidebar-cat-quotes', version: 1, quotes: catQuotes };
        const ok = await copyText(JSON.stringify(payload, null, 2));
        flashButtonText(btn, ok ? ('已複製 ' + catQuotes.length + ' 句') : '複製失敗', '僅備份語錄');
        showSaveToast(ok ? ('已複製貓貓語錄（' + catQuotes.length + ' 句）') : '複製失敗', !ok);
      } catch {
        flashButtonText(btn, '複製失敗', '僅備份語錄');
        showSaveToast('複製失敗', true);
      } finally {
        btn.disabled = false;
      }
    });

    const importBoxEl = $('import-box'), importToggleBtn = $('btn-toggle-import'), importTextareaEl = $('import-textarea'), applyImportBtn = $('btn-apply-import');
    function setImportBoxOpen(open) {
      if (!importBoxEl) return;
      importBoxEl.hidden = !open;
      if (importToggleBtn) {
        importToggleBtn.classList.toggle('btn-accent', open);
        importToggleBtn.setAttribute('aria-expanded', String(open));
      }
      if (open) { importTextareaEl.value = ''; importTextareaEl.focus(); }
      else if (document.activeElement && importBoxEl.contains(document.activeElement)) { importToggleBtn?.focus(); }
    }
    importToggleBtn.addEventListener('click', () => setImportBoxOpen(importBoxEl.hidden));
    $('btn-cancel-import').addEventListener('click', () => setImportBoxOpen(false));
    importBoxEl.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); setImportBoxOpen(false); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); applyImportBtn.click(); }
    });
    badgeModelEl.addEventListener('click', async () => {
      const name = lastData?.modelName || lastData?.subagent?.model || '';
      if (!name) return;
      try {
        const ok = await copyText(name);
        flashButtonText(badgeModelEl, ok ? '已複製模型' : '複製失敗', () => lastData?.modelName || lastData?.subagent?.model || name);
      } catch {
        flashButtonText(badgeModelEl, '複製失敗', () => lastData?.modelName || lastData?.subagent?.model || name);
      }
    });
    const IMPORT_META_KEYS = new Set(['type', 'version', 'pluginVersion', 'exportedAt', 'quotes', 'petCount']);
    applyImportBtn.addEventListener('click', async () => {
      const btn = applyImportBtn;
      if (panelLocked || btn.disabled) return;
      const rawImport = importTextareaEl.value.trim();
      if (!rawImport) {
        showSaveToast('請先貼上備份 JSON 內容', true);
        importTextareaEl.focus();
        return;
      }
      if (rawImport.length > 262144) {
        showSaveToast('備份內容過大（上限 256 KB）', true);
        return;
      }
      let parsed;
      try {
        const cleanImport = rawImport.replace(/^[\\uFEFF\\u200B]+|[\\uFEFF\\u200B]+$/g, '').replace(/^\\x60{3}(?:json)?\\s*\\n?|\\n?\\s*\\x60{3}$/gi, '').trim();
        parsed = JSON.parse(cleanImport);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
      } catch {
        showSaveToast('JSON 格式無效', true);
        return;
      }
      const hasValidPetCount = Number.isInteger(parsed.petCount) && parsed.petCount >= 0;
      const nextPetCount = hasValidPetCount ? Math.min(999999, parsed.petCount) : catPetCount;
      const importedPetCount = hasValidPetCount && nextPetCount !== catPetCount;
      let importedQuotes = 0;
      let quoteNetErr = false;
      if (Array.isArray(parsed.quotes) && parsed.quotes.length) {
        btn.disabled = true;
        btn.textContent = '還原中…';
        try {
          const qRes = await postApi('/api/mascot/quotes/save', { quotes: parsed.quotes }, 6000);
          if (panelLocked) return;
          const qData = await qRes.json();
          if (panelLocked) return;
          if (qData?.ok && Array.isArray(qData.quotes)) {
            catQuotes = qData.quotes;
            importedQuotes = catQuotes.length;
            syncMascotThumbsAndMeta();
          } else if (parsed.type === 'agy-sidebar-cat-quotes') {
            showSaveToast(qData?.error || '語錄匯入失敗', true);
            return;
          }
        } catch {
          quoteNetErr = true;
          if (parsed.type === 'agy-sidebar-cat-quotes') {
            showSaveToast('語錄匯入失敗（網路或後端異常）', true);
            return;
          }
        } finally {
          btn.disabled = false;
          btn.textContent = '套用匯入';
        }
        if (parsed.type === 'agy-sidebar-cat-quotes') {
          importTextareaEl.value = '';
          setImportBoxOpen(false);
          showSaveToast('已匯入 ' + importedQuotes + ' 句貓貓語錄喵');
          return;
        }
      }
      const isWrappedSettings = Boolean(parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings));
      const srcObj = isWrappedSettings ? parsed.settings : parsed;
      const cleanPatch = Object.create(null);
      let hasSettings = false;
      let hasDiff = false;
      let skippedKeys = 0;
      for (const k in srcObj) {
        if (!Object.hasOwn(srcObj, k)) continue;
        if (!Object.hasOwn(DEFAULT_SETTINGS, k)) {
          if (isWrappedSettings || !IMPORT_META_KEYS.has(k)) skippedKeys++;
          continue;
        }
        let v = srcObj[k];
        let ok = false;
        if (k === 'catUserCall') {
          if (typeof v === 'string') { v = cleanUserCall(v); ok = v.length > 0; }
        } else if (Object.hasOwn(SETTING_CHOICES, k)) {
          ok = SETTING_CHOICES[k].includes(v);
        } else if (Object.hasOwn(SETTING_RANGES, k)) {
          ok = typeof v === 'number' && Number.isInteger(v) && v >= SETTING_RANGES[k][0] && v <= SETTING_RANGES[k][1];
        }
        if (!ok) { skippedKeys++; continue; }
        cleanPatch[k] = v;
        hasSettings = true;
        if (prefs[k] !== v) hasDiff = true;
      }
      if (cleanPatch.catMascotTheme === 'custom' && !mascotAssets?.sprites?.['custom-idle']) {
        cleanPatch.catMascotTheme = 'auto';
        if (prefs.catMascotTheme !== 'auto') hasDiff = true;
      }
      if ('cacheWarnMin' in cleanPatch || 'cacheColdMin' in cleanPatch) {
        const effW = 'cacheWarnMin' in cleanPatch ? cleanPatch.cacheWarnMin : (Number(prefs.cacheWarnMin) || 3);
        const effC = 'cacheColdMin' in cleanPatch ? cleanPatch.cacheColdMin : (Number(prefs.cacheColdMin) || 4);
        if (effC <= effW) {
          if (effW < 999) cleanPatch.cacheColdMin = effW + 1;
          else cleanPatch.cacheWarnMin = effC - 1;
          if (prefs.cacheColdMin !== cleanPatch.cacheColdMin || prefs.cacheWarnMin !== cleanPatch.cacheWarnMin) hasDiff = true;
        }
      }
      if ('contextWarnPct' in cleanPatch || 'contextCritPct' in cleanPatch) {
        const effCw = 'contextWarnPct' in cleanPatch ? cleanPatch.contextWarnPct : (Number(prefs.contextWarnPct) || 75);
        const effCc = 'contextCritPct' in cleanPatch ? cleanPatch.contextCritPct : (Number(prefs.contextCritPct) || 90);
        if (effCc <= effCw) {
          if (effCw < 99) cleanPatch.contextCritPct = effCw + 1;
          else cleanPatch.contextWarnPct = effCc - 1;
          if (prefs.contextCritPct !== cleanPatch.contextCritPct || prefs.contextWarnPct !== cleanPatch.contextWarnPct) hasDiff = true;
        }
      }
      if (!hasSettings && !importedQuotes && !importedPetCount) {
        showSaveToast(quoteNetErr ? '語錄匯入失敗（網路或後端異常）' : '未包含有效設定或語錄欄位', true);
        return;
      }
      if (importedPetCount) {
        catPetCount = nextPetCount;
        storeSet('agy-sidebar-pet-count', String(catPetCount));
        syncCatBondTitles();
        void postApi('/api/mascot/bond', { petCount: catPetCount }, 3000).catch(() => {});
      }
      if (hasDiff) enqueueSettingPatch(cleanPatch);
      importTextareaEl.value = '';
      setImportBoxOpen(false);
      const quoteFailed = Array.isArray(parsed.quotes) && parsed.quotes.length > 0 && !importedQuotes;
      if (hasDiff && importedQuotes) showSaveToast('已匯入設定與 ' + importedQuotes + ' 句語錄喵');
      else if (importedQuotes) showSaveToast('已匯入 ' + importedQuotes + ' 句貓貓語錄喵');
      else if (hasDiff && quoteFailed) showSaveToast(quoteNetErr ? '已套用設定（語錄匯入連線失敗）' : '已套用設定（語錄無效未匯入）');
      else if (importedPetCount && !hasDiff) showSaveToast('已匯入貓貓羈絆進度喵');
      else showSaveToast(hasDiff ? ('已套用匯入設定' + (skippedKeys > 0 ? '（略過 ' + skippedKeys + ' 項無效欄位）' : '')) : '設定與目前相同');
    });

    for (const btn of $$('[data-collapse-btn]')) {
      const key = btn.dataset.collapseBtn;
      const card = document.querySelector('[data-collapsible="' + key + '"]');
      const storageKey = 'agy_sidebar_collapse_' + key;
      if (storeGet(storageKey) === '1') {
        card?.classList.add('is-collapsed');
        btn.setAttribute('aria-expanded', 'false');
        btn.title = '展開卡片';
      } else {
        btn.title = '折疊卡片';
      }
      btn.addEventListener('click', () => {
        if (!card) return;
        const collapsed = card.classList.toggle('is-collapsed');
        btn.setAttribute('aria-expanded', String(!collapsed));
        btn.title = collapsed ? '展開卡片' : '折疊卡片';
        storeSet(storageKey, collapsed ? '1' : '0');
        if (!collapsed && (key === 'usage-activity' || key === 'usage-model')) { renderUsage(); if (!usageData) void refreshUsage(false); }
        else if (!collapsed && key === 'google-flow' && lastData) { renderGoogleFlow(lastData, Date.now()); }
      });
    }

    badgeCatEl?.addEventListener('click', () => switchTab('cat'));
    let jumpFlashTimer = null;
    let activeJumpPair = null;
    function clearJumpFlash() {
      if (jumpFlashTimer) { clearTimeout(jumpFlashTimer); jumpFlashTimer = null; }
      if (activeJumpPair) {
        activeJumpPair[0]?.classList.remove('active');
        activeJumpPair[1]?.classList.remove('is-flash');
        activeJumpPair = null;
      }
    }
    const buildCardSearchMeta = ids => ids
      .map(id => $(id))
      .filter(Boolean)
      .map(card => ({
        card,
        id: card.id,
        rawTitle: (card.querySelector('.card-title')?.textContent || '').trim(),
        title: (card.querySelector('.card-title')?.textContent || '').toLowerCase(),
        text: card.textContent.toLowerCase(),
        rows: [...card.querySelectorAll('.setting-row')].map(el => {
          const sub = el.nextElementSibling?.classList.contains('setting-sub-row') ? el.nextElementSibling : null;
          const label = (el.querySelector('.setting-name')?.textContent || '').trim();
          return { el, sub, label, text: (el.textContent + (sub ? ' ' + sub.textContent : '') + (el.dataset.searchExtra ? ' ' + el.dataset.searchExtra : '')).toLowerCase() };
        }),
      }));
    const settingsCardMeta = buildCardSearchMeta(['set-card-preset', 'set-card-modules', 'set-card-alerts', 'set-card-appearance', 'set-card-backup']);
    const catCardMeta = buildCardSearchMeta(['cat-card-look', 'cat-card-soul', 'cat-card-alerts', 'cat-card-sound', 'cat-card-quotes']);
    function findCatMatches(q) {
      if (!q) return null;
      let count = 0, cardId = '', cardTitle = '', rowEl = null, rowLabel = '';
      for (let i = 0; i < catCardMeta.length; i++) {
        const m = catCardMeta[i];
        const headHit = m.title.includes(q);
        if (m.rows.length) {
          for (let j = 0; j < m.rows.length; j++) {
            const r = m.rows[j];
            if (headHit || r.text.includes(q)) {
              count++;
              if (!cardId) { cardId = m.id; cardTitle = m.rawTitle || '貓貓分頁'; rowEl = r.el; rowLabel = r.label; }
            }
          }
        } else if (m.text.includes(q)) {
          count++;
          if (!cardId) { cardId = m.id; cardTitle = m.rawTitle || '貓貓分頁'; }
        }
      }
      return count > 0 ? { count, cardId, cardTitle, rowEl, rowLabel } : null;
    }
    const settingsSearchInput = $('settings-search-input');
    const settingsSearchClear = $('btn-settings-search-clear');
    const settingsSearchKbd = $('settings-search-kbd');
    const settingsEmptySearch = $('settings-empty-search');
    const settingsSearchCountEl = $('settings-search-count');
    const settingsEmptyMsgEl = $('settings-empty-msg');
    const settingsGotoCatBtn = $('btn-empty-goto-cat');
    const settingsJumpBar = $('settings-jump-bar');
    const shortcutsCardEl = $('shortcuts-card');
    const shortcutsToggleBtn = $('btn-shortcuts-toggle');
    const CAT_QUERY_RE = /貓|桌寵|桌面|掛件|氣泡|語錄|音效|自訂音|聲音|靈魂|語氣|說話|風格|稱呼|勿擾|置頂|透明|護肝|睡覺|換裝|形象|星光|縮放|鎖定|角標|呼吸|播報|輪播|背景|任務|提醒|小黃鴨|敲擊|傲嬌|溫柔|硬核|貓娘|極客|羈絆|摸摸|好感|回滿|滿血|新對話|喚回|視窗|中鍵|薰兒|梵醺兒|claude|皮膚|png|表情|待機|動畫|茯笙|橋接|mcp|pet|cat/i;
    const CAT_CARD_ROUTES = [
      [/音效|自訂音|聲音|小黃鴨|敲擊/, 'cat-card-sound', '音效設定'],
      [/語錄/, 'cat-card-quotes', '貓貓語錄本'],
      [/靈魂|語氣|說話|風格|稱呼|傲嬌|溫柔|硬核|貓娘|極客/, 'cat-card-soul', '靈魂語氣'],
      [/護肝|睡覺|播報|輪播|回滿|滿血|任務|提醒|呼吸/, 'cat-card-alerts', '主動提醒'],
    ];
    const CAT_CARD_DEFAULT = ['cat-card-look', '形象與桌寵'];
    function resolveCatCardForQuery(q) {
      for (let i = 0; i < CAT_CARD_ROUTES.length; i++) {
        if (CAT_CARD_ROUTES[i][0].test(q)) return CAT_CARD_ROUTES[i];
      }
      return CAT_CARD_DEFAULT;
    }
    let settingsModifiedOnly = false;
    let wasSettingsFiltering = false;
    function applySettingsFilter(rawQuery = '') {
      const q = String(rawQuery || '').trim().toLowerCase();
      const filtering = Boolean(q) || settingsModifiedOnly;
      if (!filtering && !wasSettingsFiltering) return;
      wasSettingsFiltering = filtering;
      if (settingsSearchClear && settingsSearchClear.hidden === filtering) settingsSearchClear.hidden = !filtering;
      if (settingsSearchKbd && settingsSearchKbd.hidden !== filtering) settingsSearchKbd.hidden = filtering;
      if (settingsJumpBar && settingsJumpBar.hidden !== filtering) settingsJumpBar.hidden = filtering;
      if (filtering && shortcutsCardEl && !shortcutsCardEl.hidden) {
        shortcutsCardEl.hidden = true;
        shortcutsToggleBtn?.setAttribute('aria-expanded', 'false');
        shortcutsToggleBtn?.classList.remove('is-accent');
      }
      let visibleCards = 0;
      let visibleRows = 0;
      for (let i = 0; i < settingsCardMeta.length; i++) {
        const meta = settingsCardMeta[i];
        const { card, title, text, rows } = meta;
        if (!filtering) {
          if (card.hidden) card.hidden = false;
          for (let j = 0; j < rows.length; j++) { const r = rows[j]; if (r.el.hidden) r.el.hidden = false; if (r.sub && r.sub.hidden) r.sub.hidden = false; }
          visibleCards++;
          continue;
        }
        const headHit = !q || title.includes(q);
        if (rows.length) {
          let rowHits = 0;
          for (let j = 0; j < rows.length; j++) {
            const r = rows[j];
            const hit = (!q || headHit || r.text.includes(q)) && (!settingsModifiedOnly || r.el.classList.contains('is-modified'));
            if (r.el.hidden === hit) r.el.hidden = !hit;
            if (r.sub && r.sub.hidden === hit) r.sub.hidden = !hit;
            if (hit) rowHits++;
          }
          const hideCard = rowHits === 0;
          if (card.hidden !== hideCard) card.hidden = hideCard;
          visibleRows += rowHits;
        } else {
          const hit = !settingsModifiedOnly && text.includes(q);
          if (card.hidden === hit) card.hidden = !hit;
          if (hit) visibleRows++;
        }
        if (!card.hidden) visibleCards++;
      }
      const catMatch = (filtering && q) ? findCatMatches(q) : null;
      if (settingsSearchCountEl) {
        if (filtering) {
          const useCatCnt = visibleRows === 0 && !settingsModifiedOnly && Boolean(catMatch);
          const nextCntTxt = useCatCnt ? ('貓貓 ' + catMatch.count + ' 項') : ((settingsModifiedOnly && !q ? '已改 ' : '') + visibleRows + ' 項');
          if (settingsSearchCountEl.textContent !== nextCntTxt) settingsSearchCountEl.textContent = nextCntTxt;
          const nextCntCls = 'pill mono' + ((visibleRows > 0 || useCatCnt) ? ' is-accent' : ' is-warn');
          if (settingsSearchCountEl.className !== nextCntCls) settingsSearchCountEl.className = nextCntCls;
          if (settingsSearchCountEl.hidden) settingsSearchCountEl.hidden = false;
        } else {
          if (!settingsSearchCountEl.hidden) settingsSearchCountEl.hidden = true;
        }
      }
      if (settingsEmptySearch) {
        const isCatQuery = Boolean(q) && (Boolean(catMatch) || CAT_QUERY_RE.test(q));
        const isEmpty = filtering && visibleCards === 0;
        const showBanner = isEmpty || (filtering && isCatQuery);
        if (settingsEmptySearch.hidden === showBanner) settingsEmptySearch.hidden = !showBanner;
        if (showBanner) {
          const catTarget = catMatch ? [catMatch.cardId, catMatch.cardTitle] : (isCatQuery ? resolveCatCardForQuery(q) : null);
          const nextEmptyMsg = catMatch
            ? ('「貓貓」分頁' + (isEmpty ? '找到 ' : '另有 ') + catMatch.count + ' 項符合' + (catMatch.rowLabel ? '（如：' + catMatch.rowLabel + '）' : '喔喵～'))
            : (isCatQuery
              ? (isEmpty ? '此項目位於「貓貓」分頁中喔喵～' : '更多貓貓、語錄與掛件設定位於「貓貓」分頁喔喵～')
              : (settingsModifiedOnly ? '已自訂項目中找不到符合條件（可清除篩選顯示全部）' : '找不到符合的設定項目'));
          if (settingsEmptyMsgEl && settingsEmptyMsgEl.textContent !== nextEmptyMsg) settingsEmptyMsgEl.textContent = nextEmptyMsg;
          if (settingsGotoCatBtn) {
            if (settingsGotoCatBtn.hidden === isCatQuery) settingsGotoCatBtn.hidden = !isCatQuery;
            const nextBtnTxt = catTarget ? ('前往「' + catTarget[catTarget.length - 1] + '」') : '前往貓貓分頁';
            if (settingsGotoCatBtn.textContent !== nextBtnTxt) settingsGotoCatBtn.textContent = nextBtnTxt;
          }
        }
      }
    }
    topModFilterBtn?.addEventListener('click', () => customEl?.click());
    customEl?.addEventListener('click', () => {
      const setDiffCount = countDiffKeys(SETTINGS_TAB_KEYS);
      const catDiffCount = countDiffKeys(CAT_TAB_KEYS);
      if (setDiffCount === 0 && catDiffCount === 0) { showSaveToast('目前所有設定皆為預設值'); return; }
      if (setDiffCount === 0 && catDiffCount > 0) {
        switchTab('cat');
        showCatToast('已切換至貓貓分頁（共 ' + catDiffCount + ' 項自訂）');
        return;
      }
      settingsModifiedOnly = !settingsModifiedOnly;
      if (!settingsModifiedOnly && !settingsSearchInput?.value) applySettingsFilter('');
      syncSettingsPanelDom();
      showSaveToast(settingsModifiedOnly ? ('僅顯示設定頁已自訂的 ' + setDiffCount + ' 項') : '已顯示全部設定');
    });
    settingsSearchInput?.addEventListener('input', () => applySettingsFilter(settingsSearchInput.value));
    settingsSearchInput?.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && settingsGotoCatBtn && !settingsGotoCatBtn.hidden) {
        e.preventDefault();
        settingsGotoCatBtn.click();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (settingsSearchInput.value || settingsModifiedOnly) {
          resetSettingsSearch(true);
        } else {
          settingsSearchInput.blur();
        }
      }
    });
    const resetSettingsSearch = (focusInput = true, sync = true) => {
      if (settingsSearchInput) {
        settingsSearchInput.value = '';
        if (focusInput) settingsSearchInput.focus();
        else settingsSearchInput.blur();
      }
      settingsModifiedOnly = false;
      applySettingsFilter('');
      if (sync) syncSettingsPanelDom();
      else settingsDomDirty = true;
    };
    settingsSearchClear?.addEventListener('click', () => resetSettingsSearch(true));
    $('btn-clear-empty-search')?.addEventListener('click', () => resetSettingsSearch(true));
    settingsGotoCatBtn?.addEventListener('click', () => {
      const q = String(settingsSearchInput?.value || '').trim().toLowerCase();
      const catMatch = q ? findCatMatches(q) : null;
      const target = (!catMatch && q) ? resolveCatCardForQuery(q) : null;
      const targetId = catMatch ? catMatch.cardId : (target ? target[target.length - 2] : '');
      const card = catMatch?.rowEl || (targetId ? $(targetId) : null);
      resetSettingsSearch(false, false);
      switchTab('cat');
      if (card) {
        clearJumpFlash();
        card.scrollIntoView({ behavior: scrollBehavior(), block: catMatch?.rowEl ? 'center' : 'start' });
        card.classList.add('is-flash');
        activeJumpPair = [null, card];
        jumpFlashTimer = setTimeout(clearJumpFlash, 900);
      }
    });
    for (const jp of $$('[data-jump-card]')) {
      jp.addEventListener('click', () => {
        if (activeTab === 'settings' && (settingsSearchInput?.value || settingsModifiedOnly)) resetSettingsSearch(false);
        const card = $(jp.dataset.jumpCard);
        if (!card) return;
        clearJumpFlash();
        card.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
        jp.classList.add('active');
        card.classList.add('is-flash');
        activeJumpPair = [jp, card];
        jumpFlashTimer = setTimeout(clearJumpFlash, 700);
      });
    }
    for (const viewId of ['view-settings', 'view-cat']) {
      $(viewId)?.addEventListener('dblclick', e => {
        const info = e.target.closest('.setting-row.is-modified .setting-info');
        if (!info) return;
        const row = info.closest('.setting-row');
        if (!row) return;
        const patch = {};
        let hasPatch = false;
        const extraKeys = [];
        for (const inp of row.querySelectorAll('input[name]')) {
          if (Object.hasOwn(DEFAULT_SETTINGS, inp.name) && prefs[inp.name] !== DEFAULT_SETTINGS[inp.name]) {
            patch[inp.name] = DEFAULT_SETTINGS[inp.name];
            hasPatch = true;
          }
          if (inp.name === 'showCacheWarnings') extraKeys.push('cacheWarnMin', 'cacheColdMin');
          else if (inp.name === 'showContextWarnings') extraKeys.push('contextWarnPct', 'contextCritPct');
          else if (inp.name === 'showQueueWarnings') extraKeys.push('queueWarnSec');
        }
        for (let i = 0; i < extraKeys.length; i++) {
          const ek = extraKeys[i];
          if (prefs[ek] !== DEFAULT_SETTINGS[ek]) { patch[ek] = DEFAULT_SETTINGS[ek]; hasPatch = true; }
        }
        for (const seg of row.querySelectorAll('[data-seg-key]')) {
          const k = seg.dataset.segKey;
          if (Object.hasOwn(DEFAULT_SETTINGS, k) && prefs[k] !== DEFAULT_SETTINGS[k]) {
            patch[k] = DEFAULT_SETTINGS[k];
            hasPatch = true;
          }
        }
        if (!hasPatch) return;
        enqueueSettingPatch(patch);
        const name = rowNameOf(info) || '該項目';
        (viewId === 'view-cat' ? showCatToast : showSaveToast)('已還原「' + name + '」預設值');
        if ('catUserCall' in patch) {
          speakCat(applySoulVoice('好耶！恢復叫你「{{user}}」囉喵～'), { tag: '稱呼已還原', ms: 4000, sound: true });
        } else if ('catSoulPersona' in patch && Object.hasOwn(CAT_SOUL_GREET, patch.catSoulPersona)) {
          speakCat(formatCatLine(CAT_SOUL_GREET[patch.catSoulPersona]), { mode: 'quote', ms: 6000, sound: true });
        } else if ('catSoundPreset' in patch) {
          playCatSound('tap');
        }
      });
    }
    const footerDataPathBtn = $('footer-data-path');
    footerDataPathBtn?.addEventListener('click', async () => {
      if (footerDataPathBtn.disabled) return;
      footerDataPathBtn.disabled = true;
      try {
        const ok = await copyText('~/.gemini/config/agy-sidebar/');
        showSaveToast(ok ? '已複製資料目錄路徑' : '複製失敗', !ok);
      } catch {
        showSaveToast('複製失敗', true);
      } finally {
        footerDataPathBtn.disabled = false;
      }
    });
    shortcutsToggleBtn?.addEventListener('click', () => {
      if (!shortcutsCardEl || !shortcutsToggleBtn) return;
      const open = shortcutsCardEl.hidden;
      shortcutsCardEl.hidden = !open;
      shortcutsToggleBtn.setAttribute('aria-expanded', String(open));
      shortcutsToggleBtn.classList.toggle('is-accent', open);
    });
    const bindBatchToggle = (btnId, keys, label, toastFn = showSaveToast) => {
      $(btnId)?.addEventListener('click', () => {
        let allOn = true;
        for (let i = 0; i < keys.length; i++) if (prefs[keys[i]] === false) { allOn = false; break; }
        const nextVal = !allOn;
        const patch = {};
        for (const k of keys) patch[k] = nextVal;
        enqueueSettingPatch(patch);
        toastFn(nextVal ? ('已全開' + label) : ('已全關' + label));
      });
    };
    bindBatchToggle('count-modules', SETTING_MOD_KEYS, '監控區塊');
    bindBatchToggle('count-alerts', SETTING_ALERT_KEYS, '提醒與警示');
    bindBatchToggle('count-cat-alerts', SETTING_CAT_ALERT_KEYS, '貓貓提醒', showCatToast);
    document.addEventListener('keydown', e => {
      if (e.repeat || panelLocked || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
      if (e.key === '1') switchTab('stats');
      else if (e.key === '2') switchTab('cat');
      else if (e.key === '3') switchTab('settings');
      else if (e.key === 'r' || e.key === 'R') {
        void triggerManualRefresh();
      } else if (e.key === '/') {
        e.preventDefault();
        if (activeTab !== 'settings') switchTab('settings');
        settingsSearchInput?.focus();
        settingsSearchInput?.select();
      } else if (e.key === '?') {
        e.preventDefault();
        if (activeTab !== 'settings') {
          switchTab('settings');
          if (shortcutsCardEl?.hidden) shortcutsToggleBtn?.click();
        } else {
          shortcutsToggleBtn?.click();
        }
      } else if ((e.key === 'c' || e.key === 'C') && (activeTab === 'cat' || (activeTab === 'stats' && prefs.showCatMascot !== false))) {
        e.preventDefault();
        playCatSound('tap');
        if (!recordCatPet()) cycleCatBubble({ bounce: true });
      } else if ((e.key === 'm' || e.key === 'M') && (activeTab === 'cat' || activeTab === 'stats')) {
        e.preventDefault();
        const nextSnd = prefs.catMascotSound === false;
        enqueueSettingPatch({ catMascotSound: nextSnd });
        if (nextSnd) playCatSound('tap');
        const msg = nextSnd ? '已開啟貓貓音效喵～' : '已靜音貓貓音效，安靜陪你寫扣喵～';
        if (activeTab === 'cat') showCatToast(nextSnd ? '已開啟貓貓音效喵' : '已靜音貓貓音效喵');
        if (activeTab === 'cat' || prefs.showCatMascot !== false) {
          speakCat(applySoulVoice(msg), { tag: '音效設定', ms: 3500 });
        }
      } else if (e.key === 'Escape' && activeTab === 'settings') {
        if (importBoxEl && !importBoxEl.hidden) {
          e.preventDefault();
          setImportBoxOpen(false);
        } else if (shortcutsCardEl && !shortcutsCardEl.hidden) {
          e.preventDefault();
          shortcutsToggleBtn?.click();
        } else if (settingsModifiedOnly || settingsSearchInput?.value) {
          e.preventDefault();
          resetSettingsSearch(false);
        } else {
          disarmConfirmations();
        }
      } else if (e.key === 'Escape') {
        disarmConfirmations();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !hiddenSinceMs) hiddenSinceMs = Date.now();
      if (document.hidden) { stopPolling(); stopCatChatter(); disarmConfirmations(); }
      else if (!panelLocked) {
        const nowWake = Date.now();
        const forceQ = hiddenSinceMs > 0 && (nowWake < hiddenSinceMs || nowWake - hiddenSinceMs >= WAKE_FORCE_QUOTA_MS);
        hiddenSinceMs = 0;
        if (activeTab === 'stats') renderUsage();
        void refresh(forceQ ? { forceQuota: true } : undefined);
        syncCatChatterTimer();
      }
    });

    const CAT_THEMES = ['auto', 'gemini', 'hydrogen', 'carbon', 'argon', 'claude', 'xuner', 'custom'];
    const CAT_AVATAR_THEMES = ['gemini', 'hydrogen', 'carbon', 'argon', 'claude', 'xuner'];
    const CAT_LABELS = ${JSON.stringify(CAT_THEME_LABELS)};
    const CAT_SOUL_NAMES = ${JSON.stringify(CAT_SOUL_NAMES)};
    const CAT_SOUL_GREET = ${JSON.stringify(CAT_SOUL_GREET)};
    const _soulEngine = (${createSoulVoiceEngine.toString()})(CAT_SOUL_NAMES);
    const getUserCall = () => (prefs.catUserCall || '主人').trim() || '主人';
    const formatCatLine = text => _soulEngine.formatCatLine(text, getUserCall());
    const _voiceOpts = { persona: 'catgirl', userCall: '主人', kind: 'normal' };
    const applySoulVoice = (baseText, kind = 'normal') => { _voiceOpts.persona = prefs.catSoulPersona || 'catgirl'; _voiceOpts.userCall = getUserCall(); _voiceOpts.kind = kind; return _soulEngine.applySoulVoice(baseText, _voiceOpts); };
    const CAT_DEFAULT_QUOTES = ${JSON.stringify(DEFAULT_CAT_QUOTES)};
    const catModeBtns = $$('[data-cat-mode]');
    let mascotAssets = null;
    let mascotLoading = false;
    let mascotSoundUrls = { press: '', release: '', done: '', tap: '', knock: '' };
    const mascotAudioCache = { press: null, release: null, done: null, tap: null, knock: null };
    let catTabMetaDirty = true;
    let catQuotes = [...CAT_DEFAULT_QUOTES];
    let catHasCustomPress = false;
    let catHasCustomRelease = false;
    let catHasCustomDone = false;
    let catBubbleMode = 'quota'; // 'quota' | 'data' | 'turn' | 'quote'
    let catCurrentText = '';
    let catCurrentTag = '';
    let catLastQuote = '';
    let catAutoResetTimer = null;
    let catResolvedTheme = 'gemini';
    let catResolvedPose = 'idle';
    let catStripActive = false;
    let catActionStripKey = '';
    let catHappyUntil = 0;
    let catHappyTimer = null;
    function triggerCatHappy(ms = 2600) {
      catHappyUntil = Date.now() + ms;
      lastCatSig = '';
      if (catHappyTimer) clearTimeout(catHappyTimer);
      catHappyTimer = setTimeout(() => {
        catHappyTimer = null;
        if (Date.now() >= catHappyUntil) { catHappyUntil = 0; lastCatSig = ''; if (lastData) renderCat(lastData); }
      }, ms + 60);
      if (lastData) renderCat(lastData);
    }
    let catWasWorking = false;
    let lastCatSig = '';
    const lastQuotaFracs = new Map();

    function showCatToast(text = '已套用', isErr = false) { lastRichSaveToastMs = Date.now(); showToast(catToastEl, text, 1800, isErr); }

    const SOUND_KEYS = ['press', 'release', 'done', 'tap', 'knock'];
    function applyMascotAudio(sounds) {
      for (let i = 0; i < SOUND_KEYS.length; i++) {
        const k = SOUND_KEYS[i];
        const nextUrl = sounds?.[k] || '';
        if (mascotSoundUrls[k] !== nextUrl) {
          mascotSoundUrls[k] = nextUrl;
          if (mascotAudioCache[k]) { try { mascotAudioCache[k].pause(); mascotAudioCache[k].src = ''; } catch {} }
          mascotAudioCache[k] = null;
        }
      }
    }

    let catThumbsBound = false;
    function syncMascotThumbsAndMeta() {
      if (activeTab !== 'cat') { catTabMetaDirty = true; return; }
      catTabMetaDirty = false;
      if (!catThumbsBound && mascotAssets?.sprites) {
        let allBound = true;
        for (const k of CAT_AVATAR_THEMES) {
          const el = $('cat-thumb-' + k);
          const src = mascotAssets.sprites[k + '-idle'];
          if (el && src) { if (!el.getAttribute('src')) el.src = src; }
          else allBound = false;
        }
        catThumbsBound = allBound;
        syncCustomSkinThumb();
      }
      const customCnt = (catHasCustomPress ? 1 : 0) + (catHasCustomRelease ? 1 : 0) + (catHasCustomDone ? 1 : 0);
      const hasCustomSnd = customCnt > 0;
      if (sndBadgeEl) {
        const nextSndTxt = customCnt >= 2 ? ('自訂 ' + customCnt + ' 組音效') : catHasCustomPress ? '自訂按下音' : catHasCustomRelease ? '自訂鬆開音' : catHasCustomDone ? '自訂提醒音' : (prefs.catSoundPreset === 'knock' ? '預設2 · 敲擊' : '預設1 · 小黃鴨');
        if (sndBadgeEl.textContent !== nextSndTxt) sndBadgeEl.textContent = nextSndTxt;
        sndBadgeEl.classList.toggle('is-accent', hasCustomSnd);
      }
      const sndHint = '（桌面掛件支援 WAV/MP3/M4A，側邊欄另支援 OGG，小於 512KB）';
      if (pressBtn) {
        pressBtn.classList.toggle('btn-accent', catHasCustomPress);
        const nextPTip = (catHasCustomPress ? '目前使用自訂按下音 · 點擊更換音檔' : '選擇自訂按下音效') + sndHint;
        if (pressBtn.title !== nextPTip) pressBtn.title = nextPTip;
      }
      if (relBtn) {
        relBtn.classList.toggle('btn-accent', catHasCustomRelease);
        const nextRTip = (catHasCustomRelease ? '目前使用自訂鬆開音 · 點擊更換音檔' : '選擇自訂鬆開音效') + sndHint;
        if (relBtn.title !== nextRTip) relBtn.title = nextRTip;
      }
      if (doneBtn) {
        doneBtn.classList.toggle('btn-accent', catHasCustomDone);
        const nextDTip = (catHasCustomDone ? '目前使用自訂提醒音 · 點擊更換音檔' : '選擇自訂任務完成與提醒音效') + sndHint;
        if (doneBtn.title !== nextDTip) doneBtn.title = nextDTip;
      }
      const nextSndOp = hasCustomSnd ? '' : '0.52';
      if (sndResetBtn) {
        if (sndResetBtn.style.opacity !== nextSndOp) sndResetBtn.style.opacity = nextSndOp;
        const nextSndResetTip = hasCustomSnd ? '移除自訂音檔並還原目前選定的內建預設音效' : '目前使用內建預設音效，無自訂音檔需還原';
        if (sndResetBtn.title !== nextSndResetTip) sndResetBtn.title = nextSndResetTip;
      }
      renderCatQuoteList();
    }

    let mascotRetryAfterMs = 0;
    async function ensureMascotAssets() {
      if (mascotAssets || mascotLoading || panelLocked) return;
      const now = Date.now();
      if (mascotRetryAfterMs - now > 5000) mascotRetryAfterMs = 0;
      if (now < mascotRetryAfterMs) return;
      mascotLoading = true;
      try {
        const res = await postApi('/api/mascot/assets', null, 8000);
        if (panelLocked) return;
        const data = await res.json();
        if (panelLocked) return;
        if (data?.ok && data?.sprites) {
          mascotRetryAfterMs = 0;
          mascotAssets = { sprites: data.sprites };
          if (Array.isArray(data.quotes) && data.quotes.length) catQuotes = data.quotes;
          const rawPet = Number(data.petCount);
          const srvPetCount = Number.isFinite(rawPet) ? Math.max(0, Math.min(999999, Math.floor(rawPet))) : 0;
          if (srvPetCount > catPetCount) {
            catPetCount = srvPetCount;
            storeSet('agy-sidebar-pet-count', String(catPetCount));
            syncCatBondTitles();
          } else if (catPetCount > srvPetCount) {
            void postApi('/api/mascot/bond', { petCount: catPetCount }, 3000).catch(() => {});
          }
          catHasCustomPress = Boolean(data.hasCustomPress);
          catHasCustomRelease = Boolean(data.hasCustomRelease);
          catHasCustomDone = Boolean(data.hasCustomDone);
          applyMascotAudio(data.sounds);
          syncMascotThumbsAndMeta();
          lastCatSig = '';
          renderCatMascot(lastData);
        }
      } catch {
        mascotRetryAfterMs = Date.now() + 5000;
      } finally {
        mascotLoading = false;
      }
    }

    function playCatSound(which) {
      if (panelLocked || prefs.catMascotSound === false) return;
      const useKnock = prefs.catSoundPreset === 'knock';
      let key;
      if (which === 'press') key = (useKnock && !catHasCustomPress) ? 'knock' : 'press';
      else if (which === 'done') key = catHasCustomDone ? 'done' : (useKnock ? 'knock' : 'tap');
      else if (which === 'tap') key = useKnock ? 'knock' : 'tap';
      else {
        if (useKnock && !catHasCustomRelease) return;
        key = 'release';
      }
      const url = mascotSoundUrls[key];
      if (!url) return;
      try {
        const audio = mascotAudioCache[key] || (mascotAudioCache[key] = new Audio(url));
        if (audio.readyState >= 1) audio.currentTime = 0;
        audio.play()?.catch?.(() => {});
      } catch {}
    }

    function pickCatTheme(d) {
      const pref = prefs.catMascotTheme || 'auto';
      if (pref !== 'auto' && Object.hasOwn(CAT_LABELS, pref)) return pref;
      const m = String(d?.modelName || d?.subagent?.model || '').toLowerCase();
      if (m.includes('hydrogen')) return 'hydrogen';
      if (m.includes('carbon')) return 'carbon';
      if (m.includes('argon')) return 'argon';
      if (m.includes('claude')) return 'claude';
      return 'gemini';
    }

    function triggerCatBounce() {
      if (document.hidden || onBatteryPower || reducedMotionMq?.matches) return;
      if (activeTab !== 'cat' && (activeTab !== 'stats' || prefs.showCatMascot === false)) return;
      const btn = activeTab === 'cat' ? catHubBtnEl : catAvatarBtnEl;
      if (!btn) return;
      btn.classList.remove('is-bounce');
      void btn.offsetWidth;
      btn.classList.add('is-bounce');
    }

    const LATE_NIGHT_23 = [
      '已經晚上 {t} 囉！主人早點存檔去睡覺喵，熬夜會變熊貓眼的～',
      '快半夜啦（{t}），這段寫完就乖乖去蓋被被休息好不好喵？',
    ];
    const LATE_NIGHT_00 = [
      '都凌晨 {t} 啦！主人快去睡覺喵，明早醒來本貓再陪你抓 Bug～',
      '深夜 {t} 還在寫程式呀？眼睛會累的喵，存好檔快去睡美容覺吧！',
      '夜好深了喵（{t}）……再熬夜貓耳都要垂下來了，快去休息喵～',
    ];
    function buildLateNightReminder(nowMs) {
      const d = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
      const h = d.getHours();
      if (h < 23 && h >= 5) return '';
      const min = d.getMinutes();
      const hhmm = (h < 10 ? '0' + h : '' + h) + ':' + (min < 10 ? '0' + min : '' + min);
      const pool = h >= 23 ? LATE_NIGHT_23 : LATE_NIGHT_00;
      return applySoulVoice(pool[Math.floor(Math.random() * pool.length)].replace('{t}', hhmm), 'late');
    }

    let usageCatSummary = null;
    let lastAlertCtxLevel = 0;
    let lastAlertCacheState = 'fresh';

    function computeUsageCatSummary(d, todayKey = usageUi.localDay(), totals = null) {
      if (!d || !Array.isArray(d.days)) return null;
      const t = totals || usageUi.usageTotals(d, todayKey);
      const totalIn = (t.parts.all.uncached || 0) + (t.parts.all.cacheRead || 0);
      const avgCacheHitPct = totalIn > 0 ? Math.round((t.parts.all.cacheRead / totalIn) * 100) : null;
      let topModel = '', topModelTok = 0;
      if (d.days.length) {
        let modelTotals = null;
        for (let di = 0; di < d.days.length; di++) {
          const ms = d.days[di]?.models;
          if (!Array.isArray(ms) || !ms.length) continue;
          if (!modelTotals) modelTotals = new Map();
          for (let mi = 0; mi < ms.length; mi++) {
            const m = ms[mi];
            if (!m) continue;
            const tok = (m.uncached || 0) + (m.cacheRead || 0) + (m.cacheWrite || 0) + (m.output || 0);
            if (tok <= 0) continue;
            const label = m.name || '未知模型';
            const nextTok = (modelTotals.get(label) || 0) + tok;
            modelTotals.set(label, nextTok);
            if (nextTok > topModelTok) { topModel = label; topModelTok = nextTok; }
          }
        }
      }
      const topModelPct = t.all > 0 && topModelTok > 0 ? Math.round((topModelTok / t.all) * 100) : 0;
      return {
        todayTok: t.today,
        todayReqs: t.parts.today.requests || 0,
        weekTok: t.week,
        allTok: t.all,
        allReqs: t.requests || 0,
        avgCacheHitPct,
        topModel,
        topModelTok,
        topModelPct,
      };
    }

    function findLowestQuota(d) {
      const groups = d?.quotaGroups;
      if (!Array.isArray(groups) || !groups.length) return null;
      let pct = Infinity, bestName = '', bestWin = '';
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        const bs = g?.buckets;
        if (!Array.isArray(bs)) continue;
        for (let bi = 0; bi < bs.length; bi++) {
          const b = bs[bi];
          if (!b || !Number.isFinite(b.remainingFraction)) continue;
          const p = Math.round(Math.max(0, Math.min(1, b.remainingFraction)) * 100);
          if (p < pct) { pct = p; bestName = g.displayName; bestWin = b.window || ''; }
        }
      }
      if (!Number.isFinite(pct)) return null;
      const wLabel = bestWin ? formatWindowLabel(bestWin, '') : '';
      return { pct, label: formatGroupTitle(bestName) + (wLabel ? ' ' + wLabel : '') };
    }

    const CACHE_FRESH_OFF = Object.freeze({ warnEnabled: false, state: 'fresh', remMin: 0, progress: 0 });
    const CACHE_FRESH_ON = Object.freeze({ warnEnabled: true, state: 'fresh', remMin: 0, progress: 0 });
    const CACHE_COLD_ON = Object.freeze({ warnEnabled: true, state: 'cold', remMin: 0, progress: 1 });
    function computeCacheDecay(d, nowMs) {
      const ctx = d?.contextTokens || 0;
      const warnEnabled = ctx > 0 && prefs.showCacheWarnings !== false;
      if (!warnEnabled) return CACHE_FRESH_OFF;
      const ts = Number(d?.lastStepEpochMs);
      if (!Number.isFinite(ts) || ts <= 0) return CACHE_FRESH_ON;
      const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
      const warnSec = (prefs.cacheWarnMin || 3) * 60;
      const coldSec = (prefs.cacheColdMin || 4) * 60;
      const elapsedSec = Math.max(0, (safeNow - ts) / 1000);
      const idleSec = Math.floor(elapsedSec);
      const progress = coldSec > 0 ? Math.min(1, elapsedSec / coldSec) : 0;
      if (idleSec >= coldSec) return CACHE_COLD_ON;
      if (idleSec >= warnSec) return { warnEnabled: true, state: 'warn', remMin: Math.max(1, Math.ceil((coldSec - idleSec) / 60)), progress };
      if ((prefs.cacheIndicator || 'icon') === 'icon') return CACHE_FRESH_ON;
      return { warnEnabled: true, state: 'fresh', remMin: 0, progress };
    }

    const TOPIC_TAG_SETS = Object.freeze({
      context: new Set(['上下文警報', '上下文提醒', '上下文播報']),
      cache: new Set(['快取將消失', '快取已過期', '快取播報']),
      avgCache: new Set(['平均快取率']),
      tokens: new Set(['Token 活動']),
      model: new Set(['模型統計']),
      flow: new Set(['Google Flow', 'Flow 提醒']),
    });
    const CAT_ERR_TAGS = new Set(['上下文警報', '額度警戒', '狀態提醒', '額度偏低喵']);
    const CAT_WARN_TAGS = new Set(['上下文提醒', '快取將消失', '快取已過期', '深夜護肝', 'Flow 提醒']);
    function pushDesktopPetAlert(tag, text, tone = 'warn', sound = true) {
      if (panelLocked || (prefs.catDesktopPet === false && prefs.catDesktopExternalBridge !== true) || prefs.catDesktopDnd === true || !text) return;
      void postApi('/api/mascot/pet/alert', { tag, text, tone, sound: Boolean(sound && prefs.catMascotSound !== false) }, 3000).catch(() => {});
    }
    let seenBgCtxAlertEpoch = 0;
    let seenBgCacheAlertEpoch = 0;
    function checkCatTelemetryAlerts(d, nowMs = Date.now()) {
      const bgCtxEpoch = Number(d?.bgCtxAlertEpoch) || 0;
      const bgCtxAlreadyAlerted = bgCtxEpoch > seenBgCtxAlertEpoch;
      if (bgCtxAlreadyAlerted) seenBgCtxAlertEpoch = bgCtxEpoch;
      const bgCacheEpoch = Number(d?.bgCacheAlertEpoch) || 0;
      const bgCacheAlreadyAlerted = bgCacheEpoch > seenBgCacheAlertEpoch;
      if (bgCacheAlreadyAlerted) seenBgCacheAlertEpoch = bgCacheEpoch;
      if (prefs.catAutoChatter === false || (prefs.showContextWarnings === false && prefs.showCacheWarnings === false) || (prefs.showCatMascot === false && prefs.catDesktopPet === false && prefs.catDesktopExternalBridge !== true && activeTab !== 'cat')) return;
      const ctx = d?.contextTokens || 0;
      let ctxAlertedThisTick = false;
      if (prefs.showContextWarnings === false) {
        lastAlertCtxLevel = 0;
      } else {
        const maxCtx = d?.maxContextTokens || 0;
        const overflow = d?.requestError?.kind === 'context_overflow';
        const pct = (ctx > 0 && maxCtx > 0) ? Math.round((ctx / maxCtx) * 100) : 0;
        const warnThr = Number(prefs.contextWarnPct) || 75;
        const critThr = Number(prefs.contextCritPct) || 90;
        const ctxLevel = overflow ? 100 : pct >= critThr ? 90 : pct >= warnThr ? 75 : 0;
        if (ctxLevel > lastAlertCtxLevel) {
          lastAlertCtxLevel = ctxLevel;
          if (!bgCtxAlreadyAlerted) {
            const rem = maxCtx > 0 ? formatTokens(Math.max(0, maxCtx - ctx)) : '';
            const msg = ctxLevel >= 100
              ? '主人小心！剛剛的請求超出上下文上限啦，趕快開新對話或壓縮一下喵！'
              : ctxLevel >= 90
                ? ('主人小心！上下文已經 ' + pct + '%（只剩 ' + rem + '）快滿出來啦，趕快開新對話或壓縮一下喵！')
                : ('提醒一下～上下文已經用到 ' + pct + '%（還剩 ' + rem + '）囉，等等記得整理一下喵！');
            const aTag = ctxLevel >= 90 ? '上下文警報' : '上下文提醒';
            const aMsg = applySoulVoice(msg);
            speakCat(aMsg, { tag: aTag, ms: 8000, sound: prefs.showCatMascot !== false || activeTab === 'cat', render: false });
            pushDesktopPetAlert(aTag, aMsg, ctxLevel >= 90 ? 'error' : 'warn', true);
            ctxAlertedThisTick = true;
          }
        } else if (ctxLevel < lastAlertCtxLevel) {
          lastAlertCtxLevel = ctxLevel;
        }
      }

      if (prefs.showCacheWarnings === false) {
        lastAlertCacheState = 'fresh';
        return;
      }
      const decay = computeCacheDecay(d, nowMs);
      if (decay.state !== lastAlertCacheState) {
        const prev = lastAlertCacheState;
        lastAlertCacheState = decay.state;
        if (!bgCacheAlreadyAlerted) {
          if (decay.state === 'warn' && prev === 'fresh') {
            const hitPct = ctx > 0 ? Math.round(((d?.cachedIn || 0) / ctx) * 100) : 0;
            const wMsg = applySoulVoice('主人注意！' + (hitPct > 0 ? ('目前 ' + hitPct + '% 的') : '') + '快取命中大約剩 ' + decay.remMin + ' 分鐘就要消失囉，要續聊就趁現在省額度喵！');
            if (!ctxAlertedThisTick) speakCat(wMsg, { tag: '快取將消失', ms: 8000, sound: prefs.showCatMascot !== false || activeTab === 'cat', render: false });
            pushDesktopPetAlert('快取將消失', wMsg, 'warn', !ctxAlertedThisTick);
          } else if (decay.state === 'cold' && prev !== 'cold') {
            const cMsg = applySoulVoice('嗚嗚……快取已經冷卻消失了，下一輪會重新讀取上下文喔喵～');
            if (!ctxAlertedThisTick) speakCat(cMsg, { tag: '快取已過期', ms: 7000, render: false });
            pushDesktopPetAlert('快取已過期', cMsg, 'warn', false);
          }
        }
      }
    }

    const EMPTY_TOPIC_MSG = Object.freeze({
      context: '目前這輪對話還沒有上下文數據喔，等開始聊天本貓再幫主人算喵～',
      cache: '目前還沒有快取命中紀錄喔，多聊幾輪就能省額度了喵～',
      avgCache: '本機還沒有累積足夠的歷史快取資料，之後再來問本貓喵～',
      tokens: '本機還沒有統計到 Token 活動紀錄，先跟模型聊一句吧喵～',
      model: '目前還沒有模型用量統計紀錄，等有資料本貓馬上幫你排名喵～',
      flow: '目前還沒有 Google Flow 活動紀錄，生成一次作品就能看到進度囉喵～',
    });

    function buildLiveDataChatter(d, nowMs, preferredTopic = '') {
      const candidates = [];
      if (!preferredTopic) {
        const late = prefs.catLateNightRemind !== false ? buildLateNightReminder(nowMs) : '';
        if (late) candidates.push({ tag: '深夜護肝', text: late });
        // 1. 額度狀態（共用 findLowestQuota）
        const lowQ = findLowestQuota(d);
        if (lowQ) {
          if (lowQ.pct <= (Number(prefs.lowQuotaWarnPct) || 20)) candidates.push({ tag: '額度警戒', text: lowQ.label + '額度只剩 ' + lowQ.pct + '% 囉，主人要省著點用喵！' });
          else if (lowQ.pct >= 80) candidates.push({ tag: '額度充沛', text: lowQ.label + '額度還有 ' + lowQ.pct + '%，今天可以放心寫扣喵～' });
        }
      }

      // 2. 上下文快滿／空間播報
      const ctx = d?.contextTokens || 0;
      const maxCtx = d?.maxContextTokens || 0;
      if ((!preferredTopic || preferredTopic === 'context') && ctx > 0 && maxCtx > 0) {
        const pct = Math.round((ctx / maxCtx) * 100);
        const rem = formatTokens(Math.max(0, maxCtx - ctx));
        const warnThr = Number(prefs.contextWarnPct) || 75;
        const critThr = Number(prefs.contextCritPct) || 90;
        if (prefs.showContextWarnings !== false && pct >= critThr) candidates.push({ tag: '上下文警報', text: '上下文已經 ' + pct + '%（剩 ' + rem + '）快滿出來啦！趕快開新對話或壓縮一下喵！' });
        else if (prefs.showContextWarnings !== false && pct >= warnThr) candidates.push({ tag: '上下文提醒', text: '上下文用到 ' + pct + '% 囉，還剩 ' + rem + '，記得適時整理脈絡喵～' });
        else candidates.push({ tag: '上下文播報', text: '目前上下文已用 ' + pct + '%（剩 ' + rem + '），放心衝刺寫扣喵！' });
      }

      // 3. 快取命中快消失警示 & 當前快取命中率
      if (!preferredTopic || preferredTopic === 'cache') {
      const decay = computeCacheDecay(d, nowMs);
      if (decay.state === 'warn') {
        candidates.push({ tag: '快取將消失', text: '快取大約剩 ' + decay.remMin + ' 分鐘就要消失囉！趁還沒過期快續聊省額度喵！' });
      } else if (decay.state === 'cold') {
        candidates.push({ tag: '快取已過期', text: '快取命中已經冷卻過期了，下一次送出會重新計算讀取喔喵～' });
      } else if (ctx > 0) {
        const hitPct = Math.round(((d?.cachedIn || 0) / ctx) * 100);
        if (hitPct >= 75) candidates.push({ tag: '快取播報', text: '目前快取命中率高達 ' + hitPct + '%！幫主人省了好多額度，超棒的喵～' });
        else if (hitPct > 0) candidates.push({ tag: '快取播報', text: '目前快取命中率 ' + hitPct + '%，多延續同一脈絡會更省額度喔喵～' });
        else candidates.push({ tag: '快取播報', text: '目前快取剛暖機（0%），下一輪續問就會開始省額度囉喵～' });
      }
      }

      // 4. 平均快取命中率、Token 活動與模型統計（快取彙總，零重複掃描）
      const us = usageCatSummary;
      if (us && (!preferredTopic || preferredTopic === 'avgCache' || preferredTopic === 'tokens' || preferredTopic === 'model')) {
        if ((!preferredTopic || preferredTopic === 'avgCache') && us.avgCacheHitPct !== null) {
          candidates.push({
            tag: '平均快取率',
            text: us.avgCacheHitPct >= 70
              ? ('本機歷史平均快取命中率高達 ' + us.avgCacheHitPct + '%！長期下來省超多額度，主人太會省了喵～')
              : ('本機歷史平均快取命中率是 ' + us.avgCacheHitPct + '%，保持連續對話能省更多喵！'),
          });
        }
        if (!preferredTopic || preferredTopic === 'tokens') {
          if (us.todayTok > 0) {
            candidates.push({ tag: 'Token 活動', text: '今日 Token 活動累計 ' + formatTokens(us.todayTok) + '（' + us.todayReqs + ' 次請求），本週共 ' + formatTokens(us.weekTok) + '，主人超努力喵！' });
          } else if (us.allTok > 0) {
            candidates.push({ tag: 'Token 活動', text: '本機累計 Token 活動已達 ' + formatTokens(us.allTok) + '（共 ' + us.allReqs + ' 次請求），今天也一起加油喵～' });
          }
        }
        if ((!preferredTopic || preferredTopic === 'model') && us.topModel && us.topModelTok > 0) {
          candidates.push({ tag: '模型統計', text: '模型統計出爐～主人最愛用「' + us.topModel + '」（占 ' + us.topModelPct + '%、共 ' + formatTokens(us.topModelTok) + ' tokens），是最佳拍檔喵！' });
        }
      }

      // 5. 生成速度
      const g = !preferredTopic ? d?.generation : null;
      if (g && Number.isFinite(g.tps) && g.tps > 0) {
        const ttftTxt = Number.isFinite(g.ttft) ? ('首字 ' + g.ttft.toFixed(1) + ' 秒、') : '';
        const cs = d?.conversationSpeed;
        const avgTxt = (Number.isFinite(cs?.avgTps) && cs.avgTps > 0 && cs.measuredRequests >= 2) ? ('（本對話均速 ' + cs.avgTps.toFixed(1) + ' tok/s）') : '';
        candidates.push({ tag: '速度播報', text: '剛剛那次請求' + ttftTxt + '輸出速度 ' + g.tps.toFixed(1) + ' tok/s' + avgTxt + '，咻咻咻超快喵！' });
      }

      // 7. Google Flow 積分與生成進度播報
      if ((!preferredTopic || preferredTopic === 'flow') && prefs.showGoogleFlow !== false && d?.googleFlow && !isFlowUninitialized(d.googleFlow)) {
        const gf = d.googleFlow;
        const gfAct = (gf.runningJobs || 0) + (gf.queuedJobs || 0);
        if (gfAct > 0 && gf.activeJob) {
          const mTag = ownGet(FLOW_MODE_LABELS, gf.activeJob.mode, '作品');
          const mModel = gf.activeJob.model ? (gf.activeJob.model + ' ') : '';
          const mPct = Number.isFinite(gf.activeJob.percent) ? Math.max(0, Math.min(100, Math.round(gf.activeJob.percent))) : 0;
          candidates.push({ tag: 'Google Flow', text: 'Google Flow 正在生成' + mTag + '（' + mModel + mPct + '%），完成後本貓會通知你喵～' });
        } else if (gf.authStatus === 'needs_attention') {
          candidates.push({ tag: 'Flow 提醒', text: 'Google Flow 需要手動驗證帳號才能繼續生成，主人記得去看一下喵！' });
        } else if (gf.lastError) {
          candidates.push({ tag: 'Flow 提醒', text: 'Google Flow 剛剛回報異常：' + String(gf.lastError).slice(0, 48) + '，主人記得檢查喵！' });
        } else if (Number.isFinite(gf.credits)) {
          candidates.push({ tag: gf.credits <= 100 ? 'Flow 提醒' : 'Google Flow', text: 'Google Flow 目前還剩 ' + gf.credits.toLocaleString('en-US') + ' 積分' + (gf.completedJobs > 0 ? ('，累計已完成 ' + gf.completedJobs + ' 項作品') : '') + '喵～' });
        }
      }

      if (preferredTopic) {
        const match = candidates[0] || null;
        if (match) {
          catLastDataTag = match.tag;
          return { tag: match.tag, text: applySoulVoice(match.text) };
        }
        return { tag: '指標尚未就緒', text: applySoulVoice(ownGet(EMPTY_TOPIC_MSG, preferredTopic, '暫無數據喵～')) };
      }
      if (!candidates.length) {
        return { tag: '貓貓語錄', text: pickRandomCatQuote() };
      }
      let pickIdx = Math.floor(Math.random() * candidates.length);
      if (candidates.length > 1 && candidates[pickIdx].tag === catLastDataTag) pickIdx = (pickIdx + 1) % candidates.length;
      const pick = candidates[pickIdx];
      catLastDataTag = pick.tag;
      return { tag: pick.tag, text: pick.tag === '深夜護肝' ? pick.text : applySoulVoice(pick.text) };
    }

    const DEFAULT_QUOTE_SET = new Set(CAT_DEFAULT_QUOTES);
    const renderCatQuote = q => (DEFAULT_QUOTE_SET.has(q) ? applySoulVoice(q, 'quote') : formatCatLine(q));
    let catLastQuoteIdx = -1;
    let activeQuoteEl = null;
    function highlightCatQuoteItem(idx, scroll = false) {
      const listEl = catQuoteListEl;
      if (!listEl || idx < 0 || idx >= listEl.children.length) return;
      const target = listEl.children[idx];
      if (activeQuoteEl && activeQuoteEl !== target) activeQuoteEl.classList.remove('is-active');
      target.classList.add('is-active');
      activeQuoteEl = target;
      if (scroll) target.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    }
    function pickRandomCatQuote() {
      const list = catQuotes.length ? catQuotes : CAT_DEFAULT_QUOTES;
      let idx = Math.floor(Math.random() * list.length);
      if (list.length > 1 && list[idx] === catLastQuote) idx = (idx + 1) % list.length;
      const chosen = list[idx];
      catLastQuote = chosen;
      catLastQuoteIdx = idx;
      return renderCatQuote(chosen);
    }

    function sendCatNotification(title, body) {
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(title, { body });
        }
      } catch {}
    }

    function scheduleCatAutoReset(ms = 7000) {
      if (catAutoResetTimer) clearTimeout(catAutoResetTimer);
      const safeMs = Number.isFinite(ms) ? Math.max(500, Math.min(60000, Math.round(ms))) : 7000;
      catAutoResetTimer = setTimeout(() => {
        catAutoResetTimer = null;
        catBubbleMode = 'quota';
        catCurrentTag = '';
        catCurrentText = '';
        lastCatSig = '';
        if (!panelLocked && !document.hidden && (activeTab === 'cat' || (activeTab === 'stats' && prefs.showCatMascot !== false))) renderCatMascot(lastData);
      }, safeMs);
    }

    let lastManualSpeakMs = 0;
    function speakCat(text, { tag = '', mode = 'data', ms = 6000, bounce = true, sound = false, render = true, auto = false } = {}) {
      if (!auto) lastManualSpeakMs = Date.now();
      catCurrentTag = tag;
      catCurrentText = text;
      catBubbleMode = mode;
      if (ms > 0) scheduleCatAutoReset(ms);
      else if (catAutoResetTimer) { clearTimeout(catAutoResetTimer); catAutoResetTimer = null; }
      if (bounce) triggerCatBounce();
      if (sound) playCatSound('done');
      lastCatSig = '';
      if (render) renderCatMascot(lastData);
    }

    let seenBgRefillEpoch = 0;
    function checkQuotaRefill(d) {
      const bgEpoch = Number(d?.bgRefillEpoch) || 0;
      const bgAlreadyAlerted = bgEpoch > seenBgRefillEpoch;
      if (bgAlreadyAlerted) seenBgRefillEpoch = bgEpoch;
      if (prefs.catRefillAlert === false) { if (lastQuotaFracs.size) lastQuotaFracs.clear(); return; }
      if (!Array.isArray(d?.quotaGroups)) return;
      let refillAlerted = bgAlreadyAlerted;
      for (let gi = 0; gi < d.quotaGroups.length; gi++) {
        const g = d.quotaGroups[gi];
        const bs = g?.buckets;
        if (!Array.isArray(bs)) continue;
        for (let bi = 0; bi < bs.length; bi++) {
          const b = bs[bi];
          if (!b || !Number.isFinite(b.remainingFraction)) continue;
          const key = (g.displayName || '') + '|' + (b.window || '');
          const prev = lastQuotaFracs.get(key);
          if (lastQuotaFracs.size > 64 && !lastQuotaFracs.has(key)) lastQuotaFracs.clear();
          lastQuotaFracs.set(key, b.remainingFraction);
          if (!refillAlerted && prev !== undefined && prev < 0.995 && b.remainingFraction >= 0.999) {
            refillAlerted = true;
            const wLabel = formatWindowLabel(b.window, '');
            const label = formatGroupTitle(g.displayName) + (wLabel ? ' ' + wLabel : '');
            const msg = applySoulVoice('叮咚！' + label + ' 額度滿血復活到 100% 囉，主人又可以盡情開工了喵！✨');
            speakCat(msg, { tag: '滿血復活', ms: 8000, sound: prefs.showCatMascot !== false || activeTab === 'cat', render: false });
            pushDesktopPetAlert('滿血復活', msg, 'normal', true);
            sendCatNotification('哈基米貓貓報喜喵！', msg);
          }
        }
      }
    }

    function renderCatMascot(d, now = Date.now()) {
      const onCatTab = activeTab === 'cat';
      const onStatsTab = activeTab === 'stats' && prefs.showCatMascot !== false;
      if (!onCatTab && !onStatsTab) return;

      const theme = pickCatTheme(d);
      if (theme !== catResolvedTheme) {
        catResolvedTheme = theme;
        triggerCatBounce();
      }
      const turnPhase = prefs.catWorkCompanion !== false ? getTurnPhase(d) : '';
      const working = Boolean(turnPhase);
      if (catWasWorking && !working && prefs.catWorkCompanion !== false && d?.turnMetrics?.state !== 'failed' && d?.turnMetrics?.state !== 'interrupted') {
        triggerCatBounce();
        triggerCatHappy(2800);
      }
      catWasWorking = working;

      const rawScale = Number(prefs.catMascotScale);
      const scalePct = Number.isFinite(rawScale) ? Math.max(80, Math.min(140, rawScale)) : 100;
      const lowWarn = Number.isFinite(Number(prefs.lowQuotaWarnPct)) ? Number(prefs.lowQuotaWarnPct) : 20;
      let isLowQuotaExpr = false;
      if (Array.isArray(d?.quotaGroups)) {
        for (let gi = 0; gi < d.quotaGroups.length && !isLowQuotaExpr; gi++) {
          const bs = d.quotaGroups[gi]?.buckets;
          if (!Array.isArray(bs)) continue;
          for (let bi = 0; bi < bs.length; bi++) {
            const f = bs[bi]?.remainingFraction;
            if (Number.isFinite(f) && (f * 100) <= lowWarn) { isLowQuotaExpr = true; break; }
          }
        }
      }
      const curH = new Date().getHours();
      const isDozingExpr = !working && prefs.catLateNightRemind !== false && (curH >= 23 || curH < 5);
      const autoExpr = prefs.catExprAuto !== false;
      const isHappyExpr = catHappyUntil > now;
      catResolvedPose = (autoExpr && isHappyExpr) ? 'happy' : (autoExpr && isLowQuotaExpr) ? 'low' : (autoExpr && isDozingExpr) ? 'doze' : 'idle';
      const catPose = catPressed ? 'pressed' : catResolvedPose;
      const spriteKey = theme + '-' + catPose;
      const src = mascotAssets?.sprites?.[spriteKey] || mascotAssets?.sprites?.[theme + '-idle'] || mascotAssets?.sprites?.['gemini-idle'] || '';
      const allowStrip = catPose === 'idle' && prefs.catXunerAnim !== false && !document.hidden && !onBatteryPower && !reducedMotionMq?.matches;
      const actionStripKey = (allowStrip && theme !== 'custom' && mascotAssets?.sprites?.[theme + '-action-strip']) ? (theme + '-action-strip') : '';
      const useXunerStrip = !actionStripKey && theme === 'xuner' && allowStrip;
      let firstGroup = null;
      let bSummary = '';
      let hasResetTime = false;
      if (catBubbleMode === 'quota') {
        const groups = Array.isArray(d?.quotaGroups) ? d.quotaGroups : null;
        if (groups) {
          for (let gi = 0; gi < groups.length; gi++) {
            const bs = groups[gi]?.buckets;
            if (!Array.isArray(bs)) continue;
            let hasFinite = false;
            for (let bi = 0; bi < bs.length; bi++) {
              if (bs[bi] && Number.isFinite(bs[bi].remainingFraction)) { hasFinite = true; break; }
            }
            if (hasFinite) { firstGroup = groups[gi]; break; }
          }
          if (!firstGroup) firstGroup = groups[0] || null;
        }
        if (Array.isArray(firstGroup?.buckets)) {
          for (let i = 0; i < firstGroup.buckets.length; i++) {
            const b = firstGroup.buckets[i];
            if (!b) continue;
            if (b.resetTime) hasResetTime = true;
            bSummary += (i ? ',' : '') + (b.window || '') + ':' + (b.remainingFraction ?? '') + ':' + (b.resetTime || '');
          }
        }
      }
      const tm = catBubbleMode === 'turn' ? d?.turnMetrics : null;
      const turnSig = catBubbleMode === 'turn'
        ? ('|' + (tm ? 1 : 0) + '|' + (tm?.requestCount ?? '') + '|' + (tm?.thinking ?? '') + '|' + (tm?.write ?? '') + '|' + (d?.generation?.tps ?? '') + '|' + (Number.isFinite(d?.conversationSpeed?.avgTps) ? Math.round(d.conversationSpeed.avgTps * 10) : ''))
        : '';
      const timeBucket = catBubbleMode === 'quota'
        ? (hasResetTime ? Math.floor(now / 60000) : (!firstGroup ? Math.floor(now / 3600000) : 0))
        : 0;
      const catSig = activeTab + '|' + theme + '|' + spriteKey + '|' + (src ? 1 : 0) + '|' + actionStripKey + '|' + (useXunerStrip ? 1 : 0) + '|' + scalePct + '|' + (prefs.catMascotTheme || 'auto')
        + '|' + (prefs.catSoulPersona || 'catgirl') + '|' + (prefs.catUserCall || '主人') + '|' + (prefs.catLateNightRemind !== false ? 1 : 0) + '|' + (prefs.catWorkCompanion !== false ? 1 : 0)
        + '|' + catBubbleMode + '|' + catCurrentTag + '|' + catCurrentText + '|' + turnPhase
        + '|' + (d?.cloudPaygo ? 1 : 0) + '|' + (prefs.showRequestErrors !== false ? (d?.requestError?.kind || '') : '') + '|' + (firstGroup?.displayName || '') + '|' + bSummary
        + turnSig + '|' + (prefs.resetFormat || 'compact') + '|' + timeBucket;
      if (catSig === lastCatSig) return;
      lastCatSig = catSig;

      const px = Math.round((onCatTab ? 104 : 74) * (scalePct / 100));
      const pxStr = px + 'px';
      const wrap = onCatTab ? catHubBtnEl : catAvatarBtnEl;
      const img = onCatTab ? catHubImgEl : catImgEl;
      if (wrap) {
        if (wrap.style.width !== pxStr) { wrap.style.width = pxStr; wrap.style.height = pxStr; }
        wrap.classList.toggle('is-working', working);
        wrap.classList.toggle('is-happy', catPose === 'happy');
        wrap.classList.toggle('is-doze', catPose === 'doze');
        wrap.classList.toggle('is-low', catPose === 'low');
      }
      if (img) {
        if (img.style.width !== pxStr) { img.style.width = pxStr; img.style.height = pxStr; }
        if (img) {
          const actSrc = actionStripKey ? (mascotAssets?.sprites?.[actionStripKey] || '') : '';
          const stripSrc = actSrc || (useXunerStrip ? (mascotAssets?.sprites?.['xuner-strip'] || '') : '');
          const stripActive = Boolean(stripSrc);
          const isActStrip = Boolean(actSrc);
          catStripActive = stripActive;
          catActionStripKey = isActStrip ? actionStripKey : (stripActive ? 'xuner-strip' : '');
          img.classList.toggle('is-action-strip', isActStrip);
          img.classList.toggle('is-xuner-anim', stripActive && !isActStrip);
          if (stripActive) {
            const blank = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
            const targetStripId = isActStrip ? actionStripKey : 'xuner-strip';
            if (img.dataset.sprite !== targetStripId) { img.dataset.sprite = targetStripId; img.style.backgroundImage = 'url("' + stripSrc + '")'; img.src = blank; }
          } else {
            if (img.style.backgroundImage) img.style.backgroundImage = '';
            if (src && img.dataset.sprite !== spriteKey) { img.dataset.sprite = spriteKey; img.src = src; }
          }
          const otherImg = onCatTab ? catImgEl : catHubImgEl;
          if (!stripActive && otherImg && otherImg.dataset.sprite === 'xuner-strip') {
            otherImg.classList.remove('is-xuner-anim');
            if (otherImg.style.backgroundImage) otherImg.style.backgroundImage = '';
            otherImg.dataset.sprite = '';
          }
          if (!isActStrip && otherImg && otherImg.dataset.sprite && otherImg.dataset.sprite.endsWith('-action-strip')) {
            otherImg.classList.remove('is-action-strip');
            if (otherImg.style.backgroundImage) otherImg.style.backgroundImage = '';
            otherImg.dataset.sprite = '';
          }
        }
      }
      const badgeEl = onCatTab ? catHubWorkBadgeEl : catWorkBadgeEl;
      if (badgeEl) {
        if (badgeEl.hidden === working) badgeEl.hidden = !working;
        if (working) {
          const nextBadgeTip = ownGet(TURN_PHASE_LABEL, turnPhase, '模型執行中') + '…';
          if (badgeEl.title !== nextBadgeTip) badgeEl.title = nextBadgeTip;
        }
      }

      const labelName = ownGet(CAT_LABELS, theme, '星光貓貓');
      if (onCatTab) {
        for (let i = 0; i < catModeBtns.length; i++) {
          const b = catModeBtns[i];
          const isSel = b.dataset.catMode === catBubbleMode;
          b.classList.toggle('active', isSel);
          const nextAria = isSel ? 'true' : 'false';
          if (b.getAttribute('aria-pressed') !== nextAria) b.setAttribute('aria-pressed', nextAria);
        }
        if (catThemePillEl) {
          const nextThemeTxt = (prefs.catMascotTheme || 'auto') === 'auto' ? ('跟隨：' + labelName) : labelName;
          if (catThemePillEl.textContent !== nextThemeTxt) catThemePillEl.textContent = nextThemeTxt;
        }
        if (catSoulPillEl) {
          const sKey = prefs.catSoulPersona || 'catgirl';
          const nextSoulTxt = ownGet(CAT_SOUL_NAMES, sKey, '哈基米貓娘');
          if (catSoulPillEl.textContent !== nextSoulTxt) catSoulPillEl.textContent = nextSoulTxt;
        }
      }
      let modeTagText = working ? '幹活陪伴中' : '額度快報';
      let bodyHtml = '';

      if (catBubbleMode === 'quote' && catCurrentText) {
        modeTagText = '貓貓碎碎念';
        bodyHtml = '<div class="cat-bubble-quote">' + escapeHtml(catCurrentText) + '</div>';
      } else if (catBubbleMode === 'data') {
        const info = catCurrentText ? { tag: catCurrentTag || '數據播報', text: catCurrentText } : buildLiveDataChatter(d, now);
        modeTagText = info.tag;
        bodyHtml = '<div class="cat-bubble-quote">' + escapeHtml(info.text) + '</div>';
      } else if (catBubbleMode === 'turn') {
        modeTagText = '本輪戰報';
        if (tm) {
          const reqs = Number.isFinite(tm.requestCount) ? tm.requestCount + ' 次請求' : '統計中';
          const sp = Number.isFinite(d?.generation?.tps) && d.generation.tps > 0 ? (' · ' + d.generation.tps.toFixed(1) + ' tok/s') : (Number.isFinite(d?.conversationSpeed?.avgTps) && d.conversationSpeed.avgTps > 0 ? (' · 均速 ' + d.conversationSpeed.avgTps.toFixed(1) + ' tok/s') : '');
          bodyHtml = '<div class="cat-bubble-quote">' + escapeHtml(applySoulVoice('本輪已跑 ' + reqs + '，思考 ' + formatTokens(tm.thinking) + '、寫入 ' + formatTokens(tm.write) + sp + '，主人辛苦啦喵～')) + '</div>';
        } else {
          bodyHtml = '<div class="text-muted">' + escapeHtml(applySoulVoice('這輪還沒送出請求呢，隨時準備好陪主人開工喵～')) + '</div>';
        }
      } else if (prefs.showRequestErrors !== false && d?.requestError?.kind && Object.hasOwn(ERROR_LABELS, d.requestError.kind)) {
        modeTagText = '狀態提醒';
        bodyHtml = '<div class="cat-bubble-quote" style="color:var(--sb-red)">' + escapeHtml(applySoulVoice('嗚嗚……' + ERROR_LABELS[d.requestError.kind][0] + '，主人快看看上方提示喵！')) + '</div>';
      } else if (d?.cloudPaygo) {
        bodyHtml = '<div class="text-muted">' + escapeHtml(applySoulVoice('目前是按量計費模式，無固定額度池喵～')) + '</div>';
      } else if (!firstGroup || !(firstGroup.buckets || []).length) {
        const late = prefs.catLateNightRemind !== false ? buildLateNightReminder(now) : '';
        if (late) {
          bodyHtml = '<div class="cat-bubble-quote">' + escapeHtml(late) + '</div>';
        } else {
          const hr = new Date(now).getHours();
          const greet = hr < 11 ? '早安主人！' : hr < 18 ? '午安主人！' : '晚安主人！';
          bodyHtml = '<div class="text-muted">' + escapeHtml(applySoulVoice(working ? '正在努力幫主人思考中喵……' : (greet + '左鍵戳我聽數據與語錄，右鍵幫我換裝喵～'))) + '</div>';
        }
      } else {
        const rawB = firstGroup.buckets;
        const sortedB = rawB.length === 2
          ? (cmpQuotaWindow(rawB[0], rawB[1]) > 0 ? [rawB[1], rawB[0]] : rawB)
          : rawB.length > 2 ? [...rawB].sort(cmpQuotaWindow) : rawB;
        let rowsHtml = '';
        let lowWarn = false;
        for (let i = 0; i < sortedB.length; i++) {
          const b = sortedB[i];
          if (!Number.isFinite(b.remainingFraction)) continue;
          const frac = Math.max(0, Math.min(1, b.remainingFraction));
          const pct = Math.round(frac * 100);
          if (pct <= (Number(prefs.lowQuotaWarnPct) || 20)) lowWarn = true;
          const color = quotaColor(pct);
          const label = (b.window === '5h' || b.window === 'weekly') ? (formatWindowLabel(b.window) + '剩餘') : (b.displayName || b.window || '額度');
          const resetMs = b.resetTime ? Date.parse(b.resetTime) : NaN;
          const resetTxt = Number.isFinite(resetMs) ? formatReset(resetMs, now, prefs.resetFormat) : '';
          rowsHtml += '<div class="cat-bubble-row"><span>' + escapeHtml(label) + (resetTxt ? ' <span class="text-muted mono">(' + escapeHtml(resetTxt) + ')</span>' : '') + '</span><span class="inline-gap mono"><span class="cat-bubble-pct" style="color:' + color + '">' + pct + '%</span>' + makeRingSvg(frac, color, 13) + '</span></div>';
        }
        if (lowWarn) modeTagText = '額度偏低喵';
        bodyHtml = rowsHtml || ('<div class="text-muted">' + escapeHtml(applySoulVoice('左鍵戳我聽數據與語錄，右鍵幫我換裝喵～')) + '</div>');
      }

      const isErrTag = CAT_ERR_TAGS.has(modeTagText);
      const isWarnTag = CAT_WARN_TAGS.has(modeTagText);
      const bubbleCls = 'cat-bubble' + (isErrTag ? ' is-err' : isWarnTag ? ' is-warn' : '');
      if (onCatTab) {
        if (hNameEl && hNameEl.textContent !== labelName) hNameEl.textContent = labelName;
        if (hBub && hBub.className !== bubbleCls) hBub.className = bubbleCls;
        if (hTagEl) {
          if (hTagEl.textContent !== modeTagText) hTagEl.textContent = modeTagText;
          const nextHTagCls = 'pill ' + (isErrTag ? 'is-err' : isWarnTag ? 'is-warn' : 'is-accent');
          if (hTagEl.className !== nextHTagCls) hTagEl.className = nextHTagCls;
        }
        for (const tb of catTopicBtns) {
          const set = ownGet(TOPIC_TAG_SETS, tb.dataset.catTopic);
          const isTopicAct = Boolean(catBubbleMode === 'data' && set && set.has(modeTagText));
          tb.classList.toggle('active', isTopicAct);
          const nextAria = isTopicAct ? 'true' : 'false';
          if (tb.getAttribute('aria-pressed') !== nextAria) tb.setAttribute('aria-pressed', nextAria);
        }
        setHtml(hBubBodyEl, bodyHtml);
      } else {
        if (cNameEl && cNameEl.textContent !== labelName) cNameEl.textContent = labelName;
        if (cBubEl && cBubEl.className !== bubbleCls) cBubEl.className = bubbleCls;
        if (cTagEl) {
          if (cTagEl.textContent !== modeTagText) cTagEl.textContent = modeTagText;
          const nextCTagColor = isErrTag ? 'var(--sb-red)' : isWarnTag ? 'var(--sb-amber)' : '';
          if (cTagEl.style.color !== nextCTagColor) cTagEl.style.color = nextCTagColor;
        }
        setHtml(cBubBodyEl, bodyHtml);
      }
    }

    const CAT_BOND_TIERS = [
      { lv: 1, min: 0, title: '初見貓奴' },
      { lv: 2, min: 10, title: '熟絡夥伴' },
      { lv: 3, min: 30, title: '親密戰友' },
      { lv: 4, min: 80, title: '靈魂搭檔' },
      { lv: 5, min: 200, title: '摯愛貓主' },
    ];
    let catPetCount = Math.max(0, Math.min(999999, parseInt(storeGet('agy-sidebar-pet-count') || '0', 10) || 0));
    let lastPetTickMs = 0;
    const catBondTier = n => {
      for (let i = CAT_BOND_TIERS.length - 1; i > 0; i--) {
        if (n >= CAT_BOND_TIERS[i].min) return CAT_BOND_TIERS[i];
      }
      return CAT_BOND_TIERS[0];
    };
    const catBondPillEl = $('cat-bond-pill');
    function syncCatBondTitles() {
      const b = catBondTier(catPetCount);
      const nextTier = CAT_BOND_TIERS[b.lv] || null;
      const nextHint = nextTier ? ('，再摸 ' + (nextTier.min - catPetCount) + ' 次升 Lv.' + (b.lv + 1)) : '（已滿級）';
      const tip = '左鍵摸摸說話 · 右鍵切換貓貓形象 · 羈絆 Lv.' + b.lv + ' ' + b.title + '（已摸摸 ' + catPetCount + ' 次' + nextHint + '）';
      if (catAvatarBtnEl && catAvatarBtnEl.title !== tip) catAvatarBtnEl.title = tip;
      if (catHubBtnEl && catHubBtnEl.title !== tip) catHubBtnEl.title = tip;
      if (catBondPillEl) {
        const pTxt = '♥ Lv.' + b.lv + ' ' + b.title + (catPetCount > 0 ? (' · ' + catPetCount) : '');
        if (catBondPillEl.textContent !== pTxt) catBondPillEl.textContent = pTxt;
        const pTip = '目前羈絆 Lv.' + b.lv + ' ' + b.title + '（已摸摸 ' + catPetCount + ' 次' + nextHint + '）· 點擊聽貓貓回應';
        if (catBondPillEl.title !== pTip) catBondPillEl.title = pTip;
        catBondPillEl.classList.toggle('is-accent', b.lv >= 2);
      }
      return b;
    }
    function recordCatPet() {
      const nowMs = Date.now();
      if (nowMs >= lastPetTickMs && nowMs - lastPetTickMs < 1500) return false;
      lastPetTickMs = nowMs;
      const prevLv = catBondTier(catPetCount).lv;
      catPetCount = Math.min(999999, catPetCount + 1);
      storeSet('agy-sidebar-pet-count', String(catPetCount));
      void postApi('/api/mascot/bond', { petCount: catPetCount }, 3000).catch(() => {});
      const next = syncCatBondTitles();
      if (next.lv > prevLv) {
        triggerCatHappy(3600);
        const upMsg = applySoulVoice('好耶！和主人的羈絆升到 Lv.' + next.lv + '「' + next.title + '」啦，以後也會一直陪著你寫扣喵～');
        speakCat(upMsg, { tag: '羈絆升級', ms: 6500, sound: true });
        pushDesktopPetAlert('羈絆升級', upMsg, 'normal', true);
        if (activeTab === 'cat') showCatToast('羈絆升級：Lv.' + next.lv + ' ' + next.title);
        return true;
      }
      return false;
    }
    catBondPillEl?.addEventListener('click', () => {
      const b = catBondTier(catPetCount);
      const nextTier = CAT_BOND_TIERS[b.lv] || null;
      const msg = nextTier
        ? ('目前和主人的羈絆是 Lv.' + b.lv + '「' + b.title + '」，已經摸摸 ' + catPetCount + ' 次囉，再摸 ' + (nextTier.min - catPetCount) + ' 次就能升到 Lv.' + (b.lv + 1) + ' 喵～')
        : ('和主人的羈絆已經滿級 Lv.' + b.lv + '「' + b.title + '」（累計摸摸 ' + catPetCount + ' 次），本貓最喜歡你啦喵～');
      speakCat(applySoulVoice(msg), { tag: '羈絆進度', ms: 5500, sound: true });
    });
    syncCatBondTitles();

    function bindCatAvatar(btnId) {
      const btn = $(btnId);
      if (!btn) return;
      const imgEl = $(btnId === 'cat-hub-btn' ? 'cat-hub-img' : 'cat-img');
      const setCatPressed = down => {
        if (catPressed === down) return;
        catPressed = down;
        btn.classList.toggle('is-pressed', down);
        const pose = down ? 'pressed' : catResolvedPose;
        const sKey = catResolvedTheme + '-' + pose;
        const activeKey = (!down && catStripActive && catActionStripKey) ? catActionStripKey : '';
        const stripSrc = activeKey ? (mascotAssets?.sprites?.[activeKey] || '') : '';
        if (imgEl) {
          if (stripSrc) {
            const isAct = activeKey.endsWith('-action-strip');
            imgEl.classList.toggle('is-action-strip', isAct);
            imgEl.classList.toggle('is-xuner-anim', !isAct);
            imgEl.style.backgroundImage = 'url("' + stripSrc + '")';
            imgEl.dataset.sprite = activeKey;
            imgEl.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
          } else {
            imgEl.classList.remove('is-xuner-anim', 'is-action-strip');
            if (imgEl.style.backgroundImage) imgEl.style.backgroundImage = '';
            const src = mascotAssets?.sprites?.[sKey] || mascotAssets?.sprites?.[catResolvedTheme + '-idle'];
            if (src && imgEl && imgEl.dataset.sprite !== sKey) { imgEl.dataset.sprite = sKey; imgEl.src = src; }
          }
        }
      };
      btn.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        setCatPressed(true);
        playCatSound('press');
      });
      const releaseCat = (playSnd = false) => {
        if (!catPressed) return;
        setCatPressed(false);
        if (playSnd) playCatSound('release');
      };
      btn.addEventListener('pointerup', () => releaseCat(true));
      btn.addEventListener('pointerleave', () => releaseCat(false));
      btn.addEventListener('pointercancel', () => releaseCat(false));
      btn.addEventListener('click', e => { if (e.detail >= 2) triggerCatHappy(2400); if (!recordCatPet()) cycleCatBubble({ bounce: e.detail === 0 }); });
      btn.addEventListener('contextmenu', e => {
        e.preventDefault();
        cycleCatTheme();
      });
    }
    function cycleCatTheme() {
      const hasCustom = Boolean(mascotAssets?.sprites?.['custom-idle']);
      const pool = hasCustom ? CAT_THEMES : CAT_THEMES.slice(0, -1);
      const cur = prefs.catMascotTheme || 'auto';
      const idx = pool.indexOf(cur);
      const next = pool[(idx >= 0 ? idx + 1 : 0) % pool.length];
      enqueueSettingPatch({ catMascotTheme: next });
      speakCat(applySoulVoice(next === 'auto' ? '已切回「自動跟隨模型」換裝喵！' : ('已換裝為 ' + ownGet(CAT_LABELS, next, next) + ' 喵～')), { mode: 'quote', ms: 3500, sound: true });
    }
    catThemePillEl?.addEventListener('click', cycleCatTheme);
    bindCatAvatar('cat-avatar-btn');
    bindCatAvatar('cat-hub-btn');

    for (const b of catModeBtns) {
      b.addEventListener('click', () => {
        const nextMode = b.dataset.catMode || 'quota';
        if ((nextMode === 'quota' || nextMode === 'turn') && catBubbleMode === nextMode) return;
        if (nextMode === 'quote') speakCat(pickRandomCatQuote(), { mode: 'quote', ms: 0, bounce: false });
        else if (nextMode === 'data') { const info = buildLiveDataChatter(lastData, Date.now()); speakCat(info.text, { tag: info.tag, mode: 'data', ms: 0, bounce: false }); }
        else speakCat('', { mode: nextMode, ms: 0, bounce: false });
      });
    }

    petResetBtn?.addEventListener('click', async () => {
      const btn = petResetBtn;
      if (panelLocked || btn.disabled) return;
      btn.disabled = true;
      try {
        const res = await postApi('/api/mascot/pet/reset-pos', null, 5000);
        const data = await res.json();
        if (data?.ok) {
          if (data.supported !== false) {
            if (prefs.catDesktopPet === false) { prefs.catDesktopPet = true; applyPrefsToDom(); }
            playCatSound('tap');
          }
          showCatToast(data.supported === false ? '懸浮寵物僅支援 Windows 桌面喔喵' : '已喚出並將桌面貓貓重設至右下角喵！');
        } else {
          showCatToast(data?.error || '喚出失敗', true);
        }
      } catch {
        showCatToast('喚出懸浮掛件失敗', true);
      } finally {
        btn.disabled = false;
      }
    });
    $('btn-cat-test-alert')?.addEventListener('click', () => {
      const late = prefs.catLateNightRemind !== false ? buildLateNightReminder(Date.now()) : '';
      const testMsg = late || applySoulVoice('叮咚！測試提醒成功～額度滿血或深夜時間到了我都會這樣叫主人喵！✨');
      const tTag = late ? '深夜護肝' : '測試提醒';
      speakCat(testMsg, { tag: tTag, mode: 'data', ms: 6000, sound: true });
      pushDesktopPetAlert(tTag, testMsg, late ? 'warn' : 'normal', true);
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try {
          void Notification.requestPermission().then(perm => {
            if (perm === 'granted') sendCatNotification('哈基米貓貓測試提醒喵！', testMsg);
          }).catch(() => {});
        } catch {}
      } else {
        sendCatNotification('哈基米貓貓測試提醒喵！', testMsg);
      }
      showCatToast((prefs.catDesktopPet !== false || prefs.catDesktopExternalBridge === true) && prefs.catDesktopDnd === true ? '已於側邊欄測試提醒（桌面掛件勿擾中）' : '已觸發測試提醒喵');
    });

    let catQuotesSaving = false;
    let lastQuoteListArr = null;
    let lastQuoteListSig = '';
    function isDefaultCatQuotes() {
      if (catQuotes.length !== CAT_DEFAULT_QUOTES.length) return false;
      for (let i = 0; i < catQuotes.length; i++) if (catQuotes[i] !== CAT_DEFAULT_QUOTES[i]) return false;
      return true;
    }
    function renderCatQuoteList() {
      const listEl = catQuoteListEl;
      if (catQuotes === lastQuoteListArr && listEl?.children.length) return;
      const qSig = catQuotes.join('\\u0001');
      if (qSig === lastQuoteListSig && listEl?.children.length) { lastQuoteListArr = catQuotes; return; }
      lastQuoteListArr = catQuotes;
      lastQuoteListSig = qSig;
      if (catQuoteCountEl) {
        const nextQTxt = catQuotes.length >= 45 ? (catQuotes.length + '/60 句') : (catQuotes.length + ' 句');
        if (catQuoteCountEl.textContent !== nextQTxt) catQuoteCountEl.textContent = nextQTxt;
        const nextQCls = 'pill mono' + (catQuotes.length >= 55 ? ' is-warn' : '');
        if (catQuoteCountEl.className !== nextQCls) catQuoteCountEl.className = nextQCls;
        const nextQTip = '目前已收錄 ' + catQuotes.length + ' / 60 句語錄';
        if (catQuoteCountEl.title !== nextQTip) catQuoteCountEl.title = nextQTip;
      }
      const isDefQ = isDefaultCatQuotes();
      const nextQResetOp = isDefQ ? '0.52' : '';
      if (catQuoteResetBtn) {
        if (catQuoteResetBtn.style.opacity !== nextQResetOp) catQuoteResetBtn.style.opacity = nextQResetOp;
        const nextQResetTip = isDefQ ? '目前已是內建繁體中文貓貓語錄' : '還原內建繁體中文貓貓語錄';
        if (catQuoteResetBtn.title !== nextQResetTip) catQuoteResetBtn.title = nextQResetTip;
      }
      if (!listEl) return;
      const canDel = catQuotes.length > 1;
      let listHtml = '';
      for (let idx = 0; idx < catQuotes.length; idx++) {
        listHtml += '<div class="cat-quote-item">'
          + '<span class="cat-quote-text" role="button" tabindex="0" data-cat-say="' + idx + '" title="點擊讓貓貓立刻說這句">' + escapeHtml(catQuotes[idx]) + '</span>'
          + (canDel ? '<button type="button" class="cat-quote-del" data-cat-del="' + idx + '" title="刪除此語錄" aria-label="刪除此語錄">✕</button>' : '')
          + '</div>';
      }
      if (catLastQuoteIdx >= catQuotes.length) catLastQuoteIdx = -1;
      if (catQuoteAddBtn) {
        const atCap = catQuotes.length >= 60;
        const nextAddTip = atCap ? '語錄本已達 60 句上限' : '新增自訂語錄（按 Enter 鍵亦可送出）';
        if (catQuoteAddBtn.title !== nextAddTip) catQuoteAddBtn.title = nextAddTip;
        const nextAddOp = atCap ? '0.52' : '';
        if (catQuoteAddBtn.style.opacity !== nextAddOp) catQuoteAddBtn.style.opacity = nextAddOp;
      }
      activeQuoteEl = null;
      setHtml(listEl, listHtml);
    }

    async function persistCatQuotes(nextQuotes, toastMsg, { onSuccess = null } = {}) {
      if (panelLocked || catQuotesSaving) return false;
      resetQuotesArmer.disarm();
      catQuotesSaving = true;
      const addBtn = catQuoteAddBtn;
      if (addBtn) addBtn.disabled = true;
      try {
        const res = await postApi('/api/mascot/quotes/save', { quotes: nextQuotes }, 6000);
        const data = await res.json();
        if (!data?.ok || !Array.isArray(data.quotes)) { showCatToast(data?.error || '儲存失敗', true); return false; }
        catQuotes = data.quotes;
        renderCatQuoteList();
        if (onSuccess) onSuccess();
        showCatToast(toastMsg);
        return true;
      } catch {
        showCatToast('語錄儲存失敗', true);
        return false;
      } finally {
        catQuotesSaving = false;
        if (addBtn) addBtn.disabled = false;
      }
    }

    $('btn-cat-quote-rand')?.addEventListener('click', () => {
      const q = pickRandomCatQuote();
      highlightCatQuoteItem(catLastQuoteIdx, true);
      speakCat(q, { mode: 'quote', ms: 7000, bounce: true, sound: true });
      pushDesktopPetAlert('貓貓語錄', q, 'normal', true);
    });
    catQuoteAddBtn?.addEventListener('click', () => {
      if (catQuotesSaving) return;
      const inp = catQuoteInputEl;
      const val = String(inp?.value || '').replace(CTRL_WS_RE, ' ').trim().slice(0, 120);
      if (!val) { inp?.focus(); return; }
      if (catQuotes.length >= 60) { showCatToast('語錄本已達 60 句上限喵', true); return; }
      const dupIdx = catQuotes.indexOf(val);
      if (dupIdx >= 0) { highlightCatQuoteItem(dupIdx, true); showCatToast('這句語錄已經存在囉喵'); return; }
      void persistCatQuotes([val, ...catQuotes], '已新增貓貓語錄喵', {
        onSuccess: () => {
          inp.value = '';
          inp.focus();
          const listEl = catQuoteListEl;
          if (listEl) listEl.scrollTop = 0;
          highlightCatQuoteItem(0, false);
        },
      });
    });
    catQuoteInputEl?.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); catQuoteAddBtn?.click(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.value = ''; e.currentTarget.blur(); }
    });
    catQuoteListEl?.addEventListener('click', e => {
      if (panelLocked) return;
      const del = e.target.closest('[data-cat-del]');
      if (del) {
        const idx = Number(del.dataset.catDel);
        if (catQuotesSaving || catQuotes.length <= 1 || !Number.isInteger(idx) || idx < 0 || idx >= catQuotes.length) return;
        const next = catQuotes.slice();
        next.splice(idx, 1);
        void persistCatQuotes(next, '已刪除語錄');
        return;
      }
      const say = e.target.closest('[data-cat-say]');
      if (say) {
        const idx = Number(say.dataset.catSay);
        if (catQuotes[idx]) {
          highlightCatQuoteItem(idx, false);
          const _qSpoken = renderCatQuote(catQuotes[idx]); speakCat(_qSpoken, { mode: 'quote', ms: 7000, bounce: true, sound: true }); pushDesktopPetAlert('貓貓語錄', _qSpoken, 'normal', true);
        }
      }
    });
    catQuoteListEl?.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const say = e.target.closest('[data-cat-say]');
      if (!say) return;
      e.preventDefault();
      say.click();
    });
    catQuoteResetBtn?.addEventListener('click', async () => {
      const btn = catQuoteResetBtn;
      if (panelLocked || btn.disabled || catQuotesSaving) return;
      if (isDefaultCatQuotes()) {
        showCatToast('目前已是預設貓貓語錄喵');
        return;
      }
      if (!resetQuotesArmer.isArmed()) { resetQuotesArmer.arm(); return; }
      resetQuotesArmer.disarm();
      btn.disabled = true;
      try {
        const res = await postApi('/api/mascot/quotes/reset', null, 6000);
        if (panelLocked) return;
        const data = await res.json();
        if (panelLocked) return;
        if (data?.ok && Array.isArray(data.quotes)) {
          catQuotes = data.quotes;
          renderCatQuoteList();
          showCatToast('已還原預設貓貓語錄喵');
        } else {
          showCatToast(data?.error || '還原失敗', true);
        }
      } catch {
        if (!panelLocked) showCatToast('還原失敗', true);
      } finally {
        btn.disabled = false;
      }
    });

    async function transcodeToWavDataUri(file) {
      const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if ((!OfflineCtx && !Ctx) || typeof file?.arrayBuffer !== 'function') return null;
      let ctx = null;
      try {
        const raw = await file.arrayBuffer();
        ctx = OfflineCtx ? new OfflineCtx(1, 1, 44100) : new Ctx();
        const audioBuf = await ctx.decodeAudioData(raw);
        if (!audioBuf || !audioBuf.length) return null;
        const srcRate = audioBuf.sampleRate || 44100;
        let dstRate = Math.min(22050, srcRate);
        let dstLen = Math.max(1, Math.round(audioBuf.length * (dstRate / srcRate)));
        if (44 + dstLen * 2 > 512 * 1024) {
          dstRate = Math.min(11025, srcRate);
          dstLen = Math.max(1, Math.round(audioBuf.length * (dstRate / srcRate)));
        }
        const byteLen = 44 + dstLen * 2;
        if (byteLen > 512 * 1024) return null;
        let monoSamples = null;
        if (OfflineCtx) {
          const renderCtx = new OfflineCtx(1, dstLen, dstRate);
          const srcNode = renderCtx.createBufferSource();
          srcNode.buffer = audioBuf;
          srcNode.connect(renderCtx.destination);
          srcNode.start(0);
          const rendered = await renderCtx.startRendering();
          monoSamples = rendered.getChannelData(0);
          dstLen = monoSamples.length;
          if (44 + dstLen * 2 > 512 * 1024) return null;
        }
        const out = new ArrayBuffer(44 + dstLen * 2);
        const view = new DataView(out);
        const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
        writeStr(0, 'RIFF'); view.setUint32(4, 36 + dstLen * 2, true); writeStr(8, 'WAVE');
        writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
        view.setUint32(24, dstRate, true); view.setUint32(28, dstRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        writeStr(36, 'data'); view.setUint32(40, dstLen * 2, true);
        if (monoSamples) {
          for (let i = 0; i < dstLen; i++) {
            const clamped = Math.max(-1, Math.min(1, monoSamples[i]));
            view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
          }
        } else {
          const chCount = audioBuf.numberOfChannels || 1;
          const ch0 = audioBuf.getChannelData(0);
          const ch1 = chCount > 1 ? audioBuf.getChannelData(1) : null;
          const ratio = srcRate / dstRate;
          for (let i = 0; i < dstLen; i++) {
            const pos = i * ratio;
            const i0 = Math.min(audioBuf.length - 1, Math.floor(pos));
            const i1 = Math.min(audioBuf.length - 1, i0 + 1);
            const frac = pos - i0;
            const s0 = ch1 ? (ch0[i0] + ch1[i0]) * 0.5 : ch0[i0];
            const s1 = ch1 ? (ch0[i1] + ch1[i1]) * 0.5 : ch0[i1];
            const clamped = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
            view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
          }
        }
        const bytes = new Uint8Array(out);
        const chunks = [];
        for (let i = 0; i < bytes.length; i += 0x8000) {
          chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
        }
        return 'data:audio/wav;base64,' + btoa(chunks.join(''));
      } catch {
        return null;
      } finally {
        try { await ctx?.close?.(); } catch {}
      }
    }
    function bindCustomSoundPicker(btnId, fileId, field, label) {
      const btn = $(btnId);
      const fileEl = $(fileId);
      btn?.addEventListener('click', () => { if (!panelLocked && !btn.disabled) fileEl?.click(); });
      fileEl?.addEventListener('change', async e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || panelLocked || btn?.disabled) return;
        if (file.size === 0) { showCatToast('音效檔是空的喔喵', true); return; }
        if (file.size > 512 * 1024) { showCatToast('音效檔需小於 512KB 喵', true); return; }
        if (btn) btn.disabled = true;
        const uploadUri = async (dataUri) => {
          try {
            const res = await postApi('/api/mascot/sounds', { [field]: dataUri }, 8000);
            if (panelLocked) return;
            const data = await res.json();
            if (panelLocked) return;
            if (!data?.ok) { showCatToast(data?.error || '設定音效失敗', true); return; }
            catHasCustomPress = Boolean(data.hasCustomPress);
            catHasCustomRelease = Boolean(data.hasCustomRelease);
            catHasCustomDone = Boolean(data.hasCustomDone);
            applyMascotAudio(data.sounds);
            syncMascotThumbsAndMeta();
            playCatSound(field);
            showCatToast('已更新' + label + '喵');
          } catch {
            if (!panelLocked) showCatToast('上傳音效失敗', true);
          } finally {
            if (btn) btn.disabled = false;
          }
        };
        const isWav = /wav/i.test(file.type || '') || /\\.wav$/i.test(file.name || '');
        const wavUri = isWav ? null : await transcodeToWavDataUri(file);
        if (panelLocked) { if (btn) btn.disabled = false; return; }
        if (wavUri) { await uploadUri(wavUri); return; }
        const reader = new FileReader();
        const onReadFail = () => { if (btn) btn.disabled = false; showCatToast('讀取音效檔失敗', true); };
        reader.onerror = onReadFail;
        reader.onabort = onReadFail;
        reader.onload = () => { void uploadUri(String(reader.result || '')); };
        try { reader.readAsDataURL(file); } catch { onReadFail(); }
      });
    }
    catSoulPillEl?.addEventListener('click', () => {
      if (panelLocked) return;
      const p = Object.hasOwn(CAT_SOUL_GREET, prefs.catSoulPersona) ? prefs.catSoulPersona : 'catgirl';
      playCatSound('tap');
      speakCat(formatCatLine(CAT_SOUL_GREET[p]), { tag: ownGet(CAT_SOUL_NAMES, p, '靈魂語氣'), mode: 'quote', ms: 6000 });
    });
    sndBadgeEl?.addEventListener('click', () => {
      if (panelLocked) return;
      if (prefs.catMascotSound === false) { showCatToast('目前已靜音，開啟音效即可試聽喵'); return; }
      if (!catHasCustomPress && !catHasCustomRelease && catHasCustomDone) {
        playCatSound('done');
      } else if (!catHasCustomPress && !catHasCustomRelease && prefs.catSoundPreset === 'knock') {
        playCatSound('tap');
      } else if (!catHasCustomPress && catHasCustomRelease) {
        playCatSound('release');
      } else {
        playCatSound('press');
        clearTimeout(auditionReleaseTimer);
        auditionReleaseTimer = setTimeout(() => { auditionReleaseTimer = null; if (!panelLocked && !document.hidden && prefs.catMascotSound !== false) playCatSound('release'); }, 160);
      }
      triggerCatBounce();
      showCatToast('試聽音效中喵～');
    });
    bindCustomSoundPicker('btn-cat-snd-press', 'cat-file-press', 'press', '按下音效');
    bindCustomSoundPicker('btn-cat-snd-release', 'cat-file-release', 'release', '鬆開音效');
    bindCustomSoundPicker('btn-cat-snd-done', 'cat-file-done', 'done', '提醒音效');
    sndResetBtn?.addEventListener('click', async () => {
      const btn = sndResetBtn;
      if (panelLocked || btn.disabled) return;
      if (!catHasCustomPress && !catHasCustomRelease && !catHasCustomDone) { showCatToast(prefs.catSoundPreset === 'knock' ? '目前已是預設敲擊音效喵' : '目前已是預設小黃鴨音效喵'); return; }
      if (!resetSoundsArmer.isArmed()) { resetSoundsArmer.arm(); return; }
      resetSoundsArmer.disarm();
      btn.disabled = true;
      try {
        const res = await postApi('/api/mascot/sounds', { press: '', release: '', done: '' }, 6000);
        if (panelLocked) return;
        const data = await res.json();
        if (panelLocked) return;
        if (data?.ok) {
          catHasCustomPress = false;
          catHasCustomRelease = false;
          catHasCustomDone = false;
          applyMascotAudio(data.sounds);
          syncMascotThumbsAndMeta();
          playCatSound('tap');
          showCatToast('已還原內建預設音效喵');
        } else {
          showCatToast(data?.error || '還原失敗', true);
        }
      } catch {
        if (!panelLocked) showCatToast('還原失敗', true);
      } finally {
        btn.disabled = false;
      }
    });

    $('cat-name')?.addEventListener('click', e => { e.stopPropagation(); switchTab('cat'); });
    function cycleCatBubble({ bounce = false } = {}) {
      if (catBubbleMode === 'quota') {
        const info = buildLiveDataChatter(lastData, Date.now());
        speakCat(info.text, { tag: info.tag, mode: 'data', ms: 7000, bounce });
      } else if (catBubbleMode === 'data') {
        speakCat(pickRandomCatQuote(), { mode: 'quote', ms: 7000, bounce });
      } else {
        speakCat('', { mode: 'quota', ms: 0, bounce });
      }
    }
    for (const bid of ['cat-bubble', 'cat-hub-bubble']) {
      const bel = $(bid);
      bel?.addEventListener('click', () => { playCatSound('tap'); cycleCatBubble({ bounce: true }); });
      bel?.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); playCatSound('tap'); cycleCatBubble({ bounce: true }); }
      });
    }
    const catTopicBtns = $$('[data-cat-topic]');
    const USAGE_TOPICS = new Set(['avgCache', 'tokens', 'model']);
    function syncCatTopicButtons() {
      const usageOff = prefs.showUsageActivity === false && prefs.showModelUsage === false;
      const flowOff = prefs.showGoogleFlow === false || !lastData?.googleFlow || isFlowUninitialized(lastData.googleFlow);
      for (const tb of catTopicBtns) {
        const k = tb.dataset.catTopic;
        if (USAGE_TOPICS.has(k) && tb.hidden !== usageOff) tb.hidden = usageOff;
        else if (k === 'flow' && tb.hidden !== flowOff) tb.hidden = flowOff;
      }
    }
    syncCatTopicButtons();
    for (const btn of catTopicBtns) {
      btn.addEventListener('click', () => {
        if (panelLocked) return;
        const topic = btn.dataset.catTopic;
        if (USAGE_TOPICS.has(topic) && prefs.showUsageActivity === false && prefs.showModelUsage === false) return;
        if (topic === 'flow' && (prefs.showGoogleFlow === false || !lastData?.googleFlow || isFlowUninitialized(lastData.googleFlow))) return;
        const info = buildLiveDataChatter(lastData, Date.now(), topic);
        speakCat(info.text, { tag: info.tag, mode: 'data', ms: 8000, bounce: true, sound: true });
      });
    }

    // 視窗可見時才啟動主動播報計時器，隱藏或鎖定時徹底停止（零背景計時器開銷）
    let catChatterTimer = null;
    let catChatterIntervalMs = 0;
    let lastLatePetMs = 0;
    function stopCatChatter() {
      if (catChatterTimer) { clearInterval(catChatterTimer); catChatterTimer = null; catChatterIntervalMs = 0; }
    }
    function syncCatChatterTimer() {
      const catVisible = activeTab === 'cat' || (activeTab === 'stats' && prefs.showCatMascot !== false);
      if (document.hidden || isSidebarCollapsed() || panelLocked || prefs.catAutoChatter === false || !catVisible) { stopCatChatter(); return; }
      const targetMs = onBatteryPower ? 90000 : 45000;
      if (catChatterTimer && catChatterIntervalMs === targetMs) return;
      stopCatChatter();
      catChatterIntervalMs = targetMs;
      catChatterTimer = setInterval(() => {
        if (document.hidden || isSidebarCollapsed() || panelLocked || prefs.catAutoChatter === false || (activeTab !== 'cat' && (activeTab !== 'stats' || prefs.showCatMascot === false))) { stopCatChatter(); return; }
        const now = Date.now();
        if (now < lastManualSpeakMs) lastManualSpeakMs = 0;
        if (now - lastManualSpeakMs < 15000) return;
        const late = prefs.catLateNightRemind !== false ? buildLateNightReminder(now) : '';
        if (late && Math.random() < 0.55) {
          speakCat(late, { tag: '深夜護肝', mode: 'data', ms: 9000, bounce: false, auto: true });
          if ((prefs.catDesktopPet !== false || prefs.catDesktopExternalBridge === true) && prefs.catDesktopDnd !== true && (now < lastLatePetMs || now - lastLatePetMs >= 15 * 60_000)) {
            lastLatePetMs = now;
            pushDesktopPetAlert('深夜護肝', late, 'warn', false);
          }
        } else if (Math.random() < 0.65) {
          const info = buildLiveDataChatter(lastData, now);
          speakCat(info.text, { tag: info.tag, mode: 'data', ms: 9000, bounce: false, auto: true });
        } else {
          speakCat(pickRandomCatQuote(), { mode: 'quote', ms: 9000, bounce: false, auto: true });
        }
      }, targetMs);
    }

    applyPrefsToDom();
    document.documentElement.classList.remove('sb-boot');
    void refresh();
  })();
  </script>
</body>
</html>`;
  const rawLines = rawHtml.split('\n');
  const outLines = [];
  let inScript = false;
  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i].trim();
    if (!l) continue;
    if (l === '<script>') { inScript = true; outLines.push(l); continue; }
    if (l === '</script>') { inScript = false; outLines.push(l); continue; }
    if (inScript && l.startsWith('//')) continue;
    if (!inScript && l.startsWith('<!--') && l.endsWith('-->')) continue;
    if (l.startsWith('/*') && l.endsWith('*/')) continue;
    outLines.push(l);
  }
  _cachedHtmlVer = safeVersion;
  _cachedHtmlOut = outLines.join('\n');
  return _cachedHtmlOut;
}

let _cachedAssetsVer = '';
let _cachedAssetsOut = null;
export function createSidebarAssets(opts) {
  const version = opts?.version ?? '1.0.579';
  const safeVersion = sanitizeVersion(version, '1.0.579');
  if (_cachedAssetsOut && safeVersion === _cachedAssetsVer) return _cachedAssetsOut;
  const full = createSidebarHtml({ version: safeVersion });
  const styleStart = full.indexOf('<style>');
  const styleEnd = full.indexOf('</style>');
  const scriptStart = full.indexOf('<script>');
  const scriptEnd = full.lastIndexOf('</script>');
  if (styleStart < 0 || styleEnd < 0 || scriptStart < 0 || scriptEnd < 0) {
    _cachedAssetsVer = safeVersion;
    _cachedAssetsOut = Object.freeze({ html: full, css: '', js: '' });
    return _cachedAssetsOut;
  }
  const css = full.slice(styleStart + 7, styleEnd).trim();
  const js = full.slice(scriptStart + 8, scriptEnd).trim();
  const bootCss = '<style id="sb-boot-css">html,body{margin:0;padding:0;color-scheme:light dark;background:var(--background,transparent);color:var(--foreground,CanvasText)}html.sb-boot .app{opacity:0}</style>';
  const headPrefix = full.slice(0, styleStart).replace('<title>哈基米</title>', `<title>哈基米</title>\n${bootCss}`);
  const html = headPrefix
    + `<link rel="stylesheet" href="/assets/sidebar.css?v=${PANEL_VERSION}" />`
    + full.slice(styleEnd + 8, scriptStart)
    + `<script src="/assets/sidebar.js?v=${PANEL_VERSION}" defer></script>`
    + full.slice(scriptEnd + 9);
  _cachedAssetsVer = safeVersion;
  _cachedAssetsOut = Object.freeze({ html, css, js });
  return _cachedAssetsOut;
}
