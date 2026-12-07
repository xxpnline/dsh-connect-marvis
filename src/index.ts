/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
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
import { CODES, MarvisError } from './errors.js'
import { resolveLocale } from './i18n.js'
import { maskToken } from './tokens.js'
import { registerWebRoutes } from './web-routes.js'
import { CloudAdapter, CLOUD_PROVIDER_ID } from './cloud-adapter.js'
import { credentialsFromAccount, discardStaging, tailOf } from './cloud-accounts.js'
import { readCredentials } from './cloud-credentials.js'
import { cloudEnabled, cloudOnly, CLOUD_SETTINGS_NAMESPACE } from './cloud-config.js'
import { settingsNamespaceOf } from './settings-ns.js'
import { liveConfig, unwrapConfig } from './volatile.js'
import { appendActivity } from './activity.js'
import { cloudSwitchableOn, pickStartingAccount } from './cloud-pool.js'
import { startRenewalLoop } from './cloud-renewer.js'
import { readPolicy } from './pool.js'
import { planRotation } from './cloud-rotate.js'
import { CloudPacer } from './cloud-pace.js'
import { noteRiskInLog, noteRiskRecovered } from './risk-log.js'
import { attachmentStoreOf, createImageResolver } from './cloud-images.js'
import { createContextRescue } from './context-rescue.js'
import type { ContextRescueDeps, RescueAgent, RescueAgents, RescueCompaction, RescueTokenMeter } from './context-rescue.js'
import { setConfiguredStateDir } from './state-store.js'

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
  /**
   * Cordis' service registry. Read lazily per request, never at apply time: the attachment
   * store may be mounted after this plugin and returns `undefined` until then.
   */
  get?: (name: string) => unknown
  /**
   * Added by the DSH Loader, not by Cordis, so it is absent on a bare test harness. Read only
   * by {@link settingsNamespaceOf} — the host publishes settings under the Loader entry id.
   */
  //  is Cordis's *raw* input for the next activation: it bypasses
  // `Config['~standard'].validate`, which is the only thing the Loader runs before calling
  // us. `validate` renormalises through the frozen field table, so anything outside that table
  // (`cloudOnly`, `cloudEnabled`) is gone by the time `rawConfig` arrives (v1.21 audit F1).
  fiber?: { entry?: { options?: { id?: string } }; config?: unknown }
}

