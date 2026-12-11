/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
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
 *
 * Migrated verbatim from lib/adapter.js (v0.5.1) — behavior unchanged, types added.
 */
import { checkHealth, Gateway } from './gateway.js'
import { CODES, MarvisError, toFailure } from './errors.js'
import type { DshFailure } from './errors.js'
import type { DshTokenUsage } from './protocol.js'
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
import type { MarvisConfig } from './config.js'

/** Config is the normalized `MarvisConfig` plus the dynamic keys plugins may carry. */
type AdapterConfig = MarvisConfig & Record<string, unknown>

/** Dependency overrides used by tests; defaults are the real migrated modules. */
interface AdapterDeps {
  resolveToken?: typeof resolveToken
  getWallet?: typeof getWallet
  checkHealth?: typeof checkHealth
  Gateway?: typeof Gateway
  flatten?: typeof flatten
  createStreamMapper?: typeof createStreamMapper
  limiter?: Limiter
  accountStore?: AccountStore
  env?: NodeJS.ProcessEnv
  accountId?: string
}

interface AdapterOptions {
  config?: AdapterConfig
  home?: string
  locale?: 'en' | 'zh-CN'
  deps?: AdapterDeps
}

/** Exact Turn shape consumed by `flatten`, derived from its signature (no guessing). */
type Turn = NonNullable<NonNullable<Parameters<typeof flatten>[0]>['messages']>[number]

/** Structural shape of a stream request coming from DSH. */
interface GenerateOptionsLike {
  provider?: string
  model?: string
  system?: string
  messages?: Turn[]
  temperature?: number
  maxTokens?: number
  stop?: string[]
  tools?: unknown[]
  signal?: AbortSignal
  sessionId?: string
  purpose?: string
}

/**
 * Self-contained DSH chunk union (mirrors stream-map's emitted shapes field-for-field).
 * Declared locally so the exported class's public `stream()` return type is nameable by
 * rolldown-plugin-dts — deriving it via `ReturnType<...map>` references non-exported named
 * types from stream-map.ts and fails with TS4053 (same class of issue as W3's TS4058).
 * Compile-time assignability is still enforced at every `yield chunk` from the mapper.
 */
interface BlockStartChunk { type: 'block-start'; index: number; blockType: 'text' | 'reasoning' }
interface BlockEndChunk { type: 'block-end'; index: number; block: { type: 'text' | 'reasoning'; text: string } }
interface TextDeltaChunk { type: 'text-delta'; index: number; text: string }
interface ReasoningDeltaChunk { type: 'reasoning-delta'; index: number; text: string }
interface UsageChunkLike { type: 'usage'; usage: DshTokenUsage }
interface FinishStopChunk { type: 'finish'; reason: { kind: 'stop' } }
interface FinishFailureChunk { type: 'finish'; reason: { kind: 'error' | 'aborted'; failure: DshFailure & { providerCode?: string } } }
type StreamChunk = BlockStartChunk | BlockEndChunk | TextDeltaChunk | ReasoningDeltaChunk | UsageChunkLike | FinishStopChunk | FinishFailureChunk

/** Pool policy shape consumed by `switchableOn`/`benchMsFor` (no `file` field). */
type Policy = Parameters<typeof benchMsFor>[1]

/** Credential returned by `resolveCredential`. */
interface Credential {
  account: ReturnType<AccountStore['active']>
  host: string
  port: number
  token: string
}

const conversationCache = new Map<string, string>()
const MAX_CACHE = 200

/** Failures that feed the limiter's backoff/cooldown ladder (PLAN §2.7). */
const RECORD_FAILURE_CODES = new Set<string>([CODES.RATE_LIMITED, CODES.GATEWAY_ERROR, CODES.TRANSPORT])

/** Bounded async event channel between the socket reader and the async generator. */
class EventChannel<T = unknown> {
  items: T[] = []
  waiters: Array<(result: IteratorResult<T>) => void> = []
  error: unknown = null
  done = false

  push(item: T): void {
    if (this.done) return
    const waiter = this.waiters.shift()
    if (waiter) waiter({ value: item, done: false })
    else this.items.push(item)
  }

  fail(error: unknown): void {
    if (this.done) return
    this.error = error
    this.done = true
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true })
  }

  close(): void {
    this.done = true
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true })
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift() as T, done: false })
        if (this.error) return Promise.reject(this.error)
        if (this.done) return Promise.resolve({ value: undefined, done: true })
        return new Promise<IteratorResult<T>>((resolve, reject) => {
          this.waiters.push((result) => {
            if (result.done && this.error) reject(this.error)
            else resolve(result)
          })
        })
      },
    }
  }
}

