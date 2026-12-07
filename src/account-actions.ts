/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Handler bodies for the account-pool and view-preference actions (v1.7.0).
 *
 * `web-routes-actions.ts` keeps the HTTP concerns — loopback gate, method gate, body cap,
 * status policy, the action→path table — and this module keeps what each action actually
 * does. The split is by responsibility, not by action: the fifteen-branch `switch` had grown
 * to 405 lines with the dispatch table, and every new action had to be squeezed into a file
 * that sits under a 500-line structure gate.
 *
 * Every handler here returns the JSON payload and nothing else. Status codes stay in the
 * route module so the "domain failures are 200" rule (T33/T34/T39/T40) lives in exactly one
 * place, and so a handler cannot accidentally answer with a 500 for a bad account ref.
 *
 * Two invariants are inherited unchanged and must stay true:
 *
 *   1. **No credential echo** — every projection of an account goes through `maskAccount()`,
 *      and every error sentence goes through the canonical code table (`messageFor`) with
 *      `safeMessage` as the fallback. A token never leaves, on success or on failure.
 *   2. **No silent failures** — a probe that throws is recorded with `markError` and then
 *      reported; the record call itself may fail but never masks the original outcome.
 */
import { appendActivity } from './activity.js'
import type { AccountStore } from './accounts.js'
import { detectMachineAccount } from './account-detect.js'
import { CODES, MarvisError, messageFor, type Locale } from './errors.js'
import { checkHealth } from './gateway.js'
import { normalizePolicy, writePolicy } from './pool.js'
import { getWallet } from './wallet.js'
import { safeMessage, sanitizeParam } from './web-routes-util.js'

/** Structural wallet surface returned by the injected/real wallet probe. */
export interface WalletProbeResult {
  avail?: unknown
  total?: unknown
  used?: unknown
  [key: string]: unknown
}

export type ProbeWallet = (input: {
  host?: string
  port?: number
  token?: string
  home?: string
  env?: NodeJS.ProcessEnv
  force?: boolean
  ttlMs?: number
}, legacy?: { env: NodeJS.ProcessEnv }) => Promise<WalletProbeResult>

/** The context the route module builds once per request. */
export interface ActionContext {
  home: string
  env: NodeJS.ProcessEnv
  config: { connectTimeoutMs?: number; [key: string]: unknown }
  locale: Locale
  deps: {
    accountStore?: AccountStore
    checkHealth?: typeof checkHealth
    getWallet?: ProbeWallet
    detectAccount?: typeof detectMachineAccount
    saveContextWarnRatio?: (value: number) => Promise<void>
    saveContextRescue?: (value: boolean) => Promise<void>
  }
}

/** Everything one handler needs; built by `runAction`, never by a handler. */
export interface ActionEnv {
  action: string
  o: ActionContext
  body: Record<string, unknown>
  store: AccountStore
  probeHealth: typeof checkHealth
  probeWallet: ProbeWallet
}

export interface BatchResult {
  ok: boolean
  id: string
  label: string
  agentReady?: boolean
  wallet?: unknown
  error?: string
  message?: string
}

/** What a handler resolves to; the route module serialises it with a 200. */
export type ActionPayload = Record<string, unknown>

/** Every account field consumed here is optional so partial projections stay assignable. */
export interface MaskableAccount {
  id?: unknown
  label?: unknown
  host?: unknown
  port?: unknown
  tokenSource?: unknown
  token?: unknown
}

/** The one projection of an account that may be rendered: no token, ever. */
export function maskAccount(account: MaskableAccount | null | undefined) {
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

/**
 * Turn any thrown value into the console's failure envelope.
 * @param err @param locale
 */
export function failure(err: unknown, locale: Locale) {
  const code = err instanceof MarvisError ? err.code : CODES.GATEWAY_ERROR
  let message: string
  try {
    message = messageFor(code, locale)
  } catch {
    message = safeMessage(err)
  }
  return { ok: false, error: code, message }
}

function walletNumbers(wallet: WalletProbeResult | null | undefined) {
  return {
    avail: Number(wallet?.avail) || 0,
    total: Number(wallet?.total) || 0,
    used: Number(wallet?.used) || 0,
  }
}

/** The console toggles auto-switch here; only schema keys are accepted and the module clamps. */
export async function poolPolicyAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, action } = env
  const allowed = Object.keys(normalizePolicy({}))
  const patch: Record<string, unknown> = {}
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key]
  }
  if (!Object.keys(patch).length) throw new MarvisError(CODES.CONFIG, { detail: 'no policy field in body' })
  const policy = await writePolicy({ home: o.home, env: o.env }, patch)
  appendActivity(o.home, 'pool-policy', { ...patch }, { env: o.env })
  const { file, ...values } = policy
  return { ok: true, action, policy: values, file: typeof file === 'string' ? file.split(/[\\/]/).pop() : null }
}

