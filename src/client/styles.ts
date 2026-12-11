/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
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
  // v1.28.1 (Marvis brand): the plugin had no palette of its own -- the header tile, the capsule
  // and the selected tab all borrowed `--dsw-alias-state-business-primary`, so the surface read
  // as "a settings page that happens to mention Marvis". The two stops below are the EXACT ones
  // in `icons/dsh-connect-marvis.svg`, so the nav icon, the plugin card and the panel now agree
  // on what this product looks like. Kept as tokens, not literals, because three rules share
  // them and a second hard-coded copy is how the icon and the tile drifted apart before.
  '--dcm-brand-1:#1D4ED8;--dcm-brand-2:#0EA5E9;',
  // Two tiles, not one, because the mark carries a WHITE LETTER and the icon does not.
  // Against the icon's real cyan stop (#0EA5E9) white measures 2.77:1 — below WCAG AA 4.5:1 for
  // body text, and this letter is small (10-13px), which is the case the 4.5 floor exists for.
  // The text-bearing tile therefore ends at #0C7BB8 (4.62:1, measured) — same hue family and
  // still plainly Marvis blue→cyan, just dark enough that the letter is readable. The plain
  // `--dcm-brand-grad` stays untouched for surfaces that carry no text.
  '--dcm-brand-grad-text:linear-gradient(135deg,var(--dcm-brand-1),#0C7BB8);',
  // A tint that stays legible in both themes: `color-mix` against the surface would flip with the
  // theme, so the brand is mixed with TRANSPARENT instead and the selected state keeps its hue.
  '--dcm-brand-tint:linear-gradient(135deg,rgba(29,78,216,.14),rgba(14,165,233,.14));',
  '--dcm-hairline:var(--dsw-alias-border-l1)',
  '}',
  // The panel is injected into a column the host owns; own the box sizing for our subtree only.
  '.dcm-settings{padding:10px 6px 20px;color:var(--dsw-alias-label-primary);font-family:var(--dcm-font);font-size:13px;',
  'font-feature-settings:"tnum" 0;line-height:1.5;-webkit-font-smoothing:antialiased}',
  // --- header: a mark, two lines, and the one button that acts on everything ---
  '.dcm-head{display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:10px;row-gap:2px;align-items:center;margin:0 0 10px;padding:10px 12px;border-radius:var(--dcm-r-lg);background:var(--dcm-brand-tint);border:1px solid color-mix(in srgb,var(--dcm-brand-2) 26%,var(--dcm-hairline))}',
  // The mark is the product tile itself (same gradient, same radius ratio as the 128px icon), so
  // the settings header and the sidebar icon read as one thing rather than two blue squares.
  '.dcm-head-mark{grid-column:1;grid-row:1 / span 2;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9px;background:var(--dcm-brand-grad-text);color:#FFFFFF;font-size:13px;font-weight:650;letter-spacing:-.01em;box-shadow:0 1px 2px rgba(13,74,182,.28),0 6px 16px -8px rgba(14,165,233,.55)}',
  '.dcm-head-text{grid-column:2;min-width:0}',
  '.dcm-head-title{margin:0;font-size:16px;line-height:21px;font-weight:650;letter-spacing:-.012em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dcm-head-desc{margin:0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dcm-head-refresh{grid-column:3;grid-row:1 / span 2;align-self:center}',
  '.dcm-statusline{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px}',
  '.dcm-connection{display:inline-flex;align-items:center;gap:6px;margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.dcm-connection::before{content:"";flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}',
  '.dcm-conn-ok::before{background:var(--dsw-alias-state-success-primary)}',
  '.dcm-conn-bad::before{background:var(--dsw-alias-state-error-primary)}',
  '.dcm-conn-idle::before{background:var(--dsw-alias-state-warn-primary)}',
  // --- tab strip: one segmented control, not six loose buttons ---------------
  // v1.12: area cards, not a segmented pill. Each tab is its own bordered cell and the selected
  // one swaps border colour plus one step of lightness -- the workbuddy rule that LIGHTNESS
  // carries the state, never thickness. A pill strip reads as a form control; cards read as
  // places you can go.
  // v1.15.1: four tracks, not three. The count is hard-coded on purpose -- `auto-fit` with a
  // zero minimum would happily fit every tab on one row and then wrap on the sixth, so the
  // strip would go wrong again the day a tab is added rather than at the day it is laid out.
  '.dcm-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:0 0 14px;padding:0;border:0;background:transparent}',
  '.dcm-tab{display:block;min-width:0;padding:8px 11px;border:1px solid var(--dcm-hairline);border-radius:10px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;font-weight:600;line-height:19px;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:border-color .15s var(--dcm-ease),background-color .15s var(--dcm-ease),color .15s var(--dcm-ease)}',
  '.dcm-tab-on{color:var(--dsw-alias-label-primary);background:var(--dcm-brand-tint);border-color:color-mix(in srgb,var(--dcm-brand-2) 55%,var(--dcm-hairline))}',
  '@media (hover:hover){.dcm-tab:not(.dcm-tab-on):hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}}',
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
  // --- models: one bordered list, each row a name, its wire id and a meta line ----
  '.dcm-models{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);overflow:hidden}',
  '.dcm-model{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;padding:10px 12px;border-top:1px solid var(--dcm-hairline)}',
  '.dcm-model:first-of-type{border-top:0}',
  '.dcm-model-head{display:flex;align-items:baseline;gap:7px;min-width:0}',
  '.dcm-model-name{min-width:0;font-size:13px;line-height:19px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dcm-model-id{color:var(--dsw-alias-label-tertiary);font-family:var(--dcm-mono);font-size:11px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dcm-model-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}',
  '.dcm-model-route{color:var(--dsw-alias-label-secondary)}',
  '.dcm-model-desc{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px}',
  // --- capability rows: name + tier + risk, then the sentence -------------------
  '.dcm-caps{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);overflow:hidden}',
  '.dcm-cap{display:grid;grid-template-columns:minmax(0,1fr);gap:3px;padding:8px 12px;border-top:1px solid var(--dcm-hairline)}',
  '.dcm-cap:first-of-type{border-top:0}',
  '.dcm-cap-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;min-width:0}',
  '.dcm-cap-name{min-width:0;font-family:var(--dcm-mono);font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dcm-cap-what{margin:0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary)}',
  // --- badges ---------------------------------------------------------------
  '.dcm-badge{display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1;font-weight:500;white-space:nowrap}',
  '.dcm-badge-warn{color:var(--dsw-alias-state-warn-primary)}',
  '.dcm-badge-on{background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-bg-layer-2)}',
  // v1.24.32: "this account will refuse the next request" is an error state, not a warning --
  // amber already means "paused for a while" on the same row (bench), and the two must not blur.
  '.dcm-badge-danger{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}',
  '.dcm-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;margin:8px 0 0;padding:9px 12px;border-radius:var(--dcm-r-sm);border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);font-size:12px;line-height:17px}',
  '.dcm-banner-k{font-weight:600;color:var(--dsw-alias-label-primary)}',
  '.dcm-banner-hint{color:var(--dsw-alias-label-secondary)}',
  '.dcm-chip{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:var(--dcm-r-sm);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-family:var(--dcm-mono);font-size:11px;white-space:nowrap}',
  '.dcm-chips{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 0}',
  // Review V5: this pair (`business-primary` fill + `bg-layer-2` text) is the codebase's own
  // "accent fill, surface-coloured label" idiom, and it fails contrast in both themes on the
  // values this host actually ships (measured: white on #7aaaff = 2.33:1 light, #2c2c2e on
  // #4176e6 = 3.29:1 dark). Pre-existing, but a selected filter chip is exactly the small text
  // AA exists for. Replaced with the brand text gradient + white, which measures 4.62:1 at its
  // worst stop and is already the chosen treatment for every other white-on-brand tile here.
  '.dcm-chip-on{background:var(--dcm-brand-grad-text);color:#FFFFFF;border-color:transparent}',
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
  '.dcm-button.dcm-primary{border-color:transparent;background:var(--dcm-brand-grad-text);color:#FFFFFF}',
  '.dcm-button.dcm-primary:disabled{opacity:.38}',
  '.dcm-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent)}',
  '@media (hover:hover){',
  '.dcm-button:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}',
  // Review V6: hover used `opacity:.9`, which blends the whole button — white text included —
  // toward the page and drops the label to 3.92:1 (light) / 4.33:1 (dark), under AA. A hover
  // state may darken the FILL, but it must not fade the TEXT. `filter:brightness(.94)` moves the
  // background only, so the white label keeps its 4.62:1 floor.
  '.dcm-button.dcm-primary:not(:disabled):hover{background:var(--dcm-brand-grad-text);filter:brightness(.94)}',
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
  '.dcm-list{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);overflow:hidden}',
  // `gap` and `align-items` only bite on a flex container: without the display the badge,
  // the timestamp and the detail run together as inline text ("10:23:49L1").
  '.dcm-activity{display:flex;gap:8px;align-items:center;font-size:12px}',
  // The list already spaces its rows; a bottom margin on every card doubles that gap.
  // Log rows also drop the card shadow and padding: twenty elevated cards read as noise.
  '.dcm-list>.dcm-item{margin-bottom:0;border:0;border-radius:0;background:transparent;box-shadow:none}',
  '.dcm-list>.dcm-item+.dcm-item{border-top:1px solid var(--dcm-hairline)}',
  // A log line is 32px: eight per screen at this panel width. The old card was 41px, which made
  // twenty entries look like a wall.
  '.dcm-list>.dcm-activity{padding:6px 12px;box-shadow:none}',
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
  // --- account pool: three lines per row, no column header ------------------
  // Straight from workbuddy 5.31.8 (docs/UI.md §22). Two rules matter more than the rest:
  //
  // 1. The first track is `minmax(0,1fr)`, never a bare `1fr`. A bare 1fr carries the item's
  //    min-content floor, so one long account label pushes the row wider than its container
  //    instead of ellipsizing -- the exact failure the 559px settings column would show.
  // 2. The credits track is a fixed 148px. A grid row and its header are separate containers,
  //    so an `auto` track is measured twice against different content and the two disagree by
  //    tens of pixels. Fixed here means the same right edge on every row.
  //
  // The row is two lines of cells (who/credits, state/ops) plus a full-width error line; the
  // error line only renders when the account has one, so `grid-area` names keep the other
  // cells in place instead of pulling them left.
  '.dcm-pool{display:flex;flex-direction:column;margin:10px 0 0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);overflow:hidden}',
  '.dcm-pool-head{display:flex;align-items:center;gap:10px;padding:7px 12px;border-bottom:1px solid var(--dcm-hairline);background:var(--dsw-alias-bg-layer-2)}',
  '.dcm-pool-pick{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer}',
  '.dcm-pool-pick input{flex:none;margin:0;cursor:pointer;accent-color:var(--dsw-alias-state-business-primary,#5686fe)}',
  '.dcm-pool-pick input:disabled{cursor:default;opacity:.5}',
  '.dcm-pool-row{display:grid;grid-template-columns:minmax(0,1fr) 148px;grid-template-areas:"who credits" "state ops" "error error";column-gap:12px;row-gap:4px;align-items:center;padding:10px 12px;border-top:1px solid var(--dcm-hairline);font-size:12px;transition:background-color .16s var(--dcm-ease)}',
  '.dcm-pool-row:first-of-type{border-top:0}',
  // The serving row is findable at a glance: a left accent bar plus a 6% wash. A wash alone
  // reads as an alternating-row stripe in a table this short.
  '.dcm-pool-row[data-active="1"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 6%,transparent);box-shadow:inset 3px 0 0 var(--dsw-alias-state-success-primary)}',
  // A row you can click has to look like one, and an exhausted row keeps the red edge even when
  // it is the active one (the green inset above would otherwise win).
  '.dcm-cloud-row-pick{cursor:pointer}',
  '.dcm-cloud-row-pick:hover{background:var(--dsw-alias-interactive-bg-hover)}',
  '.dcm-pool-row.dcm-cloud-row-out{box-shadow:inset 3px 0 0 var(--dsw-alias-state-error-primary)}',
  '.dcm-pool-who{grid-area:who;display:flex;align-items:center;gap:8px;min-width:0}',
  '.dcm-pool-who strong{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;color:var(--dsw-alias-label-primary)}',
  '.dcm-pool-who>.dcm-caption{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.dcm-pool-credits{grid-area:credits;justify-self:end;width:100%;max-width:148px}',
  '.dcm-pool-credits .dcm-bar{margin:0}',
  '.dcm-pool-state{grid-area:state;display:flex;align-items:center;gap:8px;min-width:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-pool-ops{grid-area:ops;display:flex;justify-content:flex-end;gap:4px;flex-wrap:wrap}',
  '.dcm-pool-ops .dcm-button{padding:0 8px}',
  // The cloud list reuses the pool row; its right-hand cell is a date, not a meter.
  '.dcm-cloud-expiry{justify-self:end;align-self:start;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}',
  '.dcm-cloud-switch{appearance:none;border:0;background:transparent;padding:0;font:inherit;font-size:13px;font-weight:550;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dcm-cloud-switch:disabled{cursor:default}',
  '.dcm-cloud-switch:not(:disabled):hover{color:var(--dsw-alias-state-business-primary)}',
  '.dcm-cloud-row-on .dcm-cloud-switch{color:var(--dsw-alias-state-business-primary)}',
  // Three verbs (re-login / rename / remove) share the 148px right column; at the pool's default
  // button size the widest one -- 重新登录 -- pushes the last button onto a second line.
  '.dcm-pool-row .dcm-pool-ops .dcm-button{height:22px;padding:0 7px;font-size:11.5px}',
  '.dcm-pool-error{grid-area:error;font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}',
  // v1.13: a failure the pool has not re-checked since is history, not an alarm.
  '.dcm-pool-error-stale{color:var(--dsw-alias-label-tertiary)}',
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
  '.dcm-context-presets{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 2px}',
  '.dcm-context-actions{display:flex;align-items:center;gap:10px;margin-top:8px}',
  '.dcm-context-panel .dcm-muted{line-height:1.55}',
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
  '.dcm-empty{display:flex;flex-direction:column;gap:4px;margin:8px 0 0;padding:22px 18px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);text-align:center}',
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
  // v1.28.1 (Marvis brand): the capsule is the one piece of this plugin that sits in the composer
