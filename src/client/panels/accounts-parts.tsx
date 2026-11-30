/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { ActionResult } from '../ui.js'
import { ProgressBar } from '../charts.js'
import { relativeTime, formatText, errorIsStale } from '../format.js'
import { policySwitchRow } from './policy-row.js'

// The activity list lives in its own file since v1.7.0; the names are re-exported here so
// the accounts panel keeps importing one place.
export { ActivityRows, type ActivityItem } from './activity.js'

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
  /** `at` is an ISO stamp when the store recorded one; older files carry only code+message. */
  lastError?: { code?: string; message?: string; at?: unknown }
  wallet?: { avail?: unknown; total?: unknown }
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
interface BodyParams {
  text: Text
  result: ResultLike | null
  busy: boolean | undefined
  act: ActionFn
  picked: string[]
  total: number
  /** Tri-state header control: true selects every account, false clears the selection. */
  toggleAll: (on: boolean) => void
  allSelected: boolean
  someSelected: boolean
  table: React.ReactElement
  policy: Policy
  /** Unsaved edits layered over `policy`; null means nothing has been touched. */
  policyDraft?: Partial<Policy> | null
  onPolicyDraft?: (field: string, value: boolean) => void
  savePolicy?: () => void
  discardPolicy?: () => void
  pool: PoolLike
  importMode: string
  setImportMode: (value: string) => void
  fileRef: React.RefObject<HTMLInputElement | null>
  /** The whole activity section: chips, rows and the next-page button. */
  activitySection: React.ReactElement
  addForm?: React.ReactElement
}
interface AccountTableParams {
  text: Text
  accounts: Account[]
  selected: Record<string, boolean>
  busy: boolean | undefined
  act: ActionFn
  toggle: (id: string, on: boolean) => void
  /** True when every visible account is picked. */
  allSelected?: boolean
  /** True when some but not all are picked (drives the indeterminate dash). */
  someSelected?: boolean
  onToggleAll: (on: boolean) => void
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
    key: 'remove',
    type: 'button',
    className: 'dcm-button dcm-small dcm-danger',
    disabled: p.busy,
    onClick: function () { p.act('remove', account.id) },
    'data-dsh-ui': 'marvis-remove-' + account.id,
  }, p.text.remove))
  return buttons
}

/**
 * One account, drawn as the three-line block the pool reads as (v1.12, learned from
 * workbuddy 5.31.8 — docs/UI.md §22):
 *
 *   line 1   who it is ......................... wallet
 *   line 2   state · endpoint · last seen ...... its three buttons
 *   line 3   the last error, full width, only when there is one
 *
 * The error used to be a second `<tr>` spanning five columns; that is what forced the table
 * shape, and a table in a 559px drawer squeezes every cell. A grid row with named areas keeps
 * the three lines at every width instead of re-gridding when the drawer narrows.
 */
function accountRow(account: Account, p: AccountTableParams): React.ReactElement {
  var wallet = account.wallet
  // No reading means no bar: a zero-width bar under the endpoint reads as a failed lookup
  // rather than as "this account has not been probed yet".
  var walletCell = wallet && Number(wallet.total) > 0
    ? React.createElement(ProgressBar, {
        ui: 'marvis-bar-wallet-' + account.id,
        label: p.text.walletBar,
        value: (Number(wallet.avail) / Number(wallet.total)) * 100,
        forceError: false,
      })
    : null
  // Green means "selected and answering". An account can stay selected long after it stopped
  // working -- the pool only re-probes when asked -- and a green pill next to a red error line
  // is the console contradicting itself. v1.13: keep the word, drop the colour, when the last
  // probe failed.
  var activeFailed = account.active === true && account.lastError !== undefined && account.lastError !== null
  var stateCell = account.benched
    ? React.createElement('span', { className: 'dcm-badge dcm-danger' }, p.text.benched)
    : account.active
      ? React.createElement('span', { className: activeFailed ? 'dcm-badge dcm-badge-warn' : 'dcm-badge dcm-badge-on' }, p.text.active)
      : null
  var endpoint = (account.host || '127.0.0.1') + (account.port ? ':' + account.port : '')
  var lastOk = relativeTime(account.lastOkAt, p.text, p.now) || '—'
  var stateLine: React.ReactElement[] = []
  if (stateCell) stateLine.push(stateCell)
  stateLine.push(React.createElement('span', { key: 'endpoint' }, endpoint))
  stateLine.push(React.createElement('span', { key: 'lastok' }, p.text.lastOkAt + ': ' + lastOk))
  var children: React.ReactNode[] = [
    React.createElement(
      'div',
      { key: 'who', className: 'dcm-pool-who' },
      React.createElement('input', {
        type: 'checkbox',
        checked: p.selected[account.id] === true,
        disabled: p.busy,
        onChange: function (event: React.ChangeEvent<HTMLInputElement>) { p.toggle(account.id, event.target.checked) },
        'aria-label': account.label,
        'data-dsh-ui': 'marvis-pick-' + account.id,
      }),
      React.createElement('strong', null, account.label),
      account.tokenMasked
        ? React.createElement('span', { className: 'dcm-caption dcm-muted' }, account.tokenMasked)
        : null,
    ),
    React.createElement('div', { key: 'credits', className: 'dcm-pool-credits' }, walletCell),
    React.createElement('div', { key: 'state', className: 'dcm-pool-state' }, stateLine),
    React.createElement('div', { key: 'ops', className: 'dcm-pool-ops' }, accountActions(account, p)),
  ]
  if (account.lastError) {
    var reason = account.lastError.code || ''
    var message = account.lastError.message ? ' · ' + account.lastError.message : ''
    // The pool never re-probes on a timer, so this line can be days old. Show when it was
    // recorded and grey it out once it is history -- an undated red line claims a live outage.
    var errorAge = relativeTime(account.lastError.at, p.text, p.now)
    var stale = errorIsStale(account.lastError.at, p.now) ? ' dcm-pool-error-stale' : ''
    children.push(React.createElement(
      'div',
      { key: 'error', className: 'dcm-pool-error' + stale, 'data-dsh-ui': 'marvis-account-error-' + account.id, 'data-stale': stale ? '1' : '0' },
      p.text.lastError + ': ' + reason + message + (errorAge ? ' · ' + errorAge : ''),
    ))
  }
  return React.createElement(
    'div',
    {
      key: account.id,
      className: 'dcm-pool-row',
      'data-dsh-ui': 'marvis-account-' + account.id,
      'data-active': account.active ? '1' : '0',
      'data-selected': p.selected[account.id] === true ? '1' : '0',
    },
    children,
  )
}

