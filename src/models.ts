/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Model directory.
 *
 * `default` ("省心组合" / smart mix) always exists and never calls the network, so
 * `listModels` cannot fail when Marvis is offline (SPEC MUST 6). Additional entries come
 * from `config.customModels` and, since G3, from the persisted discovered catalog written
 * by `refreshModelCatalog`. The REST bypass that discovers them automatically is only ever
 * invoked explicitly by the refresh path; it is never on the critical path, so offline
 * behavior is unchanged.
 *
 * G3「目录即刻落盘」(PLAN G3): a real refresh fetches the provider/model directory over
 * REST and writes it immediately to `stateDir()/models.json` — no draft stage, no separate
 * apply/save step. A later process (or any later `listModels` call) reads that file without
 * re-running discovery.
 */
import { t } from './i18n.js'
import { AccountStore } from './accounts.js'
import { peekWalletCache } from './wallet.js'
import { createHash, randomInt } from 'node:crypto'
import { readFileSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { readState, writeState, stateDir } from './state-store.js'
import { listTargets, pickPageTarget, evaluate } from './cdp.js'
import type { CustomModel } from './config.js'
import { isRecord } from './util.js'

export const DEFAULT_MODEL_ID = 'default'
// 48 KiB guard above the largest observed prompt (~47.7k tokens). NOT a measured
// window bound: we under-claim on purpose so DSH compacts before Marvis could
// silently truncate. Raise only with evidence.
export const CONTEXT_WINDOW = 49152
// Advisory only: the gateway payload has no max_tokens field, so this is never enforced
export const DEFAULT_MAX_TOKENS = 8192

type Locale = 'en' | 'zh-CN'

/** Minimum config surface consumed by the model directory (reuses the real CustomModel). */
interface ModelConfig {
  customModels?: CustomModel[]
}

/** Where the persisted catalogue lives. Must match the scope `refreshModelCatalog` wrote with. */
export interface CatalogScope {
  home?: string
  env?: Record<string, string | undefined>
}

/** `config` is a compatibility placeholder only — `describeProvider` never reads it. */
interface DescribeProviderOptions {
  config?: ModelConfig
  home?: string
  locale?: Locale
  accountStore?: AccountStore
}

/** On-disk catalog: one row per discovered model, with the raw plan metadata as multiplier carrier. */
export interface CatalogEntry {
  /** Stable id used verbatim by `listModels` / `resolveModel` (e.g. `custom:deepseek-v4-pro`). */
  id: string
  /** Display name. */
  name: string
  /** Human description from the REST model metadata. */
  description: string
  /** Provider label (腾讯云 / DeepSeek / …). */
  provider: string
  /** Discovered model_id without the `custom:` prefix. */
  modelId: string
  /** Credit multiplier carrier: REST has no explicit multiplier field, so we keep the
   *  redacted raw plan metadata (name, enable, sort, plan id, provider, base_url) here. */
  multiplier: Record<string, unknown>
  /** Discovery timestamp (ISO-8601). */
  discoveredAt: string
}

export interface ModelCatalog {
  version: 1
  discoveredAt: string
  models: CatalogEntry[]
  /** Stable fingerprint of the raw provider/plan payload for reproducibility. */
  source?: string
}

/** Result of a `refreshModelCatalog` attempt. Never throws for network/auth failures. */
export interface RefreshResult {
  ok: boolean
  /** Number of discovered models persisted (0 when the backend was unreachable). */
  count: number
  /** Absolute path of the persisted file. */
  path: string
  /** Human-readable reason on failure (`no_access_key`, `unreachable`, `no_cookies`, `bad_response`, `write_failed`). */
  reason?: string
  /** Discovery timestamp on success. */
  discoveredAt?: string
}

/** Injectable REST surface, so the isolated probe can drive success/failure without a live backend. */
export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<{
    ok: boolean
    status: number
    text(): Promise<string>
  }>
}

export interface RefreshOptions {
  /** DSH home; forwarded to `stateDir()`. */
  home?: string
  /** Environment (MARVIS_STATE_DIR override, cdp port); defaults to process.env. */
  env?: Record<string, string | undefined>
  /** CDP port used to read `document.cookie`; default 9222. */
  cdpPort?: number
  /** REST base URL; default the verified Marvis endpoint. */
  baseUrl?: string
  /** Access key for the `md5(body+ts+AK+nonce)` signature. Never hard-coded: pass from
   *  `MARVIS_ACCESS_KEY` or an injected secret source; refresh fails without it. */
  accessKey?: string
  /** Network timeout in ms (default 8000). */
  timeoutMs?: number
  /** Injectable fetch (tests / isolated verification). */
  fetchImpl?: FetchLike
  /** Injectable CDP cookie reader returning a `document.cookie` string. */
  cookieReader?: (cdpPort: number, timeoutMs: number) => Promise<string>
}

const DEFAULT_BASE_URL = 'https://yybadaccess.3g.qq.com'
const CATALOG_FILE = 'models.json'
const CDP_DEFAULT_PORT = 9222

