/**
 * DSH `LlmAdapter` implementation for the local Marvis gateway.
 *
 * Running DSH (0.2.2-rc.5) dispatches every turn through
 * `adapter.prepareCall(provider, model, signal) -> {model, stream(options)}`; a pure-object
 * adapter MUST implement it (subclassing `LlmAdapter` only gets a default). The returned
 * `model.context` must be `{contextWindow}` — a bare number is rejected with
 * `INVALID_MODEL_CONTEXT` (GATE0 L5/L6).
 *
 * Zero `@deepseek-ai/*` imports: the class matches the interface structurally.
 */
import { checkHealth, Gateway } from './gateway.js'
import { CODES, MarvisError, toFailure } from './errors.js'
import { CONTEXT_WINDOW, describeProvider, listModels, resolveModel } from './models.js'
import { resolveToken } from './tokens.js'
import { flatten } from './flatten.js'
import { createStreamMapper } from './stream-map.js'
import { assertQuota, getWallet } from './wallet.js'
import { Limiter } from './limiter.js'
import { checkBudgetFile, recordTurnUsage, usagePath } from './usage.js'
import { AccountStore } from './accounts.js'
import { benchMsFor, DEFAULT_POLICY, readPolicy, switchableOn } from './pool.js'
import { appendActivity } from './activity.js'
import { t, resolveLocale } from './i18n.js'

const conversationCache = new Map()
const MAX_CACHE = 200

/** Failures that feed the limiter's backoff/cooldown ladder (PLAN §2.7). */
const RECORD_FAILURE_CODES = new Set([CODES.RATE_LIMITED, CODES.GATEWAY_ERROR, CODES.TRANSPORT])

/** Bounded async event channel between the socket reader and the async generator. */
class EventChannel {
  constructor() {
    this.items = []
    this.waiters = []
    this.error = null
    this.done = false
  }

  push(item) {
    if (this.done) return
    const waiter = this.waiters.shift()
    if (waiter) waiter({ value: item, done: false })
    else this.items.push(item)
  }

  fail(error) {
    if (this.done) return
    this.error = error
    this.done = true
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true })
  }

  close() {
    this.done = true
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true })
  }

  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false })
        if (this.error) return Promise.reject(this.error)
        if (this.done) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve, reject) => {
          this.waiters.push((result) => {
            if (result.done && this.error) reject(this.error)
            else resolve(result)
          })
        })
      },
    }
  }
}

