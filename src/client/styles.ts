/**
 * Style id + the CSS this plugin injects into the host settings drawer.
 *
 * v1.8: the panel now carries its own design tokens (font stack, radii, shadows, motion curve)
 * instead of hard-coding values per rule. Three rules shaped the rewrite:
 *   1. Every colour still comes from a `--dsw-alias-*` host variable, so the panel follows the
 *      host's light/dark theme instead of inventing a second palette.
 *   2. The only hard-coded colours are shadow alphas — a shadow has no theme token and a black
 *      wash at 4-18% reads correctly on both light and dark surfaces.
 *   3. Motion is short and on one curve (`--dcm-ease`), and every hover/expand collapses to a
 *      no-op under `prefers-reduced-motion`.
 */
import { PACKAGE_ID } from './types.js'

export const STYLE_ID = PACKAGE_ID + '-settings-styles'

export const CSS = [
  // --- tokens ---------------------------------------------------------------
  // Declared on every subtree root we render into: the settings drawer is one host column, but
  // the composer dock / model menu / capsule live in their own slots, so a token block that only
  // covered `.dcm-settings` would leave those three with an invalid radius and no shadow.
  '.dcm-settings,.dcm-panel,.dcm-mail,.dcm-opt,.dcm-pill-wrap,.dcm-dock,.dcm-result,.dcm-qr{',
  '--dcm-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display","Segoe UI Variable Text","Segoe UI Variable","Segoe UI",system-ui,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;',
  '--dcm-mono:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace;',
  '--dcm-ease:cubic-bezier(.32,.72,0,1);',
  '--dcm-r-sm:6px;--dcm-r-md:10px;--dcm-r-lg:14px;',
  '--dcm-shadow-1:0 1px 2px rgba(0,0,0,.05);',
  '--dcm-shadow-2:0 1px 2px rgba(0,0,0,.05),0 8px 24px -12px rgba(0,0,0,.20);',
  '--dcm-shadow-3:0 18px 48px -16px rgba(0,0,0,.38);',
  '--dcm-hairline:var(--dsw-alias-border-l1)',
  '}',
  // The panel is injected into a column the host owns; own the box sizing for our subtree only.
  '.dcm-settings{padding:10px 6px 20px;color:var(--dsw-alias-label-primary);font-family:var(--dcm-font);font-size:13px;',
  'font-feature-settings:"tnum" 0;line-height:1.5;-webkit-font-smoothing:antialiased}',
  // --- header ---------------------------------------------------------------
  '.dcm-header{margin:0 0 10px}',
  '.dcm-header h2{margin:0 0 3px;font-size:17px;line-height:22px;font-weight:650;letter-spacing:-.012em}',
  '.dcm-statusline{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px}',
  '.dcm-connection{display:inline-flex;align-items:center;gap:6px;margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.dcm-connection::before{content:"";flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}',
  '.dcm-conn-ok::before{background:var(--dsw-alias-state-success-primary)}',
  '.dcm-conn-bad::before{background:var(--dsw-alias-state-error-primary)}',
  '.dcm-conn-idle::before{background:var(--dsw-alias-state-warn-primary)}',
  // --- tab strip: one segmented control, not six loose buttons ---------------
  '.dcm-tabs{display:flex;flex-wrap:wrap;gap:2px;margin:0 0 14px;padding:3px;border:1px solid var(--dcm-hairline);border-radius:9px;background:var(--dsw-alias-bg-layer-2)}',
  '.dcm-tab{height:26px;padding:0 11px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .18s var(--dcm-ease),color .18s var(--dcm-ease),box-shadow .18s var(--dcm-ease)}',
  '.dcm-tab-on{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-settings-card-fill);box-shadow:var(--dcm-shadow-1)}',
  '@media (hover:hover){.dcm-tab:not(.dcm-tab-on):hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}}',
  // --- sections and rows ----------------------------------------------------
  '.dcm-section{margin:0 0 18px}',
  '.dcm-section+.dcm-section{margin-top:22px}',
  '.dcm-empty+.dcm-section{margin-top:22px}',
  '.dcm-section-title{margin:0 0 8px;font-size:11px;line-height:14px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 8px}',
  '.dcm-section-head>.dcm-section-title{margin:0}',
  '.dcm-row{display:flex;justify-content:space-between;align-items:baseline;gap:16px;font-size:12px;line-height:20px;padding:6px 0}',
  '.dcm-row-k{flex:0 0 auto;color:var(--dsw-alias-label-secondary)}',
  '.dcm-row-v{min-width:0;text-align:right;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
  // A section that is nothing but rows reads as a grouped list: one surface, hairline between
  // rows. The selector is deliberately `>` so item internals and tables keep their own spacing.
  '.dcm-section>.dcm-row{padding:7px 12px;border-bottom:1px solid var(--dcm-hairline);background:var(--dsw-alias-settings-card-fill)}',
  '.dcm-section>.dcm-row:first-of-type{border-radius:var(--dcm-r-md) var(--dcm-r-md) 0 0}',
  '.dcm-section>.dcm-row:last-child{border-bottom:0;border-radius:0 0 var(--dcm-r-md) var(--dcm-r-md)}',
  '.dcm-section>.dcm-row:only-of-type{border-radius:var(--dcm-r-md)}',
  // --- grouped surfaces -----------------------------------------------------
  '.dcm-item{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);padding:12px 14px;margin:0 0 10px;box-shadow:var(--dcm-shadow-1)}',
  '.dcm-item-head{display:flex;align-items:center;gap:8px;margin-bottom:6px}',
  '.dcm-card{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-lg);padding:12px 14px;background:var(--dsw-alias-settings-card-fill);box-shadow:var(--dcm-shadow-1);transition:box-shadow .2s var(--dcm-ease),transform .2s var(--dcm-ease)}',
  '@media (hover:hover){.dcm-card:hover{box-shadow:var(--dcm-shadow-2);transform:translateY(-1px)}}',
  '.dcm-card-title{margin:0 0 4px;font-size:11px;line-height:14px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-card-value{font-size:22px;line-height:27px;font-weight:650;letter-spacing:-.015em;font-variant-numeric:tabular-nums}',
  // A card that reports a state tints its hairline instead of shouting in the body text.
  '.dcm-card[data-tone="ok"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,var(--dcm-hairline))}',
  '.dcm-card[data-tone="warn"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 55%,var(--dcm-hairline))}',
  '.dcm-card[data-tone="fail"]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 60%,var(--dcm-hairline))}',
  '.dcm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 0 18px}',
  // --- badges ---------------------------------------------------------------
  '.dcm-badge{display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1;font-weight:500;white-space:nowrap}',
  '.dcm-badge-warn{color:var(--dsw-alias-state-warn-primary)}',
  '.dcm-badge-on{background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-bg-layer-2)}',
  '.dcm-chip{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:var(--dcm-r-sm);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-family:var(--dcm-mono);font-size:11px;white-space:nowrap}',
  '.dcm-chips{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 0}',
  '.dcm-chip-on{background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-2)}',
  'button.dcm-chip{border:1px solid transparent;cursor:pointer;font:inherit;height:20px;padding:0 8px;transition:background-color .16s var(--dcm-ease),color .16s var(--dcm-ease),border-color .16s var(--dcm-ease)}',
  'button.dcm-chip:hover:not(.dcm-chip-on){background:var(--dsw-alias-interactive-bg-hover)}',
  '.dcm-activity-filter{margin:8px 0 0}',
  '.dcm-need-space{margin:8px 0 0;font-size:12px;line-height:17px}',
  // --- buttons --------------------------------------------------------------
  '.dcm-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px}',
  '.dcm-button{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-settings-card-fill);color:inherit;font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .16s var(--dcm-ease),border-color .16s var(--dcm-ease),opacity .16s var(--dcm-ease),transform .12s var(--dcm-ease)}',
  '.dcm-button.dcm-small{height:24px;padding:0 9px;font-size:11.5px}',
  '.dcm-button:disabled{opacity:.42;cursor:default}',
  '.dcm-button:not(:disabled):active{transform:scale(.97)}',
  '.dcm-button.dcm-primary{border-color:transparent;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-2)}',
  '.dcm-button.dcm-primary:disabled{opacity:.38}',
  '.dcm-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent)}',
  '@media (hover:hover){',
  '.dcm-button:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}',
  '.dcm-button.dcm-primary:not(:disabled):hover{background:var(--dsw-alias-state-business-primary);opacity:.9}',
  '.dcm-button.dcm-danger:not(:disabled):hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}',
  '}',
  // --- toggle switch (policy rows) -----------------------------------------
  '.dcm-switch-rows{display:flex;flex-direction:column;margin:8px 0 0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);overflow:hidden}',
  '.dcm-switch-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:9px 12px;border-bottom:1px solid var(--dcm-hairline)}',
  '.dcm-switch-row:last-child{border-bottom:0}',
  '.dcm-switch-text{display:flex;flex-direction:column;gap:1px;min-width:0}',
  '.dcm-switch-label{font-size:12px;color:var(--dsw-alias-label-primary)}',
  '.dcm-switch-hint{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-switch{position:relative;flex:0 0 auto;width:38px;height:22px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-bg-layer-3);cursor:pointer;transition:background-color .2s var(--dcm-ease)}',
  '.dcm-switch-on{background:var(--dsw-alias-state-success-primary)}',
  '.dcm-switch:disabled{opacity:.4;cursor:default}',
  '.dcm-switch-knob{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.24);transition:transform .2s var(--dcm-ease)}',
  '.dcm-switch-on .dcm-switch-knob{transform:translateX(16px)}',
  '.dcm-dirty{color:var(--dsw-alias-state-warn-primary);font-size:11px;line-height:18px;white-space:nowrap}',
  // Always used together with .dcm-actions, which already lays it out.
  '.dcm-commit{margin-top:8px}',
  // --- lists, activity ------------------------------------------------------
  '.dcm-list{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}',
  // `gap` and `align-items` only bite on a flex container: without the display the badge,
  // the timestamp and the detail run together as inline text ("10:23:49L1").
  '.dcm-activity{display:flex;gap:8px;align-items:center;font-size:12px}',
  // The list already spaces its rows; a bottom margin on every card doubles that gap.
  // Log rows also drop the card shadow and padding: twenty elevated cards read as noise.
  '.dcm-list>.dcm-item{margin-bottom:0}',
  '.dcm-list>.dcm-activity{padding:8px 12px;box-shadow:none}',
  // A fixed kind column: badges are as wide as their text, so without this every row's
  // timestamp starts somewhere else and the log reads as eight ragged lines. In a dense
  // list the pill is dropped too — a 112px capsule holding a 9-character word is a box,
  // not a label.
  '.dcm-list>.dcm-activity>.dcm-badge{flex:0 0 104px;justify-content:flex-start;padding:0;background:none;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
  '.dcm-activity-fields{font-family:var(--dcm-mono);font-size:11px;opacity:.85}',
  '@media (max-width:600px){.dcm-activity{flex-wrap:wrap}.dcm-activity-fields{flex:1 0 100%;text-align:left}}',
  // --- result lines ---------------------------------------------------------
  '.dcm-result{display:flex;align-items:flex-start;gap:8px;margin:0 0 10px;padding:8px 12px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
  '.dcm-result-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent);color:var(--dsw-alias-state-success-primary)}',
  '.dcm-result-bad{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);color:var(--dsw-alias-state-error-primary)}',
  '.dcm-result-text{flex:1 1 auto;min-width:0}',
  '.dcm-result-clearable{display:flex;align-items:flex-start;gap:8px}',
  '.dcm-result-dismiss{flex:0 0 auto;margin:-2px -4px -2px 0;padding:0 4px;border:0;border-radius:var(--dcm-r-sm);background:none;color:inherit;font-size:14px;line-height:18px;opacity:.55;cursor:pointer}',
  '@media (hover:hover){.dcm-result-dismiss:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover)}}',
  // --- meters ---------------------------------------------------------------
  '.dcm-bar{height:6px;margin:8px 0 4px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-bg-layer-3)}',
  '.dcm-bar-fill{transition:width .24s var(--dcm-ease)}',
  '.dcm-axis{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:-4px 0 16px;font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
  '.dcm-axis-y{color:var(--dsw-alias-label-secondary)}',
  '.dcm-spark{display:block;width:100%;height:56px;margin:6px 0 14px;color:var(--dsw-alias-state-business-primary)}',
  // --- code blocks ----------------------------------------------------------
  '.dcm-cmd{margin:8px 0 0;padding:9px 11px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:var(--dcm-mono);font-size:11px;line-height:16px;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere}',
  '.dcm-muted{margin:3px 0;color:var(--dsw-alias-label-secondary);font-size:12px}',
  '.dcm-caption{font-size:11px;line-height:16px;margin:2px 0 0}',
  // --- tables ---------------------------------------------------------------
  '.dcm-table{width:100%;border-collapse:separate;border-spacing:0;font-size:12px;margin:10px 0 0}',
  '.dcm-table th{padding:0 8px 7px 0;border-bottom:1px solid var(--dcm-hairline);text-align:left;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
  '.dcm-table td{padding:9px 8px 9px 0;border-bottom:1px solid var(--dcm-hairline);vertical-align:middle}',
  '.dcm-table tbody tr:last-child td{border-bottom:0}',
  '.dcm-table tbody tr{transition:background-color .16s var(--dcm-ease)}',
  '@media (hover:hover){.dcm-table tbody tr:hover td{background:var(--dsw-alias-bg-layer-2)}}',
  '.dcm-table tr[data-active="1"] td{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 7%,transparent)}',
  '.dcm-table tr.dcm-row-error td{border-bottom:0;padding-top:0}',
  '.dcm-td-pick{width:24px;padding-right:0}',
  '.dcm-td-wallet{min-width:96px;margin-top:4px}',
  '.dcm-td-ops{text-align:right}',
  '.dcm-td-ops .dcm-actions{justify-content:flex-end;margin-top:0;gap:4px}',
  '.dcm-td-ops .dcm-button{padding:0 8px}',
  '.dcm-account-table td{vertical-align:top}',
  '.dcm-account-table td:nth-child(2){min-width:150px}',
  '.dcm-action-table td:last-child{color:var(--dsw-alias-label-secondary)}',
  // The purpose column is prose; 11px made it read as a footnote next to 12px chips.
  '.dcm-action-table td.dcm-caption{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}',
  '.dcm-risk{white-space:nowrap}',
  '.dcm-risk-read{color:var(--dsw-alias-label-secondary)}',
  '.dcm-risk-write{color:var(--dsw-alias-state-business-primary)}',
  '.dcm-risk-control{color:var(--dsw-alias-state-warn-primary)}',
  '.dcm-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
  // --- cloud accounts -------------------------------------------------------
  '.dcm-cloud-table{margin-top:6px}',
  '.dcm-cloud-table td{vertical-align:top}',
  '.dcm-cloud-table th:first-child{min-width:150px}',
  '.dcm-cloud-who{font-weight:500;text-align:left}',
  '.dcm-cloud-ops{white-space:nowrap;text-align:right}',
  '.dcm-cloud-switch{padding:0;border:0;background:none;font:inherit;font-weight:500;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;transition:color .16s var(--dcm-ease)}',
  '.dcm-cloud-switch:disabled{cursor:default;color:var(--dsw-alias-label-primary)}',
  '@media (hover:hover){.dcm-cloud-switch:not(:disabled):hover{color:var(--dsw-alias-state-business-primary)}}',
  '.dcm-cloud-kind{display:flex;flex-wrap:wrap;align-items:center;gap:4px}',
  '.dcm-cloud-state{display:flex;flex-direction:column;gap:3px}',
  '.dcm-cloud-expiry{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
  '.dcm-cloud-row-on td{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 7%,transparent)}',
  '.dcm-tab-body{display:block}',
  '.dcm-axis-x{font-variant-numeric:tabular-nums}',
  // --- capability lanes -----------------------------------------------------
  '.dcm-lane-head{display:flex;align-items:center;justify-content:space-between;gap:12px}',
  '.dcm-lane-name{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
  '.dcm-foldbar{display:flex;align-items:center;gap:10px;margin:12px 0 4px;padding:8px 12px;border:1px dashed var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2)}',
  '.dcm-foldbar .dcm-button.dcm-small{margin-left:0}',
  // --- health card ----------------------------------------------------------
  '.dcm-health{display:inline-flex;align-items:center;gap:5px}',
  '.dcm-health-ok{background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-bg-layer-2)}',
  '.dcm-health-warn{background:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-bg-layer-2)}',
  '.dcm-health-fail{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-layer-2)}',
  // --- diagnostics checks ---------------------------------------------------
  '.dcm-checks{display:flex;flex-direction:column;margin:6px 0 0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);overflow:hidden}',
  '.dcm-checks-summary{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 8px;font-size:12px}',
  '.dcm-check{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;padding:7px 12px;border-bottom:1px solid var(--dcm-hairline);font-size:12px;line-height:19px}',
  '.dcm-check:last-child{border-bottom:0}',
  '.dcm-check-dot{flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-tertiary);transform:translateY(-1px)}',
  '.dcm-check-ok .dcm-check-dot{background:var(--dsw-alias-state-success-primary)}',
  '.dcm-check-warn .dcm-check-dot{background:var(--dsw-alias-state-warn-primary)}',
  '.dcm-check-fail .dcm-check-dot{background:var(--dsw-alias-state-error-primary)}',
  '.dcm-check-label{flex:0 0 auto;color:var(--dsw-alias-label-primary)}',
  '.dcm-check-fail .dcm-check-label{color:var(--dsw-alias-state-error-primary)}',
  '.dcm-check-ok{color:var(--dsw-alias-state-success-primary)}',
  '.dcm-check-warn{color:var(--dsw-alias-state-warn-primary)}',
  '.dcm-check-fail{color:var(--dsw-alias-state-error-primary)}',
  '.dcm-check-detail{flex:1 1 0;min-width:0;text-align:right;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
  // The advice is a disclosure under the row, aligned with the label; squeezing it onto the
  // same line as the detail made a 108px row read as one crowded sentence.
  '.dcm-check-hint{flex:1 0 100%;margin:4px 0 0 15px;font-size:11px;line-height:16px}',
  '.dcm-check-hint summary{display:inline-flex;align-items:center;gap:4px;padding:1px 8px 1px 6px;border:1px solid var(--dcm-hairline);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);cursor:pointer;list-style:none;outline:none}',
  '.dcm-check-hint summary::before{content:"";width:5px;height:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg) translate(-1px,-1px);transition:transform .18s var(--dcm-ease)}',
  '.dcm-check-hint[open] summary::before{transform:rotate(45deg) translate(-2px,-2px)}',
  '.dcm-check-hint summary::-webkit-details-marker{display:none}',
  '@media (hover:hover){.dcm-check-hint summary:hover{color:var(--dsw-alias-state-business-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 40%,var(--dcm-hairline))}}',
  '.dcm-check-advice{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px}',
  // --- forms ----------------------------------------------------------------
  '.dcm-add{margin:10px 0 0;padding:12px 14px;border:1px dashed var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2)}',
  '.dcm-add-compact{margin-top:12px}',
  '.dcm-add-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:8px 0 0}',
  '.dcm-field{display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-field-k{font-weight:500}',
  '.dcm-field input{height:28px;padding:0 9px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-settings-card-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;min-width:0;transition:border-color .16s var(--dcm-ease),box-shadow .16s var(--dcm-ease)}',
  '.dcm-field input:disabled{opacity:.5}',
  '.dcm-field input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}',
  // Select and textarea were left at browser defaults while inputs were themed, so two controls
  // on the same panel looked like they came from different applications.
  '.dcm-settings select,.dcm-settings textarea,.dcm-modal select,.dcm-modal textarea{height:28px;padding:0 8px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-settings-card-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;min-width:0;transition:border-color .16s var(--dcm-ease),box-shadow .16s var(--dcm-ease)}',
  '.dcm-settings textarea{height:auto;min-height:64px;padding:7px 9px;line-height:17px;resize:vertical}',
  '.dcm-settings select:focus,.dcm-settings textarea:focus,.dcm-modal select:focus,.dcm-modal textarea:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}',
  '.dcm-settings select:disabled,.dcm-settings textarea:disabled{opacity:.5}',
  // --- banners --------------------------------------------------------------
  '.dcm-banner{display:flex;align-items:flex-start;gap:12px;margin:0 0 12px;padding:10px 12px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px}',
  '.dcm-banner-bad{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent)}',
  '.dcm-banner-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,transparent)}',
  '.dcm-banner-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:3px}',
  '.dcm-banner-text{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
  '.dcm-banner .dcm-button{flex:0 0 auto}',
  '.dcm-banner-detail{font-size:11px;line-height:16px}',
  '.dcm-banner-detail summary{cursor:pointer;color:var(--dsw-alias-label-secondary);outline:none}',
  '@media (hover:hover){.dcm-banner-detail summary:hover{color:var(--dsw-alias-state-business-primary)}}',
  '.dcm-banner-list{margin:6px 0 0;padding-left:16px;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-banner-list li{margin:2px 0;overflow-wrap:anywhere}',
  // --- loading, empty -------------------------------------------------------
  '.dcm-loading{display:flex;align-items:center;gap:8px;margin:14px 0;color:var(--dsw-alias-label-tertiary);font-size:12px}',
  '.dcm-spinner{flex:0 0 auto;width:12px;height:12px;border:2px solid var(--dcm-hairline);border-top-color:var(--dsw-alias-state-business-primary);border-radius:50%;animation:dcm-spin .8s linear infinite}',
  '@keyframes dcm-spin{to{transform:rotate(360deg)}}',
  '.dcm-empty{display:flex;flex-direction:column;gap:4px;margin:8px 0 0;padding:20px 16px;border:1px dashed var(--dcm-hairline);border-radius:var(--dcm-r-md);text-align:center}',
  '.dcm-empty-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
  '.dcm-empty-hint{font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary)}',
  // --- modal ----------------------------------------------------------------
  '.dcm-scrim{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.42);-webkit-backdrop-filter:saturate(120%) blur(2px);backdrop-filter:saturate(120%) blur(2px)}',
  '.dcm-modal{display:flex;flex-direction:column;gap:10px;width:min(380px,100%);max-height:80vh;padding:18px 20px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-lg);background:var(--dsw-alias-settings-card-fill);box-shadow:var(--dcm-shadow-3)}',
  '.dcm-modal-title{margin:0;font-size:15px;line-height:20px;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary)}',
  '.dcm-modal-body{margin:0;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.dcm-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}',
  '.dcm-modal .dcm-field input{height:30px}',
  // --- composer + capsule (outside .dcm-settings, so they carry their own font) ------------
  '.dcm-pill-wrap{display:inline-flex;align-items:center}',
  '.dcm-pill{height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;transition:background-color .16s var(--dcm-ease)}',
  '@media (hover:hover){.dcm-pill:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
  '.dcm-panel{position:fixed;z-index:60;min-width:260px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dcm-shadow-2)}',
  '.dcm-panel-head{margin-bottom:8px;font-size:12px;font-weight:600}',
  '.dcm-panel-row{display:flex;justify-content:space-between;gap:24px;font-size:12px;line-height:22px}',
  '.dcm-model-label{white-space:nowrap}',
  '.dcm-model-tail{color:var(--dsw-alias-label-tertiary)}',
  '.dcm-dock{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.dcm-dock-k{color:var(--dsw-alias-label-tertiary)}',
  '.dcm-dock-v{color:var(--dsw-alias-label-primary)}',
  '.dcm-dock-sep{color:var(--dsw-alias-label-tertiary)}',
  '.dcm-mail{min-width:340px;max-width:min(520px,calc(100vw - 24px))}',
  '.dcm-mail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}',
  '.dcm-mail-table{width:100%;border-collapse:collapse;font-size:12px}',
  '.dcm-mail-table th{padding:2px 6px 4px 0;text-align:left;font-weight:500;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-mail-table td{padding:3px 6px 3px 0;vertical-align:middle}',
  '.dcm-mail-table tbody th{padding:3px 6px 3px 0}',
  '.dcm-mail-num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}',
  '.dcm-mail-state{color:var(--dsw-alias-label-secondary)}',
  '.dcm-mail-row-on{background:var(--dsw-alias-bg-layer-3)}',
  '.dcm-mail-switch{padding:0;border:0;background:transparent;font:inherit;color:inherit;text-align:left;cursor:pointer}',
  '.dcm-mail-switch:disabled{color:var(--dsw-alias-label-primary);cursor:default}',
  '.dcm-mail-mark{margin-left:6px;font-size:11px;color:var(--dsw-alias-state-success-primary)}',
  '.dcm-mail-foot{margin-top:8px;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-mail-body{margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}',
  '.dcm-opt{display:flex;flex-direction:column;gap:2px;padding:6px 8px;min-width:260px}',
  '.dcm-opt-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;font-size:12px;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-opt-row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:1.6}',
  '.dcm-opt-state{margin-left:auto;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
  // --- QR -------------------------------------------------------------------
  '.dcm-qr{display:flex;flex-direction:column;align-items:center;gap:8px;margin:10px 0;padding:14px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2)}',
  '.dcm-qr-img{display:block;width:220px;height:220px;border-radius:var(--dcm-r-sm);background:#fff}',
  // --- focus ring (keyboard only) ------------------------------------------
  '.dcm-settings button:focus-visible,.dcm-settings summary:focus-visible,.dcm-settings input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
  '.dcm-field input:focus-visible{outline:none}',
  // --- responsive -----------------------------------------------------------
  '@media (max-width:520px){.dcm-grid{grid-template-columns:minmax(0,1fr)}.dcm-statusline{flex-wrap:wrap}}',
  '@media (max-width:600px){',
  '.dcm-account-table thead{display:none}',
  '.dcm-account-table tr{display:block;padding:8px 0;border-bottom:1px solid var(--dcm-hairline)}',
  '.dcm-account-table td{display:block;padding:2px 0;border:0}',
  '.dcm-td-ops .dcm-actions{justify-content:flex-start}',
  '.dcm-action-table td,.dcm-action-table th{padding-right:6px}',
  '.dcm-cloud-table th:first-child{min-width:0}',
  '}',
  // --- motion opt-out -------------------------------------------------------
  '@media (prefers-reduced-motion:reduce){',
  '.dcm-spinner{animation:none}',
  '.dcm-settings *, .dcm-settings *::before, .dcm-settings *::after{transition-duration:0s !important;animation-duration:0s !important}',
  '@media (hover:hover){.dcm-card:hover{transform:none}}',
  '}',
].join('')

/** Rewrite our own <style> node so a hot reload cannot stack copies. */
export function installStyles(): HTMLStyleElement | null {
  if (typeof document === 'undefined' || !document) return null
  try {
    if (typeof document.getElementById === 'function') {
      const existing = document.getElementById(STYLE_ID)
      if (existing && existing.parentNode && typeof existing.parentNode.removeChild === 'function') existing.parentNode.removeChild(existing)
    }
    if (!document.createElement || !document.head || !document.head.appendChild) return null
    const node = document.createElement('style')
    node.id = STYLE_ID
    node.textContent = CSS
    document.head.appendChild(node)
    return node
  } catch (error) {
    return null
  }
}
