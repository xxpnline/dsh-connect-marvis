/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Marvis error taxonomy: every failure the adapter/CLI can surface has a stable code,
 * a bilingual message, and a mapping to the DSH `LlmFailure` shape.
 *
 * Codes are part of the public contract (docs/TEST-REPORT.md asserts them), so they are
 * exported as constants and never derived from message text.
 *
 * Migrated verbatim from lib/errors.js (v0.5.1) — behavior unchanged, types added.
 */

export type MarvisCode =
  | 'MARVIS_AUTH' | 'MARVIS_UNREACHABLE' | 'MARVIS_AGENT_NOT_READY' | 'MARVIS_GATEWAY_ERROR'
  | 'MARVIS_TIMEOUT' | 'MARVIS_TRANSPORT' | 'MARVIS_RUN_ERROR' | 'MARVIS_CONFIG'
  | 'MARVIS_NOT_IMPLEMENTED' | 'QUOTA' | 'CONTEXT_WINDOW_EXCEEDED' | 'EMPTY_RESPONSE'
  | 'ABORTED' | 'MARVIS_INTERNAL' | 'MARVIS_RATE_LIMITED' | 'MARVIS_COOLDOWN'
  | 'MARVIS_BUDGET_EXCEEDED' | 'MARVIS_NO_ACCOUNT' | 'MARVIS_STATE_LOCK_TIMEOUT'
  | 'MARVIS_STATE_CORRUPT' | 'MARVIS_USAGE_UNAVAILABLE' | 'MARVIS_CLOUD_UNAVAILABLE'
  | 'MARVIS_RISK_BLOCKED'

export const CODES = Object.freeze({
  AUTH: 'MARVIS_AUTH',
  UNREACHABLE: 'MARVIS_UNREACHABLE',
  AGENT_NOT_READY: 'MARVIS_AGENT_NOT_READY',
  GATEWAY_ERROR: 'MARVIS_GATEWAY_ERROR',
  TIMEOUT: 'MARVIS_TIMEOUT',
  TRANSPORT: 'MARVIS_TRANSPORT',
  RUN_ERROR: 'MARVIS_RUN_ERROR',
  CONFIG: 'MARVIS_CONFIG',
  NOT_IMPLEMENTED: 'MARVIS_NOT_IMPLEMENTED',
  QUOTA: 'QUOTA',
  CONTEXT_WINDOW_EXCEEDED: 'CONTEXT_WINDOW_EXCEEDED',
  EMPTY_RESPONSE: 'EMPTY_RESPONSE',
  ABORTED: 'ABORTED',
  INTERNAL: 'MARVIS_INTERNAL',
  RATE_LIMITED: 'MARVIS_RATE_LIMITED',
  COOLDOWN: 'MARVIS_COOLDOWN',
  BUDGET_EXCEEDED: 'MARVIS_BUDGET_EXCEEDED',
  NO_ACCOUNT: 'MARVIS_NO_ACCOUNT',
  STATE_LOCK_TIMEOUT: 'MARVIS_STATE_LOCK_TIMEOUT',
  STATE_CORRUPT: 'MARVIS_STATE_CORRUPT',
  USAGE_UNAVAILABLE: 'MARVIS_USAGE_UNAVAILABLE',
  // v0.7 cloud provider: the local Marvis client is not running AND the offline
  // cloud path is unavailable (no cookies / no beacon addon / endpoint down).
  CLOUD_UNAVAILABLE: 'MARVIS_CLOUD_UNAVAILABLE',
  // v1.21: the endpoint's generic risk-control refusal (HTTP 403 / code 4100404). It is NOT
  // a credential problem: our own probe shows wallets and token refresh succeed with the same
  // token while every chat call is refused, and an unsigned request gets the identical code.
  RISK_BLOCKED: 'MARVIS_RISK_BLOCKED',
} as const)

