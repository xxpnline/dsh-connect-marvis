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
  exchangeCallback,
  importLiveAccount,
  listAccounts,
  removeAccount,
  renameAccount,
  selectAccount,
  upsertAccount,
  type CloudAccountsOptions,
} from './cloud-accounts.js'
import { safeMessage } from './web-routes-util.js'

const MAX_BODY = 16 * 1024

export interface CloudRouteContext extends CloudAccountsOptions {
  /** Injected in tests so the exchange never touches the network. */
  fetchImpl?: typeof fetch
  random?: () => number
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

export interface CloudActionResult {
  [key: string]: unknown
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
  if (id === 'cloud-login') {
    const callback = requireString(body, 'callback')
    const loginType = typeof body.loginType === 'string' ? body.loginType : 'QC'
    const record = await exchangeCallback({
      callback,
      loginType,
      state: typeof body.state === 'string' ? body.state : '',
      fetchImpl: context.fetchImpl,
    })
    const nowMs = (context.now ?? Date.now)()
    const saved = { ...record, savedAt: nowMs }
    const state = upsertAccount(saved, context)
    selectAccount(saved.openid, context)
    return {
      ...cloudAccountsPayload(context),
      active: state.active,
      account:
        listAccounts({ ...context, now: () => nowMs }).accounts.find((item) => item.openid === saved.openid) ?? null,
    }
  }
  throw new MarvisError(CODES.CONFIG, { detail: `unknown cloud action: ${id}` })
}
