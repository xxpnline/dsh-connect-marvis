import * as React from 'react'
import { ActionResult } from '../ui.js'
import { ProgressBar } from '../charts.js'
import { relativeTime } from '../format.js'

type Text = Record<string, string>
type ActionFn = (kind: string, ref: string | null, payload?: Record<string, unknown>) => void

/** The gateway listens here unless the operator says otherwise (mirrors src/config.ts). */
export const DEFAULT_GATEWAY_PORT = 10123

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
  wallet?: { avail?: unknown; total?: unknown }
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
  usable?: unknown
  benched?: unknown
  file?: unknown
}
interface ResultLike {
  ok?: boolean
  text: React.ReactNode
}
export interface AccountDraft {
  label?: string
  host?: string
  port?: string
  token?: string
  [field: string]: string | undefined
}
interface ActivityRowsParams {
  activity: ActivityItem[]
}
interface BodyParams {
  text: Text
  result: ResultLike | null
  busy: boolean | undefined
  act: ActionFn
  picked: string[]
  total: number
  selectAll: () => void
  selectNone: () => void
  table: React.ReactElement
  policy: Policy
  pool: PoolLike
  importMode: string
  setImportMode: (value: string) => void
  fileRef: React.RefObject<HTMLInputElement | null>
  activityRows: React.ReactElement[]
  addForm?: React.ReactElement
}
interface AccountTableParams {
  text: Text
  accounts: Account[]
  selected: Record<string, boolean>
  busy: boolean | undefined
  act: ActionFn
  toggle: (id: string, on: boolean) => void
  now: number
}
interface AddFormParams {
  text: Text
  form: AccountDraft
  setField: (field: string, value: string) => void
  busy: boolean | undefined
  act: ActionFn
  compact?: boolean
}

/**
 * Turn the draft into the one-row import payload.
 *
 * The console has no `accounts-add` route and does not need one: `accounts-import` already
 * accepts a full document, and a single-account document is the same thing with one row. That
 * keeps the write surface at eighteen actions instead of nineteen.
 */
export function addAccountPayload(form: AccountDraft | null | undefined): {
  accounts: { label: string; host: string; port: number; token: string }[]
} {
  const draft = form || {}
  const rawPort = String(draft.port || '').trim()
  const port = /^\d+$/.test(rawPort) ? Number(rawPort) : DEFAULT_GATEWAY_PORT
  return {
    accounts: [
      {
        label: String(draft.label || '').trim(),
        host: String(draft.host || '').trim() || '127.0.0.1',
        port,
        token: String(draft.token || '').trim(),
      },
    ],
  }
}

/** A draft is submittable once it names the account and carries a token. */
export function draftReady(form: AccountDraft | null | undefined): boolean {
  const draft = form || {}
  return String(draft.label || '').trim().length > 0 && String(draft.token || '').trim().length > 0
}

export function ActivityRows(p: ActivityRowsParams): React.ReactElement[] {
  return p.activity.map(function (item, index) {
    var detail: string[] = []
    if (item.label) detail.push(item.label)
    if (typeof item.tested === 'number') detail.push(item.passed + '/' + item.tested)
    if (typeof item.added === 'number') detail.push('+' + item.added)
    if (item.code) detail.push(item.code)
    if (item.reason) detail.push(item.reason)
    return React.createElement(
      'li',
      { key: 'act-' + index, className: 'dcm-item dcm-activity', 'data-dsh-ui': 'marvis-activity-' + index },
      React.createElement('span', { className: 'dcm-badge' }, item.kind),
      React.createElement('span', { className: 'dcm-muted' }, String(item.at || '').replace('T', ' ').slice(0, 19)),
      React.createElement('span', null, detail.join(' · ')),
    )
  })
}

