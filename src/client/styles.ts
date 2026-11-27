/** Style id + injected CSS from lib/client.js:48,1661-1710,1825-1841. */
import { PACKAGE_ID } from './types.js'

export const STYLE_ID = PACKAGE_ID + '-settings-styles'

export const CSS = [
  '.dcm-settings{padding:8px 4px 16px;color:var(--dsw-alias-label-primary);font-size:13px}',
  '.dcm-statusline{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:6px 0 8px}',
  '.dcm-tabs{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 12px;padding-bottom:6px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
  '.dcm-tab{height:26px;padding:0 10px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
  '.dcm-tab-on{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}',
  '@media (hover:hover){.dcm-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
  '.dcm-section{margin:0 0 14px}',
  '.dcm-section-title{margin:12px 0 6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
  '.dcm-row{display:flex;justify-content:space-between;gap:16px;font-size:12px;line-height:20px;padding:2px 0}',
  '.dcm-row-k{color:var(--dsw-alias-label-tertiary);flex:0 0 auto}',
  '.dcm-row-v{color:var(--dsw-alias-label-primary);text-align:right;word-break:break-all}',
  '.dcm-item{border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-settings-card-fill);padding:10px 12px;margin:0 0 10px}',
  '.dcm-item-head{display:flex;align-items:center;gap:8px;margin-bottom:6px}',
  '.dcm-badge{font-size:11px;padding:1px 6px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}',
  '.dcm-badge-warn{color:var(--dsw-alias-state-warn-primary)}',
  '.dcm-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}',
  '.dcm-button.dcm-small{height:24px;font-size:12px}',
  '.dcm-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}',
  '.dcm-activity{gap:8px;align-items:center;font-size:12px}',
  '.dcm-button:disabled{opacity:.5;cursor:default}',
  '.dcm-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
  '.dcm-result{margin:0 0 8px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.dcm-result-ok{color:var(--dsw-alias-state-success-primary)}',
  '.dcm-result-bad{color:var(--dsw-alias-state-error-primary)}',
  '.dcm-bar{height:6px;margin:6px 0 4px;border-radius:var(--dsw-radius-xs);overflow:hidden}',
  '.dcm-bar-fill{transition:width .18s ease}',
  '.dcm-axis{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--dsw-alias-label-tertiary);margin:-6px 0 12px}',
  '.dcm-axis-y{color:var(--dsw-alias-label-secondary)}',
  '.dcm-cmd{margin:6px 0 0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px;overflow-x:auto;white-space:pre-wrap;word-break:break-all}',
  '.dcm-chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 0}',
  '.dcm-chip{font-size:11px;padding:1px 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}',
  '.dcm-header h2{margin:0 0 2px;font-size:16px;font-weight:600}',
  '.dcm-muted{margin:2px 0;color:var(--dsw-alias-label-secondary);font-size:12px}',
  '.dcm-connection{margin:8px 0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
  '.dcm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:10px 0 14px}',
  '.dcm-card{border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-md);padding:10px 12px;background:var(--dsw-alias-settings-card-fill)}',
  '.dcm-card-title{margin:0 0 6px;font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}',
  '.dcm-card-value{font-size:20px;font-weight:600;line-height:24px}',
  '.dcm-spark{display:block;width:100%;height:56px;color:var(--dsw-alias-state-business-primary);margin:6px 0 12px}',
  '.dcm-button{height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;cursor:pointer}',
  '.dcm-pill-wrap{display:inline-flex;align-items:center}',
  '.dcm-pill{height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}',
  '@media (hover:hover){.dcm-pill:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
  '.dcm-panel{position:fixed;z-index:60;min-width:260px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-2);box-shadow:0 8px 24px rgba(0,0,0,.16)}',
  '.dcm-panel-head{font-size:12px;font-weight:600;margin-bottom:8px}',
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
  '.dcm-mail-table th{font-weight:500;text-align:left;color:var(--dsw-alias-label-tertiary);padding:2px 6px 4px 0}',
  '.dcm-mail-table td{padding:3px 6px 3px 0;vertical-align:middle}',
  '.dcm-mail-table tbody th{padding:3px 6px 3px 0}',
  '.dcm-mail-num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}',
  '.dcm-mail-state{color:var(--dsw-alias-label-secondary)}',
  '.dcm-mail-row-on{background:var(--dsw-alias-bg-layer-3)}',
  '.dcm-mail-switch{border:0;background:transparent;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left}',
  '.dcm-mail-switch:disabled{cursor:default;color:var(--dsw-alias-label-primary)}',
  '.dcm-mail-mark{margin-left:6px;font-size:11px;color:var(--dsw-alias-state-success-primary)}',
  '.dcm-mail-foot{margin-top:8px;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
  '.dcm-mail-body{margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}',
  '.dcm-opt{display:flex;flex-direction:column;gap:2px;padding:6px 8px;min-width:260px}',
  '.dcm-opt-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;color:var(--dsw-alias-label-tertiary);font-size:12px}',
  '.dcm-opt-row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:1.6}',
  '.dcm-opt-state{margin-left:auto;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
  '.dcm-cloud-table{margin-top:6px}',
  '.dcm-cloud-who{font-weight:500;text-align:left}',
  '.dcm-cloud-ops{white-space:nowrap;text-align:right}',
  '@media (hover:hover){.dcm-button:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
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
