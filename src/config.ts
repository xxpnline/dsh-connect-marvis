/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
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
  /**
   * Fraction of the cloud model's window at which one proactive reminder is injected.
   *
   * 0 disables it. The default (0.85) is deliberately ON: once a request has already exceeded
   * the window the model cannot run at all, so "compress this conversation" can no longer be
   * sent as a chat message. The reminder has to arrive while there is still room to act.
   */
  contextWarnRatio: number
  /**
   * Fold history through the host's compaction service on a CONFIRMED context overflow
   * (v1.25.0, structural port of workbuddy's context-rescue). Default ON: on profiles where
   * the automatic compaction bundle is disabled, this is the only thing that keeps a long
   * session alive. Never trims on an estimate; inert when the host services are absent.
   */
  contextRescue: boolean
  customModels: CustomModel[]
  limiterEnabled: boolean
  maxConcurrent: number
  minIntervalMs: number
  jitterMs: number
  maxRequestsPerMinute: number
  /**
   * Machine-wide pacing for the CLOUD route (v1.24).
   *
   * Separate from the four limiter fields above on purpose: those govern the local Marvis
   * gateway, which sits behind a client that already serialises itself. The cloud endpoint is
   * a third party whose risk control counts the machine, so it needs its own numbers — a slow
   * gateway interval says nothing about how fast to knock on yybadaccess.
   */
  cloudPaceEnabled: boolean
  cloudMinIntervalMs: number
  cloudJitterMs: number
  cloudMaxPerMinute: number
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
  contextWarnRatio: 0.85,
  contextRescue: true,
  customModels: [] as CustomModel[],
  limiterEnabled: true,
  maxConcurrent: 1,
  minIntervalMs: 1500,
  jitterMs: 400,
  maxRequestsPerMinute: 20,
  // v1.24 defaults: one request per 2s (+ jitter) and at most 12 a minute. The audited
  // trigger was a 426-request hour (~7/min) preceded by a 223k-token request; twelve a
  // minute leaves room for a genuine agent loop while staying far below that peak.
  cloudPaceEnabled: true,
  cloudMinIntervalMs: 2000,
  cloudJitterMs: 600,
  cloudMaxPerMinute: 12,
  backoffBaseMs: 1000,
  backoffMaxMs: 60000,
  rateLimitCircuitThreshold: 3,
  cooldownStepsMs: [60000, 300000, 900000],
  budgetEnabled: true,
  // v1.17: the gate counts input + output only. Cache reads are still recorded in the
  // ledger (the trend chart needs them) but are not charged, because they are the same
  // prompt re-sent at a fraction of the price — charging them 1:1 reached ~97% cache in a
  // long conversation while the upstream wallet had barely moved.
  // v1.18: 0 means "no local ceiling". The accounts' own credits are the ceiling — a fixed
  // token number either stops a user before their pool is empty or lets them overshoot it.
  budgetDailyTokens: 0,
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

/**
 * A ratio field must not let JavaScript coercion decide the default: `Number(null)`,
 * `Number('')`, `Number([])` are all 0 and `Number(true)` is 1, which would silently turn
 * the near-window reminder off (or pin it at 0.99) when a config value is absent or malformed.
 * Accept a finite number, or a non-empty numeric string (settings forms may send one).
 */