function accountActions(account: Account, p: AccountTableParams): React.ReactElement[] {
  var buttons: React.ReactElement[] = []
  if (!account.active) {
    buttons.push(React.createElement('button', {
      key: 'use',
      type: 'button',
      className: 'dcm-button dcm-small',
      disabled: p.busy,
      onClick: function () { p.act('use', account.id) },
      'data-dsh-ui': 'marvis-use-' + account.id,
    }, p.text.use))
  }
  buttons.push(React.createElement('button', {
    key: 'test',
    type: 'button',
    className: 'dcm-button dcm-small',
    disabled: p.busy,
    onClick: function () { p.act('test', account.id) },
    'data-dsh-ui': 'marvis-test-' + account.id,
  }, p.text.test))
  buttons.push(React.createElement('button', {
    key: 'refresh',
    type: 'button',
    className: 'dcm-button dcm-small',
    disabled: p.busy,
    onClick: function () { p.act('refresh', account.id) },
    'data-dsh-ui': 'marvis-refresh-account-' + account.id,
  }, p.text.refreshOne))
  buttons.push(React.createElement('button', {
    key: 'remove',
    type: 'button',
    className: 'dcm-button dcm-small dcm-danger',
    disabled: p.busy,
    onClick: function () { p.act('remove', account.id) },
    'data-dsh-ui': 'marvis-remove-' + account.id,
  }, p.text.remove))
  return buttons
}

function accountRow(account: Account, p: AccountTableParams): React.ReactElement[] {
  var wallet = account.wallet
  // No wallet reading means no wallet line at all: a stray dash under the endpoint reads like
  // a failed lookup rather than "this account has not been probed yet".
  var walletCell = wallet && Number(wallet.total) > 0
    ? React.createElement(ProgressBar, {
        ui: 'marvis-bar-wallet-' + account.id,
        label: p.text.walletBar,
        value: (Number(wallet.avail) / Number(wallet.total)) * 100,
        forceError: false,
      })
    : null
  var stateCell = account.benched
    ? React.createElement('span', { className: 'dcm-badge dcm-danger' }, p.text.benched)
    : account.active
      ? React.createElement('span', { className: 'dcm-badge dcm-badge-on' }, p.text.active)
      : React.createElement('span', { className: 'dcm-muted' }, '—')
  var endpoint = (account.host || '127.0.0.1') + (account.port ? ':' + account.port : '')
  var main = React.createElement(
    'tr',
    {
      key: account.id,
      'data-dsh-ui': 'marvis-account-' + account.id,
      'data-active': account.active ? '1' : '0',
      'data-selected': p.selected[account.id] === true ? '1' : '0',
    },
    React.createElement(
      'td',
      { className: 'dcm-td-pick' },
      React.createElement('input', {
        type: 'checkbox',
        checked: p.selected[account.id] === true,
        disabled: p.busy,
        onChange: function (event: React.ChangeEvent<HTMLInputElement>) { p.toggle(account.id, event.target.checked) },
        'aria-label': account.label,
        'data-dsh-ui': 'marvis-pick-' + account.id,
      }),
    ),
    React.createElement(
      'td',
      null,
      React.createElement('strong', null, account.label),
      React.createElement('div', { className: 'dcm-caption dcm-muted' }, account.tokenMasked || ''),
    ),
    React.createElement('td', null, stateCell),
    React.createElement(
      'td',
      null,
      React.createElement('span', null, endpoint),
      React.createElement('div', { className: 'dcm-caption dcm-muted' }, p.text.lastOkAt + ': ' + (relativeTime(account.lastOkAt, p.text, p.now) || '—')),
      walletCell,
    ),
    React.createElement('td', { className: 'dcm-td-ops' }, React.createElement('div', { className: 'dcm-actions' }, accountActions(account, p))),
  )
  if (!account.lastError) return [main]
  var reason = account.lastError.code || ''
  var message = account.lastError.message ? ' · ' + account.lastError.message : ''
  return [
    main,
    React.createElement(
      'tr',
      { key: account.id + '-error', className: 'dcm-row-error', 'data-dsh-ui': 'marvis-account-error-' + account.id },
      React.createElement(
        'td',
        { colSpan: 5, className: 'dcm-danger dcm-caption' },
        p.text.lastError + ': ' + reason + message,
      ),
    ),
  ]
}

