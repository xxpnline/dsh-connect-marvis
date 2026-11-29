import { Config, envDefaults, normalizeConfig } from "./config.js";
import { maskToken } from "./tokens.js";
import { resolveLocale } from "./i18n.js";
import { listModels } from "./models.js";
import { MarvisAdapter } from "./adapter.js";
import { CLOUD_SETTINGS_NAMESPACE, cloudEnabled, cloudOnly } from "./cloud-config.js";
import { readCredentials } from "./cloud-credentials.js";
import { activeAccount, credentialsFromAccount } from "./cloud-accounts.js";
import { registerWebRoutes } from "./web-routes.js";
import { CLOUD_PROVIDER_ID, CloudAdapter } from "./cloud-adapter.js";
import { join } from "node:path";
import { homedir } from "node:os";
//#region src/index.ts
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
	const merged = {
		...envDefaults(process.env),
		...rawConfig && typeof rawConfig === "object" ? rawConfig : {}
	};
	const config = normalizeConfig(merged);
	const cloud = cloudEnabled(merged);
	const only = cloudOnly(merged);
	const home = dshHome();
	const locale = resolveLocale({
		configLocale: config.locale,
		home
	});
	const adapter = new MarvisAdapter({
		config,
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
	try {
		if (!only) {
			track(ctx.llm.registerAdapter([PROVIDER_ID], adapter));
			track(ctx.llm.registerConfigurableProviders([{
				provider: PROVIDER_ID,
				displayName: adapter.providerInfo(PROVIDER_ID).name,
				settingsNs: SETTINGS_NAMESPACE,
				settingsPath: []
			}]));
			track(ctx.llm.registerModelDiscovery(SETTINGS_NAMESPACE, async () => listModels(config, locale, { home }).map((model) => ({
				id: model.id,
				name: model.name,
				...model.description ? { description: model.description } : {}
			}))));
		}
		if (cloud) {
			const cloudAdapter = new CloudAdapter({
				locale,
				config,
				home,
				credentials: () => {
					const account = activeAccount({ home });
					return account ? credentialsFromAccount(account) : readCredentials();
				}
			});
			try {
				track(ctx.llm.registerAdapter([CLOUD_PROVIDER_ID], cloudAdapter));
				track(ctx.llm.registerConfigurableProviders([{
					provider: CLOUD_PROVIDER_ID,
					displayName: cloudAdapter.providerInfo(CLOUD_PROVIDER_ID).name,
					settingsNs: CLOUD_SETTINGS_NAMESPACE,
					settingsPath: []
				}]));
				track(ctx.llm.registerModelDiscovery(CLOUD_SETTINGS_NAMESPACE, async () => (await cloudAdapter.listModels(CLOUD_PROVIDER_ID)).map((model) => ({
					id: model.id,
					name: model.name,
					...model.description ? { description: model.description } : {}
				}))));
			} catch (err) {
				ctx.logger?.debug?.("marvis-cloud registration failed", err instanceof Error ? err.message : String(err));
			}
		}
	} catch (err) {
		disposeAll();
		throw err;
	}
	if (typeof ctx.effect === "function") ctx.effect(() => disposeAll);
	else if (typeof ctx.on === "function") ctx.on("dispose", disposeAll);
	if (typeof ctx.inject === "function") try {
		ctx.inject(["webServer"], (webCtx) => {
			webCtx.effect(() => registerWebRoutes(webCtx, {
				config,
				home,
				locale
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
