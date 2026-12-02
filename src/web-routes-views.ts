/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Projections for `/marvis/summary` (PLAN-UI §2.2): wallet, budget, accounts and
 * limiter views. Kept separate from the route handlers so their line budgets hold
 * (U1-R6 split); all credential strings pass through `safeMessage` before leaving.
 */
import { CODES, MarvisError, messageFor, type Locale } from './errors.js'
import { Limiter } from './limiter.js'
import { checkBudget, dayKey, localDayKey, migrateBudget } from './usage.js'
import { normalizeWallet, summarizeWallet } from './wallet.js'
import { safeMessage, warning } from './web-routes-util.js'

interface WalletUsage {
  window?: { days?: unknown }
  last7?: unknown
  observedDays?: unknown
}
interface CacheShape {
  cached?: unknown
  cachedAt?: unknown
}
interface WalletNumbers {
  avail: number
  total: number
  used: number
  frozen: number
  saved: number
  status: number
}
interface ViewAccount {
  id: unknown
  label: unknown
  host?: unknown
  port?: unknown
  tokenMasked?: unknown
  token?: unknown
  lastOkAt?: unknown
  benchedUntil?: unknown
  wallet?: { avail?: unknown; total?: unknown; used?: unknown; status?: unknown } | null
  lastError?: { code?: unknown; at?: unknown } | null
}
interface Daily429 {
  date?: unknown
  count?: unknown
}
interface LimiterAccount {
  cooldownUntil?: unknown
  nextAllowedAt?: unknown
  daily429?: Daily429
  consecutiveRateLimits?: unknown
}
interface LimiterSnapshotView {
  active?: unknown
  account?: LimiterAccount
  config?: { minIntervalMs?: unknown }
}
interface WarningResult {
  code: string
  message: string
}
interface LimiterContext {
  home?: string
  config: Record<string, unknown>
  warnings: WarningResult[]
  deps: { limiterSnapshot?: () => Promise<LimiterSnapshotView> }
}

/** @param state @param config @param now */
export function budgetView(state: unknown, config: Record<string, unknown>, now: number) {
  const enabled = config.budgetEnabled !== false
  const limit = Number(config.budgetDailyTokens) || 0
  // v1.18: 0 means the local gate does not cap anything; the credits do.
  const unlimited = limit <= 0
  // v1.24.29: same calendar the migration stamps the counter with — comparing a local date
  // against a UTC one would report 0 for eight hours a day on a UTC+8 machine.
  const date = localDayKey(now)
  // v1.17: read the counter through the same migration the gate uses. Reading the raw field
  // would report the pre-v1.17 cache-inclusive number on the very first call after upgrading,
  // while the gate had already accepted the turn against the rebuilt one.
  const migrated = migrateBudget(state, now)
  const used = migrated.date === date ? migrated.usedTokens : 0
  let over = false
  if (enabled) {
    try {
      checkBudget({ state, config, now } as unknown as Parameters<typeof checkBudget>[0])
    } catch (err) {
      if (err instanceof MarvisError && err.code === CODES.BUDGET_EXCEEDED) over = true
      else throw err
    }
  }
  // v1.17: the counter charges input+output, while the ledger row keeps the cache-inclusive
  // total. Both are reported so the console can show why the number is what it is, instead of
  // leaving a user to guess whether the gate is lying about their usage.
  const day: { input?: unknown; output?: unknown; cached?: unknown; total?: unknown } =
    (state as { days?: Record<string, unknown> } | null | undefined)?.days?.[date] ?? {}
  return {
    enabled,
    dailyTokens: limit,
    usedTokens: used,
    inputTokens: Number(day.input) || 0,
    outputTokens: Number(day.output) || 0,
    cachedTokens: Number(day.cached) || 0,
    ledgerTokens: Number(day.total) || 0,
    unlimited,
    remainingTokens: unlimited ? 0 : Math.max(0, limit - used),
    over,
    failClosed: config.budgetFailClosed !== false,
    date,
    source: 'usage',
  }
}

/**
 * A store asked with `mask: true` hands back an already-masked `token`. Masking that again
 * reports the mask's length (16) instead of the secret's (36) — a wrong number that makes the
 * console look like it stores 16-char tokens. Recognise the shape and pass it through.
 *
 * @param token
 */
function maskAlready(token: unknown) {
  if (!token) return null
  const text = String(token)
  if (text.includes('****(')) return text
  return `${text.slice(0, 8)}****(${text.length})`
}

/** Gateway frames use `*_tokens`; `getWallet`/`peekWalletCache` already normalize. Accept both. */
function walletNumbers(raw: unknown): WalletNumbers | null {
  if (!raw || typeof raw !== 'object') return null
  if ('avail_tokens' in raw || 'total_tokens' in raw || 'used_tokens' in raw) return normalizeWallet(raw as Record<string, unknown>) as unknown as WalletNumbers
  const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
  return {
    avail: num((raw as Record<string, unknown>).avail),
    total: num((raw as Record<string, unknown>).total),
    used: num((raw as Record<string, unknown>).used),
    frozen: num((raw as Record<string, unknown>).frozen),
    saved: num((raw as Record<string, unknown>).saved),
    status: num((raw as Record<string, unknown>).status),
  }
}