export const DSH_CODES: Readonly<Record<string, string>> = Object.freeze({
  MARVIS_RATE_LIMITED: 'RATE_LIMIT',
  MARVIS_COOLDOWN: 'RATE_LIMIT',
  // v1.11: was 'QUOTA'. DSH renders `message.failure.quota` ("the request's quota is
  // exhausted") for QUOTA *and* ACCOUNT_QUOTA and throws the provider message away, so a
  // local cap breach looked like an empty Marvis wallet — the one thing it is not. It also
  // fires the frame-wide quota toast, which outlives the chat pane. INVALID_CONFIG keeps
  // our own sentence, which names the setting to change. A real 402 from the gateway still
  // travels as CODES.QUOTA and keeps the DSH quota copy.
  MARVIS_BUDGET_EXCEEDED: 'INVALID_CONFIG',
  MARVIS_NO_ACCOUNT: 'INVALID_CREDENTIAL',
  MARVIS_STATE_LOCK_TIMEOUT: 'INTERNAL',
  MARVIS_STATE_CORRUPT: 'INTERNAL',
  MARVIS_CLOUD_UNAVAILABLE: 'UNREACHABLE',
  // v1.21: deliberately unmapped. 'MARVIS_AUTH' is not in DSH_CODES either, so this only
  // matters for consistency — but a risk block must never inherit a credential sentence.
  MARVIS_RISK_BLOCKED: 'MARVIS_RISK_BLOCKED',
})

export function dshCodeFor(code: string): string {
  return DSH_CODES[code] ?? code
}

export const RETRYABLE_CODES = Object.freeze(new Set<string>([
  'MARVIS_RATE_LIMITED', 'MARVIS_GATEWAY_ERROR', 'MARVIS_TIMEOUT', 'MARVIS_TRANSPORT',
]))

