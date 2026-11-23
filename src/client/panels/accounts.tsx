import * as React from 'react'
import { ActionResult } from '../ui.js'
import { ProgressBar } from '../charts.js'
import { relativeTime } from '../format.js'
import { ActivityRows, renderAccountsBody } from './accounts-parts.js'

type Text = Record<string, string>
type ActionFn = (kind: string, ref: string | null, payload?: Record<string, unknown>) => void

interface WalletLike { avail?: unknown; total?: unknown }
interface Account {
  id: string
  label?: string
  active?: unknown
  benched?: unknown
  host?: string
  port?: string | number
  lastOkAt?: unknown
  tokenMasked?: string
  lastError?: { code?: string; message?: string }
  wallet?: WalletLike
}
interface ActivityItem {
  at?: unknown
  kind?: string
  label?: string
  tested?: number
  passed?: number | string
  added?: number
  code?: string
  reason?: string
}
interface Policy {
  autoSwitch?: boolean
  switchOnQuota?: boolean
  switchOnRateLimit?: boolean
}
interface PoolLike {
  policy?: Policy
  usable?: unknown
  benched?: unknown
  file?: unknown
}
interface ResultLike { ok?: boolean; text: React.ReactNode }
interface AccountsData {
  summary?: { accounts?: Account[] }
  activity?: { items?: ActivityItem[] }
  pool?: PoolLike
}
interface AccountsTabProps {
  text: unknown
  data: unknown
  busy?: boolean
  result: ResultLike | null
  onAction: ActionFn
  now?: number
}

export function AccountsTab(props: AccountsTabProps): React.ReactElement {
  var text = props.text as Text
  var data = props.data as AccountsData
  var summary = data.summary
  var accounts = summary && summary.accounts ? summary.accounts : []
  var activity = data.activity && Array.isArray(data.activity.items) ? data.activity.items! : []
  var poolData = data.pool && data.pool.policy ? data.pool : null
  var policy = poolData ? poolData.policy! : { autoSwitch: true, switchOnQuota: true, switchOnRateLimit: true }
  var pool = poolData || { usable: 0, benched: 0 }
  var busy = props.busy
  var result = props.result
  var act = props.onAction
  var now = props.now || Date.now()
  var selectedPair = React.useState<Record<string, boolean>>({})
  var selected = selectedPair[0] || {}
  var setSelected = selectedPair[1]
  var modePair = React.useState('merge')
  var importMode = modePair[0] || 'merge'
  var setImportMode = modePair[1]
  var fileRef = React.useRef<HTMLInputElement | null>(null)

  var ids = accounts.map(function (account) { return account.id })
  var picked = ids.filter(function (id) { return selected[id] === true })
  var toggle = function (id: string, on: boolean) {
    var next = Object.assign({}, selected)
    if (on) next[id] = true
    else delete next[id]
    setSelected(next)
  }
  var selectAll = function () {
    var next: Record<string, boolean> = {}
    ids.forEach(function (id) { next[id] = true })
    setSelected(next)
  }
  var selectNone = function () { setSelected({}) }

  if (!accounts.length) {
    return React.createElement(
      'div',
      { 'data-dsh-ui': 'marvis-accounts' },
      React.createElement(ActionResult, { result: result }),
      React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-accounts-empty' }, text.notConfigured),
      React.createElement(
        'div',
        { className: 'dcm-item', 'data-dsh-ui': 'marvis-accounts-empty-help' },
        React.createElement('p', { className: 'dcm-muted' }, text.addViaCliHint),
        React.createElement('pre', { className: 'dcm-cmd', 'data-dsh-ui': 'marvis-cli-command' }, text.addViaCli),
      ),
      React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-button',
            disabled: busy,
            onClick: function () { act('redetect', null, {}) },
            'data-dsh-ui': 'marvis-redetect',
          },
          text.redetect,
        ),
      ),
    )
  }

  var rows = accounts.map(function (account) {
    var lastOk = relativeTime(account.lastOkAt, text, now)
    var walletBar = account.wallet && Number(account.wallet.total) > 0
      ? React.createElement(ProgressBar, {
          ui: 'marvis-bar-wallet-' + account.id,
          label: text.walletBar,
          value: (Number(account.wallet.avail) / Number(account.wallet.total)) * 100,
          forceError: false,
        })
      : null
    var buttons: React.ReactElement[] = []
    if (!account.active) {
      buttons.push(React.createElement('button', {
        key: 'use',
        type: 'button',
        className: 'dcm-button',
        disabled: busy,
        onClick: function () { act('use', account.id) },
        'data-dsh-ui': 'marvis-use-' + account.id,
      }, text.use))
    }
    buttons.push(React.createElement('button', {
      key: 'test',
      type: 'button',
      className: 'dcm-button',
      disabled: busy,
      onClick: function () { act('test', account.id) },
      'data-dsh-ui': 'marvis-test-' + account.id,
    }, text.test))
    buttons.push(React.createElement('button', {
      key: 'refresh',
      type: 'button',
      className: 'dcm-button',
      disabled: busy,
      onClick: function () { act('refresh', account.id) },
      'data-dsh-ui': 'marvis-refresh-account-' + account.id,
    }, text.refreshOne))
    buttons.push(React.createElement('button', {
      key: 'remove',
      type: 'button',
      className: 'dcm-button dcm-danger',
      disabled: busy,
      onClick: function () { act('remove', account.id) },
      'data-dsh-ui': 'marvis-remove-' + account.id,
    }, text.remove))
    return React.createElement(
      'li',
      {
        key: account.id,
        className: 'dcm-item',
        'data-dsh-ui': 'marvis-account-' + account.id,
        'data-active': account.active ? '1' : '0',
        'data-selected': selected[account.id] === true ? '1' : '0',
      },
      React.createElement(
        'div',
        { className: 'dcm-row' },
        React.createElement('input', {
          type: 'checkbox',
          checked: selected[account.id] === true,
          disabled: busy,
          onChange: function (event: React.ChangeEvent<HTMLInputElement>) { toggle(account.id, event.target.checked) },
          'aria-label': account.label,
          'data-dsh-ui': 'marvis-pick-' + account.id,
        }),
        React.createElement('strong', null, account.label),
        account.active ? React.createElement('span', { className: 'dcm-badge' }, text.active) : null,
        account.benched ? React.createElement('span', { className: 'dcm-badge dcm-danger' }, text.benched) : null,
        React.createElement('span', { className: 'dcm-muted' }, (account.host || '127.0.0.1') + (account.port ? ':' + account.port : '') + ' · ' + text.lastOkAt + ': ' + lastOk),
        React.createElement('span', { className: 'dcm-badge' }, account.tokenMasked || ''),
      ),
      account.lastError
        ? React.createElement('p', { className: 'dcm-muted dcm-danger' }, text.lastError + ': ' + (account.lastError.code || '') + (account.lastError.message ? ' · ' + account.lastError.message : ''))
        : null,
      walletBar,
      React.createElement('div', { className: 'dcm-actions' }, buttons),
    )
  })

  var activityRows = ActivityRows({ activity: activity })
  return renderAccountsBody({
    text: text,
    result: result,
    busy: busy,
    act: act,
    picked: picked,
    total: accounts.length,
    selectAll: selectAll,
    selectNone: selectNone,
    rows: rows,
    policy: policy,
    pool: pool,
    importMode: importMode,
    setImportMode: setImportMode,
    fileRef: fileRef,
    activityRows: activityRows,
  })
}
