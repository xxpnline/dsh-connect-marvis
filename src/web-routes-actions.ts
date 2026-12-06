/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Mutating `/marvis` actions for the settings console.
 *
 * This module is the HTTP shell: who may call (loopback), with which verb (POST), with what
 * shape of body (capped, defensively parsed), and with which status code. What each action
 * *does* lives in `account-actions.js` since v1.7.0 — the fifteen-branch switch had reached
 * 405 lines in a file capped at 500, so every new action was competing for room with the
 * dispatch table. The split is by responsibility, not by endpoint: the status policy below
 * stays here so it is applied in exactly one place.
 *
 * Two rules are inherited from the read routes and are not negotiable:
 *
 *   1. **Loopback only** — `isLoopback(req)` runs before every action. A non-loopback peer
 *      gets 403 and the action never touches the store.
 *   2. **No credential echo** — every account projection goes through `maskAccount()`, and
 *      error text goes through `safeMessage()` plus the canonical code table. A token never
 *      leaves this module in plaintext, on success or failure.
 *
 * POST bodies are read with a hard size cap and parsed defensively: a malformed body is a
 * 400, never a 500.
 *
 * ── HTTP status policy (locked by T33/T34/T39/T40) ──────────────────────────────────
 *  200  success, AND domain failures (AUTH / NO_ACCOUNT / AGENT_NOT_READY / QUOTA / ...).
 *  400  the request shape is wrong (missing `ref`, bad JSON) → CODES.CONFIG.
 *  403  the peer is not loopback (checked before anything else, including the method).
 *  404  an unknown action id.
 *  405  wrong method: actions are POST-only.
 *  500  ONLY for a non-MarvisError exception (unexpected bug).
 */
import { AccountStore } from './accounts.js'
import { ACTION_HANDLERS, failure, maskAccount, type ActionContext, type ActionEnv, type ProbeWallet } from './account-actions.js'
import { checkHealth } from './gateway.js'
import { CODES, MarvisError } from './errors.js'
import { getWallet } from './wallet.js'
import { isLoopback, sendJson } from './web-routes-util.js'

/**
 * Minimal structural shape of the HTTP request used here (`on`/`method`). Local so the module
 * keeps exactly the source's import set — no runtime-visible import is added by the migration.
 */
interface ReqLike {
  method?: unknown
  on(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'end', listener: () => void): unknown
  on(event: 'error', listener: (error: unknown) => void): unknown
}

/**
 * Kept as a re-export so `web-routes-actions` stays the single import surface for the route
 * module and its tests. The implementation moved to `account-detect.js` in v1.6.0.
 */
import { detectMachineAccount } from './account-detect.js'
export { detectMachineAccount }
export type { DetectIdentity, DetectOptions, DetectResolve, DetectResolveResult, DetectResult, WhoProbe, WhoResult } from './account-detect.js'

/** 256 KiB is far more than any of our bodies need; a bigger one is a bug, not a use case. */
const MAX_BODY = 256 * 1024

/** @param req */
export function readBody(req: ReqLike): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    let settled = false
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY) {
        fail(new MarvisError(CODES.CONFIG, { detail: 'body too large' }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) return resolve({})
      try {
        const parsed: unknown = JSON.parse(text)
        resolve(parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {})
      } catch {
        reject(new MarvisError(CODES.CONFIG, { detail: 'body is not valid JSON' }))
      }
    })
    req.on('error', fail)
  })
}

type AccountStoreCtor = new (first: { home?: string }, second?: { env?: NodeJS.ProcessEnv }) => AccountStore

/**
 * @param o context built by the route module
 * @param action
 * @param req
 * @param res
 */
export async function runAction(o: ActionContext, action: string, req: ReqLike, res: unknown) {
  try {
    if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
    if (String(req?.method ?? 'GET').toUpperCase() !== 'POST') {
      return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, { Allow: 'POST' })
    }
    const handler = ACTION_HANDLERS[action]
    if (!handler) return sendJson(res, 404, { ok: false, error: 'unknown_action', action })

    const body = await readBody(req)
    const store = o.deps.accountStore ?? new (AccountStore as unknown as AccountStoreCtor)({ home: o.home }, { env: o.env })
    const env: ActionEnv = {
      action,
      o,
      body,
      store,
      // Tests replace the gateway calls through `deps`; production falls back to the real ones.
      probeHealth: o.deps.checkHealth ?? checkHealth,
      // The structural surface is wider than `WalletView`, so the cast is the seam, not a lie.
      probeWallet: o.deps.getWallet ?? (getWallet as unknown as ProbeWallet),
    }
    return sendJson(res, 200, await handler(env))
  } catch (err) {
    const payload = failure(err, o.locale)
    // A domain failure (unknown account, auth) is data the console renders, not an HTTP error.
    // Only a bad request shape earns a non-200, and it never reaches 500 for a MarvisError.
    if (err instanceof MarvisError && err.code !== CODES.CONFIG) return sendJson(res, 200, { ...payload, action })
    return sendJson(res, err instanceof MarvisError ? 400 : 500, { ...payload, action })
  }
}

/** Exported for the route table: one exact path, one action id. */
export const ACTION_PATHS = Object.freeze({
  accountUse: '/marvis/account-use',
  accountRemove: '/marvis/account-remove',
  accountTest: '/marvis/account-test',
  accountRefresh: '/marvis/account-refresh',
  accountsTestBatch: '/marvis/accounts-test-batch',
  accountsExport: '/marvis/accounts-export',
  accountsImport: '/marvis/accounts-import',
  accountsRedetect: '/marvis/accounts-redetect',
  poolPolicy: '/marvis/pool-policy',
  contextWarn: '/marvis/context-warn',
  cloudImport: '/marvis/cloud-import',
  cloudSelect: '/marvis/cloud-select',
  cloudRemove: '/marvis/cloud-remove',
  cloudRename: '/marvis/cloud-rename',
  cloudLogin: '/marvis/cloud-login',
})

export { maskAccount }
export { policyPath, readPolicy } from './pool.js'
