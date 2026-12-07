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

import { CODES, MarvisError, cloudMessageFor, contextFoldSkippedNote, contextOverflowDetail, contextFoldedNote, contextRescueFailedNote, contextWarningDetail, toFailure } from './errors.js'
import type { ContextRescue, RescueAgent } from './context-rescue.js'
import { RESCUE_MAX_ROUNDS } from './context-rescue.js'
import {
  FOLD_CHUNK_FRACTION,
  FOLD_MAX_ROUNDS,
  FOLD_TARGET_FRACTION,
  FOLD_TAIL_FRACTION,
  applyFold,
  planFold,
  summarizeInstruction,
  summaryMessage,
  takeFoldChunk,
  oversizedIndexes,
  isSafeCut,
  isToolBalanced,
} from './local-fold.js'
import { createReminderStore } from './reminder-store.js'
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

export const CLOUD_PROVIDER_ID = 'marvis-cloud'

/** Fallbacks matching `config.ts` DEFAULTS; kept here so a bare unit test still has a ceiling. */
const CLOUD_REQUEST_TIMEOUT_MS = 180_000
const CLOUD_IDLE_TIMEOUT_MS = 60_000

function positiveOr(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * Stable conversation fingerprint for the near-window reminder (v1.24.42, playbook §6.2).
 *
 * Uses the first `user`/`system` message's text, capped at 200 chars — the same shape the other
 * long-context providers use when the host cannot be relied on to pass a `sessionId`. Returns
 * `null` when there is no text to key on; in that case the reminder is skipped rather than fired
 * on every turn. Callers should prefer `options.sessionId` when present.
 */
function conversationFingerprint(messages: readonly CloudMessage[]): string | null {
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'system') continue
    const content = message.content
    let text = ''
    if (typeof content === 'string') text = content
    else if (Array.isArray(content)) {
      for (const part of content) {
        if (part && (part as { type?: string }).type === 'text' && typeof (part as { text?: unknown }).text === 'string') {
          text += (part as { text: string }).text
        }
      }
    }
    if (text.length === 0) continue
    return `${message.role}:${text.slice(0, 200)}`
  }
  return null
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

/** What one fold attempt concluded (v1.26.0). */
type FoldOutcome =
  | { kind: 'folded'; messages: MessageLike[]; folded: number; report: { rounds: number; messages: number; before: number; after: number } }
  | { kind: 'skipped'; reason: 'disabled' | 'no-session' | 'no-history' | 'nested' | 'summary-failed' }

/**
 * How many leading messages of a foldable prefix must be kept verbatim.
 *
 * A message (or tool-call/result pair) that alone exceeds the chunk budget can never be
 * summarized. Re-planning it produces the same split every round, so the caller must step past
 * it and fold what follows. This returns the smallest prefix whose removal leaves something
 * foldable, or 0 when even that does not help.
 */
