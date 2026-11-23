import { AccountStore } from "./accounts.js";
import { t } from "./i18n.js";
import { peekWalletCache } from "./wallet.js";
//#region src/models.ts
/**
* Model directory.
*
* `default` ("省心组合" / smart mix) always exists and never calls the network, so
* `listModels` cannot fail when Marvis is offline (SPEC MUST 6). Additional entries come
* from `config.customModels` (`custom:<id>`); the REST bypass that could discover them
* automatically is documented as UNVERIFIED in docs/CAPABILITY-MATRIX.md and is never on
* the critical path.
*/
const DEFAULT_MODEL_ID = "default";
const CONTEXT_WINDOW = 49152;
const DEFAULT_MAX_TOKENS = 8192;
function defaultModel(locale = "en") {
	return {
		id: DEFAULT_MODEL_ID,
		name: t(locale, "defaultModelName"),
		description: t(locale, "defaultModelDescription")
	};
}
function listModels(config = {}, locale = "en") {
	const custom = Array.isArray(config.customModels) ? config.customModels : [];
	const models = [defaultModel(locale)];
	for (const entry of custom) {
		const id = String(entry?.id ?? "").trim();
		if (!id) continue;
		models.push({
			id: `custom:${id}`,
			name: String(entry?.name ?? id),
			description: `Marvis custom provider ${id}`
		});
	}
	return models;
}
function describeProvider({ config = {}, home, locale = "en", accountStore } = {}) {
	const base = t(locale, "providerDescription");
	try {
		const active = (accountStore ?? new AccountStore({ home })).active();
		if (!active) return base;
		const wallet = peekWalletCache({
			host: active.host,
			port: active.port,
			token: active.token,
			home
		});
		if (wallet && Number(wallet.total) > 0) return `${base} · ${active.label} · ${wallet.avail}/${wallet.total}`;
		return `${base} · ${active.label}`;
	} catch {
		return base;
	}
}
function resolveModel(provider, model, config = {}, locale = "en") {
	const id = model || "default";
	const known = listModels(config, locale).find((entry) => entry.id === id);
	return {
		provider,
		id,
		name: known?.name ?? id,
		...known?.description ? { description: known.description } : {},
		context: { contextWindow: CONTEXT_WINDOW },
		defaultMaxTokens: DEFAULT_MAX_TOKENS
	};
}
//#endregion
export { CONTEXT_WINDOW, DEFAULT_MAX_TOKENS, DEFAULT_MODEL_ID, defaultModel, describeProvider, listModels, resolveModel };
