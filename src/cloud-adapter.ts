/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * `marvis-cloud` provider: talk to Marvis's chat endpoint with the client closed.
 *
 * This is a SECOND provider next to `marvis` (docs/V1-CLIENT-ADJUDICATION.md-style ruling in
 * PLAN-CLOUD-V2 §1): the local gateway adapter is untouched, so its frozen call order and
 * its 1236 baseline tests are unaffected.
 *
 * Chunk contract is the same one `stream-map.ts` honours: indexes rise from 0, every
 * `block-start` is closed by exactly one `block-end`, `usage` precedes `finish`, `finish`
 * is last and its `reason` is an object.
 */

import { CODES, MarvisError, cloudMessageFor, contextOverflowDetail, overflowAdvice, toFailure } from './errors.js'
import { imageTargetFor, DEFAULT_MAX_REQUEST_BYTES, DEFAULT_MAX_REQUEST_PIXELS } from './cloud-images.js'
import { CloudClient, CLOUD_MAX_OUTPUT_TOKENS, estimateCloudTokens, readSse, toCloudUsage, TOKENS_PER_IMAGE } from './cloud-client.js'
import { clearRiskGuard, noteRiskBlock, riskRemainingMs } from './cloud-guard.js'
import { PaceAborted } from './cloud-pace.js'
import type { CloudMessage, CloudTool, CloudToolCall, RawUsage, Ticket } from './cloud-client.js'
import { readCredentials } from './cloud-credentials.js'
import { updateAccountTokens } from './cloud-accounts.js'
import type { CloudCredentials } from './cloud-credentials.js'
import { CLOUD_MODELS, CLOUD_DEFAULT_MODEL_ID, resolveCloudModel } from './cloud-models.js'
import type { CloudModel } from './cloud-models.js'
import { shouldRefresh, refreshToken, renewedExpiry as renewedExpiryOf } from './cloud-refresh.js'
import { checkBudgetFile, recordTurnUsage, usagePath } from './usage.js'
import type { DshFailure } from './errors.js'
import type { DshTokenUsage } from './protocol.js'
import { cloudSwitchableOn } from './cloud-pool.js'
import type { ContextRescue, RescueAgent } from './context-rescue.js'
import { RESCUE_MAX_ROUNDS } from './context-rescue.js'
import {
  FOLD_CHUNK_FRACTION,
  FOLD_MAX_ROUNDS,
  FOLD_TARGET_FRACTION,
  applyFold,
  isSafeCut,
  isToolBalanced,
  oversizedIndexes,
  pinnedIndexes,
  summarizeInstruction,
} from './local-fold.js'
import type { FoldableMessage } from './local-fold.js'

export const CLOUD_PROVIDER_ID = 'marvis-cloud'

/**
 * The one place a catalogue entry becomes the descriptor DSH receives.
 *
 * `listModels` and `resolveModel` used to spell this object out twice; the two copies drifted
 * once already (the `inputModalities` key existed in one and not the other, and the host then
 * refused every image). One function means one answer.
 *
 * `inputModalities` is stated explicitly rather than omitted: DSH reads an absent value as
 * UNKNOWN and refuses image input for an unknown route, so a model that can take pictures must
 * say so before a single byte is sent (v1.20 audit).
 */
function modelDescriptor(provider: string, model: CloudModel) {
  return {
    provider,
    id: model.id,
    name: model.name,
    description: model.description,
    context: { contextWindow: model.contextWindow },
    // Never derived from contextWindow: the endpoint rejects large output ceilings for real
    // DSH bodies (CLOUD-FACTS §16).
    defaultMaxTokens: model.maxTokens,
    inputModalities: model.vision ? ['text', 'image'] : ['text'],
  }
}

/** Fallbacks matching `config.ts` DEFAULTS; kept here so a bare unit test still has a ceiling. */
const CLOUD_REQUEST_TIMEOUT_MS = 180_000
const CLOUD_IDLE_TIMEOUT_MS = 60_000

