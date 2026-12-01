/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Background renewal.
 *
 * Why this exists: renewal used to happen only when something else asked for it — a chat turn
 * (`CloudAdapter.ensureFreshCredentials`) or the console's "check login" button. An account the
 * user simply did not touch therefore drifted to its expiry while the console claimed "accounts
 * close to expiry renew automatically". That claim was false, and it mattered most for WeChat:
 * measured on this machine (2026-11-29), the QQ login endpoint grants a **60-day** lease while
 * the WeChat one grants **2 hours**. Two hours is shorter than a working session, so "renew when
 * you happen to make a request" is not renewal at all for a WeChat account.
 *
 * The loop is deliberately small and boring: every few minutes look at the vault, renew the
 * accounts whose lease is inside the refresh window, write each renewal back, and say nothing
 * when there is nothing to do. Failures are per-account and never escalate — one dead account
 * must not stop the others from renewing.
 *
 * It never runs in a bare test harness: see `START_CONDITION` in `index.ts`. A background timer
 * that touched the network during a unit-test run would be a foot-gun, so it is started only for
 * a plugin instance the Loader actually mounted.
 */
import { refreshToken, renewedExpiry, shouldRefresh } from './cloud-refresh.js'
import type { RefreshResult } from './cloud-refresh.js'
import { credentialsFromAccount, readCloudAccounts, updateAccountTokens } from './cloud-accounts.js'
import type { CloudAccountsOptions } from './cloud-accounts.js'
import type { CloudCredentials } from './cloud-credentials.js'

/** How often the loop looks for due accounts. Cheap: the vault read is local. */
export const RENEW_TICK_MS = 5 * 60 * 1000

/**
 * How long after start the first sweep runs. Long enough that a CLI process which loads the
 * plugin and exits never reaches it; short enough that a desktop session renews promptly.
 */
export const RENEW_FIRST_DELAY_MS = 15 * 1000

/**
 * Minimum gap between two renewal exchanges in the same sweep (v1.24.5).
 *
 * A sweep walks the whole vault, so a machine that has been asleep with eight WeChat accounts
 * (two-hour leases) wakes up with eight renewals due at once. Sending them back to back is a
 * burst: eight requests inside a second, from the machine whose request density is what the risk
 * layer counts — and it happens while the user is doing nothing, so the block is waiting for the
 * first real question.
 *
 * Three seconds is short enough that a sweep never outlives its tick and long enough that eight
 * accounts spread over a full minute of background traffic instead of one second.
 */
export const RENEW_SPACING_MS = 3 * 1000

export interface RenewerOptions extends CloudAccountsOptions {
  /** Injectable for tests: skips the real round-trip. */
  refresh?: (credentials: CloudCredentials) => Promise<RefreshResult>
  /** Observed per-account failures; production logs through the plugin context. */
  onError?: (err: unknown, openid: string) => void
  /** Observed successful renewals. */
  onRenewed?: (openid: string, result: RefreshResult) => void
  now?: () => number
  tickMs?: number
  firstDelayMs?: number
  /** Gap between two exchanges in one sweep; defaults to RENEW_SPACING_MS. */
  spacingMs?: number
  /** Injectable for tests, so spacing does not make the suite slow. */
  sleep?: (ms: number) => Promise<void>
}

/**
 * When an exchange did not extend the lease, remember it until a later retry is worth making.
 *
 * `shouldRefresh` is a pure function of the lease, so an account the endpoint declines to extend
 * stays "due" forever and the five-minute heartbeat re-asks every tick. Measured on a 60-day QQ
 * lease over a 61-day sweep: 8643 refresh calls, 24 of them on the last day alone, every one of
 * them returning the same `expires_in: 7200`. The account was never in danger; the loop was
 * just hammering an endpoint that had nothing to give.
 *
 * A cooldown, not a permanent skip: a token that really was revoked still gets retried, just at
 * a rate derived from the lease it holds (a tenth of what is left, between an hour and a day).
 */
const retryAfter = new Map<string, number>()

/** Drop the cooldown for one account (or all). Exported for tests and for a manual retry. */
export function forgetRenewalCooldown(openid?: string): void {
  if (typeof openid === 'string') retryAfter.delete(openid)
  else retryAfter.clear()
}

/** How long to wait before re-asking an account whose lease did not grow. */
export function renewalCooldownMs(remainingSeconds: number): number {
  const hour = 60 * 60 * 1000
  const day = 24 * hour
  const tenth = Number.isFinite(remainingSeconds) && remainingSeconds > 0 ? (remainingSeconds * 1000) / 10 : hour
  return Math.min(day, Math.max(hour, Math.round(tenth)))
}

export interface RenewalSweep {
  /** Accounts whose lease was inside the window and were attempted. */
  attempted: string[]
  renewed: string[]
  failed: string[]
  /** Accounts that did not need renewal this time. */
  skipped: number
}

/**
 * Renew every account that is inside its refresh window. Never throws: a broken vault yields an
 * empty sweep, and a rejected account is reported through `failed`.
 */