/** The pool as a table: one row per account, with the actions in the last column. */
export function AccountTable(p: AccountTableParams): React.ReactElement {
  var body: React.ReactElement[] = []
  p.accounts.forEach(function (account) {
    accountRow(account, p).forEach(function (row) { body.push(row) })
  })
  return React.createElement(
    'table',
    { className: 'dcm-table dcm-account-table', 'data-dsh-ui': 'marvis-account-table' },
    React.createElement(
      'thead',
      null,
      React.createElement(
        'tr',
        null,
        React.createElement('th', { className: 'dcm-td-pick' }, React.createElement('span', { className: 'dcm-sr' }, p.text.poolPick || 'select')),
        React.createElement('th', null, p.text.accountTableLabel || 'Account'),
        React.createElement('th', null, p.text.accountTableState || 'State'),
        React.createElement('th', null, p.text.accountTableEndpoint || 'Endpoint'),
        React.createElement('th', null, p.text.accountTableActions || 'Actions'),
      ),
    ),
    React.createElement('tbody', null, body),
  )
}

/**
 * Add one account by hand.
 *
 * This is the same write as the import file, so it posts the same payload shape; nothing here
 * touches tokens over the wire beyond the single row the operator typed.
 */
export function AddAccountForm(p: AddFormParams): React.ReactElement {
  var field = function (key: string, label: string, placeholder: string, type: string) {
    return React.createElement(
      'label',
      { key: key, className: 'dcm-field' },
      React.createElement('span', { className: 'dcm-field-k' }, label),
      React.createElement('input', {
        type: type,
        value: p.form[key] || '',
        placeholder: placeholder,
        disabled: p.busy,
        spellCheck: false,
        autoComplete: 'off',
        onChange: function (event: React.ChangeEvent<HTMLInputElement>) { p.setField(key, event.target.value) },
        'data-dsh-ui': 'marvis-add-' + key,
      }),
    )
  }
  return React.createElement(
    'div',
    { className: 'dcm-add' + (p.compact ? ' dcm-add-compact' : ''), 'data-dsh-ui': 'marvis-add-form' },
    React.createElement('p', { className: 'dcm-muted' }, p.text.addAccountHint),
    React.createElement(
      'div',
      { className: 'dcm-add-grid' },
      field('label', p.text.addAccountLabel || 'Label', p.text.addAccountLabelPh || 'e.g. Main', 'text'),
      field('host', p.text.addAccountHost || 'Host', '127.0.0.1', 'text'),
      field('port', p.text.addAccountPort || 'Port', String(DEFAULT_GATEWAY_PORT), 'text'),
      field('token', p.text.addAccountToken || 'Token', p.text.addAccountTokenPh || 'paste the account token', 'password'),
    ),
    React.createElement(
      'div',
      { className: 'dcm-actions' },
      React.createElement('button', {
        type: 'button',
        className: 'dcm-button',
        disabled: p.busy || !draftReady(p.form),
        onClick: function () {
          p.act('import', null, { payload: addAccountPayload(p.form), mode: 'merge' })
        },
        'data-dsh-ui': 'marvis-add-submit',
      }, p.text.addAccountSubmit || 'Add'),
    ),
  )
}

