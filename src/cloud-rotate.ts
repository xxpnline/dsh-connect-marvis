/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The rotation decision, on its own (v1.24.9).
 *
 * This used to live inline inside `index.ts`'s `rotate` closure, where it could not be tested
 * without mounting the whole plugin. Pulling it out is what made R20 visible: the closure
 * benched the refused account and then called `selectAccount(next.openid)`, rewriting the
 * vault's `active` — that is, turning a fallback for THIS turn into the default for every
 * future turn.
 *
 * Two things a rotation is allowed to change:
 *   - the bench table (`cloud-pool.json`), so the refused account rests;
 *   - the account THIS turn continues on (`CallContext.override`, handled by the adapter).
 *
 * One thing it is not: the stored selection. A user picks an account; a 429 does not get to
 * overrule them.
 */
import { credentialsFromAccount } from './cloud-accounts.js'
import type { CloudAccountsOptions } from './cloud-accounts.js'
import { readPolicy } from './pool.js'
import { benchCloudAccount, cloudBenchMsFor, cloudSwitchableOn, pickCloudAccount } from './cloud-pool.js'
import type { CloudCredentials } from './cloud-credentials.js'

/** Why a rotation stopped, for the caller's log line and for tests. */
export type RotateReason = 'disabled' | 'not-switchable' | 'exhausted' | 'picked'

export interface RotatePlan {
  ok: boolean
  next: CloudCredentials | null
  reason: RotateReason
  /** The account that was benched, when one was. */
  benched: string | null
}

export interface RotateInput {
  /** The credentials the failed request used. */
  credentials: CloudCredentials
  /** The provider code that refused it. */
  code: string
  /**
   * Openids this call has already tried, including the one that just failed.
   *
   * `readonly` because the adapter hands over its own accumulated list; accepting a mutable array
   * would invite this module to push onto another caller's state.
   */
  tried: readonly string[]
  options?: CloudAccountsOptions
  /**
   * The plugin config flag. `autoSwitch: false` in config is a hard off, and it wins over the
   * console toggle because the adapter's own `poolPolicy()` merge already treats config as a
   * ceiling — two places disagreeing about "off" is how a switch that looks off keeps working.
   */
  enabled?: boolean
}

/**
 * Decide where (if anywhere) this call continues. Never throws on an operational problem: an
 * unreadable policy, an unwritable bench or a read-only vault degrade to "no rotation" because a
 * lost fallback is a lost convenience, while a thrown rotate is a lost turn.
 */
export function planRotation(input: RotateInput): RotatePlan {
  const { credentials, code, tried } = input
  const options = input.options ?? {}
  if (input.enabled === false) return { ok: false, next: null, reason: 'disabled', benched: null }

  let policy
  try {
    policy = readPolicy(options)
  } catch {
    // An unreadable policy file must not block a turn. Without it we cannot know whether this
    // refusal is switchable, so the safe answer is "no".
    return { ok: false, next: null, reason: 'not-switchable', benched: null }
  }

  // The console toggle and the per-code toggles are different questions: "is rotation allowed at
  // all" versus "is this refusal a reason to rotate". They get different reasons so the console
  // can say which one the user turned off.
  if (policy.autoSwitch === false) return { ok: false, next: null, reason: 'disabled', benched: null }
  if (!cloudSwitchableOn(code, policy)) return { ok: false, next: null, reason: 'not-switchable', benched: null }

  // v1.16: the bench is what rests the account. It is NOT what decides the next turn's account.
  try {
    benchCloudAccount(credentials.openid, cloudBenchMsFor(code, policy), code, options)
  } catch {
    /* an unwritable bench is an optimisation loss, not a failed turn */
  }

  const next = pickCloudAccount({ ...options, exclude: tried })
  if (!next) return { ok: false, next: null, reason: 'exhausted', benched: credentials.openid }

  return { ok: true, next: credentialsFromAccount(next), reason: 'picked', benched: credentials.openid }
}
