/**
 * Pure helpers for the cloud panel: the wire shapes it trusts, the lookups it makes, and the
 * row renderer. Split out of `cloud.tsx` so both files stay inside the structure budget — the
 * panel keeps the state machine, this file keeps the shapes.
 */
import { describeError } from '../data.js'
import { isRecord } from '../types.js'
import * as React from 'react'

export type Text = Record<string, string>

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

export interface CloudState {
  active: string | null
  accounts: CloudAccount[]
}

/** Server-side aliveness of one login, as `/marvis/cloud-check` reported it. */
export interface CloudHealth {
  state: string
  reason: string
}

/**
 * What one vault account still has left, as `/marvis/cloud-wallets` reported it.
 *
 * The numbers arrive as strings from the Marvis endpoint; the reader below converts once so no
 * renderer has to remember. `ok: false` means the endpoint refused that account -- the row then
 * says so instead of drawing a zero balance as if the account were empty.
 */
export interface AccountCredits {
  openid: string
  tail: string
  ok: boolean
  total: number
  used: number
  avail: number
  percent: number | null
  reason: string
}

export function readCredits(payload: unknown): Record<string, AccountCredits> {
  const seen: Record<string, AccountCredits> = {}
  if (!isRecord(payload) || !Array.isArray(payload.accounts)) return seen
  for (const raw of payload.accounts) {
    if (!isRecord(raw) || typeof raw.openid !== 'string') continue
    seen[raw.openid] = {
      openid: raw.openid,
      tail: String(raw.tail ?? ''),
      ok: raw.ok === true,
      total: Number(raw.total ?? 0) || 0,
      used: Number(raw.used ?? 0) || 0,
      avail: Number(raw.avail ?? 0) || 0,
      percent: typeof raw.percent === 'number' ? raw.percent : null,
      reason: String(raw.reason ?? ''),
    }
  }
  return seen
}

/**
 * The credits line for one row: "9,993,696 / 10,000,000", or a dash when the vault answered but
 * that account's wallet call failed. Grouping separators only -- the unit is in the section
 * heading, so the cell stays narrow enough for the 560px panel.
 */
export function creditText(credits: AccountCredits | undefined): string {
  if (!credits || !credits.ok) return '—'
  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
  return nf.format(credits.avail) + ' / ' + nf.format(credits.total)
}

/**
 * One in-console sign-in round. `phase` is the server's word: `pending` while the code is on
 * screen, `scanned` once the phone approved (the callback is then on the server, never here),
 * and `failed` / `expired` with a `reason` the user can act on.
 */
export interface QrSession {
  id: string
  loginType: string
  phase: string
  qr: string
  reason: string
  remainingMs: number
}

export function readQrSession(payload: unknown): QrSession | null {
  if (!isRecord(payload) || !isRecord(payload.session)) return null
  const raw = payload.session
  if (typeof raw.id !== 'string' || !raw.id) return null
  return {
    id: raw.id,
    loginType: String(raw.loginType ?? 'QC'),
    phase: String(raw.phase ?? 'pending'),
    qr: String(raw.qr ?? ''),
    reason: String(raw.reason ?? ''),
    remainingMs: Number(raw.remainingMs ?? 0),
  }
}

export function readHealth(payload: unknown): Record<string, CloudHealth> {
  const seen: Record<string, CloudHealth> = {}
  if (!isRecord(payload) || !Array.isArray(payload.checked)) return seen
  for (const raw of payload.checked) {
    if (!isRecord(raw) || typeof raw.openid !== 'string') continue
    seen[raw.openid] = { state: String(raw.state ?? 'unknown'), reason: String(raw.reason ?? '') }
  }
  return seen
}

export function readState(payload: unknown): CloudState | null {
  if (!isRecord(payload) || !Array.isArray(payload.accounts)) return null
  const accounts: CloudAccount[] = []
  for (const raw of payload.accounts) {
    if (!isRecord(raw)) continue
    accounts.push({
      openid: String(raw.openid ?? ''),
      label: String(raw.label ?? ''),
      tail: String(raw.tail ?? ''),
      loginType: String(raw.loginType ?? 'QC'),
      expiresAt: Number(raw.expiresAt ?? 0),
      savedAt: Number(raw.savedAt ?? 0),
      expired: raw.expired === true,
      hasRefresh: raw.hasRefresh === true,
      active: raw.active === true,
    })
  }
  return { active: typeof payload.active === 'string' ? payload.active : null, accounts }
}

