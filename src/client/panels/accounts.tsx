/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { ActionResult } from '../ui.js'
import { AccountTable, AddAccountForm, renderAccountsBody, type AccountDraft, type ActivityItem } from './accounts-parts.js'
import { ActivitySection, activityNextOffset, activityQuery, type ActivityPage } from './activity.js'
import { describeError, fetchJson } from '../data.js'
import { dirtyKeys, mergeDraft, toggleDraftField } from '../draft.js'

type Text = Record<string, string>
type ActionFn = (kind: string, ref: string | null, payload?: Record<string, unknown>) => void

/** Clear the action-result line; supplied by the shell, which owns that state. */
type DismissFn = (() => void) | undefined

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
  /** Untouched poll payload: the section reads items, kinds, total and next off it. */
  activity?: unknown
  pool?: PoolLike
}
interface AccountsTabProps {
  text: unknown
  data: unknown
  busy?: boolean
  result: ResultLike | null
  onAction: ActionFn
  onDismissResult?: DismissFn
  now?: number
}

export function AccountsTab(props: AccountsTabProps): React.ReactElement {
  var text = props.text as Text
  var data = props.data as AccountsData
  var summary = data.summary
  var accounts = summary && summary.accounts ? summary.accounts : []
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
  var draftPair = React.useState<AccountDraft>({})
  var draft = draftPair[0] || {}
  var setDraft = draftPair[1]
  var policyDraftPair = React.useState<Partial<Policy> | null>(null)
  var policyDraft = policyDraftPair[0]
  var setPolicyDraft = policyDraftPair[1]
  var fileRef = React.useRef<HTMLInputElement | null>(null)
  // The activity feed pages and filters on the server: whole-log counts and "newest of this
  // kind" are things the twenty rows in hand cannot answer. Until a chip is pressed this stays
  // null and the panel renders the polled page exactly as before.
  var activityPagePair = React.useState<ActivityPage | null>(null)
  var activityPage = activityPagePair[0]
  var setActivityPage = activityPagePair[1]
  var activityBusyPair = React.useState(false)
  var activityBusy = activityBusyPair[0] === true
  var setActivityBusy = activityBusyPair[1]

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
  var toggleAll = function (on: boolean) { if (on) selectAll(); else selectNone() }
  var allSelected = ids.length > 0 && picked.length === ids.length
  var someSelected = picked.length > 0 && picked.length < ids.length
  var setField = function (field: string, value: string) {
    var next = Object.assign({}, draft)
    next[field] = value
    setDraft(next)
  }
  var setPolicyField = function (field: string, value: boolean) {
    setPolicyDraft(toggleDraftField(policy as unknown as Record<string, unknown>, policyDraft as unknown as Record<string, unknown> | null, field, value) as Partial<Policy>)
  }
  var discardPolicy = function () { setPolicyDraft(null) }
  var savePolicy = function () {
    // Only the fields the operator actually moved: the server merges the patch over the file.
    var changed = dirtyKeys(policy as unknown as Record<string, unknown>, policyDraft as unknown as Record<string, unknown> | null)
    if (!changed.length) return
    var merged = mergeDraft(policy as unknown as Record<string, unknown>, policyDraft as unknown as Record<string, unknown> | null)
    var patch: Record<string, unknown> = {}
    changed.forEach(function (key) { patch[key] = merged[key] })
    act('pool', null, patch)
  }
  var addForm = AddAccountForm({ text: text, form: draft, setField: setField, busy: busy, act: act, compact: accounts.length > 0 })

  // One request per chip press / "load more". The page size matches the poll so paging never
  // changes the row geometry, and the unfiltered first page is the poll itself — opening the
  // tab costs nothing extra.
  var loadActivity = function (kind: string | null, offset: number, append: boolean) {
    if (!kind && offset === 0) { setActivityPage(null); return }
    setActivityBusy(true)
    fetchJson(activityQuery(kind, offset, 20)).then(
      function (payload) {
        var record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
        var rows = Array.isArray(record.items) ? record.items as ActivityItem[] : []
        var next = activityNextOffset(payload)
        var previous = append && activityPage && activityPage.kind === kind ? activityPage.rows : []
        setActivityPage({ kind: kind, rows: previous.concat(rows), next: next })
        setActivityBusy(false)
      },
      function (error) {
        setActivityPage({ kind: kind, rows: [], next: null, error: describeError(error) })
        setActivityBusy(false)
      },
    )
  }
  var pickKind = function (kind: string | null) { loadActivity(kind, 0, false) }
  var loadMore = function () {
    if (!activityPage || activityPage.next === null) return
    loadActivity(activityPage.kind, activityPage.next, true)
  }

  if (!accounts.length) {
    return React.createElement(
      'div',
      { 'data-dsh-ui': 'marvis-accounts' },
          React.createElement(ActionResult, { result: result, dismissLabel: text.dismiss, onDismiss: props.onDismissResult }),
      React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-accounts-empty' }, text.notConfigured),
      React.createElement(
        'div',
        { className: 'dcm-item', 'data-dsh-ui': 'marvis-accounts-empty-help' },
        addForm,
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

  var table = AccountTable({
    text: text,
    accounts: accounts,
    selected: selected,
    busy: busy,
    act: act,
    toggle: toggle,
    allSelected: allSelected,
    someSelected: someSelected,
    onToggleAll: toggleAll,
    now: now,
  })
  var activitySection = ActivitySection({ text: text, activity: data.activity, page: activityPage, onPick: pickKind, onMore: loadMore })
  return renderAccountsBody({
    text: text,
    result: result,
    busy: busy,
    act: act,
    picked: picked,
    total: accounts.length,
    toggleAll: toggleAll,
    allSelected: allSelected,
    someSelected: someSelected,
    table: table,
    policy: policy,
    policyDraft: policyDraft,
    onPolicyDraft: setPolicyField,
    savePolicy: savePolicy,
    discardPolicy: discardPolicy,
    pool: pool,
    importMode: importMode,
    setImportMode: setImportMode,
    fileRef: fileRef,
    activitySection: activitySection,
    addForm: addForm,
  })
}