function positiveOr(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

// ---- chunk shapes (self-contained so DTS can name them) ---------------------

interface CloudBlockStart {
  type: 'block-start'
  index: number
  blockType: 'text' | 'reasoning' | 'tool-call'
}
interface CloudBlockEnd {
  type: 'block-end'
  index: number
  block:
    | { type: 'text' | 'reasoning'; text: string }
    | { type: 'tool-call'; id: string; name: string; arguments: string }
}
interface CloudTextDelta {
  type: 'text-delta'
  index: number
  text: string
}
interface CloudReasoningDelta {
  type: 'reasoning-delta'
  index: number
  text: string
}
interface CloudToolCallDelta {
  type: 'tool-call-delta'
  index: number
  id: string
  name?: string
  argumentsDelta: string
}
interface CloudUsageChunk {
  type: 'usage'
  usage: DshTokenUsage
}
interface CloudFinishStop {
  type: 'finish'
  reason: { kind: 'stop' } | { kind: 'tool-calls' } | { kind: 'max-tokens' }
}
interface CloudFinishError {
  type: 'finish'
  reason: { kind: 'error' | 'aborted'; failure: DshFailure & { providerCode?: string } }
}
export type CloudStreamChunk =
  | CloudBlockStart
  | CloudBlockEnd
  | CloudTextDelta
  | CloudReasoningDelta
  | CloudToolCallDelta
  | CloudUsageChunk
  | CloudFinishStop
  | CloudFinishError

// ---- DSH input shapes (structural, no host imports) -------------------------

/** A DSH content block, narrowed to what this adapter reads. */
interface ContentBlockLike {
  type?: string
  text?: string
  id?: string
  name?: string
  arguments?: string
  toolCallId?: string
  content?: unknown
  /** Legacy inline image payloads (the local adapter accepts the same shapes). */
  data?: string
  image?: string
  source?: { data?: string; media_type?: string }
  mimeType?: string
  mediaType?: string
  /** The durable reference DSH puts on every image block; the resolver needs width/height to
   *  pick a projection, so the whole ref is forwarded instead of just the id. */
  attachment?: {
    mediaType?: string
    attachmentId?: string
    bytes?: number
    width?: number
    height?: number
    [field: string]: unknown
  }
  /** DSH marks a failed tool result; OpenAI has no equivalent field, but the shape must
   *  survive so a caller can decide what to do with it. */
  isError?: boolean
  /**
   * DSH clears the bytes of an image that compaction has offloaded and leaves only the text
   * summary behind. When *every* block in a message is offloaded there is nothing left to
   * send, which is a different situation from a dropped image: the host removed it on purpose.
   */
  offloaded?: boolean
}

interface MessageLike {
  role?: string
  content?: unknown
  [field: string]: unknown
  /**
   * A real DSH tool turn is `{ role: 'tool', toolCallId, content: [text...] }` — the call id
   * lives on the message, not inside a `tool-result` block (v1.20 audit, 750/750 turns).
   */
  toolCallId?: string
  isError?: boolean
}

interface ToolSchemaLike {
  name?: string
  description?: string
  parameters?: unknown
}

interface GenerateOptionsLike {
  provider?: string
  model?: string
  system?: string
  messages?: MessageLike[]
  temperature?: number
  maxTokens?: number
  tools?: ToolSchemaLike[]
  signal?: AbortSignal
  sessionId?: string
  purpose?: string
}

/**
 * One conversation's credential view (v1.24.3).
 *
 * `override` is the account a fallback moved this call onto; `last` is the credential the call
 * actually used, kept so the ledger can attribute the turn. Both used to live on the adapter,
 * which is a singleton — see the field comment in `CloudAdapter`.
 */
export interface CallContext {
  override: CloudCredentials | null
  last: CloudCredentials | null
}

/** A fresh, empty context. One per `stream()` call. */
export function newCallContext(): CallContext {
  return { override: null, last: null }
}

export interface CloudAdapterOptions {
  credentials?: () => CloudCredentials
  fetchImpl?: typeof fetch
  /** Injectable for tests: skips the real beacon addon when minting a ticket. */
  mint?: (credentials: CloudCredentials, model: string) => Ticket
  /** Injectable for tests: skips the real renewal round-trip. */
  refresh?: (credentials: CloudCredentials) => Promise<{ ok: boolean; expiresInSeconds: number; accessToken: string; tokenChanged: boolean }>
  /** Injectable for tests: the clock the refresh cooldown is measured against. */
  now?: () => number
  locale?: 'zh-CN' | 'en'
  /**
   * Normalised config + home, only for the local daily budget gate and the usage ledger.
   * Both are optional so unit tests can construct the adapter without a state directory;
   * when `config` is absent the gate and the ledger are skipped entirely.
   */
  config?: Record<string, unknown>
  home?: string
  /** Observes a failed write-back of a renewed token; tests inject it, production logs nothing. */
  onRenewalPersistError?: (err: unknown) => void
  /**
   * Switch to another account after a call was refused for an account-level reason (auth,
   * quota, rate limit) *before any output was produced*. Returns the next credential, or null
   * when the pool has nobody left. `tried` carries the openids this call already burned, so the
   * same failing account is never picked twice in one turn. Absent in a bare unit test, where
   * there is only one account.
   */
  rotate?: (failed: CloudCredentials, error: MarvisError, tried: readonly string[]) => CloudCredentials | null
  /** Observes a successful switch, for the console's activity log. */
  onSwitch?: (from: CloudCredentials, to: CloudCredentials, error: MarvisError) => void
  /**
   * A sentence to append to a QUOTA failure (v1.24.32).
   *
   * `402 / 3000001` says "no credit" and stops there, but whether the operator has anywhere to
   * go depends on a policy the adapter does not read: with auto-switch off, seven funded accounts
   * sat in the vault while the error read like a dead end. The caller owns that knowledge, so it
   * hands back one sentence -- or null when there is nothing worth saying.
   */
  quotaHint?: () => string | null
  /**
   * Whether a provider code should move the call to another account.
   *
   * The three console switches (auto switch / switch on quota / switch on rate limit) live in
   * the pool policy. v1.19 read that policy only to size the bench, so turning automatic
   * switching off still switched accounts — the switches were decorative (v1.20 audit).
   */
  switchableOn?: (code: string) => boolean
  /** How many accounts one call may try. Defaults to the config's `maxSwitchesPerCall`. */
  maxSwitchesPerCall?: number
  /** Observes the exact moment the endpoint refused the machine with a risk-control code. */
  onRiskBlock?: (at: number) => void
  /** Observes the first success after a risk block, which closes the recorded window. */
  onRiskClear?: (at: number) => void
  /** Optional override for the host retry budget; falls back to `config.maxRetries`. */
  maxRetries?: number
  /**
   * Resolve one durable image attachment to bytes.
   *
   * DSH hands adapters a durable reference (`{ type: 'image', attachment: { attachmentId } }`),
   * never inline base64 — the host's `attachments` service is the only way to read it. Without
   * this hook the adapter has nothing to forward, which is why v1.19 silently dropped every
   * pasted image. Returns null when the reference cannot be resolved.
   */
  resolveImage?: (
    ref: { attachmentId?: string; mediaType?: string; [field: string]: unknown },
    signal?: AbortSignal,
  ) => Promise<{ data: string; mediaType: string } | null>
  /**
   * Whether the adapter should emit `reasoning` blocks. DSH's own setting, previously honoured
   * only on the local gateway path (v1.20 audit: zero occurrences in this file).
   */
  showReasoning?: boolean
  /**
   * Machine-wide pacing gate for the cloud endpoint (v1.24).
   *
   * Absent in a bare unit test, where the injected `fetchImpl` is already the whole story.
   * In production `index.ts` passes one process-wide `CloudPacer`, so concurrent turns share
   * the same window instead of each holding its own.
   */
  pace?: (signal?: AbortSignal) => Promise<unknown>
  /**
   * Release a slot claimed by `pace`.
   *
   * `sent: true` means the request is leaving now, so the interval restarts here. `false` means
   * it never left (mint failed, the turn was cancelled) and the reservation should just lapse.
   */
  paceSettle?: (id: unknown, sent: boolean) => void
  /**
   * Report a server-supplied rate limit to the gate (v1.24.39).
   *
   * Called with the 429's `retryAfterMs` so every concurrent turn waits, not only the one DSH
   * will retry. Fire-and-forget: reporting is best-effort bookkeeping and must never change the
   * error the user actually sees.
   */
  paceRateLimit?: (retryAfterMs: number) => void
  /**
   * Resolve the host-side context-overflow rescue.
   *
   * v1.28.7 restored this. v1.28.0 deleted it on the belief that billion-context folds history
   * for every provider. It does not: billion-context only takes over compression when the model
   * exposes an HTTP `baseUrl` it can proxy (measured in its own `ownsCompaction`: no proxy base
   * means `return false`). Marvis registers models with no `baseUrl`, so bili declines — while
   * its bundle patch simultaneously sets `compaction-basic.auto: false`. The result on a Marvis
   * conversation was that NEITHER side folded anything: the session ran until the window filled
   * and every later turn was refused.
   *
   * The host's `compaction` SERVICE stays mounted when only its auto trigger is disabled, so
   * `compactRegion` is still callable. That is the seam this uses.
   */
  resolveContextRescue?: () => ContextRescue | undefined
  /**
   * Resolve the live agent for a session, so a successful fold can re-derive the request
   * messages from the smaller surface. Absent in a bare unit test.
   */
  resolveAgent?: (sessionId: string) => RescueAgent | undefined
  /**
   * Whether the rescue may run; read live so a settings write applies to the next request.
   * Absent means enabled, because a session that cannot fold is stuck forever.
   */
  rescueEnabled?: () => boolean
}

const LOCALE_NAME = { 'zh-CN': 'Marvis 云端（免客户端）', en: 'Marvis Cloud (client-free)' }
/**
 * How long a refused refresh is remembered, in milliseconds.
 *
 * A refresh that answers "no" (401, a revoked refresh token, or the risk layer refusing this
 * machine) will answer "no" to the next turn too. Retrying it per turn adds one HTTPS request to
 * every conversation on the one path whose refusal is triggered by request density — the
 * 2026-12-01 block had eight dead accounts issuing an extra request per turn while already
 * being throttled. `cloud-renewer.ts` learned this in v1.16; the per-turn path did not.
 *
 * Thirty minutes, not forever: a revoked token can be renewed by signing in again, and the
 * console's "check sign-in" button should then work immediately rather than wait out a day.
 */
export const REFRESH_COOLDOWN_MS = 30 * 60 * 1000

/** Whether a recorded failure instant still suppresses another attempt. */
export function refreshCoolingDown(failedAt: number | undefined, nowMs: number): boolean {
  if (typeof failedAt !== 'number' || !Number.isFinite(failedAt) || failedAt <= 0) return false
  const elapsed = nowMs - failedAt
  // A clock that moved backwards must not pin the cooldown forever: treat it as elapsed.
  if (elapsed < 0) return false
  return elapsed < REFRESH_COOLDOWN_MS
}

const LOCALE_DESC = {
  'zh-CN': '直接调用 Marvis 云端对话端点：不需要本地 Marvis 客户端运行，凭据与票据来自本机已登录的客户端。',
  en: 'Calls the Marvis cloud chat endpoint directly: no local Marvis client needs to run; credentials and tickets come from a previous sign-in on this machine.',
}

export class CloudAdapter {
  readonly #credentials: () => CloudCredentials
  /** Transport dependencies shared by every per-call client. */
  readonly #clientDeps: { fetchImpl?: typeof fetch; mint?: (credentials: CloudCredentials, model: string) => Ticket }
  readonly #refresh: (credentials: CloudCredentials) => Promise<{ ok: boolean; expiresInSeconds: number; accessToken: string; tokenChanged: boolean }>
  readonly #locale: 'zh-CN' | 'en'
  /** Local daily budget gate + usage ledger; absent when no config was injected (unit tests). */
  readonly #config: Record<string, unknown> | undefined
  readonly #home: string | undefined
  readonly #onRenewalPersistError: ((err: unknown) => void) | undefined
  readonly #rotate: ((failed: CloudCredentials, error: MarvisError, tried: readonly string[]) => CloudCredentials | null) | undefined
  readonly #switchableOn: ((code: string) => boolean) | undefined
  readonly #onSwitch: ((from: CloudCredentials, to: CloudCredentials, error: MarvisError) => void) | undefined
  readonly #quotaHint: (() => string | null) | undefined
  readonly #maxSwitches: number
  readonly #resolveImage: ((ref: { attachmentId?: string; mediaType?: string }, signal?: AbortSignal) => Promise<{ data: string; mediaType: string } | null>) | undefined
  /** DSH's "show reasoning" preference; absent means the DSH default (false). */
  readonly #showReasoning: boolean
  readonly #maxRetries: number
  /** Host-side overflow rescue (v1.28.7). Undefined keeps the pre-rescue behaviour. */
  readonly #resolveContextRescue: (() => ContextRescue | undefined) | undefined
  /** Live agent lookup, so a fold can re-derive the request from the smaller surface. */
  readonly #resolveAgent: ((sessionId: string) => RescueAgent | undefined) | undefined
  /** Whether the rescue may run; read per request so a settings write applies immediately. */
  readonly #rescueEnabled: () => boolean
  /**
   * v1.20: the cloud route ran without any timeout — a stalled socket held a turn open until
   * the user killed it. The same two numbers the gateway path honours (config.ts) now apply
   * here: a whole-request ceiling and an idle gap between frames.
   */
  readonly #requestTimeoutMs: number
  readonly #idleTimeoutMs: number
  /**
   * v1.24.3: switch state is per CALL, not per adapter. One adapter serves every conversation in
   * the process, so an instance field meant conversation A's fallback account silently served
   * conversation B's next request — and whichever call finished first cleared the other's switch.
   */
  /**
   * Machine-wide pacing gate (v1.24). The cloud endpoint's risk control counts the *machine*,
   * not the account (8 accounts, 4 models and 3 login types were all refused inside the same
   * minute), so one process-wide gate — not one per call — is the only shape that helps.
   */
  readonly #pace: ((signal?: AbortSignal) => Promise<unknown>) | undefined
  readonly #paceSettle: ((id: unknown, sent: boolean) => void) | undefined
  /** Told the machine-wide gate about a 429 so concurrent turns back off too. */
  readonly #paceRateLimit: ((retryAfterMs: number) => void) | undefined
  /** Observes a risk block so the console can show the last window, not just "right now". */
  readonly #onRiskBlock: ((at: number) => void) | undefined
  /** Observes recovery, which closes the recorded window. */
  readonly #onRiskClear: ((at: number) => void) | undefined
  /**
   * When the last refresh attempt was refused, per openid (v1.24.1). Keyed by account because a
   * dead account must not silence renewal for the healthy ones.
   */
  readonly #refreshFailedAt = new Map<string, number>()
  /**
   * Renewals currently in flight, keyed by openid (v1.24.3).
   *
   * Two conversations on the same account both read the same lease and both decide it is due.
   * Before this, both asked the refresh endpoint: two requests where one would do, on the path
   * whose refusal is triggered by density, and two replies that can disagree — the later write
   * then replacing a newer token with an older one. Sharing the promise makes the second caller
   * observe the first call's answer, including a refusal.
   */
  readonly #refreshInFlight = new Map<string, Promise<{ ok: boolean; expiresInSeconds: number; accessToken: string; tokenChanged: boolean }>>()
  /** Clock for the refresh cooldown; injectable so a test does not have to wait 30 minutes. */
  readonly #now: () => number
  constructor(options: CloudAdapterOptions = {}) {
    this.#credentials = options.credentials ?? (() => readCredentials())
    // v1.24.3: the client is built per call (see `#makeClient`) so its credential closure belongs
    // to one conversation. Only these dependencies are shared.
    this.#clientDeps = {
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.mint ? { mint: options.mint } : {}),
    }
    this.#refresh = options.refresh ?? ((credentials) => refreshToken(credentials))
    this.#now = options.now ?? Date.now
    this.#locale = options.locale ?? 'en'
    this.#config = options.config
    this.#home = options.home
    this.#onRenewalPersistError = options.onRenewalPersistError
    this.#rotate = options.rotate
    this.#switchableOn = options.switchableOn
    this.#onSwitch = options.onSwitch
    this.#quotaHint = options.quotaHint
    // The explicit option wins over the normalised config: tests inject a ceiling without
    // building a whole config object, and a caller that passes both means the narrower one.
    const configured = Number(options.maxSwitchesPerCall ?? options.config?.maxSwitchesPerCall)
    this.#maxSwitches = Number.isFinite(configured) ? Math.max(0, Math.min(5, Math.trunc(configured))) : 2
    this.#resolveImage = options.resolveImage
    // The explicit option wins over the normalised config for the same reason as above:
    // unit tests build an adapter without a whole config object.
    const reasoning = options.showReasoning ?? options.config?.showReasoning
    this.#showReasoning = reasoning === true
    const retries = Number(options.maxRetries ?? options.config?.maxRetries)
    this.#maxRetries = Number.isFinite(retries) && retries >= 0 ? Math.min(5, Math.floor(retries)) : 1
    this.#resolveContextRescue = options.resolveContextRescue
    this.#resolveAgent = options.resolveAgent
    // Default ON. A session over the window with no way to fold is stuck permanently, so the
    // safe default is to try; the caller can still turn it off explicitly.
    this.#rescueEnabled = options.rescueEnabled ?? (() => true)
    this.#requestTimeoutMs = positiveOr(options.config?.requestTimeoutMs, CLOUD_REQUEST_TIMEOUT_MS)
    this.#idleTimeoutMs = positiveOr(options.config?.idleTimeoutMs, CLOUD_IDLE_TIMEOUT_MS)
    this.#pace = options.pace
    this.#paceSettle = options.paceSettle
    this.#paceRateLimit = options.paceRateLimit
    this.#onRiskBlock = options.onRiskBlock
    this.#onRiskClear = options.onRiskClear
  }

  providerInfo(provider: string) {
    return { id: provider, name: LOCALE_NAME[this.#locale], description: LOCALE_DESC[this.#locale] }
  }

  /**
   * DSH's retry gate only knows its own code vocabulary (`EMPTY_RESPONSE`, `RATE_LIMIT`,
   * `SERVER`, `TIMEOUT`, `TRANSPORT`). Our transport/超时/gateway codes were passed through
   * untouched, so a dropped socket — the single most common failure of this endpoint — was
   * never retried (v1.20 audit: 0 `llm/retry` events across 753 steps). Listing them here is
   * what makes a retry possible at all; the backoff shape is DSH's documented default.
   */
  providerRetryPolicy() {
    // DSH takes this object verbatim (`adapter.providerRetryPolicy(provider) ?? fallback`) — it
    // never runs `resolveRetryPolicy()` over a non-nullish answer. That helper returns a FLAT
    // policy (`initialDelayMs`/`maxDelayMs`/`jitterRatio` at the top level), and `dsh-llm-retry`
    // reads `policy.initialDelayMs` directly. v1.20.0 nested them under `backoff`, so the delay
    // became NaN, the `llm/retry` session event failed the lossless-JSON guard, and the turn died
    // with `session event "llm/retry" carries non-JSON-serializable data`.
    return {
      mode: 'normal' as const,
      // v1.20.2: fed from the config field (clamped 0..5, default 1) instead of a constant.
    maxRetries: this.#maxRetries,
      // `CODES.INTERNAL` is deliberately absent: `toFailure` folds every non-MarvisError into it,
      // so listing it retried deterministic plugin bugs five times (15.5 s of delay before the
      // user saw an error that was never going to heal) — audit-host-contracts F3.
      // v1.21: a risk block is the one failure where retrying immediately is the worst thing
      // we can do — the block is triggered by request density, so the host's exponential
      // backoff (500 ms → 10 s) is exactly the right response. Rotating accounts is NOT: see
      // cloud-pool.ts, where a risk block is excluded from the default switch set.
      retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', CODES.TRANSPORT, CODES.TIMEOUT, CODES.GATEWAY_ERROR, CODES.RISK_BLOCKED],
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
  imageRequestPricing(_provider?: string, model?: string) {
    // v1.25.0: charge the host's token meter the SAME flat visual price the pre-flight
    // estimator uses (TOKENS_PER_IMAGE), so meter, compaction pressure and the wire guard
    // agree about one picture. A text-only route forwards no pixels, so it keeps the
    // documented "no separate pricing" answer and the host's neutral heuristic.
    let vision = true
    if (typeof model === 'string' && model.length > 0) {
      try {
        vision = resolveCloudModel(model).vision
      } catch {
        vision = false
      }
    }
    if (!vision) return undefined
    return {
      priceImages(images: ReadonlyArray<{ offloaded?: boolean }>) {
        // One price per occurrence, in order — the meter fails loud on a count mismatch.
        // An offloaded image ships only its text summary, which the meter already prices.
        return images.map((image) => ({ visualTokens: image?.offloaded === true ? 0 : TOKENS_PER_IMAGE, text: '' }))
      },
    }
  }

  /**
   * Image request sizing hook. Must answer the SAME projection the request serializer uses
   * (cloud-images `imageTargetFor`: aspect-preserving fit into 4_194_304 pixels, 1 MiB cap) —
   * the host derives screenshot coordinate mapping and its projection cache key from this
   * target, so answering "original size" while sending a shrunk image mis-maps every click
   * and re-encodes every turn (v1.25.0). Unknown dimensions keep the verbatim-read fallback.
   */
  imageRequestTarget(_provider: string, _model: string, image: { width?: number; height?: number; bytes?: number }) {
    const target = imageTargetFor(image, DEFAULT_MAX_REQUEST_BYTES, DEFAULT_MAX_REQUEST_PIXELS)
    if (target) return target
    return { width: image?.width ?? 0, height: image?.height ?? 0, maxBytes: image?.bytes ?? 0 }
  }

  async listModels(provider: string) {
    return CLOUD_MODELS.map((model) => modelDescriptor(provider, model))
  }

  async resolveModel(provider: string, model: string) {
    return modelDescriptor(provider, resolveCloudModel(model))
  }

  async prepareCall(provider: string, model: string, _signal?: AbortSignal) {
    const resolved = await this.resolveModel(provider, model)
    return {
      model: resolved,
      stream: (options: GenerateOptionsLike) => this.stream({ ...options, provider, model: resolved.id }),
    }
  }

  /**
   * Convert DSH content blocks into OpenAI-shaped message content.
   *
   * `images` maps a durable `attachmentId` to bytes the caller already read from the host's
   * attachment service. A block carrying an unresolvable `attachment` is reported through
   * `droppedImage` instead of being silently skipped.
   */
  toCloudContent(
    blocks: unknown,
    images?: ReadonlyMap<string, { data: string; mediaType: string }>,
    forwardToolImages = false,
  ): {
    content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>
    hasImage: boolean
    droppedImage: boolean
  } {
    if (typeof blocks === 'string') return { content: blocks, hasImage: false, droppedImage: false }
    // An offloaded image block still carries its text summary; the host cleared the bytes on
    // purpose to keep the history small. Forward the summary instead of dropping the turn
    // silently (audit-images F1).
    if (Array.isArray(blocks) && (blocks as ContentBlockLike[]).some((b) => b?.offloaded === true)) {
      const kept = (blocks as ContentBlockLike[]).filter((b) => b?.offloaded !== true)
      const inner = this.toCloudContent(kept, images, forwardToolImages)
      return { content: inner.content, hasImage: inner.hasImage, droppedImage: inner.droppedImage }
    }
    if (!Array.isArray(blocks)) return { content: '', hasImage: false, droppedImage: false }
    const parts: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = []
    let hasImage = false
    let droppedImage = false
    for (const raw of blocks as ContentBlockLike[]) {
      if (!raw || typeof raw !== 'object') continue
      switch (raw.type) {
        case 'text':
          if (typeof raw.text === 'string' && raw.text) parts.push({ type: 'text', text: raw.text })
          break
        case 'reasoning':
          // Reasoning is never prompt material.
          break
        case 'tool-call':
          // Tool calls in history are re-expressed by the caller as assistant.tool_calls;
          // a bare block here has no OpenAI equivalent, so it degrades to text.
          if (typeof raw.name === 'string') {
            parts.push({ type: 'text', text: `[tool call ${raw.name}] ${raw.arguments ?? ''}` })
          }
          break
        case 'tool-result': {
          const inner = this.toCloudContent(raw.content, images, forwardToolImages)
          if (typeof inner.content === 'string') parts.push({ type: 'text', text: inner.content })
          else parts.push(...inner.content)
          if (inner.hasImage) hasImage = true
          if (inner.droppedImage) droppedImage = true
          break
        }
        case 'image': {
          // Real DSH history carries a durable reference, never inline base64. The bytes come
          // from the host's attachment service (resolved by `#resolveImages` before this runs);
          // legacy inline payloads are still accepted so old transcripts keep working.
          const ref = raw.attachment
          const resolved = ref && typeof ref.attachmentId === 'string' ? images?.get(ref.attachmentId) : undefined
          const data = resolved?.data ?? raw.data ?? raw.source?.data ?? raw.image
          const mime = resolved?.mediaType ?? raw.mimeType ?? raw.mediaType ?? raw.source?.media_type ?? ref?.mediaType ?? 'image/png'
          if (typeof data === 'string' && data) {
            hasImage = true
            const url = data.startsWith('data:') ? data : `data:${mime};base64,${data}`
            parts.push({ type: 'image_url', image_url: { url } })
          } else if (forwardToolImages) {
            // v1.25.0: inside a tool reply on a vision route an unreadable picture keeps the
            // old visible placeholder — degrading one screenshot must not kill the turn.
            parts.push({ type: 'text', text: '[image produced by a tool — not forwarded]' })
          } else {
            // Never silent: an image the caller cannot forward must be visible to the caller,
            // otherwise the model answers a question about a picture it never received.
            droppedImage = true
          }
          break
        }
        default:
          if (typeof raw.text === 'string' && raw.text) parts.push({ type: 'text', text: raw.text })
      }
    }
    if (parts.length === 0) return { content: '', hasImage, droppedImage }
    if (parts.length === 1 && parts[0]!.type === 'text') return { content: parts[0]!.text, hasImage, droppedImage }
    return { content: parts, hasImage, droppedImage }
  }

  /**
   * Assemble the OpenAI message list from DSH messages (+ optional system prompt).
   *
   * The endpoint refuses to host a `role:"system"` turn whose text looks like a persona
   * ("You are an AI agent ..." — which is exactly how DSH's own system prompt begins) and can
   * answer `4100406` instead of the answer (CLOUD-FACTS §18). That is a request-shape problem,
   * not auth, so we fold every system fragment into the first user turn up front: deterministic,
   * no wasted round trip, and the 4100406 retry in cloud-client becomes a safety net rather than
   * the primary path.
   *
   * (`3000101 invalid parameter` used to be documented here as "two system turns". Measured
   * 2026-12 against the live endpoint, it is the context-window refusal: 900039 prompt tokens
   * pass, 1.09M fail. See `estimateCloudTokens` and the guard in `#streamImpl`.)
   */
  toCloudMessages(options: GenerateOptionsLike, images?: ReadonlyMap<string, { data: string; mediaType: string }>): CloudMessage[] {
    return this.#buildMessages(options, images).messages
  }

  /**
   * The real builder. Separate from `toCloudMessages` so the public, historically-array-returning
   * method keeps its shape for existing callers while the stream can also learn whether any
   * image actually survived conversion.
   */
  #buildMessages(
    options: GenerateOptionsLike,
    images?: ReadonlyMap<string, { data: string; mediaType: string }>,
  ): { messages: CloudMessage[]; hasImage: boolean; droppedImage: boolean } {
    // v1.25.0: a screenshot produced by a tool is a real picture the model should see. On a
    // vision route the tool reply carries OpenAI multimodal parts (the same shape pi-ai's
    // userContent() builds for tool results); a text-only route keeps the F2 placeholder —
    // JSON.stringify of a data URL used to ship the base64 twice and break the window.
    let forwardToolImages = false
    try {
      forwardToolImages = resolveCloudModel(options.model ?? CLOUD_DEFAULT_MODEL_ID).vision
    } catch {
      forwardToolImages = false
    }
    const out: CloudMessage[] = []
    let hasImage = false
    let droppedImage = false
    const systems: string[] = []
    const system = typeof options.system === 'string' && options.system.length > 0 ? options.system : ''
    if (system) systems.push(system)
    const messages = Array.isArray(options.messages) ? options.messages : []
    for (const message of messages) {
      const role = message?.role === 'assistant' ? 'assistant' : message?.role === 'system' ? 'system' : 'user'
      const blocks = Array.isArray(message?.content) ? (message.content as ContentBlockLike[]) : []
      // A user-role message whose only block is a tool-result is a tool reply in OpenAI terms.
      const toolResults = blocks.filter((b) => b?.type === 'tool-result')
      const others = blocks.filter((b) => b?.type !== 'tool-result')
      if (toolResults.length > 0) {
        for (const block of toolResults) {
          const inner = this.toCloudContent(block.content, images, forwardToolImages)
          out.push({
            role: 'tool',
            tool_call_id: typeof block.toolCallId === 'string' ? block.toolCallId : '',
            content: forwardToolImages && Array.isArray(inner.content) ? inner.content : this.#toolText(inner.content),
          })
        }
        if (others.length === 0) continue
      }
      // The real host sends a tool turn as `{ role: 'tool', toolCallId, content: [text] }`.
      // The legacy shape above (a user message whose block is `tool-result`) still works, but
      // it is not what DSH produces — every audited turn took this branch instead.
      if (message?.role === 'tool') {
        const { content: toolContent } = this.toCloudContent(blocks, images, forwardToolImages)
        out.push({
          role: 'tool',
          tool_call_id: typeof message.toolCallId === 'string' ? message.toolCallId : '',
          content: forwardToolImages && Array.isArray(toolContent) ? toolContent : this.#toolText(toolContent),
          ...(message.isError === true ? { is_error: true } : {}),
        })
        continue
      }
      const toolCalls: CloudToolCall[] = blocks
        .filter((b) => b?.type === 'tool-call' && typeof b.id === 'string' && typeof b.name === 'string')
        .map((b) => ({ id: b.id as string, type: 'function', function: { name: b.name as string, arguments: typeof b.arguments === 'string' ? b.arguments : '{}' } }))
      if (role === 'assistant' && toolCalls.length > 0) {
        // A tool-call block is re-expressed structurally, so it must not ALSO degrade into
        // placeholder text: sending both would show the model a fake call next to the real one.
        const textOnly = others.filter((b) => b?.type !== 'tool-call')
        const { content: assistantText } = this.toCloudContent(textOnly, images)
        out.push({
          role: 'assistant',
          content: typeof assistantText === 'string' && assistantText.length > 0 ? assistantText : null,
          tool_calls: toolCalls,
        })
        continue
      }
      const converted = this.toCloudContent(others.length > 0 ? others : blocks, images)
      const content = converted.content
      if (converted.hasImage) hasImage = true
      if (converted.droppedImage) droppedImage = true
      if (role === 'system') {
        // Never emit a system turn; collect its text for the fold below.
        const text = typeof content === 'string' ? content : JSON.stringify(content)
        if (text.length > 0) systems.push(text)
        continue
      }
      if (typeof content === 'string' && content.length === 0 && role !== 'assistant') continue
      out.push({ role, content })
    }
    if (systems.length > 0) this.#foldSystemPrefix(out, systems.join('\n\n'))
    return { messages: out, hasImage, droppedImage }
  }

  /**
   * A tool reply is a single string field in OpenAI, so an image produced by a tool cannot be
   * forwarded as a picture: it used to become `JSON.stringify` of the data URL, which ships the
   * base64 twice over (~388k tokens for a 1 MiB screenshot) and breaks the 44k window. Replace
   * it with a short marker and let the model ask for a different model if it needs to see it
   * (audit-images F2).
   */
  #toolText(
    content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>,
  ): string {
    if (typeof content === 'string') return content
    return content
      .map((part) => (part.type === 'text' ? part.text : '[image produced by a tool — not forwarded]'))
      .join('\n')
  }

  /** Prepend the collected system text to the first user turn (or create one). */
  #foldSystemPrefix(messages: CloudMessage[], prefix: string): void {
    if (prefix.length === 0) return
    const firstUser = messages.find((m) => m.role === 'user')
    if (!firstUser) {
      messages.unshift({ role: 'user', content: prefix })
      return
    }
    if (typeof firstUser.content === 'string') {
      firstUser.content = firstUser.content.length > 0 ? `${prefix}\n\n${firstUser.content}` : prefix
      return
    }
    if (Array.isArray(firstUser.content)) {
      firstUser.content = [{ type: 'text', text: prefix }, ...firstUser.content]
      return
    }
    firstUser.content = prefix
  }

  /**
   * Read every durable image the message list references, through the host hook.
   *
   * DSH passes `{ type: 'image', attachment: { attachmentId } }` and nothing else — the bytes
   * live in the attachment store. Returning an empty map when no hook was supplied keeps unit
   * tests working and makes the "dropped image" path explicit rather than invisible.
   */
  async #resolveImages(
    options: GenerateOptionsLike,
    signal?: AbortSignal,
    cache?: Map<string, { data: string; mediaType: string } | null>,
  ): Promise<Map<string, { data: string; mediaType: string }>> {
    const resolved = new Map<string, { data: string; mediaType: string }>()
    if (!this.#resolveImage) return resolved
    const messages = Array.isArray(options.messages) ? options.messages : []
    const seen = new Set<string>()
    // v1.25.0: walk nested tool-result content too. The old scan only looked at TOP-LEVEL
    // image blocks, so a screenshot inside a tool reply was never read from the store even
    // on a vision route — the single biggest "the model never saw my picture" hole.
    const resolveImage = this.#resolveImage
    const visit = async (blocks: readonly ContentBlockLike[]): Promise<void> => {
      for (const block of blocks) {
        if (block?.type === 'tool-result' && Array.isArray(block.content)) {
          await visit(block.content as ContentBlockLike[])
          continue
        }
        if (block?.type !== 'image') continue
        const id = block.attachment?.attachmentId
        if (typeof id !== 'string' || !id || seen.has(id)) continue
        seen.add(id)
        // A per-call cache keeps the fold from re-reading (and possibly re-encoding) the same
        // attachment on every planning round. A null entry records "already tried, unreadable",
        // so a broken attachment is not retried dozens of times either.
        if (cache?.has(id) === true) {
          const cached = cache.get(id)
          if (cached) resolved.set(id, cached)
          continue
        }
        try {
          const bytes = await resolveImage({ ...block.attachment, attachmentId: id }, signal)
          if (bytes && typeof bytes.data === 'string' && bytes.data) {
            resolved.set(id, bytes)
            cache?.set(id, bytes)
          } else {
            cache?.set(id, null)
          }
        } catch {
          cache?.set(id, null)
          // A single unreadable attachment must not fail the turn: `droppedImage` turns it into
          // a visible degradation instead of a thrown error.
        }
      }
    }
    for (const message of messages) {
      const blocks = Array.isArray(message?.content) ? (message.content as ContentBlockLike[]) : []
      await visit(blocks)
    }
    return resolved
  }

  /**
   * Classify a failure that happened while the body was being read.
   *
   * `#transportError` only wraps the fetch itself; everything after it (SSE parsing, the idle
   * watchdog, a socket that dies mid-frame) lands here. Anything that is already a `MarvisError`
   * is passed through untouched — the client produces those with the right code and retry flag.
   */
  #streamFailure(err: unknown, options: GenerateOptionsLike): unknown {
    if (err instanceof MarvisError) return err
    if (options.signal?.aborted === true) {
      return new MarvisError(CODES.ABORTED, { detail: 'the request was cancelled', retryable: false })
    }
    const name = (err as { name?: unknown } | null)?.name
    if (name === 'TimeoutError' || name === 'AbortError') {
      const timedOut = name === 'TimeoutError'
      return new MarvisError(timedOut ? CODES.TIMEOUT : CODES.ABORTED, {
        detail: timedOut ? 'request timed out while reading the stream' : 'the request was cancelled',
        retryable: timedOut,
        cause: err,
      })
    }
    return err
  }

  /** Resolve `promise`, or reject with TIMEOUT after `ms`. `MarvisError` only: see #transportError. */
  #withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    if (!(ms > 0)) return promise
    let timer: ReturnType<typeof setTimeout> | undefined
    const ceiling = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new MarvisError(CODES.TIMEOUT, { detail: 'request timeout', retryable: true })), ms)
      timer.unref?.()
    })
    // The losing promise keeps its rejection handled; see `readSse`.
    promise.catch(() => {})
    return Promise.race([promise, ceiling]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
  }

  /** DSH tool schemas → OpenAI `tools`. */
  toCloudTools(tools: unknown): CloudTool[] {
    if (!Array.isArray(tools)) return []
    const out: CloudTool[] = []
    for (const tool of tools as ToolSchemaLike[]) {
      if (!tool || typeof tool.name !== 'string' || !tool.name) continue
      out.push({
        type: 'function',
        function: {
          name: tool.name,
          ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
          parameters: tool.parameters && typeof tool.parameters === 'object' ? (tool.parameters as Record<string, unknown>) : { type: 'object', properties: {} },
        },
      })
    }
    return out
  }

  /**
   * Local daily budget gate. Same fail-closed semantics as the gateway path
   * (`src/adapter.ts` calls `checkBudgetFile` before opening any socket), so a cloud turn
   * cannot spend past the budget just because it does not go through the local gateway.
   */
  async checkBudget(): Promise<void> {
    if (!this.#config) return
    await checkBudgetFile({ home: this.#home, config: this.#config })
  }

  /** Add this turn's tokens to the shared usage ledger (`usage.json`). */
  async recordUsage(usage: DshTokenUsage | undefined, ctx: CallContext = newCallContext(), modelId?: string): Promise<void> {
    if (!this.#config || !usage) return
    try {
      await recordTurnUsage({
        file: usagePath({ home: this.#home, config: this.#config }),
        // The gateway path attributes a turn to the account that answered; the cloud path
        // did not, so a rotated turn was filed under nobody (v1.20 audit).
        ...(ctx.last?.openid ? { accountId: ctx.last.openid } : {}),
        // `provider/model` exactly as the request named it, so `byAgentTag` answers "which model
        // spent this" instead of staying empty. The field was previously fed ONLY by the local
        // gateway's `token.usage_logs`, which this path never contacts — measured: the daily
        // snapshot reported `byAgentTag:{}` with `source:"none"` on every cloud-only machine.
        attribution: CLOUD_PROVIDER_ID + '/' + (modelId ?? CLOUD_DEFAULT_MODEL_ID),
        tokens: {
          input: usage.inputTokens,
          cacheRead: usage.cacheReadTokens,
          output: usage.outputTokens,
        },
      })
    } catch {
      // The turn already answered; accounting must never turn it into an error.
    }
  }

  /**
   * The credential the next request should use: a switched-to account wins over the vault's
   * active one for the rest of that call.
   */
  /**
   * Build a client bound to one call's credential context.
   *
   * The alternative — one client with an instance-level "current override" — is what made two
   * concurrent conversations overwrite each other's account. A client is cheap (four field
   * assignments); correctness is not.
   */
  #makeClient(ctx: CallContext): CloudClient {
    return new CloudClient({
      credentials: () => this.#effectiveCredentials(ctx),
      // A turn that falls back sends twice. Without this the pacer would count one.
      beforeRetry: async (signal?: AbortSignal) => {
        if (!this.#pace) return
        const id = await this.#pace(signal)
        if (id !== null && this.#paceSettle) this.#paceSettle(id, true)
      },
      ...this.#clientDeps,
    })
  }

  #effectiveCredentials(ctx: CallContext): CloudCredentials {
    return ctx.override ?? this.#credentials()
  }

  /**
   * Renew when the advisory expiry says we are inside the refresh window.
   *
   * v0.9: a successful renewal is written back to the vault. Before this, only the in-memory
   * copy was updated, so the file kept the expiry it was imported with, the console kept saying
   * "expired" for an account that had just been renewed, and every restart began again from the
   * stale value — which is how an account that was merely unused died for good. Failure to
   * persist is logged and swallowed: renewal is still advisory, and a read-only state directory
   * must not turn a working turn into an error.
   */
  async ensureFreshCredentials(ctx: CallContext = newCallContext()): Promise<CloudCredentials> {
    const credentials = this.#effectiveCredentials(ctx)
    ctx.last = credentials
    if (!shouldRefresh(credentials)) return credentials
    // v1.24.1: a refresh that was refused minutes ago will be refused again. Ask once, remember
    // the "no", and skip the round-trip until the cooldown lapses — otherwise every turn spends
    // an extra request on an account that cannot be renewed, on the one path where request
    // density is what gets the machine blocked.
    if (refreshCoolingDown(this.#refreshFailedAt.get(credentials.openid), this.#now())) return credentials
    try {
      // v1.24.3: one exchange per account at a time. The promise is removed in a `finally` so a
      // throw cannot leave an account permanently marked "renewing".
      const key = credentials.openid
      let pending = this.#refreshInFlight.get(key)
      if (!pending) {
        // v1.24.17: a renewal started by a turn is a request too.
        //
        // The pacer guards the chat POST, but this exchange happens BEFORE it (a renewal must
        // finish before we can decide which token to send), so a turn that needs renewal put two
        // requests on the wire with nothing between them — and the renewal is the one nobody
        // asked for. Give it its own slot; if the gate cannot be reached, proceed anyway:
        // renewal is advisory and must never be the reason a turn fails.
        if (this.#pace) {
          try {
            const slot = await this.#pace(undefined)
            if (slot !== null && this.#paceSettle) this.#paceSettle(slot, true)
          } catch {
            /* the gate is an optimisation here, not a precondition */
          }
        }
        pending = this.#refresh(credentials)
        this.#refreshInFlight.set(key, pending)
        void pending.catch(() => {}).then(() => this.#refreshInFlight.delete(key))
      }
      const result = await pending
      if (result.ok) {
        this.#refreshFailedAt.delete(credentials.openid)
        // v1.16: the refresh reply always claims 7200s, while a QQ login is granted 60 days.
        // Writing `now + 7200` unconditionally shortened a healthy account to two hours and
        // made the console report it as expiring today. A renewal may extend, never truncate.
        const renewedExpiry = renewedExpiryOf(credentials.expiresAt, result.expiresInSeconds)
        // Only an actual extension starts a new lease; see the note in `cloud-renewer.ts`.
        const leaseStart = renewedExpiry > credentials.expiresAt ? Date.now() : credentials.savedAt
        const updated: CloudCredentials = {
          ...credentials,
          accessToken: result.accessToken || credentials.accessToken,
          expiresAt: renewedExpiry,
          // v1.20: `savedAt` is the START of the lease, not the last touch. Writing "now" here
          // made `shouldRefresh` recompute the lease from a shrinking window, so a 60-day login
          // degenerated into an hourly refresh after a few renewals.
          savedAt: leaseStart,
        }
        ctx.last = updated
        this.#persistRenewal(updated)
        return updated
      }
      // The endpoint answered and said no. Remember it, so the next turns skip the question.
      this.#refreshFailedAt.set(credentials.openid, this.#now())
    } catch {
      // Renewal is advisory: a stale timestamp does not mean the call fails
      // (CLOUD-FACTS §17), so fall through and let the request decide. A throw is still an
      // answer worth cooling down on — a connection reset repeats just as reliably as a 401.
      this.#refreshFailedAt.set(credentials.openid, this.#now())
    }
    return credentials
  }

  /**
   * Write a renewal back to the vault, but only when the credential actually came from it.
   * A live cookie-jar read has no vault row, and `updateAccountTokens` refuses unknown openids;
   * that refusal is the normal case, not an error worth surfacing.
   */
  #persistRenewal(credentials: CloudCredentials): void {
    try {
      updateAccountTokens(
        credentials.openid,
        { accessToken: credentials.accessToken, expiresAt: credentials.expiresAt, savedAt: credentials.savedAt },
        { home: this.#home, env: process.env },
      )
    } catch (err) {
      this.#onRenewalPersistError?.(err)
    }
  }

    /**
   * Try to make an over-window request fit by folding OLD history, before refusing the turn.
   *
   * Why this exists again (v1.28.7): v1.28.0 removed it believing billion-context handled
   * compression. Measured in billion-context's own code, its `ownsCompaction` returns false when
   * the model has no proxy-able HTTP `baseUrl` — and Marvis models have none — while its bundle
   * patch sets `compaction-basic.auto: false`. On a Marvis conversation both sides then fold
   * nothing, and every turn past the window is refused forever.
   *
   * It drives the HOST's compaction service through `compactRegion`, which stays mounted when
   * only the auto trigger is disabled. It never summarizes by itself and never trims on an
   * estimate: it runs only after a CONFIRMED overflow.
   *
   * @returns `folded` with the re-derived messages when the fold made room, otherwise `skipped`.
   */
  async #foldHistory(
    options: GenerateOptionsLike,
    _model: CloudModel,
    window: number,
    pressureTokens: number,
  ): Promise<{ kind: 'folded'; messages: MessageLike[] } | { kind: 'skipped'; reason: string }> {
    if (!this.#rescueEnabled()) return { kind: 'skipped', reason: 'disabled' }
    // A summarization request must never re-enter the rescue: it would fold the range it is
    // trying to summarize.
    if (options.purpose === 'compaction' || options.purpose === 'fold-summary') {
      return { kind: 'skipped', reason: 'nested' }
    }
    const sessionId = options.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') return { kind: 'skipped', reason: 'no-session' }

    const rescue = this.#resolveContextRescue?.()
    if (rescue) {
      let folded = false
      try {
        folded = await rescue.rescue(sessionId, window, pressureTokens)
      } catch (error) {
        // A cancelled turn must not silently continue folding.
        if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error
        folded = false
      }
      if (folded) {
        // Re-derive from the smaller surface. The host owns the messages; asking the session
        // again is the only way to see what the fold actually left behind.
        const agent = this.#resolveAgent?.(sessionId)
        const session = agent?.session
        const derive = session?.deriveMessages
        if (typeof derive !== 'function' || session === undefined) return { kind: 'skipped', reason: 'no-rederive' }
        const messages = derive.call(session) as MessageLike[]
        return Array.isArray(messages) ? { kind: 'folded', messages } : { kind: 'skipped', reason: 'no-rederive' }
      }
    }

    // Stage 2 (v1.28.7): summarize here, where the whole history already is.
    //
    // This is the case the whole restore exists for: on a Marvis conversation billion-context
    // declines to fold (no proxy-able baseUrl) and the host's auto trigger is off, so stage 1
    // usually has no SERVICE to call, not just a failed call. Without this second stage the
    // user's only option is to compress by hand every few turns.
    return this.#foldLocally(options, window, pressureTokens)
  }

  /**
   * Summarize the oldest history until the request fits, using this adapter's own model call.
   *
   * Every bound is deliberate and mirrors the measured host design in `local-fold.ts`: the tail
   * keeps roughly the most recent third, a chunk covers at most 35% of the window, the loop stops
   * at 60% of the window, and a failed summary is skipped rather than aborting the whole rescue.
   */
  async #foldLocally(
    options: GenerateOptionsLike,
    window: number,
    pressureTokens: number,
  ): Promise<{ kind: 'folded'; messages: MessageLike[] } | { kind: 'skipped'; reason: string }> {
    const locale = this.#locale
    let messages = options.messages as unknown as FoldableMessage[]
    if (!Array.isArray(messages) || messages.length === 0) return { kind: 'skipped', reason: 'no-history' }
    const target = Math.floor(window * FOLD_TARGET_FRACTION)
    const chunkBudget = Math.floor(window * FOLD_CHUNK_FRACTION)
    // A single message bigger than one chunk cannot be repaired by folding — summarizing it
    // would mean summarizing the very message that does not fit, and `applyFold` would then
    // emit a one-message history that is still over the window. Detect it up front so the
    // refusal can name it instead of looping and then saying "no foldable history".
    const oversized = oversizedIndexes(messages, chunkBudget, (slice) => this.#estimateOf(slice))
    if (oversized.length > 0) return { kind: 'skipped', reason: 'oversized-message' }
    let rounds = 0
    let before = pressureTokens

    while (before > target && rounds < FOLD_MAX_ROUNDS) {
      const pinned = pinnedIndexes(messages)
      // Choose the OLDEST span that is big enough to be worth summarizing but small enough to
      // summarize in one request: grow a head from the front until adding the next message would
      // exceed one chunk, and cut there.
      //
      // The first version of this loop required the REMAINING tail to fit `tailKeep` before it
      // would accept a cut. On a real long history that is never true (79 messages stay far above
      // a third of the window), so every candidate was skipped, `cut` stayed -1, and the rescue
      // reported "no foldable range" without folding anything.
      let cut = -1
      for (let index = 1; index < messages.length; index += 1) {
        if (pinned.has(index)) continue
        if (!isSafeCut(messages, index)) continue
        if (this.#estimateOf(messages.slice(0, index)) > chunkBudget) {
          // This message would overfill the chunk. Cut before it if that leaves enough to
          // summarize; otherwise keep going so the oversized one is included in the chunk.
          if (index > 1) {
            cut = index
            break
          }
        }
      }
      // Nothing crossed the chunk budget: this history is small enough that the oldest
      // half is the right span. Keep at least the last two messages for context.
      if (cut < 0) {
        const half = Math.max(1, Math.floor(messages.length / 2))
        for (let back = half; back >= 1; back -= 1) {
          if (pinned.has(back)) continue
          if (!isSafeCut(messages, back)) continue
          cut = back
          break
        }
      }
      if (cut < 0) return { kind: 'skipped', reason: 'no-history' }
      // `keep` must never be empty: folding EVERYTHING into one summary replaces the
      // conversation with a paragraph and loses the current question, which is the opposite of
      // the point. The loop above never picks the last index in practice, but a history that
      // is one huge message plus a trailing assistant row would, so this is checked rather than
      // assumed.
      if (cut >= messages.length) return { kind: 'skipped', reason: 'no-history' }

      const head = messages.slice(0, cut)
      const toSummarize = messages.slice(0, cut)
      const keep = messages.slice(cut)
      if (!isToolBalanced(toSummarize) || !isToolBalanced(keep)) return { kind: 'skipped', reason: 'no-history' }

      let summary: string
      try {
        summary = await this.#summarize(toSummarize, locale, options.signal, options.system)
      } catch (error) {
        if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error
        return { kind: 'skipped', reason: 'summary-failed' }
      }
      messages = applyFold(summary, keep) as unknown as FoldableMessage[]
      rounds += 1
      before = this.#estimateOf(messages)
    }

    if (rounds === 0) return { kind: 'skipped', reason: 'no-history' }
    return { kind: 'folded', messages: messages as unknown as MessageLike[] }
  }

  /** Local token estimate over a message list, using the same estimator the guard uses. */
  #estimateOf(messages: readonly FoldableMessage[]): number {
    // `FoldableMessage` is the looser view the fold engine needs; the estimator wants the strict
    // wire shape. The cast is safe because every message here came from `options.messages`.
    const strict = messages as unknown as CloudMessage[]
    const n = estimateCloudTokens(strict, [])
    // A non-finite or negative answer would silently make every cut look "small enough" and
    // send an over-window prompt; treat it as "cannot measure" and refuse to fold instead.
    return Number.isFinite(n) && n >= 0 ? n : Number.POSITIVE_INFINITY
  }

  /**
   * Ask the routed model for one summary, with the same credential/pacing discipline as a
   * normal turn. Kept separate so the fold loop reads as a loop.
   */
  async #summarize(
    messages: readonly FoldableMessage[],
    locale: 'zh-CN' | 'en',
    signal?: AbortSignal,
    system?: string,
  ): Promise<string> {
    const instruction = summarizeInstruction(locale)
    const request = [...messages, { role: 'user', content: [{ type: 'text', text: instruction }] }]
    let text = ''
    // v1.29.1: reasoning counts too.
    //
    // Measured on a real 1.38M-token session: the routed model put 555,264 characters in
    // `reasoning_content` and only 52,888 in `text` — a 10:1 ratio. Collecting only
    // `text-delta` therefore produced an EMPTY summary, and the whole rescue reported
    // "摘要生成失败（模型没有返回可用摘要）" while the fold had actually worked. A summary that
    // is "the model's own recap of what it was thinking" is still a summary; falling back to it
    // beats refusing the turn.
    let reasoning = ''
    for await (const chunk of this.stream({
      model: CLOUD_DEFAULT_MODEL_ID,
      purpose: 'fold-summary',
      messages: request as unknown as MessageLike[],
      // v1.29.3: carry the conversation's system prompt.
      //
      // The summary request is a model call like any other, and without `system` it ran with no
      // role instructions at all: the endpoint answered as a bare assistant asked to "condense
      // the above", which is exactly the shape that comes back empty or off-topic. It also means
      // the pressure estimate below can no longer be fooled by a large system prompt the summary
      // request would have to pay for.
      ...(typeof system === 'string' && system.length > 0 ? { system } : {}),
      signal,
    })) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') reasoning += chunk.text
      if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
        throw new MarvisError(CODES.GATEWAY_ERROR, { detail: chunk.reason.failure?.message ?? 'summary failed' })
      }
    }
    const trimmed = text.trim() !== '' ? text.trim() : reasoning.trim()
    if (trimmed === '') throw new MarvisError(CODES.EMPTY_RESPONSE, { detail: 'the summary came back empty' })
    return trimmed
  }

    /**
   * A switched-to account must not outlive the call that switched. Every explicit exit path
   * already called `clearOverride()`, but a consumer that stops iterating early (DSH aborts a
   * turn, the UI cancels, a test breaks out of `for await`) never reaches them — and the next
   * request then ran on the wrong account. A wrapper is the only place that runs on *every*
   * exit, including an abandoned generator.
   */
  async *stream(options: GenerateOptionsLike): AsyncGenerator<CloudStreamChunk> {
    // v1.24.3: the context is created here and dies here. An abandoned generator (DSH aborts a
    // turn, the UI cancels, a test breaks out of `for await`) simply drops it — there is no
    // shared field another call could inherit or clear.
    yield* this.#streamImpl(options, newCallContext())
  }

  async *#streamImpl(options: GenerateOptionsLike, ctx: CallContext): AsyncGenerator<CloudStreamChunk> {
    const locale = this.#locale
    const client = this.#makeClient(ctx)
    let finished = false
    // A switched-to account lives for exactly this call; the context dies with the generator.
    const clearOverride = () => {
      ctx.override = null
    }
    // Captured, not read through `this`: `finishError` is a plain generator below.
    const quotaHint = this.#quotaHint
    const paceRateLimit = this.#paceRateLimit
    const finishError = function* (this: void, err: unknown): Generator<CloudStreamChunk> {
      if (finished) return
      finished = true
      clearOverride()
      // A rate limit is machine-wide. Hold the shared gate for the server's deadline so the
      // next turn (and DSH's own retry of this one) cannot immediately send another request.
      // Best effort: a reporting failure must never replace the original 429.
      if (err instanceof MarvisError && err.code === CODES.RATE_LIMITED && typeof err.retryAfterMs === 'number' && paceRateLimit) {
        try { paceRateLimit(err.retryAfterMs) } catch { /* bookkeeping must not mask the error */ }
      }
      const detail = toFailure(err, locale) as DshFailure & { providerCode?: string }
      // v1.24.43: the canonical message table describes the *local gateway* path (start Marvis,
      // open CDP 9222, check 127.0.0.1:10123, WebSocket). The cloud path never uses those — it
      // is plain HTTPS to the cloud endpoint — so swap in cloud-accurate advice, keeping the
      // stable failure code and providerCode intact. `toFailure` still supplies the detail
      // suffix (server code/message, remaining seconds) verbatim.
      if (err instanceof MarvisError && err.code !== CODES.ABORTED) {
        detail.message = cloudMessageFor(err.code, locale, err.detail)
      }
      // A quota refusal is the one failure whose next step lives outside the adapter.
      if (err instanceof MarvisError && err.code === CODES.QUOTA) {
        const hint = quotaHint ? quotaHint() : null
        if (hint) detail.message = `${detail.message} ${hint}`
      }
      if (err instanceof MarvisError && err.code !== CODES.ABORTED) detail.providerCode = err.code
      // `toFailure` above already copies a MarvisError's `retryAfterMs` into
      // `providerRetryAfterMs`, so a server-supplied 429 wait reaches DSH's retry gate.
      const failure = err instanceof MarvisError && err.code === CODES.ABORTED
        ? { kind: 'aborted' as const, failure: detail }
        : { kind: 'error' as const, failure: detail }
      yield { type: 'finish', reason: failure }
    }

    if (options.signal?.aborted) {
      yield* finishError(new MarvisError(CODES.ABORTED))
      return
    }

    // v1.21: after a risk block the endpoint is refusing the *machine*, not the account, and
    // one more request inside the cooldown only extends the block. Refuse locally — the user
    // gets the same sentence plus the remaining time, and no round trip is spent.
    const guard = riskRemainingMs()
    if (guard > 0) {
      const seconds = Math.ceil(guard / 1000)
      yield* finishError(new MarvisError(CODES.RISK_BLOCKED, {
        detail: `the endpoint refused requests with its risk-control code; backing off for another ${seconds}s`,
        retryAfterMs: guard,
      }))
      return
    }

    const requestedModel = options.model && options.model.length > 0 ? options.model : CLOUD_DEFAULT_MODEL_ID
    let model: CloudModel
    try {
      model = resolveCloudModel(requestedModel)
    } catch (err) {
      yield* finishError(err)
      return
    }

    const maxTokens = Math.min(
      typeof options.maxTokens === 'number' && options.maxTokens > 0 ? options.maxTokens : model.maxTokens,
      CLOUD_MAX_OUTPUT_TOKENS,
      model.maxTokens,
    )

    // Budget gate first: like the gateway path, a refused turn must produce zero HTTP calls.
    // The ledger write happens after the answer, so a mid-turn failure never under-counts.
    try {
      await this.checkBudget()
    } catch (err) {
      yield* finishError(err)
      return
    }

    let credentials: CloudCredentials
    try {
      credentials = await this.ensureFreshCredentials(ctx)
    } catch (err) {
      yield* finishError(err)
      return
    }

    // One byte cache for the whole call: re-resolves every attachment once per call.
    const imageCache = new Map<string, { data: string; mediaType: string } | null>()
    // v1.28.7: fold BEFORE the request block runs, so the rest of `stream()` keeps its original
    // shape (and its original `return` semantics) untouched. An earlier attempt wrapped the whole
    // request in a loop; that turned a 429 into MARVIS_TRANSPORT because the inner `return` paths
    // no longer exited the method. Folding first is the smaller, safer change: at most
    // RESCUE_MAX_ROUNDS folds, then the normal path either fits or refuses honestly.
    let rescueAttempted = false
    let foldSkipReason: string | null = null
    // v1.29.1: a fold-summary turn must NOT run the rescue loop — see the comment above #summarize.
    const isFoldTurn = options.purpose === 'compaction' || options.purpose === 'fold-summary'
    if (!isFoldTurn) for (let foldRound = 0; foldRound < RESCUE_MAX_ROUNDS; foldRound += 1) {
      const preImages = await this.#resolveImages(options, options.signal, imageCache)
      const preBuilt = this.#buildMessages(options, preImages)
      const preTokens = estimateCloudTokens(preBuilt.messages, this.toCloudTools(options.tools))
      if (preTokens + maxTokens <= model.contextWindow) break // already fits; nothing to do
      const attemptFold = await this.#foldHistory(options, model, model.contextWindow, preTokens)
      if (attemptFold.kind !== 'folded') {
        foldSkipReason = attemptFold.reason
        break
      }
      rescueAttempted = true
      options = { ...options, messages: attemptFold.messages }
    }
    {
      const images = await this.#resolveImages(options, options.signal, imageCache)
      const built = this.#buildMessages(options, images)
      const messages = built.messages
      const tools = this.toCloudTools(options.tools)
      // v1.20: the old gate tested `Array.isArray(m.content)`, which is true for EVERY request
      // once the system prompt is folded into the first user turn — so a text-only turn against a
      // non-vision model was refused as if it carried a picture. Ask the converter instead.
      if (built.hasImage && !model.vision) {
        yield* finishError(new MarvisError(CODES.CONFIG, { detail: `model "${model.id}" does not accept images; use HY-Vision-2.0-instruct` }))
        return
      }
      if (built.droppedImage) {
        yield* finishError(new MarvisError(CODES.CONFIG, {
          detail: 'an image in this conversation could not be read from the attachment store, so it cannot be sent; re-attach it and try again',
        }))
        return
      }

      // v1.24.33: refuse a request that cannot fit BEFORE spending a round trip.
      //
      // The window constrains `prompt_tokens`; reserving `max_completion_tokens` inside it is the
      // conservative reading. A prompt over it returns HTTP 400 `3000101 invalid parameter`
      // (measured: 900039 tokens pass, 1.09M fail). DSH's own meter divides every string by 4, so a
      // Chinese-heavy session is under-counted by ~2x and DSH never compacts: the adapter used to
      // upload the whole prompt, classify 3000101 as a retryable GATEWAY_ERROR, retry once and fail
      // again in ~500ms. A local, honest refusal is the only correct outcome — the request is
      // deterministic and no account or retry can change it.
      //
      const promptTokens = estimateCloudTokens(messages, tools)
      if (promptTokens + maxTokens > model.contextWindow) {
        // The fold already ran above (that is the only place it can run without reshaping the
        // request block). Reaching here means history could not be folded far enough, so the
        // refusal is honest and says which of the two happened.
        yield* finishError(new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, {
          detail: contextOverflowDetail({
            estimated: promptTokens,
            reserved: maxTokens,
            window: model.contextWindow,
            model: model.id,
          }) + overflowAdvice(rescueAttempted, foldSkipReason),
        }))
        return
      }

      // v1.24: machine-wide pacing before a byte goes out.
      //
      // The audit in v1.24 found the cloud path had no throttle at all while the gateway path had
      // one since v0.2 — on the one route whose refusal (403/4100404) is triggered by request
      // density. This waits for a slot; it does not retry, and it does not swallow the cancel.
      //
      // Placed before `AbortSignal.timeout` on purpose: the request ceiling measures the request,
      // not the queue, so a long wait for a slot must not eat the caller's budget.
      let paceSlot: unknown = null
      if (this.#pace) {
        try {
          paceSlot = await this.#pace(options.signal)
        } catch (err) {
          yield* finishError(err instanceof PaceAborted ? new MarvisError(CODES.ABORTED) : err)
          return
        }
      }

      // Account switching (v1.16).
      //
      // The rule is the same one the gateway path has always honoured (CONTRACTS-V2 C-P07): a
      // refusal may be retried on another account ONLY while the turn has produced nothing. The
      // loop below covers exactly the request that opens the turn, which is the last safe place —
      // once the first byte of an answer exists, switching would duplicate or contradict text the
      // user already saw, so a mid-stream failure is reported instead (see `finishError`).
      //
      // It also never switches for a code that says the REQUEST is wrong (400, context window,
      // content filter): another account would refuse it identically, and the user would wait for
      // a second round trip to learn nothing.
      // One ceiling for the whole opening request (all account retries included). `any` keeps the
      // caller's own signal authoritative: cancelling still aborts immediately.
      const requestTimeout = AbortSignal.timeout(this.#requestTimeoutMs)
      const requestSignal = options.signal ? AbortSignal.any([options.signal, requestTimeout]) : requestTimeout

      let response: Response
      try {
        let switches = 0
        // Every account this call has already burned, including the vault's active one.
        const tried: string[] = [credentials.openid]
        for (;;) {
          try {
            // v1.24.4: one slot per REQUEST, not per turn.
            //
            // The claim above belongs to the opening attempt only. A rotated retry is a second
            // request arriving right behind the first — reusing the settled slot meant the gate
            // never saw it, so a refusal that burned three accounts produced three back-to-back
            // requests with a single interval between them: the exact burst the gate exists to
            // prevent, on the path whose refusal is density-driven.
            //
            // The first iteration skips this because it already holds the slot claimed above.
            if (switches > 0 && this.#pace) {
              try {
                paceSlot = await this.#pace(options.signal)
              } catch (err) {
                throw err instanceof PaceAborted ? new MarvisError(CODES.ABORTED) : err
              }
            }
            // v1.24.11: a slot claimed for a request that never got minted must be handed back.
            //
            // `prepare` signs the request through the beacon addon, which throws when the addon is
            // missing, the uskey comes back too short or the live cookie jar is locked. The slot was
            // already reserved at that point; without this release it stays in `#slots` forever —
            // one entry per failed mint in a long-running process, and, worse, `settle` is what
            // re-arms the interval, so the gate keeps a deadline that no request owns.
            let prepared: { headers: Record<string, string> }
            try {
              prepared = client.prepare(model.id)
            } catch (err) {
              if (paceSlot !== null && this.#paceSettle) this.#paceSettle(paceSlot, false)
              paceSlot = null
              throw err
            }
            const { headers } = prepared
            // v1.24.2: the slot is released here, not when it was reserved. Minting can take
            // seconds; measuring the gap from the reservation let the endpoint see two requests
            // bunched together while our own ledger showed a clean interval.
            if (paceSlot !== null && this.#paceSettle) this.#paceSettle(paceSlot, true)
            paceSlot = null
            response = await client.post(
              {
                model: model.id,
                messages,
                ...(tools.length > 0 ? { tools } : {}),
                maxTokens,
                ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
                signal: requestSignal,
                // Ask for server-sent events so the caller sees text as it is produced instead of
                // waiting for the whole answer. The endpoint answers with `text/plain` rather than
                // `text/event-stream`, so the branch below keys off both.
                stream: true,
              },
              headers,
            )
            break
          } catch (err) {
            // v1.21: a risk block arms the local guard *before* anything else happens, so the
            // console can explain the pause and the next call is refused without a round trip.
            if (err instanceof MarvisError && err.code === CODES.RISK_BLOCKED) {
              noteRiskBlock()
              // v1.24: also note it durably. The guard is per-process on purpose (a disk record
              // of "you are blocked" outlives the block), but the *history* is what lets the
              // console say "last refused 11:26–17:01, now fine" instead of a bare green tick
              // the morning after a five-hour outage.
              this.#onRiskBlock?.(Date.now())
            }
            const decide = this.#switchableOn ?? cloudSwitchableOn
            const switchable = err instanceof MarvisError && decide(err.code)
            // A timeout is not an account problem: retrying it on another account just burns
            // another ceiling, so only the caller's own cancel stops the switch loop early.
            const timedOut = err instanceof MarvisError && err.code === CODES.TIMEOUT
            if (!switchable || timedOut || switches >= this.#maxSwitches || !this.#rotate || options.signal?.aborted) throw err
            const failed = credentials
            const next = this.#rotate(failed, err as MarvisError, [...tried])
            if (!next) throw err
            if (tried.includes(next.openid)) throw err
            tried.push(next.openid)
            switches += 1
            ctx.override = next
            credentials = next
            ctx.last = next
            this.#onSwitch?.(failed, next, err as MarvisError)
            // Renewal belongs to the account we are about to use, not the one that refused.
            credentials = await this.ensureFreshCredentials(ctx)
          }
        }
      } catch (err) {
        yield* finishError(err)
        return
      }

    // The endpoint answered at all: whatever is in the body, the classifier is no longer
    // blocking this machine, so the next turn starts with a clean slate.
    clearRiskGuard()
    // v1.24: close the recorded window on the first answer after a block. Only the transition
    // matters — a healthy machine writes nothing here.
    this.#onRiskClear?.(Date.now())

    const contentType = response.headers.get('content-type') ?? ''
    const streaming = /event-stream|text\/plain/i.test(contentType)

    let payload: {
      choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null; tool_calls?: CloudToolCall[] }; finish_reason?: string | null }>
      usage?: RawUsage
    }
    if (!streaming) {
      // A non-streaming body still arrives when a proxy strips the SSE framing; keep the
      // whole-answer path so those deployments keep working.
      try {
        // Same ceiling as the streaming path: a body that never finishes must not hold the turn.
        payload = (await this.#withTimeout(response.json(), this.#requestTimeoutMs)) as typeof payload
      } catch (err) {
        if (err instanceof MarvisError) {
          yield* finishError(err)
          return
        }
        yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: 'response was not valid JSON', cause: err }))
        return
      }

      const choice = payload.choices?.[0]
      const reasoning = typeof choice?.message?.reasoning_content === 'string' ? choice.message.reasoning_content : ''
      const text = typeof choice?.message?.content === 'string' ? choice.message.content : ''
      const toolCalls = Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : []

      if (!text && !reasoning && toolCalls.length === 0) {
        yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: 'response had no content, reasoning or tool calls' }))
        return
      }

      let index = 0
      // v1.20: `showReasoning` used to be honoured only by the local gateway path, so turning
      // the switch off changed nothing on the cloud route — reasoning was 48.6% of all output
      // in the audited session, i.e. the user paid for text they asked not to see. The content
      // still counts as "the model said something", so EMPTY_RESPONSE keeps its meaning.
      // v1.29.1: a fold-summary turn must see the reasoning channel even when the user has the
// "show reasoning" switch off. On a reasoning route the endpoint may answer almost entirely in
// `reasoning_content` (measured: 555k chars reasoning vs 53k text in one session), so hiding it
// left #summarize with an empty string and the whole rescue died on EMPTY_RESPONSE.
      if (reasoning && (this.#showReasoning || options.purpose === 'fold-summary')) {
        const at = index++
        yield { type: 'block-start', index: at, blockType: 'reasoning' }
        yield { type: 'reasoning-delta', index: at, text: reasoning }
        yield { type: 'block-end', index: at, block: { type: 'reasoning', text: reasoning } }
      }
      if (text) {
        const at = index++
        yield { type: 'block-start', index: at, blockType: 'text' }
        yield { type: 'text-delta', index: at, text }
        yield { type: 'block-end', index: at, block: { type: 'text', text } }
      }
      for (const call of toolCalls) {
        const at = index++
        const id = typeof call?.id === 'string' && call.id ? call.id : `call_${at}`
        const name = typeof call?.function?.name === 'string' ? call.function.name : ''
        const args = typeof call?.function?.arguments === 'string' ? call.function.arguments : ''
        // The stream invariant requires an open 'tool-call' block around the delta, and
        // block-end must close the same type it opened (invariant.ts validateDelta).
        yield { type: 'block-start', index: at, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: at, id, ...(name ? { name } : {}), argumentsDelta: args }
        yield { type: 'block-end', index: at, block: { type: 'tool-call', id, name, arguments: args } }
      }

      const usage = toCloudUsage(payload.usage)
      if (usage) {
        // v1.20: emit first, then record. The ledger write takes the state lock, and with a
        // contended lock it delayed the terminal signal by the full 5s timeout. `recordUsage`
        // never throws, so a detached write is safe and the caller sees the turn end at once.
        yield { type: 'usage', usage }
        void this.recordUsage(usage, ctx, model.id)
      }

      const finishReason = String(choice?.finish_reason ?? '')
      const reason = toolCalls.length > 0 || finishReason === 'tool_calls'
        ? { kind: 'tool-calls' as const }
        : finishReason === 'length'
          ? { kind: 'max-tokens' as const }
          : { kind: 'stop' as const }
      finished = true
      clearOverride()
      yield { type: 'finish', reason }
      return
    }

    // ---- streaming path -----------------------------------------------------
    const reasoningParts: string[] = []
    const textParts: string[] = []
    const calls = new Map<number, { id: string; name: string; args: string; at: number }>()
    let openReasoningAt = -1
    let openTextAt = -1
    let nextIndex = 0
    let finishReason = ''
    let usage: DshTokenUsage | undefined
    let sawFrame = false
    // The cloud endpoint never sends `[DONE]`: a stream is only *complete* when it carries a
    // finish_reason (or a proxy's [DONE] sentinel). A socket that closes after a few text frames
    // looks identical to a healthy end to `for await`, so without this flag a truncated answer
    // was reported as `stop` and the user never knew the rest was lost. Track a real terminator
    // and fail loudly when it is missing.
    let sawTerminator = false

    // Blocks must be closed on every exit path, including a mid-stream transport failure,
    // or DSH's validator rejects the turn after the text has already been shown.
    const closeBlocks = function* (this: void): Generator<CloudStreamChunk> {
      if (openReasoningAt >= 0) {
        yield { type: 'block-end', index: openReasoningAt, block: { type: 'reasoning', text: reasoningParts.join('') } }
        openReasoningAt = -1
      }
      if (openTextAt >= 0) {
        yield { type: 'block-end', index: openTextAt, block: { type: 'text', text: textParts.join('') } }
        openTextAt = -1
      }
      for (const call of calls.values()) {
        yield { type: 'block-end', index: call.at, block: { type: 'tool-call', id: call.id, name: call.name, arguments: call.args } }
      }
      calls.clear()
    }

    try {
      for await (const frame of readSse(response, options.signal, this.#idleTimeoutMs)) {
        sawFrame = true
        if (frame.usage) usage = toCloudUsage(frame.usage) ?? usage
        if (frame.reasoning) {
          // Always accumulate: an open reasoning block must be closable, and the EMPTY_RESPONSE
          // check below must still see that the model produced something. Only the chunks the
          // user sees depend on the setting (v1.20).
          //
          // v1.29.1: a fold-summary turn is the exception — it MUST see the reasoning channel
          // even with the switch off. Measured on a real 1.38M-token session: reasoning 555,264
          // chars vs text 52,888 on the routed reasoning model, so a summary that only collected
          // text came back empty and the rescue died on EMPTY_RESPONSE while the fold itself had
          // worked. There are two emitters (streaming and non-streaming); both carry the clause.
          reasoningParts.push(frame.reasoning)
          if (this.#showReasoning || options.purpose === 'fold-summary') {
            if (openReasoningAt < 0) {
              openReasoningAt = nextIndex++
              yield { type: 'block-start', index: openReasoningAt, blockType: 'reasoning' }
            }
            yield { type: 'reasoning-delta', index: openReasoningAt, text: frame.reasoning }
          }
        }
        if (frame.content) {
          textParts.push(frame.content)
          if (openTextAt < 0) {
            // Reasoning precedes the answer; close it first so blocks never interleave.
            if (openReasoningAt >= 0) {
              yield { type: 'block-end', index: openReasoningAt, block: { type: 'reasoning', text: reasoningParts.join('') } }
              openReasoningAt = -1
            }
            openTextAt = nextIndex++
            yield { type: 'block-start', index: openTextAt, blockType: 'text' }
          }
          yield { type: 'text-delta', index: openTextAt, text: frame.content }
        }
        if (frame.toolCalls) {
          for (const delta of frame.toolCalls) {
            let call = calls.get(delta.index)
            if (!call) {
              if (openReasoningAt >= 0) {
                yield { type: 'block-end', index: openReasoningAt, block: { type: 'reasoning', text: reasoningParts.join('') } }
                openReasoningAt = -1
              }
              if (openTextAt >= 0) {
                yield { type: 'block-end', index: openTextAt, block: { type: 'text', text: textParts.join('') } }
                openTextAt = -1
              }
              call = { id: delta.id ?? `call_${nextIndex}`, name: '', args: '', at: nextIndex++ }
              calls.set(delta.index, call)
              yield { type: 'block-start', index: call.at, blockType: 'tool-call' }
            }
            if (delta.id) call.id = delta.id
            if (delta.name) call.name = delta.name
            if (delta.argumentsDelta) call.args += delta.argumentsDelta
            yield {
              type: 'tool-call-delta',
              index: call.at,
              id: call.id,
              ...(delta.name ? { name: delta.name } : {}),
              argumentsDelta: delta.argumentsDelta ?? '',
            }
          }
        }
        if (frame.finishReason) {
          finishReason = frame.finishReason
          sawTerminator = true
        }
        if (frame.done) {
          sawTerminator = true
          break
        }
      }
    } catch (err) {
      yield* closeBlocks()
      // The body is read AFTER `post()` returns, so `#transportError` never saw these: a
      // mid-stream timeout or a user cancel arrived as a plain Error, `toFailure` folded it into
      // MARVIS_INTERNAL, and MARVIS_INTERNAL is retryable — the host would retry a call the user
      // had already cancelled. Classify here instead of only around the fetch.
      yield* finishError(this.#streamFailure(err, options))
      return
    }

    if (!sawFrame) {
      yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: 'the stream produced no frames' }))
      return
    }
    if (!sawTerminator) {
      // The body ended without a finish_reason and without [DONE]: the socket was cut mid-answer.
      // Deliver the block-end frames first (DSH rejects an unterminated block), then report a
      // retriable transport failure rather than a plausible-looking `stop`. No account switch:
      // the caller may already have shown the partial text.
      yield* closeBlocks()
      yield* finishError(new MarvisError(CODES.TRANSPORT, {
        detail: 'stream ended before finish_reason; the response may be truncated',
        retryable: true,
      }))
      return
    }
    if (reasoningParts.length === 0 && textParts.length === 0 && calls.size === 0) {
      yield* closeBlocks()
      yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: 'response had no content, reasoning or tool calls' }))
      return
    }

    // v1.20: snapshot before closing, because `closeBlocks()` clears `calls` — the old
    // `calls.size > 0` test ran afterwards and was therefore always false.
    const hadToolCalls = calls.size > 0
    yield* closeBlocks()
    if (usage) {
      // Emit before recording: see the non-streaming branch above.
      yield { type: 'usage', usage }
      void this.recordUsage(usage, ctx, model.id)
    }
    const reason = hadToolCalls || finishReason === 'tool_calls'
      ? { kind: 'tool-calls' as const }
      : finishReason === 'length' || finishReason === 'max-tokens'
        ? { kind: 'max-tokens' as const }
        : { kind: 'stop' as const }
    finished = true
    clearOverride()
    yield { type: 'finish', reason }
    }
  }
}

/** Test helper: the catalogue the adapter advertises. */
export function cloudModelIds(): string[] {
  return CLOUD_MODELS.map((model) => model.id)
}