const TEXT: Record<string, { en: string; zh: string }> = {
  MARVIS_AUTH: {
    en: 'Marvis gateway rejected the credential (401/403 or the socket never opened). Start Marvis, make sure CDP is on port 9222, then run `dsh-connect-marvis login`.',
    zh: 'Marvis gateway 拒绝了凭据（401/403 或连接未建立）。请启动 Marvis、确认 CDP 9222 可用，然后运行 `dsh-connect-marvis login`。',
  },
  MARVIS_RISK_BLOCKED: {
    en: 'Marvis cloud refused the request with its generic risk-control block (403 / 4100404). The account is fine — token refresh and the wallet endpoint still answer. Reduce the request rate (this plugin now backs off automatically), or reuse a single account instead of rotating, then retry in a few minutes.',
    zh: 'Marvis 云端用通用风控码拒绝了这次请求（403 / 4100404）。账号本身没问题——续期和积分接口用同一个 token 都能通。请降低请求频率（插件已自动退避），或暂时只用固定一个账号、不要轮换，过几分钟再试。',
  },
  MARVIS_UNREACHABLE: {
    en: 'Cannot reach the Marvis gateway. Is Marvis running and listening on 127.0.0.1:10123?',
    zh: '连不上 Marvis gateway。请确认 Marvis 正在运行并监听 127.0.0.1:10123。',
  },
  MARVIS_AGENT_NOT_READY: {
    en: 'Marvis gateway is up but the agent is not ready (agent_ready=false). Finish Marvis initialization and retry.',
    zh: 'Marvis gateway 在线但 agent 未就绪（agent_ready=false）。请等 Marvis 初始化完成后重试。',
  },
  MARVIS_GATEWAY_ERROR: {
    en: 'Marvis gateway returned an error for this request.',
    zh: 'Marvis gateway 对该请求返回了错误。',
  },
  MARVIS_TIMEOUT: {
    en: 'Marvis did not answer in time. Increase requestTimeoutMs/idleTimeoutMs or retry with a shorter prompt.',
    zh: 'Marvis 响应超时。可调大 requestTimeoutMs/idleTimeoutMs，或缩短提示词后重试。',
  },
  MARVIS_TRANSPORT: {
    en: 'The Marvis WebSocket transport failed (connect/close/parse). Check the gateway and retry.',
    zh: 'Marvis WebSocket 传输失败（连接/关闭/解析）。请检查 gateway 后重试。',
  },
  MARVIS_RUN_ERROR: {
    en: 'Marvis reported RUN_ERROR for this turn.',
    zh: 'Marvis 本轮返回了 RUN_ERROR。',
  },
  MARVIS_CONFIG: {
    en: 'Invalid Marvis provider configuration.',
    zh: 'Marvis provider 配置无效。',
  },
  MARVIS_NOT_IMPLEMENTED: {
    en: 'The Marvis adapter is not implemented in this build.',
    zh: '此构建尚未实现 Marvis 适配器。',
  },
  QUOTA: {
    en: 'Marvis credit balance is below the configured quotaGuard.minAvail threshold; the call was refused before contacting the gateway.',
    zh: 'Marvis 积分余额低于 quotaGuard.minAvail 阈值，已在调用前拒绝。',
  },
  CONTEXT_WINDOW_EXCEEDED: {
    en: 'The flattened prompt exceeds the Marvis model context window.',
    zh: '展平后的提示词超过 Marvis 模型上下文窗口。',
  },
  EMPTY_RESPONSE: {
    en: 'Marvis finished the turn without any text content.',
    zh: 'Marvis 本轮结束但没有任何文本内容。',
  },
  ABORTED: {
    en: 'The Marvis request was aborted.',
    zh: 'Marvis 请求已被取消。',
  },
  MARVIS_INTERNAL: {
    en: 'Unexpected Marvis adapter failure.',
    zh: 'Marvis 适配器内部错误。',
  },
  MARVIS_RATE_LIMITED: {
    en: 'Marvis rate-limited this request (429 / "too many"). The adapter backs off and retries; reduce concurrency or wait before asking again.',
    zh: 'Marvis 对此请求限流（429 / “too many”）。适配器会退避重试；请降低并发或稍后再试。',
  },
  MARVIS_COOLDOWN: {
    en: 'Marvis is in a rate-limit cooldown after repeated 429 responses. No request was sent; wait for the cooldown to expire.',
    zh: 'Marvis 在连续 429 后进入熔断冷却期；本次未发送请求，请等冷却结束。',
  },
  MARVIS_BUDGET_EXCEEDED: {
    en: 'The plugin\'s own daily token budget is spent, so the call was refused before it reached Marvis — this is not a Marvis quota. It counts fresh input plus output; cache reads are recorded but not charged. Raise budgetDailyTokens, set it to 0 to drop the local ceiling entirely, or set budgetEnabled: false in the plugin config.',
    zh: '这是插件自己的每日 token 预算用完了，请求在触达 Marvis 之前就被拒绝 —— 不是 Marvis 的额度用尽。本地预算只计新增输入 + 输出，缓存读取只记账不收费。可在插件配置里调大 budgetDailyTokens、把它设成 0 彻底取消本地上限（跟着账号积分走），或设 budgetEnabled: false。',
  },
  MARVIS_NO_ACCOUNT: {
    en: 'No enabled Marvis account is available. Add one with `dsh-connect-marvis accounts add` (or `login`).',
    zh: '没有可用的 Marvis 账号。请用 `dsh-connect-marvis accounts add`（或 `login`）添加。',
  },
  MARVIS_STATE_LOCK_TIMEOUT: {
    // The detail carries the lock path. Naming it is the difference between a message that
    // helps and one that tells the user to wait forever: when the holder died, only deleting
    // the file unblocks them, and nothing else in the product names that file.
    en: 'Timed out waiting for the Marvis state lock; another process is holding it. Retry after the running request finishes — if nothing is running, delete the lock file named in the detail and retry.',
    zh: '等待 Marvis 状态锁超时，另一个进程正持有该锁。请等当前请求结束后重试；如果确实没有请求在跑，删除详情中给出的锁文件后重试。',
  },
  MARVIS_STATE_CORRUPT: {
    en: 'A Marvis state file is unreadable or corrupt. Inspect the path in the detail and remove/fix it; the adapter fails closed until then.',
    zh: 'Marvis 状态文件损坏或不可读。请检查详情中的路径并修复；在此之前适配器按 fail-closed 处理。',
  },
  MARVIS_CLOUD_UNAVAILABLE: {
    en: 'The Marvis cloud path is unavailable: no readable login on this machine, no beacon addon, or the endpoint is unreachable. Sign in by scanning a QR code on the Cloud tab of this plugin, or point MARVIS_BEACON_ADDON at the client\'s beacon_napi.node if it is installed outside the standard folders.',
    zh: 'Marvis 云端通道不可用：本机没有可读的登录凭据、缺少 beacon 组件，或端点不可达。可以在本插件「云端账号」页扫码登录；如果客户端装在非标准目录，请把 MARVIS_BEACON_ADDON 指向它的 beacon_napi.node。',
  },
  MARVIS_USAGE_UNAVAILABLE: {
    en: 'Usage statistics are temporarily unavailable from Marvis.',
    zh: '暂时无法从 Marvis 获取用量统计。',
  },
}

