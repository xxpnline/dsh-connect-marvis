/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Pure helpers for the cloud panel: the wire shapes it trusts, the lookups it makes, and the
 * row renderer. Split out of `cloud.tsx` so both files stay inside the structure budget — the
 * panel keeps the state machine, this file keeps the shapes.
 */
import { describeError } from '../data.js'
import { formatText } from '../format.js'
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
/**
 * True only when the wallet *answered* and the answer was zero.
 *
 * A refused read (`ok !== true`) is not an empty wallet: the row then keeps saying "not checked"
 * instead of accusing an account the console never got an answer about.
 */
export function exhaustedCredits(credits: AccountCredits | undefined): boolean {
  if (!credits || credits.ok !== true) return false
  const avail = Number(credits.avail)
  return Number.isFinite(avail) && avail <= 0
}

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

/**
 * One bench, as `<stateDir>/cloud-pool.json` records it: "this account just refused a call,
 * leave it alone until `until`". Times are unix MILLIseconds here, unlike the vault's seconds --
 * a mixed-up unit would show as an absurd badge rather than a silently expired one.
 */
export interface CloudBench {
  until: number
  reason: string
}

/** One row of the bench table, or null when the row could not mean "paused until ...". */
function benchRow(openid: string, raw: unknown): CloudBench | null {
  if (!openid || !isRecord(raw)) return null
  const until = Number(raw.until ?? 0)
  // Expired entries are dropped here as well as server-side: a stale poll must not resurrect a
  // bench the account already served out.
  if (!Number.isFinite(until) || until <= Date.now()) return null
  return { until, reason: String(raw.reason ?? '') }
}

/**
 * The bench table out of `GET /marvis/cloud-pool`, keyed by openid.
 *
 * The route answers `benched` as an array (`[{ openid, until, reason }]`) because that is what
 * survives a JSON round trip field-for-field. The keyed form is accepted too, so a
 * `cloud-pool.json` handed straight to a caller reads the same as the route's projection.
 * Anything else -- an older server with no such route, a half-read body -- degrades to
 * "nothing is benched" and the rows render exactly as they did before v1.16.
 */
export function readBench(payload: unknown): Record<string, CloudBench> {
  const seen: Record<string, CloudBench> = {}
  if (!isRecord(payload)) return seen
  if (Array.isArray(payload.benched)) {
    for (const raw of payload.benched) {
      if (!isRecord(raw)) continue
      const openid = typeof raw.openid === 'string' ? raw.openid : ''
      const bench = benchRow(openid, raw)
      if (bench) seen[openid] = bench
    }
    return seen
  }
  if (isRecord(payload.benched)) {
    for (const [openid, raw] of Object.entries(payload.benched)) {
      const bench = benchRow(openid, raw)
      if (bench) seen[openid] = bench
    }
  }
  return seen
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
 *
 * `bench` is last and optional so the v1.15 callers (and the v1.15 test that pins the five-arg
 * shape) keep working: a row with no bench renders exactly as it did before v1.16.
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
  bench?: CloudBench | null,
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
  // A benched account was switched away from by the adapter, not by the operator: without this
  // badge the row just looked idle, and "why did my conversation move to another account?" had
  // no answer on screen. Round, never floor: a 40-second bench still reads "1 min", and the
  // clamp keeps a clock skew from printing "0 min" for an account that is still out.
  const benchLeft = bench ? bench.until - Date.now() : 0
  const benchText = bench && benchLeft > 0
    ? formatText(pick(text, 'benchPaused'), { n: Math.max(1, Math.round(benchLeft / 60000)) })
    : ''
  // v1.24.32: an account with zero credits is still "active" and still unexpired, so every
  // marker on this row used to say it was fine. Measured 2026-12-02: kMt8 showed the green
  // "使用中" pill, "未检查", and `0 / 10,000,000` while the endpoint refused every request with
  // 402/3000001. The wallet answer is the only thing that knows, so it owns this badge.
  const out = exhaustedCredits(credits)
  const canSwitch = !account.active && !busy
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
    // Red, never green: whichever account this is, it will refuse the next request.
    out
      ? React.createElement('span', { key: 'out', className: 'dcm-badge dcm-badge-danger', 'data-dsh-ui': 'marvis-cloud-out-' + key }, pick(text, 'cloudEmptyBadge'))
      : null,
    // Amber like "expired", and for the same reason: the account is out of play right now, but
    // only for a while -- on green or grey it would read as healthy or broken instead of resting.
    benchText
      ? React.createElement('span', { key: 'bench', className: 'dcm-badge dcm-badge-warn', 'data-dsh-ui': 'marvis-cloud-bench-' + key }, benchText)
      : null,
    React.createElement('span', { key: 'health', className: 'dcm-caption dcm-muted' }, healthText),
  ]
  return React.createElement(
    'div',
    {
      key: account.openid,
      'data-dsh-ui': 'marvis-cloud-row-' + key,
      'data-active': account.active ? '1' : '0',
      'data-exhausted': out ? '1' : '0',
      className: (account.active ? 'dcm-pool-row dcm-cloud-row-on' : 'dcm-pool-row') + (canSwitch ? ' dcm-cloud-row-pick' : '') + (out ? ' dcm-cloud-row-out' : ''),
      // v1.24.32: clicking the row switches the account -- the name button already did it, but
      // an invisible affordance is why "每个账号点一下就能换" read as missing. Buttons inside the
      // row stop propagation by being checked here, not by trusting the DOM: a rename click must
      // not also switch accounts.
      onClick: function (event: unknown): void {
        if (!canSwitch) return
        const target = (event || {}) as { target?: { closest?: (selector: string) => unknown } }
        const closest = target.target && target.target.closest
        if (typeof closest === 'function' && closest.call(target.target, 'button')) return
        actions.onSelect(account.openid)
      },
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
      canSwitch
        ? React.createElement(
            'button',
            { key: 'use', type: 'button', className: 'dcm-button dcm-small dcm-primary', 'data-dsh-ui': 'marvis-cloud-use-' + key, title: pick(text, 'cloudSwitchTo'), onClick: () => actions.onSelect(account.openid) },
            pick(text, 'cloudSwitchTo'),
          )
        : null,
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
