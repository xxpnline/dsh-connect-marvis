/**
 * Plugin configuration: defaults, coercion and a schemastery-compatible `Config`.
 *
 * Zero-dependency by design (GATE0 D3): cordis only requires `Config` to be callable —
 * `resolveConfig` invokes `Config(value)` — so a plain normalizing function is a valid
 * schema substitute and avoids importing `@deepseek-ai/schemastery` from this bundle.
 *
 * v0.2 added the flat limiter/budget/failover fields from PLAN §2.4. v0.5 removes the
 * v0.2 clamp that forced `failoverOnRateLimit` to false.
 *
 * Migrated verbatim from lib/config.js (v0.5.1) — behavior unchanged, types added.
 */

export interface CustomModel {
  id: string
  name: string
  imageInput?: boolean
}

export interface MarvisConfig {
  gatewayHost: string
  gatewayPort: number
  gatewayToken: string
  cdpPort: number
  autoDiscover: boolean
  reuseConversation: boolean
  requestTimeoutMs: number
  idleTimeoutMs: number
  connectTimeoutMs: number
  ackTimeoutMs: number
  showReasoning: boolean
  imageInput: boolean
  locale: 'auto' | 'zh-CN' | 'en'
  quotaGuardEnabled: boolean
  quotaMinAvail: number
  quotaTtlMs: number
  maxRetries: number
  customModels: CustomModel[]
  limiterEnabled: boolean
  maxConcurrent: number
  minIntervalMs: number
  jitterMs: number
  maxRequestsPerMinute: number
  backoffBaseMs: number
  backoffMaxMs: number
  rateLimitCircuitThreshold: number
  cooldownStepsMs: number[]
  budgetEnabled: boolean
  budgetDailyTokens: number
  budgetFailClosed: boolean
  stateDir: string
  failoverOnAuth: boolean
  failoverOnQuota: boolean
  failoverOnRateLimit: boolean
  autoSwitch: boolean
  maxSwitchesPerCall: number
  usageRefreshMs: number
  quotaLowPct: number
  clamped: Record<string, unknown>
}

export const DEFAULTS = Object.freeze({
  gatewayHost: '127.0.0.1',
  gatewayPort: 10123,
  gatewayToken: '',
  cdpPort: 9222,
  autoDiscover: true,
  reuseConversation: true,
  requestTimeoutMs: 180000,
  idleTimeoutMs: 60000,
  connectTimeoutMs: 10000,
  ackTimeoutMs: 15000,
  showReasoning: false,
  imageInput: false,
  locale: 'auto',
  quotaGuardEnabled: true,
  quotaMinAvail: 1000,
  quotaTtlMs: 60000,
  maxRetries: 1,
  customModels: [] as CustomModel[],
  limiterEnabled: true,
  maxConcurrent: 1,
  minIntervalMs: 1500,
  jitterMs: 400,
  maxRequestsPerMinute: 20,
  backoffBaseMs: 1000,
  backoffMaxMs: 60000,
  rateLimitCircuitThreshold: 3,
  cooldownStepsMs: [60000, 300000, 900000],
  budgetEnabled: true,
  // v1.11: was 2,000,000. A long conversation re-sends the whole prompt every turn, and
  // `recordTurnUsage` charges cache reads at 1:1, so 2M is about four turns of a big context
  // -- the gate then refuses with DSH `QUOTA` while the real Marvis wallet is still full.
  // 20M keeps the runaway guard (a looping adapter still stops) without tripping on a
  // normal working day.
  budgetDailyTokens: 20000000,
  budgetFailClosed: true,
  stateDir: '',
  failoverOnAuth: true,
  failoverOnQuota: true,
  failoverOnRateLimit: true,
  autoSwitch: true,
  maxSwitchesPerCall: 2,
  usageRefreshMs: 300000,
  quotaLowPct: 5,
})

type RawConfig = Record<string, unknown> | null | undefined

function toInt(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.floor(n)))
}

function normalizeSteps(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return [...fallback]
  const steps = value
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.floor(n))
    .sort((a, b) => a - b)
  return steps.length ? steps : [...fallback]
}