function normalizeRatio(value: unknown, fallback: number): number {
  const n = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN
  return Number.isFinite(n) ? Math.max(0, Math.min(0.99, n)) : fallback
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
    contextWarnRatio: normalizeRatio(raw.contextWarnRatio, DEFAULTS.contextWarnRatio),
    contextRescue: raw.contextRescue !== false,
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
    cloudPaceEnabled: raw.cloudPaceEnabled !== false,
    cloudMinIntervalMs: clampInt(raw.cloudMinIntervalMs, DEFAULTS.cloudMinIntervalMs, 0, 60000),
    cloudJitterMs: clampInt(raw.cloudJitterMs, DEFAULTS.cloudJitterMs, 0, 10000),
    cloudMaxPerMinute: clampInt(raw.cloudMaxPerMinute, DEFAULTS.cloudMaxPerMinute, 1, 600),
    backoffBaseMs,
    backoffMaxMs: clampInt(raw.backoffMaxMs, DEFAULTS.backoffMaxMs, backoffBaseMs, 600000),
    rateLimitCircuitThreshold: clampInt(raw.rateLimitCircuitThreshold, DEFAULTS.rateLimitCircuitThreshold, 1, 10),
    cooldownStepsMs: normalizeSteps(raw.cooldownStepsMs, DEFAULTS.cooldownStepsMs),
    budgetEnabled: raw.budgetEnabled !== false,
    // 0 is a legal value: it means nothing local caps the day (see DEFAULTS above).
    budgetDailyTokens: clampInt(raw.budgetDailyTokens, DEFAULTS.budgetDailyTokens, 0, 100000000),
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
  /**
   * Root node shape, read directly by the host's `volatileForm()`, whose very first statement is
   * `if (schema.meta.volatile)`. Without `meta` that call throws
   * `Cannot read properties of undefined (reading 'volatile')` and the models page fails to load
   * its whole provider directory — not just the Marvis row.
   */
  type: 'object'
  meta: { default: Record<string, never> }
  dict: ConfigDict
  toString: () => string
  toJSON: () => ConfigSchemaJson
  '~standard': {
    version: 1
    vendor: string
    validate: (input: unknown) => StandardSchemaResult<MarvisConfig>
  }
}

/**
 * The field table. Callable for backwards compatibility (`Config.dict()` returns the legacy
 * `Record<string, string>` type map the tests and older cordis builds read), and its enumerable
 * own properties are the schema nodes the host walks with `Object.entries(schema.dict)`.
 */
export interface ConfigDict {
  (): Record<string, string>
  readonly [field: string]: ConfigSchemaNode | (() => Record<string, string>) | undefined
}

/** One node of the plain schema JSON DSH's settings service rehydrates with schemastery. */
export interface ConfigSchemaNode {
  type: string
  meta?: Record<string, unknown>
  dict?: Record<string, ConfigSchemaNode>
  inner?: ConfigSchemaNode
  toJSON?: () => ConfigSchemaNode
}

/**
 * The fields the settings card may edit without a plugin reload.
 *
 * Each one is a plain scalar the running adapters read at call time (`showReasoning` when a
 * stream starts, `autoSwitch`/`maxSwitchesPerCall` when a call fails, the budget pair in
 * `usage.ts`). Marking a field volatile is a promise that a write takes effect on the next
 * request; a field that is only read in `apply()` must NOT be listed here, because a write
 * would look accepted and do nothing.
 */
export const VOLATILE_FIELDS = Object.freeze([
  'showReasoning',
  'autoSwitch',
  'maxSwitchesPerCall',
  'budgetEnabled',
  'budgetDailyTokens',
  'contextWarnRatio',
  'contextRescue',
] as const)

/** Descriptions double as the settings card's help text, so they say what changes when. */
const FIELD_META: Record<string, { type: 'boolean' | 'number'; default: boolean | number; description: string }> = {
  showReasoning: {
    type: 'boolean',
    default: DEFAULTS.showReasoning,
    description: 'Show the model\'s reasoning blocks in the conversation.',
  },
  autoSwitch: {
    type: 'boolean',
    default: DEFAULTS.autoSwitch,
    description: 'Move to another cloud account when the current one refuses a call (auth, quota or rate limit) — before any output is produced.',
  },
  maxSwitchesPerCall: {
    type: 'number',
    default: DEFAULTS.maxSwitchesPerCall,
    description: 'How many accounts one call may try before the original error is reported. 0 disables switching.',
  },
  budgetEnabled: {
    type: 'boolean',
    default: DEFAULTS.budgetEnabled,
    description: 'Keep the local daily counter. With the budget below at 0 nothing is refused — the pool\'s credits decide when to stop.',
  },
  budgetDailyTokens: {
    type: 'number',
    default: DEFAULTS.budgetDailyTokens,
    description: 'Optional local daily token budget (all accounts together). 0 = no local ceiling: the accounts\' own credits are the limit.',
  },
  contextWarnRatio: {
    type: 'number',
    default: DEFAULTS.contextWarnRatio,
    description: 'When a request is estimated to use this fraction of the model window, inject one reminder asking the user to compress the conversation (0 = off; default 0.85). Once the window is exceeded the model cannot run, so the reminder must arrive before that.',
  },
  contextRescue: {
    type: 'boolean',
    default: DEFAULTS.contextRescue,
    description: 'On a confirmed context overflow, fold the oldest history through the host compaction service (chunks of at most 35% of the window, down to 60%, at most 8 folds) and resend. Needs the host tokenMeter/compaction/agents services; inert without them. Never trims history on an estimate.',
  },
}

