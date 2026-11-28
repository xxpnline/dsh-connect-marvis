import * as React from 'react'
import { useMarvisData, postJson } from './data.js'
import { copy } from './locale.js'
import { connectionText } from './format.js'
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
  ACTION_LANE,
} from './types.js'
import { TabBar } from './ui.js'
import { OverviewTab } from './panels/overview.js'
import { AccountsTab } from './panels/accounts.js'
import { ModelsTab } from './panels/models.js'
import { CapabilitiesTab } from './panels/capabilities.js'
import { DiagnosticsTab } from './panels/diagnostics.js'
import { CloudPanel } from './panels/cloud.js'

type Text = Record<string, string>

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export const TABS = [
  { id: 'overview', key: 'tabOverview' },
  { id: 'accounts', key: 'tabAccounts' },
  { id: 'models', key: 'tabModels' },
  { id: 'capabilities', key: 'tabCapabilities' },
  { id: 'cloud', key: 'tabCloud' },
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
      : kind === 'lane' ? ACTION_LANE
      : ACTION_REFRESH
    const body = payload && typeof payload === 'object' ? payload : { ref: ref, force: kind === 'remove' }
    postJson(path, body)
      .then(function (response: ActionResponse) {
        const p = isRecord(response) ? response as ActionResponse : null
        const ok = Boolean(p && p.ok)
        let line: string
        if (kind === 'batch' && p && typeof p.passed === 'number') {
          line = text.batchResult.replace('{passed}', String(p.passed)).replace('{tested}', String(p.tested))
        } else if (kind === 'import' && p && typeof p.added === 'number') {
          line = text.importResult
            .replace('{added}', String(p.added))
            .replace('{skipped}', String(p.skipped))
            .replace('{failed}', String((p.failed || []).length))
        } else if (kind === 'export' && p && p.payload) {
          line = text.exportDone.replace('{n}', String((p.payload.accounts || []).length))
        } else if (kind === 'pool') {
          line = ok ? text.poolPolicySaved : text.actionFailed
          if (p && p.policy) line += ' · autoSwitch=' + String(p.policy.autoSwitch)
        } else if (kind === 'redetect') {
          line = text.redetectResult.replace('{reason}', String((p && p.reason) || ''))
        } else if (kind === 'lane') {
          // Folding is a view change, not a failure: report how many lanes the save left folded.
          const lanesSaved = p && Array.isArray(p.hiddenLanes) ? p.hiddenLanes.length : 0
          line = (text.laneSavedCount || text.laneSaved || '').replace('{n}', String(lanesSaved))
        } else {
          line = ok ? text.actionOk : text.actionFailed
          if (p && p.message) line += ' · ' + p.message
          if (p && p.error && !ok) line += ' (' + p.error + ')'
          line = line.replace('{action}', kind)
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
        setResult({ ok: ok || kind === 'batch' || kind === 'redetect' || kind === 'lane', text: line })
      })
      .catch(function (error: unknown) {
        const message = isRecord(error) ? error.message : error
        if (kind === 'pool' || kind === 'lane') {
          // A settings write that failed must say so in its own words, not "action failed".
          setResult({ ok: false, text: (text.saveFailed || '{message}').replace('{message}', String(message || error)) })
        } else setResult({ ok: false, text: text.actionFailed.replace('{action}', kind) + ' · ' + String(message || error) })
      })
      .then(function () {
        setBusy(false)
        view.refresh()
      })
  }

  const tabs = TABS.map(function (entry) {
    return { id: entry.id, label: text[entry.key] }
  })

  let body: React.ReactNode = null
  const data = view.data || {}
  if (tab === 'overview') body = React.createElement(OverviewTab, { text: text, data: data })
  else if (tab === 'accounts')
    body = React.createElement(AccountsTab, { text: text, data: data, busy: busy, result: result, onAction: runAction })
  else if (tab === 'models') body = React.createElement(ModelsTab, { text: text, data: data })
  else if (tab === 'capabilities')
    body = React.createElement(CapabilitiesTab, { text: text, data: data, busy: busy, result: result, onAction: runAction })
  else if (tab === 'cloud') body = React.createElement(CloudPanel, { text: text })
  else body = React.createElement(DiagnosticsTab, { text: text, data: data })

  return React.createElement(
    'div',
    { className: 'dcm-settings', 'data-dsh-ui': 'marvis-settings', 'data-tab': tab },
    React.createElement(
      'header',
      { className: 'dcm-header' },
      React.createElement('h2', null, text.title),
      React.createElement('p', { className: 'dcm-muted' }, text.subtitle),
    ),
    React.createElement(
      'div',
      { className: 'dcm-statusline' },
      React.createElement('span', { className: 'dcm-connection', 'data-dsh-ui': 'marvis-connection' }, text.connection + ': ' + connectionText((view.data || {}).summary, text)),
      React.createElement(
        'button',
        { type: 'button', className: 'dcm-button dcm-small', onClick: view.refresh, 'data-dsh-ui': 'marvis-refresh' },
        view.loading ? text.refreshing : text.refresh,
      ),
    ),
    React.createElement(TabBar, { tabs: tabs, active: tab, onSelect: setTab }),
    view.loading && !view.data ? React.createElement('p', { className: 'dcm-muted' }, text.refreshing) : null,
    body,
  )
}
