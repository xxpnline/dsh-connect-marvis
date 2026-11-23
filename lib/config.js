/**
 * Plugin configuration: defaults, coercion and a schemastery-compatible `Config`.
 *
 * Zero-dependency by design (GATE0 D3): cordis only requires `Config` to be callable —
 * `resolveConfig` invokes `Config(value)` — so a plain normalizing function is a valid
 * schema substitute and avoids importing `@deepseek-ai/schemastery` from this bundle.
 *
 * v0.2 added the flat limiter/budget/failover fields from PLAN §2.4. v0.5 removes the
 * v0.2 clamp that forced `failoverOnRateLimit` to false: switching accounts on a preflight
 * 429/402/401 is an explicit, user-editable policy (`lib/pool.js`, `pool-policy.json`), and
 * a switch still never happens after the first `agent.run` frame.
 */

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
  customModels: [],
  // v0.2 limiter / budget / failover (PLAN §2.4)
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
  // A Marvis turn costs ~25k tokens (the 省心组合 prelude alone is ~24k), so 200k/day was
  // about eight turns and blocked real use after one afternoon. 2M/day keeps the guard
  // meaningful (it still stops a runaway loop) without refusing normal work.
  budgetDailyTokens: 2000000,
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

/** @param {unknown} value @param {number} fallback */
function toInt(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

/** @param {unknown} value @param {number} fallback @param {number} min @param {number} max */
function clampInt(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.floor(n)))
}

/** @param {unknown} value @param {number[]} fallback */
function normalizeSteps(value, fallback) {
  if (!Array.isArray(value)) return [...fallback]
  const steps = value
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.floor(n))
    .sort((a, b) => a - b)
  return steps.length ? steps : [...fallback]
}

/**
 * Merge user config over defaults. Never throws: a half-written config (e.g. no token yet)
 * must not break plugin loading (SPEC MUST 8).
 * @param {Record<string, any>|undefined|null} input
 */
export function normalizeConfig(input = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  const quota = raw.quotaGuard && typeof raw.quotaGuard === 'object' ? raw.quotaGuard : {}
  const backoffBaseMs = clampInt(raw.backoffBaseMs, DEFAULTS.backoffBaseMs, 50, 60000)
  // v0.5: these three flags are defaults for `pool-policy.json`, which the console can
  // edit at runtime. They are no longer clamped — a user who turns switching on means it.
  const clamped = {}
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
    locale: ['auto', 'zh-CN', 'en'].includes(raw.locale) ? raw.locale : 'auto',
    quotaGuardEnabled: quota.enabled !== false && raw.quotaGuardEnabled !== false,
    quotaMinAvail: toInt(quota.minAvail ?? raw.quotaMinAvail, DEFAULTS.quotaMinAvail),
    quotaTtlMs: toInt(quota.ttlMs ?? raw.quotaTtlMs, DEFAULTS.quotaTtlMs),
    maxRetries: Number.isFinite(Number(raw.maxRetries)) ? Math.max(0, Math.min(5, Number(raw.maxRetries))) : DEFAULTS.maxRetries,
    customModels: Array.isArray(raw.customModels)
      ? raw.customModels
          .filter((m) => m && typeof m.id === 'string' && m.id.trim())
          .map((m) => ({
            id: m.id.trim(),
            name: String(m.name ?? m.id).trim() || m.id.trim(),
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

/**
 * Callable schema: kept for compatibility with older cordis, which invoked `Config(input)`.
 * @param {unknown} input
 */
export function Config(input) {
  return normalizeConfig(input)
}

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

/**
 * Standard Schema v1 surface. Current cordis (4.1.0) resolves plugin config exclusively
 * through `Config['~standard'].validate(config)` and rejects plain callables; this is the
 * zero-dependency equivalent of a schemastery schema (GATE0 D3).
 */
Config['~standard'] = {
  version: 1,
  vendor: 'dsh-connect-marvis',
  validate(input) {
    try {
      // cordis validates the raw entry config before apply(), so environment defaults
      // must be folded in here as well; explicit config still wins.
      return {
        value: normalizeConfig({
          ...envDefaults(process.env),
          ...(input && typeof input === 'object' ? input : {}),
        }),
      }
    } catch (err) {
      return { issues: [{ message: String(err?.message ?? err), path: [] }] }
    }
  },
}

/**
 * Environment defaults for the hosted plugin. The CLI has always accepted
 * `MARVIS_GATEWAY_HOST/PORT/TOKEN`; the plugin now honours the same three so a
 * simulation/headless profile can point at a mock gateway without patching profile
 * YAML. Explicit config always wins: these values are spread *under* `rawConfig`.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{gatewayHost?: string, gatewayPort?: number, gatewayToken?: string}}
 */
export function envDefaults(env = process.env) {
  /** @type {{gatewayHost?: string, gatewayPort?: number, gatewayToken?: string}} */
  const out = {}
  if (env?.MARVIS_GATEWAY_HOST) out.gatewayHost = env.MARVIS_GATEWAY_HOST
  if (env?.MARVIS_GATEWAY_PORT) {
    const port = Number(env.MARVIS_GATEWAY_PORT)
    if (Number.isInteger(port) && port > 0 && port <= 65535) out.gatewayPort = port
  }
  if (env?.MARVIS_GATEWAY_TOKEN) out.gatewayToken = env.MARVIS_GATEWAY_TOKEN
  return out
}
