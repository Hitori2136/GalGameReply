export const CSS = `
:root { --ggr-text: #202020; --ggr-muted: #777; --ggr-surface: rgba(255,255,255,.76); --ggr-line: rgba(0,0,0,.09); --ggr-soft: rgba(0,0,0,.035); --ggr-accent: #333; --ggr-hover: rgba(0,0,0,.065); --ggr-error: #555; --ggr-choice: rgba(255,255,255,.4); --ggr-shadow: 0 8px 30px rgba(0,0,0,.055); }
:root[q-theme=dark], :root[data-theme=dark], :root.dark, body[q-theme=dark] { --ggr-text: #ededed; --ggr-muted: #aaa; --ggr-surface: rgba(37,37,37,.75); --ggr-line: rgba(255,255,255,.12); --ggr-soft: rgba(255,255,255,.045); --ggr-accent: #ededed; --ggr-hover: rgba(255,255,255,.075); --ggr-error: #ccc; --ggr-choice: rgba(255,255,255,.025); --ggr-shadow: 0 8px 30px rgba(0,0,0,.12); }
@media (prefers-color-scheme: dark) { :root:not([q-theme=light]):not([data-theme=light]):not(.light) { --ggr-text: #ededed; --ggr-muted: #aaa; --ggr-surface: rgba(37,37,37,.75); --ggr-line: rgba(255,255,255,.12); --ggr-soft: rgba(255,255,255,.045); --ggr-accent: #ededed; --ggr-hover: rgba(255,255,255,.075); --ggr-error: #ccc; --ggr-choice: rgba(255,255,255,.025); --ggr-shadow: 0 8px 30px rgba(0,0,0,.12); } }
.ggr-panel, .ggr-panel *, .ggr-usage-card, .ggr-usage-card *, .ggr-settings, .ggr-settings * { box-sizing: border-box; }
.ggr-reply-layout { display: flex; align-items: flex-start; align-self: flex-start; justify-self: start; flex-wrap: wrap; gap: 0 12px; width: max-content; min-width: 0; max-width: min(calc(100% - var(--ggr-left-offset, 0px)), var(--ggr-available-width, calc(100vw - 32px))); margin: 0; margin-left: var(--ggr-left-offset, 0px); grid-column: 1 / -1; }
.ggr-panel { position: relative; display: block; flex: 0 0 auto; grid-column: 1 / -1; width: 410px; max-width: 100%; margin: 10px 0 4px; padding: 30px 10px 10px; color: var(--ggr-text); background: var(--ggr-surface); border: 1px solid var(--ggr-line); border-radius: 20px; box-shadow: var(--ggr-shadow); -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); font: inherit; font-size: 12px; line-height: 1.5; text-align: left; white-space: normal; user-select: text; }
.ggr-panel button, .ggr-panel input, .ggr-settings textarea { font: inherit; letter-spacing: normal; text-indent: 0; }
.ggr-panel button { cursor: pointer; color: inherit; background: none; border: 0; margin: 0; text-transform: none; }
.ggr-panel button:disabled { cursor: default; opacity: .45; }
.ggr-panel button:focus-visible, .ggr-panel input:focus-visible, .ggr-settings textarea:focus-visible { outline: 2px solid var(--ggr-accent); outline-offset: 2px; }
.ggr-panel .ggr-close { position: absolute; right: 8px; top: 5px; display: grid; place-items: center; width: 24px; height: 24px; padding: 5px; border-radius: 50%; color: var(--ggr-muted); }
.ggr-close svg { display: block; width: 13px; height: 13px; }
.ggr-panel .ggr-close:hover { color: var(--ggr-text); background: var(--ggr-hover); }
.ggr-panel .ggr-usage-toggle { position: absolute; right: 36px; top: 5px; display: grid; place-items: center; width: 24px; height: 24px; padding: 5px; border-radius: 50%; color: var(--ggr-muted); }
.ggr-usage-toggle svg { display: block; width: 13px; height: 13px; }
.ggr-panel .ggr-usage-toggle:hover, .ggr-panel .ggr-usage-toggle[aria-expanded=true] { background: var(--ggr-hover); color: var(--ggr-text); }
.ggr-usage-card { flex: 0 0 240px; width: 240px; max-width: 100%; margin-top: 10px; padding: 15px; border: 1px solid var(--ggr-line); border-radius: 18px; background: var(--ggr-surface); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); box-shadow: var(--ggr-shadow); color: var(--ggr-text); text-align: left; font-size: 11px; font-weight: 400; line-height: 1.6; white-space: normal; }
.ggr-usage-card[hidden] { display: none; }
.ggr-usage-header { display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 500; }
.ggr-usage-close { display: grid; place-items: center; width: 22px; height: 22px; padding: 4px; border: 0; border-radius: 50%; color: var(--ggr-muted); background: none; cursor: pointer; }
.ggr-usage-close:hover { background: var(--ggr-hover); }
.ggr-usage-close svg { width: 12px; height: 12px; }
.ggr-usage-total { display: flex; flex-direction: column; padding: 15px 0 12px; }
.ggr-usage-total strong { font-size: 27px; font-weight: 550; line-height: 1.3; font-variant-numeric: tabular-nums; }
.ggr-usage-total span { color: var(--ggr-muted); font-size: 10px; }
.ggr-usage-rows { margin: 0; padding: 0; }
.ggr-usage-rows > div { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; }
.ggr-usage-rows dt { color: var(--ggr-muted); flex-shrink: 0; }
.ggr-usage-rows dd { margin: 0; text-align: right; overflow-wrap: anywhere; min-width: 0; font-variant-numeric: tabular-nums; }
.ggr-usage-meta { margin-top: 12px; border-top: 1px solid var(--ggr-line); padding-top: 10px; font-size: 10px; }
.ggr-usage-note, .ggr-usage-notice { margin: 11px 0 0; font-size: 10px; line-height: 1.7; color: var(--ggr-muted); }
.ggr-usage-notice { padding: 8px; background: var(--ggr-soft); border-radius: 8px; }
.ggr-choices { display: flex; flex-direction: column; gap: 7px; }
.ggr-panel .ggr-choice { display: flex; align-items: center; justify-content: flex-start; width: 100%; padding: 11px 13px; gap: 12px; border: 1px solid var(--ggr-line); background: var(--ggr-choice); border-radius: 13px; text-align: left; line-height: 1.55; height: auto; min-height: 60px; transition: background .15s, border-color .15s; }
.ggr-panel .ggr-choice:not(:disabled):hover { background: var(--ggr-hover); border-color: color-mix(in srgb, var(--ggr-text) 25%, transparent); }
.ggr-choice-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.ggr-choice-label { display: block; color: var(--ggr-muted); font-size: 10px; font-weight: 400; line-height: 1.4; }
.ggr-choice-text { display: block; color: var(--ggr-text); font-size: 13px; font-weight: 400; line-height: 1.65; overflow-wrap: anywhere; white-space: pre-wrap; }
.ggr-choice-arrow { display: grid; place-items: center; flex: 0 0 16px; color: var(--ggr-muted); opacity: .45; }
.ggr-choice-arrow svg { display: block; width: 15px; height: 15px; }
.ggr-choice:hover .ggr-choice-arrow { opacity: 1; }
.ggr-footer { display: flex; gap: 7px; align-items: center; margin-top: 10px; }
.ggr-panel .ggr-refresh { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: 0 0 auto; width: 82px; height: 34px; min-height: 34px; padding: 0 10px; border: 1px solid var(--ggr-line); border-radius: 10px; color: var(--ggr-text); font-size: 11px; font-weight: 400; line-height: 1; white-space: nowrap; }
.ggr-refresh svg { display: block; width: 13px; height: 13px; flex: 0 0 13px; }
.ggr-refresh span { display: block; line-height: 1; margin: 0; padding: 0; }
.ggr-panel .ggr-refresh:not(:disabled):hover { background: var(--ggr-hover); }
.ggr-panel .ggr-hint { display: block; flex: 1; width: 0; min-width: 0; height: 34px; min-height: 34px; margin: 0; padding: 0 11px; border: 1px solid var(--ggr-line); border-radius: 10px; background: var(--ggr-soft); color: var(--ggr-text); font-size: 11px; font-weight: 400; line-height: normal; box-shadow: none; }
.ggr-hint::placeholder { color: var(--ggr-muted); opacity: .85; }
.ggr-status { padding: 7px 3px 0; color: var(--ggr-muted); font-size: 10px; line-height: 1.6; }
.ggr-error { margin: 0 0 10px; padding: 11px 12px; border: 1px solid var(--ggr-line); border-radius: 12px; background: var(--ggr-soft); color: var(--ggr-error); font-size: 11px; line-height: 1.7; overflow-wrap: anywhere; }
.ggr-error[hidden] { display: none; }
.ggr-skeleton { position: relative; height: 65px; border: 1px solid var(--ggr-line); border-radius: 13px; padding: 13px; overflow: hidden; }
.ggr-skeleton i { display: block; width: 15%; height: 5px; margin-bottom: 10px; border-radius: 8px; background: var(--ggr-soft); }
.ggr-skeleton i + i { width: 80%; height: 8px; }
.ggr-skeleton::after { content: ''; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 20%, var(--ggr-soft) 50%, transparent 80%); animation: ggr-shimmer 1.5s infinite; transform: translateX(-100%); }
.ggr-loading::before { content: ''; display: inline-block; width: 4px; height: 4px; margin: 0 6px 2px 0; border-radius: 50%; background: var(--ggr-muted); animation: ggr-pulse 1s infinite alternate; }
.ggr-empty { text-align: center; padding: 18px; color: var(--ggr-muted); }
[data-clovernt-menu-item="GalGameReply:reply"] { display: flex; align-items: center; justify-content: flex-start; text-align: left; }
[data-clovernt-menu-item="GalGameReply:reply"] .q-context-menu-item__text { margin: 0; padding: 0; text-align: left; }
[data-clovernt-menu-item="GalGameReply:reply"] .q-context-menu-item__icon { display: grid; place-items: center; width: 20px; height: 20px; }
[data-clovernt-menu-item="GalGameReply:reply"] .q-context-menu-item__icon svg { display: block; width: 100%; height: 100%; }
.ggr-settings { color: var(--ggr-text); max-width: 880px; margin: 0 auto; padding-bottom: 32px; }
.ggr-settings textarea { width: min(320px, 45vw); min-height: 72px; resize: vertical; padding: 8px 10px; border: 1px solid var(--ggr-line); border-radius: 8px; background: var(--ggr-surface); color: var(--ggr-text); line-height: 1.6; }
.ggr-settings-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.ggr-number-control { display: inline-flex; align-items: center; gap: 8px; }
.ggr-number-reset { flex-shrink: 0; white-space: nowrap; }
.ggr-settings-status { color: var(--ggr-muted); font-size: 11px; }
.ggr-settings details { margin: 18px 0; border: 1px solid var(--ggr-line); border-radius: 12px; padding: 0 14px 8px; }
.ggr-settings summary { padding: 12px 0; font-size: 13px; cursor: pointer; color: var(--ggr-accent); }
.ggr-provider-card { padding: 0; }
.ggr-provider-form { padding: 0 16px; }
.ggr-provider-row { display: grid; grid-template-columns: 90px minmax(0,1fr); align-items: start; gap: 16px; margin: 0; padding: 14px 0; border-bottom: 1px solid var(--ggr-line); }
.ggr-provider-row:last-child { border-bottom: 0; }
.ggr-provider-label { padding-top: 8px; text-align: left; color: var(--ggr-text); font-size: 12px; white-space: nowrap; }
.ggr-provider-field { min-width: 0; }
.ggr-settings .ggr-provider-input { display: block; width: 100%; min-width: 0; height: 34px; margin: 0; padding: 0 10px; font: inherit; font-size: 12px; }
.ggr-provider-input::placeholder { color: var(--ggr-muted); opacity: .8; }
.ggr-provider-input:focus { outline: none; border-color: color-mix(in srgb,var(--ggr-text) 35%,transparent); }
.ggr-provider-input:focus-visible, .ggr-provider-button:focus-visible, .ggr-protocol:focus-visible, .ggr-usage-toggle:focus-visible { outline: 2px solid var(--ggr-muted); outline-offset: 2px; }
.ggr-protocols { display: flex; gap: 3px; padding: 3px; margin-bottom: 8px; border-radius: 6px; background: var(--ggr-soft); }
.ggr-protocol { flex: 1; padding: 6px; border: 0; border-radius: 4px; color: var(--ggr-muted); background: transparent; font: inherit; font-size: 11px; white-space: nowrap; cursor: pointer; }
.ggr-protocol[aria-selected=true] { color: var(--ggr-text); background: var(--ggr-hover); box-shadow: 0 1px 3px #0001; }
.ggr-provider-inline { display: flex; gap: 8px; align-items: center; min-width: 0; }
.ggr-provider-inline > input { flex: 1; width: 0 !important; }
.ggr-header-rows { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }
.ggr-header-rows:empty { display: none; }
.ggr-header-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto; gap: 8px; align-items: center; }
.ggr-header-row > button { white-space: nowrap; }
.ggr-header-settings button[hidden] { display: none; }
.ggr-provider-note { display: block; margin-top: 8px; color: var(--ggr-muted); font-size: 10px; line-height: 1.7; overflow-wrap: anywhere; }
.ggr-provider-link { border: 0; padding: 6px 2px; background: transparent; color: var(--ggr-muted); font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer; }
.ggr-provider-link:hover { color: var(--ggr-text); }
.ggr-provider-button { flex-shrink: 0; height: 34px; margin: 0; white-space: nowrap; }
.ggr-provider-card button:disabled, .ggr-provider-card input:disabled { cursor: default; opacity: .5; }
.ggr-provider-model-choice { display: flex; align-items: center; gap: 10px; margin-top: 9px; }
.ggr-provider-model-choice[hidden] { display: none; }
.ggr-provider-model-choice .ggr-provider-note { margin: 0; flex-shrink: 0; }
.ggr-provider-model-choice select { height: 34px !important; font-size: 11px !important; }
.ggr-provider-bottom { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 16px 14px; }
.ggr-provider-feedback { color: var(--ggr-muted); font-size: 11px; line-height: 1.6; overflow-wrap: anywhere; }
.ggr-provider-feedback[data-state=error] { font-weight: 500; color: var(--ggr-text); }
@media(max-width:650px) { .ggr-provider-row { grid-template-columns: 62px minmax(0,1fr); gap: 10px; } .ggr-protocols { flex-wrap:wrap; } .ggr-protocol { flex-basis:calc(50% - 4px); } .ggr-provider-model-group .ggr-provider-inline { flex-wrap:wrap; } .ggr-provider-model-group input { flex-basis:100%; } }
@keyframes ggr-shimmer { to { transform: translateX(100%); } }
@keyframes ggr-pulse { to { opacity: .3; } }
@media (prefers-reduced-motion: reduce) { .ggr-panel *, .ggr-panel *::after { animation: none !important; transition: none !important; } }
@media (max-width: 600px) { .ggr-panel { width: 370px; } .ggr-settings textarea { width: 190px; } }
`;
