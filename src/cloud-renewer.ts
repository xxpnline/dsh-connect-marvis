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

  const nowSeconds = Math.floor(now() / 1000)
  for (const record of state.accounts) {
    const credentials = credentialsFromAccount(record)
    if (!shouldRefresh(credentials, nowSeconds)) {
      sweep.skipped += 1
      continue
    }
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

  const run = () => {
    if (stopped) return
    void renewDueAccounts(options).catch(() => {
      /* renewDueAccounts already contains its own failures */
    })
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