/** Absolute path of the persisted catalog file. */
export function catalogPath(options: { home?: string; env?: Record<string, string | undefined> } = {}): string {
  return join(stateDir({ home: options.home, env: options.env }), CATALOG_FILE)
}

/** Cookie fields we copy into request headers; never persisted. */
function parseCookies(cookie: string): Record<string, string> {
  const jar: Record<string, string> = {}
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 1) continue
    const key = part.slice(0, eq).trim()
    if (key) jar[key] = part.slice(eq + 1).trim()
  }
  return jar
}

/** Default cookie reader: read `document.cookie` from the Marvis CDP page (read-only). */
async function readCookieViaCdp(cdpPort: number, timeoutMs: number): Promise<string> {
  const targets = await listTargets({ cdpPort, timeoutMs })
  const target = pickPageTarget(targets)
  if (!target) throw new Error('cdp has no Marvis page target')
  const value = await evaluate(target.webSocketDebuggerUrl, 'document.cookie', { timeoutMs })
  return typeof value === 'string' ? value : ''
}

/** Build the signed headers exactly as the verified `audit/probe/rest.mjs` client does. */
function signedHeaders(body: string, cookie: string, ak: string, jar: Record<string, string>): Record<string, string> {
  const ts = String(Date.now())
  const nonce = String(randomInt(0, 10000))
  const sign = createHash('md5').update(`${body}${ts}${ak}${nonce}`).digest('hex')
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'Ual-Access-Businessid': 'marvis_client',
    'Ual-Access-Timestamp': ts,
    'Ual-Access-Nonce': nonce,
    'Ual-Access-Signature': sign,
    cookie,
  }
  if (jar.accesstoken) {
    headers['Ual-Access-Access-Token'] = jar.accesstoken
    headers['Ual-Access-Login-Type'] = jar.logintype === 'WX' ? '2' : '1'
    headers['Ual-Access-Openid'] = jar.openid ?? ''
  }
  return headers
}

/**
 * Strip credential-ish values from the raw plan metadata before persisting it.
 * We keep only the fields that describe the plan/tier; URLs are kept as display metadata
 * (they are public docs links in the observed payload), never tokens or cookies.
 */
function redactPlan(plan: Record<string, unknown>): Record<string, unknown> {
  const keep = ['id', 'provider_id', 'name', 'enable', 'sort', 'base_url', 'display_url', 'access_url']
  const out: Record<string, unknown> = {}
  for (const key of keep) {
    if (key in plan) out[key] = plan[key]
  }
  return out
}

/** Narrow the untrusted REST JSON into our catalog shape. Empty models => bad_response. */
function parseCatalog(payload: unknown, discoveredAt: string): ModelCatalog | null {
  if (!isRecord(payload) || payload.code !== 0 || !Array.isArray(payload.providers)) return null
  const models: CatalogEntry[] = []
  const seen = new Set<string>()
  for (const rawProvider of payload.providers) {
    if (!isRecord(rawProvider)) continue
    const providerName = String(rawProvider.provider ?? rawProvider.id ?? 'provider')
    const plans = Array.isArray(rawProvider.plans) ? rawProvider.plans : []
    for (const rawPlan of plans) {
      if (!isRecord(rawPlan) || rawPlan.enable !== 1 && rawPlan.enable !== true && rawPlan.enable !== '1') continue
      const multiplier = redactPlan(rawPlan)
      const rawModels = Array.isArray(rawPlan.models) ? rawPlan.models : []
      for (const rawModel of rawModels) {
        if (!isRecord(rawModel)) continue
        const modelId = String(rawModel.model_id ?? '').trim()
        if (!modelId || seen.has(modelId)) continue
        seen.add(modelId)
        models.push({
          id: `custom:${modelId}`,
          name: String(rawModel.name ?? modelId),
          description: String(rawModel.description ?? ''),
          provider: providerName,
          modelId,
          multiplier,
          discoveredAt,
        })
      }
    }
  }
  if (!models.length) return null
  return { version: 1, discoveredAt, models }
}

/**
 * G3 core: fetch the live provider/model directory and persist it immediately.
 *
 * The write is a single atomic `writeState` into `stateDir()/models.json` — there is no
 * draft/apply stage, so the catalog is effective for every later `listModels` call and in
 * any new process. Backend/CDP/network failures return `{ ok: false, ... }` and leave an
 * existing catalog untouched; they never throw.
 */
