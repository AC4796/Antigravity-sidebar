import { DEFAULT_SETTINGS } from './settings.mjs';
import { createUsagePresentation } from './usage_ui.mjs';

export const PANEL_VERSION = 8;

export function createSidebarHtml({ version = '1.3.4' } = {}) {
  const safeVersion = String(version).replace(/[<>&"]/g, '');
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Antigravity 側邊欄監控</title>
  <script src="/preload.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0;
      background: var(--background, #141414);
      color: var(--foreground, #ebebeb);
      font-family: "PingFang TC", "Noto Sans TC", "Microsoft JhengHei UI", "Microsoft JhengHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px; line-height: 1.45;
      -webkit-font-smoothing: antialiased;
      scrollbar-width: thin;
    }
    body {
      --sb-bg: var(--background, #141414);
      --sb-fg: var(--foreground, #ebebeb);
      --sb-muted: var(--muted-foreground, #8e8e93);
      --sb-card: color-mix(in srgb, var(--foreground, #ebebeb) 3%, var(--background, #141414));
      --sb-card-elev: color-mix(in srgb, var(--foreground, #ebebeb) 11%, var(--background, #141414));
      --sb-border: color-mix(in srgb, var(--border, rgba(142, 142, 147, 0.24)) 80%, transparent);
      --sb-border-strong: color-mix(in srgb, var(--foreground, #ebebeb) 18%, transparent);
      --sb-hover: color-mix(in srgb, var(--foreground, #ebebeb) 6%, transparent);
      --sb-diag-bg: color-mix(in srgb, var(--foreground, #ebebeb) 7%, var(--background, #141414));
      --sb-accent: #388bfd;
      --sb-accent-soft: color-mix(in srgb, #388bfd 16%, transparent);
      --sb-green: #4ea84e;
      --sb-amber: #d4940a;
      --sb-red: #e06c75;
      --seg-turn0: #d4940a;
      --seg-read: #388bfd;
      --seg-think: #00b386;
      --seg-out: #e86a24;
      --sb-track: rgba(142, 142, 147, 0.24);
      --gap: 10px;
      --pad: 12px;
      --radius: 10px;
    }
    body[data-density="standard"] { --gap: 13px; --pad: 14px; }
    .app {
      padding: 10px;
      display: flex; flex-direction: column; gap: var(--gap);
      max-width: 480px; margin: 0 auto;
    }
    .topbar { display: flex; align-items: center; gap: 6px; }
    .tabs {
      flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px;
      background: var(--sb-card); border: 1px solid var(--sb-border); border-radius: 9px;
    }
    .tab-btn {
      appearance: none; border: 0; background: transparent; color: var(--sb-muted);
      font: inherit; font-size: 12.5px; font-weight: 600;
      padding: 5px 10px; border-radius: 6px; cursor: pointer;
      transition: background 0.15s, color 0.15s;
    }
    .tab-btn:hover { color: var(--sb-fg); }
    .tab-btn[aria-selected="true"] {
      background: var(--sb-card-elev); color: var(--sb-fg);
      box-shadow: inset 0 0 0 1px var(--sb-border-strong);
    }
    .icon-btn {
      appearance: none; border: 1px solid var(--sb-border); background: var(--sb-card); color: var(--sb-muted);
      width: 32px; height: 32px; border-radius: 9px;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; flex-shrink: 0; transition: background 0.15s, color 0.15s, border-color 0.15s;
    }
    .icon-btn:hover { background: var(--sb-hover); color: var(--sb-fg); border-color: var(--sb-border-strong); }
    .icon-btn.spinning svg { animation: spin 0.7s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    .view-stack { display: flex; flex-direction: column; gap: var(--gap); }
    .card {
      background: var(--sb-card); border: 1px solid var(--sb-border); border-radius: var(--radius);
      padding: var(--pad); display: flex; flex-direction: column; gap: 9px;
    }
    .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 20px; }
    .card-title-group { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .card-title-icon { color: var(--sb-muted); display: inline-flex; flex-shrink: 0; }
    .card-title { font-size: 12px; font-weight: 600; color: var(--sb-muted); letter-spacing: 0.02em; }
    .pill {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 500;
      background: var(--sb-hover); color: var(--sb-muted); border: 1px solid var(--sb-border);
      max-width: 175px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .pill.is-accent { background: var(--sb-accent-soft); color: var(--sb-accent); border-color: transparent; }
    .pill.is-ok { background: rgba(63, 185, 80, 0.14); color: var(--sb-green); border-color: transparent; }
    .mono { font-variant-numeric: tabular-nums; font-feature-settings: "tnum"; }

    .alert-box {
      border-radius: var(--radius); padding: 10px 12px; border: 1px solid var(--sb-border);
      font-size: 12px; display: flex; flex-direction: column; gap: 5px;
    }
    .alert-box.is-error { border-color: rgba(240, 106, 114, 0.42); background: rgba(240, 106, 114, 0.1); }
    .alert-box.is-warning { border-color: rgba(229, 169, 60, 0.42); background: rgba(229, 169, 60, 0.1); }
    .alert-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .alert-title { font-weight: 600; }
    .alert-detail { color: var(--sb-muted); word-break: break-word; }
    .alert-diag {
      padding: 6px 8px; border-radius: 6px; background: var(--sb-diag-bg);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px; color: var(--sb-muted); word-break: break-all; max-height: 90px; overflow-y: auto;
    }
    .mini-btn {
      appearance: none; border: 1px solid var(--sb-border-strong); background: var(--sb-card); color: var(--sb-fg);
      font: inherit; font-size: 11px; padding: 2px 8px; border-radius: 6px; cursor: pointer;
    }
    .mini-btn:hover { background: var(--sb-hover); }

    .ctx-main { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .ctx-pct { font-size: 24px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.15; }
    .ctx-pct.tone-warning { color: var(--sb-amber); }
    .ctx-pct.tone-error { color: var(--sb-red); }
    .ctx-sub { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; font-size: 11.5px; color: var(--sb-muted); }
    .ctx-hint {
      font-size: 11.5px; padding: 5px 8px; border-radius: 7px;
      border: 1px solid var(--sb-border); color: var(--sb-muted); background: var(--sb-hover);
    }
    .ctx-hint.tone-warning { border-color: rgba(229, 169, 60, 0.35); background: rgba(229, 169, 60, 0.1); color: var(--sb-amber); }
    .ctx-hint.tone-error { border-color: rgba(240, 106, 114, 0.38); background: rgba(240, 106, 114, 0.1); color: var(--sb-red); }
    .ctx-bar { height: 7px; border-radius: 999px; background: var(--sb-track); overflow: hidden; display: flex; }
    .ctx-seg { height: 100%; transition: width 0.25s ease; }
    .ctx-seg.turn0 { background: var(--seg-turn0); }
    .ctx-seg.read { background: var(--seg-read); }
    .ctx-seg.think { background: var(--seg-think); }
    .ctx-seg.out { background: var(--seg-out); }

    .ctx-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .ctx-cell { background: var(--sb-hover); border-radius: 8px; padding: 6px 7px; display: flex; flex-direction: column; gap: 1px; }
    .ctx-cell-label { display: flex; align-items: center; gap: 5px; font-size: 11px; color: var(--sb-muted); }
    .ctx-cell-val { font-size: 12.5px; font-weight: 600; }
    .ctx-cell-pct { font-size: 10.5px; color: var(--sb-muted); }
    .dot { display: inline-block; width: 7px; height: 7px; border-radius: 2px; flex-shrink: 0; }

    .meta-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding-top: 8px; border-top: 1px solid var(--sb-border); font-size: 12px;
    }
    .meta-label { display: flex; align-items: center; gap: 6px; color: var(--sb-muted); }
    .meta-val { display: flex; align-items: center; gap: 6px; font-weight: 500; }
    .cache-meter {
      display: inline-block; width: 52px; height: 5px; border-radius: 999px;
      background: var(--sb-track); overflow: hidden;
    }
    .cache-meter-fill { display: block; height: 100%; width: 0%; border-radius: 999px; transition: width 0.25s ease; }

    .turn-grid {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;
      padding-top: 8px; border-top: 1px solid var(--sb-border);
    }
    .turn-item { display: flex; flex-direction: column; gap: 1px; }
    .turn-item-label { font-size: 11px; color: var(--sb-muted); }
    .turn-item-val { font-size: 12px; font-weight: 600; }

    .quota-list { display: flex; flex-direction: column; gap: 9px; }
    .quota-group { display: flex; flex-direction: column; gap: 4px; }
    .quota-group + .quota-group { padding-top: 8px; border-top: 1px solid var(--sb-border); }
    .quota-group-title { font-size: 12px; font-weight: 600; }
    .quota-bucket { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; padding: 2px 0; }
    .quota-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
    .quota-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .quota-reset { font-size: 11px; color: var(--sb-muted); }
    .quota-pct { font-weight: 600; min-width: 34px; text-align: right; }
    .quota-bar-track {
      display: inline-block; width: 68px; height: 5px; border-radius: 999px;
      background: var(--sb-track); overflow: hidden;
    }
    .quota-bar-fill { display: block; height: 100%; border-radius: 999px; }

    .seg-controls {
      display: inline-flex; gap: 2px; background: var(--sb-hover);
      padding: 2px; border-radius: 7px; border: 1px solid var(--sb-border);
    }
    .seg-btn {
      appearance: none; border: 0; background: transparent; color: var(--sb-muted);
      font: inherit; font-size: 11px; padding: 3px 8px; border-radius: 5px; cursor: pointer;
      transition: background 0.15s, color 0.15s;
    }
    .seg-btn:hover:not(:disabled) { color: var(--sb-fg); }
    .seg-btn.active {
      background: var(--sb-card-elev); color: var(--sb-fg); font-weight: 600;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
    }
    .seg-btn:disabled { opacity: 0.35; cursor: default; }

    .usage-card-body { display: flex; flex-direction: column; gap: 8px; min-width: 0; container-type: inline-size; container-name: usage; font-variant-numeric: tabular-nums; }
    .usage-empty, .usage-note, .usage-foot, .usage-total > span { font-size: 11.5px; color: var(--sb-muted); }
    .usage-totals { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    .usage-total { display: flex; flex-direction: column; min-width: 0; }
    .usage-total > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .usage-total > b { overflow: hidden; text-overflow: ellipsis; font-size: 13px; font-weight: 600; white-space: nowrap; color: color-mix(in srgb, var(--foreground, #ebebeb) 88%, transparent); }
    .usage-heat { --usage-cell: 10px; display: flex; justify-content: flex-end; gap: 2px; width: fit-content; max-width: 100%; padding-top: 14px; overflow: hidden; }
    .usage-heat-col { position: relative; flex: none; display: flex; flex-direction: column; gap: 2px; }
    .usage-heat-month { position: absolute; left: 0; top: -14px; font-size: 10px; line-height: 12px; white-space: nowrap; color: var(--sb-muted); }
    .usage-heat-col:nth-last-child(-n+2) .usage-heat-month { left: auto; right: 0; }
    .usage-cell { display: block; flex: none; width: var(--usage-cell, 8px); height: var(--usage-cell, 8px); border-radius: 2px; background: color-mix(in srgb, var(--foreground, #ebebeb) 9%, transparent); }
    .usage-heat[data-scale="week"] .usage-cell { height: calc(7 * var(--usage-cell) + 12px); }
    .usage-cell[data-level="1"] { background: color-mix(in srgb, #388bfd 30%, transparent); }
    .usage-cell[data-level="2"] { background: color-mix(in srgb, #388bfd 52%, transparent); }
    .usage-cell[data-level="3"] { background: color-mix(in srgb, #388bfd 76%, transparent); }
    .usage-cell[data-level="4"] { background: #388bfd; }
    .usage-cell[data-future] { visibility: hidden; }
    @container usage (width < 634px) { .usage-heat-col:nth-last-child(n+40) { display: none; } }
    @container usage (width < 466px) { .usage-heat-col:nth-last-child(n+27) { display: none; } }
    @container usage (width < 310px) { .usage-heat-col:nth-last-child(n+22) { display: none; } }
    @container usage (width < 250px) { .usage-heat-col:nth-last-child(n+18) { display: none; } }
    @container usage (width < 202px) { .usage-heat-col:nth-last-child(n+14) { display: none; } }
    .usage-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .usage-foot > :first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .usage-legend { display: inline-flex; flex-shrink: 0; align-items: center; gap: 3px; }
    .usage-nav { display: flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--sb-muted); }
    .usage-nav button { flex: none; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: inherit; font: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
    .usage-nav button:hover:enabled { color: var(--sb-fg); background: var(--sb-hover); }
    .usage-nav button:disabled { opacity: .35; cursor: default; }
    .usage-range { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .usage-nav-total { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; margin-left: auto; white-space: nowrap; color: color-mix(in srgb, var(--foreground, #ebebeb) 88%, transparent); }
    .usage-bars { display: flex; gap: 3px; height: 72px; margin-bottom: 14px; border-bottom: 1px solid var(--sb-border); }
    .usage-bar { position: relative; flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; }
    .usage-bar-stack { display: flex; flex-direction: column-reverse; width: 100%; max-width: 16px; min-height: 2px; border-radius: 2px 2px 0 0; overflow: hidden; }
    .usage-bar-x { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); font-size: 9.5px; line-height: 14px; white-space: nowrap; color: var(--sb-muted); }
    .usage-models { display: flex; flex-direction: column; gap: 5px; }
    .usage-model { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto auto; align-items: center; column-gap: 8px; font-size: 12px; }
    .usage-dot { width: 10px; height: 10px; border-radius: 3px; }
    .usage-model-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--sb-fg); }
    .usage-model-share { min-width: 30px; text-align: right; color: var(--sb-muted); }
    .usage-model-tokens { min-width: 40px; text-align: right; white-space: nowrap; font-weight: 500; color: color-mix(in srgb, var(--foreground, #ebebeb) 88%, transparent); }

    /* 配置面板 */
    .settings-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 2px 0; }
    .settings-banner-text { font-size: 11.5px; color: var(--sb-muted); }
    .preset-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .preset-btn {
      appearance: none; text-align: left; cursor: pointer;
      border: 1px solid var(--sb-border); background: var(--sb-hover); color: var(--sb-fg);
      border-radius: 9px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px;
      transition: border-color 0.15s, background 0.15s;
    }
    .preset-btn:hover { border-color: var(--sb-border-strong); }
    .preset-btn.active { border-color: var(--sb-accent); background: var(--sb-accent-soft); }
    .preset-title { font-size: 12px; font-weight: 600; }
    .preset-desc { font-size: 10.5px; color: var(--sb-muted); }

    .live-preview {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 8px 10px; border-radius: 8px; background: var(--sb-hover); border: 1px dashed var(--sb-border-strong);
      font-size: 11.5px;
    }
    .live-preview-item { display: inline-flex; align-items: center; gap: 6px; }

    .setting-list { display: flex; flex-direction: column; }
    .setting-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 0; }
    .setting-row:first-child { padding-top: 2px; }
    .setting-row:last-child { padding-bottom: 2px; }
    .setting-row + .setting-row { border-top: 1px solid var(--sb-border); }
    .setting-info { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .setting-name { font-size: 12.5px; font-weight: 500; }
    .setting-desc { font-size: 11px; color: var(--sb-muted); }
    .setting-controls { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }

    .switch { position: relative; display: inline-flex; width: 34px; height: 20px; flex-shrink: 0; cursor: pointer; }
    .switch input { position: absolute; opacity: 0; width: 0; height: 0; }
    .switch-track {
      position: absolute; inset: 0; border-radius: 999px;
      background: var(--sb-track); border: 1px solid var(--sb-border);
      transition: background 0.18s ease, border-color 0.18s ease;
    }
    .switch-track::after {
      content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
      border-radius: 50%; background: #ffffff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
      transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .switch input:checked + .switch-track { background: var(--sb-accent); border-color: var(--sb-accent); }
    .switch input:checked + .switch-track::after { transform: translateX(14px); }
    .switch input:focus-visible + .switch-track { outline: 2px solid var(--sb-accent); outline-offset: 2px; }

    .num-group { display: inline-flex; align-items: center; gap: 4px; transition: opacity 0.15s; }
    .num-group.is-disabled { opacity: 0.42; pointer-events: none; }
    .num-unit {
      display: inline-flex; align-items: center; background: var(--sb-hover);
      border: 1px solid var(--sb-border); border-radius: 7px; padding: 2px 6px 2px 4px; gap: 2px;
    }
    .num-unit input {
      width: 32px; border: 0; background: transparent; color: var(--sb-fg);
      font: inherit; font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; outline: none;
      -moz-appearance: textfield;
    }
    .num-unit input::-webkit-outer-spin-button,
    .num-unit input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .num-unit span { font-size: 10.5px; color: var(--sb-muted); }

    .setting-sub-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 0 6px; }
    .setting-sub-label { font-size: 11.5px; color: var(--sb-muted); }
    .reset-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 2px; }
    .danger-btn {
      appearance: none; border: 1px solid rgba(240, 106, 114, 0.38); background: rgba(240, 106, 114, 0.08);
      color: var(--sb-red); font: inherit; font-size: 12px; font-weight: 500;
      padding: 5px 11px; border-radius: 7px; cursor: pointer; transition: background 0.15s;
    }
    .danger-btn:hover { background: rgba(240, 106, 114, 0.18); }
    .footer-note { text-align: center; font-size: 11px; color: var(--sb-muted); padding: 2px 0 6px; }
    
    .status-dot {
      width: 7px; height: 7px; border-radius: 50%; background: var(--sb-green); flex-shrink: 0;
      box-shadow: 0 0 0 2px rgba(63, 185, 80, 0.2);
    }
    .status-dot.is-pending { background: var(--sb-muted); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-muted) 24%, transparent); }
    .status-dot.is-active { animation: pulse-dot 1.4s ease-in-out infinite; }
    .status-dot.is-warn { background: var(--sb-amber); box-shadow: 0 0 0 2px rgba(229, 169, 60, 0.24); }
    @keyframes pulse-dot { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.85); } }
    .collapse-trigger {
      appearance: none; border: 0; background: transparent; padding: 0; color: inherit;
      font: inherit; display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
    }
    .collapse-chevron { transition: transform 0.16s ease; color: var(--sb-muted); }
    .card.is-collapsed .collapse-chevron { transform: rotate(-90deg); }
    .card.is-collapsed .card-body { display: none; }
    .model-axis {
      display: flex; align-items: center; justify-content: space-between;
      font-size: 10px; color: var(--sb-muted); padding: 2px 2px 0;
    }
    .action-btn-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .subtle-btn {
      appearance: none; border: 1px solid var(--sb-border-strong); background: var(--sb-hover);
      color: var(--sb-fg); font: inherit; font-size: 11.5px; font-weight: 500;
      padding: 5px 10px; border-radius: 7px; cursor: pointer; transition: background 0.15s;
    }
    .subtle-btn:hover { background: var(--sb-card-elev); }
    .import-box { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }
    .import-box textarea {
      width: 100%; min-height: 68px; resize: vertical; padding: 7px 8px;
      border-radius: 7px; border: 1px solid var(--sb-border-strong); background: var(--sb-hover);
      color: var(--sb-fg); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px; outline: none;
    }
    .ctx-copy-btn {
      appearance: none; border: 0; background: transparent; color: var(--sb-muted);
      padding: 2px 4px; border-radius: 5px; cursor: pointer; display: inline-flex; align-items: center;
      font-size: 11px; gap: 3px; transition: background 0.15s, color 0.15s;
    }
    .ctx-copy-btn:hover { background: var(--sb-hover); color: var(--sb-fg); }

    [hidden] { display: none !important; }
  </style>
</head>
<body data-density="${DEFAULT_SETTINGS.density}">
  <div class="app">
    <div id="auth-notice" class="alert-box is-error" hidden>
      <div class="alert-title">面板驗證失敗</div>
      <div class="alert-detail">無法通過 Antigravity 宿主驗證，請重新開啟側邊欄或重啟 Antigravity。</div>
    </div>

    <div id="main-content" class="view-stack">
      <div class="topbar">
        <div class="tabs" role="tablist" aria-label="側邊欄分頁">
          <button class="tab-btn" id="tab-stats" role="tab" aria-selected="true" data-tab="stats" title="快捷鍵 1">統計</button>
          <button class="tab-btn" id="tab-settings" role="tab" aria-selected="false" data-tab="settings" title="快捷鍵 2">設定</button>
        </div>
        <span class="status-dot is-pending" id="status-dot" title="連線中…"></span>
        <button class="icon-btn" id="btn-refresh" title="立即重新整理（快捷鍵 R）" aria-label="重新整理">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
            <polyline points="21 3 21 9 15 9"/>
          </svg>
        </button>
      </div>

      <div id="health-box" class="alert-box is-warning" hidden>
        <div class="alert-title" id="health-title"></div>
        <div class="alert-detail" id="health-body"></div>
      </div>

      <section id="view-stats" class="view-stack">
        <div id="alert-box" class="alert-box" hidden>
          <div class="alert-head">
            <div class="alert-title" id="alert-title"></div>
            <button class="mini-btn" id="btn-copy-diag" hidden>複製錯誤</button>
          </div>
          <div class="alert-detail" id="alert-detail"></div>
          <div class="alert-diag" id="alert-diag" hidden></div>
        </div>

        <div class="card" id="card-context">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title">上下文視窗</span>
              <span class="pill is-accent" id="badge-subagent" hidden>子代理</span>
            </span>
            <span style="display:inline-flex;align-items:center;gap:4px;"><span class="pill" id="badge-model" hidden></span><button class="ctx-copy-btn" id="btn-copy-summary" title="複製目前對話監控摘要">複製</button></span>
          </div>
          <div class="ctx-main" id="ctx-overview">
            <span class="ctx-pct mono" id="ctx-pct">0%</span>
            <span class="ctx-sub mono">
              <span id="ctx-frac">0 / --</span>
              <span id="ctx-status">新對話</span>
            </span>
          </div>
          <div class="ctx-bar" aria-hidden="true">
            <div class="ctx-seg turn0" id="seg-turn0" style="width:0%"></div>
            <div class="ctx-seg read" id="seg-read" style="width:0%"></div>
            <div class="ctx-seg think" id="seg-think" style="width:0%"></div>
            <div class="ctx-seg out" id="seg-out" style="width:0%"></div>
          </div>
          <div class="ctx-hint" id="ctx-hint" hidden></div>

          <div class="ctx-grid" id="ctx-breakdown">
            <div class="ctx-cell" title="系統提示詞與首輪初始輸入">
              <span class="ctx-cell-label"><i class="dot" style="background:var(--seg-turn0)"></i>首輪</span>
              <span class="ctx-cell-val mono" id="val-turn0">0</span>
              <span class="ctx-cell-pct mono" id="pct-turn0">0%</span>
            </div>
            <div class="ctx-cell" title="對話歷史與工具回傳讀取量">
              <span class="ctx-cell-label"><i class="dot" style="background:var(--seg-read)"></i>讀取</span>
              <span class="ctx-cell-val mono" id="val-read">0</span>
              <span class="ctx-cell-pct mono" id="pct-read">0%</span>
            </div>
            <div class="ctx-cell" title="模型思考（Thinking）token">
              <span class="ctx-cell-label"><i class="dot" style="background:var(--seg-think)"></i>思考</span>
              <span class="ctx-cell-val mono" id="val-think">0</span>
              <span class="ctx-cell-pct mono" id="pct-think">0%</span>
            </div>
            <div class="ctx-cell" title="模型回覆與工具呼叫輸出">
              <span class="ctx-cell-label"><i class="dot" style="background:var(--seg-out)"></i>寫入</span>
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
              <span id="cache-countdown" style="font-size:11px;color:var(--sb-muted)"></span>
            </span>
          </div>

          <div class="meta-row" id="row-req">
            <span class="meta-label">最近請求</span>
            <span class="meta-val mono">
              <span id="req-timing" style="color:var(--sb-muted)">—</span>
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
            <span class="card-title">模型額度</span>
            <span class="pill" id="quota-stale-badge" hidden></span>
          </div>
          <div class="quota-list" id="quota-list">
            <div class="usage-empty">尚無額度資料。</div>
          </div>
        </div>

        <div class="card" id="card-usage-activity" data-collapsible="usage-activity">
          <div class="card-head">
            <button class="collapse-trigger" data-collapse-btn="usage-activity" aria-expanded="true">
              <svg class="collapse-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="card-title">Token 活動</span>
            </button>
            <div class="seg-controls">
              <button class="seg-btn active" data-activity-mode="daily">每日</button>
              <button class="seg-btn" data-activity-mode="weekly">每週</button>
            </div>
          </div>
          <div class="card-body usage-card-body" id="usage-activity-body"><div class="usage-note">正在讀取本機對話…</div></div>
        </div>

        <div class="card" id="card-usage-model" data-collapsible="usage-model">
          <div class="card-head">
            <button class="collapse-trigger" data-collapse-btn="usage-model" aria-expanded="true">
              <svg class="collapse-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="card-title">按模型統計</span>
            </button>
            <div class="seg-controls">
              <button class="seg-btn active" data-model-gran="day">日</button>
              <button class="seg-btn" data-model-gran="week">週</button>
              <button class="seg-btn" data-model-gran="month">月</button>
            </div>
          </div>
          <div class="card-body usage-card-body" id="usage-model-body"><div class="usage-note">正在讀取本機對話…</div></div>
        </div>
      </section>

      <section id="view-settings" class="view-stack" hidden>
        <div class="settings-banner">
          <span class="settings-banner-text">變更即時生效 · 快捷鍵 1/2 切頁 · R 重整</span>
          <span class="pill is-ok" id="save-toast" hidden>已自動儲存</span>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg></span>
              <span class="card-title">快速模式</span>
            </span>
          </div>
          <div class="preset-grid">
            <button class="preset-btn" id="preset-full" data-preset="full">
              <span class="preset-title">完整監控</span>
              <span class="preset-desc">開啟明細、速度、本輪與歷史圖表</span>
            </button>
            <button class="preset-btn" id="preset-minimal" data-preset="minimal">
              <span class="preset-title">極簡省電</span>
              <span class="preset-desc">僅留核心進度條與額度、3秒輪詢</span>
            </button>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg></span>
              <span class="card-title">監控區塊</span>
            </span>
          </div>
          <div class="setting-list">
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">上下文明細</span><span class="setting-desc">顯示首輪、讀取、思考、寫入四項分布</span></span>
              <label class="switch"><input type="checkbox" name="showContextBreakdown" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">最近請求速度</span><span class="setting-desc">顯示首字延遲、總耗時與 tok/s</span></span>
              <label class="switch"><input type="checkbox" name="showRequestMetrics" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">本輪統計</span><span class="setting-desc">顯示目前回合的耗時、請求數與產出</span></span>
              <label class="switch"><input type="checkbox" name="showTurnMetrics" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">Token 活動熱力圖</span><span class="setting-desc">彙總本機對話的每日／每週用量</span></span>
              <label class="switch"><input type="checkbox" name="showUsageActivity" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">按模型統計用量</span><span class="setting-desc">依模型系列顯示日／週／月堆疊柱狀圖</span></span>
              <label class="switch"><input type="checkbox" name="showModelUsage" /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg></span>
              <span class="card-title">提醒與警示</span>
            </span>
          </div>
          <div class="setting-list">
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">上下文過載提醒</span><span class="setting-desc">超過 75% 變黃、超過 90% 變紅</span></span>
              <label class="switch"><input type="checkbox" name="showContextWarnings" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row" style="flex-direction:column;align-items:stretch;gap:6px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                <span class="setting-info"><span class="setting-name">快取過期提醒</span><span class="setting-desc">距離上一輪達閾值時變黃／變紅</span></span>
                <label class="switch"><input type="checkbox" name="showCacheWarnings" /><span class="switch-track"></span></label>
              </div>
              <div class="setting-sub-row">
                <span class="setting-sub-label">變黃／過期閾值</span>
                <div class="num-group" id="group-cache-threshold">
                  <label class="num-unit"><input type="number" name="cacheWarnMin" min="1" max="998" /><span>分</span></label>
                  <span style="color:var(--sb-muted);font-size:11px;">／</span>
                  <label class="num-unit"><input type="number" name="cacheColdMin" min="2" max="999" /><span>分</span></label>
                </div>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">請求失敗提醒</span><span class="setting-desc">於頂部顯示 API 錯誤與一鍵複製診斷</span></span>
              <label class="switch"><input type="checkbox" name="showRequestErrors" /><span class="switch-track"></span></label>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">首字等待提醒</span><span class="setting-desc">等待模型回應達閾值時顯示警告</span></span>
              <div class="setting-controls">
                <div class="num-group" id="group-queue-threshold">
                  <label class="num-unit"><input type="number" name="queueWarnSec" min="1" max="999" /><span>秒</span></label>
                </div>
                <label class="switch"><input type="checkbox" name="showQueueWarnings" /><span class="switch-track"></span></label>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">隱藏不存在的額度視窗</span><span class="setting-desc">省略該額度池未提供的 5 小時或每週項目</span></span>
              <label class="switch"><input type="checkbox" name="hideUnavailableQuota" /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title-group">
              <span class="card-title-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>
              <span class="card-title">外觀與效能</span>
            </span>
          </div>
          <div class="live-preview" id="appearance-preview" aria-label="樣式即時預覽"></div>
          <div class="setting-list">
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">介面密度</span></span>
              <div class="seg-controls" data-seg-key="density">
                <button class="seg-btn" data-seg-val="compact">緊湊</button>
                <button class="seg-btn" data-seg-val="standard">標準</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">額度圖形</span></span>
              <div class="seg-controls" data-seg-key="quotaIndicator">
                <button class="seg-btn" data-seg-val="ring">圓環</button>
                <button class="seg-btn" data-seg-val="bar">長條</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">快取圖形</span></span>
              <div class="seg-controls" data-seg-key="cacheIndicator">
                <button class="seg-btn" data-seg-val="icon">圖示</button>
                <button class="seg-btn" data-seg-val="ring">圓環</button>
                <button class="seg-btn" data-seg-val="bar">進度條</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">重置倒數</span><span class="setting-desc">切換模型額度重置時間為英文簡寫或中文</span></span>
              <div class="seg-controls" data-seg-key="resetFormat">
                <button class="seg-btn" data-seg-val="compact" title="英文簡寫">4h 55m</button>
                <button class="seg-btn" data-seg-val="localized" title="繁體中文">4小時55分</button>
              </div>
            </div>
            <div class="setting-row">
              <span class="setting-info"><span class="setting-name">更新頻率</span><span class="setting-desc">閒置與隱藏時會自動降頻省電</span></span>
              <div class="seg-controls" data-seg-key="pollIntervalMs" data-seg-type="number">
                <button class="seg-btn" data-seg-val="1000">1秒</button>
                <button class="seg-btn" data-seg-val="1500">1.5秒</button>
                <button class="seg-btn" data-seg-val="3000">3秒</button>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><span class="card-title">設定備份與重置</span></div>
          <div class="action-btn-row">
            <button class="subtle-btn" id="btn-export-settings">匯出 JSON</button>
            <button class="subtle-btn" id="btn-toggle-import">匯入 JSON</button>
            <button class="danger-btn" id="btn-reset-settings" style="margin-left:auto;">恢復預設</button>
          </div>
          <div class="import-box" id="import-box" hidden>
            <textarea id="import-textarea" placeholder="貼上匯出的設定 JSON…"></textarea>
            <div class="action-btn-row" style="justify-content:flex-end;">
              <button class="subtle-btn" id="btn-cancel-import">取消</button>
              <button class="subtle-btn" id="btn-apply-import" style="border-color:var(--sb-accent);color:var(--sb-accent);">套用匯入</button>
            </div>
          </div>
        </div>

        <div class="footer-note">Antigravity 側邊欄監控 v${safeVersion} · 純側邊欄精簡版（繁體中文）</div>
      </section>
    </div>
  </div>

  <script>
  (() => {
    const PANEL_VERSION = ${PANEL_VERSION};
    const DEFAULT_SETTINGS = ${JSON.stringify(DEFAULT_SETTINGS)};
    const createUsagePresentation = ${createUsagePresentation.toString()};

    const PRESETS = {
      full: {
        showContextBreakdown: true, showRequestMetrics: true, showTurnMetrics: true,
        showUsageActivity: true, showModelUsage: true, pollIntervalMs: 1500,
      },
      minimal: {
        showContextBreakdown: false, showRequestMetrics: false, showTurnMetrics: false,
        showUsageActivity: false, showModelUsage: false, pollIntervalMs: 3000,
      },
    };

    const ERROR_LABELS = {
      quota_exhausted: ['額度已耗盡', '目前模型的可用額度已用盡，請稍候或切換其他模型。'],
      rate_limited: ['觸發限流 (429)', '請求過於頻繁，請稍候再試。'],
      request_timeout: ['請求逾時', '單次請求等待回應逾時，不代表整輪已停止。'],
      network_error: ['網路連線中斷', '與伺服器的連線中斷或重設。'],
      auth_error: ['驗證異常', '登入憑證或存取權限無效，請確認帳號狀態。'],
      service_unavailable: ['服務暫時忙碌', '遠端模型服務目前負載過高或暫時無法使用。'],
      unknown: ['請求失敗', '模型請求發生未分類的錯誤。'],
    };

    const HEALTH_TEXT = {
      S2: ['側邊欄連線逾時', '連續多次無法從本機外掛後端取得資料，請確認 Antigravity 是否正常運作。'],
      S3: ['找不到對話資料目錄', '尚未在預設路徑找到本機對話資料庫，發起對話後將自動顯示。'],
      S4: ['對話資料庫讀取異常', '無法讀取目前對話的 SQLite 資料庫，可能正被佔用或檔案受損。'],
    };

    function escapeHtml(text) {
      return String(text ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function formatTokens(value) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
      const n = Math.max(0, Number(value));
      if (n < 1000) return String(Math.round(n));
      const k = Math.round(n / 100) / 10;
      if (k < 100) return k.toFixed(1) + 'K';
      const kInt = Math.round(n / 1000);
      if (kInt < 1000) return kInt + 'K';
      const m = Math.round(n / 100000) / 10;
      return m >= 100 ? Math.round(n / 1000000) + 'M' : m.toFixed(1) + 'M';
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

    function formatReset(resetTime, nowMs, mode = prefs.resetFormat) {
      if (!resetTime) return '—';
      const diffMs = Date.parse(resetTime) - nowMs;
      if (!Number.isFinite(diffMs)) return '—';
      if (diffMs <= 0) return '即將重置';
      const totalMin = Math.floor(diffMs / 60000);
      const d = Math.floor(totalMin / 1440);
      const h = Math.floor((totalMin % 1440) / 60);
      const m = totalMin % 60;
      if (mode === 'localized') {
        if (d > 0) return d + '天' + h + '小時';
        if (h > 0) return h + '小時' + m + '分';
        return Math.max(1, m) + '分鐘';
      }
      if (d > 0) return d + 'd ' + String(h).padStart(2, '0') + 'h';
      if (h > 0) return h + 'h ' + String(m).padStart(2, '0') + 'm';
      return Math.max(1, m) + 'm';
    }

    function makeRingSvg(frac, color, size = 15) {
      const clamped = Math.max(0, Math.min(1, Number(frac || 0)));
      const r = 6.5;
      const c = 2 * Math.PI * r;
      const offset = c * (1 - clamped);
      return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 18 18" style="transform:rotate(-90deg);flex-shrink:0">'
        + '<circle cx="9" cy="9" r="' + r + '" fill="none" stroke="rgba(148,163,184,0.24)" stroke-width="2.3"/>'
        + (clamped > 0 ? '<circle cx="9" cy="9" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="2.3" stroke-linecap="round" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + offset.toFixed(2) + '"/>' : '')
        + '</svg>';
    }

    function quotaColor(frac) {
      const pct = Math.round(Math.max(0, Math.min(1, Number(frac || 0))) * 100);
      return pct <= 10 ? '#f06a72' : pct <= 25 ? '#e5a93c' : '#3fb950';
    }

    function formatGroupTitle(raw) {
      const s = String(raw || '').trim();
      if (s === 'Gemini Models') return 'Gemini';
      if (s.toLowerCase().startsWith('claude')) return 'Claude';
      return s || '未命名額度池';
    }

    function createTimeoutSignal(ms) {
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        return { signal: AbortSignal.timeout(ms), clear: () => {} };
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ms);
      return { signal: ctrl.signal, clear: () => clearTimeout(timer) };
    }

    async function copyText(text) {
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(text); return true; } catch {}
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    }

    const usageUi = createUsagePresentation(formatTokens, escapeHtml);

    let prefs = { ...DEFAULT_SETTINGS };
    let lastPrefsVersion = -1;
    let activeTab = 'stats';
    let activityMode = 'daily';
    let modelGran = 'day';
    let modelPage = 0;
    let lastData = null;
    let usageData = null;
    let lastUsageFetchMs = 0;
    let usageRetryAfterMs = 0;
    let panelLocked = false;
    let refreshing = false;
    let refreshFailures = 0;
    let conversationId = null;
    let conversationEpoch = 0;
    let pollTimer = null;

    let settingsEpoch = 0;
    let savingSettings = false;
    let pendingPatch = null;
    let pendingReset = false;
    let usageRefreshing = false;
    let lastUsageDataSig = '';
    let toastTimer = null;
    let resetConfirmTimer = null;
    let resetArmed = false;

    const sigs = { ctx: '', cache: '', req: '', turn: '', alert: '', quota: '', health: '', activity: '', model: '' };
    const $ = id => document.getElementById(id);

    function currentConversationId() {
      return window.sidecar?.conversationId ?? new URLSearchParams(window.location.search).get('conversationId') ?? '';
    }

    async function postApi(path, data = {}, timeoutMs = 6000) {
      const params = new URLSearchParams(window.location.search);
      const token = params.get('token') || window.sidecar?.token || '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['X-Sidecar-Token'] = token;
      const { signal, clear } = createTimeoutSignal(timeoutMs);
      try {
        const res = await (window.sidecar?.fetch || fetch)(path, {
          method: 'POST', redirect: 'error', signal, headers, body: JSON.stringify(data),
        });
        if (res.status === 401 || res.status === 403) {
          panelLocked = true;
          stopPolling();
          $('main-content').hidden = true;
          $('auth-notice').hidden = false;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res;
      } finally {
        clear();
      }
    }

    function showSaveToast(text = '已自動儲存') {
      const el = $('save-toast');
      el.textContent = text;
      el.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.hidden = true; }, 1800);
    }

    function renderAppearancePreview() {
      const el = $('appearance-preview');
      if (!el) return;
      const quotaVis = prefs.quotaIndicator === 'bar'
        ? '<span class="quota-bar-track" style="width:44px"><span class="quota-bar-fill" style="width:78%;background:#3fb950"></span></span>'
        : makeRingSvg(0.78, '#3fb950', 14);
      const cacheVis = prefs.cacheIndicator === 'bar'
        ? '<span class="cache-meter" style="width:38px"><span class="cache-meter-fill" style="width:45%;background:#3fb950"></span></span>'
        : prefs.cacheIndicator === 'ring'
          ? makeRingSvg(0.45, '#3fb950', 14)
          : '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#3fb950" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 6.5 4.8 9.2 10 3"/></svg>';
      const resetSample = prefs.resetFormat === 'localized' ? '4小時55分' : '4h 55m';
      el.innerHTML = '<span style="color:var(--sb-muted)">預覽</span>'
        + '<span class="live-preview-item mono">' + quotaVis + '<span>78% · ' + resetSample + '</span></span>'
        + '<span class="live-preview-item mono">' + cacheVis + '<span>快取 85%</span></span>';
    }

    function matchesPreset(preset) {
      return Object.entries(preset).every(([k, v]) => prefs[k] === v);
    }

    function applyPrefsToDom() {
      document.body.dataset.density = prefs.density || 'compact';
      $('ctx-breakdown').hidden = prefs.showContextBreakdown === false;
      $('row-req').hidden = prefs.showRequestMetrics === false;
      $('row-turn').hidden = prefs.showTurnMetrics === false;
      $('card-usage-activity').hidden = prefs.showUsageActivity === false;
      $('card-usage-model').hidden = prefs.showModelUsage === false;

      for (const el of document.querySelectorAll('#view-settings input[name]')) {
        const key = el.name;
        if (!(key in prefs)) continue;
        if (el.type === 'checkbox') el.checked = Boolean(prefs[key]);
        else if (document.activeElement !== el) el.value = String(prefs[key]);
      }

      for (const seg of document.querySelectorAll('#view-settings [data-seg-key]')) {
        const key = seg.dataset.segKey;
        const current = String(prefs[key]);
        for (const btn of seg.querySelectorAll('[data-seg-val]')) {
          btn.classList.toggle('active', btn.dataset.segVal === current);
        }
      }

      $('preset-full').classList.toggle('active', matchesPreset(PRESETS.full));
      $('preset-minimal').classList.toggle('active', matchesPreset(PRESETS.minimal));
      $('group-cache-threshold').classList.toggle('is-disabled', prefs.showCacheWarnings === false);
      $('group-queue-threshold').classList.toggle('is-disabled', prefs.showQueueWarnings === false);
      renderAppearancePreview();
    }

    function invalidateRenderSigs() {
      for (const k of Object.keys(sigs)) sigs[k] = '';
    }

    async function flushSettingsQueue() {
      if (savingSettings || (!pendingPatch && !pendingReset)) return;
      savingSettings = true;
      try {
        while (pendingReset || pendingPatch) {
          if (pendingReset) {
            pendingReset = false;
            pendingPatch = null;
            const reqEpoch = settingsEpoch;
            const res = await postApi('/api/settings/reset', {}, 5000);
            const saved = await res.json();
            if (reqEpoch === settingsEpoch && !pendingPatch && !pendingReset) {
              prefs = { ...DEFAULT_SETTINGS, ...(saved || {}) };
              applyPrefsToDom();
              invalidateRenderSigs();
              if (lastData) renderStats(lastData);
              renderUsage(true);
            }
            showSaveToast('已恢復預設');
            scheduleNextPoll();
            continue;
          }
          const patch = pendingPatch;
          pendingPatch = null;
          const reqEpoch = settingsEpoch;
          const res = await postApi('/api/settings', patch, 5000);
          const saved = await res.json();
          if (saved && typeof saved === 'object' && reqEpoch === settingsEpoch && !pendingPatch && !pendingReset) {
            prefs = { ...prefs, ...saved };
            applyPrefsToDom();
          }
          showSaveToast('已自動儲存');
          if ('showUsageActivity' in patch || 'showModelUsage' in patch) {
            lastUsageFetchMs = 0;
            void refreshUsage(true);
          }
          if ('pollIntervalMs' in patch) scheduleNextPoll();
        }
      } catch {
        showSaveToast('儲存失敗');
      } finally {
        savingSettings = false;
      }
    }

    function enqueueSettingPatch(patch) {
      settingsEpoch++;
      prefs = { ...prefs, ...patch };
      if ('cacheWarnMin' in patch && prefs.cacheColdMin <= prefs.cacheWarnMin) {
        prefs.cacheColdMin = Math.min(999, prefs.cacheWarnMin + 1);
      } else if ('cacheColdMin' in patch && prefs.cacheColdMin <= prefs.cacheWarnMin) {
        prefs.cacheWarnMin = Math.max(1, prefs.cacheColdMin - 1);
      }
      applyPrefsToDom();
      invalidateRenderSigs();
      if (activeTab === 'stats' && lastData) renderStats(lastData);
      renderUsage();
      pendingPatch = { ...(pendingPatch || {}), ...patch };
      void flushSettingsQueue();
    }

    function renderStats(d) {
      const now = Date.now();

      // 1. 上下文視窗
      const ctx = d.contextTokens || 0;
      const maxCtx = d.maxContextTokens || 0;
      const hasMax = maxCtx > 0;
      const overflow = d.requestError?.kind === 'context_overflow';
      const tone = prefs.showContextWarnings === false ? ''
        : (overflow || (hasMax && ctx / maxCtx >= 0.9)) ? 'error'
        : (hasMax && ctx / maxCtx >= 0.75) ? 'warning' : '';
      const turn0 = d.turn0Tokens || 0;
      const out = d.totalOutputTokens || 0;
      const think = d.totalThinkingTokens || 0;
      const read = Math.max(0, ctx - turn0 - out - think);
      const modelName = d.modelName || d.subagent?.model || '';
      const isSubagent = Boolean(d.subagent);
      const totalReqs = Number(d.totalRequests) || 0;

      const ctxSig = [ctx, maxCtx, tone, turn0, read, think, out, modelName, isSubagent, totalReqs].join('|');
      if (ctxSig !== sigs.ctx) {
        sigs.ctx = ctxSig;
        const pctNum = hasMax ? Math.round((ctx / maxCtx) * 100) : 0;
        const pctExact = hasMax ? Math.min(100, (ctx / maxCtx) * 100) : 0;
        const sum = turn0 + read + think + out;
        const scale = sum > 0 ? pctExact / sum : 0;
        const pctStr = v => (hasMax ? Math.round((v / maxCtx) * 100) + '%' : (ctx === 0 ? '0%' : '--%'));

        const pctEl = $('ctx-pct');
        pctEl.textContent = hasMax ? pctNum + '%' : (ctx === 0 ? '0%' : '--%');
        pctEl.className = 'ctx-pct mono' + (tone ? ' tone-' + tone : '');

        $('ctx-frac').textContent = formatTokens(ctx) + ' / ' + (hasMax ? formatTokens(maxCtx) : '--');
        const statusParts = [];
        if (hasMax) statusParts.push('剩餘 ' + formatTokens(Math.max(0, maxCtx - ctx)));
        if (totalReqs > 0) statusParts.push(totalReqs + ' 次請求');
        $('ctx-status').textContent = ctx <= 0 ? '新對話' : (statusParts.join(' · ') || '統計中');

        const hintEl = $('ctx-hint');
        if (ctx <= 0) {
          hintEl.className = 'ctx-hint';
          hintEl.textContent = '尚無本機上下文資料（新對話送出第一筆請求後自動顯示；純雲端無本機記錄之對話不提供統計）。';
          hintEl.hidden = false;
        } else if (tone === 'error') {
          hintEl.className = 'ctx-hint tone-error';
          hintEl.textContent = '上下文已接近上限（剩餘 ' + formatTokens(Math.max(0, maxCtx - ctx)) + '），建議開啟新對話或進行壓縮。';
          hintEl.hidden = false;
        } else if (tone === 'warning') {
          hintEl.className = 'ctx-hint tone-warning';
          hintEl.textContent = '上下文已超過 75%（剩餘 ' + formatTokens(Math.max(0, maxCtx - ctx)) + '）。';
          hintEl.hidden = false;
        } else {
          hintEl.hidden = true;
        }

        $('badge-subagent').hidden = !isSubagent;
        const modelBadge = $('badge-model');
        modelBadge.hidden = !modelName;
        if (modelName) {
          modelBadge.textContent = modelName;
          modelBadge.title = '目前模型：' + modelName;
        }

        $('seg-turn0').style.width = (turn0 * scale).toFixed(2) + '%';
        $('seg-read').style.width = (read * scale).toFixed(2) + '%';
        $('seg-think').style.width = (think * scale).toFixed(2) + '%';
        $('seg-out').style.width = (out * scale).toFixed(2) + '%';

        $('val-turn0').textContent = formatTokens(turn0);
        $('val-read').textContent = formatTokens(read);
        $('val-think').textContent = formatTokens(think);
        $('val-out').textContent = formatTokens(out);
        $('pct-turn0').textContent = pctStr(turn0);
        $('pct-read').textContent = pctStr(read);
        $('pct-think').textContent = pctStr(think);
        $('pct-out').textContent = pctStr(out);
      }

      // 2. 快取狀態（關閉過期提醒時自動隱藏冷卻進度條，避免空條誤導）
      const cached = d.cachedIn || 0;
      const hitPct = ctx > 0 ? Math.round((cached / ctx) * 100) : 0;
      const warnEnabled = prefs.showCacheWarnings !== false;
      const warnSec = (prefs.cacheWarnMin || 3) * 60;
      const coldSec = (prefs.cacheColdMin || 4) * 60;
      const ts = Number(d.lastStepEpochMs);
      const hasAge = ctx > 0 && Number.isFinite(ts) && ts > 0;
      const elapsedSec = warnEnabled && hasAge ? Math.max(0, (now - ts) / 1000) : 0;
      const idleSec = Math.floor(elapsedSec);
      const progress = warnEnabled && hasAge && coldSec > 0 ? Math.min(1, elapsedSec / coldSec) : 0;
      const indicator = warnEnabled ? (prefs.cacheIndicator || 'icon') : 'icon';
      const cacheState = !warnEnabled ? 'fresh' : idleSec >= coldSec ? 'cold' : idleSec >= warnSec ? 'warn' : 'fresh';
      const remMin = cacheState === 'warn' ? Math.max(1, Math.ceil((coldSec - idleSec) / 60)) : 0;
      const progressBucket = indicator === 'icon' ? 0 : Math.round(progress * 50);

      const cacheSig = [hitPct, cached, ctx, indicator, cacheState, remMin, progressBucket].join('|');
      if (cacheSig !== sigs.cache) {
        sigs.cache = cacheSig;
        let cacheColor = '#3fb950';
        let iconSvg = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 6.5 4.8 9.2 10 3"/></svg>';
        let countdown = '';
        let valStyleColor = '';
        let valDeco = 'none';
        let valOp = '1';

        if (cacheState === 'cold') {
          cacheColor = '#f06a72';
          iconSvg = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#f06a72" stroke-width="2" stroke-linecap="round"><line x1="2.2" y1="2.2" x2="9.8" y2="9.8"/><line x1="9.8" y1="2.2" x2="2.2" y2="9.8"/></svg>';
          valDeco = 'line-through';
          valOp = '0.55';
          countdown = '已過期';
        } else if (cacheState === 'warn') {
          cacheColor = '#e5a93c';
          iconSvg = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#e5a93c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="4.8"/><polyline points="6 3.5 6 6 7.8 7.2"/></svg>';
          valStyleColor = '#e5a93c';
          countdown = '約 ' + remMin + ' 分後過期';
        }

        $('cache-icon').innerHTML = indicator === 'bar' ? '' : indicator === 'ring' ? makeRingSvg(progress, cacheColor, 14) : iconSvg;
        $('cache-meter').hidden = indicator !== 'bar';
        if (indicator === 'bar') {
          $('cache-meter-fill').style.width = (progress * 100).toFixed(1) + '%';
          $('cache-meter-fill').style.background = cacheColor;
        }
        const cachePctEl = $('cache-pct');
        cachePctEl.textContent = hitPct + '%';
        cachePctEl.style.color = valStyleColor;
        cachePctEl.style.textDecoration = valDeco;
        cachePctEl.style.opacity = valOp;
        $('cache-countdown').textContent = countdown;
        $('row-cache').title = ctx > 0
          ? '快取讀取：' + formatTokens(cached) + ' / ' + formatTokens(ctx) + ' tokens'
          : '尚無快取資料';
      }

      // 3. 最近請求
      const g = d.generation;
      const reqSig = g ? [g.ttft, g.duration, g.tps].join('|') : 'none';
      if (reqSig !== sigs.req) {
        sigs.req = reqSig;
        if (g && (g.ttft !== null || g.tps !== null)) {
          const timing = g.ttft !== null && g.duration !== null
            ? '首字 ' + g.ttft.toFixed(1) + 's–' + g.duration.toFixed(1) + 's'
            : (g.ttft !== null ? '首字 ' + g.ttft.toFixed(1) + 's' : '—');
          $('req-timing').textContent = timing;
          $('req-speed').textContent = g.tps !== null ? g.tps.toFixed(1) + ' tok/s' : '—';
        } else {
          $('req-timing').textContent = '—';
          $('req-speed').textContent = '—';
        }
      }

      // 4. 本輪統計
      const tm = d.turnMetrics;
      const showTurn = prefs.showTurnMetrics !== false && Boolean(tm);
      let elapsedText = '—';
      if (showTurn) {
        let elapsed = tm.duration;
        if ((tm.state === 'running' || tm.state === 'queued' || tm.state === 'unknown') && tm.startedAtMs > 0) {
          elapsed = now >= tm.startedAtMs ? (now - tm.startedAtMs) / 1000 : null;
        }
        elapsedText = formatDuration(elapsed);
      }
      const turnSig = showTurn ? [elapsedText, tm.requestCount, tm.thinking, tm.write].join('|') : 'hidden';
      if (turnSig !== sigs.turn) {
        sigs.turn = turnSig;
        $('row-turn').hidden = !showTurn;
        if (showTurn) {
          $('turn-elapsed').textContent = elapsedText;
          $('turn-reqs').textContent = Number.isFinite(tm.requestCount) ? String(tm.requestCount) : '—';
          $('turn-think').textContent = formatTokens(tm.thinking);
          $('turn-write').textContent = formatTokens(tm.write);
        }
      }

      // 5. 錯誤與首字等待警示
      const errKind = d.requestError?.kind || 'none';
      let alertPayload = 'none';
      let alertObj = null;
      if (prefs.showRequestErrors !== false && errKind in ERROR_LABELS) {
        const [title, baseDetail] = ERROR_LABELS[errKind];
        const retryNote = errKind === 'rate_limited' && typeof d.requestError?.retryAfterSec === 'number'
          ? '（建議 ' + d.requestError.retryAfterSec + ' 秒後重試）' : '';
        const diag = d.requestError?.diagnostic || '';
        alertObj = { cls: 'alert-box is-error', title, detail: baseDetail + retryNote, diag };
        alertPayload = ['err', errKind, retryNote, diag].join('|');
      } else {
        const threshold = prefs.queueWarnSec || 30;
        const tq = d.turnQueue;
        const slowWaits = Array.isArray(tq?.waits) ? tq.waits.filter(v => Number.isFinite(v) && v >= threshold) : [];
        const canLive = Boolean(tq && !tq.turnTerminal && Number.isFinite(tq.waitingSinceMs) && tq.waitingSinceMs > 0 && tq.hasPendingPlanner);
        const liveSec = canLive ? Math.max(0, (now - tq.waitingSinceMs) / 1000) : 0;
        const liveHit = canLive && liveSec >= threshold;
        const count = slowWaits.length + (liveHit ? 1 : 0);
        if (prefs.showQueueWarnings !== false && count > 0) {
          const rounded = Math.round(liveSec);
          alertObj = {
            cls: 'alert-box is-warning',
            title: '首字等待過久' + (count > 1 ? ' ×' + count : ''),
            detail: liveHit ? '目前正等待模型回應（約 ' + rounded + ' 秒）。' : '本輪曾出現 ' + count + ' 次超過 ' + threshold + ' 秒的首字等待。',
            diag: '',
          };
          alertPayload = ['wait', count, liveHit ? rounded : 0, threshold].join('|');
        }
      }
      if (alertPayload !== sigs.alert) {
        sigs.alert = alertPayload;
        const alertBox = $('alert-box');
        if (!alertObj) {
          alertBox.hidden = true;
        } else {
          alertBox.className = alertObj.cls;
          $('alert-title').textContent = alertObj.title;
          $('alert-detail').textContent = alertObj.detail;
          $('alert-diag').textContent = alertObj.diag;
          $('alert-diag').hidden = !alertObj.diag;
          $('btn-copy-diag').hidden = !alertObj.diag;
          alertBox.hidden = false;
        }
      }

      // 6. 額度
      renderQuota(d, now);

      // 7. 健康狀態
      const code = refreshFailures >= 5 ? 'S2' : (d.health?.code || '');
      if (code !== sigs.health) {
        sigs.health = code;
        const healthBox = $('health-box');
        if (code && HEALTH_TEXT[code]) {
          $('health-title').textContent = HEALTH_TEXT[code][0] + '（' + code + '）';
          $('health-body').textContent = HEALTH_TEXT[code][1];
          healthBox.hidden = false;
        } else {
          healthBox.hidden = true;
        }
      }
    }

    function renderQuota(d, now) {
      const minuteBucket = Math.floor(now / 60000);
      const staleAt = Number.isFinite(d.quotaStaleAt) ? d.quotaStaleAt : 0;
      const groups = Array.isArray(d.quotaGroups) ? d.quotaGroups : [];
      let quotaSig = (d.cloudPaygo ? '1' : '0') + '|' + staleAt + '|' + prefs.quotaIndicator + '|' + (prefs.resetFormat || 'compact') + '|' + (prefs.hideUnavailableQuota ? '1' : '0') + '|' + minuteBucket;
      for (const g of groups) {
        quotaSig += ';' + (g.displayName || '');
        for (const b of g.buckets || []) {
          quotaSig += ',' + (b.window || '') + ':' + (b.remainingFraction ?? '') + ':' + (b.resetTime || '');
        }
      }
      if (quotaSig === sigs.quota) return;
      sigs.quota = quotaSig;

      const staleBadge = $('quota-stale-badge');
      if (staleAt) {
        staleBadge.textContent = '上次更新 ' + new Date(staleAt).toLocaleTimeString('zh-TW', { hour12: false });
        staleBadge.hidden = false;
      } else {
        staleBadge.hidden = true;
      }

      const listEl = $('quota-list');
      if (d.cloudPaygo) {
        listEl.innerHTML = '<div class="usage-empty">目前為 Google Cloud 按量計費，無訂閱額度池。</div>';
        return;
      }
      if (!groups.length) {
        listEl.innerHTML = '<div class="usage-empty">尚無額度資料。</div>';
        return;
      }
      const order = { '5h': 0, weekly: 1 };
      const useBar = prefs.quotaIndicator === 'bar';
      const html = groups.map(g => {
        const title = formatGroupTitle(g.displayName);
        const sorted = [...(g.buckets || [])].sort((a, b) => (order[a.window] ?? 2) - (order[b.window] ?? 2));
        const buckets = sorted.filter(b => prefs.hideUnavailableQuota === false || Number.isFinite(b.remainingFraction));
        if (!buckets.length) return '';
        const rows = buckets.map(b => {
          const hasFrac = Number.isFinite(b.remainingFraction);
          const frac = hasFrac ? Math.max(0, Math.min(1, b.remainingFraction)) : 0;
          const pct = hasFrac ? Math.round(frac * 100) : null;
          const color = hasFrac ? quotaColor(frac) : 'var(--sb-muted)';
          const label = b.window === '5h' ? '5 小時' : b.window === 'weekly' ? '每週' : (b.displayName || b.window || '額度');
          const resetShort = formatReset(b.resetTime, now, prefs.resetFormat);
          const dt = b.resetTime ? new Date(b.resetTime) : null;
          const tip = dt && Number.isFinite(dt.getTime())
            ? '重置時間：' + dt.toLocaleString('zh-TW', { hour12: false })
            : '尚無重置時間';
          const visual = useBar
            ? '<span class="quota-bar-track"><span class="quota-bar-fill" style="width:' + (pct ?? 0) + '%;background:' + color + '"></span></span>'
            : makeRingSvg(hasFrac ? frac : 0, color, 15);
          return '<div class="quota-bucket" title="' + escapeHtml(tip) + '">'
            + '<span class="quota-left">' + visual + '<span>' + escapeHtml(label) + '</span></span>'
            + '<span class="quota-right mono"><span class="quota-reset">' + escapeHtml(resetShort) + '</span><span class="quota-pct" style="color:' + color + '">' + (pct === null ? '--%' : pct + '%') + '</span></span>'
            + '</div>';
        }).join('');
        return '<div class="quota-group"><div class="quota-group-title">' + escapeHtml(title) + '</div>' + rows + '</div>';
      }).filter(Boolean).join('');
      listEl.innerHTML = html || '<div class="usage-empty">尚無可顯示的額度視窗。</div>';
    }

    function renderUsage(force = false) {
      const todayKey = usageUi.localDay();
      if (prefs.showUsageActivity !== false) {
        const actSig = [todayKey, activityMode, usageData?.days?.length ?? -1, usageData?.unread ?? 0, lastUsageFetchMs].join('|');
        if (force || actSig !== sigs.activity) {
          sigs.activity = actSig;
          $('usage-activity-body').innerHTML = usageUi.renderActivityHtml(usageData, activityMode);
        }
      }
      if (prefs.showModelUsage !== false) {
        const showUnread = prefs.showUsageActivity === false;
        const modSig = [todayKey, modelGran, modelPage, showUnread ? 1 : 0, usageData?.days?.length ?? -1, lastUsageFetchMs].join('|');
        if (force || modSig !== sigs.model) {
          sigs.model = modSig;
          $('usage-model-body').innerHTML = usageUi.renderModelUsageHtml(usageData, modelGran, modelPage, { showUnread });
        }
      }
    }

    function computeUsageSig(d, todayKey = usageUi.localDay()) {
      const days = d?.days || [];
      let reqs = d?.undated?.requests || 0;
      let tok = (d?.undated?.uncached || 0) + (d?.undated?.cacheRead || 0) + (d?.undated?.cacheWrite || 0) + (d?.undated?.output || 0);
      for (const day of days) {
        reqs += day.requests || 0;
        tok += (day.uncached || 0) + (day.cacheRead || 0) + (day.cacheWrite || 0) + (day.output || 0);
      }
      return todayKey + '|' + days.length + '|' + (days.at(-1)?.date || '') + '|' + reqs + '|' + tok + '|' + (d?.unread || 0);
    }

    async function refreshUsage(force = false) {
      if (panelLocked || document.hidden || usageRefreshing) return;
      if (prefs.showUsageActivity === false && prefs.showModelUsage === false) return;
      const now = Date.now();
      if (!force && (now < usageRetryAfterMs || now - lastUsageFetchMs < 20000)) return;
      usageRefreshing = true;
      try {
        const res = await postApi('/api/usage', { conversationId: currentConversationId(), force }, 25000);
        const d = await res.json();
        lastUsageFetchMs = Date.now();
        usageRetryAfterMs = 0;
        if (d?.enabled) {
          const nextSig = computeUsageSig(d);
          usageData = d;
          if (force || nextSig !== lastUsageDataSig) {
            lastUsageDataSig = nextSig;
            renderUsage(true);
          }
        }
      } catch {
        usageRetryAfterMs = Date.now() + 5000;
      } finally { usageRefreshing = false; }
    }

    function computeNextDelayMs() {
      const base = Number(prefs.pollIntervalMs) || 1500;
      if (activeTab !== 'stats') return Math.max(4000, base * 2);
      const isActive = Boolean(lastData?.turnQueue?.isActive || lastData?.turnMetrics?.state === 'running' || lastData?.turnMetrics?.state === 'queued');
      return isActive ? base : Math.max(2500, base * 2);
    }

    function stopPolling() {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    }

    function scheduleNextPoll() {
      stopPolling();
      if (panelLocked || document.hidden) return;
      pollTimer = setTimeout(() => { void refresh(); }, computeNextDelayMs());
    }

    async function refresh({ forceQuota = false, forceUsage = false } = {}) {
      if (panelLocked || refreshing) return;
      if (document.hidden && !forceQuota) return;
      refreshing = true;
      const convId = currentConversationId();
      if (convId !== conversationId) {
        conversationId = convId;
        conversationEpoch++;
        lastUsageFetchMs = 0;
        invalidateRenderSigs();
      }
      const reqConvEpoch = conversationEpoch;
      if (activeTab === 'stats' || forceUsage) void refreshUsage(forceUsage);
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
        const dot = $('status-dot');
        if (dot) {
          const active = Boolean(d?.turnQueue?.isActive || d?.turnMetrics?.state === 'running' || d?.turnMetrics?.state === 'queued');
          dot.className = 'status-dot' + (active ? ' is-active' : '');
          dot.title = active ? '模型生成中（高速輪詢）' : '已連線（閒置省電模式）';
        }
        if (!savingSettings && !pendingPatch && d?.prefs) {
          const pv = Number(d.prefsVersion);
          if (!Number.isFinite(pv) || pv !== lastPrefsVersion) {
            const prevActivity = prefs.showUsageActivity !== false;
            const prevModel = prefs.showModelUsage !== false;
            if (Number.isFinite(pv)) lastPrefsVersion = pv;
            prefs = { ...prefs, ...d.prefs };
            applyPrefsToDom();
            invalidateRenderSigs();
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
        if (activeTab === 'stats') renderStats(d);
      } catch {
        if (reqConvEpoch !== conversationEpoch) return;
        refreshFailures++;
        const dot = $('status-dot');
        if (dot) { dot.className = 'status-dot is-warn'; dot.title = '連線重試中（第 ' + refreshFailures + ' 次）'; }
        if (activeTab === 'stats') {
          if (lastData) renderStats(lastData);
          else if (refreshFailures >= 5) {
            $('health-title').textContent = HEALTH_TEXT.S2[0] + '（S2）';
            $('health-body').textContent = HEALTH_TEXT.S2[1];
            $('health-box').hidden = false;
          }
        }
      } finally {
        refreshing = false;
        scheduleNextPoll();
      }
    }

    function switchTab(target) {
      if (target !== 'stats' && target !== 'settings') return;
      activeTab = target;
      for (const b of document.querySelectorAll('.tab-btn')) {
        b.setAttribute('aria-selected', String(b.dataset.tab === target));
      }
      $('view-stats').hidden = target !== 'stats';
      $('view-settings').hidden = target !== 'settings';
      if (target === 'stats') {
        if (lastData) renderStats(lastData);
        renderUsage();
        void refresh();
      } else {
        scheduleNextPoll();
      }
    }

    for (const btn of document.querySelectorAll('.tab-btn')) {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    }

    async function triggerManualRefresh() {
      const btn = $('btn-refresh');
      btn.classList.add('spinning');
      invalidateRenderSigs();
      await refresh({ forceQuota: true, forceUsage: true });
      setTimeout(() => btn.classList.remove('spinning'), 350);
    }
    $('btn-refresh').addEventListener('click', () => { void triggerManualRefresh(); });

    $('btn-copy-diag').addEventListener('click', async () => {
      const text = $('alert-diag').textContent || '';
      if (!text) return;
      const ok = await copyText(text);
      $('btn-copy-diag').textContent = ok ? '已複製' : '複製失敗';
      setTimeout(() => { $('btn-copy-diag').textContent = '複製錯誤'; }, 1500);
    });

    for (const btn of document.querySelectorAll('[data-preset]')) {
      btn.addEventListener('click', () => {
        const preset = PRESETS[btn.dataset.preset];
        if (preset) enqueueSettingPatch(preset);
      });
    }

    for (const btn of document.querySelectorAll('[data-activity-mode]')) {
      btn.addEventListener('click', () => {
        activityMode = btn.dataset.activityMode;
        for (const b of document.querySelectorAll('[data-activity-mode]')) {
          b.classList.toggle('active', b === btn);
        }
        renderUsage(true);
      });
    }

    for (const btn of document.querySelectorAll('[data-model-gran]')) {
      btn.addEventListener('click', () => {
        modelGran = btn.dataset.modelGran;
        modelPage = 0;
        for (const b of document.querySelectorAll('[data-model-gran]')) {
          b.classList.toggle('active', b === btn);
        }
        renderUsage(true);
      });
    }

    $('usage-model-body').addEventListener('click', e => {
      const btn = e.target.closest('[data-usage-shift]');
      if (!btn || btn.disabled) return;
      const delta = Number(btn.dataset.usageShift);
      if (delta < 0) modelPage++;
      else if (delta > 0 && modelPage > 0) modelPage--;
      renderUsage(true);
    });

    function commitNumberInput(el) {
      const min = Number(el.min);
      const max = Number(el.max);
      const raw = Math.round(Number(el.value));
      if (!Number.isFinite(raw)) { el.value = String(prefs[el.name]); return; }
      const clamped = Math.max(min, Math.min(max, raw));
      el.value = String(clamped);
      enqueueSettingPatch({ [el.name]: clamped });
    }

    for (const el of document.querySelectorAll('#view-settings input[name]')) {
      el.addEventListener('change', () => {
        if (el.type === 'checkbox') enqueueSettingPatch({ [el.name]: el.checked });
        else if (el.type === 'number') commitNumberInput(el);
      });
      if (el.type === 'number') {
        el.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); commitNumberInput(el); el.blur(); }
        });
      }
    }

    for (const seg of document.querySelectorAll('#view-settings [data-seg-key]')) {
      const key = seg.dataset.segKey;
      const isNum = seg.dataset.segType === 'number';
      for (const btn of seg.querySelectorAll('[data-seg-val]')) {
        btn.addEventListener('click', () => {
          const val = isNum ? Number(btn.dataset.segVal) : btn.dataset.segVal;
          enqueueSettingPatch({ [key]: val });
        });
      }
    }

    $('btn-reset-settings').addEventListener('click', () => {
      const btn = $('btn-reset-settings');
      if (!resetArmed) {
        resetArmed = true;
        btn.textContent = '確定重置？';
        clearTimeout(resetConfirmTimer);
        resetConfirmTimer = setTimeout(() => { resetArmed = false; btn.textContent = '恢復預設'; }, 3000);
        return;
      }
      resetArmed = false;
      clearTimeout(resetConfirmTimer);
      btn.textContent = '恢復預設';
      settingsEpoch++;
      pendingPatch = null;
      pendingReset = true;
      prefs = { ...DEFAULT_SETTINGS };
      applyPrefsToDom();
      invalidateRenderSigs();
      if (lastData) renderStats(lastData);
      renderUsage(true);
      void flushSettingsQueue();
    });

    $('btn-copy-summary').addEventListener('click', async () => {
      const btn = $('btn-copy-summary');
      const d = lastData || {};
      const lines = [
        '【Antigravity 側邊欄監控摘要】',
        '模型：' + (d.modelName || d.subagent?.model || '未知'),
        '上下文：' + $('ctx-pct').textContent + '（' + $('ctx-frac').textContent + '）',
        '快取命中率：' + $('cache-pct').textContent,
        '最近請求：' + $('req-timing').textContent + ' · ' + $('req-speed').textContent,
      ];
      const ok = await copyText(lines.join('\\n'));
      btn.textContent = ok ? '已複製' : '失敗';
      setTimeout(() => { btn.textContent = '複製'; }, 1500);
    });

    $('btn-export-settings').addEventListener('click', async () => {
      const ok = await copyText(JSON.stringify(prefs, null, 2));
      showSaveToast(ok ? '已複製設定 JSON' : '複製失敗');
    });

    $('btn-toggle-import').addEventListener('click', () => {
      const box = $('import-box');
      box.hidden = !box.hidden;
      if (!box.hidden) { $('import-textarea').value = ''; $('import-textarea').focus(); }
    });
    $('btn-cancel-import').addEventListener('click', () => { $('import-box').hidden = true; });
    $('btn-apply-import').addEventListener('click', () => {
      try {
        const parsed = JSON.parse($('import-textarea').value.trim());
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
        enqueueSettingPatch(parsed);
        $('import-box').hidden = true;
        showSaveToast('已套用匯入設定');
      } catch {
        showSaveToast('JSON 格式無效');
      }
    });

    for (const btn of document.querySelectorAll('[data-collapse-btn]')) {
      const key = btn.dataset.collapseBtn;
      const card = document.querySelector('[data-collapsible="' + key + '"]');
      const storageKey = 'agy_sidebar_collapse_' + key;
      try {
        if (localStorage.getItem(storageKey) === '1') {
          card?.classList.add('is-collapsed');
          btn.setAttribute('aria-expanded', 'false');
        }
      } catch {}
      btn.addEventListener('click', () => {
        if (!card) return;
        const collapsed = card.classList.toggle('is-collapsed');
        btn.setAttribute('aria-expanded', String(!collapsed));
        try { localStorage.setItem(storageKey, collapsed ? '1' : '0'); } catch {}
        if (!collapsed) renderUsage();
      });
    }

    document.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '1') switchTab('stats');
      else if (e.key === '2') switchTab('settings');
      else if (e.key === 'r' || e.key === 'R') void triggerManualRefresh();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopPolling();
      else void refresh();
    });

    if (typeof ResizeObserver !== 'undefined') {
      let resizeTimer = null;
      const ro = new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { if (activeTab === 'stats') renderUsage(); }, 150);
      });
      const card = $('card-usage-activity');
      if (card) ro.observe(card);
    }

    applyPrefsToDom();
    void refresh();
  })();
  </script>
</body>
</html>`;
}