export function firstSkippablePrefix(
  old: readonly MessageLike[],
  chunkBudget: number,
  estimate: (slice: readonly MessageLike[]) => number,
): number {
  for (let keep = 1; keep < old.length; keep += 1) {
    if (!isSafeCut(old, keep)) continue
    const rest = old.slice(keep)
    if (rest.length === 0) return 0
    if (estimate(rest) > chunkBudget) return keep
  }
  return 0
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
   * Resolve the host-side context-overflow rescue (v1.25.0). Omitted — or resolving to
   * `undefined` — leaves the adapter exactly as it was: an overflow is reported and the
   * host's own recovery (when registered) decides. Read per attempt: plugin load order
   * decides when the host services exist.
   */
  resolveContextRescue?: () => ContextRescue | undefined
  /**
   * Resolve the live agent for a session, so a successful fold can re-derive the request
   * messages from the smaller surface. Absent in a bare unit test.
   */
  resolveAgent?: (sessionId: string) => RescueAgent | undefined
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
  /**
   * Near-window reminder (v1.24.35).
   *
   * 0 disables it. The production default is 0.85 (config.ts). A reminder after the window is
   * exceeded would be useless — the model cannot run — so this fires while the request still fits.
   */
  readonly #contextWarnRatio: number
  /** Host-side overflow rescue (v1.25.0); undefined keeps the pre-rescue behaviour. */
  readonly #resolveContextRescue: (() => ContextRescue | undefined) | undefined
  /** Live agent lookup for post-fold message re-derivation. */
  readonly #resolveAgent: ((sessionId: string) => RescueAgent | undefined) | undefined
  /** Whether the rescue may run at all; read live so a settings write applies next request. */
  readonly #rescueEnabled: () => boolean
  /**
   * One reminder per conversation, not per request.
   *
   * v1.24.42: keyed by `options.sessionId` when the host supplies one, otherwise by a stable
   * fingerprint of the conversation's first user/system turn (playbook §6.2). The cloud adapter
   * does not control whether DSH forwards `sessionId`; when it does not, a hard-only `sessionId`
   * gate made the near-window reminder silently never fire — a growing conversation hit the
   * context wall with no warning at all. A fingerprint degrades gracefully (a regenerated first
   * message may remind twice) which is strictly better than never reminding.
   */
  readonly #warnedSessions = new Set<string>()
  /**
   * Durable "already reminded" ledger (v1.26.6). The in-memory Set above is correct within one
   * process and forgets everything on restart, so a long conversation was nudged again after
   * every DSH restart. This one survives, and stores only a hash of the conversation key.
   */
  readonly #reminderStore = createReminderStore(() => ({
    home: this.#home,
    env: process.env,
    config: this.#config as { stateDir?: string } | undefined,
  }))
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
    // Absent config means a bare unit test: keep the reminder off rather than inject notes into
    // request bodies that were not written for it. Production always passes normalised config.
    const warnRatio = Number(options.config?.contextWarnRatio ?? 0)
    this.#contextWarnRatio = Number.isFinite(warnRatio) ? Math.max(0, Math.min(0.99, warnRatio)) : 0
    this.#resolveContextRescue = options.resolveContextRescue
    this.#resolveAgent = options.resolveAgent
    // Explicit `false` (config or a test double) is the only thing that turns it off; an
    // absent config keeps the production default ON. Read per call, never snapshotted.
    this.#rescueEnabled = () => options.config?.contextRescue !== false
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
    return CLOUD_MODELS.map((model) => ({
      provider,
      id: model.id,
      name: model.name,
      description: model.description,
      context: { contextWindow: model.contextWindow },
      defaultMaxTokens: model.maxTokens,
      // DSH reads "absent" as UNKNOWN and refuses image input for an unknown route, so a
      // model that can take pictures must say so explicitly (v1.20 audit: the host rejected
      // every read_image before a single byte was sent because this key was missing).
      inputModalities: model.vision ? ['text', 'image'] : ['text'],
    }))
  }

  async resolveModel(provider: string, model: string) {
    const resolved = resolveCloudModel(model)
    return {
      provider,
      id: resolved.id,
      name: resolved.name,
      description: resolved.description,
      context: { contextWindow: resolved.contextWindow },
      // Never derived from contextWindow: the endpoint rejects large output ceilings
      // for real DSH bodies (CLOUD-FACTS §16).
      defaultMaxTokens: resolved.maxTokens,
      inputModalities: resolved.vision ? ['text', 'image'] : ['text'],
    }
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
   * Fold history for one CONFIRMED overflow, host rescue first, adapter-local fold second.
   *
   * v1.25.0 tried the host `compaction` service. That is correct where the service is on the
   * host plane, and inert where it is not: `dsh-web-app` disables the host-plane compaction
   * rows and re-mounts them inside each Agent preset's `isolate: { compaction: true }` scope,
   * and Cordis resolves a service through the READING context's isolation label — so a plugin
   * on the host plane gets `undefined` from `ctx.get('compaction')`, while `tokenMeter` and
   * `agents` (which stay host-plane) still resolve. Measured 2026-12-07: eight real sessions
   * hit CONTEXT_WINDOW_EXCEEDED with zero `compaction/start` events.
   *
   * So when the host rescue cannot run, v1.26.0 summarizes the oldest history ITSELF: one
   * bounded summarization request per chunk, through this same adapter, with
   * `purpose: 'fold-summary'` so the summarization request can never start a nested fold.
   * The result is the same substitution the host compaction transaction performs — one
   * summary message standing in for the oldest span — except it lives in this request only
   * and the durable history is left untouched.
   *
   * @returns the folded message list, or null when nothing could be folded.
   */
  async #foldHistory(
    options: GenerateOptionsLike,
    model: CloudModel,
    window: number,
    pressureTokens: number,
    signal?: AbortSignal,
  ): Promise<FoldOutcome> {
    if (!this.#rescueEnabled()) return { kind: 'skipped', reason: 'disabled' }
    if (options.purpose === 'compaction' || options.purpose === 'fold-summary') return { kind: 'skipped', reason: 'nested' }

    // Stage 1: the host's own transaction, when this profile exposes it.
    const sessionId = options.sessionId
    if (typeof sessionId === 'string' && sessionId !== '') {
      const rescue = this.#resolveContextRescue?.()
      if (rescue) {
        try {
          if (await rescue.rescue(sessionId, window, pressureTokens)) {
            const rederived = this.#rederiveRequest(options)
            if (rederived) return { kind: 'folded', messages: rederived.messages, folded: 1, report: { rounds: 1, messages: 0, before: pressureTokens, after: pressureTokens } }
          }
        } catch (error: unknown) {
          // An inert or failing host rescue must not block the local fold — but a CANCELLED
          // turn must not silently continue folding either.
          if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error
        }
      }
    }

    // Stage 2: fold here, where the whole history already is.
    const local = await this.#foldLocally(options, model, window, signal)
    if (local !== null && 'messages' in local) {
      return { kind: 'folded', messages: local.messages, folded: local.folded, report: local.report }
    }
    // A summary that was attempted and failed is a different answer from "this history has
    // nothing foldable"; the refusal text has to tell them apart (v1.26.4).
    if (local !== null && 'failure' in local) return { kind: 'skipped', reason: 'summary-failed' }
    return { kind: 'skipped', reason: 'no-history' }
  }

  /**
   * Summarize the oldest history until the request fits, chunk by chunk.
   *
   * Every bound is deliberate and mirrors the measured host design: the tail keeps roughly the
   * most recent third, each chunk covers at most 35% of the window, the loop stops at 60% of
   * the window or after {@link FOLD_MAX_ROUNDS} summaries, and a summary that fails is skipped
   * rather than aborting the whole rescue.
   */
  /**
   * How much of the foldable prefix must be kept verbatim because summarizing it makes no
   * progress — the first index where folding the REST would actually shrink the request.
   *
   * @returns a positive count of messages to keep, or 0 when no such split exists.
   */
  #firstSkippablePrefixLength(plan: { old: readonly MessageLike[]; tail: readonly MessageLike[] }, chunkBudget: number, estimate: (slice: readonly MessageLike[]) => number): number {
    return firstSkippablePrefix(plan.old, chunkBudget, estimate)
  }

  async #foldLocally(
    options: GenerateOptionsLike,
    model: CloudModel,
    window: number,
    signal?: AbortSignal,
  ): Promise<{ messages: MessageLike[]; folded: number; report: { rounds: number; messages: number; before: number; after: number } } | { failure: 'summary-failed' } | null> {
    let messages = Array.isArray(options.messages) ? [...options.messages] : []
    if (messages.length < 2) return null

    const target = Math.floor(window * FOLD_TARGET_FRACTION)
    const tailBudget = Math.floor(window * FOLD_TAIL_FRACTION)
    // The summarization request must leave room for its own instruction and answer.
    // v1.27.7: raised from 2048. A chunk is ~35% of the window (~350k tokens on a 1M model), so
    // a 2k-token summary compresses 171:1 — measured, and far too coarse to keep the decisions,
    // file names and open errors a session needs to continue. The trade-off was measured before
    // changing it: going to 8k tokens improves the ratio to 43:1 while needing the SAME number
    // of fold rounds (20 -> 21 on a 4,000-turn history), because a bigger summary is still tiny
    // next to the chunk it replaces. The extra cost is output tokens only (~170k for a 7.5M-token
    // history), paid once per fold, against losing the session.
    const summaryCeiling = Math.min(8192, Math.max(1024, Math.floor(target * 0.02)))
    // v1.26.4: the chunk budget is bounded by what ONE SUMMARY REQUEST can actually carry.
    //
    // A chunk of 35% of the window is fine when history is made of many small messages, but a
    // single large tool result can make the chunk alone exceed the window. The summary request
    // then fails its own pre-flight and the fold silently gives up — measured: a 700k-character
    // tool result produced a 1.03M-token chunk, the summary was refused, and the user got the
    // "no foldable range" refusal with zero requests attempted.
    //
    // The instruction itself costs tokens, so reserve for it plus the answer's ceiling.
    const instructionCost = estimateCloudTokens([{ role: 'user', content: [{ type: 'text', text: summarizeInstruction(this.#locale) }] }])
    const chunkBudget = Math.max(
      summaryCeiling * 4,
      Math.floor(Math.min(window * FOLD_CHUNK_FRACTION, window - summaryCeiling - instructionCost - 1024)),
    )
    const estimate = (slice: readonly MessageLike[]): number =>
      estimateCloudTokens(this.#buildMessages({ ...options, messages: [...slice] }).messages)

    const originalEstimate = estimate(messages)
    let foldedMessages = 0
    let folded = 0
    for (let round = 0; round < FOLD_MAX_ROUNDS; round += 1) {
      // A fold can run for minutes on a huge history, and each round is a real request. Stop as
      // soon as the caller has cancelled instead of finishing the remaining rounds.
      if (signal?.aborted === true) throw new MarvisError(CODES.ABORTED)
      const total = estimate(messages)
      if (total <= target) break
      const plan = planFold(messages, tailBudget, target, estimate)
      if (!plan) break
      // A message that ALONE busts the chunk budget can never be summarized: no arrangement of
      // summaries replaces it. Walk past it and fold the rest, so one huge tool result does not
      // condemn an otherwise foldable session. Measured: a 700k-character tool result made the
      // chunk 1.03M tokens, the summary request was refused, and the session died with
      // "no foldable range" while it was one skipped message away from being rescued.
      const chunk = takeFoldChunk(plan.old, chunkBudget, estimate)
      if (!chunk) break
      // STAGNATION GUARD (v1.26.4). An oversized message at the head of the foldable prefix
      // cannot be summarized, and `takeFoldChunk` legitimately returns a tiny chunk before it.
      // Summarizing that tiny chunk leaves the huge message in exactly the same place, so the
      // next round replans the identical split — measured: 64 summary requests, each folding
      // 2 messages, with the request total never moving off 1.03M.
      //
      // The fix is to stop trying to summarize that message and instead KEEP it verbatim,
      // folding only what comes after it. A message bigger than one summary request is
      // structural; the fold's job is to shrink everything else around it.
      // PROGRESS GUARD, not a size guess. Whether a chunk is "too small to matter" depends on
      // the estimator, the window and the message granularity, so the loop measures what it
      // actually achieved: if folding this chunk would not move the total meaningfully, the
      // head of the prefix is unsummarizable and the fold must keep it verbatim instead of
      // re-planning the identical split forever (measured: 64 identical summary requests).
      const before = estimate(messages)
      const projected = applyFold('', [...plan.old.slice(chunk.length), ...plan.tail])
      const after = estimate(projected)
      if (before - after < Math.max(1024, Math.floor(before * 0.02))) {
        const skip = firstSkippablePrefix(plan.old, chunkBudget, estimate)
        if (skip <= 0) break
        messages = [...plan.old.slice(0, skip), ...plan.tail]
        continue
      }
      const summary = await this.#summarizeChunk({ ...options, messages: chunk }, model, summaryCeiling, signal)
      if (!summary) {
        // Distinguish "the fold could not run" from "the fold ran and the summary failed".
        // The generic refusal text sent the reader looking for a history problem that was not
        // there; this reason lets the refusal say what actually happened.
        // v1.26.8: returned, not stored — the adapter is shared by every conversation.
        return { failure: 'summary-failed' }
      }
      // Anything the chunk budget did not cover STAYS, verbatim, between the summary and the
      // tail. Dropping it would delete history that was never summarized.
      const next = applyFold(summary, [...plan.old.slice(chunk.length), ...plan.tail], `${chunk.length} 条`) as MessageLike[]
      // A REUSED tool call id cannot be summarized safely (see pinnedIndexes): if folding this
      // chunk would orphan a later reply, keep the chunk verbatim and fold what follows instead.
      // Measured: 158 such ids in one session; abandoning the whole fold there costs the user
      // the entire turn, while skipping the group costs only that group's detail.
      if (!isToolBalanced(next)) {
        // This chunk cannot be summarized without orphaning a later reply (a reused tool call
        // id — see pinnedIndexes). Stop folding rather than emit a request the gateway will
        // refuse: whatever was folded so far still shrinks the request, and the caller reports
        // the real reason instead of a mysterious 11111.
        break
      }
      messages = next
      foldedMessages += chunk.length
      folded += 1
    }
    if (folded === 0) return null
    // v1.26.8: returned, not stored on the instance. The adapter is a SINGLETON serving every
    // conversation in the process, so a field here is shared mutable state: two turns folding
    // at once could read each other's report (or clear it before its owner sent). The value now
    // travels with the call that produced it.
    return {
      messages,
      folded,
      report: {
        rounds: folded,
        messages: foldedMessages,
        before: originalEstimate,
        after: estimate(messages),
      },
    }
  }

  /**
   * Ask the model to condense one chunk of history.
   *
   * Runs through this same adapter with `purpose: 'fold-summary'`, which is what stops the
   * summarization request from starting a nested fold. The response is collected as text only:
   * tool calls in a summary answer are not folded into the summary, because a summary is prose
   * by construction and a replayed call would be a fabricated one.
   *
   * @returns the summary text, or null when the request failed or produced nothing usable.
   */
  async #summarizeChunk(
    chunkOptions: GenerateOptionsLike,
    model: CloudModel,
    maxTokens: number,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const instruction: MessageLike = {
      role: 'user',
      content: [{ type: 'text', text: summarizeInstruction(this.#locale) }],
    }
    const parts: string[] = []
    try {
      // A summary is TEXT. The chunk may carry hundreds of image blocks, and resolving them all
      // for a request whose answer is prose wasted 486 store reads on a 237-image session
      // (measured) — and inflated the summary request towards the window. Strip the pictures
      // and keep their place with a marker so the summarizer still knows one was there.
      const textOnly = (chunkOptions.messages ?? []).map((message) => {
        const blocks = Array.isArray(message.content) ? (message.content as ContentBlockLike[]) : null
        if (blocks === null || !blocks.some((block) => block?.type === 'image')) return message
        const kept = blocks.map((block) => (block?.type === 'image'
          ? { type: 'text', text: '[图片：摘要不包含图像内容]' }
          : block))
        return { ...message, content: kept }
      })
      const stream = this.stream({
        ...chunkOptions,
        messages: [...textOnly, instruction],
        // No tools: a tool schema would let the model answer the instruction with a call
        // instead of prose.
        tools: undefined,
        maxTokens,
        purpose: 'fold-summary',
        ...(signal === undefined ? {} : { signal }),
      } as GenerateOptionsLike)
      for await (const event of stream) {
        if (event.type === 'text-delta') parts.push(event.text)
        else if (event.type === 'finish') {
          // An abort arrives as a FINISH EVENT, not as a throw: the nested stream classifies a
          // cancelled call as `{kind:'aborted'}` and a failed one as `{kind:'error'}`.
          // Returning null for both would turn a cancelled summarization into "the summary could
          // not be produced", which the caller then reports as a fold failure. Re-throw the
          // cancellation instead so it keeps its own meaning.
          if (event.reason.kind === 'aborted') throw new MarvisError(CODES.ABORTED)
          if (event.reason.kind === 'error') return null
        }
      }
    } catch {
      // A CANCELLED summarization is not a failed one. Swallowing the abort here made the
      // cancel indistinguishable from "the summary could not be produced", and the turn then
      // carried on with the original oversized request (measured: abort during a fold still
      // finished with reason 'stop'). Re-throw so the caller sees the real cause.
      if (signal?.aborted === true) throw new MarvisError(CODES.ABORTED)
      return null
    }
    if (signal?.aborted === true) throw new MarvisError(CODES.ABORTED)
    const text = parts.join('').trim()
    return text.length > 0 ? text : null
  }

  /**
   * Re-derive the request messages from the folded surface.
   *
   * `session.deriveMessages()` is the same derivation the agent loop itself uses to build a
   * request, so the rebuilt list is exactly what the host would send on its own retry —
   * compact-checkpoint summaries included, offloaded images projected. System prompt, tools,
   * model and sampling options are carried over unchanged from the original request.
   * Returns null when any piece is missing; the caller then reports the original overflow.
   */
  #rederiveRequest(options: GenerateOptionsLike): { messages: MessageLike[] } | null {
    const sessionId = options.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') return null
    const agent = this.#resolveAgent?.(sessionId)
    const session = agent?.session
    const derive = session?.deriveMessages
    if (typeof derive !== 'function') return null
    try {
      const messages = derive.call(session)
      if (!Array.isArray(messages) || messages.length === 0) return null
      return { messages: messages as MessageLike[] }
    } catch {
      return null
    }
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
  async recordUsage(usage: DshTokenUsage | undefined, ctx: CallContext = newCallContext()): Promise<void> {
    if (!this.#config || !usage) return
    try {
      await recordTurnUsage({
        file: usagePath({ home: this.#home, config: this.#config }),
        // The gateway path attributes a turn to the account that answered; the cloud path
        // did not, so a rotated turn was filed under nobody (v1.20 audit).
        ...(ctx.last?.openid ? { accountId: ctx.last.openid } : {}),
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

    // v1.25.0 rescue loop: prepare → pre-flight → send, re-entered after a successful fold.
    // WorkBuddy's context-rescue folds and lets the HOST retry; on this profile the host's
    // overflow recovery is disabled (billion-context `compaction-basic.auto: false`), so the
    // retry must happen here, inside the same call, against the re-derived smaller surface.
    let response: Response
    let rescueAttempted = false
    let foldSkipReason: 'disabled' | 'no-session' | 'no-history' | 'nested' | 'summary-failed' | null = null
    // v1.26.8: per-call, not instance state — see the note on #foldLocally.
    let foldReport: { rounds: number; messages: number; before: number; after: number } | null = null
    // The request as it arrived, kept so a fold that fails the tool-balance guard can be undone.
    const originalMessagesBeforeFold = options.messages
    // One byte cache for the whole call (v1.26.9): every fold round re-plans the message list,
    // and each plan used to re-resolve every attachment from the host store.
    const imageCache = new Map<string, { data: string; mediaType: string } | null>()
    rescueLoop: for (let attempt = 0; ; attempt += 1) {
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
      // v1.25.0: an overflow now has a way out BEFORE the refusal — #foldHistory drives the
      // host's own compaction service (which stays mounted even when its AUTO trigger is
      // disabled by billion-context). Only when no fold is possible does the refusal stand,
      // and then the user still has `compress` or a larger-window model.
      const promptTokens = estimateCloudTokens(messages, tools)
      if (promptTokens + maxTokens > model.contextWindow) {
        // v1.25.0: a confirmed local overflow is the rescue's FIRST trigger. Fold the oldest
        // history through the host's compaction service and re-derive the request from the
        // smaller surface; only when no fold is possible does the honest local refusal stand.
        // This never trims on an estimate below the window — the guard above is the same
        // deterministic refusal v1.24.33 measured, now with a way out before it fires.
        const attemptFold = attempt < RESCUE_MAX_ROUNDS
          ? await this.#foldHistory(options, model, model.contextWindow, promptTokens, options.signal)
          : { kind: 'skipped' as const, reason: 'no-history' as const }
        if (attemptFold.kind === 'folded') {
          rescueAttempted = true
          foldReport = attemptFold.report
          options = { ...options, messages: attemptFold.messages }
          continue rescueLoop
        }
        foldSkipReason = attemptFold.reason
        yield* finishError(new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, {
          detail: contextOverflowDetail({
            estimated: promptTokens,
            reserved: maxTokens,
            window: model.contextWindow,
            model: model.id,
          }) + (rescueAttempted
          ? ` ${contextRescueFailedNote()}。`
          : foldSkipReason ? ` ${contextFoldSkippedNote(foldSkipReason)}。` : ''),
        }))
        return
      }

      // v1.26.5: if a fold just changed the history, say so in the request that goes out.
      // Injected here (not in the fold loop) so it lands exactly once per request, after any
      // number of fold rounds, and carries the REAL before/after numbers.
      if (foldReport !== null) {
        // FINAL GUARD (v1.27.0): a fold must never produce a request the gateway will refuse as
        // an "orphan tool message". Real transcripts reuse tool call ids, so the cut rule alone
        // cannot promise this — the assembled list is checked instead. On failure the fold is
        // abandoned and the original (unfolded) request goes out, which is the honest outcome:
        // the overflow refusal then explains itself instead of a mysterious 11111.
        if (!isToolBalanced(messages as never)) {
          // A fold that breaks tool pairing must be discarded, NOT retried: retrying re-enters
          // the same fold from the same starting point and loops (measured: 8 identical summary
          // requests, converging on nothing). planFold now guarantees a balanced tail, so this
          // is a belt-and-braces check; if it ever fires, the honest refusal goes out instead.
          return void (yield* finishError(new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, {
            detail: contextOverflowDetail({ estimated: promptTokens, reserved: maxTokens, window: model.contextWindow, model: model.id })
              + ` ${contextRescueFailedNote()}。`,
          })))
        }
        this.#foldSystemPrefix(messages, contextFoldedNote(foldReport))
        foldReport = null
      }

      // v1.24.35: warn while the conversation can still run.
      //
      // The old failure text told the user to compress the conversation, but once the window is
      // exceeded the model cannot produce a turn — that instruction can never be sent. The only
      // useful moment is before the wall, so the reminder is injected into a request that still
      // fits. `256` covers the note's own tokens; the 0.85 default leaves room to act.
      // v1.24.42: prefer the host sessionId; when the host does not forward one, key on the
      // conversation fingerprint so the reminder still fires exactly once (playbook §6.2).
      const fingerprint = conversationFingerprint(messages)
      const warnKey = options.sessionId || (fingerprint ? `fingerprint:${fingerprint}` : null)
      if (this.#contextWarnRatio > 0
        && warnKey
        && !this.#warnedSessions.has(warnKey)
        && !this.#reminderStore.has(warnKey)
        && promptTokens >= this.#contextWarnRatio * model.contextWindow
        && promptTokens + 256 + maxTokens <= model.contextWindow) {
        this.#warnedSessions.add(warnKey)
        this.#reminderStore.mark(warnKey)
        // Bound the set: a long-lived process must not grow one entry per conversation forever.
        if (this.#warnedSessions.size > 500) {
          const oldest = this.#warnedSessions.values().next().value
          if (oldest !== undefined) this.#warnedSessions.delete(oldest)
        }
        this.#foldSystemPrefix(messages, contextWarningDetail({
          estimated: promptTokens,
          window: model.contextWindow,
          model: model.id,
          ratio: this.#contextWarnRatio,
        }))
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
        // v1.25.0: the endpoint's own window refusal (3000100/3000101) is the rescue's SECOND
        // trigger — the estimate's residual error let this request through. Nothing has been
        // yielded yet (the refusal arrived before any response body), so folding and re-sending
        // cannot duplicate output the user already saw. The loop cap bounds the total retries.
        if (err instanceof MarvisError && err.code === CODES.CONTEXT_WINDOW_EXCEEDED && attempt < RESCUE_MAX_ROUNDS) {
          const attemptFold = await this.#foldHistory(options, model, model.contextWindow, promptTokens, options.signal)
          if (attemptFold.kind === 'folded') {
            rescueAttempted = true
            foldReport = attemptFold.report
            options = { ...options, messages: attemptFold.messages }
            continue rescueLoop
          }
          foldSkipReason = attemptFold.reason
          if (rescueAttempted) {
            err = new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, {
              detail: `${err.detail} ${contextRescueFailedNote()}。`,
              status: err.status,
              raw: err.raw,
            })
          }
        }
        yield* finishError(err)
        return
      }
      break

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
      if (reasoning && this.#showReasoning) {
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
        void this.recordUsage(usage, ctx)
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
          reasoningParts.push(frame.reasoning)
          if (this.#showReasoning) {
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
      void this.recordUsage(usage, ctx)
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

/** Test helper: the catalogue the adapter advertises. */
export function cloudModelIds(): string[] {
  return CLOUD_MODELS.map((model) => model.id)
}
