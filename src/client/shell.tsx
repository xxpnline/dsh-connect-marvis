/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { useMarvisData, postJson, describeError, readFailures } from './data.js'
import { copy } from './locale.js'
import { cloudUsable, connectionText, formatText } from './format.js'
import {
  ACTION_USE,
  ACTION_REMOVE,
  ACTION_TEST,
  ACTION_REFRESH,
  ACTION_BATCH,
  ACTION_EXPORT,
  ACTION_IMPORT,
  ACTION_REDETECT,
  ACTION_POOL,
  isRecord,
} from './types.js'
import { TabBar, LoadError, PanelBoundary, PartialLoad } from './ui.js'

/** Number of parallel reads `readAll()` makes; only used for the "N of M" sentence. */
const DATA_READ_COUNT = 9
import { OverviewTab } from './panels/overview.js'
import { AccountsTab } from './panels/accounts.js'
import { ModelsTab } from './panels/models.js'
import { CapabilitiesTab } from './panels/capabilities.js'
import { DiagnosticsTab } from './panels/diagnostics.js'
import { CloudPanel } from './panels/cloud.js'
import { ContextPanel } from './panels/context.js'

type Text = Record<string, string>

/**
 * Which colour the status dot gets, from the connection state the summary reports.
 *
 * Three outcomes, not two: a missing token and an unanswered poll are "idle" (nothing is wrong,
 * we just do not know yet), and only a real failure turns the dot red. Rendering 'no-token' as
 * an outage made a fresh install look broken.
 *
 * v1.13: an unreachable local gateway drops to idle when the cloud vault still has a live
 * login, because in that case the operator can work -- it is the local probe that cannot.
 */
export function connectionState(summary: unknown): { state: string; className: string } {
  const state = isRecord(summary) && isRecord(summary.connection) && typeof summary.connection.state === 'string'
    ? summary.connection.state
    : 'unknown'
  const cloudOnly = (state === 'unreachable' || state === 'auth') && cloudUsable(summary) > 0
  const className = state === 'ready'
    ? 'dcm-conn-ok'
    : state === 'no-token' || state === 'unknown' || cloudOnly
      ? 'dcm-conn-idle'
      : 'dcm-conn-bad'
  return { state, className }
}

interface SettingsPageProps {
  copy?: unknown
  surface?: string
}

interface ResultState {
  ok: boolean
  text: React.ReactNode
}

interface ActionResponse {
  ok?: unknown
  passed?: number
  tested?: unknown
  added?: number
  skipped?: unknown
  failed?: unknown[]
  message?: unknown
  error?: unknown
  reason?: unknown
  payload?: { accounts?: unknown[] }
  policy?: { autoSwitch?: unknown }
  [key: string]: unknown
}

/**
 * v1.15: four tabs, all cloud. The local gateway's accounts and capability panels still exist
 * as modules (and still have their tests), but no tab reaches them -- a tab nobody can use is
 * worse than a tab that is not there, and this console is the cloud one now.
 */
export const TABS = [
  { id: 'overview', key: 'tabOverview' },
  { id: 'models', key: 'tabModels' },
  { id: 'cloud', key: 'tabCloud' },
  { id: 'context', key: 'tabContext' },
  { id: 'diagnostics', key: 'tabDiagnostics' },
]