export function renderAccountsBody(p: BodyParams): React.ReactElement {
  return React.createElement(
    'div',
    { 'data-dsh-ui': 'marvis-accounts' },
    React.createElement(ActionResult, { result: p.result }),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.poolTitle),
      React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement('span', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-pool-count' },
          p.text.poolSelected!.replace('{n}', String(p.picked.length)).replace('{total}', String(p.total))),
        React.createElement('button', { type: 'button', className: 'dcm-button dcm-small', disabled: p.busy, onClick: p.selectAll, 'data-dsh-ui': 'marvis-select-all' }, p.text.selectAll),
        React.createElement('button', { type: 'button', className: 'dcm-button dcm-small', disabled: p.busy, onClick: p.selectNone, 'data-dsh-ui': 'marvis-select-none' }, p.text.selectNone),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy || p.picked.length === 0,
          onClick: function () { p.act('batch', null, { refs: p.picked }) },
          'data-dsh-ui': 'marvis-batch-test',
        }, p.text.batchTest),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy,
          onClick: function () { p.act('redetect', null, {}) },
          'data-dsh-ui': 'marvis-redetect',
        }, p.text.redetect),
      ),
      p.table,
    ),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.poolPolicyTitle),
      React.createElement('p', { className: 'dcm-muted' }, p.text.poolPolicyHint),
      React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement('span', {
          className: 'dcm-muted',
          'data-dsh-ui': 'marvis-pool-stats',
        }, p.text.poolStats!
          .replace('{usable}', String(p.pool.usable || 0))
          .replace('{benched}', String(p.pool.benched || 0))),
        React.createElement('button', {
          type: 'button',
          className: p.policy.autoSwitch ? 'dcm-button' : 'dcm-button dcm-danger',
          disabled: p.busy,
          onClick: function () { p.act('pool', null, { autoSwitch: !p.policy.autoSwitch }) },
          'data-dsh-ui': 'marvis-auto-switch',
        }, p.policy.autoSwitch ? p.text.autoSwitchOn : p.text.autoSwitchOff),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button dcm-small',
          disabled: p.busy || !p.policy.autoSwitch,
          onClick: function () { p.act('pool', null, { switchOnQuota: !p.policy.switchOnQuota }) },
          'data-dsh-ui': 'marvis-switch-quota',
        }, p.text.switchQuota + ': ' + (p.policy.switchOnQuota ? p.text.on : p.text.off)),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button dcm-small',
          disabled: p.busy || !p.policy.autoSwitch,
          onClick: function () { p.act('pool', null, { switchOnRateLimit: !p.policy.switchOnRateLimit }) },
          'data-dsh-ui': 'marvis-switch-ratelimit',
        }, p.text.switchRateLimit + ': ' + (p.policy.switchOnRateLimit ? p.text.on : p.text.off)),
      ),
      React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-pool-file' },
        p.text.poolPolicyFile + ': ' + String(p.pool.file || '—')),
    ),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.exportAccounts + ' / ' + p.text.importAccounts),
      React.createElement('p', { className: 'dcm-muted' }, p.text.exportWarn),
      p.addForm || null,
      React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy,
          onClick: function () { p.act('export', null, { includeTokens: false }) },
          'data-dsh-ui': 'marvis-export',
        }, p.text.exportAccounts),
        React.createElement('select', {
          value: p.importMode,
          disabled: p.busy,
          onChange: function (event: React.ChangeEvent<HTMLSelectElement>) { p.setImportMode(event.target.value) },
          'aria-label': p.text.importMode,
          'data-dsh-ui': 'marvis-import-mode',
        },
          React.createElement('option', { value: 'merge' }, p.text.importMerge),
          React.createElement('option', { value: 'replace' }, p.text.importReplace),
        ),
        React.createElement('input', {
          ref: p.fileRef,
          type: 'file',
          accept: 'application/json,.json',
          disabled: p.busy,
          'data-dsh-ui': 'marvis-import-file',
          onChange: function (event: React.ChangeEvent<HTMLInputElement>) {
            var file = event.target.files && event.target.files[0]
            if (!file) return
            var reader = new FileReader()
            reader.onload = function () {
              try {
                var parsed = JSON.parse(String(reader.result || '{}'))
                p.act('import', null, { payload: parsed, mode: p.importMode })
              } catch (error) {
                p.act('import', null, { payload: null, mode: p.importMode })
              }
            }
            reader.readAsText(file)
            event.target.value = ''
          },
        }),
      ),
    ),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.activityTitle),
      p.activityRows.length
        ? React.createElement('ul', { className: 'dcm-list', 'data-dsh-ui': 'marvis-activity' }, p.activityRows)
        : React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-activity-empty' }, p.text.activityEmpty),
    ),
  )
}
