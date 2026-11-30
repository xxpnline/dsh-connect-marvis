/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Which pool account belongs to the Marvis instance already signed in on this machine?
 *
 * The gateway token is discoverable (cache / CDP / env) but the *identity* (nickname, openid)
 * only exists inside the Marvis renderer, so both halves are needed: the token tells us the
 * endpoint is reachable, the identity tells us whose account it is.
 *
 * Split out of `web-routes-actions.ts` in v1.6.0 — not because the logic changed (it did not,
 * line for line) but because that file was one action away from the 500-line structure gate and
 * the next action added there would have been blocked for the wrong reason. The old module
 * re-exports from here, so every existing importer and its tests keep working unchanged.
 */
import { readIdentity } from './identity.js'
import { resolveToken } from './tokens.js'
import type { AccountStore } from './accounts.js'

/** Narrow surfaces for the two injected discovery probes used by `detectMachineAccount`. */
export interface DetectIdentity {
  nickname?: unknown
  openidMasked?: unknown
  [key: string]: unknown
}
export interface WhoResult {
  available?: boolean
  reason?: unknown
  identity?: DetectIdentity | null
  [key: string]: unknown
}
export interface DetectResolveResult {
  token?: string
  port?: number | string
  host?: string
  [key: string]: unknown
}
export type WhoProbe = (input: Record<string, unknown>) => Promise<WhoResult>
export type DetectResolve = (input: { home?: string; env?: NodeJS.ProcessEnv; purpose?: string }) => Promise<DetectResolveResult | null | undefined>

export interface DetectOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  store: AccountStore
  resolve?: DetectResolve
  identity?: WhoProbe
}

/** Fixed projection returned by every machine-account detection branch. */
export interface DetectResult {
  found: boolean
  created?: boolean
  label?: string
  accountId?: string
  identity?: unknown
  reason: string
}

/**
 * Find the account that corresponds to the Marvis instance logged in on this machine.
 *
 * The gateway token is discoverable (cache / CDP / env) but the *identity* (nickname, openid)
 * only exists inside the Marvis renderer, so both halves are needed: the token tells us the
 * endpoint is reachable, the identity tells us whose account it is. When the pool has no row
 * for that token we create one — labelled by the nickname — instead of silently pretending
 * the user has no accounts.
 *
 * @param options
 */
export async function detectMachineAccount({ home, env = process.env, store, resolve = resolveToken as unknown as DetectResolve, identity: readWho = readIdentity as unknown as WhoProbe }: DetectOptions = {} as DetectOptions): Promise<DetectResult> {
  let token: string | null = null
  let port = 10123
  let host = '127.0.0.1'
  let reason = 'not found'
  try {
    const resolved = await resolve({ home, env, purpose: 'redetect' })
    token = resolved?.token ?? null
    port = Number(resolved?.port) || port
    host = resolved?.host ?? host
  } catch (error) {
    reason = (error as { code?: string } | null | undefined)?.code ?? 'MARVIS_UNREACHABLE'
  }
  const identity = await readWho({}).catch((): WhoResult => ({ available: false, reason: 'cdp_unreachable' }))
  const who = identity?.identity?.nickname || identity?.identity?.openidMasked || null
  if (!token) {
    return { found: false, created: false, reason, identity: identity?.identity ?? null }
  }
  const existing = store.list({ mask: false }).find((account) => account.token === token)
  if (existing) {
    return {
      found: true,
      created: false,
      label: existing.label,
      accountId: existing.id,
      identity: identity?.identity ?? null,
      reason: 'already in pool',
    }
  }
  const label = who ? `本机登录 · ${who}` : `本机登录 · ${String(host)}:${port}`
  const created = await store.add({ label, host, port, token, tokenSource: 'detected' })
  return {
    found: true,
    created: true,
    label: created.label,
    accountId: created.id,
    identity: identity?.identity ?? null,
    reason: 'created from the machine login',
  }
}