/** Merge user config over defaults. Never throws: a half-written config must not break plugin loading. */
export function normalizeConfig(input: RawConfig = {}): MarvisConfig {
  const raw: Record<string, unknown> = input && typeof input === 'object' ? input : {}
  const quota = raw.quotaGuard && typeof raw.quotaGuard === 'object' ? raw.quotaGuard as Record<string, unknown> : {}
  const backoffBaseMs = clampInt(raw.backoffBaseMs, DEFAULTS.backoffBaseMs, 50, 60000)
  const clamped: Record<string, unknown> = {}
  const locale = raw.locale
  return {
    gatewayHost: typeof raw.gatewayHost === 'string' && raw.gatewayHost ? raw.gatewayHost : DEFAULTS.gatewayHost,
    gatewayPort: toInt(raw.gatewayPort, DEFAULTS.gatewayPort),
    gatewayToken: typeof raw.gatewayToken === 'string' ? raw.gatewayToken : '',
    cdpPort: toInt(raw.cdpPort, DEFAULTS.cdpPort),
    autoDiscover: raw.autoDiscover !== false,
    reuseConversation: raw.reuseConversation !== false,
    requestTimeoutMs: toInt(raw.requestTimeoutMs, DEFAULTS.requestTimeoutMs),
    idleTimeoutMs: toInt(raw.idleTimeoutMs, DEFAULTS.idleTimeoutMs),
    connectTimeoutMs: toInt(raw.connectTimeoutMs, DEFAULTS.connectTimeoutMs),
    ackTimeoutMs: toInt(raw.ackTimeoutMs, DEFAULTS.ackTimeoutMs),
    showReasoning: raw.showReasoning === true,
    imageInput: raw.imageInput === true,
    locale: locale === 'zh-CN' || locale === 'en' ? locale : 'auto',
    quotaGuardEnabled: quota.enabled !== false && raw.quotaGuardEnabled !== false,
    quotaMinAvail: toInt(quota.minAvail ?? raw.quotaMinAvail, DEFAULTS.quotaMinAvail),
    quotaTtlMs: toInt(quota.ttlMs ?? raw.quotaTtlMs, DEFAULTS.quotaTtlMs),
    maxRetries: Number.isFinite(Number(raw.maxRetries)) ? Math.max(0, Math.min(5, Number(raw.maxRetries))) : DEFAULTS.maxRetries,
    customModels: Array.isArray(raw.customModels)
      ? raw.customModels
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object' && typeof (m as Record<string, unknown>).id === 'string' && String((m as Record<string, unknown>).id).trim()))
          .map((m) => ({
            id: String(m.id).trim(),
            name: String(m.name ?? m.id).trim() || String(m.id).trim(),
            ...(typeof m.imageInput === 'boolean' ? { imageInput: m.imageInput } : {}),
          }))
      : [],
    limiterEnabled: raw.limiterEnabled !== false,
    maxConcurrent: clampInt(raw.maxConcurrent, DEFAULTS.maxConcurrent, 1, 10),
    minIntervalMs: clampInt(raw.minIntervalMs, DEFAULTS.minIntervalMs, 0, 60000),
    jitterMs: clampInt(raw.jitterMs, DEFAULTS.jitterMs, 0, 5000),
    maxRequestsPerMinute: clampInt(raw.maxRequestsPerMinute, DEFAULTS.maxRequestsPerMinute, 1, 600),
    backoffBaseMs,
    backoffMaxMs: clampInt(raw.backoffMaxMs, DEFAULTS.backoffMaxMs, backoffBaseMs, 600000),
    rateLimitCircuitThreshold: clampInt(raw.rateLimitCircuitThreshold, DEFAULTS.rateLimitCircuitThreshold, 1, 10),
    cooldownStepsMs: normalizeSteps(raw.cooldownStepsMs, DEFAULTS.cooldownStepsMs),
    budgetEnabled: raw.budgetEnabled !== false,
    budgetDailyTokens: clampInt(raw.budgetDailyTokens, DEFAULTS.budgetDailyTokens, 1, 100000000),
    budgetFailClosed: raw.budgetFailClosed !== false,
    stateDir: typeof raw.stateDir === 'string' ? raw.stateDir.trim() : '',
    failoverOnAuth: raw.failoverOnAuth !== false,
    failoverOnQuota: raw.failoverOnQuota !== false,
    failoverOnRateLimit: raw.failoverOnRateLimit !== false,
    autoSwitch: raw.autoSwitch !== false,
    maxSwitchesPerCall: clampInt(raw.maxSwitchesPerCall, DEFAULTS.maxSwitchesPerCall, 0, 5),
    usageRefreshMs: clampInt(raw.usageRefreshMs, DEFAULTS.usageRefreshMs, 1000, 86400000),
    quotaLowPct: clampInt(raw.quotaLowPct, DEFAULTS.quotaLowPct, 0, 100),
    clamped,
  }
}

