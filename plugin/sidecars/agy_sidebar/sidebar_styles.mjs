export const SIDEBAR_CSS = `    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0;
      color-scheme: light dark;
      background: var(--background, transparent);
      color: var(--foreground, CanvasText);
      font-family: "PingFang TC", "Noto Sans TC", "Microsoft JhengHei UI", "Microsoft JhengHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px; line-height: 1.45;
      -webkit-font-smoothing: antialiased;
      text-autospace: normal;
      scrollbar-width: thin;
      scrollbar-color: var(--sb-border-strong) transparent;
    }
    ::-webkit-scrollbar { width: 5px; height: 5px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--sb-border-strong); border-radius: 999px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--sb-muted); }
    ::-webkit-scrollbar-thumb:active { background: var(--sb-accent); }
    ::selection { background: color-mix(in srgb, var(--sb-accent) 28%, transparent); color: var(--sb-fg); }
    body {
      --sb-bg: var(--background, transparent);
      --sb-fg: var(--foreground, CanvasText);
      --sb-muted: var(--muted-foreground, #8e8e93);
      --sb-card: color-mix(in srgb, var(--foreground, currentColor) 4%, var(--background, transparent));
      --sb-card-elev: color-mix(in srgb, var(--foreground, currentColor) 11%, var(--background, transparent));
      --sb-border: color-mix(in srgb, var(--border, rgba(142, 142, 147, 0.24)) 80%, transparent);
      --sb-border-strong: color-mix(in srgb, var(--foreground, currentColor) 18%, transparent);
      --sb-hover: color-mix(in srgb, var(--foreground, currentColor) 6%, transparent);
      --sb-diag-bg: color-mix(in srgb, var(--foreground, currentColor) 7%, var(--background, transparent));
      --sb-accent: #388bfd;
      --sb-accent-soft: color-mix(in srgb, var(--sb-accent) 16%, transparent);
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
    body[data-accent="violet"] { --sb-accent: #8b5cf6; }
    body[data-accent="emerald"] { --sb-accent: #10b981; }
    body[data-accent="amber"] { --sb-accent: #e5991b; }
    body[data-accent="rose"] { --sb-accent: #f43f5e; }
    body[data-font="sans"] { font-family: "Noto Sans TC", "Segoe UI", "Microsoft JhengHei UI", -apple-system, BlinkMacSystemFont, sans-serif; }
    body[data-font="mono"] { font-family: "JetBrains Mono", "Cascadia Mono", "Consolas", "Microsoft JhengHei UI", ui-monospace, monospace; }
    body[data-font="rounded"] { font-family: "PingFang TC", "Yuanti TC", "Microsoft JhengHei UI", "Segoe UI", sans-serif; letter-spacing: 0.015em; }
    .accent-swatches { display: inline-flex; align-items: center; gap: 6px; padding: 2px 4px; background: transparent !important; border: 0 !important; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06); }
    .accent-swatch { width: 18px; height: 18px; padding: 0 !important; border-radius: 999px !important; background: var(--sw, #388bfd) !important; border: 2px solid transparent !important; box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.28); transition: transform 0.14s ease, box-shadow 0.14s ease !important; }
    .accent-swatch:hover { transform: scale(1.14); box-shadow: 0 0 0 2px var(--sb-card), 0 0 0 3px color-mix(in srgb, var(--sw, #388bfd) 55%, transparent); }
    .accent-swatch:focus-visible { outline: 2px solid var(--sb-fg); outline-offset: 2px; }
    .accent-swatch:focus-visible:not(.active) { transform: scale(1.14); }
    .accent-swatch:active { transform: scale(0.94); }
    .accent-swatch.active { transform: scale(1.12); box-shadow: 0 0 0 2px var(--sb-card), 0 0 0 3.5px var(--sw, #388bfd) !important; }
    .accent-swatch.active:hover { transform: scale(1.18); filter: brightness(1.08); }
    .accent-swatch.active:focus-visible { transform: scale(1.18); filter: brightness(1.08); }
    .accent-swatch.active:active { transform: scale(0.96); }
    .app {
      padding: 0 10px 10px;
      display: flex; flex-direction: column; gap: var(--gap);
      max-width: 480px; margin: 0 auto;
      transition: opacity 0.12s ease-out;
    }
    html.sb-boot .app { opacity: 0; pointer-events: none; animation: sbBootReveal 0s linear 0.35s forwards; }
    @keyframes sbBootReveal { to { opacity: 1; pointer-events: auto; } }
    .topbar {
      display: flex; align-items: center; gap: 6px;
      position: sticky; top: 0; z-index: 20;
      padding: 10px 0 4px;
      background: color-mix(in srgb, var(--sb-bg) 90%, transparent);
      backdrop-filter: blur(12px) saturate(1.1); -webkit-backdrop-filter: blur(12px) saturate(1.1);
    }
    .tabs {
      flex: 1; display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; padding: 3px;
      background: var(--sb-card); border: 1px solid var(--sb-border); border-radius: 9px;
      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.06); transition: border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .tabs:hover { border-color: var(--sb-border-strong); }
    .tabs:hover:not(:focus-within) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px rgba(0, 0, 0, 0.06); }
    .tabs:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border-strong)); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.06), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .tabs:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .tabs:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .tab-btn {
      appearance: none; border: 0; background: transparent; color: var(--sb-muted);
      font: inherit; font-size: 12.5px; font-weight: 600;
      padding: 5px 10px; border-radius: 6px; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      transition: background 0.15s, color 0.15s, box-shadow 0.15s, filter 0.14s ease, transform 0.1s ease;
    }
    .tab-btn:hover { color: var(--sb-fg); background: color-mix(in srgb, var(--sb-fg) 5%, transparent); }
    .tab-btn:not([aria-selected="true"]):hover { background: var(--sb-hover); }
    .tab-btn:not([aria-selected="true"]):hover:not(:active) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 8%, transparent), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .tab-btn:not([aria-selected="true"]):focus-visible { background: var(--sb-hover); }
    .tab-btn:not([aria-selected="true"]):focus-visible:not(:active) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 8%, transparent), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .tab-btn:not([aria-selected="true"]):focus-visible:not(:disabled) { color: var(--sb-fg); }
    .tab-btn:not([aria-selected="true"]):hover svg { color: var(--sb-accent); }
    .tab-btn:not([aria-selected="true"]):focus-visible svg { color: var(--sb-accent); }
    .tab-btn:active { transform: scale(0.97); }
    .tab-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: -1px; }
    .tab-btn[aria-selected="true"] {
      background: var(--sb-card-elev); color: var(--sb-fg);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16), inset 0 0 0 1px var(--sb-border-strong), inset 0 -2px 0 var(--sb-accent);
    }
    .tab-btn[aria-selected="true"]:hover { filter: brightness(1.06); }
    .tab-btn[aria-selected="true"]:focus-visible { filter: brightness(1.06); }
    .tab-btn[aria-selected="true"] svg { color: var(--sb-accent); }
    .icon-btn {
      appearance: none; border: 1px solid var(--sb-border); background: var(--sb-card); color: var(--sb-muted);
      width: 32px; height: 32px; border-radius: 9px;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; flex-shrink: 0; box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent); transition: background 0.15s, color 0.15s, box-shadow 0.15s ease, border-color 0.15s, transform 0.12s ease;
    }
    .icon-btn:hover:not(:disabled) { background: var(--sb-hover); color: var(--sb-fg); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); }
    .icon-btn:active:not(:disabled) { transform: scale(0.93); }
    .icon-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; color: var(--sb-fg); }
    .icon-btn:focus-visible:not(:disabled) { background: var(--sb-hover); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12); }
    .icon-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); }
    .icon-btn:hover:not(:disabled):not(:active) { filter: brightness(1.06); }
    .icon-btn:hover:not(:disabled):not(:active), .icon-btn:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(0, 0, 0, 0.12); }
    .icon-btn:disabled { opacity: 0.45; cursor: default; }
    .icon-btn.spinning svg { animation: spin 0.7s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    .view-stack { display: flex; flex-direction: column; gap: var(--gap); }
    .card { contain: layout style;
      background: var(--sb-card); border: 1px solid var(--sb-border); border-radius: var(--radius);
      padding: var(--pad); display: flex; flex-direction: column; gap: 9px;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 7%, transparent), 0 1px 3px rgba(0, 0, 0, 0.06); scroll-margin-top: 52px;
      transition: border-color 0.16s ease, box-shadow 0.16s ease, background 0.18s ease;
    }
    .card:hover { border-color: var(--sb-border-strong); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 8%, transparent), 0 2px 8px rgba(0, 0, 0, 0.08); }
    .card:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border-strong)); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 8%, transparent), 0 2px 10px color-mix(in srgb, var(--sb-accent) 12%, rgba(0, 0, 0, 0.08)); }
    .card:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 10px color-mix(in srgb, var(--sb-accent) 14%, rgba(0, 0, 0, 0.08)); }
    .card:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 3px 10px rgba(0, 0, 0, 0.08); }
    .card:hover .card-title-icon, .card:focus-within .card-title-icon { color: var(--sb-accent); border-color: color-mix(in srgb, var(--sb-accent) 42%, transparent); background: var(--sb-accent-soft); transform: scale(1.04); }
    .card:hover .card-title, .card:focus-within .card-title { color: var(--sb-fg); }
    .card:hover .pill:not(.is-accent):not(.is-ok):not(.is-warn):not(.is-err) { color: color-mix(in srgb, var(--sb-fg) 76%, var(--sb-muted)); }
    .card:focus-within .pill:not(.is-accent):not(.is-ok):not(.is-warn):not(.is-err) { color: color-mix(in srgb, var(--sb-fg) 76%, var(--sb-muted)); }
    .card-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 5px 8px; min-height: 20px; }
    .card-head .inline-gap, .card-head .pill { flex-shrink: 0; }
    .card-title-group { display: flex; align-items: center; gap: 7px; min-width: 0; }
    .card-title-icon {
      color: var(--sb-accent); display: inline-flex; flex-shrink: 0;
      width: 22px; height: 22px; border-radius: 6px;
      background: color-mix(in srgb, var(--sb-accent) 11%, var(--sb-hover)); border: 1px solid color-mix(in srgb, var(--sb-accent) 22%, var(--sb-border)); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 8%, transparent);
      align-items: center; justify-content: center; transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.16s ease;
    }
    .card-title { font-size: 12px; font-weight: 600; color: var(--sb-muted); letter-spacing: 0.02em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: color 0.16s ease; }
    .pill {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 500;
      background: var(--sb-hover); color: var(--sb-muted); border: 1px solid var(--sb-border); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent);
      max-width: 175px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      transition: background 0.16s ease, color 0.16s ease, border-color 0.16s ease;
    }
    .pill.is-accent { background: var(--sb-accent-soft); color: var(--sb-accent); border-color: color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .pill.is-ok { background: rgba(63, 185, 80, 0.14); color: var(--sb-green); border-color: rgba(63, 185, 80, 0.28); }
    .pill.is-warn { background: rgba(212, 148, 10, 0.16); color: var(--sb-amber); border-color: rgba(212, 148, 10, 0.30); }
    .pill.is-err { background: rgba(224, 108, 117, 0.16); color: var(--sb-red); border-color: rgba(224, 108, 117, 0.30); }
    .mono { font-variant-numeric: tabular-nums; font-feature-settings: "tnum"; }

    .alert-box {
      border-radius: var(--radius); padding: 10px 12px; border: 1px solid var(--sb-border);
      font-size: 12px; display: flex; flex-direction: column; gap: 5px;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08); transition: border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .alert-box.is-error { border-color: rgba(240, 106, 114, 0.42); background: rgba(240, 106, 114, 0.1); box-shadow: inset 3px 0 0 var(--sb-red), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .alert-box.is-error:hover, .alert-box.is-error:focus-within { border-color: rgba(240, 106, 114, 0.65); box-shadow: inset 3px 0 0 var(--sb-red), 0 2px 8px rgba(240, 106, 114, 0.16); }
    .alert-box.is-error:hover:not(:active), .alert-box.is-error:focus-within:not(:active) { box-shadow: inset 3px 0 0 var(--sb-red), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(240, 106, 114, 0.16); }
    .alert-box.is-warning { border-color: rgba(229, 169, 60, 0.42); background: rgba(229, 169, 60, 0.1); box-shadow: inset 3px 0 0 var(--sb-amber), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .alert-box.is-warning:hover, .alert-box.is-warning:focus-within { border-color: rgba(229, 169, 60, 0.65); box-shadow: inset 3px 0 0 var(--sb-amber), 0 2px 8px rgba(229, 169, 60, 0.16); }
    .alert-box.is-warning:hover:not(:active), .alert-box.is-warning:focus-within:not(:active) { box-shadow: inset 3px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(229, 169, 60, 0.16); }
    .alert-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .alert-title { font-weight: 600; }
    .alert-box.is-error .alert-title { color: var(--sb-red); }
    .alert-box.is-warning .alert-title { color: var(--sb-amber); }
    .alert-detail { color: var(--sb-muted); word-break: break-word; transition: color 0.14s ease; }
    .alert-box:hover .alert-detail { color: var(--sb-fg); }
    .alert-box:focus-within .alert-detail { color: var(--sb-fg); }
    .alert-diag {
      padding: 6px 8px; border-radius: 6px; background: var(--sb-diag-bg); border: 1px solid var(--sb-border); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px; color: var(--sb-muted); word-break: break-all; max-height: 90px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--sb-border-strong) transparent; user-select: text; transition: border-color 0.14s ease;
    }
    .alert-diag:hover { border-color: color-mix(in srgb, var(--sb-accent) 38%, var(--sb-border-strong)); }
    .alert-diag:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; border-color: var(--sb-accent); }
    .alert-diag:focus-within { scrollbar-color: var(--sb-accent) transparent; }
    .alert-diag:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .alert-diag:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .alert-diag:focus-visible:not(:active) { color: color-mix(in srgb, var(--sb-fg) 88%, var(--sb-muted)); }
    .alert-diag:hover:not(:active) { color: color-mix(in srgb, var(--sb-fg) 88%, var(--sb-muted)); }
    .mini-btn {
      appearance: none; border: 1px solid var(--sb-border-strong); background: var(--sb-card); color: var(--sb-fg);
      font: inherit; font-size: 11px; padding: 2px 8px; border-radius: 6px; cursor: pointer; box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent);
      transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease;
    }
    .mini-btn:hover { background: var(--sb-card-elev); border-color: var(--sb-accent); color: var(--sb-accent); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .mini-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }
    .mini-btn:focus-visible:not(:disabled) { background: var(--sb-card-elev); border-color: var(--sb-accent); color: var(--sb-accent); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .mini-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); }
    .mini-btn:hover:not(:disabled):not(:active) { filter: brightness(1.06); }
    .mini-btn:hover:not(:disabled):not(:active), .mini-btn:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .mini-btn:active { transform: scale(0.96); }

    .ctx-main { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .ctx-pct { font-size: 24px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.15; transition: color 0.18s ease; }
    .ctx-pct:hover { filter: brightness(1.08); }
    .ctx-pct.tone-warning { color: var(--sb-amber); }
    .ctx-pct.tone-error { color: var(--sb-red); }
    .ctx-sub { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; font-size: 11.5px; color: var(--sb-muted); transition: color 0.14s ease; }
    .ctx-main:hover .ctx-sub { color: color-mix(in srgb, var(--sb-fg) 75%, var(--sb-muted)); }
    .ctx-hint {
      font-size: 11.5px; padding: 5px 8px; border-radius: 7px;
      border: 1px solid var(--sb-border); color: var(--sb-muted); background: var(--sb-hover); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
      transition: border-color 0.14s ease, color 0.14s ease;
    }
    .ctx-hint:hover { border-color: var(--sb-border-strong); }
    .ctx-hint:not(.tone-warning):not(.tone-error):hover { color: var(--sb-fg); }
    .ctx-hint.tone-warning { border-color: rgba(229, 169, 60, 0.35); background: rgba(229, 169, 60, 0.1); color: var(--sb-amber); }
    .ctx-hint.tone-warning:hover { border-color: rgba(229, 169, 60, 0.58); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px rgba(229, 169, 60, 0.14); }
    .ctx-hint.tone-error { border-color: rgba(240, 106, 114, 0.38); background: rgba(240, 106, 114, 0.1); color: var(--sb-red); }
    .ctx-hint.tone-error:hover { border-color: rgba(240, 106, 114, 0.62); }
    .ctx-bar { height: 7px; border-radius: 999px; background: var(--sb-track); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14); overflow: hidden; display: flex; }
    .ctx-bar:hover { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    .ctx-bar:hover > * { filter: brightness(1.1); }
    .ctx-seg { height: 100%; width: 0%; transition: width 0.25s ease, filter 0.14s ease; }
    .ctx-bar:hover .ctx-seg { filter: brightness(1.08); }
    .ctx-seg.turn0 { background: var(--seg-turn0); }
    .ctx-seg.read { background: var(--seg-read); }
    .ctx-seg.think { background: var(--seg-think); }
    .ctx-seg.out { background: var(--seg-out); }

    .ctx-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .ctx-cell { background: var(--sb-hover); border: 1px solid transparent; border-radius: 8px; padding: 6px 7px; display: flex; flex-direction: column; gap: 1px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); transition: border-color 0.14s ease, background 0.14s ease; }
    .ctx-cell:hover { border-color: color-mix(in srgb, var(--sb-accent) 36%, var(--sb-border-strong)); background: color-mix(in srgb, var(--sb-card-elev) 85%, var(--sb-hover)); }
    .ctx-cell:hover .ctx-cell-label, .turn-item:hover .turn-item-label, .usage-total:hover > span { color: var(--sb-fg); }
    .ctx-cell:focus-within .ctx-cell-label, .turn-item:focus-within .turn-item-label, .usage-total:focus-within > span { color: var(--sb-fg); }
    .ctx-cell-label { display: flex; align-items: center; gap: 5px; font-size: 11px; color: var(--sb-muted); transition: color 0.14s ease; }
    .ctx-cell-val { font-size: 12.5px; font-weight: 600; transition: color 0.14s ease; }
    .ctx-cell:hover .ctx-cell-val, .turn-item:hover .turn-item-val, .usage-total:hover > b { color: var(--sb-accent); }
    .ctx-cell:focus-within .ctx-cell-val, .turn-item:focus-within .turn-item-val, .usage-total:focus-within > b { color: var(--sb-accent); }
    .ctx-cell-pct { font-size: 10.5px; color: var(--sb-muted); transition: color 0.14s ease; }
    .ctx-cell:hover .ctx-cell-pct { color: color-mix(in srgb, var(--sb-fg) 75%, var(--sb-muted)); }
    .ctx-cell:focus-within .ctx-cell-pct { color: color-mix(in srgb, var(--sb-fg) 75%, var(--sb-muted)); }
    .dot { display: inline-block; width: 7px; height: 7px; border-radius: 2px; flex-shrink: 0; transition: transform 0.14s ease; }
    .ctx-cell:hover .dot { transform: scale(1.1); }
    .ctx-cell:focus-within .dot { transform: scale(1.1); }
    .dot.turn0 { background: var(--seg-turn0); }
    .dot.read { background: var(--seg-read); }
    .dot.think { background: var(--seg-think); }
    .dot.out { background: var(--seg-out); }

    .meta-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding-top: 8px; border-top: 1px solid var(--sb-border); font-size: 12px; transition: border-top-color 0.14s ease;
    }
    .meta-row:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border)); }
    .meta-label { display: flex; align-items: center; gap: 6px; color: var(--sb-muted); transition: color 0.14s ease; }
    .meta-row:hover .meta-label { color: var(--sb-fg); }
    .meta-val { display: flex; align-items: center; gap: 6px; font-weight: 500; }
    .cache-meter {
      display: inline-block; width: 52px; height: 5px; border-radius: 999px;
      background: var(--sb-track); box-shadow: inset 0 1px 1px rgba(0, 0, 0, 0.14); overflow: hidden;
    }
    .cache-meter-fill { display: block; height: 100%; width: 0%; border-radius: 999px; transition: width 0.25s ease, filter 0.14s ease; }
    .meta-row:hover .meta-val { color: var(--sb-fg); }
    .tone-warn, .meta-row:hover .meta-val.tone-warn { color: var(--sb-amber); }
    .tone-err, .meta-row:hover .meta-val.tone-err { color: var(--sb-red); }
    .meta-row:focus-within .meta-label, .meta-row:focus-within .meta-val { color: var(--sb-fg); }

    .turn-grid {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;
      padding-top: 8px; border-top: 1px solid var(--sb-border); transition: border-top-color 0.14s ease;
    }
    .turn-grid:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border)); }
    .turn-item { display: flex; flex-direction: column; gap: 1px; padding: 3px 4px; margin: -3px -4px; border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); transition: background 0.14s ease; }
    .turn-item-label { font-size: 11px; color: var(--sb-muted); transition: color 0.14s ease; }
    .turn-item-val { font-size: 12px; font-weight: 600; transition: color 0.14s ease; }

    /* Google Flow 狀態 */
    .flow-job-box { display: flex; flex-direction: column; gap: 5px; padding: 7px 9px; border-radius: 8px; background: color-mix(in srgb, var(--sb-accent) 7%, var(--sb-hover)); border: 1px solid color-mix(in srgb, var(--sb-accent) 26%, var(--sb-border)); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent); transition: border-color 0.16s ease, box-shadow 0.16s ease; }
    .flow-job-box:hover { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border)); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
  .flow-job-box:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 48%, var(--sb-border)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .flow-job-box:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .flow-job-box:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 5px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .flow-job-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11.5px; font-weight: 500; }
    .flow-job-box:hover .flow-job-head, .flow-job-box:focus-within .flow-job-head { color: var(--sb-fg); }
    .flow-bar { height: 5px; border-radius: 999px; background: var(--sb-track); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14); overflow: hidden; }
    .flow-bar:hover { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    .flow-job-box:hover .flow-bar { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    .flow-job-box:focus-within .flow-bar { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    .flow-bar:hover .flow-bar-fill { filter: brightness(1.1); }
    .flow-bar-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--sb-accent), color-mix(in srgb, var(--sb-accent) 72%, #fff)); box-shadow: 0 0 6px color-mix(in srgb, var(--sb-accent) 36%, transparent); transition: width 0.25s ease, filter 0.14s ease; }
    .flow-job-box:hover .flow-bar-fill { filter: brightness(1.1); }
    .flow-job-box:focus-within .flow-bar-fill { filter: brightness(1.1); }
    .colab-job-box { display: flex; flex-direction: column; gap: 5px; padding: 7px 9px; border-radius: 8px; background: color-mix(in srgb, #f9ab00 9%, var(--sb-hover)); border: 1px solid color-mix(in srgb, #f9ab00 34%, var(--sb-border)); box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 12%, transparent); transition: border-color 0.16s ease, box-shadow 0.16s ease; }
    .colab-job-box:hover { border-color: color-mix(in srgb, #f9ab00 56%, var(--sb-border)); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px color-mix(in srgb, #f9ab00 16%, transparent); }
    .colab-job-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11.5px; font-weight: 500; }
    .colab-badge { display: inline-flex; align-items: center; gap: 3px; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 600; background: color-mix(in srgb, #f9ab00 20%, transparent); color: color-mix(in srgb, #d97706 85%, var(--sb-fg)); border: 1px solid color-mix(in srgb, #f9ab00 40%, transparent); }
    .colab-rt-pill { padding: 1px 5px; border-radius: 5px; font-size: 10px; font-weight: 600; background: var(--sb-card-elev); color: var(--sb-fg); border: 1px solid var(--sb-border); }
    .colab-bar { height: 4px; border-radius: 999px; background: color-mix(in srgb, var(--sb-fg) 10%, transparent); overflow: hidden; }
    .colab-bar-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #f59e0b, #f97316); transition: width 0.25s ease; }
    .colab-out { font-size: 10.5px; line-height: 1.38; padding: 4px 6px; border-radius: 6px; background: color-mix(in srgb, var(--sb-fg) 5%, var(--sb-card)); border: 1px solid var(--sb-border); color: var(--sb-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .flow-err { font-size: 11px; color: var(--sb-amber); line-height: 1.4; word-break: break-word; padding: 5px 8px; border-radius: 7px; background: color-mix(in srgb, var(--sb-amber) 10%, transparent); border: 1px solid color-mix(in srgb, var(--sb-amber) 28%, transparent); box-shadow: inset 2.5px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.06); transition: border-color 0.14s ease, box-shadow 0.14s ease; }
    .flow-err:hover { border-color: color-mix(in srgb, var(--sb-amber) 48%, transparent); box-shadow: inset 2.5px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-amber) 14%, transparent); }
  .flow-err:focus-within { border-color: color-mix(in srgb, var(--sb-amber) 58%, transparent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-amber) 18%, transparent); }
    .flow-err:focus-within:not(:active) { box-shadow: inset 2.5px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 2px color-mix(in srgb, var(--sb-amber) 18%, transparent); }
    .flow-err:hover:not(:focus-within):not(:active) { box-shadow: inset 2.5px 0 0 var(--sb-amber), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 5px color-mix(in srgb, var(--sb-amber) 14%, transparent); }

    .quota-list { display: flex; flex-direction: column; gap: 9px; }
    .quota-group { display: flex; flex-direction: column; gap: 4px; }
    .quota-group + .quota-group { padding-top: 8px; border-top: 1px solid var(--sb-border); transition: border-top-color 0.14s ease; }
    .quota-group:hover + .quota-group, .quota-group + .quota-group:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border)); }
    .quota-group-title { font-size: 12px; font-weight: 600; transition: color 0.14s ease; }
    .quota-group:hover .quota-group-title { color: var(--sb-accent); }
  .quota-group:focus-within .quota-group-title { color: var(--sb-accent); }
    .quota-bucket { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; padding: 3px 5px; margin: 0 -5px; border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); transition: background 0.14s ease; }
    .quota-bucket:hover .quota-reset { color: var(--sb-fg); }
    .quota-bucket:focus-within .quota-reset { color: var(--sb-fg); }
    .quota-bucket:hover .quota-pct { filter: brightness(1.1); }
    .quota-bucket:focus-within .quota-pct { filter: brightness(1.1); }
    .quota-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
    .quota-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .quota-reset { font-size: 11px; color: var(--sb-muted); transition: color 0.14s ease; }
    .quota-pct { font-weight: 600; min-width: 34px; text-align: right; transition: filter 0.14s ease; }
    .quota-bar-track {
      position: relative; display: inline-block; width: 68px; height: 5px; border-radius: 999px;
      background: var(--sb-track); box-shadow: inset 0 1px 1px rgba(0, 0, 0, 0.14); overflow: hidden;
    }
    .quota-bar-fill { display: block; height: 100%; border-radius: 999px; transition: width 0.25s ease, filter 0.14s ease; }
    .quota-bucket:hover .quota-pace-tick { filter: brightness(1.18); }
    .quota-bucket:focus-within .quota-pace-tick { filter: brightness(1.18); }
    .quota-bucket:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }
    .quota-bucket:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .quota-bucket:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-total:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }
    .turn-item:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }
    .usage-model:focus-within, .ctx-cell:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }
    .usage-total:focus-within:not(:active), .usage-model:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-total:hover:not(:focus-within):not(:active), .usage-model:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .meta-row:focus-within, .shortcut-item:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }
    .turn-item:focus-within:not(:active), .meta-row:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .turn-item:hover:not(:focus-within):not(:active), .meta-row:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .quota-pace-tick { position: absolute; top: 0; bottom: 0; width: 1.5px; margin-left: -0.75px; pointer-events: none; z-index: 1; }
    .quota-pace-tick.is-behind { background: var(--sb-bg); opacity: 0.72; }
    .quota-pace-tick.is-ahead { background: var(--sb-amber); opacity: 0.9; }
    .quota-group:hover .quota-pace-tick { width: 2.5px; margin-left: -1.25px; opacity: 1; box-shadow: 0 0 6px color-mix(in srgb, var(--sb-fg) 38%, transparent); }
    .quota-group:focus-within .quota-pace-tick { width: 2.5px; margin-left: -1.25px; opacity: 1; box-shadow: 0 0 6px color-mix(in srgb, var(--sb-fg) 38%, transparent); }
    .quota-bucket:hover .quota-bar-fill, .meta-row:hover .cache-meter-fill { filter: brightness(1.1); }
    .quota-bucket:focus-within .quota-bar-fill, .meta-row:focus-within .cache-meter-fill { filter: brightness(1.1); }

    .seg-controls {
      display: inline-flex; flex-shrink: 0; gap: 2px; background: var(--sb-hover);
      padding: 2px; border-radius: 7px; border: 1px solid var(--sb-border);
      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.08); transition: border-color 0.14s ease, box-shadow 0.14s ease;
    }
    .seg-controls:hover { border-color: var(--sb-border-strong); }
    .seg-controls:focus-within { border-color: var(--sb-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .seg-controls:hover:not(:focus-within) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px rgba(0, 0, 0, 0.06); }
    .seg-controls:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .seg-controls:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .seg-btn {
      appearance: none; border: 0; background: transparent; color: var(--sb-muted);
      font: inherit; font-size: 11px; padding: 3px 8px; border-radius: 5px; cursor: pointer; white-space: nowrap;
      transition: background 0.15s, color 0.15s, box-shadow 0.15s, transform 0.1s ease, filter 0.14s ease;
    }
    .seg-btn:hover:not(:disabled) { color: var(--sb-fg); background: color-mix(in srgb, var(--sb-fg) 6%, transparent); }
    .seg-btn:not(.active):not(:disabled):hover { background: color-mix(in srgb, var(--sb-card-elev) 55%, transparent); }
    .seg-btn:not(.active):not(:disabled):focus-visible { color: var(--sb-fg); background: color-mix(in srgb, var(--sb-card-elev) 55%, transparent); }
    .seg-btn:not(.active):not(:disabled):focus-visible:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .seg-btn:not(.active):not(:disabled):hover:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .seg-btn:not(.active):not(:disabled):hover:not(:active), .seg-btn:not(.active):not(:disabled):focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .seg-btn:active:not(:disabled) { transform: scale(0.97); }
    .seg-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: -1px; }
    .seg-btn.active {
      background: var(--sb-card-elev); color: var(--sb-fg); font-weight: 600;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14), inset 0 0 0 1px var(--sb-border-strong), inset 0 -1.5px 0 var(--sb-accent);
    }
    .seg-btn.active:hover:not(:disabled) { filter: brightness(1.06); }
    .seg-btn.active:not(:disabled):hover { background: var(--sb-card-elev); }
    .seg-btn.active:focus-visible:not(:disabled) { filter: brightness(1.06); }
    .seg-btn:disabled { opacity: 0.35; cursor: default; }

    .usage-card-body { display: flex; flex-direction: column; gap: 8px; min-width: 0; container-type: inline-size; container-name: usage; font-variant-numeric: tabular-nums; }
    .usage-empty, .usage-note, .usage-foot, .usage-total > span { font-size: 11.5px; color: var(--sb-muted); }
    .usage-note { transition: color 0.14s ease; }
    .usage-note:hover { color: color-mix(in srgb, var(--sb-fg) 76%, var(--sb-muted)); }
    .usage-totals { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    .usage-total { display: flex; flex-direction: column; min-width: 0; padding: 3px 5px; margin: -3px -5px; border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); transition: background 0.14s ease; }
    .usage-total > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: color 0.14s ease; }
    .usage-total > b { overflow: hidden; text-overflow: ellipsis; font-size: 13px; font-weight: 600; white-space: nowrap; color: color-mix(in srgb, var(--sb-fg) 90%, transparent); transition: color 0.14s ease; }
    .usage-heat { --usage-cell: 10px; display: flex; justify-content: flex-end; gap: 2px; width: fit-content; max-width: calc(100% + 8px); padding: 16px 4px 4px; margin: -2px -4px -4px; overflow: visible; }
    .usage-heat-col { position: relative; flex: none; display: flex; flex-direction: column; gap: 2px; }
    .usage-heat-col:hover, .usage-heat-col:focus-within { z-index: 2; }
    .usage-heat-month { position: absolute; left: 0; top: -14px; font-size: 10px; line-height: 12px; white-space: nowrap; color: var(--sb-muted); pointer-events: none; user-select: none; -webkit-user-select: none; transition: color 0.14s ease; }
    .usage-heat-col:hover .usage-heat-month { color: var(--sb-accent); }
    .usage-heat-col:focus-within .usage-heat-month { color: var(--sb-accent); }
    .usage-heat-col:nth-last-child(-n+2) .usage-heat-month { left: auto; right: 0; }
    .usage-cell { position: relative; display: block; flex: none; width: var(--usage-cell, 8px); height: var(--usage-cell, 8px); border-radius: 2px; background: color-mix(in srgb, var(--sb-fg) 9%, transparent); transition: transform 0.1s ease, filter 0.1s ease; }
    .usage-cell:not([data-future]):hover { transform: scale(1.22); filter: brightness(1.12); }
    .usage-cell:not([data-future]):focus-visible { outline: 1.5px solid var(--sb-accent); outline-offset: 1px; transform: scale(1.22); }
    .usage-cell:not([data-future]):focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 1px 4px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .usage-heat .usage-cell:not([data-future]):hover, .usage-heat .usage-cell:not([data-future]):focus-visible { z-index: 3; }
    .usage-heat[data-scale="week"] .usage-cell { height: calc(7 * var(--usage-cell) + 12px); }
    .usage-heat[data-scale="week"] .usage-cell:not([data-future]):hover, .usage-heat[data-scale="week"] .usage-cell:not([data-future]):focus-visible { transform: scale(1.18, 1.03); }
    .usage-cell[data-level="1"] { background: color-mix(in srgb, var(--sb-accent) 30%, transparent); }
    .usage-cell[data-level="2"] { background: color-mix(in srgb, var(--sb-accent) 52%, transparent); }
    .usage-cell[data-level="3"] { background: color-mix(in srgb, var(--sb-accent) 76%, transparent); }
    .usage-cell[data-level="4"] { background: var(--sb-accent); }
    .usage-cell[data-future] { visibility: hidden; }
    .usage-heat .usage-cell[data-level]:hover { outline: 1px solid var(--sb-fg); outline-offset: -1px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--sb-accent) 35%, transparent); }
    @container usage (width < 634px) { .usage-heat-col:nth-last-child(n+40) { display: none; } }
    @container usage (width < 466px) { .usage-heat-col:nth-last-child(n+27) { display: none; } }
    @container usage (width < 310px) { .usage-heat-col:nth-last-child(n+22) { display: none; } }
    @container usage (width < 250px) { .usage-heat-col:nth-last-child(n+18) { display: none; } }
    @container usage (width < 202px) { .usage-heat-col:nth-last-child(n+14) { display: none; } }
    .usage-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; transition: color 0.14s ease; }
    .usage-foot:hover { color: color-mix(in srgb, var(--sb-fg) 75%, var(--sb-muted)); }
  .usage-foot:focus-within { color: color-mix(in srgb, var(--sb-fg) 84%, var(--sb-muted)); }
    .usage-foot:focus-within:not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-foot > :first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .usage-legend { display: inline-flex; flex-shrink: 0; align-items: center; gap: 3px; transition: color 0.14s ease; }
    .usage-legend:hover { color: var(--sb-fg); }
  .usage-legend:focus-within { color: var(--sb-fg); }
    .usage-legend:focus-within:not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-foot:hover:not(:focus-within):not(:active), .usage-legend:hover:not(:focus-within):not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-nav { display: flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--sb-muted); }
    .usage-nav button { flex: none; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 5px; background: transparent; color: inherit; font: inherit; font-size: 14px; line-height: 1; cursor: pointer; transition: background 0.14s, color 0.14s, transform 0.1s; }
    .usage-nav button:hover:enabled { color: var(--sb-accent); background: var(--sb-accent-soft); }
    .usage-nav button:focus-visible:enabled { color: var(--sb-accent); background: var(--sb-accent-soft); }
    .usage-nav button:focus-visible:enabled:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .usage-nav button:hover:enabled:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .usage-nav button:hover:enabled:not(:active), .usage-nav button:focus-visible:enabled:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .usage-nav button:active:enabled { transform: scale(0.92); }
    .usage-nav button:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }
    .usage-nav button:disabled { opacity: .35; cursor: default; }
    .usage-range { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: color 0.14s ease; }
    .usage-range:hover, .usage-nav:hover .usage-range { color: var(--sb-fg); }
  .usage-nav:focus-within .usage-range { color: var(--sb-fg); }
    .usage-nav-total { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; margin-left: auto; white-space: nowrap; color: color-mix(in srgb, var(--sb-fg) 90%, transparent); transition: color 0.14s ease; }
    .usage-nav-total:hover { color: var(--sb-accent); }
    .usage-nav:hover .usage-nav-total { color: var(--sb-accent); }
  .usage-nav:focus-within .usage-nav-total { color: var(--sb-accent); }
    .usage-nav:focus-within:not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-nav:hover:not(:focus-within):not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-bars { display: flex; gap: 3px; height: 72px; margin-bottom: 14px; border-bottom: 1px solid var(--sb-border); transition: border-bottom-color 0.14s ease; }
    .usage-bars:hover { border-bottom-color: color-mix(in srgb, var(--sb-accent) 32%, var(--sb-border)); }
  .usage-bars:focus-within { border-bottom-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border)); }
    .usage-bars:focus-within:not(:active) { box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-bars:hover:not(:focus-within):not(:active) { box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .usage-bar { position: relative; flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; }
    .usage-bar-stack { display: flex; flex-direction: column-reverse; width: 100%; max-width: 16px; min-height: 2px; border-radius: 2px 2px 0 0; overflow: hidden; transition: filter 0.14s ease, transform 0.14s ease; }
    .usage-bar:hover .usage-bar-stack { filter: brightness(1.14); transform: translateY(-1px); }
    .usage-bar:focus-within .usage-bar-stack { filter: brightness(1.14); transform: translateY(-1px); }
    .usage-bar:hover .usage-bar-x { color: var(--sb-accent); font-weight: 600; }
    .usage-bar:focus-within .usage-bar-x { color: var(--sb-accent); font-weight: 600; }
    .usage-bar-x { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); font-size: 9.5px; line-height: 14px; white-space: nowrap; color: var(--sb-muted); transition: color 0.14s ease; }
    .usage-models { display: flex; flex-direction: column; gap: 5px; }
    .usage-model { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto auto; align-items: center; column-gap: 8px; font-size: 12px; padding: 2px 5px; margin: 0 -5px; border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); transition: background 0.14s ease; }
    .turn-item:hover, .quota-bucket:hover, .usage-total:hover, .usage-model:hover { background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-hover)); }
    .turn-item:focus-within, .quota-bucket:focus-within, .usage-total:focus-within, .usage-model:focus-within { background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-hover)); }
    .usage-model:hover .usage-model-name { color: var(--sb-accent); }
  .usage-model:focus-within .usage-model-name { color: var(--sb-accent); }
    .usage-dot { width: 10px; height: 10px; border-radius: 3px; transition: transform 0.14s ease; }
    .usage-model:hover .usage-dot { transform: scale(1.08); }
  .usage-model:focus-within .usage-dot { transform: scale(1.08); }
    .usage-model-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--sb-fg); transition: color 0.14s ease; }
    .usage-model-share { min-width: 30px; text-align: right; color: var(--sb-muted); transition: color 0.14s ease; }
    .usage-model:hover .usage-model-share, .usage-model:hover .usage-model-tokens { color: var(--sb-fg); }
    .usage-model:focus-within .usage-model-share, .usage-model:focus-within .usage-model-tokens { color: var(--sb-fg); }
    .usage-model-tokens { min-width: 40px; text-align: right; white-space: nowrap; font-weight: 500; color: color-mix(in srgb, var(--sb-fg) 90%, transparent); transition: color 0.14s ease; }

    /* 配置面板 */
    .settings-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 9px; border-radius: 9px; background: linear-gradient(90deg, color-mix(in srgb, var(--sb-accent) 9%, var(--sb-card)), var(--sb-card)); border: 1px solid color-mix(in srgb, var(--sb-accent) 24%, var(--sb-border)); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent); transition: border-color 0.16s ease, box-shadow 0.16s ease; }
    .settings-banner:hover { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border)); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .settings-banner:focus-within { border-color: var(--sb-accent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .settings-banner:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .settings-banner:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 10px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .settings-banner:hover .settings-banner-text { color: var(--sb-fg); }
    .settings-banner:focus-within .settings-banner-text { color: var(--sb-fg); }
    #btn-settings-mod-filter[aria-pressed="true"], #badge-custom-count[aria-pressed="true"] { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 1px 6px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    #btn-settings-mod-filter[aria-pressed="true"]:focus-visible, #badge-custom-count[aria-pressed="true"]:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; }
    #btn-settings-mod-filter[aria-pressed="true"]:focus-visible:not(:active), #badge-custom-count[aria-pressed="true"]:focus-visible:not(:active) { filter: brightness(1.06); }
    .settings-jump { position: sticky; top: 46px; z-index: 12; display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding: 4px; background: color-mix(in srgb, var(--sb-card) 88%, transparent); backdrop-filter: blur(12px) saturate(1.1); -webkit-backdrop-filter: blur(12px) saturate(1.1); border: 1px solid var(--sb-border); border-radius: 9px; box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent), 0 2px 8px rgba(0, 0, 0, 0.1); transition: border-color 0.16s ease, box-shadow 0.16s ease; }
    .settings-jump:hover { border-color: var(--sb-border-strong); box-shadow: 0 3px 10px rgba(0, 0, 0, 0.12); }
    .settings-jump:hover:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 3px 10px rgba(0, 0, 0, 0.12); }
    .settings-jump:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border-strong)); box-shadow: 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .settings-jump:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .settings-jump::-webkit-scrollbar { display: none; }
    #view-settings .card, #view-cat .card { scroll-margin-top: 94px; }
    .jump-pill {
      flex: 1 0 auto; text-align: center; appearance: none; border: 1px solid transparent; background: transparent;
      color: var(--sb-muted); font: inherit; font-size: 11px; padding: 3px 6px;
      border-radius: 6px; cursor: pointer; transition: background 0.14s, color 0.14s, border-color 0.14s, box-shadow 0.14s ease, transform 0.1s ease;
    }
    .jump-pill:hover { background: var(--sb-hover); color: var(--sb-fg); border-color: var(--sb-border-strong); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .jump-pill:active { transform: scale(0.96); }
    .jump-pill:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: -1px; color: var(--sb-fg); }
    .jump-pill:focus-visible:not(.active) { background: var(--sb-hover); border-color: var(--sb-border-strong); }
    .jump-pill.active { background: var(--sb-accent-soft); color: var(--sb-accent); border-color: var(--sb-accent); font-weight: 600; box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 18%, transparent), 0 1px 3px rgba(0, 0, 0, 0.12); }
    .jump-pill.active:hover { background: color-mix(in srgb, var(--sb-accent) 22%, transparent); border-color: var(--sb-accent); color: var(--sb-accent); box-shadow: 0 2px 6px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .jump-pill.active:focus-visible { background: color-mix(in srgb, var(--sb-accent) 22%, transparent); border-color: var(--sb-accent); color: var(--sb-accent); box-shadow: 0 2px 6px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .jump-pill.active:focus-visible:not(:active) { filter: brightness(1.06); }
    .jump-pill.active:hover:not(:active) { filter: brightness(1.06); }
    .jump-pill.active:hover:not(:active):not(:disabled) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 2px 6px color-mix(in srgb, var(--sb-accent) 24%, transparent); }
    .jump-pill:not(.active):hover:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .jump-pill:not(.active):focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .jump-pill.has-mod::after { content: ""; display: inline-block; width: 4.5px; height: 4.5px; border-radius: 50%; background: var(--sb-accent); margin-left: 3px; vertical-align: middle; box-shadow: 0 0 4px color-mix(in srgb, var(--sb-accent) 60%, transparent); }
    .settings-banner-text { font-size: 11.5px; font-weight: 500; color: var(--sb-muted); transition: color 0.14s ease; }
    .settings-search-wrap {
      position: relative; display: flex; align-items: center;
      background: var(--sb-card); border: 1px solid var(--sb-border); border-radius: 9px;
      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.05);
      padding: 0 8px; gap: 6px; transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
    }
    #shortcuts-card { border-top: 2px solid color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border)); }
    .settings-search-wrap:hover { border-color: var(--sb-border-strong); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.05), 0 1px 4px rgba(0, 0, 0, 0.06); }
    .settings-search-wrap:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 5px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .settings-search-wrap:hover .settings-search-icon { color: var(--sb-fg); }
    .settings-search-wrap:focus-within { border-color: var(--sb-accent); background: var(--sb-card-elev); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.1); }
    .settings-search-wrap:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 18%, transparent), 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .settings-search-wrap:focus-within .settings-search-icon { color: var(--sb-accent); }
    .settings-search-wrap:focus-within .shortcut-kbd { opacity: 0.35; }
    .settings-search-icon, .settings-search-wrap .shortcut-kbd { pointer-events: none; }
    .settings-search-icon { color: var(--sb-muted); flex-shrink: 0; display: inline-flex; transition: color 0.14s ease; }
    .settings-search-input {
      flex: 1; min-width: 0; border: 0; background: transparent; color: var(--sb-fg);
      font: inherit; font-size: 12px; padding: 6px 0; outline: none;
    }
    .settings-search-input:focus-visible { outline: none; }
    .settings-search-input::placeholder { color: var(--sb-muted); }
    .settings-search-clear {
      appearance: none; border: 0; background: var(--sb-hover); color: var(--sb-muted);
      width: 18px; height: 18px; border-radius: 50%; cursor: pointer; font-size: 10px;
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent); transition: background 0.14s ease, color 0.14s ease, transform 0.1s ease;
    }
    .settings-search-clear:hover { color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 16%, var(--sb-hover)); }
    .settings-search-clear:active { transform: scale(0.9); }
    .settings-search-clear:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 16%, var(--sb-hover)); }
    .settings-search-clear:focus-visible:not(:active) { transform: scale(1.06); }
    .settings-search-clear:hover:not(:active) { transform: scale(1.06); }
    .settings-search-clear:hover:not(:active), .settings-search-clear:focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .settings-empty-search {
      display: flex; flex-direction: column; align-items: center; gap: 8px;
      text-align: center; padding: 18px 12px; border-radius: var(--radius);
      background: color-mix(in srgb, var(--sb-card) 80%, var(--sb-hover));
      border: 1px dashed var(--sb-border-strong); color: var(--sb-muted); font-size: 12px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06); transition: border-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
    }
    .settings-empty-search:hover, .settings-empty-search:focus-within { border-color: var(--sb-accent); box-shadow: 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .settings-empty-search:hover:not(:active), .settings-empty-search:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .settings-empty-search:hover { color: var(--sb-fg); }
    .settings-empty-search:focus-within { color: var(--sb-fg); }
    .preset-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
    .preset-grid:focus-within:not(:active) { border-radius: 9px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .preset-grid:hover:not(:focus-within):not(:active) { border-radius: 9px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .preset-btn {
      appearance: none; text-align: left; cursor: pointer;
      border: 1px solid var(--sb-border); background: var(--sb-hover); color: var(--sb-fg);
      border-radius: 9px; padding: 8px 9px; display: flex; flex-direction: column; gap: 3px;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 5%, transparent);
      transition: border-color 0.15s, background 0.15s, transform 0.14s ease, box-shadow 0.15s ease;
    }
    .preset-btn:hover { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); transform: translateY(-1px); box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08); }
    .preset-btn:not(.active):hover:not(:active) { background: var(--sb-card-elev); }
    .preset-btn:not(.active):hover:not(:active), .preset-btn:focus-visible:not(.active):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.08); }
    .preset-btn:active { transform: translateY(0) scale(0.985); }
    .preset-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; border-color: var(--sb-accent); }
    .preset-btn:focus-visible:not(.active) { transform: translateY(-1px); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.08); }
    .preset-btn:hover .preset-title, .preset-btn:focus-visible .preset-title { color: var(--sb-accent); }
    .preset-btn:hover .preset-desc, .preset-btn:focus-visible .preset-desc { color: color-mix(in srgb, var(--sb-fg) 75%, var(--sb-muted)); }
    .preset-btn.active { border-color: var(--sb-accent); background: linear-gradient(135deg, color-mix(in srgb, var(--sb-accent) 20%, transparent), var(--sb-accent-soft)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sb-accent) 32%, transparent); }
    .preset-btn.active:hover { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sb-accent) 44%, transparent), 0 2px 8px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .preset-btn.active:focus-visible { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sb-accent) 44%, transparent), 0 2px 8px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .preset-btn.active:hover:not(:active), .preset-btn.active:focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), inset 0 0 0 1px color-mix(in srgb, var(--sb-accent) 44%, transparent), 0 2px 8px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .preset-btn.active:focus-visible:not(:active) { filter: brightness(1.05); }
    .preset-btn.active:hover:not(:active) { filter: brightness(1.05); }
    .preset-btn.active .preset-title { color: var(--sb-accent); }
    .preset-btn.active .preset-desc { color: color-mix(in srgb, var(--sb-fg) 80%, var(--sb-muted)); }
    .preset-btn.active .preset-title::after { content: " ✓"; color: var(--sb-accent); }
    .preset-title { font-size: 12px; font-weight: 600; transition: color 0.14s ease; }
    .preset-desc { font-size: 10.5px; color: var(--sb-muted); transition: color 0.14s ease; }

    .live-preview {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 8px 10px; border-radius: 8px;
      background: linear-gradient(90deg, color-mix(in srgb, var(--sb-accent) 7%, var(--sb-hover)), var(--sb-hover));
      border: 1px solid var(--sb-border); border-left: 3px solid var(--sb-accent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
      font-size: 11.5px; font-variant-numeric: tabular-nums; transition: padding 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .live-preview:hover { border-color: var(--sb-border-strong); border-left-color: var(--sb-accent); box-shadow: 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, rgba(0, 0, 0, 0.06)); }
    .live-preview:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 8px color-mix(in srgb, var(--sb-accent) 12%, rgba(0, 0, 0, 0.06)); }
  .live-preview:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .live-preview:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .live-preview:focus-within:not(:hover) { border-left-color: var(--sb-accent); }
    .live-preview-item { display: inline-flex; align-items: center; gap: 6px; transition: color 0.14s ease; }
    .live-preview-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--sb-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 28%, transparent); vertical-align: middle; margin-right: 4px; transition: transform 0.14s ease, box-shadow 0.14s ease; }
    .live-preview:hover .live-preview-dot { transform: scale(1.15); box-shadow: 0 0 0 3px color-mix(in srgb, var(--sb-accent) 34%, transparent); }
    .live-preview:focus-within .live-preview-dot { transform: scale(1.15); box-shadow: 0 0 0 3px color-mix(in srgb, var(--sb-accent) 34%, transparent); }
    .live-preview:hover .live-preview-item { color: var(--sb-fg); }
    .live-preview:focus-within .live-preview-item { color: var(--sb-fg); }

    .setting-list { display: flex; flex-direction: column; border-radius: 10px; }
    .setting-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 6px; margin: 0 -6px; border-radius: 8px; transition: background 0.14s ease, border-color 0.14s ease, padding-left 0.14s ease, box-shadow 0.14s ease; }
    .setting-row:hover { background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-hover)); box-shadow: inset 2px 0 0 color-mix(in srgb, var(--sb-accent) 38%, transparent); }
    .setting-row:hover:not(:focus-within):not(:active) { box-shadow: inset 2px 0 0 color-mix(in srgb, var(--sb-accent) 38%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.08); }
    .setting-row:focus-within { background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-hover)); box-shadow: inset 2px 0 0 var(--sb-accent); }
    .setting-row:focus-within:not(:active) { box-shadow: inset 2px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.08); }
    .setting-row:not([hidden]) ~ .setting-row:not([hidden]) { border-top: 1px solid var(--sb-border); }
    .setting-row-col { flex-direction: column; align-items: stretch; gap: 6px; }
    .seg-full { width: 100%; justify-content: space-between; }
    .seg-full .seg-btn { flex: 1; }
    .setting-info { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .setting-name { font-size: 12.5px; font-weight: 500; transition: color 0.14s ease; }
    .setting-row:hover .setting-name { color: var(--sb-fg); }
    .setting-row:focus-within .setting-name { color: var(--sb-accent); }
    .setting-row:hover .muted-mini { color: color-mix(in srgb, var(--sb-fg) 68%, var(--sb-muted)); }
    .setting-row:focus-within .muted-mini { color: color-mix(in srgb, var(--sb-fg) 68%, var(--sb-muted)); }
    .setting-desc { font-size: 11px; color: var(--sb-muted); line-height: 1.38; transition: color 0.14s ease; }
    .setting-row:hover .setting-desc, .setting-row:focus-within .setting-desc { color: color-mix(in srgb, var(--sb-fg) 72%, var(--sb-muted)); }
    .setting-controls { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }

    .switch { position: relative; display: inline-flex; width: 34px; height: 20px; flex-shrink: 0; cursor: pointer; }
    .switch input { position: absolute; opacity: 0; width: 0; height: 0; }
    .switch-track {
      position: absolute; inset: 0; border-radius: 999px;
      background: var(--sb-track); border: 1px solid var(--sb-border); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14);
      transition: background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
    }
    .switch-track::after {
      content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
      border-radius: 999px; background: #ffffff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
      transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), width 0.12s ease;
    }
    .switch:active input:not(:disabled) + .switch-track::after { width: 16px; }
    .switch:active input:checked:not(:disabled) + .switch-track::after { transform: translateX(12px); }
    .switch:hover .switch-track { border-color: var(--sb-border-strong); }
    .switch:hover input:not(:checked):not(:disabled) + .switch-track { background: color-mix(in srgb, var(--sb-fg) 10%, var(--sb-track)); border-color: var(--sb-border-strong); }
    .switch:focus-within input:not(:checked):not(:disabled) + .switch-track { background: color-mix(in srgb, var(--sb-fg) 10%, var(--sb-track)); }
    .switch:hover .switch-track::after { box-shadow: 0 1px 4px rgba(0, 0, 0, 0.34); }
    .switch:focus-within .switch-track::after { box-shadow: 0 1px 4px rgba(0, 0, 0, 0.34); }
    .switch input:checked + .switch-track { background: var(--sb-accent); border-color: var(--sb-accent); box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent); }
    .switch:hover input:checked + .switch-track { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .switch:focus-within input:checked:not(:disabled) + .switch-track { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .switch:focus-within .switch-track { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.22), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 42%, transparent); }
    .switch input:checked + .switch-track::after { transform: translateX(14px); }
    .switch input:focus-visible + .switch-track { outline: 2px solid var(--sb-accent); outline-offset: 2px; border-color: var(--sb-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .switch input:focus-visible:not(:disabled) + .switch-track { box-shadow: 0 0 0 3px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .switch input:checked:focus-visible:not(:disabled) + .switch-track { filter: brightness(1.06); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 0 0 3px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .switch:hover input:checked:not(:disabled) + .switch-track { filter: brightness(1.06); }
    .switch input:disabled + .switch-track { opacity: 0.48; cursor: default; }

    .num-group { display: inline-flex; align-items: center; gap: 4px; transition: opacity 0.15s; }
    .num-group.is-disabled, .pet-sub-group.is-disabled, .setting-row.is-disabled { opacity: 0.42; pointer-events: none; }
    .pet-sub-group {
      display: flex; flex-direction: column;
      margin: 2px 0 4px 6px; padding: 2px 4px 2px 10px; border-radius: 0 7px 7px 0;
      border-left: 2px solid color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border));
      transition: opacity 0.18s ease, border-left-color 0.18s ease, background 0.18s ease;
    }
    .pet-sub-group:not(.is-disabled):hover, .pet-sub-group:not(.is-disabled):focus-within { border-left-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 3%, transparent); }
    .pet-sub-group:not(.is-disabled):hover:not(:active), .pet-sub-group:not(.is-disabled):focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08); }
    .num-unit {
      display: inline-flex; align-items: center; background: var(--sb-hover);
      border: 1px solid var(--sb-border); border-radius: 7px; padding: 2px 6px 2px 4px; gap: 2px;
      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.06);
      transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
    }
    .num-unit:hover { border-color: var(--sb-border-strong); background: color-mix(in srgb, var(--sb-card-elev) 60%, var(--sb-hover)); }
    .num-unit:hover:not(:focus-within) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.06); }
    .num-unit:focus-within { border-color: var(--sb-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); background: var(--sb-card-elev); }
    .num-unit:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .num-unit:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .num-unit input {
      width: 32px; border: 0; background: transparent; color: var(--sb-fg);
      font: inherit; font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; outline: none;
      -moz-appearance: textfield;
    }
    .num-unit input::-webkit-outer-spin-button,
    .num-unit input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .num-unit span { font-size: 10.5px; color: var(--sb-muted); transition: color 0.14s ease; }
    .num-unit input:focus-visible { outline: none; }
    .num-unit:hover span { color: var(--sb-fg); }
    .num-unit:focus-within span { color: var(--sb-accent); }

    .setting-sub-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 0 6px; }
    .setting-sub-label { font-size: 11.5px; color: var(--sb-muted); transition: color 0.14s ease; }
    .setting-sub-row:hover .setting-sub-label, .setting-row:hover .setting-sub-label { color: var(--sb-fg); }
    .setting-sub-row:focus-within .setting-sub-label { color: var(--sb-accent); }
    .setting-row:focus-within .setting-sub-label { color: var(--sb-accent); }
    .danger-btn {
      appearance: none; border: 1px solid rgba(240, 106, 114, 0.38); background: rgba(240, 106, 114, 0.08);
      color: var(--sb-red); font: inherit; font-size: 12px; font-weight: 500;
      padding: 5px 11px; border-radius: 7px; cursor: pointer; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06); transition: background 0.15s, border-color 0.15s, box-shadow 0.15s ease, opacity 0.14s ease, transform 0.1s ease;
    }
    .danger-btn:hover:not(:disabled) { background: rgba(240, 106, 114, 0.18); border-color: rgba(240, 106, 114, 0.62); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px rgba(240, 106, 114, 0.16); }
    .danger-btn:active:not(:disabled) { transform: scale(0.96); }
    .danger-btn:focus-visible { outline: 2px solid var(--sb-red); outline-offset: 1px; }
    .danger-btn:focus-visible:not(:disabled) { background: rgba(240, 106, 114, 0.18); border-color: rgba(240, 106, 114, 0.62); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px rgba(240, 106, 114, 0.16); }
    .danger-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); }
    .danger-btn:hover:not(:disabled):not(:active) { filter: brightness(1.06); }
    .danger-btn:disabled { opacity: 0.48; cursor: default; }
    .footer-note { appearance: none; border: 1px solid transparent; background: transparent; width: 100%; font: inherit; text-align: center; font-size: 11px; color: var(--sb-muted); padding: 5px 6px; border-radius: 7px; cursor: pointer; transition: color 0.14s, background 0.14s, border-color 0.14s, box-shadow 0.14s ease, transform 0.1s ease; }
    .footer-note:hover, .footer-note:focus-visible { color: var(--sb-fg); background: var(--sb-hover); border-color: color-mix(in srgb, var(--sb-accent) 34%, var(--sb-border)); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .footer-note:active { transform: scale(0.985); }
    .footer-note:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }
    .footer-note:focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .card.is-flash { border-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-card)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .card.is-flash .card-title { color: var(--sb-accent); }
    .card.is-flash .card-title-icon { background: var(--sb-accent-soft); border-color: var(--sb-accent); }
    .card.is-flash .collapse-chevron { color: var(--sb-accent); }
    .setting-row.is-flash { background: color-mix(in srgb, var(--sb-accent) 13%, transparent); box-shadow: inset 3px 0 0 var(--sb-accent); border-radius: 6px; }
    .setting-row.is-flash .setting-name { color: var(--sb-accent); }
    
    .status-dot {
      width: 7px; height: 7px; border-radius: 50%; background: var(--sb-green); flex-shrink: 0;
      box-shadow: 0 0 0 2px rgba(63, 185, 80, 0.2); transition: background 0.18s ease, box-shadow 0.18s ease, transform 0.14s ease;
    }
    .status-dot:hover { transform: scale(1.22); }
    .status-dot.is-pending { background: var(--sb-muted); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-muted) 24%, transparent); }
    .status-dot.is-active { animation: pulse-dot 1.4s ease-in-out infinite; }
    .status-dot.is-warn { background: var(--sb-amber); box-shadow: 0 0 0 2px rgba(229, 169, 60, 0.24); }
    @keyframes pulse-dot { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.85); } }
    .collapse-trigger {
      appearance: none; border: 0; background: transparent; padding: 2px 5px; margin: -2px -5px; border-radius: 6px; color: inherit;
      font: inherit; display: inline-flex; align-items: center; gap: 5px; cursor: pointer; transition: background 0.14s ease;
    }
    .collapse-trigger:hover { background: var(--sb-hover); }
    .collapse-trigger:active { transform: scale(0.99); }
    .collapse-trigger:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }
    .collapse-trigger:focus-visible:not(:disabled) { background: var(--sb-hover); }
    .collapse-trigger:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 14%, rgba(0, 0, 0, 0.08)); }
    .collapse-trigger:hover:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 6%, transparent), 0 1px 4px rgba(0, 0, 0, 0.08); }
    .collapse-chevron { transition: transform 0.16s ease, color 0.14s ease; color: var(--sb-muted); }
    .collapse-trigger:hover .card-title, .collapse-trigger:hover .collapse-chevron, .collapse-trigger:focus-visible .card-title, .collapse-trigger:focus-visible .collapse-chevron { color: var(--sb-fg); }
    .card.is-collapsed .collapse-chevron { transform: rotate(-90deg); }
    .card.is-collapsed .collapse-trigger:hover .collapse-chevron, .card.is-collapsed .collapse-trigger:focus-visible .collapse-chevron { color: var(--sb-accent); }
    .card.is-collapsed .collapse-trigger:hover .card-title, .card.is-collapsed .collapse-trigger:focus-visible .card-title { color: var(--sb-accent); }
    .card.is-collapsed:hover, .card.is-collapsed:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border-strong)); }
    .card.is-collapsed:hover:not(:active), .card.is-collapsed:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 2px 8px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .card.is-collapsed { padding-top: 9px; padding-bottom: 9px; gap: 0; }
    .card.is-collapsed .card-body { display: none; }
    .action-btn-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .subtle-btn {
      appearance: none; border: 1px solid var(--sb-border-strong); background: var(--sb-hover);
      color: var(--sb-fg); font: inherit; font-size: 11.5px; font-weight: 500;
      padding: 5px 10px; border-radius: 7px; cursor: pointer; transition: background 0.15s, border-color 0.15s, box-shadow 0.15s ease, opacity 0.14s ease, transform 0.1s ease; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
    }
    .subtle-btn:hover:not(:disabled) { background: var(--sb-card-elev); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-muted)); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1); }
    .subtle-btn:focus-visible:not(:disabled) { background: var(--sb-card-elev); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-muted)); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1); }
    .subtle-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; }
    .subtle-btn:focus-visible:not(:disabled):not(:active) { filter: brightness(1.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(0, 0, 0, 0.12); }
    .subtle-btn:hover:not(:disabled):not(:active) { filter: brightness(1.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(0, 0, 0, 0.12); }
    .subtle-btn:disabled { opacity: 0.48; cursor: default; }
    .btn-accent { border-color: var(--sb-accent); background: var(--sb-accent-soft); color: var(--sb-accent); font-weight: 600; }
    .btn-accent:hover:not(:disabled) { border-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 24%, transparent); box-shadow: 0 1px 5px color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    .btn-accent:active:not(:disabled) { transform: scale(0.97); }
    .btn-accent:focus-visible { box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .btn-accent:focus-visible:not(:disabled) { background: color-mix(in srgb, var(--sb-accent) 24%, transparent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent), 0 1px 5px color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    .btn-accent:focus-visible:not(:disabled):not(:active) { filter: brightness(1.06); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 20%, transparent), 0 1px 5px color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    .btn-accent:hover:not(:disabled):not(:active) { filter: brightness(1.06); }
    .ml-auto { margin-left: auto; }
    .inline-gap { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
    .flex-end { justify-content: flex-end; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .tab-btn, .seg-btn, .jump-pill, .preset-btn, .pill-btn, .cat-topic-btn, .cat-theme-btn { user-select: none; -webkit-user-select: none; }
    .subtle-btn:active:not(:disabled) { transform: scale(0.97); }
    .import-box { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; border-top: 1px solid var(--sb-border); transition: border-top-color 0.16s ease; }
    .import-box:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 26%, var(--sb-border)); }
    .import-box:focus-within { border-top-color: color-mix(in srgb, var(--sb-accent) 44%, var(--sb-border)); }
    .import-box:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .import-box:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .import-box textarea {
      width: 100%; min-height: 68px; resize: vertical; padding: 7px 8px;
      border-radius: 7px; border: 1px solid var(--sb-border-strong); background: var(--sb-hover);
      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.06);
      color: var(--sb-fg); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px; line-height: 1.45; outline: none;
      scrollbar-width: thin; scrollbar-color: var(--sb-border-strong) transparent;
    }
    #btn-toggle-import[aria-expanded="true"] { border-color: var(--sb-accent); background: var(--sb-accent-soft); color: var(--sb-accent); font-weight: 600; }
    #btn-toggle-import[aria-expanded="true"]:focus-visible { box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    #btn-toggle-import[aria-expanded="true"]:focus-visible:not(:active) { filter: brightness(1.06); }
    .ctx-copy-btn {
      appearance: none; border: 1px solid transparent; background: transparent; color: var(--sb-muted);
      padding: 2px 6px; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center;
      font-size: 11px; gap: 3px; transition: background 0.15s, color 0.15s, border-color 0.15s;
    }
    .ctx-copy-btn:hover { background: var(--sb-hover); color: var(--sb-accent); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .ctx-copy-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; background: var(--sb-hover); color: var(--sb-accent); border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .ctx-copy-btn:hover:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.08); }
    .ctx-copy-btn:active { transform: scale(0.95); }

    .cat-input {
      width: 100%; padding: 6px 8px; border-radius: 7px;
      border: 1px solid var(--sb-border-strong); background: var(--sb-hover);
      color: var(--sb-fg); font: inherit; font-size: 12px; outline: none;
      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.06);
      transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
    }
    .cat-call-input { width: 92px; text-align: center; }
    .cat-input, .import-box textarea { box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.05); transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease; }
    .settings-search-input, .cat-input, .num-unit input, .import-box textarea { caret-color: var(--sb-accent); }
    .cat-input:hover, .import-box textarea:hover { border-color: color-mix(in srgb, var(--sb-accent) 48%, var(--sb-border-strong)); }
    .cat-input:hover:not(:focus), .import-box textarea:hover:not(:focus) { background: color-mix(in srgb, var(--sb-card-elev) 60%, var(--sb-hover)); }
    .cat-input::placeholder, .import-box textarea::placeholder { color: var(--sb-muted); opacity: 0.85; }
    .cat-input:focus, .import-box textarea:focus { border-color: var(--sb-accent); background: var(--sb-card-elev); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.08); }
    .cat-input:focus-visible, .import-box textarea:focus-visible { outline: none; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .import-box textarea:focus-within { scrollbar-color: var(--sb-accent) transparent; }
    .text-muted { color: var(--sb-muted); }
    .muted-mini { color: var(--sb-muted); font-size: 11px; }
    .cat-name-link { cursor: pointer; transition: color 0.14s ease; }
    .cat-name-link:hover { text-decoration: underline; text-underline-offset: 2px; color: var(--sb-accent); }
    .cat-name-link:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; border-radius: 4px; text-decoration: underline; text-underline-offset: 2px; color: var(--sb-accent); }
    .cat-name-link:focus-visible:not(:active) { background: var(--sb-accent-soft); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .cat-name-link:hover:not(:active) { background: var(--sb-accent-soft); border-radius: 4px; }
    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
      outline: 2px solid var(--sb-accent); outline-offset: 1px;
    }
    .pet-status-pill { margin-left: 4px; font-size: 10px; }
    #badge-model { max-width: 148px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pill-btn { cursor: pointer; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); transition: background 0.15s, border-color 0.15s, box-shadow 0.15s ease, filter 0.14s ease, opacity 0.14s ease, transform 0.1s ease; }
    .pill-btn:hover:not(:disabled) { border-color: var(--sb-accent); filter: brightness(1.08); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    .pill-btn:active:not(:disabled) { transform: scale(0.96); }
    .pill-btn:disabled { opacity: 0.48; cursor: default; }
    .pill-btn:focus-visible { outline-offset: 2px; border-color: var(--sb-accent); }
    .pill-btn:focus-visible:not(:disabled) { filter: brightness(1.08); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    .pill-btn:hover:not(:disabled):not(:active), .pill-btn:focus-visible:not(:disabled):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    .ctx-cell, .turn-item, .usage-total, .quota-bucket, .usage-model, .meta-row, .ctx-pct, .shortcut-item, .cat-hint-bar, .usage-bar, .usage-cell, .live-preview, .settings-banner, .usage-foot { cursor: default; }
    .pill-btn[aria-pressed="true"] { background: var(--sb-accent); color: #ffffff; border-color: var(--sb-accent); font-weight: 600; box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 1px 3px color-mix(in srgb, var(--sb-accent) 24%, transparent); }
    .pill-btn[aria-pressed="true"]:hover:not(:disabled) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 2px 6px color-mix(in srgb, var(--sb-accent) 32%, transparent); }
    .pill-btn[aria-pressed="true"]:focus-visible:not(:disabled) { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 22%, transparent), 0 2px 6px color-mix(in srgb, var(--sb-accent) 32%, transparent); }
    .is-armed { border-color: var(--sb-red) !important; background: rgba(224, 108, 117, 0.18) !important; color: var(--sb-red) !important; box-shadow: 0 0 0 2px rgba(224, 108, 117, 0.18); }
    .is-armed:hover:not(:disabled) { background: rgba(224, 108, 117, 0.28) !important; box-shadow: 0 0 0 2px rgba(224, 108, 117, 0.26), 0 2px 6px rgba(224, 108, 117, 0.18); }
    .is-armed:focus-visible:not(:disabled) { background: rgba(224, 108, 117, 0.28) !important; box-shadow: 0 0 0 2px rgba(224, 108, 117, 0.26), 0 2px 6px rgba(224, 108, 117, 0.18); }
    .danger-btn:focus-visible, .is-armed:focus-visible { outline-color: var(--sb-red); }
    .setting-row.is-modified { box-shadow: inset 2px 0 0 var(--sb-accent); padding-left: 9px; background: color-mix(in srgb, var(--sb-accent) 4%, transparent); }
    .setting-row.is-modified:hover { background: color-mix(in srgb, var(--sb-accent) 9%, transparent); }
    .setting-row.is-modified:focus-within { background: color-mix(in srgb, var(--sb-accent) 11%, transparent); box-shadow: inset 3px 0 0 var(--sb-accent); }
    .setting-row.is-modified:focus-within:not(:active) { box-shadow: inset 3px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.1); }
    .setting-row.is-modified:hover:not(:focus-within):not(:active) { box-shadow: inset 3px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.1); }
    .setting-row.is-modified:hover .setting-name { color: var(--sb-accent); }
    .setting-row.is-modified:focus-within .setting-name { color: var(--sb-accent); }
    .setting-row.is-modified .setting-desc::after, .setting-row.is-modified .setting-name:only-child::after { content: " · 雙擊還原"; font-size: 11px; color: var(--sb-accent); font-weight: 500; opacity: 0; transition: opacity 0.14s ease; pointer-events: none; }
    .setting-row.is-modified:hover .setting-desc::after, .setting-row.is-modified:focus-within .setting-desc::after, .setting-row.is-modified:hover .setting-name:only-child::after, .setting-row.is-modified:focus-within .setting-name:only-child::after { opacity: 1; }
    .setting-row.is-modified .setting-info { cursor: pointer; user-select: none; -webkit-user-select: none; }
    .setting-row.is-modified .setting-name:not(:only-child)::after {
      content: ''; display: inline-block; width: 5px; height: 5px; border-radius: 999px;
      background: var(--sb-accent); margin-left: 5px; vertical-align: 1px;
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 26%, transparent);
    }
    .shortcuts-grid {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 10px;
      font-size: 11px; color: var(--sb-muted);
    }
    .shortcuts-grid:focus-within:not(:active) { border-radius: 7px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .shortcuts-grid:hover:not(:focus-within):not(:active) { border-radius: 7px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .shortcut-item { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 6px; border-radius: 6px; border: 1px solid transparent; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease; }
    .shortcut-item:hover { background: color-mix(in srgb, var(--sb-accent) 7%, var(--sb-hover)); color: var(--sb-fg); border-color: color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border)); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06); }
    .shortcut-item:focus-within { background: color-mix(in srgb, var(--sb-accent) 7%, var(--sb-hover)); color: var(--sb-fg); border-color: color-mix(in srgb, var(--sb-accent) 28%, var(--sb-border)); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06); }
    .ctx-cell:focus-within:not(:active), .shortcut-item:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .ctx-cell:hover:not(:focus-within):not(:active), .shortcut-item:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .shortcut-item:hover .shortcut-kbd { border-color: var(--sb-accent); color: var(--sb-accent); background: var(--sb-accent-soft); }
    .shortcut-item:focus-within .shortcut-kbd { border-color: var(--sb-accent); color: var(--sb-accent); background: var(--sb-accent-soft); }
    .shortcut-item:hover:not(:active) .shortcut-kbd, .shortcut-item:focus-within:not(:active) .shortcut-kbd { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 3px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .shortcut-kbd {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 10.5px; padding: 1px 5px; border-radius: 4px;
      background: var(--sb-hover); border: 1px solid var(--sb-border); color: var(--sb-fg);
      box-shadow: inset 0 -1px 0 var(--sb-border-strong), 0 1px 1px rgba(0, 0, 0, 0.08); white-space: nowrap; transition: opacity 0.14s ease, border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
    }
    @keyframes panelReveal { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: translateY(0); } }
    #save-toast, #cat-toast { font-weight: 600; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.14); }
    #save-toast.is-ok, #cat-toast.is-ok { box-shadow: 0 1px 6px rgba(63, 185, 80, 0.22); }
    #save-toast.is-err, #cat-toast.is-err { box-shadow: 0 1px 6px rgba(224, 108, 117, 0.24); }
    #shortcuts-card:not([hidden]), #import-box:not([hidden]), #save-toast:not([hidden]), #cat-toast:not([hidden]), #settings-empty-search:not([hidden]) {
      animation: panelReveal 0.14s ease-out;
    }

    .cat-card {
      padding: 8px 11px; gap: 0;
      background: linear-gradient(135deg, color-mix(in srgb, var(--sb-accent) 7%, var(--sb-card)), var(--sb-card));
      border-color: color-mix(in srgb, var(--sb-accent) 22%, var(--sb-border));
      box-shadow: 0 2px 10px color-mix(in srgb, var(--sb-accent) 9%, rgba(0, 0, 0, 0.06));
    }
    .cat-card:hover, .cat-card:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); box-shadow: 0 3px 14px color-mix(in srgb, var(--sb-accent) 14%, rgba(0, 0, 0, 0.08)); }
    .cat-card:hover:not(:active), .cat-card:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 3px 14px color-mix(in srgb, var(--sb-accent) 14%, rgba(0, 0, 0, 0.08)); }
    .cat-stage { display: flex; align-items: flex-end; gap: 10px; min-height: 78px; }
    .cat-avatar-wrap {
      position: relative; flex-shrink: 0; width: 78px; height: 78px;
      display: flex; align-items: flex-end; justify-content: center;
      cursor: pointer; user-select: none; -webkit-user-select: none;
      background: transparent; border: 0; padding: 0; border-radius: 12px;
      transition: transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .cat-avatar-wrap:hover { transform: translateY(-2px); }
    .cat-avatar-wrap:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; }
    .cat-avatar-wrap:focus-visible:not(.is-pressed) { transform: translateY(-2px); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .cat-avatar-wrap.is-pressed { transform: translateY(2px) scale(0.96, 0.91); }
    .cat-avatar-wrap.is-bounce { animation: catBounce 0.42s cubic-bezier(0.22, 1, 0.36, 1); }
    .cat-avatar-wrap.is-working .cat-img { animation: catBreathe 2.2s ease-in-out infinite; }
    .cat-avatar-wrap.is-happy .cat-img { animation: catHappy 0.68s cubic-bezier(0.22, 1, 0.36, 1) 2; }
    .cat-avatar-wrap.is-doze .cat-img { animation: catDoze 3.4s ease-in-out infinite; }
    .cat-avatar-wrap.is-low .cat-img { animation: catDizzy 2.6s ease-in-out infinite; }
    .cat-img {
      width: 78px; height: 78px; object-fit: contain; display: block;
      filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.24));
      transition: filter 0.14s ease;
      pointer-events: none;
    }
    .cat-avatar-wrap:hover .cat-img, .cat-avatar-wrap:focus-visible .cat-img { filter: drop-shadow(0 4px 10px color-mix(in srgb, var(--sb-accent) 28%, rgba(0, 0, 0, 0.24))); }
    .cat-work-badge {
      position: absolute; top: 2px; right: -2px;
      display: inline-flex; align-items: center; gap: 2px;
      padding: 2px 5px; border-radius: 999px;
      background: color-mix(in srgb, var(--sb-card-elev) 88%, transparent); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); border: 1px solid var(--sb-accent);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 5px rgba(0, 0, 0, 0.22); transition: box-shadow 0.14s ease;
    }
    .cat-avatar-wrap:hover .cat-work-badge { box-shadow: 0 2px 8px color-mix(in srgb, var(--sb-accent) 34%, rgba(0, 0, 0, 0.22)); }
    .cat-avatar-wrap:focus-within .cat-work-badge { box-shadow: 0 2px 8px color-mix(in srgb, var(--sb-accent) 34%, rgba(0, 0, 0, 0.22)); }
    .cat-work-dot {
      width: 4px; height: 4px; border-radius: 50%; background: var(--sb-accent);
      animation: catWorkDot 1.2s ease-in-out infinite;
    }
    .cat-work-dot:nth-child(2) { animation-delay: 0.2s; }
    .cat-work-dot:nth-child(3) { animation-delay: 0.4s; }
    .cat-bubble-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; padding-bottom: 2px; }
    .cat-bubble {
      position: relative; padding: 8px 11px; border-radius: 14px;
      background: var(--sb-card-elev);
      border: 1.5px solid color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong));
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(0, 0, 0, 0.14);
      font-size: 12px; line-height: 1.45; color: var(--sb-fg);
      min-height: 44px; display: flex; flex-direction: column; justify-content: center; gap: 3px; cursor: pointer;
      animation: panelReveal 0.16s ease-out;
      transition: border-color 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease;
    }
    .cat-bubble:hover { border-color: var(--sb-accent); box-shadow: 0 3px 10px color-mix(in srgb, var(--sb-accent) 16%, rgba(0, 0, 0, 0.14)); }
    .cat-bubble:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; border-color: var(--sb-accent); }
    .cat-bubble:focus-visible:not(.is-warn):not(.is-err) { box-shadow: 0 3px 10px color-mix(in srgb, var(--sb-accent) 16%, rgba(0, 0, 0, 0.14)); }
    .cat-bubble:hover:not(.is-warn):not(.is-err), .cat-bubble:focus-visible:not(.is-warn):not(.is-err) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 3px 10px color-mix(in srgb, var(--sb-accent) 16%, rgba(0, 0, 0, 0.14)); }
    .cat-bubble:focus-visible:not(:active) { transform: translateY(-1px); }
    .cat-bubble:hover:not(:active) { transform: translateY(-1px); }
    .cat-bubble.is-warn:focus-visible { outline-color: var(--sb-amber); border-color: var(--sb-amber); }
    .cat-bubble.is-warn:focus-visible:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 3px 10px rgba(212, 148, 10, 0.22); }
    .cat-bubble.is-err:focus-visible { outline-color: var(--sb-red); border-color: var(--sb-red); }
    .cat-bubble.is-err:focus-visible:not(:active) { box-shadow: 0 3px 10px rgba(224, 108, 117, 0.22); }
    .cat-bubble:active { transform: scale(0.99); }
    .cat-bubble.is-warn { border-color: rgba(212, 148, 10, 0.65); }
    .cat-bubble.is-warn:hover { border-color: var(--sb-amber); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 3px 10px rgba(212, 148, 10, 0.22); }
    .cat-bubble.is-err { border-color: rgba(224, 108, 117, 0.72); }
    .cat-bubble.is-err:hover { border-color: var(--sb-red); box-shadow: 0 3px 10px rgba(224, 108, 117, 0.22); }
    .cat-bubble-title { font-size: 11px; font-weight: 700; color: var(--sb-accent); display: flex; align-items: center; justify-content: space-between; gap: 6px; transition: filter 0.14s ease; }
    .cat-bubble:hover .cat-bubble-title { filter: brightness(1.08); }
    .cat-bubble:focus-visible .cat-bubble-title { filter: brightness(1.08); }
    .cat-bubble-quote { font-size: 13px; font-weight: 600; letter-spacing: 0.02em; color: var(--sb-fg); padding: 2px 0; }
    .cat-bubble-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11.5px; }
    .cat-bubble-pct { min-width: 34px; text-align: right; font-weight: 700; transition: color 0.14s ease; }
    .cat-bubble:hover .cat-bubble-pct { color: var(--sb-accent); }
    .cat-bubble:focus-visible .cat-bubble-pct { color: var(--sb-accent); }
    .cat-bubble-dots { display: flex; align-items: center; gap: 5px; padding-left: 6px; }
    .cat-bubble-dots i {
      display: inline-block; border-radius: 50%; background: var(--sb-card-elev);
      border: 1.5px solid color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong));
      transition: border-color 0.14s ease;
    }
    .cat-bubble:hover + .cat-bubble-dots i, .cat-bubble:focus-visible + .cat-bubble-dots i { border-color: var(--sb-accent); }
    .cat-bubble.is-warn + .cat-bubble-dots i { border-color: rgba(212, 148, 10, 0.65); }
    .cat-bubble.is-warn:hover + .cat-bubble-dots i, .cat-bubble.is-warn:focus-visible + .cat-bubble-dots i { border-color: var(--sb-amber); }
    .cat-bubble.is-err + .cat-bubble-dots i { border-color: rgba(224, 108, 117, 0.72); }
    .cat-bubble.is-err:hover + .cat-bubble-dots i, .cat-bubble.is-err:focus-visible + .cat-bubble-dots i { border-color: var(--sb-red); }
    .cat-bubble-dots i:first-child { width: 8px; height: 6px; }
    .cat-bubble-dots i:last-child { width: 5px; height: 4px; }
    .cat-hint-bar { display: flex; align-items: center; justify-content: space-between; font-size: 10.5px; color: var(--sb-muted); padding: 0 2px; transition: color 0.14s ease; }
    .cat-hint-bar:hover { color: var(--sb-fg); }
  .cat-hint-bar:focus-within { color: var(--sb-fg); }
    .cat-hint-bar:focus-within:not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-hint-bar:hover:not(:focus-within):not(:active) { border-radius: 6px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-card:hover .cat-hint-bar, .cat-card:focus-within .cat-hint-bar { color: color-mix(in srgb, var(--sb-fg) 68%, var(--sb-muted)); }
    .cat-hub-stage { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 8px 6px 4px; border-radius: 9px; background: color-mix(in srgb, var(--sb-hover) 45%, transparent); border: 1px solid var(--sb-border); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 5%, transparent); transition: border-color 0.16s ease, box-shadow 0.16s ease; }
    .cat-hub-stage:hover { border-color: color-mix(in srgb, var(--sb-accent) 34%, var(--sb-border-strong)); }
    .cat-hub-stage:focus-within { border-color: color-mix(in srgb, var(--sb-accent) 52%, var(--sb-border-strong)); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--sb-fg) 5%, transparent), 0 2px 10px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .cat-hub-stage:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 10px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .cat-hub-stage:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 10px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .cat-hub-stage .cat-bubble { width: 100%; min-height: 54px; text-align: left; }
    .cat-hub-avatar { width: 104px; height: 104px; background: radial-gradient(circle at 50% 60%, color-mix(in srgb, var(--sb-accent) 18%, transparent), transparent 70%); }
    .cat-hub-avatar:hover, .cat-hub-avatar:focus-visible { background: radial-gradient(circle at 50% 60%, color-mix(in srgb, var(--sb-accent) 28%, transparent), transparent 72%); }
    .cat-hub-avatar:focus-visible:not(:active) { transform: scale(1.03); }
    .cat-hub-avatar:hover:not(:active) { transform: scale(1.03); }
    .cat-hub-avatar .cat-img { width: 100%; height: 100%; }
    .cat-bond-row { display: flex; align-items: center; justify-content: center; gap: 6px; }
    .cat-bond-row .pill { font-size: 10.5px; padding: 2px 9px; transition: background 0.16s ease, color 0.16s ease, border-color 0.16s ease, box-shadow 0.14s ease, transform 0.1s ease; }
    .cat-bond-row .pill.is-accent:hover { box-shadow: 0 1px 6px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    .cat-bond-row .pill.is-accent:focus-visible { box-shadow: 0 1px 6px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    .cat-bond-row .pill.is-accent:focus-visible:not(:active) { filter: brightness(1.06); }
    .cat-bond-row .pill.is-accent:active { transform: scale(0.95); }
    .cat-bond-row .pill.is-accent:focus-visible, #cat-bond-pill:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; }
    #cat-bond-pill:focus-visible { box-shadow: 0 1px 6px color-mix(in srgb, var(--sb-accent) 26%, transparent); }
    #cat-bond-pill:focus-visible:not(:active) { filter: brightness(1.06); }
    .cat-topic-bar {
      display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 5px;
      width: 100%; padding-top: 6px; border-top: 1px solid var(--sb-border); transition: border-top-color 0.16s ease;
    }
    .cat-topic-bar:hover { border-top-color: color-mix(in srgb, var(--sb-accent) 26%, var(--sb-border)); }
    .cat-topic-bar:focus-within { border-top-color: color-mix(in srgb, var(--sb-accent) 40%, var(--sb-border)); }
    .cat-topic-bar:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-topic-bar:hover:not(:focus-within):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-topic-btn {
      appearance: none; border: 1px solid var(--sb-border); background: var(--sb-hover); color: var(--sb-muted);
      font: inherit; font-size: 11px; padding: 3px 8px; border-radius: 999px; cursor: pointer;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06); transition: background 0.14s, color 0.14s, border-color 0.14s, box-shadow 0.14s ease, transform 0.1s;
    }
    .cat-topic-btn:hover, .cat-topic-btn.active { background: var(--sb-accent-soft); color: var(--sb-accent); border-color: color-mix(in srgb, var(--sb-accent) 48%, transparent); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1); }
    .cat-topic-btn.active { font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1); }
    .cat-topic-btn.active:hover { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 16%, transparent), 0 1px 4px color-mix(in srgb, var(--sb-accent) 24%, transparent); }
    .cat-topic-btn.active:focus-visible { box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 16%, transparent), 0 1px 4px color-mix(in srgb, var(--sb-accent) 24%, transparent); }
    .cat-topic-btn.active:focus-visible:not(:active) { filter: brightness(1.06); }
    .cat-topic-btn.active:hover:not(:active) { filter: brightness(1.06); }
    .cat-topic-btn:active { transform: scale(0.95); }
    .cat-topic-btn:focus-visible, .cat-theme-btn:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 1px; border-color: var(--sb-accent); }
    .cat-topic-btn:focus-visible:not(.active) { background: var(--sb-accent-soft); color: var(--sb-accent); }
    .cat-topic-btn:focus-visible:not(.active):not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .cat-topic-btn:not(.active):hover:not(:active) { box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .cat-topic-btn:not(.active):hover:not(:active), .cat-topic-btn:focus-visible:not(.active):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 18%, transparent); }
    .cat-theme-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; padding: 2px 0; }
    .is-xuner-anim { background-size: 600% 100%; background-repeat: no-repeat; animation: xuner-idle-strip 0.72s steps(6) infinite; object-fit: contain; }
    @keyframes xuner-idle-strip { from { background-position: 0% 0%; } to { background-position: 120% 0%; } }
    .is-action-strip { background-size: 1600% 100%; background-repeat: no-repeat; animation: mascot-action-strip 1.28s steps(16) infinite; object-fit: contain; }
    .cat-avatar-wrap.is-working .cat-img.is-action-strip { animation: mascot-action-strip 0.8s steps(16) infinite; }
    @keyframes mascot-action-strip { from { background-position: 0% 0%; } to { background-position: 106.6667% 0%; } }
    .ctx-quick-actions { display: inline-flex; align-items: center; gap: 4px; }
    .cat-theme-btn {
      appearance: none; border: 1px solid var(--sb-border); background: var(--sb-hover); color: var(--sb-fg);
      border-radius: 9px; padding: 6px 3px 5px; cursor: pointer;
      display: flex; flex-direction: column; align-items: center; gap: 3px;
      font: inherit; font-size: 10.5px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06); transition: border-color 0.14s, background 0.14s, color 0.14s ease, box-shadow 0.14s ease, transform 0.1s;
    }
    .cat-theme-btn:hover { border-color: color-mix(in srgb, var(--sb-accent) 42%, var(--sb-border-strong)); background: var(--sb-card-elev); transform: translateY(-1px); box-shadow: 0 2px 6px rgba(0, 0, 0, 0.1); }
    .cat-theme-btn:active { transform: scale(0.96); }
    .cat-theme-btn.active { border-color: var(--sb-accent); background: linear-gradient(135deg, color-mix(in srgb, var(--sb-accent) 20%, transparent), var(--sb-accent-soft)); color: var(--sb-accent); font-weight: 600; box-shadow: 0 2px 6px color-mix(in srgb, var(--sb-accent) 22%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.2); }
    .cat-theme-btn.active:hover { box-shadow: 0 3px 10px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .cat-theme-btn.active:focus-visible { box-shadow: 0 3px 10px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .cat-theme-btn.active:focus-visible:not(:active) { filter: brightness(1.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 3px 10px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    .cat-theme-btn.active:hover:not(:active) { filter: brightness(1.05); }
    .cat-theme-btn.active:hover:not(:active):not(:disabled) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 3px 10px color-mix(in srgb, var(--sb-accent) 28%, transparent); }
    #cat-theme-custom-btn { border-style: dashed; }
    #cat-theme-custom-btn.active { border-style: solid; }
    .cat-theme-btn:not(.active):hover:not(:active) { filter: brightness(1.05); }
    .cat-theme-btn:not(.active):hover:not(:active), .cat-theme-btn:focus-visible:not(.active):not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.1); }
    .cat-theme-btn:focus-visible:not(.active) { background: var(--sb-card-elev); transform: translateY(-1px); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.1); }
    .cat-theme-thumb { width: 32px; height: 32px; object-fit: contain; display: block; pointer-events: none; transition: transform 0.14s ease; }
    .cat-theme-thumb:not([src]) { opacity: 0; }
    .cat-theme-auto-icon {
      width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
      background: var(--sb-card-elev); border: 1px solid var(--sb-border-strong); font-size: 14px; transition: transform 0.14s ease, border-color 0.14s ease, color 0.14s ease;
     box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08); }
    .cat-theme-btn:hover .cat-theme-thumb, .cat-theme-btn:hover .cat-theme-auto-icon, .cat-theme-btn:focus-visible .cat-theme-thumb, .cat-theme-btn:focus-visible .cat-theme-auto-icon { transform: scale(1.08); }
    .cat-theme-btn:hover .cat-theme-auto-icon, .cat-theme-btn.active .cat-theme-auto-icon { border-color: var(--sb-accent); color: var(--sb-accent); }
    .cat-theme-btn:focus-visible .cat-theme-auto-icon { border-color: var(--sb-accent); color: var(--sb-accent); }
    .cat-quote-add { display: flex; gap: 6px; }
    .cat-quote-add .cat-input { flex: 1; }
    .cat-quote-add:focus-within .btn-accent { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 5px color-mix(in srgb, var(--sb-accent) 20%, transparent); }
    .cat-quote-add:focus-within:not(:active) { border-radius: 7px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-quote-add:hover:not(:focus-within):not(:active) { border-radius: 7px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-quote-list { display: flex; flex-direction: column; gap: 4px; max-height: 170px; overflow-y: auto; padding: 1px 2px 2px 0; scroll-behavior: smooth; scrollbar-width: thin; scrollbar-color: var(--sb-border-strong) transparent; }
    .cat-quote-list:focus-within { scrollbar-color: var(--sb-accent) transparent; }
    .cat-quote-list:focus-within:not(:active) { border-radius: 7px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-quote-list:hover:not(:focus-within):not(:active) { border-radius: 7px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-quote-list:hover { scrollbar-color: color-mix(in srgb, var(--sb-accent) 70%, var(--sb-border-strong)) transparent; }
    .cat-quote-item {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      padding: 5px 8px; border-radius: 7px; border: 1px solid var(--sb-border); background: var(--sb-hover);
      font-size: 11.5px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); transition: border-color 0.14s, background 0.14s, padding-left 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease;
    }
    .cat-quote-item:hover { border-color: color-mix(in srgb, var(--sb-accent) 38%, var(--sb-border-strong)); background: var(--sb-card-elev); box-shadow: 0 1px 4px color-mix(in srgb, var(--sb-accent) 10%, transparent); }
    .cat-quote-item:hover:not(.is-active), .cat-quote-item:focus-within:not(.is-active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 4px color-mix(in srgb, var(--sb-accent) 12%, transparent); }
    .cat-quote-item:hover .cat-quote-text { color: var(--sb-fg); }
    .cat-quote-item:focus-within .cat-quote-text { color: var(--sb-fg); }
    .cat-quote-item:focus-within { border-color: var(--sb-accent); background: color-mix(in srgb, var(--sb-accent) 6%, var(--sb-card-elev)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--sb-accent) 14%, transparent); }
    .cat-quote-item:focus-within:not(:active) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 2px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .cat-quote-item:active { transform: scale(0.99); border-color: var(--sb-accent); }
    .cat-quote-item.is-active { border-color: var(--sb-accent); background: var(--sb-accent-soft); box-shadow: inset 2px 0 0 var(--sb-accent); padding-left: 10px; }
    .cat-quote-item.is-active:hover, .cat-quote-item.is-active:focus-within { background: color-mix(in srgb, var(--sb-accent) 22%, transparent); }
    .cat-quote-item.is-active:hover:not(:active) { box-shadow: inset 2px 0 0 var(--sb-accent), inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .cat-quote-item.is-active .cat-quote-text { color: var(--sb-accent); font-weight: 600; }
    .cat-quote-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; transition: color 0.14s ease; }
    .cat-quote-text:hover { color: var(--sb-accent); }
    .cat-quote-text:focus-visible { outline: 2px solid var(--sb-accent); outline-offset: 2px; border-radius: 4px; color: var(--sb-accent); }
    .cat-quote-text:focus-visible:not(:active) { background: var(--sb-accent-soft); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px color-mix(in srgb, var(--sb-accent) 16%, transparent); }
    .cat-quote-text:hover:not(:active) { background: var(--sb-accent-soft); border-radius: 4px; }
    .cat-quote-del {
      appearance: none; border: 0; background: transparent; color: var(--sb-muted); cursor: pointer;
      padding: 1px 5px; font-size: 11px; border-radius: 4px; flex-shrink: 0; transition: color 0.14s, background 0.14s, transform 0.1s;
    }
    .cat-quote-item:hover .cat-quote-del { color: color-mix(in srgb, var(--sb-fg) 68%, var(--sb-muted)); }
    .cat-quote-item:focus-within .cat-quote-del { color: color-mix(in srgb, var(--sb-fg) 68%, var(--sb-muted)); }
    .cat-quote-del:hover { color: var(--sb-red); background: rgba(224, 108, 117, 0.14); transform: scale(1.06); }
    .cat-quote-del:focus-visible { outline: 2px solid var(--sb-red); outline-offset: 1px; color: var(--sb-red); background: rgba(224, 108, 117, 0.14); }
    .cat-quote-del:focus-visible:not(:active) { transform: scale(1.06); }
    .cat-quote-del:hover:not(:active), .cat-quote-del:focus-visible:not(:disabled) { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 4px rgba(224, 108, 117, 0.22); }
    .cat-quote-del:active { transform: scale(0.9); }
    @keyframes catBreathe { 0%, 100% { transform: scale(1, 1) translateY(0); } 50% { transform: scale(1.025, 0.98) translateY(1px); } }
    @keyframes catBounce { 0% { transform: scale(1) rotate(0deg); } 28% { transform: scale(1.09, 0.9) translateY(2.5px) rotate(-2.5deg); } 64% { transform: scale(0.96, 1.05) translateY(-5px) rotate(2deg); } 100% { transform: scale(1) rotate(0deg); } }
    @keyframes catHappy { 0%, 100% { transform: scale(1) translateY(0) rotate(0deg); } 22% { transform: scale(1.07, 0.93) translateY(2px) rotate(-4deg); } 52% { transform: scale(0.96, 1.05) translateY(-6px) rotate(4deg); } 78% { transform: scale(1.03, 0.97) translateY(1px) rotate(-2deg); } }
    @keyframes catDoze { 0%, 100% { transform: translateY(0) rotate(-1.5deg) scale(1, 1); } 50% { transform: translateY(2px) rotate(2.2deg) scale(1.015, 0.985); } }
    @keyframes catDizzy { 0%, 100% { transform: translateX(0) rotate(0deg); } 25% { transform: translateX(-1.5px) rotate(-2.4deg); } 75% { transform: translateX(1.5px) rotate(2.4deg); } }
    @keyframes catWorkDot { 0%, 80%, 100% { opacity: 0.3; transform: scale(0.8); } 40% { opacity: 1; transform: scale(1.15); } }
    @media (max-width: 280px) {
      .ctx-grid, .turn-grid, .usage-totals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .cat-theme-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .preset-grid, .shortcuts-grid { grid-template-columns: 1fr; }
    }
    body[data-battery-saver="1"] .status-dot.is-active, body[data-battery-saver="1"] .cat-avatar-wrap.is-working .cat-img, body[data-battery-saver="1"] .cat-avatar-wrap.is-happy .cat-img, body[data-battery-saver="1"] .cat-avatar-wrap.is-doze .cat-img, body[data-battery-saver="1"] .cat-avatar-wrap.is-low .cat-img, body[data-battery-saver="1"] .cat-work-dot, body[data-battery-saver="1"] .is-xuner-anim, body[data-battery-saver="1"] .is-action-strip { animation: none !important; }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
    }
    [hidden] { display: none !important; }`;
