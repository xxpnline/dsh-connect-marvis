/**
 * Mutating `/marvis` actions for the settings console (v0.4).
 *
 * These are the same operations the CLI already performs (`accounts add|use|remove|test`,
 * `doctor`), exposed over loopback HTTP so the client half can drive them. Two rules are
 * inherited from the read routes and are not negotiable:
 *
 *   1. **Loopback only** — `isLoopback(req)` runs before every action. A non-loopback peer
 *      gets 403 and the action never touches the store.
 *   2. **No credential echo** — every account projection goes through `maskAccount()`, and
 *      error text goes through `safeMessage()` plus the canonical code table. A token never
 *      leaves this module in plaintext, on success or failure.
 *
 * POST bodies are read with a hard size cap and parsed defensively: a malformed body is a
 * 400, never a 500.
 */
import { AccountStore } from './accounts.js'
import { appendActivity } from './activity.js'
import { normalizePolicy, policyPath, readPolicy, writePolicy } from './pool.js'
import { updateLaneVisibility, writeLanePolicy } from './capability-policy.js'
import { checkHealth } from './gateway.js'
import { CODES, MarvisError, messageFor, type Locale } from './errors.js'
import { readIdentity } from './identity.js'
import { resolveToken } from './tokens.js'
import { getWallet } from './wallet.js'
import { isLoopback, safeMessage, sanitizeParam, sendJson, warning } from './web-routes-util.js'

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

/** Narrow surfaces for the two injected discovery probes used by `detectMachineAccount`. */
interface DetectIdentity {
  nickname?: unknown
  openidMasked?: unknown
  [key: string]: unknown
}
interface WhoResult {
  available?: boolean
  reason?: unknown
  identity?: DetectIdentity | null
  [key: string]: unknown
}
interface DetectResolveResult {
  token?: string
  port?: number | string
  host?: string
  [key: string]: unknown
}
type WhoProbe = (input: Record<string, unknown>) => Promise<WhoResult>
type DetectResolve = (input: { home?: string; env?: NodeJS.ProcessEnv; purpose?: string }) => Promise<DetectResolveResult | null | undefined>

interface DetectOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  store: AccountStore
  resolve?: DetectResolve
  identity?: WhoProbe
}

/** Fixed projection returned by every machine-account detection branch. */
interface DetectResult {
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

/** Every account field consumed here is optional so partial projections stay assignable. */
interface MaskableAccount {
  id?: unknown
  label?: unknown
  host?: unknown
  port?: unknown
  tokenSource?: unknown
  token?: unknown
}

/** Same masking rule the CLI uses: first 8 characters, then the length. */
function maskAccount(account: MaskableAccount | null | undefined) {
  const token = String(account?.token ?? '')
  return {
    id: account?.id ?? null,
    label: account?.label ?? null,
    host: account?.host ?? null,
    port: account?.port ?? null,
    tokenSource: account?.tokenSource ?? null,
    tokenMasked: token ? `${token.slice(0, 8)}****(${token.length})` : null,
  }
}

/** @param err @param locale */
function failure(err: unknown, locale: Locale) {
  const code = err instanceof MarvisError ? err.code : CODES.GATEWAY_ERROR
  let message: string
  try {
    message = messageFor(code, locale)
  } catch {
    message = safeMessage(err)
  }
  return { ok: false, error: code, message }
}

/** Structural wallet surface returned by the injected/real wallet probe. */
interface WalletProbeResult {
  avail?: unknown
  total?: unknown
  used?: unknown
  [key: string]: unknown
}
type ProbeWallet = (input: {
  host?: string
  port?: number
  token?: string
  home?: string
  env?: NodeJS.ProcessEnv
  force?: boolean
  ttlMs?: number
}, legacy?: { env: NodeJS.ProcessEnv }) => Promise<WalletProbeResult>
type AccountStoreCtor = new (first: { home?: string }, second?: { env?: NodeJS.ProcessEnv }) => AccountStore

interface ActionContext {
  home: string
  env: NodeJS.ProcessEnv
  config: { connectTimeoutMs?: number; [key: string]: unknown }
  locale: Locale
  deps: {
    accountStore?: AccountStore
    checkHealth?: typeof checkHealth
    getWallet?: ProbeWallet
    detectAccount?: typeof detectMachineAccount
  }
}

interface BatchResult {
  ok: boolean
  id: string
  label: string
  agentReady?: boolean
  wallet?: unknown
  error?: string
  message?: string
}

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
    const body = await readBody(req)
    const store = o.deps.accountStore ?? new (AccountStore as unknown as AccountStoreCtor)({ home: o.home }, { env: o.env })
    // Tests replace the gateway calls through `deps`; production falls back to the real ones.
    const probeHealth = o.deps.checkHealth ?? checkHealth
    const probeWallet = o.deps.getWallet ?? (getWallet as unknown as ProbeWallet)