export async function accountUseAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, store, action } = env
  const ref = sanitizeParam(body.ref, '')
  if (!ref) throw new MarvisError(CODES.CONFIG, { detail: 'ref is required' })
  await store.use(ref)
  appendActivity(o.home, 'account-use', { ref }, { env: o.env })
  return {
    ok: true,
    action,
    accounts: store.list({ mask: false }).map(maskAccount),
    activeId: store.active()?.id ?? null,
  }
}

export async function accountRemoveAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, store, action } = env
  const ref = sanitizeParam(body.ref, '')
  if (!ref) throw new MarvisError(CODES.CONFIG, { detail: 'ref is required' })
  const removed = await store.remove(ref, { force: body.force === true })
  appendActivity(o.home, 'account-remove', { ref, label: removed?.label }, { env: o.env })
  return {
    ok: true,
    action,
    accounts: store.list({ mask: false }).map(maskAccount),
    activeId: store.active()?.id ?? null,
  }
}

export async function accountTestAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, store, probeHealth, probeWallet, action } = env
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
    return { ok: true, action, account: maskAccount(account), agentReady: true, wallet: walletNumbers(wallet) }
  } catch (err) {
    try {
      await store.markError(account.id, err)
    } catch {
      /* diagnostics only, never masks the original failure */
    }
    appendActivity(o.home, 'account-test', { label: account.label, ok: false, code: (err as { code?: unknown } | null | undefined)?.code }, { env: o.env })
    return { ...failure(err, o.locale), action, account: maskAccount(account), agentReady: false }
  }
}

export async function accountsTestBatchAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, store, probeHealth, probeWallet, action } = env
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
      results.push({ ok: true, id: account.id, label: account.label, agentReady: true, wallet: walletNumbers(wallet) })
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
  return {
    ok: passed > 0,
    action,
    tested: results.length,
    passed,
    failed: results.length - passed,
    results,
    accounts: store.list({ mask: false }).map(maskAccount),
  }
}

export async function accountsExportAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, store, action } = env
  // C-A09 resolution: a plaintext token must never enter a browser response, and this route
  // exists only to feed the client's download button. Tokens are exported by the CLI instead
  // (`accounts export --include-tokens --out <file>`), where the user has a terminal in front
  // of them and the output is a 0600 file rather than a JSON body.
  if (body.includeTokens === true) {
    throw new MarvisError(CODES.CONFIG, {
      detail: 'includeTokens is not available over HTTP; run `accounts export --include-tokens --out <file>`',
    })
  }
  const payload = store.exportAll({ includeTokens: false })
  appendActivity(o.home, 'account-export', { count: payload.accounts.length, includeTokens: false }, { env: o.env })
  return { ok: true, action, includeTokens: false, payload }
}

export async function accountsImportAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, store, action } = env
  const mode = body.mode === 'replace' ? 'replace' : 'merge'
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : null
  if (!payload) throw new MarvisError(CODES.CONFIG, { detail: 'payload is required' })
  const result = await store.importAll(payload, { mode })
  appendActivity(o.home, 'account-import', { mode, added: result.added, skipped: result.skipped, failed: result.failed.length }, { env: o.env })
  return {
    ok: result.added > 0,
    action,
    mode,
    added: result.added,
    skipped: result.skipped,
    failed: result.failed,
    accounts: store.list({ mask: false }).map(maskAccount),
    activeId: store.active()?.id ?? null,
  }
}