export async function renewDueAccounts(options: RenewerOptions = {}): Promise<RenewalSweep> {
  const sweep: RenewalSweep = { attempted: [], renewed: [], failed: [], skipped: 0 }
  const doRefresh = options.refresh ?? ((credentials: CloudCredentials) => refreshToken(credentials))
  const now = options.now ?? Date.now

  let state: ReturnType<typeof readCloudAccounts>
  try {
    state = readCloudAccounts(options)
  } catch {
    // A corrupt vault is reported by the console and by diagnostics; the loop just idles.
    return sweep
  }

  const nowMs = now()
  const nowSeconds = Math.floor(nowMs / 1000)
  const spacingMs = Math.max(0, options.spacingMs ?? RENEW_SPACING_MS)
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  // Counts exchanges, not accounts: an account that needs nothing must not consume a gap.
  let exchanges = 0
  for (const record of state.accounts) {
    const credentials = credentialsFromAccount(record)
    const coolUntil = retryAfter.get(record.openid)
    if (coolUntil !== undefined && nowMs < coolUntil) {
      // Tried recently and the endpoint granted nothing: asking again five minutes later only
      // produces the same answer. See `renewalCooldownMs`.
      sweep.skipped += 1
      continue
    }
    if (!shouldRefresh(credentials, nowSeconds)) {
      retryAfter.delete(record.openid)
      sweep.skipped += 1
      continue
    }
    // v1.24.5: everything below is one request; give the previous one room. Placed after the
    // "does it need renewal" decision so a vault of healthy accounts never waits at all.
    if (exchanges > 0 && spacingMs > 0) await sleep(spacingMs)
    exchanges += 1
    sweep.attempted.push(record.openid)
    try {
      const result = await doRefresh(credentials)
      if (!result.ok) {
        sweep.failed.push(record.openid)
        continue
      }
      // Renewal may only ever EXTEND a lease. The endpoint answers every refresh with the same
      // `expires_in` it answers a login (7200 s), while a QQ login is really good for 60 days —
      // writing `now + 7200` over a 60-day lease is what made a healthy account show up as
      // "expires in two hours" right after a successful renewal.
      const expiresAt = renewedExpiry(credentials.expiresAt, result.expiresInSeconds, now())
      // The lease start only moves when the server actually granted a later expiry. When the
      // reply is the usual two hours but the account already holds sixty days, the lease we
      // keep started when it started — moving the marker would make the next `shouldRefresh`
      // measure the *new* expiry against a *newer* start and shorten the window every time.
      const leaseStart = expiresAt > credentials.expiresAt ? now() : credentials.savedAt
      if (expiresAt > credentials.expiresAt) retryAfter.delete(record.openid)
      else retryAfter.set(record.openid, nowMs + renewalCooldownMs(expiresAt - nowSeconds))
      updateAccountTokens(
        record.openid,
        // v1.20: `savedAt` is the START of the lease, not "when we last touched it". Writing
        // now() here made `shouldRefresh` recompute a shorter lifetime on every renewal, so a
        // 60-day lease decayed 30 → 15 → 7.5 days until the 2-hour floor took over.
        { accessToken: result.accessToken || credentials.accessToken, expiresAt, savedAt: leaseStart },
        options,
      )
      sweep.renewed.push(record.openid)
      options.onRenewed?.(record.openid, result)
    } catch (err) {
      // One account's refusal says nothing about the others, and the lease is advisory: the
      // next chat turn may still work. Report and move on.
      sweep.failed.push(record.openid)
      options.onError?.(err, record.openid)
    }
  }
  return sweep
}

/** A sweep body wrapped so that overlapping calls are dropped rather than queued. */
export interface SweepRunner {
  /** True when this call actually started a sweep; false when one was already in flight. */
  (): boolean
  /** True while a sweep is running. Exposed for the loop and for tests. */
  busy: () => boolean
}

/**
 * Single-flight wrapper around one renewal sweep.
 *
 * v1.24.18: the interval below had no re-entrancy guard. A sweep is up to eight accounts with a
 * 3 s gap plus a network round trip each — long enough that a stalled endpoint, or a machine that
 * slept and resumed with a backlog, starts the next tick while the previous sweep is still
 * walking the same vault. Both then refresh the same accounts, doubling traffic on the login
 * endpoint for a user action nobody triggered.
 *
 * A dropped tick is the right failure mode here: the next one is only five minutes away, and the
 * sweep it would have joined is already doing the same work.
 */
export function createSweepRunner(sweep: () => Promise<unknown>): SweepRunner {
  let running = false
  const run = ((): boolean => {
    if (running) return false
    running = true
    void Promise.resolve()
      .then(sweep)
      .catch(() => {
        /* renewDueAccounts contains its own failures */
      })
      .finally(() => {
        running = false
      })
    return true
  }) as SweepRunner
  run.busy = () => running
  return run
}

/**
 * Start the loop. Returns a stop function; calling it twice is a no-op.
 *
 * Timers are `unref()`ed so an embedded host that shuts down does not wait for them.
 */
export function startRenewalLoop(options: RenewerOptions = {}): () => void {
  const tickMs = Math.max(30 * 1000, options.tickMs ?? RENEW_TICK_MS)
  const firstDelayMs = Math.max(0, options.firstDelayMs ?? RENEW_FIRST_DELAY_MS)
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const sweep = createSweepRunner(() => renewDueAccounts(options))
  const run = () => {
    if (stopped) return
    sweep()
  }

  timer = setTimeout(() => {
    run()
    if (stopped) return
    timer = setInterval(run, tickMs)
    ;(timer as unknown as { unref?: () => void }).unref?.()
  }, firstDelayMs)
  ;(timer as unknown as { unref?: () => void }).unref?.()

  return () => {
    if (stopped) return
    stopped = true
    if (timer) clearTimeout(timer as unknown as ReturnType<typeof setTimeout>)
    timer = null
  }
}
