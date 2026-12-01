/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * `/marvis/cloud-*` — the cloud account vault over loopback HTTP (v0.8).
 *
 * Split out of `web-routes.ts` for the same reason the summary handlers were: the file had
 * grown past the 500-line structure limit, and these routes share nothing with the gateway
 * account pool except the response envelope.
 *
 * Rules inherited and not negotiable:
 *   1. Loopback only — enforced by the caller (`guard`) before this module runs.
 *   2. No credential echo — `maskAccount()` is the only projection; a token never leaves.
 *   3. A bad request shape is a 400, and a spent login code is a domain failure, not a crash.
 */
import { CODES, MarvisError } from './errors.js'
import {
  authorizeUrl,
  credentialsFromAccount,
  exchangeCallback,
  importLiveAccount,
  listAccounts,
  readCloudAccounts,
  removeAccount,
  renameAccount,
  selectAccount,
  tailOf,
  updateAccountTokens,
  upsertAccount,
  type CloudAccountsOptions,
} from './cloud-accounts.js'
import { checkLogin, refreshToken, renewedExpiry as renewedExpiryOf, shouldRefresh } from './cloud-refresh.js'
import { readCloudPool } from './cloud-pool.js'
import { policyPath, readPolicy } from './pool.js'
import {
  closeQrSession,
  markQrSessionDone,
  qrSessionGuid,
  readQrSession,
  startQrSession,
  type QrSessionOptions,
  type QrSessionView,
} from './qr-login.js'
import type { CloudWalletReport } from './cloud-wallet.js'
import { safeMessage } from './web-routes-util.js'

const MAX_BODY = 16 * 1024

export interface CloudRouteContext extends CloudAccountsOptions {
  /** Injected in tests so the exchange never touches the network. */
  fetchImpl?: typeof fetch
  random?: () => number
  /** Browser override for the QR round; tests point this at a stub or `null`. */
  qr?: QrSessionOptions
  /** Gap between two accounts in a "check login status" sweep; defaults to CLOUD_CHECK_SPACING_MS. */
  checkSpacingMs?: number
  /** Injectable for tests, so spacing does not make the suite slow. */
  sleep?: (ms: number) => Promise<void>
}

interface ReqLike {
  on(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'end', listener: () => void): unknown
  on(event: 'error', listener: (error: unknown) => void): unknown
}

function readJsonBody(req: ReqLike): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (error: MarvisError | null, value?: Record<string, unknown>): void => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(value ?? {})
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        finish(new MarvisError(CODES.CONFIG, { detail: 'request body is too large' }))
        return
      }
      chunks.push(chunk)
    })
    req.on('error', (error) => finish(new MarvisError(CODES.CONFIG, { detail: safeMessage(error) })))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        finish(null, {})
        return
      }
      try {
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          finish(new MarvisError(CODES.CONFIG, { detail: 'the body must be a JSON object' }))
          return
        }
        finish(null, parsed as Record<string, unknown>)
      } catch {
        finish(new MarvisError(CODES.CONFIG, { detail: 'the body is not valid JSON' }))
      }
    })
  })
}

function requireString(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !value.trim()) {
    throw new MarvisError(CODES.CONFIG, { detail: `\`${key}\` is required` })
  }
  return value.trim()
}

/**
 * The bench table, shaped for the console's "paused" badge.
 *
 * Deliberately boring: only the accounts that are actually out of rotation right now, with the
 * instant they come back. The full table also stores the provider code that caused each bench,
 * but the row already shows the account's login type and expiry, and a third badge would be
 * noise. The code is visible in the activity log's `switch` rows.
 */
/**
 * One wallet sweep per scope at a time. Returns the shared promise while one is in flight.
 *
 * Deliberately does NOT cache the finished report: `?force=1` means "ask again", and answering
 * a request with a result computed before it arrived is the bug this replaces.
 */