/** Re-read the machine's own Marvis login and make sure the pool reflects it. */
export async function accountsRedetectAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, store, action } = env
  const detected = await (o.deps.detectAccount ?? detectMachineAccount)({ home: o.home, env: o.env, store })
  appendActivity(o.home, 'redetect', {
    found: detected.found === true,
    created: detected.created === true,
    label: detected.label,
    reason: detected.reason,
  }, { env: o.env })
  return {
    ...detected,
    ok: detected.found === true,
    action,
    accounts: store.list({ mask: false }).map(maskAccount),
    activeId: store.active()?.id ?? null,
  }
}

export async function accountRefreshAction(env: ActionEnv): Promise<ActionPayload> {
  const { o, body, store, probeWallet, action } = env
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
    return { ok: true, action, account: maskAccount(account), wallet: walletNumbers(wallet) }
  } catch (err) {
    return { ...failure(err, o.locale), action, account: maskAccount(account) }
  }
}

/** One table for dispatch, so adding an action is one row plus the path entry. */
export const ACTION_HANDLERS = Object.freeze({
  'pool-policy': poolPolicyAction,
  // v1.24.36: persisted through DSH's settings service, not a pool file.
  'context-warn': contextWarnAction,
  // v1.25.0: the overflow-rescue toggle rides the same settings-service path.
  'context-rescue': contextRescueAction,
  'account-use': accountUseAction,
  'account-remove': accountRemoveAction,
  'account-test': accountTestAction,
  'accounts-test-batch': accountsTestBatchAction,
  'accounts-export': accountsExportAction,
  'accounts-import': accountsImportAction,
  'accounts-redetect': accountsRedetectAction,
  'account-refresh': accountRefreshAction,
} as Record<string, (env: ActionEnv) => Promise<ActionPayload>>)

/** 0 turns the near-window reminder off; anything above 0.99 can never fire in time. */
export const CONTEXT_WARN_MIN = 0
export const CONTEXT_WARN_MAX = 0.99

/**
 * v1.24.36: persist the near-window reminder ratio through the host settings service.
 *
 * This rides the existing loopback action path (POST, JSON body, generic failure envelope)
 * rather than exposing a second HTTP surface. The settings write means the adapter's live
 * config sees the value on the next request; a private file would create two sources of truth.
 *
 * @param env - action body + the context built by the route module
 */
export async function contextWarnAction({ action, o, body }: ActionEnv): Promise<ActionPayload> {
  const raw = body.contextWarnRatio
  // Do not let JS coercion accept `''`/`[]` as 0: only a real number or a non-empty numeric
  // string is a save. Otherwise an empty form field silently disables the reminder.
  const value = typeof raw === 'number'
    ? raw
    : typeof raw === 'string' && raw.trim() !== ''
      ? Number(raw)
      : Number.NaN
  if (!Number.isFinite(value) || value < CONTEXT_WARN_MIN || value > CONTEXT_WARN_MAX) {
    throw new MarvisError(CODES.CONFIG, {
      detail: `contextWarnRatio must be a number in [${CONTEXT_WARN_MIN}, ${CONTEXT_WARN_MAX}]`,
    })
  }
  const save = o.deps.saveContextWarnRatio
  if (!save) throw new MarvisError(CODES.CONFIG, { detail: 'settings service is not available' })
  await save(value)
  return { ok: true, action, contextWarnRatio: value }
}

/**
 * v1.25.0: persist the overflow-rescue toggle through the host settings service.
 *
 * Only a real boolean (or the exact strings 'true'/'false' a form may send) is a save;
 * `Boolean('')`/`Boolean(0)` coercion would silently flip the switch on a malformed body.
 */
export async function contextRescueAction({ action, o, body }: ActionEnv): Promise<ActionPayload> {
  const raw = body.contextRescue
  const value = typeof raw === 'boolean' ? raw : raw === 'true' ? true : raw === 'false' ? false : null
  if (value === null) {
    throw new MarvisError(CODES.CONFIG, { detail: 'contextRescue must be a boolean' })
  }
  const save = o.deps.saveContextRescue
  if (!save) throw new MarvisError(CODES.CONFIG, { detail: 'settings service is not available' })
  await save(value)
  return { ok: true, action, contextRescue: value }
}