/** @param {string} prefix */
function id(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

/** @param {unknown} err */
function asMarvisError(err) {
  return err instanceof MarvisError
    ? err
    : new MarvisError(CODES.INTERNAL, { detail: String(err?.message ?? err), cause: err })
}

export class MarvisAdapter {
  /**
   * @param {{config: any, home?: string, locale?: 'en'|'zh-CN',
   *          deps?: {resolveToken?: Function, getWallet?: Function, checkHealth?: Function,
   *                  Gateway?: typeof Gateway, flatten?: Function, createStreamMapper?: Function}}} [options]
   */
  constructor({ config, home, locale, deps = {} } = {}) {
    this.config = config
    this.home = home
    this.locale = locale ?? resolveLocale({ configLocale: config?.locale, home })
    this.deps = {
      resolveToken,
      getWallet,
      checkHealth,
      Gateway,
      flatten,
      createStreamMapper,
      ...deps,
    }
    // One limiter per adapter instance: its concurrency counter must be shared by every
    // stream the runtime dispatches through `prepareCall` (P1, G0-2).
    this.limiter = deps.limiter ?? new Limiter({ config, home, accountId: deps.accountId ?? 'acc_default' })
    // Accounts are the primary credential source when the store has an active record; an
    // empty store falls back to the v0.1 token chain (config > env > cache > CDP).
    this.accountStore = deps.accountStore ?? new AccountStore({ home, env: deps.env ?? process.env })
    /** Last wallet seen (diagnostics only). */
    this.lastWallet = null
  }

  /** @param {string} provider */
  providerInfo(provider) {
    return {
      id: provider,
      name: t(this.locale, 'providerName'),
      description: describeProvider({ config: this.config, home: this.home, locale: this.locale, accountStore: this.accountStore }),
    }
  }

  providerRetryPolicy() {
    return undefined
  }

  /** @param {string} provider */
  async listModels(provider) {
    return listModels(this.config, this.locale).map((model) => ({ provider, ...model }))
  }

  /**
   * @param {string} provider
   * @param {string} model
   */
  async resolveModel(provider, model) {
    return resolveModel(provider, model, this.config, this.locale)
  }

  /**
   * @param {string} provider
   * @param {string} model
   * @param {AbortSignal} [signal]
   */
  async prepareCall(provider, model, signal) {
    const resolved = await this.resolveModel(provider, model, signal)
    return {
      model: resolved,
      stream: (options) => this.stream({ ...options, provider, model: resolved.id }),
    }
  }

  /**
   * @param {import('./types.js').GenerateOptionsLike} options
   */
  async *stream(options) {
    const locale = this.locale
    let finished = false
    const finishError = function* (err) {
      if (finished) return
      finished = true
      const detail = toFailure(err, locale)
      // DSH only understands the mapped codes above; keep the Marvis code alongside it so
      // diagnostics (and the P4 simulation evidence) can tell COOLDOWN from RATE_LIMITED.
      if (err instanceof MarvisError && err.code !== CODES.ABORTED) detail.providerCode = err.code
      const failure = err instanceof MarvisError && err.code === CODES.ABORTED
        ? { kind: 'aborted', failure: detail }
        : { kind: 'error', failure: detail }
      yield { type: 'finish', reason: failure }
    }
    if (options.signal?.aborted) {
      yield* finishError(new MarvisError(CODES.ABORTED))
      return
    }

    let gateway
    let idleTimer
    let totalTimer
    let lease = null
    let success = false
    let recordedFailure = false
    const cleanup = () => {
      clearTimeout(idleTimer)
      clearTimeout(totalTimer)
      try {
        gateway?.close()
      } catch {
        /* ignore */
      }
    }
    try {
      let credential = await this.resolveCredential()

      // PLAN §2.7 order: credential -> budget (fail-closed) -> limiter -> health -> quota.
      // Both gates run before any socket is opened, so a refused turn produces zero
      // `agent.run` frames on the wire (G0-2 / G0-3 evidence). The budget read takes the
      // same `usage.json.lock` that `recordTurnUsage` writes, so two concurrent turns
      // cannot both observe the pre-limit count.
      await checkBudgetFile({ home: this.home, config: this.config })
      lease = await this.limiter.acquire({ signal: options.signal });

      // Preflight is the only place where an account may be swapped (v0.5 pool policy,
      // lib/pool.js): health, quota and connect all run before the first `agent.run` frame,
      // so a switch here cannot hide a half-delivered answer. Anything after the first frame
      // is final — see the catch blocks below, which never rotate.
      //
      // The old v0.2 rule ("AUTH may rotate once, QUOTA and RATE_LIMITED never") is now the
      // policy file's default rather than a hard-coded branch: the user asked for the pool to
      // take over when the active account is out of credit or throttled.
      const policy = this.poolPolicy()
      let health
      let switches = 0
      for (;;) {
        try {
          health = await this.checkHealthFor(credential)
          if (!health.agentReady) throw new MarvisError(CODES.AGENT_NOT_READY, { detail: 'agent_ready=false' })
          if (this.config.quotaGuardEnabled) {
            const wallet = await this.deps.getWallet({
              host: credential.host,
              port: credential.port,
              token: credential.token,
              timeoutMs: this.config.connectTimeoutMs,
              ttlMs: this.config.quotaTtlMs,
              home: this.home,
            })
            this.lastWallet = wallet
            assertQuota({ avail: wallet.avail, minAvail: this.config.quotaMinAvail })
          }
          break
        } catch (err) {
          const error = asMarvisError(err)
          if (switches >= policy.maxSwitchesPerCall || !switchableOn(error.code, policy)) throw error
          const next = await this.rotateAccount(credential, error, policy)
          if (!next) throw error
          credential = next
          switches += 1
        }
      }

      const imageInput = this.effectiveImageInput(options.model)
      const prompt = this.deps.flatten({
        system: options.system,
        messages: options.messages,
        imageInput,
        locale,
      })
      if (Buffer.byteLength(prompt, 'utf8') > CONTEXT_WINDOW * 3) {
        throw new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, { detail: `prompt ${Buffer.byteLength(prompt, 'utf8')} bytes` })
      }
      if (!prompt.trim()) throw new MarvisError(CODES.CONFIG, { detail: 'empty prompt' })

      const GatewayImpl = this.deps.Gateway
      gateway = new GatewayImpl({
        host: credential.host,
        port: credential.port,
        token: credential.token,
        connectTimeoutMs: this.config.connectTimeoutMs,
        ackTimeoutMs: this.config.ackTimeoutMs,
        idleTimeoutMs: this.config.idleTimeoutMs,
      })
      await gateway.connect()

      const conversationId = await this.ensureConversation(gateway, options)
      const responseId = id('resp')
      const channel = new EventChannel()
      gateway.onEvent = (frame) => channel.push(frame)
      gateway.onClose = () => channel.fail(new MarvisError(CODES.TRANSPORT, { detail: 'socket closed mid-run' }))

      const payload = {
        conversation_id: conversationId,
        message: prompt,
        response_id: responseId,
        attachments: this.collectAttachments(options.messages, imageInput),
        mcp_manage_tools_enabled: true,
      }
      const resetIdle = () => {
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => channel.fail(new MarvisError(CODES.TIMEOUT, { detail: 'idle timeout' })), this.config.idleTimeoutMs)
      }
      totalTimer = setTimeout(() => channel.fail(new MarvisError(CODES.TIMEOUT, { detail: 'request timeout' })), this.config.requestTimeoutMs)
      const onAbort = () => channel.fail(new MarvisError(CODES.ABORTED))
      options.signal?.addEventListener?.('abort', onAbort, { once: true })

      resetIdle()
      gateway.request('agent.run', payload, { timeoutMs: this.config.ackTimeoutMs }).catch((err) => {
        channel.fail(err instanceof MarvisError ? err : new MarvisError(CODES.GATEWAY_ERROR, { detail: String(err?.message ?? err), cause: err }))
      })

      const mapper = this.deps.createStreamMapper({ showReasoning: this.config.showReasoning })
      try {
        for await (const frame of channel) {
          resetIdle()
          for (const chunk of mapper.map(frame)) {
            if (chunk.type === 'finish') finished = true
            yield chunk
          }
          if (mapper.finished) break
        }
      } finally {
        options.signal?.removeEventListener?.('abort', onAbort)
      }
      if (!mapper.finished) {
        throw new MarvisError(CODES.TRANSPORT, { detail: 'stream ended before RUN_FINISHED' })
      }
      success = true
      if (options.sessionId && !options.purpose) this.rememberConversation(options.sessionId, conversationId)
      try {
        const usage = mapper.usage ?? {}
        await recordTurnUsage({
          file: usagePath({ home: this.home, config: this.config }),
          tokens: {
            input: usage.inputTokens,
            cacheRead: usage.cacheReadTokens,
            output: usage.outputTokens,
          },
          accountId: credential.account?.id,
        })
      } catch {
        /* the turn already answered; accounting must not turn it into an error */
      }
      try {
        await this.limiter.recordSuccess()
      } catch {
        /* the turn already answered; a state write failure must not turn it into an error */
      }
      if (credential.account && this.accountStore) {
        try {
          await this.accountStore.markOk(credential.account.id, this.lastWallet)
        } catch {
          /* diagnostics only */
        }
      }
    } catch (err) {
      const error = err instanceof MarvisError ? err : new MarvisError(CODES.INTERNAL, { detail: String(err?.message ?? err), cause: err })
      if (lease && !success && !recordedFailure && RECORD_FAILURE_CODES.has(error.code)) {
        recordedFailure = true
        try {
          await this.limiter.recordFailure(error)
        } catch {
          /* best effort: never mask the original failure */
        }
      }
      if (options.sessionId && error.code === CODES.RUN_ERROR) conversationCache.delete(String(options.sessionId))
      yield* finishError(error)
    } finally {
      try {
        lease?.release()
      } catch {
        /* ignore */
      }
      cleanup()
    }
  }

  /**
   * Active account when the store has one; otherwise the v0.1 token chain.
   *
   * @returns {Promise<{account: any|null, host: string, port: number, token: string}>}
   */
  async resolveCredential() {
    const accounts = this.accountStore?.list({ mask: false }) ?? []
    if (accounts.length > 0) {
      const now = Date.now()
      const active = this.accountStore.active()
      // A benched active account must not be reused: auth failover benches the broken
      // login and the next turn has to rotate to the replacement (PLAN §2.8 pickNext).
      if (active && Number(active.benchedUntil || 0) <= now) {
        return { account: active, host: active.host, port: active.port, token: active.token }
      }
      const next = this.accountStore.pickNext({ now })
      if (!next) throw new MarvisError(CODES.NO_ACCOUNT, { detail: 'all accounts are benched' })
      await this.accountStore.use(next.id)
      return { account: next, host: next.host, port: next.port, token: next.token }
    }
    const credential = await this.deps.resolveToken({ config: this.config, home: this.home, locale: this.locale })
    return {
      account: null,
      host: credential.host ?? this.config.gatewayHost,
      port: credential.port ?? this.config.gatewayPort,
      token: credential.token,
    }
  }

  /** @param {{host: string, port: number, token: string}} credential */
  checkHealthFor(credential) {
    return this.deps.checkHealth({
      host: credential.host,
      port: credential.port,
      token: credential.token,
      timeoutMs: this.config.connectTimeoutMs,
    })
  }

  /**
   * The effective pool policy: `pool-policy.json` when present, otherwise the config flags
   * mapped onto the same shape. Reading a small JSON file per turn keeps the console's toggle
   * live without a restart, and a corrupt file degrades to defaults.
   */
  poolPolicy() {
    try {
      const stored = readPolicy({ home: this.home, env: this.deps.env ?? process.env })
      const flags = this.config
      return {
        ...stored,
        // Config supplies the defaults; the state file only narrows them.
        autoSwitch: stored.autoSwitch && flags.autoSwitch !== false,
        switchOnAuth: stored.switchOnAuth && flags.failoverOnAuth !== false,
        switchOnQuota: stored.switchOnQuota && flags.failoverOnQuota !== false,
        switchOnRateLimit: stored.switchOnRateLimit && flags.failoverOnRateLimit !== false,
        maxSwitchesPerCall: Math.min(stored.maxSwitchesPerCall, flags.maxSwitchesPerCall ?? 2),
      }
    } catch {
      return { ...DEFAULT_POLICY, maxSwitchesPerCall: this.config.maxSwitchesPerCall ?? 2 }
    }
  }

  /**
   * Bench the account that failed preflight, then pick and activate the next usable one.
   * Returns `null` when the pool has nobody else, which surfaces the original error instead
   * of walking the whole pool in one turn.
   *
   * @param {{account: any|null, host: string, port: number, token: string}} credential
   * @param {MarvisError} error
   * @param {typeof DEFAULT_POLICY} policy
   * @returns {Promise<{account: any, host: string, port: number, token: string}|null>}
   */
  async rotateAccount(credential, error, policy) {
    if (this.config.autoSwitch === false) return null
    if (!credential.account || !this.accountStore) return null
    const store = this.accountStore
    try {
      await store.markError(credential.account.id, error)
    } catch {
      /* best effort: rotation must not depend on a diagnostics write */
    }
    try {
      await store.bench(credential.account.id, benchMsFor(error.code, policy))
    } catch {
      /* best effort */
    }
    const next = store.pickNext({ excludeIds: [credential.account.id] })
    if (!next) return null
    // The console's activity feed is the only place a silent rotation becomes visible.
    appendActivity(this.home, 'switch', {
      from: credential.account.label,
      to: next.label,
      reason: error.code,
    }, { env: this.deps.env ?? process.env })
    try {
      await store.use(next.id)
    } catch {
      /* rotation still proceeds for this turn; the next turn re-reads activeId */
    }
    return { account: next, host: next.host, port: next.port, token: next.token }
  }

  /**
   * @param {Gateway} gateway
   * @param {any} options
   * @returns {Promise<string>}
   */
  async ensureConversation(gateway, options) {
    const reuse = this.config.reuseConversation !== false
    const key = options.sessionId ? String(options.sessionId) : ''
    if (reuse && key && !options.purpose) {
      const cached = conversationCache.get(key)
      if (cached) return cached
    }
    const title = key ? `DSH ${key.slice(0, 12)}` : 'DSH session'
    const { payload } = await gateway.request('conversations.create', { title }, { timeoutMs: this.config.ackTimeoutMs })
    const conversationId = payload?.conversation_id ?? payload?.data?.conversation_id
    if (!conversationId) {
      throw new MarvisError(CODES.GATEWAY_ERROR, { detail: 'conversations.create returned no conversation_id' })
    }
    if (reuse && key && !options.purpose) this.rememberConversation(key, conversationId)
    return conversationId
  }

  /** @param {string} key @param {string} conversationId */
  rememberConversation(key, conversationId) {
    conversationCache.set(key, conversationId)
    if (conversationCache.size > MAX_CACHE) {
      const oldest = conversationCache.keys().next().value
      conversationCache.delete(oldest)
    }
  }

  /**
   * Per-model image switch: `customModels[].imageInput` overrides the provider-wide flag.
   * @param {string} model
   */
  effectiveImageInput(model) {
    const key = String(model ?? '')
    if (key.startsWith('custom:')) {
      const id = key.slice('custom:'.length)
      const entry = (this.config.customModels ?? []).find((m) => m.id === id)
      if (entry && typeof entry.imageInput === 'boolean') return entry.imageInput
    }
    return this.config.imageInput === true
  }

  /**
   * Images travel as attachments only when the image switch is on. Shapes vary between DSH
   * versions, so unknown shapes are dropped rather than guessed.
   * @param {Array<any>} messages
   * @param {boolean} [imageInput]
   */
  collectAttachments(messages, imageInput = this.config.imageInput) {
    if (!imageInput || !Array.isArray(messages)) return []
    const attachments = []
    for (const turn of messages) {
      const blocks = Array.isArray(turn?.content) ? turn.content : []
      for (const block of blocks) {
        if (block?.type !== 'image') continue
        const data = block.data ?? block.source?.data ?? block.image
        const mimeType = block.mimeType ?? block.mediaType ?? block.source?.media_type ?? 'image/png'
        if (typeof data === 'string' && data) attachments.push({ type: 'image', mime_type: mimeType, data })
        if (attachments.length >= 4) return attachments
      }
    }
    return attachments
  }
}

/** Test helper: reset the session→conversation map. */
export function resetConversationCache() {
  conversationCache.clear()
}