export async function refreshModelCatalog(options: RefreshOptions = {}): Promise<RefreshResult> {
  const file = catalogPath({ home: options.home, env: options.env })
  const timeoutMs = options.timeoutMs ?? 8000
  const cdpPort = options.cdpPort ?? options.env?.MARVIS_CDP_PORT ?? CDP_DEFAULT_PORT
  const portNumber = Number(cdpPort) || CDP_DEFAULT_PORT
  const fetchImpl = options.fetchImpl ?? fetch
  const accessKey = options.accessKey ?? options.env?.MARVIS_ACCESS_KEY
  if (!accessKey) return { ok: false, count: 0, path: file, reason: 'no_access_key' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let cookie: string
    try {
      cookie = options.cookieReader
        ? await options.cookieReader(portNumber, timeoutMs)
        : await readCookieViaCdp(portNumber, timeoutMs)
    } catch {
      return { ok: false, count: 0, path: file, reason: 'unreachable' }
    }
    if (!cookie) return { ok: false, count: 0, path: file, reason: 'no_cookies' }
    const jar = parseCookies(cookie)
    const body = JSON.stringify({})
    const url = `${options.baseUrl ?? DEFAULT_BASE_URL}/v3/marvis_list_custom_llm_provider`
    let text: string
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: signedHeaders(body, cookie, accessKey, jar),
        body,
        signal: controller.signal,
      })
      if (!res.ok) return { ok: false, count: 0, path: file, reason: 'unreachable' }
      text = await res.text()
    } catch {
      return { ok: false, count: 0, path: file, reason: 'unreachable' }
    }
    let payload: unknown
    try {
      payload = JSON.parse(text)
    } catch {
      return { ok: false, count: 0, path: file, reason: 'bad_response' }
    }
    const discoveredAt = new Date().toISOString()
    const catalog = parseCatalog(payload, discoveredAt)
    if (!catalog) return { ok: false, count: 0, path: file, reason: 'bad_response' }
    try {
      writeState(file, catalog)
    } catch {
      return { ok: false, count: 0, path: file, reason: 'write_failed' }
    }
    return { ok: true, count: catalog.models.length, path: file, discoveredAt }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Pure read of the persisted catalog. Missing file or corrupt JSON returns `undefined`
 * so `listModels` can degrade to defaults/config without throwing.
 */
export function readCachedCatalog(options: { home?: string; env?: Record<string, string | undefined> } = {}): ModelCatalog | undefined {
  const file = catalogPath(options)
  try {
    if (!existsSync(file)) return undefined
    const parsed = readState<ModelCatalog>(file, { version: 1, discoveredAt: '', models: [] })
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.models)) return undefined
    const models = parsed.models.filter((m): m is CatalogEntry =>
      Boolean(m && isRecord(m) && typeof m.id === 'string' && typeof m.name === 'string'))
    return { version: 1, discoveredAt: String(parsed.discoveredAt ?? ''), models, source: parsed.source }
  } catch {
    return undefined
  }
}

/** Remove the persisted catalog (test/maintenance helper). Returns true if a file was removed. */
export function clearCachedCatalog(options: { home?: string; env?: Record<string, string | undefined> } = {}): boolean {
  const file = catalogPath(options)
  try {
    if (!existsSync(file)) return false
    unlinkSync(file)
    return true
  } catch {
    return false
  }
}

export function defaultModel(locale: Locale = 'en'): { id: string; name: string; description: string } {
  return {
    id: DEFAULT_MODEL_ID,
    name: t(locale, 'defaultModelName'),
    description: t(locale, 'defaultModelDescription'),
  }
}

export function listModels(config: ModelConfig = {}, locale: Locale = 'en', scope: CatalogScope = {}): Array<{ id: string; name: string; description: string }> {
  const custom = Array.isArray(config.customModels) ? config.customModels : []
  const models = [defaultModel(locale)]
  const seen = new Set<string>([DEFAULT_MODEL_ID])
  for (const entry of custom) {
    const id = String(entry?.id ?? '').trim()
    if (!id) continue
    const key = `custom:${id}`
    if (seen.has(key)) continue
    seen.add(key)
    models.push({ id: key, name: String(entry?.name ?? id), description: `Marvis custom provider ${id}` })
  }
  // G3: layer in the immediately-persisted discovered catalog. The read is best-effort;
  // a missing or corrupt file must never affect the default/custom behavior.
  // The scope matters: a refresh into an explicit home is invisible to a bare read, which
  // resolves the state directory from the ambient environment instead.
  const cached = readCachedCatalog(scope)
  if (cached) {
    for (const entry of cached.models) {
      if (!entry.id || seen.has(entry.id)) continue
      seen.add(entry.id)
      models.push({ id: entry.id, name: entry.name, description: entry.description })
    }
  }
  return models
}

export function describeProvider({ config = {}, home, locale = 'en', accountStore }: DescribeProviderOptions = {}): string {
  const base = t(locale, 'providerDescription')
  try {
    const store = accountStore ?? new AccountStore({ home })
    const active = store.active()
    if (!active) return base
    const wallet = peekWalletCache({ host: active.host, port: active.port, token: active.token, home })
    if (wallet && Number(wallet.total) > 0) {
      return `${base} · ${active.label} · ${wallet.avail}/${wallet.total}`
    }
    return `${base} · ${active.label}`
  } catch {
    return base
  }
}

export function resolveModel(provider: string, model: string, config: ModelConfig = {}, locale: Locale = 'en', scope: CatalogScope = {}) {
  const id = model || DEFAULT_MODEL_ID
  const known = listModels(config, locale, scope).find((entry) => entry.id === id)
  return {
    provider,
    id,
    name: known?.name ?? id,
    ...(known?.description ? { description: known.description } : {}),
    context: { contextWindow: CONTEXT_WINDOW },
    defaultMaxTokens: DEFAULT_MAX_TOKENS,
  }
}
