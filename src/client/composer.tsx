/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Composer-side surfaces, shaped after what dsh-connect-workbuddy proved out:
 *
 * - `MailboxPanel` is the popover behind the capsule: a table of cloud accounts with a
 *   switch per row, the health the server last reported, and when that report was taken.
 * - `ComposerDock` is the ambient line under the composer card
 *   (`conversation.composer.dock`, a list slot). It reads the vault and shows how many
 *   accounts answered on the last check.
 *
 * Both read `/marvis/cloud-accounts` themselves: the poller's summary describes the local
 * gateway pool, which is a different list from the cloud vault. Every number shown here
 * came out of a request; nothing is inferred from the selection alone.
 */
import * as React from 'react'
import { fetchJson, postJson } from './data.js'
import { copy } from './locale.js'
import { shouldShowPill, subscribeSelection } from './selection.js'
import { isRecord } from './types.js'

type Text = Record<string, string>

export interface CloudAccount {
  openid: string
  label: string
  tail: string
  loginType: string
  expiresAt: number
  savedAt: number
  expired: boolean
  hasRefresh: boolean
  active: boolean
}

export interface CloudHealth {
  state: string
  reason: string
}

function str(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Only `payload.accounts` is trusted — the same projection rule the cloud panel uses. */
export function readAccounts(payload: unknown): CloudAccount[] {
  if (!isRecord(payload)) return []
  const raw = payload.accounts
  if (!Array.isArray(raw)) return []
  const out: CloudAccount[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    out.push({
      openid: str(item.openid),
      label: str(item.label),
      tail: str(item.tail),
      loginType: str(item.loginType),
      expiresAt: num(item.expiresAt),
      savedAt: num(item.savedAt),
      expired: item.expired === true,
      hasRefresh: item.hasRefresh === true,
      active: item.active === true,
    })
  }
  return out
}

/** `payload.checked[]` from POST /marvis/cloud-check, keyed by openid. */
export function readHealth(payload: unknown): Record<string, CloudHealth> {
  const out: Record<string, CloudHealth> = {}
  if (!isRecord(payload)) return out
  const raw = payload.checked
  if (!Array.isArray(raw)) return out
  for (const item of raw) {
    if (!isRecord(item)) continue
    const openid = str(item.openid)
    if (!openid) continue
    out[openid] = { state: str(item.state), reason: str(item.reason) }
  }
  return out
}

function pad2(value: number): string {
  return value < 10 ? '0' + value : String(value)
}

/** `2026-11-28 14:30` in local time, or an em dash when the vault has no date. */
export function dateText(unixSeconds: number): string {
  if (!unixSeconds || !Number.isFinite(unixSeconds)) return '—'
  const at = new Date(unixSeconds * 1000)
  if (Number.isNaN(at.getTime())) return '—'
  return at.getFullYear() + '-' + pad2(at.getMonth() + 1) + '-' + pad2(at.getDate()) + ' ' + pad2(at.getHours()) + ':' + pad2(at.getMinutes())
}

/** `14:30` — the "last checked" clock the panel footer prints. */
export function clockText(atMs: number): string {
  if (!atMs || !Number.isFinite(atMs)) return '—'
  const at = new Date(atMs)
  if (Number.isNaN(at.getTime())) return '—'
  return pad2(at.getHours()) + ':' + pad2(at.getMinutes())
}

/** `1 可用 · 1 需重新登录` — silence until a check produced a verdict. */
export function healthLine(accounts: CloudAccount[], health: Record<string, CloudHealth>, text: Text): string {
  const total = accounts.length
  if (!total) return text.dockEmpty || 'no accounts'
  let alive = 0
  let dead = 0
  for (const account of accounts) {
    const verdict = health[account.openid]
    const state = verdict ? verdict.state : ''
    if (state === 'live' || state === 'renewed') alive += 1
    else if (state === 'expired' || state === 'unknown') dead += 1
  }
  if (!alive && !dead) return String(total) + ' ' + (text.dockAccounts || 'accounts')
  const parts = [String(alive) + ' ' + (text.dockAlive || 'usable')]
  if (dead) parts.push(String(dead) + ' ' + (text.dockDead || 'need sign-in'))
  return parts.join(' · ')
}

/** Row badge: the server verdict wins over the vault's own expiry arithmetic. */
export function badgeText(account: CloudAccount, health: CloudHealth | undefined, text: Text): string {
  if (health) {
    if (health.state === 'live' || health.state === 'renewed') return text.dockAlive || 'usable'
    if (health.state === 'expired' || health.state === 'unknown') {
      return (text.dockDead || 'needs sign-in') + (health.reason ? ' (' + health.reason + ')' : '')
    }
  }
  if (account.active) return text.cloudActive || 'active'
  if (account.expired) return text.cloudExpired || 'expired'
  return text.dockUnchecked || 'not checked'
}

export interface VaultSnapshot {
  accounts: CloudAccount[]
  health: Record<string, CloudHealth>
  lastAt: number
  error: string
  loading: boolean
}

/**
 * Module-level cache of the last vault read. `ModelLabel` lives in the composer bar and is
 * re-rendered by the host on every menu open, long after the panel unmounted, so the tail
 * of the active account has to outlive any one component's state.
 */
let lastAccounts: CloudAccount[] = []
const vaultListeners: Array<() => void> = []

export function publishAccounts(next: CloudAccount[]): void {
  lastAccounts = next
  for (const listener of vaultListeners) {
    try {
      listener()
    } catch (_error) {
      /* a broken listener must not stop the others */
    }
  }
}

/** `E617`, or `''` while no account is known — never a made-up placeholder. */
export function activeAccountTail(): string {
  for (const account of lastAccounts) {
    if (account.active) return account.tail || ''
  }
  return ''
}

export function subscribeVault(listener: () => void): () => void {
  vaultListeners.push(listener)
  return function () {
    const at = vaultListeners.indexOf(listener)
    if (at >= 0) vaultListeners.splice(at, 1)
  }
}

/**
 * One reader for both surfaces. `check` is the only call that asks the server about each
 * account, so the dock never turns a plain vault read into a network probe.
 */
export function useCloudVault(): VaultSnapshot & {
  check: () => void
  select: (openid: string) => void
  reload: () => void
} {
  const accountsPair = React.useState<CloudAccount[]>([])
  const healthPair = React.useState<Record<string, CloudHealth>>({})
  const clockPair = React.useState(0)
  const errorPair = React.useState('')
  const loadingPair = React.useState(false)
  const accounts = accountsPair[0] || []
  const health = healthPair[0] || {}
  const lastAt = clockPair[0] || 0
  const error = errorPair[0] || ''
  const loading = loadingPair[0] === true
  const setAccounts = accountsPair[1]
  const setHealth = healthPair[1]
  const setClock = clockPair[1]
  const setError = errorPair[1]
  const setLoading = loadingPair[1]

  const reload = React.useCallback(function (): void {
    fetchJson('/marvis/cloud-accounts').then(function (payload) {
      const next = readAccounts(payload)
      publishAccounts(next)
      setAccounts(next)
      setClock(Date.now())
      setError('')
    }).catch(function (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    })
  }, [])

  React.useEffect(function () { reload() }, [reload])

  function post(path: string, body: Record<string, unknown>): void {
    setLoading(true)
    postJson(path, body).then(function (payload) {
      const next = readAccounts(payload)
      publishAccounts(next)
      setAccounts(next)
      const probed = readHealth(payload)
      if (Object.keys(probed).length) setHealth(probed)
      setClock(Date.now())
      setError('')
    }).catch(function (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }).then(function () { setLoading(false) })
  }

  return {
    accounts: accounts,
    health: health,
    lastAt: lastAt,
    error: error,
    loading: loading,
    reload: reload,
    check: function () { post('/marvis/cloud-check', {}) },
    select: function (openid: string) { post('/marvis/cloud-select', { openid: openid }) },
  }
}

export interface MailboxProps {
  text: Text
  anchor?: { top: number; right: number } | null
}

/**
 * The account table itself, without the floating panel chrome. `PillPanel` appends this
 * under the wallet rows; `MailboxPanel` wraps it in a `dcm-panel`. One implementation so
 * the two surfaces cannot drift.
 */
export function MailboxBody(props: { text: Text }): React.ReactElement {
  const text = props.text
  const vault = useCloudVault()
  const rows = vault.accounts.map(function (account) {
    const key = account.tail || account.openid || 'x'
    return React.createElement(
      'tr',
      { key: account.openid || key, className: account.active ? 'dcm-mail-row-on' : undefined, 'data-dsh-ui': 'marvis-mail-row-' + key },
      React.createElement(
        'th',
        { scope: 'row' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-mail-switch',
            'data-dsh-ui': 'marvis-mail-switch-' + key,
            disabled: vault.loading || account.active,
            title: account.active ? (text.dockCurrent || 'in use') : (text.cloudSetActive || 'switch'),
            onClick: function () { vault.select(account.openid) },
          },
          account.label || key,
        ),
        account.active ? React.createElement('span', { className: 'dcm-mail-mark' }, text.dockCurrent || 'in use') : null,
      ),
      React.createElement('td', { className: 'dcm-mail-state' }, badgeText(account, vault.health[account.openid], text)),
      React.createElement('td', { className: 'dcm-mail-num' }, dateText(account.expiresAt)),
    )
  })
  const table = rows.length
    ? React.createElement(
      'table',
      { className: 'dcm-mail-table' },
      React.createElement(
        'thead',
        null,
        React.createElement(
          'tr',
          null,
          React.createElement('th', { scope: 'col' }, text.dockAccount || 'account'),
          React.createElement('th', { scope: 'col' }, text.dockState || 'state'),
          React.createElement('th', { scope: 'col' }, text.cloudValidUntil || 'expires'),
        ),
      ),
      React.createElement('tbody', null, rows),
    )
    : React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-mail-empty' }, text.dockEmpty || 'no accounts')

  return React.createElement(
    'div',
    { className: 'dcm-mail-body', 'data-dsh-ui': 'marvis-mail' },
    React.createElement(
      'div',
      { className: 'dcm-mail-head' },
      React.createElement('span', null, text.dockTitle || 'Marvis cloud'),
      React.createElement(
        'button',
        { type: 'button', className: 'dcm-button dcm-small', 'data-dsh-ui': 'marvis-mail-check', disabled: vault.loading, onClick: vault.check },
        vault.loading ? text.refreshing : (text.cloudCheck || 'check'),
      ),
    ),
    vault.error ? React.createElement('p', { className: 'dcm-result dcm-result-bad', role: 'status', 'data-dsh-ui': 'marvis-mail-error' }, vault.error) : null,
    table,
    React.createElement('div', { className: 'dcm-mail-foot', 'data-dsh-ui': 'marvis-mail-foot' }, (text.dockLastRefresh || 'last checked') + ' ' + clockText(vault.lastAt)),
  )
}