export type Locale = 'en' | 'zh-CN'

export function messageFor(code: string, locale: Locale = 'en', detail = ''): string {
  const entry = TEXT[code] ?? TEXT.MARVIS_INTERNAL!
  const base = locale === 'zh-CN' ? entry.zh : entry.en
  return detail ? `${base} [${detail}]` : base
}

/**
 * v1.24.43: cloud-path-specific sentences.
 *
 * The canonical TEXT table above is written for the local Marvis gateway path — it tells the
 * user to start Marvis, open CDP on port 9222, or check 127.0.0.1:10123 and a WebSocket. The
 * offline cloud path uses none of those: it talks HTTPS directly to the Marvis cloud endpoint
 * with credentials read from the local vault. Showing gateway instructions on a cloud failure
 * sends the user hunting for a gateway that does not exist, which is worse than no advice.
 *
 * Codes not listed here fall back to the canonical TEXT, so the stable code contract and every
 * other message are untouched. The detail suffix is preserved exactly as `messageFor` does.
 */
const CLOUD_TEXT: Readonly<Partial<Record<string, { en: string; zh: string }>>> = Object.freeze({
  [CODES.AUTH]: {
    en: 'Marvis cloud rejected this account’s credential (401/403). Re-scan the QR code on the Cloud Accounts tab to sign in again; a healthy token is refreshed automatically.',
    zh: 'Marvis 云端拒绝了此账号的凭据（401/403）。请在「云端账号」页重新扫码登录；正常凭据会自动续期。',
  },
  [CODES.QUOTA]: {
    en: 'This Marvis account is out of credit (402), so the cloud endpoint refused the request. Add credits or switch to another account, then retry.',
    zh: '此 Marvis 账号积分已用尽（402），云端端点拒绝了请求。请充值或切换到其它账号后重试。',
  },
  [CODES.UNREACHABLE]: {
    en: 'Cannot reach the Marvis cloud endpoint. Check your network connection and retry.',
    zh: '无法连接 Marvis 云端端点。请检查网络后重试。',
  },
  [CODES.GATEWAY_ERROR]: {
    en: 'The Marvis cloud endpoint returned an error for this request. Retry; if it persists, the service may be temporarily unavailable.',
    zh: 'Marvis 云端端点对该请求返回了错误。请重试；若持续出错，服务可能暂时不可用。',
  },
  [CODES.TRANSPORT]: {
    en: 'The connection to the Marvis cloud endpoint was interrupted (connect/close/parse). This is usually transient and the request will be retried; if it keeps happening, check your network.',
    zh: '到 Marvis 云端的连接中断（连接/关闭/解析）。这通常是暂时的，请求会自动重试；如持续发生请检查网络。',
  },
})

/** Cloud-path message with the same signature and detail-suffix rules as `messageFor`. */
export function cloudMessageFor(code: string, locale: Locale = 'en', detail = ''): string {
  const entry = CLOUD_TEXT[code] ?? TEXT[code] ?? TEXT.MARVIS_INTERNAL!
  const base = locale === 'zh-CN' ? entry.zh : entry.en
  return detail ? `${base} [${detail}]` : base
}

