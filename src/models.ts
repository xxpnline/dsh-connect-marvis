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
import type { CustomModel } from './config.js'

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

/** `config` is a compatibility placeholder only — `describeProvider` never reads it. */
interface DescribeProviderOptions {
  config?: ModelConfig
  home?: string
  locale?: Locale
  accountStore?: AccountStore
}

export function defaultModel(locale: Locale = 'en'): { id: string; name: string; description: string } {
  return {
    id: DEFAULT_MODEL_ID,
    name: t(locale, 'defaultModelName'),
    description: t(locale, 'defaultModelDescription'),
  }
}

export function listModels(config: ModelConfig = {}, locale: Locale = 'en'): Array<{ id: string; name: string; description: string }> {
  const custom = Array.isArray(config.customModels) ? config.customModels : []
  const models = [defaultModel(locale)]
  for (const entry of custom) {
    const id = String(entry?.id ?? '').trim()
    if (!id) continue
    models.push({ id: `custom:${id}`, name: String(entry?.name ?? id), description: `Marvis custom provider ${id}` })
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

export function resolveModel(provider: string, model: string, config: ModelConfig = {}, locale: Locale = 'en') {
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