    switch (action) {
      case 'pool-policy': {
        // The console toggles auto-switch here. Only schema keys are accepted; the module
        // clamps ranges, so a bad number cannot widen the walk beyond policy.
        const allowed = Object.keys(normalizePolicy({}))
        const patch: Record<string, unknown> = {}
        for (const key of allowed) {
          if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key]
        }
        if (!Object.keys(patch).length) throw new MarvisError(CODES.CONFIG, { detail: 'no policy field in body' })
        const policy = await writePolicy({ home: o.home, env: o.env }, patch)
        appendActivity(o.home, 'pool-policy', { ...patch }, { env: o.env })
        const { file, ...values } = policy
        return sendJson(res, 200, { ok: true, action, policy: values, file: typeof file === 'string' ? file.split(/[\\/]/).pop() : null })
      }

      case 'capability-lane': {
        // Folding a lane only changes what the console draws; the gateway surface is fixed.
        // Two shapes: `{lanes: [...]}` saves a whole view at once (what the console does now),
        // `{lane, hidden}` flips one (kept for the CLI and for existing callers).
        if (Array.isArray(body.lanes)) {
          const saved = await writeLanePolicy({ home: o.home, env: o.env }, body.lanes)
          appendActivity(o.home, 'capability-lane', { lanes: saved.hiddenLanes.length }, { env: o.env })
          return sendJson(res, 200, { ok: true, action, lane: '*', hidden: saved.hiddenLanes.length > 0, ...saved })
        }
        const result = await updateLaneVisibility({ home: o.home, env: o.env }, body)
        appendActivity(o.home, 'capability-lane', { lane: result.lane, hidden: result.hidden }, { env: o.env })
        return sendJson(res, 200, { ok: true, action, ...result })
      }