export interface StandardSchemaResult<T> {
  value?: T
  issues?: Array<{ message: string; path: string[] }>
}

export interface ConfigCallable {
  (input: unknown): MarvisConfig
  toString: () => string
  dict: () => Record<string, string>
  '~standard': {
    version: 1
    vendor: string
    validate: (input: unknown) => StandardSchemaResult<MarvisConfig>
  }
}

/** Callable schema: kept for compatibility with older cordis, which invoked `Config(input)`. */
export const Config = ((input: unknown) => normalizeConfig(input as RawConfig)) as ConfigCallable

Config.toString = () => 'MarvisProviderConfig'
Config.dict = () => ({
  gatewayHost: 'string',
  gatewayPort: 'number',
  gatewayToken: 'string',
  cdpPort: 'number',
  autoDiscover: 'boolean',
  reuseConversation: 'boolean',
  showReasoning: 'boolean',
  imageInput: 'boolean',
  locale: "'auto' | 'zh-CN' | 'en'",
  quotaGuard: '{ enabled?: boolean, minAvail?: number, ttlMs?: number }',
  limiterEnabled: 'boolean',
  maxConcurrent: 'number',
  minIntervalMs: 'number',
  jitterMs: 'number',
  maxRequestsPerMinute: 'number',
  backoffBaseMs: 'number',
  backoffMaxMs: 'number',
  rateLimitCircuitThreshold: 'number',
  cooldownStepsMs: 'number[]',
  budgetEnabled: 'boolean',
  budgetDailyTokens: 'number',
  budgetFailClosed: 'boolean',
  stateDir: 'string',
  failoverOnAuth: 'boolean',
  failoverOnQuota: 'boolean',
  failoverOnRateLimit: 'boolean',
  autoSwitch: 'boolean',
  maxSwitchesPerCall: 'integer 0..5',
  usageRefreshMs: 'number',
  quotaLowPct: 'number',
})

/** Standard Schema v1 surface — current cordis validates exclusively through this. */
Config['~standard'] = {
  version: 1,
  vendor: 'dsh-connect-marvis',
  validate(input: unknown) {
    try {
      return {
        value: normalizeConfig({
          ...envDefaults(process.env),
          ...(input && typeof input === 'object' ? input : {}),
        }),
      }
    } catch (err) {
      return { issues: [{ message: err instanceof Error ? err.message : String(err), path: [] }] }
    }
  },
}

/** Environment defaults for the hosted plugin. Explicit config always wins. */
export function envDefaults(env: NodeJS.ProcessEnv = process.env): Partial<Pick<MarvisConfig, 'gatewayHost' | 'gatewayPort' | 'gatewayToken'>> {
  const out: Partial<Pick<MarvisConfig, 'gatewayHost' | 'gatewayPort' | 'gatewayToken'>> = {}
  if (env.MARVIS_GATEWAY_HOST) out.gatewayHost = env.MARVIS_GATEWAY_HOST
  if (env.MARVIS_GATEWAY_PORT) {
    const port = Number(env.MARVIS_GATEWAY_PORT)
    if (Number.isInteger(port) && port > 0 && port <= 65535) out.gatewayPort = port
  }
  if (env.MARVIS_GATEWAY_TOKEN) out.gatewayToken = env.MARVIS_GATEWAY_TOKEN
  return out
}