export function cloudWalletOnce(
  key: string,
  run: () => Promise<CloudWalletReport>,
): Promise<CloudWalletReport> {
  const existing = walletInflight.get(key)
  if (existing) return existing
  const task = run().finally(() => {
    if (walletInflight.get(key) === task) walletInflight.delete(key)
  })
  walletInflight.set(key, task)
  return task
}

export function cloudPoolPayload(context: CloudRouteContext = {}): {
  ok: true
  checkedAt: number
  benched: Array<{ openid: string; until: number; reason: string }>
  /**
   * The switch policy, carried here instead of on its own route.
   *
   * v1.22: the console needs to render the auto-switch toggle next to the accounts it affects.
   * `/marvis/pool` already returns the policy, but that route belongs to the local gateway's
   * account pool and is not one of the nine dashboard reads — adding a tenth polling read for
   * four booleans would cost every console load a round trip. The cloud page already fetches
   * this endpoint for the bench table, so the policy rides along for free.
   *
   * Values only: `readPolicy()` adds an absolute `file` path that the browser has no use for.
   */
  policy: Record<string, unknown>
  policyFile: string
} {
  const now = Date.now()
  const pool = readCloudPool({ home: context.home, env: context.env, now: () => now })
  const { file, ...policy } = readPolicy({ home: context.home, env: context.env })
  const fallback = policyPath(context.home, context.env)
  return {
    ok: true,
    checkedAt: now,
    benched: Object.entries(pool.benched).map(([openid, bench]) => ({ openid, until: bench.until, reason: bench.reason })),
    policy,
    policyFile: String(typeof file === 'string' && file ? file : fallback).split(/[\\/]/).pop() || 'pool-policy.json',
  }
}

export function cloudAccountsPayload(context: CloudRouteContext = {}) {
  const { active, accounts } = listAccounts(context)
  return {
    ok: true,
    active,
    accounts,
    count: accounts.length,
    /** Where an imported account comes from; the client renders it verbatim. */
    loginHint: 'close the Marvis client before importing: it keeps the cookie database open',
  }
}

export function cloudAuthorizePayload(context: CloudRouteContext = {}, loginType = 'QC') {
  const random = context.random ?? Math.random
  const state = `${Date.now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`
  const type = loginType === 'WX' ? 'WX' : 'QC'
  return { ok: true, loginType: type, state, url: authorizeUrl(type, state) }
}

/**
 * Open the in-console sign-in round: a headless browser paints the vendor's QR, and once the
 * phone approves we come back with the callback address instead of asking the user to paste it.
 *
 * The browser is a heavy, failure-prone dependency, so every failure is a `reason` on the
 * returned view rather than a thrown error — the console keeps the paste path next to it.
 */
/**
 * The reason the console prints under a failed round. `safeMessage()` keeps a 200-character
 * budget, and the shipped text for a coded error is already longer than that, so the one part
 * that says what actually went wrong (the detail) would be cut off. Quote the detail first.
 */
function reasonText(err: unknown): string {
  if (err instanceof MarvisError && err.detail) return `${err.code}: ${safeMessage(err.detail)}`
  return safeMessage(err)
}

export async function cloudQrStartPayload(
  context: CloudRouteContext = {},
  loginType?: string,
): Promise<{ ok: true; session: QrSessionView }> {
  // An unknown or missing provider must not reach `startQrSession`: that function validates its
  // own argument, but only after this one has defaulted it, and defaulting it here is what made
  // the env-independence probe launch a real browser on every gate run (it calls every export
  // with no arguments) and record "never settles" whenever Chrome was slow to paint.
  if (loginType !== 'QC' && loginType !== 'WX') {
    return {
      ok: true,
      session: {
        id: '',
        loginType: 'QC',
        phase: 'failed',
        qr: '',
        callback: '',
        reason: 'loginType must be QC or WX',
        remainingMs: 0,
      },
    }
  }
  const type = loginType
  try {
    const session = await startQrSession(type, context.qr ?? {})
    return { ok: true, session }
  } catch (err) {
    return {
      ok: true,
      session: {
        id: '',
        loginType: type,
        phase: 'failed',
        qr: '',
        callback: '',
        reason: reasonText(err),
        remainingMs: 0,
      },
    }
  }
}