      case 'account-use': {
        const ref = sanitizeParam(body.ref, '')
        if (!ref) throw new MarvisError(CODES.CONFIG, { detail: 'ref is required' })
        await store.use(ref)
        appendActivity(o.home, 'account-use', { ref }, { env: o.env })
        const accounts = store.list({ mask: false })
        const active = store.active()
        return sendJson(res, 200, {
          ok: true,
          action,
          accounts: accounts.map(maskAccount),
          activeId: active?.id ?? null,
        })
      }
      case 'account-remove': {
        const ref = sanitizeParam(body.ref, '')
        if (!ref) throw new MarvisError(CODES.CONFIG, { detail: 'ref is required' })
        const removed = await store.remove(ref, { force: body.force === true })
        appendActivity(o.home, 'account-remove', { ref, label: removed?.label }, { env: o.env })
        const active = store.active()
        return sendJson(res, 200, { ok: true, action, accounts: store.list({ mask: false }).map(maskAccount), activeId: active?.id ?? null })
      }
      case 'account-test': {
        const ref = sanitizeParam(body.ref, '')
        const account = ref ? store.list({ mask: false }).find((item) => item.id === ref || item.label === ref) : store.active()
        if (!account) throw new MarvisError(CODES.NO_ACCOUNT, { detail: ref ? `no account matching ${ref}` : 'no active account' })
        const timeoutMs = Number(o.config.connectTimeoutMs) || 5000
        try {
          const health = await probeHealth({ host: account.host, port: account.port, token: account.token, timeoutMs })
          if (!health.agentReady) throw new MarvisError(CODES.AGENT_NOT_READY, { detail: 'agent_ready=false' })
          const wallet = await probeWallet({ host: account.host, port: account.port, token: account.token, home: o.home }, { env: o.env })
          await store.markOk(account.id, wallet)
          appendActivity(o.home, 'account-test', { label: account.label, ok: true }, { env: o.env })
          return sendJson(res, 200, {
            ok: true,
            action,
            account: maskAccount(account),
            agentReady: true,
            wallet: { avail: Number(wallet?.avail) || 0, total: Number(wallet?.total) || 0, used: Number(wallet?.used) || 0 },
          })
        } catch (err) {
          try {
            await store.markError(account.id, err)
          } catch {
            /* diagnostics only, never masks the original failure */
          }
          appendActivity(o.home, 'account-test', { label: account.label, ok: false, code: (err as { code?: unknown } | null | undefined)?.code }, { env: o.env })
          return sendJson(res, 200, { ...failure(err, o.locale), action, account: maskAccount(account), agentReady: false })
        }
      }
      case 'accounts-test-batch': {
        const refs = Array.isArray(body.refs) ? body.refs.map((item: unknown) => sanitizeParam(item, '')).filter(Boolean) : []
        const all = store.list({ mask: false })
        const targets = refs.length ? all.filter((item) => refs.includes(item.id) || refs.includes(item.label)) : all
        if (!targets.length) throw new MarvisError(CODES.NO_ACCOUNT, { detail: 'no accounts selected' })
        const timeoutMs = Number(o.config.connectTimeoutMs) || 5000
        const results: BatchResult[] = []
        for (const account of targets) {
          try {
            const health = await probeHealth({ host: account.host, port: account.port, token: account.token, timeoutMs })
            if (!health.agentReady) throw new MarvisError(CODES.AGENT_NOT_READY, { detail: 'agent_ready=false' })
            const wallet = await probeWallet({ host: account.host, port: account.port, token: account.token, home: o.home }, { env: o.env })
            await store.markOk(account.id, wallet)
            results.push({
              ok: true,
              id: account.id,
              label: account.label,
              agentReady: true,
              wallet: { avail: Number(wallet?.avail) || 0, total: Number(wallet?.total) || 0, used: Number(wallet?.used) || 0 },
            })
          } catch (err) {
            try {
              await store.markError(account.id, err)
            } catch {
              /* keep the probe failure as the reported outcome */
            }
            results.push({ ok: false, id: account.id, label: account.label, ...(failure(err, o.locale) as Omit<ReturnType<typeof failure>, 'ok'>) })
          }
        }
        const passed = results.filter((item) => item.ok).length
        appendActivity(o.home, 'account-test', { scope: 'batch', tested: results.length, passed }, { env: o.env })
        return sendJson(res, 200, {
          ok: passed > 0,
          action,
          tested: results.length,
          passed,
          failed: results.length - passed,
          results,
          accounts: store.list({ mask: false }).map(maskAccount),
        })
      }
      case 'accounts-export': {
        // C-A09 resolution: a plaintext token must never enter a browser response, and this
        // route exists only to feed the client's download button. Tokens are exported by the
        // CLI instead (`accounts export --include-tokens --out <file>`), where the user has a
        // terminal in front of them and the output is a 0600 file rather than a JSON body.
        if (body.includeTokens === true) {
          throw new MarvisError(CODES.CONFIG, {
            detail: 'includeTokens is not available over HTTP; run `accounts export --include-tokens --out <file>`',
          })
        }
        const payload = store.exportAll({ includeTokens: false })
        appendActivity(o.home, 'account-export', { count: payload.accounts.length, includeTokens: false }, { env: o.env })
        return sendJson(res, 200, { ok: true, action, includeTokens: false, payload })
      }
      case 'accounts-import': {
        const mode = body.mode === 'replace' ? 'replace' : 'merge'
        const payload = body.payload && typeof body.payload === 'object' ? body.payload : null
        if (!payload) throw new MarvisError(CODES.CONFIG, { detail: 'payload is required' })
        const result = await store.importAll(payload, { mode })
        appendActivity(o.home, 'account-import', { mode, added: result.added, skipped: result.skipped, failed: result.failed.length }, { env: o.env })
        const active = store.active()
        return sendJson(res, 200, {
          ok: result.added > 0,
          action,
          mode,
          added: result.added,
          skipped: result.skipped,
          failed: result.failed,
          accounts: store.list({ mask: false }).map(maskAccount),
          activeId: active?.id ?? null,
        })
      }
      case 'accounts-redetect': {
        // Re-read the machine's own Marvis login and make sure the pool reflects it.
        const detected = await (o.deps.detectAccount ?? detectMachineAccount)({ home: o.home, env: o.env, store })
        appendActivity(o.home, 'redetect', {
          found: detected.found === true,
          created: detected.created === true,
          label: detected.label,
          reason: detected.reason,
        }, { env: o.env })
        return sendJson(res, 200, {
          ...detected,
          ok: detected.found === true,
          action,
          accounts: store.list({ mask: false }).map(maskAccount),
          activeId: store.active()?.id ?? null,
        })
      }
      case 'account-refresh': {
        const ref = sanitizeParam(body.ref, '')
        const account = ref ? store.list({ mask: false }).find((item) => item.id === ref || item.label === ref) : store.active()
        if (!account) throw new MarvisError(CODES.NO_ACCOUNT, { detail: ref ? `no account matching ${ref}` : 'no active account' })
        try {
          const wallet = await probeWallet({
            host: account.host,
            port: account.port,
            token: account.token,
            home: o.home,
            env: o.env,
            force: true,
            ttlMs: 0,
          })
          await store.markOk(account.id, wallet)
          return sendJson(res, 200, {
            ok: true,
            action,
            account: maskAccount(account),
            wallet: { avail: Number(wallet?.avail) || 0, total: Number(wallet?.total) || 0, used: Number(wallet?.used) || 0 },
          })
        } catch (err) {
          return sendJson(res, 200, { ...failure(err, o.locale), action, account: maskAccount(account) })
        }
      }
      default:
        return sendJson(res, 404, { ok: false, error: 'unknown_action', action })
    }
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
  capabilityLane: '/marvis/capability-lane',
  cloudImport: '/marvis/cloud-import',
  cloudSelect: '/marvis/cloud-select',
  cloudRemove: '/marvis/cloud-remove',
  cloudRename: '/marvis/cloud-rename',
  cloudLogin: '/marvis/cloud-login',
})

export { maskAccount }
export { policyPath, readPolicy }