/** The account table behind the capsule. */
export function MailboxPanel(props: MailboxProps): React.ReactElement {
  return React.createElement(
    'div',
    {
      className: 'dcm-panel dcm-mail',
      'data-dsh-ui': 'marvis-mail-panel',
      role: 'dialog',
      style: props.anchor ? { top: props.anchor.top + 'px', right: props.anchor.right + 'px' } : undefined,
    },
    React.createElement(MailboxBody, { text: props.text }),
  )
}

export interface DockProps {
  [key: string]: unknown
}

/**
 * The cloud accounts entry inside the model picker's root menu.
 *
 * The host's own picker lists providers and models; it has no notion of which account pays
 * for the call. This entry puts that choice next to the model choice, with the same table
 * the capsule shows, so switching accounts does not require opening the settings page.
 * It renders nothing unless the conversation is on a Marvis provider.
 */
export function ModelMenuAccounts(_props: DockProps): React.ReactElement | null {
  const vault = useCloudVault()
  const text: Text = copy()
  const shownPair = React.useState(shouldShowPill())
  const visible = shownPair[0] === true
  const setVisible = shownPair[1]
  React.useEffect(function () {
    setVisible(shouldShowPill())
    return subscribeSelection(function () { setVisible(shouldShowPill()) })
  }, [])
  if (!visible) return null
  if (!vault.accounts.length) return null
  const rows = vault.accounts.map(function (account) {
    const key = account.tail || account.openid || 'x'
    return React.createElement(
      'div',
      { key: account.openid || key, className: 'dcm-opt-row', 'data-dsh-ui': 'marvis-opt-row-' + key },
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'dcm-mail-switch',
          'data-dsh-ui': 'marvis-opt-switch-' + key,
          disabled: vault.loading || account.active,
          onClick: function () { vault.select(account.openid) },
        },
        account.label || key,
      ),
      account.active ? React.createElement('span', { className: 'dcm-mail-mark' }, text.dockCurrent || 'in use') : null,
      React.createElement('span', { className: 'dcm-opt-state' }, badgeText(account, vault.health[account.openid], text)),
    )
  })
  return React.createElement(
    'div',
    { className: 'dcm-opt', 'data-dsh-ui': 'marvis-opt' },
    React.createElement(
      'div',
      { className: 'dcm-opt-head' },
      React.createElement('span', { 'data-dsh-ui': 'marvis-opt-title' }, text.dockTitle || 'Cloud accounts'),
      React.createElement(
        'button',
        { type: 'button', className: 'dcm-button dcm-small', 'data-dsh-ui': 'marvis-opt-check', disabled: vault.loading, onClick: vault.check },
        vault.loading ? text.refreshing : (text.cloudCheck || 'check'),
      ),
    ),
    rows,
    vault.error ? React.createElement('p', { className: 'dcm-result dcm-result-bad', role: 'status', 'data-dsh-ui': 'marvis-opt-error' }, vault.error) : null,
  )
}

/**
 * Ambient reading under the composer. Visibility follows the same rule as the capsule:
 * the conversation is on a Marvis provider. It returns a plain string when there is
 * nothing measured yet, so an unchecked vault never prints a fake zero.
 */
export function ComposerDock(_props: DockProps): React.ReactElement | null {
  const vault = useCloudVault()
  const text: Text = copy()
  const shownPair = React.useState(shouldShowPill())
  const visible = shownPair[0] === true
  const setVisible = shownPair[1]
  React.useEffect(function () {
    setVisible(shouldShowPill())
    return subscribeSelection(function () { setVisible(shouldShowPill()) })
  }, [])
  if (!visible) return null
  if (!vault.accounts.length) return null
  const line = healthLine(vault.accounts, vault.health, text)
  return React.createElement(
    'span',
    { className: 'dcm-dock', 'data-dsh-ui': 'marvis-dock' },
    React.createElement('span', { className: 'dcm-dock-k' }, 'Marvis'),
    React.createElement('span', { className: 'dcm-dock-sep' }, '·'),
    React.createElement('span', { className: 'dcm-dock-v', 'data-dsh-ui': 'marvis-dock-accounts' }, line),
  )
}