function id(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

function asMarvisError(err: unknown): MarvisError {
  return err instanceof MarvisError
    ? err
    : new MarvisError(CODES.INTERNAL, { detail: String((err as { message?: unknown } | null)?.message ?? err), cause: err })
}

export class MarvisAdapter {
  /** DSH always supplies the normalized config; the cast is type-only, runtime value is unchanged. */
  config: AdapterConfig
  home?: string
  locale: 'en' | 'zh-CN'
  deps: Required<Pick<AdapterDeps, 'resolveToken' | 'getWallet' | 'checkHealth' | 'Gateway' | 'flatten' | 'createStreamMapper'>> & AdapterDeps
  limiter: Limiter
  accountStore: AccountStore
  /** Last wallet seen (diagnostics only). */
  lastWallet: unknown

  constructor({ config, home, locale, deps = {} }: AdapterOptions = {}) {
    // Type-only cast: runtime value is exactly what DSH passed in (no default injection).
    this.config = config as AdapterConfig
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
    this.limiter = deps.limiter ?? new Limiter({ config: config as AdapterConfig, home, accountId: deps.accountId ?? 'acc_default' })
    // Accounts are the primary credential source when the store has an active record; an
    // empty store falls back to the v0.1 token chain (config > env > cache > CDP).
    this.accountStore = deps.accountStore ?? new AccountStore({ home, env: deps.env ?? process.env })
    /** Last wallet seen (diagnostics only). */
    this.lastWallet = null
  }

  /** @param {string} provider */
  providerInfo(provider: string) {
    return {
      id: provider,
      name: t(this.locale, 'providerName'),
      description: describeProvider({ config: this.config, home: this.home, locale: this.locale, accountStore: this.accountStore }),
    }
  }

  providerRetryPolicy() {
    // The gateway path has its own `MARVIS_*` vocabulary, so the host's default retry list
    // (`EMPTY_RESPONSE`/`RATE_LIMIT`/`SERVER`/`TIMEOUT`/`TRANSPORT`) matched none of it: a dropped
    // socket or a gateway hiccup was surfaced to the user with zero retries (audit F2). The
    // shape is flat because DSH takes this object verbatim — see `cloud-adapter.ts` for the
    // v1.20.0 incident where nesting it under `backoff` produced a NaN delay.
    return {
      mode: 'normal' as const,
      // v1.20.2: was a hard-coded 3, while `config.maxRetries` (clamped 0..5) was read by
    // nobody — the settings field looked live and did nothing (audit-docs F8).
    maxRetries: this.config.maxRetries,
      retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', CODES.TRANSPORT, CODES.TIMEOUT, CODES.GATEWAY_ERROR],
      initialDelayMs: 500,
      maxDelayMs: 10000,
      jitterRatio: 0.1,
    }
  }

  /**
   * Image pricing hook. The host calls this unconditionally from `token-meter`, automatic
   * compaction, spill policy and CUA — the base `LlmAdapter` defines it, so nothing checks that
   * a duck-typed adapter has it. Returning `undefined` is the documented "no separate image
   * pricing" answer and is what the base class returns.
   */
  imageRequestPricing() {
    return undefined
  }

  /**
   * Image request sizing hook. The host passes the original dimensions and expects the target
   * the adapter wants; not shrinking anything keeps the bytes the caller already has.
   */
  imageRequestTarget(_provider: string, _model: string, image: { width?: number; height?: number; bytes?: number }) {
    return { width: image?.width ?? 0, height: image?.height ?? 0, maxBytes: image?.bytes ?? 0 }
  }


  async listModels(provider: string) {
    return listModels(this.config, this.locale, { home: this.home, env: this.deps.env ?? process.env }).map((model) => ({ provider, ...model }))
  }

  async resolveModel(provider: string, model: string) {
    return resolveModel(provider, model, this.config as AdapterConfig, this.locale, { home: this.home, env: this.deps.env ?? process.env })
  }

  async prepareCall(provider: string, model: string, _signal?: AbortSignal) {
    const resolved = await this.resolveModel(provider, model)
    return {
      model: resolved,
      stream: (options: GenerateOptionsLike) => this.stream({ ...options, provider, model: resolved.id }),
    }
  }

  async *stream(options: GenerateOptionsLike): AsyncGenerator<StreamChunk> {
    const locale = this.locale
    let finished = false
    const finishError = function* (err: unknown): Generator<StreamChunk> {
      if (finished) return
      finished = true
      const detail = toFailure(err, locale) as ReturnType<typeof toFailure> & { providerCode?: string }
      // DSH only understands the mapped codes above; keep the Marvis code alongside it so
      // diagnostics (and the P4 simulation evidence) can tell COOLDOWN from RATE_LIMITED.
      if (err instanceof MarvisError && err.code !== CODES.ABORTED) detail.providerCode = err.code
      const failure = err instanceof MarvisError && err.code === CODES.ABORTED
        ? { kind: 'aborted', failure: detail }
        : { kind: 'error', failure: detail }
      yield { type: 'finish', reason: failure } as StreamChunk
    }
    if (options.signal?.aborted) {
      yield* finishError(new MarvisError(CODES.ABORTED))
      return
    }

    let gateway: Gateway | undefined
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    let totalTimer: ReturnType<typeof setTimeout> | undefined
    let lease: { release: () => void; waitedMs: number } | null = null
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
      lease = await this.limiter.acquire({ signal: options.signal })

      // Preflight is the only place where an account may be swapped (v0.5 pool policy,
      // lib/pool.js): health, quota and connect all run before the first `agent.run` frame,
      // so a switch here cannot hide a half-delivered answer. Anything after the first frame
      // is final — see the catch blocks below, which never rotate.
      //
      // The old v0.2 rule ("AUTH may rotate once, QUOTA and RATE_LIMITED never") is now the
      // policy file's default rather than a hard-coded branch: the user asked for the pool to
      // take over when the active account is out of credit or throttled.
      const policy = this.poolPolicy()
      let switches = 0
      for (;;) {
        try {
          const health = await this.checkHealthFor(credential)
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
      gateway.request('agent.run', payload, { timeoutMs: this.config.ackTimeoutMs }).catch((err: unknown) => {
        channel.fail(err instanceof MarvisError ? err : new MarvisError(CODES.GATEWAY_ERROR, { detail: String((err as { message?: unknown } | null)?.message ?? err), cause: err }))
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
        const usage = (mapper.usage ?? {}) as { inputTokens?: number; cacheReadTokens?: number; outputTokens?: number }
        await recordTurnUsage({
          file: usagePath({ home: this.home, config: this.config }),
          tokens: {
            input: usage.inputTokens,
            cacheRead: usage.cacheReadTokens,
            output: usage.outputTokens,
          },
          accountId: credential.account?.id,
          // Same attribution the cloud path records, so one ledger reads the same way whichever
          // provider spent the turn. Spelled literally rather than imported: `PROVIDER_ID` lives
          // in index.ts, which imports THIS module, so importing it back would be a cycle.
          attribution: 'marvis/' + 'default',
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
      const error = err instanceof MarvisError ? err : new MarvisError(CODES.INTERNAL, { detail: String((err as { message?: unknown } | null)?.message ?? err), cause: err })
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
   */
  async resolveCredential(): Promise<Credential> {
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
    const credential = await this.deps.resolveToken({ config: this.config as AdapterConfig, home: this.home, locale: this.locale })
    return {
      account: null,
      host: credential.host ?? this.config.gatewayHost,
      port: credential.port ?? this.config.gatewayPort,
      token: credential.token,
    }
  }

  checkHealthFor(credential: { host: string; port: number; token: string }) {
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
  poolPolicy(): Policy {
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
   */
  async rotateAccount(credential: Credential, error: MarvisError, policy: Policy): Promise<Credential | null> {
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
    appendActivity(this.home as string, 'switch', {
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

  async ensureConversation(gateway: Gateway, options: GenerateOptionsLike): Promise<string> {
    const reuse = this.config.reuseConversation !== false
    const key = options.sessionId ? String(options.sessionId) : ''
    if (reuse && key && !options.purpose) {
      const cached = conversationCache.get(key)
      if (cached) return cached
    }
    const title = key ? `DSH ${key.slice(0, 12)}` : 'DSH session'
    const { payload } = await gateway.request('conversations.create', { title }, { timeoutMs: this.config.ackTimeoutMs }) as {
      payload?: { conversation_id?: string; data?: { conversation_id?: string } }
    }
    const conversationId = payload?.conversation_id ?? payload?.data?.conversation_id
    if (!conversationId) {
      throw new MarvisError(CODES.GATEWAY_ERROR, { detail: 'conversations.create returned no conversation_id' })
    }
    if (reuse && key && !options.purpose) this.rememberConversation(key, conversationId)
    return conversationId
  }

  rememberConversation(key: string, conversationId: string): void {
    conversationCache.set(key, conversationId)
    if (conversationCache.size > MAX_CACHE) {
      const oldest = conversationCache.keys().next().value
      conversationCache.delete(oldest as string)
    }
  }

  /**
   * Per-model image switch: `customModels[].imageInput` overrides the provider-wide flag.
   */
  effectiveImageInput(model: string | undefined): boolean {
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
   */
  collectAttachments(messages: unknown, imageInput: boolean = this.config.imageInput): Array<{ type: string; mime_type: string; data: string }> {
    if (!imageInput || !Array.isArray(messages)) return []
    const attachments: Array<{ type: string; mime_type: string; data: string }> = []
    for (const turn of messages) {
      const blocks = Array.isArray((turn as { content?: unknown })?.content) ? (turn as { content: unknown[] }).content : []
      for (const block of blocks as Array<{
        type?: unknown
        data?: unknown
        image?: unknown
        source?: { data?: unknown; media_type?: unknown }
        mimeType?: unknown
        mediaType?: unknown
      }>) {
        if (block?.type !== 'image') continue
        const data = block.data ?? block.source?.data ?? block.image
        const mimeType = block.mimeType ?? block.mediaType ?? block.source?.media_type ?? 'image/png'
        if (typeof data === 'string' && data) attachments.push({ type: 'image', mime_type: mimeType as string, data })
        if (attachments.length >= 4) return attachments
      }
    }
    return attachments
  }
}

/** Test helper: reset the session→conversation map. */
export function resetConversationCache(): void {
  conversationCache.clear()
}