/** Poll one round; `id` is required because a stale tab must not read someone else's round. */
export function cloudQrPollPayload(id: string): { ok: true; session: QrSessionView | null } {
  return { ok: true, session: readQrSession(id) }
}

export interface CloudActionResult {
  [key: string]: unknown
}

/**
 * How one vault entry looks to the SERVER, not to the clock.
 *
 * `expired` in the list projection is arithmetic on `expiresAt`, and that is not the same
 * question: on 2026-11-27 this machine held a record whose `expiresAt` was three days in the
 * future and whose session the server had already dropped (`-101 redis: nil`). Only the
 * server can answer "is this login alive", so the console asks it explicitly.
 */
export interface CloudHealthReport {
  openid: string
  tail: string
  state: 'live' | 'renewed' | 'expired' | 'unknown'
  /** Seconds the session has left, as the server reported them (0 when it did not say). */
  expiresInSeconds: number
  /** The server's own reason when `state` is `expired`/`unknown`. */
  reason: string
}

/**
 * Probe every account (or just one) and renew the ones whose lease is running out.
 *
 * Why renew here rather than on every chat call: renewal is per account, so an account the
 * user has not talked to for a month is exactly the one that dies, and it dies silently while
 * the vault still shows a future `expiresAt`. Probing from the console is a cheap, explicit
 * "keep these logins alive" step that never touches the account currently being used.
 */
/**
 * Minimum gap between two accounts in one "check login status" sweep (v1.24.6).
 *
 * The button is a user action and its natural implementation — walk the vault, probe each account,
 * renew the ones inside the window — is up to sixteen exchanges back to back for eight accounts.
 * That is the same density shape the risk classifier reacts to, fired on purpose, right before the
 * user asks a real question. One and a half seconds between accounts keeps a full sweep under
 * fifteen seconds (a click the user will tolerate) while never looking like machine traffic.
 */
export const CLOUD_CHECK_SPACING_MS = 1500

/**
 * Concurrent wallet sweeps are the same sweep, not two (v1.24.16).
 *
 * `?force=1` deliberately bypasses the 60s cache so the panel's refresh button shows a number
 * that is actually new. It does not follow that a second click should start a second walk of the
 * vault: the first one is already in flight, and both open `WALLET_CONCURRENCY` sockets against
 * the same endpoint from the same machine. The panel also polls, so a double-click on a slow
 * link routinely produced two overlapping sweeps.
 *
 * Keyed by scope for the same reason as `runCloudCheck`: a future per-account wallet read asks a
 * different question and must not be answered with a whole-vault result.
 */
const walletInflight = new Map<string, Promise<CloudWalletReport>>()

/** Test seam: forget in-flight sweeps between cases. */
export function resetCloudWalletInflight(): void {
  walletInflight.clear()
}

/**
 * In-flight sweeps, keyed by scope (v1.24.12).
 *
 * R14 spaced the probes inside one sweep; nothing stopped two sweeps from running at once. The
 * button is not disabled while its request is open, and the route accepts any number of POSTs,
 * so an impatient second click interleaved a second eight-account pass. Each pass spaces its own
 * counter, so the endpoint saw roughly double the density the gate was tuned for — on the same
 * host whose request density is what the risk layer counts.
 *
 * Same shape as the wallet single-flight in `web-routes-summary.ts`: concurrent calls with the
 * same key await one promise, and the entry is dropped as soon as it settles. A finished sweep is
 * never reused, because the button's question is "is it alive right now".
 */
const checkInflight = new Map<string, Promise<{ ok: true; checked: CloudHealthReport[] }>>()

/** Test-only handle so one suite's leftovers cannot answer another's call. */
export function resetCloudCheckInflight(): void {
  checkInflight.clear()
}