export function apply(ctx: PluginContext, rawConfig: unknown): void {
  // Live config references (see `config.ts` `VOLATILE_FIELDS`) must be resolved before
  // `normalizeConfig` sees them: a reference is an object, so leaving it wrapped would make
  // every marked field fail its `typeof` check and silently fall back to the default.
  // Read the switches from the input the user actually wrote. The Loader validates config
  // through `Config['~standard'].validate` before activation, and that normaliser rebuilds the
  // object from the frozen field table -- dropping `cloudOnly`/`cloudEnabled` entirely. Cordis
  // keeps the untouched input on the fiber, which is the only place those two keys survive.
  const rawInput = ((ctx?.fiber as { config?: unknown } | undefined)?.config ?? rawConfig)
  const unwrapped = unwrapConfig(rawInput)
  // Explicit config wins; MARVIS_GATEWAY_* only supplies defaults when a field is absent.
  const merged = { ...envDefaults(process.env), ...unwrapped }
  const config = normalizeConfig(merged)
  // v1.20: the identity files (`cloud-accounts.json`, `pool-policy.json`, `models.json`,
  // `activity.jsonl`, `cloud-pool.json`) resolve their directory through `stateDir()`, which
  // cannot see the config. Install it once here so "change stateDir" moves *everything*, which
  // is what the console's own hint promises.
  setConfiguredStateDir(config.stateDir)
  // The adapters read their config at call time, so hand them a view that re-reads the live
  // reference for each volatile field. Without this a settings write is only visible after a
  // plugin reload, which is exactly what the settings card promises it is not.
  const live = liveConfig(config, rawInput)
  // The console re-normalises its `config` on every request. Hand it a live view too: `merged`
  // is a plain snapshot, so after a settings write `/summary` would keep reporting the value
  // from activation until the plugin reloaded (T59). `liveConfig` re-reads every volatile ref.
  const webConfig = liveConfig(merged, rawInput)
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
  // v1.16: the host derives the settings namespace from the Loader entry id, so the plugin
  // cannot name one. Announcing `marvis` / `marvis-cloud` made both providers invisible on
  // "Settings → Models" -- see `settings-ns.ts`.
  const settingsNs = settingsNamespaceOf(ctx)
  const home = dshHome()
  // v1.24.36: the settings console's near-window reminder is a provider setting. Write it
  // through the host settings service so `liveConfig` sees it on the next request; a private
  // file would create a second source of truth the adapter never reads.
  const saveContextWarnRatio = async (value: number): Promise<void> => {
    const settings = ctx.get?.('settings') as
      | { scope(ns: string): { update(patch: Record<string, unknown>): Promise<void> } }
      | undefined
    if (!settings || typeof settings.scope !== 'function') {
      throw new MarvisError(CODES.CONFIG, { detail: 'settings service is not available' })
    }
    await settings.scope(settingsNs).update({ contextWarnRatio: value })
  }
  // v1.25.0: same settings-service path for the overflow-rescue toggle. One source of truth:
  // the adapter reads `contextRescue` through the live config on the next request.
  const saveContextRescue = async (value: boolean): Promise<void> => {
    const settings = ctx.get?.('settings') as
      | { scope(ns: string): { update(patch: Record<string, unknown>): Promise<void> } }
      | undefined
    if (!settings || typeof settings.scope !== 'function') {
      throw new MarvisError(CODES.CONFIG, { detail: 'settings service is not available' })
    }
    await settings.scope(settingsNs).update({ contextRescue: value })
  }
  // v1.24.24: a writer that died between staging and rename leaves a full copy of the vault —
  // tokens included — beside the real file. Only the next process can clean up after it, so the
  // sweep runs here, once, and never throws: an unreadable state directory is reported by the
  // console, it is not a reason to fail the plugin load.
  try {
    discardStaging({ home })
  } catch (err) {
    ctx.logger?.debug?.('marvis staging sweep skipped', err instanceof Error ? err.message : String(err))
  }
  const locale = resolveLocale({ configLocale: config.locale, home })
  const adapter = new MarvisAdapter({ config: live as AdapterCtorOptions['config'], home, locale })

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

  // v1.27.3: which host services the automatic fold can reach on this composition. Probed
  // lazily (the services mount in any order) and exported to the diagnostics tab, where a
  // missing `compaction` used to be invisible.
  const rescueServices = (): { meter: boolean; compaction: boolean; agents: boolean } => {
    const read = (name: string): boolean => {
      try {
        return ctx.get?.(name) !== undefined
      } catch {
        return false
      }
    }
    return { meter: read('tokenMeter'), compaction: read('compaction'), agents: read('agents') }
  }

  try {
    // Second provider: cloud-only path. Constructed first because the shared discovery
    // callback below dispatches to whichever providers actually registered.
    // The NORMALISED config carries the frozen budget defaults (the raw input may not), so the
    // cloud path honours the same local daily gate and writes the same usage ledger. v0.7.1:
    // it used to bypass both.
    // v1.24: one pacer per process. The cloud endpoint's risk control counts the machine, so
    // two concurrent turns must queue on the same gate instead of each holding a copy.
    const cloudPacer = cloud
      ? new CloudPacer({ home, env: process.env, config: live as unknown as Record<string, unknown> })
      : null

    // v1.25.0: the host services that can fold history are optional — a host without a
    // compaction implementation simply has no `compaction` service, and the rescue then
    // reports "nothing folded" instead of failing a request. Resolved per attempt rather
    // than captured, because plugin load order decides when each service exists.
    const hostService = <T>(serviceName: string): T | undefined => {
      try {
        return ctx.get?.(serviceName) as T | undefined
      } catch {
        return undefined
      }
    }
    // v1.27.3: record what the rescue can actually resolve. The v1.25.0 failure was invisible
    // for two versions precisely because a missing service produced NO output at all: the
    // rescue returned false, the refusal said "no foldable range", and nothing named the real
    // cause (compaction lives inside the Agent preset's isolation scope on dsh-web-app
    // profiles, so a host-plane plugin cannot see it). Surfacing the resolution makes that
    // distinguishable from "the history really has nothing to fold".
    const contextRescue = createContextRescue((): ContextRescueDeps => ({
      meter: hostService<RescueTokenMeter>('tokenMeter'),
      compaction: hostService<RescueCompaction>('compaction'),
      agents: hostService<RescueAgents>('agents'),
      log: (message: string, error?: unknown) => {
        ctx.logger?.debug?.(message, error instanceof Error ? error.message : String(error ?? ''))
      },
    }))

    const cloudAdapter = cloud
      ? new CloudAdapter({
          locale,
          config: live as unknown as Record<string, unknown>,
          home,
          // v1.25.0: fold history on a confirmed overflow, then re-derive and resend inside
          // the same call (the host's own overflow retry is disabled on bili profiles).
          resolveContextRescue: () => contextRescue,
          resolveAgent: (sessionId: string): RescueAgent | undefined => hostService<RescueAgents>('agents')?.get(sessionId),
          // v1.20: DSH image blocks reference the durable attachment store instead of carrying
          // base64. Without this hook the adapter could only see inline payloads, so a real
          // screenshot silently vanished from the request.
          resolveImage: createImageResolver(() => attachmentStoreOf(ctx)),
          // v0.8: the vault is the source of truth once the user has logged in through the
          // console, so a signed-out client no longer blanks the provider. With an empty
          // vault this is byte-for-byte the old behaviour (read the live cookie jar).
          credentials: () => {
            // v1.24.40: when the stored active account is resting (QUOTA/AUTH bench), start the
            // turn on a healthy alternate instead of burning a guaranteed-failing request first.
            // pickStartingAccount never rewrites the vault selection (R20): the user's choice is
            // intact, only THIS turn's starting identity is adjusted.
            const account = pickStartingAccount({ home, enabled: live.autoSwitch !== false })
            return account ? credentialsFromAccount(account) : readCredentials()
          },
          // v1.16 auto-switch. The bench (how long a refused account sits out) comes from the
          // same pool policy the local gateway path uses, so the two paths cannot disagree
          // about what a 429 costs.
          switchableOn: (code) => {
            // Read per call: the console rewrites pool-policy.json without restarting DSH, and a
            // switch that ignores a toggle the user just flipped is worse than no switch at all.
            try {
              return cloudSwitchableOn(code, readPolicy({ home }))
            } catch {
              /* an unreadable policy must not block a turn; fall back to the code list */
              return cloudSwitchableOn(code)
            }
          },
          rotate: (failed, error, tried) => {
            // v1.24.9: the decision lives in its own module so it can be tested without mounting
            // the plugin. It returns the account for THIS call only; the stored selection is the
            // user's, and a 429 does not get to overrule it.
            const plan = planRotation({ credentials: failed, code: error.code, tried, options: { home }, enabled: live.autoSwitch !== false })
            return plan.next
          },
          // v1.24: the gate. Waits for a machine-wide slot before the first byte goes out.
          ...(cloudPacer ? { pace: (signal?: AbortSignal) => cloudPacer.acquire(signal),
            paceSettle: (id: unknown, sent: boolean) => { void cloudPacer.settle(Number(id), sent) },
            // v1.24.39: a 429 holds the machine-wide gate, not just DSH's retry of one turn.
            paceRateLimit: (retryAfterMs: number) => { void cloudPacer.noteRateLimit(retryAfterMs) }, } : {}),
          // v1.24: the durable half of the risk history. `cloud-guard` stays in memory on
          // purpose; this records *when* it happened so the console can show the window after
          // it is over. Fire-and-forget: history must never delay a turn.
          onRiskBlock: () => {
            noteRiskInLog({ home, env: process.env }).catch(() => {
              /* history is a convenience, not a gate */
            })
          },
          onRiskClear: () => {
            noteRiskRecovered({ home, env: process.env }).catch(() => {
              /* nothing to close, or the state dir is read-only */
            })
          },
          onSwitch: (from, to, error) => {
            appendActivity(
              home,
              'switch',
              { from: tailOf(from.openid), to: tailOf(to.openid), reason: error.code },
              { env: process.env },
            )
          },
          // v1.24.32: an out-of-credit refusal used to dead-end on screen while seven funded
          // accounts sat unused, because auto-switch is off by default. The adapter cannot read
          // the policy; this callback can, and says which way out exists.
          quotaHint: () => {
            try {
              if (readPolicy({ home }).autoSwitch !== false) return null
            } catch {
              return null
            }
            return locale === 'zh-CN'
              ? '自动换号已关闭：在「云端账号」页点任意一行即可切换，或把自动换号打开。'
              : 'Auto-switch is off: click any row on the Cloud tab to switch, or turn auto-switch on.'
          },
        })
      : null

    // Both providers share ONE settings namespace: the host publishes one namespace per Loader
    // entry, and `registerModelDiscovery` refuses a second registration on the same namespace.
    // The callback therefore dispatches on `request.provider` — the shape workbuddy/trae use.
    const discover = async (request?: { provider?: unknown }): Promise<Array<{ id: string; name: string; description?: string }>> => {
      const wanted = typeof request?.provider === 'string' ? request.provider : ''
      if (wanted === PROVIDER_ID) {
        return listModels(config, locale, { home }).map((model) => ({
          id: model.id,
          name: model.name,
          ...(model.description ? { description: model.description } : {}),
        }))
      }
      if (!cloudAdapter) return []
      // An unknown or absent provider means "this namespace's own catalogue": in a cloud-only
      // install that is the cloud roster, which is the only one the UI can reach.
      return (await cloudAdapter.listModels(CLOUD_PROVIDER_ID)).map((model) => ({
        id: model.id,
        name: model.name,
        ...(model.description ? { description: model.description } : {}),
      }))
    }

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
            settingsNs,
            settingsPath: [],
            // Adapter-driven, not "declared by the profile": the settings card must not treat
            // this provider as a hand-written entry with its own API-key fields.
            declared: false,
          },
        ]),
      )
    }
    // Second provider: cloud-only path. Registered separately so a failure here can never
    // take down the local gateway provider above (and vice versa).
    if (cloudAdapter) {
      try {
        track(ctx.llm.registerAdapter([CLOUD_PROVIDER_ID], cloudAdapter))
        track(
          ctx.llm.registerConfigurableProviders([
            {
              provider: CLOUD_PROVIDER_ID,
              displayName: cloudAdapter.providerInfo(CLOUD_PROVIDER_ID).name,
              settingsNs,
              settingsPath: [],
              declared: false,
            },
          ]),
        )
        // ONE discovery registration serves both providers: `registerModelDiscovery` refuses a
        // second registration on the same namespace, and both providers live in the namespace
        // the host assigned to this entry. The callback dispatches on `request.provider`.
        track(ctx.llm.registerModelDiscovery(settingsNs, discover as () => Promise<unknown>))
      } catch (err) {
        // A broken catalogue must not disable the gateway provider.
        ctx.logger?.debug?.('marvis-cloud registration failed', err instanceof Error ? err.message : String(err))
      }
    } else if (!only) {
      // Cloud switched off but the gateway registered: the namespace still needs a discovery
      // callback or the model picker has nothing to list.
      track(ctx.llm.registerModelDiscovery(settingsNs, discover as () => Promise<unknown>))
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

  // v1.16 background renewal. Only for a real Loader-mounted instance: a bare test harness or a
  // CLI invocation must never start a timer that touches the network. `ctx.fiber` is exactly
  // what the Loader adds, so its presence is the condition.
  if (cloud && ctx.fiber) {
    try {
      const stopRenewal = startRenewalLoop({
        home,
        onError: (err, openid) => {
          ctx.logger?.debug?.(
            `marvis renewal failed for ${tailOf(openid)}: ${err instanceof Error ? err.message : String(err)}`,
          )
        },
      })
      if (typeof ctx.effect === 'function') ctx.effect(() => stopRenewal)
      else if (typeof ctx.on === 'function') ctx.on('dispose', stopRenewal)
    } catch (err) {
      ctx.logger?.debug?.('marvis renewal loop unavailable', err instanceof Error ? err.message : String(err))
    }
  }

  // Web routes live behind an optional `webServer` dependency: headless profiles have no
  // web server, so this must not touch the top-level `inject` (which would break headless).
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (webCtx) => {
        // `merged`, not `config`: `context()` re-normalises what it is given and then stamps
        // `cloudOnly`/`cloudEnabled` back on from the raw input. Passing the already-normalised
        // object made that stamp a no-op (the two keys are not in the frozen field table), so a
        // documented `cloudOnly: false` registered both adapters while the console still reported
        // "cloud". Handing over the merged input keeps the web view and `apply()` on one source.
        webCtx.effect(() => registerWebRoutes(webCtx as RegisterWebCtx, { config: webConfig, home, locale, deps: { saveContextWarnRatio, saveContextRescue, rescueServices } }))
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
