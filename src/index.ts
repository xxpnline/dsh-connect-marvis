/**
 * Cordis plugin entry: registers the `marvis` LLM provider.
 *
 * Frozen Gate 0 contracts honoured here:
 *  - zero `@deepseek-ai/*` imports (structurally compatible adapter, callable Config)
 *  - `inject = ['llm']`
 *  - `registerAdapter(['marvis'], adapter)`
 *  - `registerConfigurableProviders([...])` with `settingsPath: []`
 *  - `registerModelDiscovery('marvis', ...)` for the settings model picker
 *
 * v0.7 adds a SECOND provider, `marvis-cloud`, which talks to the cloud chat endpoint
 * directly and therefore keeps working with the local client closed. It is registered
 * independently (its own adapter, namespace and discovery) so the `marvis` gateway path
 * above stays byte-identical.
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
import { CloudAdapter, CLOUD_PROVIDER_ID } from './cloud-adapter.js'
import { activeAccount, credentialsFromAccount } from './cloud-accounts.js'
import { readCredentials } from './cloud-credentials.js'
import { cloudEnabled, cloudOnly, CLOUD_SETTINGS_NAMESPACE } from './cloud-config.js'

export const name = 'dsh-connect-marvis'
export const inject = ['llm']
export { Config }

export const PROVIDER_ID = 'marvis'
export const SETTINGS_NAMESPACE = 'marvis'
export { CLOUD_PROVIDER_ID, CLOUD_SETTINGS_NAMESPACE }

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
  const merged = { ...envDefaults(process.env), ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) }
  const config = normalizeConfig(merged)
  // `cloudEnabled` is deliberately NOT part of the frozen normalizeConfig field table, so the
  // normalised object never carries it — reading the switch from `config` would silently ignore
  // the documented `cloudEnabled: false` and only the env var would work. Read it from the
  // merged raw input instead. (tests/index.test.mjs U60 pins this.)
  const cloud = cloudEnabled(merged)
  // v1.15: the console and the model picker default to the cloud path only. The gateway
  // adapter below is still built and still exported, but its provider is not registered --
  // registering it would put a "Marvis (local)" entry in the model picker whose every call
  // fails until the desktop client is running, which is the confusion this release removes.
  const only = cloudOnly(merged)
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
    // v1.15: in cloud-only mode the gateway provider is deliberately not registered. The
    // adapter object itself is still constructed (describe() and the CLI use it), and the
    // adapters module is untouched, so a caller that flips `cloudOnly: false` gets exactly
    // the v1.14 behaviour back.
    if (!only) {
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
          listModels(config, locale, { home }).map((model) => ({
            id: model.id,
            name: model.name,
            ...(model.description ? { description: model.description } : {}),
          })),
        ),
      )
    }
    // Second provider: cloud-only path. Registered separately so a failure here can never
    // take down the local gateway provider above (and vice versa).
    if (cloud) {
      // Pass the NORMALISED config (it carries the frozen budget defaults — the raw input may
      // not) plus home, so the cloud path honours the same daily budget gate and writes to the
      // same usage ledger as the gateway path. v0.7.1: it used to bypass both.
      const cloudAdapter = new CloudAdapter({
        locale,
        config: config as unknown as Record<string, unknown>,
        home,
        // v0.8: the vault is the source of truth once the user has logged in through the
        // console, so a signed-out client no longer blanks the provider. With an empty
        // vault this is byte-for-byte the old behaviour (read the live cookie jar).
        credentials: () => {
          const account = activeAccount({ home })
          return account ? credentialsFromAccount(account) : readCredentials()
        },
      })
      try {
        track(ctx.llm.registerAdapter([CLOUD_PROVIDER_ID], cloudAdapter))
        track(
          ctx.llm.registerConfigurableProviders([
            {
              provider: CLOUD_PROVIDER_ID,
              displayName: cloudAdapter.providerInfo(CLOUD_PROVIDER_ID).name,
              settingsNs: CLOUD_SETTINGS_NAMESPACE,
              settingsPath: [],
            },
          ]),
        )
        track(
          ctx.llm.registerModelDiscovery(CLOUD_SETTINGS_NAMESPACE, async () =>
            (await cloudAdapter.listModels(CLOUD_PROVIDER_ID)).map((model) => ({
              id: model.id,
              name: model.name,
              ...(model.description ? { description: model.description } : {}),
            })),
          ),
        )
      } catch (err) {
        // A duplicate namespace or a broken catalogue must not disable the gateway provider.
        ctx.logger?.debug?.('marvis-cloud registration failed', err instanceof Error ? err.message : String(err))
      }
    }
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