export function SettingsPage(_props: SettingsPageProps): React.ReactElement {
  const view = useMarvisData()
  const text = copy()
  const tabPair = React.useState('overview')
  const tab = tabPair[0]
  const setTab = tabPair[1]
  const busyPair = React.useState(false)
  const busy = busyPair[0]
  const setBusy = busyPair[1]
  const resultPair = React.useState<ResultState | null>(null)
  const result = resultPair[0]
  const setResult = resultPair[1]

  const runAction = function (kind: string, ref: string | null, payload?: Record<string, unknown>): void {
    setBusy(true)
    setResult(null)
    const path =
      kind === 'use' ? ACTION_USE
      : kind === 'remove' ? ACTION_REMOVE
      : kind === 'test' ? ACTION_TEST
      : kind === 'batch' ? ACTION_BATCH
      : kind === 'export' ? ACTION_EXPORT
      : kind === 'import' ? ACTION_IMPORT
      : kind === 'redetect' ? ACTION_REDETECT
      : kind === 'pool' ? ACTION_POOL
      : ACTION_REFRESH
    const body = payload && typeof payload === 'object' ? payload : { ref: ref, force: kind === 'remove' }
    postJson(path, body)
      .then(function (response: ActionResponse) {
        const p = isRecord(response) ? response as ActionResponse : null
        const ok = Boolean(p && p.ok)
        // One call per branch, slots filled by name instead of a chain of .replace() that
        // silently ships "{total}" when a step is forgotten.
        let line: string
        if (kind === 'batch' && p && typeof p.passed === 'number') {
          line = formatText(text.batchResult, { passed: p.passed, tested: p.tested })
        } else if (kind === 'import' && p && typeof p.added === 'number') {
          line = formatText(text.importResult, { added: p.added, skipped: p.skipped, failed: (p.failed || []).length })
        } else if (kind === 'export' && p && p.payload) {
          line = formatText(text.exportDone, { n: (p.payload.accounts || []).length })
        } else if (kind === 'pool') {
          line = ok ? text.poolPolicySaved : text.actionFailed
          if (p && p.policy) line += ' · autoSwitch=' + String(p.policy.autoSwitch)
        } else if (kind === 'redetect') {
          line = formatText(text.redetectResult, { reason: (p && p.reason) || '' })
        } else {
          line = ok ? text.actionOk : text.actionFailed
          if (p && p.message) line += ' · ' + p.message
          if (p && p.error && !ok) line += ' (' + p.error + ')'
          line = formatText(line, { action: kind })
        }
        if (kind === 'export' && p && p.payload) {
          try {
            const blob = new Blob([JSON.stringify(p.payload, null, 2)], { type: 'application/json' })
            const url = URL.createObjectURL(blob)
            const link = document.createElement('a')
            link.href = url
            link.download = 'marvis-accounts-' + new Date().toISOString().slice(0, 10) + '.json'
            document.body.appendChild(link)
            link.click()
            document.body.removeChild(link)
            setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
          } catch (_error) {
            /* download is best effort; the result line already said it exported */
          }
        }
        setResult({ ok: ok || kind === 'batch' || kind === 'redetect', text: line })
      })
      .catch(function (error: unknown) {
        const message = describeError(error)
        if (kind === 'pool') {
          // A settings write that failed must say so in its own words, not "action failed".
          setResult({ ok: false, text: formatText(text.saveFailed || '{message}', { message }) })
        } else setResult({ ok: false, text: formatText(text.actionFailed, { action: kind }) + ' · ' + message })
      })
      .then(function () {
        setBusy(false)
        view.refresh()
      })
  }

  const tabs = TABS.map(function (entry) {
    return { id: entry.id, label: text[entry.key] }
  })

  let panel: React.ReactNode = null
  const data = view.data || {}
  // Reads are settled independently; name the ones that missed instead of showing a blank tab.
  const partialFailures = readFailures(data)
  if (tab === 'overview') panel = React.createElement(OverviewTab, { text: text, data: data })
  else if (tab === 'accounts')
    panel = React.createElement(AccountsTab, { text: text, data: data, busy: busy, result: result, onAction: runAction, onDismissResult: () => setResult(null) })
  else if (tab === 'models') panel = React.createElement(ModelsTab, { text: text, data: data })
  else if (tab === 'capabilities')
    panel = React.createElement(CapabilitiesTab, { text: text, data: data, busy: busy, result: result, onAction: runAction, onDismissResult: () => setResult(null) })
  else if (tab === 'cloud') panel = React.createElement(CloudPanel, { text: text, data: data })
  else if (tab === 'context') panel = React.createElement(ContextPanel, { text: text, data: data })
  else panel = React.createElement(DiagnosticsTab, { text: text, data: data })

  // One tab's bad payload should cost that tab, not the drawer: the boundary catches render
  // throws, and the key forces a fresh instance when the operator switches tabs.
  const body = React.createElement(PanelBoundary, { key: tab, crashed: text.panelCrashed || '' }, panel)

  const summaryData = (view.data || {}) as { summary?: unknown }
  const connection = connectionState(summaryData.summary)

  return React.createElement(
    'div',
    { className: 'dcm-settings', 'data-dsh-ui': 'marvis-settings', 'data-tab': tab },
    React.createElement(
      'header',
      { className: 'dcm-head', 'data-dsh-ui': 'marvis-head' },
      React.createElement('span', { className: 'dcm-head-mark', 'aria-hidden': 'true' }, 'M'),
      React.createElement(
        'div',
        { className: 'dcm-head-text' },
        React.createElement('h2', { className: 'dcm-head-title' }, text.title),
        React.createElement('p', { className: 'dcm-head-desc' }, text.subtitle),
      ),
      React.createElement(
        'button',
        { type: 'button', className: 'dcm-button dcm-small dcm-head-refresh', onClick: view.refresh, 'data-dsh-ui': 'marvis-refresh' },
        view.loading ? text.refreshing : text.refresh,
      ),
    ),
    React.createElement(
      'div',
      { className: 'dcm-statusline' },
      React.createElement(
        'span',
        { className: 'dcm-connection ' + connection.className, 'data-dsh-ui': 'marvis-connection', 'data-state': connection.state },
        text.connection + ': ' + connectionText(summaryData.summary, text),
      ),
    ),
    React.createElement(TabBar, { tabs: tabs, active: tab, onSelect: setTab }),
    view.loading && !view.data
      ? React.createElement(
        'p',
        { className: 'dcm-loading', 'data-dsh-ui': 'marvis-loading' },
        React.createElement('span', { className: 'dcm-spinner' }),
        text.refreshing,
      )
      : null,
    partialFailures.length > 0 && !view.error
      ? React.createElement(PartialLoad, {
        message: formatText(text.partialLoad, { count: partialFailures.length, total: DATA_READ_COUNT }),
        rows: partialFailures.map((item) => ({ key: item.key, message: item.message })),
        detailLabel: text.partialLoadDetail || '',
        retryLabel: text.retry || text.refresh,
        onRetry: view.refresh,
      })
      : null,
    view.error && !view.loading
      ? React.createElement(LoadError, {
        message: formatText(text.loadFailed, { message: view.error }),
        retryLabel: text.retry || text.refresh,
        onRetry: view.refresh,
      })
      : null,
    body,
  )
}