// next to the host's own controls, so it has to look deliberate rather than "a host button with
// text in it". A quiet brand hairline + the brand tint on hover does that without competing with
// the send button; the reading itself stays in the host's own label colour.
  '.dcm-pill{height:26px;padding:0 11px;border:1px solid color-mix(in srgb,var(--dcm-brand-2) 38%,var(--dsw-alias-border-l2));border-radius:999px;background:var(--dcm-brand-tint);color:inherit;font:inherit;font-size:12px;font-variant-numeric:tabular-nums;cursor:pointer;white-space:nowrap;transition:border-color .16s var(--dcm-ease),background-color .16s var(--dcm-ease)}',
  '@media (hover:hover){.dcm-pill:hover{border-color:color-mix(in srgb,var(--dcm-brand-2) 70%,var(--dsw-alias-border-l2));background:var(--dsw-alias-interactive-bg-hover)}}',
  '.dcm-panel{position:fixed;z-index:60;min-width:260px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dcm-shadow-2)}',
  '.dcm-panel-head{display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;font-weight:600}',
  // Same tile as the settings header / sidebar icon, at popover scale.
  '.dcm-panel-mark{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:5px;background:var(--dcm-brand-grad-text);color:#FFFFFF;font-size:10px;font-weight:700;letter-spacing:-.02em}',
  '.dcm-panel-head-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dcm-panel-row{display:flex;justify-content:space-between;gap:24px;font-size:12px;line-height:22px}',
  '.dcm-model-label{white-space:nowrap}',
  '.dcm-model-tail{color:var(--dsw-alias-label-tertiary)}',
  // The host paints a model `badge` (the "new" marker) inside its own label; this slot is
  // `single`, so our component replaces that label for every provider and has to redraw the
  // badge itself. Keep it visually identical to the host tag: small, rounded, quiet.
  '.dcm-model-badge{margin-left:4px;padding:1px 6px;border-radius:999px;font-size:0.85em;line-height:1.4;background:var(--dsw-alias-fill-secondary, rgba(127,127,127,0.16));color:var(--dsw-alias-label-secondary, inherit)}',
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
  // --- v1.15 cloud rows: the "in use" caption and the two-line credit cell ---------
  '.dcm-cloud-now{display:flex;align-items:baseline;gap:6px;margin:0 0 6px;padding:0 2px;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-cloud-now-k{flex:0 0 auto;letter-spacing:.02em}',
  '.dcm-cloud-now-v{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums}',
  '.dcm-pool-credit-cell{display:flex;flex-direction:column;align-items:flex-end;gap:2px;min-width:0}',
  '.dcm-pool-credit{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;white-space:nowrap}',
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