export interface ContextOverflowFacts {
  estimated?: number
  reserved?: number
  window?: number
  model?: string
  serverCode?: number | string
  serverMessage?: string
}

/**
 * The sentence a user sees when a request cannot fit.
 *
 * Compression is owned by the host`s billion-context plugin (`compress` tool), not by this
 * adapter. The message must stay truthful about what can and cannot be done in THIS session:
 * once a request is over the window the model cannot run, but the host `compress` tool is a
 * separate mechanism that can still fold the session so a fresh request fits.
 */
export function contextOverflowDetail(facts: ContextOverflowFacts = {}): string {
  const parts: string[] = []
  if (facts.serverCode !== undefined) {
    const raw = facts.serverMessage ? `${facts.serverCode}: ${facts.serverMessage}` : String(facts.serverCode)
    parts.push(`Marvis 云端判定超出上下文窗口（${raw}）`)
  } else {
    parts.push(`上下文已超出 Marvis 窗口：估算 ${facts.estimated ?? '?'} tokens（预留输出 ${facts.reserved ?? '?'}，窗口 ${facts.window ?? '?'}，模型 ${facts.model ?? '?'}）`)
  }
  parts.push('本条请求已无法继续；请先用宿主的 /acp（或 acp_status）查看用量和可压缩区间，再用 compress 从最旧的可压缩区间开始折叠，每压一段重新看一次用量，直到估算用量低于窗口的 60%（1M 窗口约 60 万）；保留最近 10 轮和当前任务，不要一次全压。压缩完成后重新发送本条请求；如果当前会话已经超到连压缩指令都发不出去，只能新开会话')
  parts.push(facts.serverCode !== undefined ? '请求未重试、未扣额度' : '请求未发送、未重试、未扣额度')
  return parts.join('。') + '。'
}

/**
 * One sentence about what the automatic fold did, appended to an overflow refusal.
 *
 * The refusal text above already tells the user how to fold by hand. What it cannot say is
 * whether the plugin ALREADY tried, and why that failed — and without that the user's next
 * action is a guess. Three outcomes, three different next steps:
 *
 *   folded    — a fold ran and the request still did not fit; retrying the same turn will not
 *               help, so say so plainly instead of inviting another attempt.
 *   skipped   — no fold was possible, and the reason names which precondition was missing.
 *   (none)    — the fold never ran; the advice below is the whole answer.
 *
 * @param attempted - whether a fold actually ran for this turn.
 * @param reason - why it was skipped, when it was.
 * @returns a leading space plus one sentence, or '' when there is nothing to add.
 */
export function overflowAdvice(attempted: boolean, reason: string | null): string {
  const EXPLAIN: Record<string, string> = {
    disabled: '自动折叠已被关闭（contextRescue）',
    'no-session': '本次请求没有会话 id，插件无法拿到可折叠的历史',
    'no-service': '宿主没有提供 compaction 服务',
    'no-history': '历史里没有可折叠的区间（可能整个历史都在最近保留范围内）',
    'no-rederive': '折叠后无法重新推导消息列表',
    'rescue-failed': '折叠过程出错',
    'summary-failed': '摘要生成失败（模型没有返回可用摘要）',
    nested: '这是一次摘要请求本身，不能再折叠',
    'oversized-message':
      '有一条消息本身就超过了单次摘要的尺寸上限，折叠历史无法让它变小 —— 这类请求只能删除或改写那条消息，或者换用窗口更大的模型',
  }
  if (attempted) {
    return '。插件已尝试自动折叠历史，但仍放不下这条请求 —— 重复发送不会有不同结果，请按上面的步骤用 compress 手动压缩，或换一个窗口更大的模型'
  }
  if (reason !== null && EXPLAIN[reason] !== undefined) {
    return `。插件无法自动折叠：${EXPLAIN[reason]}`
  }
  return ''
}

export interface MarvisErrorOptions {
  detail?: string
  raw?: unknown
  status?: number
  retryable?: boolean
  cause?: unknown
  retryAfterMs?: number
}