/** @param raw @param usage @param config @param now */
export function walletView(raw: unknown, usage: unknown, config: Record<string, unknown>, now: number) {
  const base = walletNumbers(raw)
  if (!base) return null
  const span = Math.max(1, Number((usage as WalletUsage | null | undefined)?.window?.days) || 7)
  const derived = summarizeWallet(base, {
    avgDaily: (Number((usage as WalletUsage | null | undefined)?.last7) || 0) / span,
    observedDays: Number((usage as WalletUsage | null | undefined)?.observedDays) || 0,
    quotaLowPct: Number(config.quotaLowPct),
  })
  const cached = Boolean((raw as CacheShape | null | undefined)?.cached)
  const cachedAt = Number((raw as CacheShape | null | undefined)?.cachedAt) || 0
  const ttl = Number(config.quotaTtlMs) || 60000
  // A cached wallet has its own age; `now` is only the timestamp for a live read.
  const stale = cached ? cachedAt > 0 ? now - cachedAt > ttl : true : false
  const updatedAt = cached && cachedAt > 0 ? new Date(cachedAt).toISOString() : new Date(now).toISOString()
  return {
    avail: base.avail,
    total: base.total,
    used: base.used,
    frozen: base.frozen,
    remainingPct: derived.remainingPct,
    estimatedDaysLeft: derived.estimatedDaysLeft,
    observedDays: Number((usage as WalletUsage | null | undefined)?.observedDays) || 0,
    lowQuota: derived.lowQuota,
    source: cached ? 'cache' : 'live',
    updatedAt,
    stale,
  }
}

/** @param accounts @param activeId @param now @param locale */
export function accountsView(accounts: ViewAccount[], activeId: string | null, now: number, locale = 'en') {
  return accounts.map((account) => {
    const benchedUntil = Number(account?.benchedUntil) || 0
    const wallet = account?.wallet
    const lastError = account?.lastError
    return {
      id: account.id,
      label: account.label,
      host: account.host ?? null,
      port: account.port ?? null,
      tokenMasked: account.tokenMasked ?? maskAlready(account.token),
      active: account.id === activeId,
      lastOkAt: account.lastOkAt ?? null,
      // `lastError.message` is attacker-influenced gateway text. We do not echo it at all:
      // the message is rebuilt from our own code table (then safeMessage, belt and braces).
      lastError: lastError
        ? { code: lastError.code ?? 'MARVIS_UNKNOWN', message: safeMessage(canonicalMessage(lastError.code, locale)), at: lastError.at ?? null }
        : null,
      benched: benchedUntil > now,
      benchedRemainingMs: Math.max(0, benchedUntil - now),
      wallet: wallet
        ? { avail: Number(wallet.avail) || 0, total: Number(wallet.total) || 0, used: Number(wallet.used) || 0, status: Number(wallet.status) || 0 }
        : null,
    }
  })
}

/** Canonical, locale-aware text for an error code; unknown codes fall back to a generic line. */
function canonicalMessage(code: unknown, locale: string) {
  try {
    return messageFor(code as string, locale as Locale)
  } catch {
    return messageFor(CODES.GATEWAY_ERROR, locale as Locale)
  }
}

/** @param o @param now */
export async function limiterView(o: LimiterContext, now: number) {
  try {
    const snap = o.deps.limiterSnapshot
      ? await o.deps.limiterSnapshot()
      : await new Limiter({ config: o.config, home: o.home } as unknown as ConstructorParameters<typeof Limiter>[0]).snapshot()
    const account: LimiterAccount = snap?.account ?? {}
    const cooldownUntil = Number(account.cooldownUntil) || 0
    const nextAllowedAt = Number(account.nextAllowedAt) || 0
    const daily = account.daily429?.date === dayKey(now) ? account.daily429 : { date: dayKey(now), count: 0 }
    return {
      // `active` is a boolean lease flag (PLAN-UI §2.2); the raw snapshot holds the count.
      active: Number(snap?.active) > 0,
      cooldownUntil: cooldownUntil > 0 ? cooldownUntil : null,
      cooldownRemainingMs: cooldownUntil > 0 ? Math.max(0, cooldownUntil - now) : 0,
      consecutiveRateLimits: Number(account.consecutiveRateLimits) || 0,
      today429: Number(daily.count) || 0,
      today429Date: daily.date,
      nextAllowedAt: nextAllowedAt > 0 ? nextAllowedAt : null,
      minIntervalMs: Number(snap?.config?.minIntervalMs ?? o.config.minIntervalMs),
    }
  } catch (err) {
    o.warnings.push(warning('LIMITER_UNAVAILABLE', err))
    return { active: false, cooldownUntil: null, cooldownRemainingMs: 0, consecutiveRateLimits: 0, today429: 0, today429Date: dayKey(now), nextAllowedAt: null, minIntervalMs: Number(o.config.minIntervalMs) }
  }
}