/** The legacy `Record<string, string>` type map, still read by tests and older cordis builds. */
const DICT_TYPES: Record<string, string> = {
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
  cloudPaceEnabled: 'boolean',
  cloudMinIntervalMs: 'number',
  cloudJitterMs: 'number',
  cloudMaxPerMinute: 'number',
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
  contextWarnRatio: 'number',
  contextRescue: 'boolean',
  usageRefreshMs: 'number',
  quotaLowPct: 'number',
}

function schemaNode(key: string): ConfigSchemaNode | undefined {
  const field = FIELD_META[key]
  if (!field) return undefined
  const node: ConfigSchemaNode = {
    type: field.type,
    meta: { default: field.default, description: field.description, volatile: true },
  }
  // `plainSchema()` does `new z(schema.toJSON())` on the node it selects, so a node without its
  // own `toJSON` would hit `Schema.prototype.toJSON`'s missing-uid path. Each node carries the
  // identical plain-JSON projection instead.
  node.toJSON = () => ({ type: field.type, meta: { ...node.meta } })
  return node
}

/**
 * The field table: callable (legacy `Config.dict()` contract) with one enumerable own property
 * per schema node. `Object.entries(dict)` is exactly how the host's `volatileForm()` walks it.
 */
const DICT: ConfigDict = Object.assign(
  () => DICT_TYPES,
  Object.fromEntries(VOLATILE_FIELDS.flatMap((key) => {
    const node = schemaNode(key)
    return node === undefined ? [] : [[key, node]]
  })),
) as ConfigDict

/** Callable schema: kept for compatibility with older cordis, which invoked `Config(input)`. */
export const Config = ((input: unknown) => normalizeConfig(input as RawConfig)) as ConfigCallable

Config.toString = () => 'MarvisProviderConfig'
Config.dict = DICT
Config.type = 'object'
Config.meta = { default: {} }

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

/**
 * The schema DSH's settings service rehydrates and renders.
 *
 * Two host behaviours make this mandatory rather than cosmetic:
 *  1. `SettingsForms.describe()` skips any entry whose `Config` lacks `toJSON`, so the plugin
 *     never publishes a settings namespace at all.
 *  2. The models page then resolves providers with `namespaces.get(entry.settingsNs)` and
 *     filters out every provider whose namespace is missing — the provider vanishes from all
 *     three lists (configured / configurable / addable) without an error anywhere. That is
 *     why this plugin was invisible on "Settings → Models" while its neighbours were listed.
 *
 * The JSON is plain schemastery form (`{type, meta, dict}`); the host rebuilds it with
 * `new Schema(json)`. It is hand-written on purpose: a real `@deepseek-ai/schemastery` import
 * would break the "zero host imports" build rule, and the shape is 5 fixed scalars.
 *
 * The nodes are the same objects `Config.dict` carries, so `toJSON()` and the live table can
 * never drift — the host walks the live table for volatility and the JSON for the form.
 */
Config.toJSON = (): ConfigSchemaJson => {
  const dict: Record<string, ConfigSchemaNode> = {}
  for (const key of VOLATILE_FIELDS) {
    const node = schemaNode(key)
    if (node) dict[key] = { type: node.type, meta: { ...node.meta } }
  }
  return { type: 'object', meta: { default: {} }, dict }
}

/** The JSON shape `Config.toJSON()` returns; named so tests can pin it. */
export interface ConfigSchemaJson {
  type: 'object'
  meta: { default: Record<string, never> }
  dict: Record<string, ConfigSchemaNode>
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