export class MarvisError extends Error {
  // `declare` (not a bare field) so tsc emits no runtime class fields: the compiled
  // constructor must produce exactly the same own-property set & order as lib/errors.js.
  // A bare `readonly retryAfterMs?: number` becomes `retryAfterMs;` in the JS output,
  // adding an own property (value undefined) that lib never has — a shape drift.
  declare readonly code: string
  declare readonly detail: string
  declare readonly raw: unknown
  declare readonly status?: number
  declare readonly retryable: boolean
  declare readonly retryAfterMs?: number
  declare readonly zh: string
  declare readonly en: string

  constructor(code: string, options: MarvisErrorOptions = {}) {
    const detail = options.detail ?? ''
    super(`${code}: ${messageFor(code, 'en', detail)}`)
    this.name = 'MarvisError'
    this.code = code
    this.detail = detail
    this.raw = options.raw
    // DSH validates this again and `LlmError` *throws* on an out-of-range code, which would
    // replace the real failure with an argument error; NaN additionally trips the lossless-JSON
    // guard on the stream chunk. Anything that is not a real HTTP status is dropped instead.
    this.status =
      typeof options.status === 'number' && Number.isInteger(options.status) && options.status >= 100 && options.status <= 599
        ? options.status
        : undefined
    this.retryable = options.retryable ?? false
    if (Number.isFinite(options.retryAfterMs) && (options.retryAfterMs ?? 0) > 0) {
      this.retryAfterMs = options.retryAfterMs
    }
    this.zh = messageFor(code, 'zh-CN', detail)
    this.en = messageFor(code, 'en', detail)
    if (options.cause) this.cause = options.cause
  }

  localized(locale: Locale): string {
    return locale === 'zh-CN' ? this.zh : this.en
  }
}

export function codeForStatus(status: number): string {
  if (status === 401 || status === 403) return CODES.AUTH
  if (status === 429) return CODES.RATE_LIMITED
  if (status === 402) return CODES.QUOTA
  if (status === 404) return CODES.UNREACHABLE
  if (status >= 500) return CODES.GATEWAY_ERROR
  return CODES.GATEWAY_ERROR
}

export interface GatewayErrorShape {
  code?: string | number
  message?: string
  retryAfterMs?: number
}

export function fromGatewayError(error: GatewayErrorShape = {}): MarvisError {
  const rawCode = String(error.code ?? '')
  const message = String(error.message ?? '')
  const haystack = rawCode + ' ' + message
  let code: string = CODES.GATEWAY_ERROR
  if (/401|403|auth|login|token/i.test(haystack)) code = CODES.AUTH
  else if (/rate.?limit|too many|429/i.test(haystack)) code = CODES.RATE_LIMITED
  else if (/budget|daily limit/i.test(haystack)) code = CODES.BUDGET_EXCEEDED
  else if (/quota|credit|balance|insufficient/i.test(haystack)) code = CODES.QUOTA
  else if (/context|too.?long|length/i.test(haystack)) code = CODES.CONTEXT_WINDOW_EXCEEDED
  const retryAfterMs = Number.isFinite(error.retryAfterMs) && (error.retryAfterMs ?? 0) > 0 ? error.retryAfterMs : undefined
  return new MarvisError(code, {
    detail: rawCode ? `${rawCode}: ${message}` : message,
    raw: error,
    retryable: RETRYABLE_CODES.has(code),
    ...(retryAfterMs ? { retryAfterMs } : {}),
  })
}

export interface DshFailure {
  message: string
  code: string
  status?: number
  providerRetryAfterMs?: number
  requestId?: string
}

export function toFailure(err: unknown, locale: Locale = 'en'): DshFailure {
  if (err instanceof MarvisError) {
    return {
      message: err.localized(locale),
      code: dshCodeFor(err.code),
      ...(typeof err.status === 'number' && Number.isInteger(err.status) ? { status: err.status } : {}),
      ...(err.retryAfterMs ? { providerRetryAfterMs: err.retryAfterMs } : {}),
    }
  }
  const message = err instanceof Error ? err.message : String(err)
  return { message, code: CODES.INTERNAL }
}
