import { CODES, MarvisError } from "./errors.js";
import { Config, envDefaults, normalizeConfig } from "./config.js";
import { setConfiguredStateDir } from "./state-store.js";
import { maskToken } from "./tokens.js";
import { appendActivity } from "./activity.js";
import { resolveLocale } from "./i18n.js";
import { listModels } from "./models.js";
import { readPolicy } from "./pool.js";
import { MarvisAdapter } from "./adapter.js";
import { CLOUD_SETTINGS_NAMESPACE, cloudEnabled, cloudOnly } from "./cloud-config.js";
import { readCredentials } from "./cloud-credentials.js";
import { credentialsFromAccount, discardStaging, tailOf } from "./cloud-accounts.js";
import { cloudSwitchableOn, pickStartingAccount } from "./cloud-pool.js";
import { noteRiskInLog, noteRiskRecovered } from "./risk-log.js";
import { registerWebRoutes } from "./web-routes.js";
import { createContextRescue } from "./context-rescue.js";
import { attachmentStoreOf, createImageResolver } from "./cloud-images.js";
import { CloudPacer } from "./cloud-pace.js";
import { CLOUD_PROVIDER_ID, CloudAdapter } from "./cloud-adapter.js";
import { settingsNamespaceOf } from "./settings-ns.js";
import { liveConfig, unwrapConfig } from "./volatile.js";
import { startRenewalLoop } from "./cloud-renewer.js";
import { planRotation } from "./cloud-rotate.js";
import { join } from "node:path";
import { homedir } from "node:os";
//#region src/index.ts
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
const name = "dsh-connect-marvis";
const inject = ["llm"];
const PROVIDER_ID = "marvis";
const SETTINGS_NAMESPACE = "marvis";
function dshHome() {
	return process.env.DSH_HOME || join(homedir(), ".dsh");
}
function apply(ctx, rawConfig) {
	const rawInput = (ctx?.fiber)?.config ?? rawConfig;
	const unwrapped = unwrapConfig(rawInput);
	const merged = {
		...envDefaults(process.env),
		...unwrapped
	};
	const config = normalizeConfig(merged);
	setConfiguredStateDir(config.stateDir);
	const live = liveConfig(config, rawInput);
	const webConfig = liveConfig(merged, rawInput);
	const cloud = cloudEnabled(merged);
	const only = cloudOnly(merged);
	const settingsNs = settingsNamespaceOf(ctx);
	const home = dshHome();
	const saveContextWarnRatio = async (value) => {
		const settings = ctx.get?.("settings");
		if (!settings || typeof settings.scope !== "function") throw new MarvisError(CODES.CONFIG, { detail: "settings service is not available" });
		await settings.scope(settingsNs).update({ contextWarnRatio: value });
	};
	const saveContextRescue = async (value) => {
		const settings = ctx.get?.("settings");
		if (!settings || typeof settings.scope !== "function") throw new MarvisError(CODES.CONFIG, { detail: "settings service is not available" });
		await settings.scope(settingsNs).update({ contextRescue: value });
	};
	try {
		discardStaging({ home });
	} catch (err) {
		ctx.logger?.debug?.("marvis staging sweep skipped", err instanceof Error ? err.message : String(err));
	}
	const locale = resolveLocale({
		configLocale: config.locale,
		home
	});
	const adapter = new MarvisAdapter({
		config: live,
		home,
		locale
	});
	const handles = [];
	const disposeAll = () => {
		while (handles.length) {
			const handle = handles.pop();
			try {
				if (typeof handle === "function") handle();
				else if (handle && typeof handle.dispose === "function") handle.dispose();
			} catch (err) {
				ctx.logger?.debug?.("marvis dispose failed", err instanceof Error ? err.message : String(err));
			}
		}
	};
	const track = (handle) => {
		handles.push(handle);
		return handle;
	};
	const rescueServices = () => {
		const read = (name) => {
			try {
				return ctx.get?.(name) !== void 0;
			} catch {
				return false;
			}
		};
		return {
			meter: read("tokenMeter"),
			compaction: read("compaction"),
			agents: read("agents")
		};
	};
	try {
		const cloudPacer = cloud ? new CloudPacer({
			home,
			env: process.env,
			config: live
		}) : null;
		const hostService = (serviceName) => {
			try {
				return ctx.get?.(serviceName);
			} catch {
				return;
			}
		};
		const contextRescue = createContextRescue(() => ({
			meter: hostService("tokenMeter"),
			compaction: hostService("compaction"),
			agents: hostService("agents"),
			log: (message, error) => {
				ctx.logger?.debug?.(message, error instanceof Error ? error.message : String(error ?? ""));
			}
		}));
		const cloudAdapter = cloud ? new CloudAdapter({
			locale,
			config: live,
			home,
			resolveContextRescue: () => contextRescue,
			resolveAgent: (sessionId) => hostService("agents")?.get(sessionId),
			resolveImage: createImageResolver(() => attachmentStoreOf(ctx)),
			credentials: () => {
				const account = pickStartingAccount({
					home,
					enabled: live.autoSwitch !== false
				});
				return account ? credentialsFromAccount(account) : readCredentials();
			},
			switchableOn: (code) => {
				try {
					return cloudSwitchableOn(code, readPolicy({ home }));
				} catch {
					return cloudSwitchableOn(code);
				}
			},
			rotate: (failed, error, tried) => {
				return planRotation({
					credentials: failed,
					code: error.code,
					tried,
					options: { home },
					enabled: live.autoSwitch !== false
				}).next;
			},
			...cloudPacer ? {
				pace: (signal) => cloudPacer.acquire(signal),
				paceSettle: (id, sent) => {
					cloudPacer.settle(Number(id), sent);
				},
				paceRateLimit: (retryAfterMs) => {
					cloudPacer.noteRateLimit(retryAfterMs);
				}
			} : {},
			onRiskBlock: () => {
				noteRiskInLog({
					home,
					env: process.env
				}).catch(() => {});
			},
			onRiskClear: () => {
				noteRiskRecovered({
					home,
					env: process.env
				}).catch(() => {});
			},
			onSwitch: (from, to, error) => {
				appendActivity(home, "switch", {
					from: tailOf(from.openid),
					to: tailOf(to.openid),
					reason: error.code
				}, { env: process.env });
			},
			quotaHint: () => {
				try {
					if (readPolicy({ home }).autoSwitch !== false) return null;
				} catch {
					return null;
				}
				return locale === "zh-CN" ? "自动换号已关闭：在「云端账号」页点任意一行即可切换，或把自动换号打开。" : "Auto-switch is off: click any row on the Cloud tab to switch, or turn auto-switch on.";
			}
		}) : null;
		const discover = async (request) => {
			if ((typeof request?.provider === "string" ? request.provider : "") === "marvis") return listModels(config, locale, { home }).map((model) => ({
				id: model.id,
				name: model.name,
				...model.description ? { description: model.description } : {}
			}));
			if (!cloudAdapter) return [];
			return (await cloudAdapter.listModels(CLOUD_PROVIDER_ID)).map((model) => ({
				id: model.id,
				name: model.name,
				...model.description ? { description: model.description } : {}
			}));
		};
		if (!only) {
			track(ctx.llm.registerAdapter([PROVIDER_ID], adapter));
			track(ctx.llm.registerConfigurableProviders([{
				provider: PROVIDER_ID,
				displayName: adapter.providerInfo(PROVIDER_ID).name,
				settingsNs,
				settingsPath: [],
				declared: false
			}]));
		}
		if (cloudAdapter) try {
			track(ctx.llm.registerAdapter([CLOUD_PROVIDER_ID], cloudAdapter));
			track(ctx.llm.registerConfigurableProviders([{
				provider: CLOUD_PROVIDER_ID,
				displayName: cloudAdapter.providerInfo(CLOUD_PROVIDER_ID).name,
				settingsNs,
				settingsPath: [],
				declared: false
			}]));
			track(ctx.llm.registerModelDiscovery(settingsNs, discover));
		} catch (err) {
			ctx.logger?.debug?.("marvis-cloud registration failed", err instanceof Error ? err.message : String(err));
		}
		else if (!only) track(ctx.llm.registerModelDiscovery(settingsNs, discover));
	} catch (err) {
		disposeAll();
		throw err;
	}
	if (typeof ctx.effect === "function") ctx.effect(() => disposeAll);
	else if (typeof ctx.on === "function") ctx.on("dispose", disposeAll);
	if (cloud && ctx.fiber) try {
		const stopRenewal = startRenewalLoop({
			home,
			onError: (err, openid) => {
				ctx.logger?.debug?.(`marvis renewal failed for ${tailOf(openid)}: ${err instanceof Error ? err.message : String(err)}`);
			}
		});
		if (typeof ctx.effect === "function") ctx.effect(() => stopRenewal);
		else if (typeof ctx.on === "function") ctx.on("dispose", stopRenewal);
	} catch (err) {
		ctx.logger?.debug?.("marvis renewal loop unavailable", err instanceof Error ? err.message : String(err));
	}
	if (typeof ctx.inject === "function") try {
		ctx.inject(["webServer"], (webCtx) => {
			webCtx.effect(() => registerWebRoutes(webCtx, {
				config: webConfig,
				home,
				locale,
				deps: {
					saveContextWarnRatio,
					saveContextRescue,
					rescueServices
				}
			}));
		});
	} catch (err) {
		ctx.logger?.debug?.("marvis web routes unavailable", err instanceof Error ? err.message : String(err));
	}
	ctx.logger?.debug?.("marvis provider registered");
}
/** Diagnostics used by the CLI `doctor` command and docs. */
async function describe({ config: rawConfig, home = dshHome() } = {}) {
	const config = normalizeConfig(rawConfig);
	const locale = resolveLocale({
		configLocale: config.locale,
		home
	});
	const models = await new MarvisAdapter({
		config,
		home,
		locale
	}).listModels(PROVIDER_ID);
	return {
		provider: PROVIDER_ID,
		locale,
		models,
		maskedToken: config.gatewayToken ? maskToken(config.gatewayToken) : null
	};
}
//#endregion
export { CLOUD_PROVIDER_ID, CLOUD_SETTINGS_NAMESPACE, Config, PROVIDER_ID, SETTINGS_NAMESPACE, apply, describe, inject, name };
