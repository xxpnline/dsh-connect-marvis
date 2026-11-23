/**
 * Cordis plugin entry: registers the `marvis` LLM provider.
 *
 * Frozen Gate 0 contracts honoured here:
 *  - zero `@deepseek-ai/*` imports (structurally compatible adapter, callable Config)
 *  - `inject = ['llm']`
 *  - `registerAdapter(['marvis'], adapter)`
 *  - `registerConfigurableProviders([...])` with `settingsPath: []`
 *  - `registerModelDiscovery('marvis', ...)` for the settings model picker
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Config, envDefaults, normalizeConfig } from './config.js'
import type { MarvisConfig } from './config.js'
import { MarvisAdapter } from './adapter.js'
import { listModels } from './models.js'
import { resolveLocale } from './i18n.js'
import { maskToken } from './tokens.js'
import { registerWebRoutes } from './web-routes.js'

export const name = 'dsh-connect-marvis'
export const inject = ['llm']
export { Config }

export const PROVIDER_ID = 'marvis'
export const SETTINGS_NAMESPACE = 'marvis'

function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

type Handle = (() => void) | { dispose?: () => void; replace?: () => void }
type AdapterCtorOptions = NonNullable<ConstructorParameters<typeof MarvisAdapter>[0]>
type NormalizeInput = Parameters<typeof normalizeConfig>[0]
type RegisterWebCtx = Parameters<typeof registerWebRoutes>[0]
interface LlmApi {
  registerAdapter(providers: string[], adapter: unknown): Handle
  registerConfigurableProviders(entries: unknown[]): Handle
  registerModelDiscovery(ns: string, discover: () => Promise<unknown>): Handle
}
interface InjectedWebCtx {
  effect: (cb: () => () => void) => void
  webServer?: unknown
}
interface PluginContext {
  llm: LlmApi
  logger?: { debug?: (...args: unknown[]) => void }
  effect?: (cb: () => () => void) => void
  on?: (event: 'dispose', cb: () => void) => void
  inject?: (deps: string[], cb: (ctx: InjectedWebCtx) => void) => void
}

export function apply(ctx: PluginContext, rawConfig: unknown): void {
  // Explicit config wins; MARVIS_GATEWAY_* only supplies defaults when a field is absent.
  const config = normalizeConfig({ ...envDefaults(process.env), ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) })
  const home = dshHome()
  const locale = resolveLocale({ configLocale: config.locale, home })
  const adapter = new MarvisAdapter({ config: config as AdapterCtorOptions['config'], home, locale })

  // DSH ties every registration to the LlmRuntime service fiber; returning the handles here
  // and releasing them in our own effect is what keeps plugin unload honest (M6 R1). The
  // handles are either disposer functions or objects with `.dispose()`; tolerate both.
  const handles: Array<Handle | undefined> = []
  const disposeAll = () => {
    while (handles.length) {
      const handle = handles.pop()
      try {
        if (typeof handle === 'function') handle()
        else if (handle && typeof handle.dispose === 'function') handle.dispose()
      } catch (err) {
        ctx.logger?.debug?.('marvis dispose failed', err instanceof Error ? err.message : String(err))
      }
    }
  }
  const track = (handle: Handle): Handle => {
    handles.push(handle)
    return handle
  }

  try {
    track(ctx.llm.registerAdapter([PROVIDER_ID], adapter))

    track(
      ctx.llm.registerConfigurableProviders([
        {
          provider: PROVIDER_ID,
          displayName: adapter.providerInfo(PROVIDER_ID).name,
          settingsNs: SETTINGS_NAMESPACE,
          settingsPath: [],
        },
      ]),
    )

    track(
      ctx.llm.registerModelDiscovery(SETTINGS_NAMESPACE, async () =>
        listModels(config, locale).map((model) => ({
          id: model.id,
          name: model.name,
          ...(model.description ? { description: model.description } : {}),
        })),
      ),
    )
  } catch (err) {
    disposeAll()
    throw err
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeAll)
  } else if (typeof ctx.on === 'function') {
    ctx.on('dispose', disposeAll)
  }

  // Web routes live behind an optional `webServer` dependency: headless profiles have no
  // web server, so this must not touch the top-level `inject` (which would break headless).
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (webCtx) => {
        webCtx.effect(() => registerWebRoutes(webCtx as RegisterWebCtx, { config, home, locale }))
      })
    } catch (err) {
      ctx.logger?.debug?.('marvis web routes unavailable', err instanceof Error ? err.message : String(err))
    }
  }

  ctx.logger?.debug?.('marvis provider registered')
}

interface DescribeOptions {
  config?: unknown
  home?: string
}

/** Diagnostics used by the CLI `doctor` command and docs. */
export async function describe({ config: rawConfig, home = dshHome() }: DescribeOptions = {}) {
  const config = normalizeConfig(rawConfig as NormalizeInput)
  const locale = resolveLocale({ configLocale: config.locale, home })
  const adapter = new MarvisAdapter({ config: config as AdapterCtorOptions['config'], home, locale })
  const models = await adapter.listModels(PROVIDER_ID)
  return { provider: PROVIDER_ID, locale, models, maskedToken: config.gatewayToken ? maskToken(config.gatewayToken) : null }
}