/**
 * The pool: a header line with the tri-state checkbox and the counts, then one block per
 * account.
 *
 * There is no column header on purpose — every value sits under a word it describes
 * (endpoint, last-seen, the wallet bar), so a header row would only repeat them. The
 * tri-state box lives in the one header line that remains, which is why the two
 * select-all / select-none buttons are gone: the box already means both.
 */
export function AccountTable(p: AccountTableParams): React.ReactElement {
  var body: React.ReactNode[] = []
  p.accounts.forEach(function (account) { body.push(accountRow(account, p)) })
  return React.createElement(
    'div',
    { className: 'dcm-pool', 'data-dsh-ui': 'marvis-account-table' },
    React.createElement(
      'div',
      { className: 'dcm-pool-head' },
      React.createElement(
        'label',
        { className: 'dcm-pool-pick' },
        React.createElement('input', {
          type: 'checkbox',
          checked: p.allSelected === true,
          // A half-picked pool reads as "some of this column is on"; the browser draws the
          // dash itself and the click still means "select everything".
          ref: function (node: HTMLInputElement | null) { if (node) node.indeterminate = p.someSelected === true },
          disabled: p.busy || p.accounts.length === 0,
          onChange: function () { p.onToggleAll(p.allSelected !== true) },
          'data-dsh-ui': 'marvis-select-all',
        }),
        React.createElement('span', null, p.text.poolPickAll || p.text.poolPick || 'select all'),
      ),
      React.createElement('span', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-pool-count' },
        formatText(p.text.poolSelected, { n: p.accounts.filter(function (a) { return p.selected[a.id] === true }).length, total: p.accounts.length })),
    ),
    body,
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
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy || p.picked.length === 0,
          onClick: function () { p.act('batch', null, { refs: p.picked }) },
          'data-dsh-ui': 'marvis-batch-test',
        }, p.picked.length
          ? formatText(p.text.batchTestPicked, { n: p.picked.length })
          : p.text.batchTest),
        // The picked count moved into the pool header (v1.12) next to the tri-state box that
        // changes it; this row keeps only the two verbs that act on the selection.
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
      // The explanation lives inside the first switch row (v1.8), next to the toggle it
      // describes; rendering it here as well printed the same sentence twice.
      policySwitchRow({
        text: p.text,
        policy: p.policy,
        policyDraft: p.policyDraft,
        busy: p.busy,
        usable: p.pool.usable,
        benched: p.pool.benched,
        onDraft: function (field, value) { if (p.onPolicyDraft) p.onPolicyDraft(field, value) },
        onSave: function () { if (p.savePolicy) p.savePolicy() },
        onDiscard: function () { if (p.discardPolicy) p.discardPolicy() },
      }),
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
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy,
          onClick: function () { if (p.fileRef.current) p.fileRef.current.click() },
          'data-dsh-ui': 'marvis-import-pick',
        }, p.text.importPick || p.text.importAccounts),
        React.createElement('input', {
          ref: p.fileRef,
          type: 'file',
          hidden: true,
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
    p.activitySection,
  )
}
