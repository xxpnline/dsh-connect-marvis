/**
 * Model directory.
 *
 * `default` ("省心组合" / smart mix) always exists and never calls the network, so
 * `listModels` cannot fail when Marvis is offline (SPEC MUST 6). Additional entries come
 * from `config.customModels` (`custom:<id>`); the REST bypass that could discover them
 * automatically is documented as UNVERIFIED in docs/CAPABILITY-MATRIX.md and is never on
 * the critical path.
 */
import { t } from './i18n.js'
import { AccountStore } from './accounts.js'
import { peekWalletCache } from './wallet.js'

export const DEFAULT_MODEL_ID = 'default'
// 48 KiB guard above the largest observed prompt (~47.7k tokens). NOT a measured
// window bound: we under-claim on purpose so DSH compacts before Marvis could
// silently truncate. Raise only with evidence.
export const CONTEXT_WINDOW = 49152
// Advisory only: the gateway payload has no max_tokens field, so this is never enforced
export const DEFAULT_MAX_TOKENS = 8192

/** @param {'en'|'zh-CN'} locale */
export function defaultModel(locale = 'en') {
  return {
    id: DEFAULT_MODEL_ID,
    name: t(locale, 'defaultModelName'),
    description: t(locale, 'defaultModelDescription'),
  }
}

/**
 * @param {{customModels?: Array<{id: string, name?: string}>}} config
 * @param {'en'|'zh-CN'} locale
 */
export function listModels(config = {}, locale = 'en') {
  const custom = Array.isArray(config.customModels) ? config.customModels : []
  const models = [defaultModel(locale)]
  for (const entry of custom) {
    const id = String(entry?.id ?? '').trim()
    if (!id) continue
    models.push({ id: `custom:${id}`, name: String(entry?.name ?? id), description: `Marvis custom provider ${id}` })
  }
  return models
}

/**
 * Provider description with the active account label and the last cached credit balance.
 * Read-only: it never probes the gateway, so provider info stays available offline.
 *
 * @param {{config?: any, home?: string, locale?: 'en'|'zh-CN', accountStore?: AccountStore}} [options]
 */
export function describeProvider({ config = {}, home, locale = 'en', accountStore } = {}) {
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

/**
 * @param {string} provider
 * @param {string} model
 * @param {{customModels?: Array<{id: string, name?: string}>}} config
 * @param {'en'|'zh-CN'} locale
 */
export function resolveModel(provider, model, config = {}, locale = 'en') {
  const id = model || DEFAULT_MODEL_ID
  const known = listModels(config, locale).find((entry) => entry.id === id)
  return {
    provider,
    id,
    name: known?.name ?? id,
    ...(known?.description ? { description: known.description } : {}),
    context: { contextWindow: CONTEXT_WINDOW },
    defaultMaxTokens: DEFAULT_MAX_TOKENS,
  }
}