export function dateText(unixSeconds: number): string {
  if (!unixSeconds) return '—'
  const date = new Date(unixSeconds * 1000)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Copy lookups are index reads: the dictionary may not carry a key yet. */
export function pick(text: Text, key: string): string {
  return text[key] ?? key
}

/** Kept as the panel-local name; the parsing now lives in data.ts so every caller agrees. */
export function errorText(err: unknown): string {
  return describeError(err)
}

/**
 * One row of the vault: who it is, whether it still works, and what you can do to it.
 *
 * Written with `createElement` like the rest of this client, never JSX: the bundle is loaded by a
 * host-side module loader that provides `react` and nothing else, and a JSX build would emit a
 * jsx-runtime dependency this package must not require.
 */
export function accountLine(
  account: CloudAccount,
  text: Text,
  busy: boolean,
  health: CloudHealth | undefined,
  credits: AccountCredits | undefined,
  actions: {
    onSelect: (openid: string) => void
    onRename: (account: CloudAccount) => void
    onRemove: (account: CloudAccount) => void
    onRelogin: (account: CloudAccount) => void
  },
): React.ReactElement {
  const key = account.tail || account.openid || 'x'
  // `cloudActive` and `dockCurrent` are the same words, so drawing both put "使用中 · 使用中"
  // in the cell. The current-account marker now owns the active badge; this one only carries
  // the expiry verdict for rows that are not current.
  const badge = !account.active && account.expired ? pick(text, 'cloudExpired') : ''
  // `expired` above is arithmetic on the stored lease; the server's answer wins when we have it,
  // because a record can be "not expired yet" and already dropped (measured 2026-11-27).
  const dead = health ? health.state === 'expired' || health.state === 'unknown' : account.expired
  const healthText = health
    ? health.state === 'live' || health.state === 'renewed'
      ? pick(text, 'cloudAlive')
      : `${pick(text, 'cloudDead')}${health.reason ? ` (${health.reason})` : ''}`
    : pick(text, 'dockUnchecked')
  const kind = account.loginType === 'WX' ? pick(text, 'cloudKindWx') : pick(text, 'cloudKindQq')
  // v1.12: the same three-line row the account pool uses. Four columns in a 560px panel left
  // the account name about 90px and the two action buttons fighting the expiry date; the
  // markers are unchanged on purpose -- they are the contract the tests and docs already pin.
  const head = [
    React.createElement(
      'button',
      {
        key: 'pick',
        type: 'button',
        className: 'dcm-cloud-switch',
        'data-dsh-ui': 'marvis-cloud-pick-' + key,
        disabled: busy || account.active,
        onClick: () => actions.onSelect(account.openid),
      },
      account.label || key,
    ),
    React.createElement('span', { key: 'tail', className: 'dcm-caption dcm-muted' }, key),
  ]
  const state = [
    React.createElement('span', { key: 'kind', className: 'dcm-badge' }, kind),
    // An expired lease is a warning, not a success: `dcm-badge-on` is the green "in use" pill and
    // on this row it painted "已过期" green (caught on the real console in the v1.12 screenshots).
    badge ? React.createElement('span', { key: 'expired', className: 'dcm-badge dcm-badge-warn' }, badge) : null,
    account.active
      // Green means "in use" everywhere else in this console; the cloud row said it in grey.
      ? React.createElement('span', { key: 'current', className: 'dcm-badge dcm-badge-on', 'data-dsh-ui': 'marvis-cloud-current-' + key }, pick(text, 'cloudActive'))
      : null,
    React.createElement('span', { key: 'health', className: 'dcm-caption dcm-muted' }, healthText),
  ]
  return React.createElement(
    'div',
    {
      key: account.openid,
      'data-dsh-ui': 'marvis-cloud-row-' + key,
      'data-active': account.active ? '1' : '0',
      className: account.active ? 'dcm-pool-row dcm-cloud-row-on' : 'dcm-pool-row',
    },
    React.createElement('div', { className: 'dcm-pool-who' }, head),
    React.createElement(
      'div',
      { className: 'dcm-pool-credits dcm-pool-credit-cell' },
      React.createElement(
        'span',
        { key: 'credits', className: 'dcm-pool-credit', 'data-dsh-ui': 'marvis-cloud-credit-' + key },
        creditText(credits),
      ),
      React.createElement(
        'span',
        { key: 'expiry', className: 'dcm-cloud-expiry', 'data-dsh-ui': 'marvis-cloud-expiry-' + key },
        dateText(account.expiresAt),
      ),
    ),
    React.createElement('div', { className: 'dcm-pool-state', 'data-dsh-ui': 'marvis-cloud-state-' + key }, state),
    React.createElement(
      'div',
      { className: 'dcm-pool-ops' },
      dead
        ? React.createElement(
            'button',
            { key: 'relogin', type: 'button', className: 'dcm-button dcm-small', 'data-dsh-ui': 'marvis-cloud-relogin-' + key, disabled: busy, onClick: () => actions.onRelogin(account) },
            pick(text, 'cloudRelogin'),
          )
        : null,
      React.createElement(
        'button',
        { key: 'rename', type: 'button', className: 'dcm-button dcm-small', 'data-dsh-ui': 'marvis-cloud-rename-' + key, disabled: busy, onClick: () => actions.onRename(account) },
        pick(text, 'cloudRename'),
      ),
      React.createElement(
        'button',
        { key: 'remove', type: 'button', className: 'dcm-button dcm-small dcm-danger', 'data-dsh-ui': 'marvis-cloud-remove-' + key, disabled: busy, onClick: () => actions.onRemove(account) },
        pick(text, 'cloudRemove'),
      ),
    ),
  )
}