export async function cloudCheckPayload(
  context: CloudRouteContext = {},
  openid?: string,
): Promise<{ ok: true; checked: CloudHealthReport[] }> {
  // The scope is part of the key: a single-account check asks a different question than the
  // whole-vault sweep, and answering it with the sweep's result would report accounts the user
  // did not ask about. An explicit openid also lets the same account be re-checked while a full
  // sweep is still running.
  const key = openid ? `one:${openid}` : 'all'
  const pending = checkInflight.get(key)
  if (pending !== undefined) return pending
  const task = runCloudCheck(context, openid).finally(() => {
    if (checkInflight.get(key) === task) checkInflight.delete(key)
  })
  checkInflight.set(key, task)
  return task
}

async function runCloudCheck(
  context: CloudRouteContext = {},
  openid?: string,
): Promise<{ ok: true; checked: CloudHealthReport[] }> {
  const state = readCloudAccounts(context)
  const targets = openid ? state.accounts.filter((item) => item.openid === openid) : state.accounts
  if (openid && targets.length === 0) {
    throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` })
  }
  const nowMs = (context.now ?? Date.now)()
  const nowSeconds = Math.floor(nowMs / 1000)
  const checked: CloudHealthReport[] = []
  const spacingMs = Math.max(0, context.checkSpacingMs ?? CLOUD_CHECK_SPACING_MS)
  const sleep = context.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  // v1.24.6: the gap goes between ACCOUNTS, not between exchanges. A renewal belongs to the probe
  // that found it due; splitting that pair would leave the vault describing a half-finished check.
  let probed = 0
  for (const record of targets) {
    if (probed > 0 && spacingMs > 0) await sleep(spacingMs)
    probed += 1
    const base = { openid: record.openid, tail: tailOf(record.openid) }
    const credentials = credentialsFromAccount(record)
    let probe
    try {
      probe = await checkLogin(credentials, { fetchImpl: context.fetchImpl })
    } catch (err) {
      checked.push({ ...base, state: 'unknown', expiresInSeconds: 0, reason: safeMessage(err) })
      continue
    }
    if (!probe.ok) {
      checked.push({ ...base, state: 'expired', expiresInSeconds: 0, reason: probe.reason })
      continue
    }
    // The probe itself does not extend the lease; only a refresh does. Trust the server's clock
    // for the expiry, but keep the record's own `savedAt`: that field is the START of the lease,
    // and `shouldRefresh` derives the lease length from `expiresAt - savedAt`. Overwriting it
    // with "now" collapses the lease to whatever is left and the threshold can never fire again
    // (measured: a 30-day lease with one day left read as a one-day lease, so no renewal).
    // The probe answers `expires_in` too, but that number is NOT the lease: the endpoint
    // replies 7200 to every call regardless of what was granted (measured 2026-11-29: a QQ
    // login with 60 days left reports 7200 here). Trusting it would rewrite a two-month lease
    // as two hours and then "renew" an account that needed nothing. The probe's job is only
    // "is this session alive"; the vault keeps the lease it was given.
    const observed = credentials
    if (!shouldRefresh(observed, nowSeconds)) {
      checked.push({ ...base, state: 'live', expiresInSeconds: probe.expiresInSeconds, reason: '' })
      continue
    }
    try {
      const renewed = await refreshToken(observed, { fetchImpl: context.fetchImpl })
      const renewedExpiry = renewedExpiryOf(observed.expiresAt, renewed.expiresInSeconds, nowMs)
      // The same rule the heartbeat and the adapter follow: `savedAt` moves only when the lease
      // itself grew. Writing now() on every probe made `shouldRefresh` recompute the lifetime
      // from "time since I last clicked", so one click on a 30-day-remaining QQ account turned a
      // 60-day lease into 30, the next into 15, and so on until the 2-hour floor took over
      // (measured with a 61-day sweep: 8643 refreshes and a lease of 0.08 days).
      const leaseStart = renewedExpiry > observed.expiresAt ? nowMs : observed.savedAt
      updateAccountTokens(
        record.openid,
        { accessToken: renewed.accessToken || observed.accessToken, expiresAt: renewedExpiry, savedAt: leaseStart },
        context,
      )
      checked.push({
        ...base,
        state: 'renewed',
        expiresInSeconds: renewed.expiresInSeconds > 0 ? renewed.expiresInSeconds : probe.expiresInSeconds,
        reason: '',
      })
    } catch (err) {
      // The session is alive; only the renewal failed. Say so rather than calling it dead.
      checked.push({
        ...base,
        state: 'live',
        expiresInSeconds: probe.expiresInSeconds,
        reason: `renewal failed: ${safeMessage(err)}`,
      })
    }
  }
  return { ok: true, checked }
}

/**
 * One POST action. Returns the payload the route envelope will send; throws `MarvisError`
 * for anything the user can fix (unknown account, spent code, empty name).
 */
export async function runCloudAction(
  id: string,
  req: ReqLike,
  context: CloudRouteContext = {},
): Promise<CloudActionResult> {
  const body = id === 'cloud-import' ? {} : await readJsonBody(req)
  if (id === 'cloud-import') {
    const imported = importLiveAccount(context)
    return { imported, ...cloudAccountsPayload(context) }
  }
  if (id === 'cloud-check') {
    const openid = typeof body.openid === 'string' && body.openid.trim() ? body.openid.trim() : undefined
    return { ...(await cloudCheckPayload(context, openid)), ...cloudAccountsPayload(context) }
  }
  if (id === 'cloud-select') {
    const openid = requireString(body, 'openid')
    selectAccount(openid, context)
    return cloudAccountsPayload(context)
  }
  if (id === 'cloud-remove') {
    const openid = requireString(body, 'openid')
    removeAccount(openid, context)
    return cloudAccountsPayload(context)
  }
  if (id === 'cloud-rename') {
    const openid = requireString(body, 'openid')
    const label = requireString(body, 'label')
    renameAccount(openid, label, context)
    return cloudAccountsPayload(context)
  }
  if (id === 'cloud-qr-start') {
    const loginType = typeof body.loginType === 'string' ? body.loginType : 'QC'
    return await cloudQrStartPayload(context, loginType)
  }
  if (id === 'cloud-qr-poll') {
    const sessionId = requireString(body, 'sessionId')
    return cloudQrPollPayload(sessionId)
  }
  if (id === 'cloud-qr-cancel') {
    const sessionId = requireString(body, 'sessionId')
    closeQrSession(sessionId)
    return { ok: true, cancelled: true }
  }
  if (id === 'cloud-login') {
    // Two shapes: a pasted callback (no round), or the callback a QR round just produced. The
    // round knows the device guid the authorisation was opened with, and the endpoint files the
    // session under it, so the exchange has to quote that exact value.
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
    const session = sessionId ? readQrSession(sessionId) : null
    const callback = typeof body.callback === 'string' && body.callback.trim() ? body.callback.trim() : session?.callback ?? ''
    if (!callback) throw new MarvisError(CODES.CONFIG, { detail: '`callback` is required' })
    const loginType = typeof body.loginType === 'string' ? body.loginType : session?.loginType ?? 'QC'
    const record = await exchangeCallback({
      callback,
      loginType,
      state: typeof body.state === 'string' ? body.state : '',
      guid: sessionId ? qrSessionGuid(sessionId) : typeof body.guid === 'string' ? body.guid : '',
      fetchImpl: context.fetchImpl,
    })
    const nowMs = (context.now ?? Date.now)()
    const saved = { ...record, savedAt: nowMs }
    const state = upsertAccount(saved, context)
    selectAccount(saved.openid, context)
    if (sessionId) markQrSessionDone(sessionId)
    return {
      ...cloudAccountsPayload(context),
      active: state.active,
      account:
        listAccounts({ ...context, now: () => nowMs }).accounts.find((item) => item.openid === saved.openid) ?? null,
    }
  }
  throw new MarvisError(CODES.CONFIG, { detail: `unknown cloud action: ${id}` })
}
