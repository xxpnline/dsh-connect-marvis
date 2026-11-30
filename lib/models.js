import { isRecord } from "./util.js";
import { readState, stateDir, writeState } from "./state-store.js";
import { evaluate, listTargets, pickPageTarget } from "./cdp.js";
import { AccountStore } from "./accounts.js";
import { t } from "./i18n.js";
import { peekWalletCache } from "./wallet.js";
import { createHash, randomInt } from "node:crypto";
import { join } from "node:path";
import { existsSync, unlinkSync } from "node:fs";
//#region src/models.ts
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
const DEFAULT_MODEL_ID = "default";
const CONTEXT_WINDOW = 49152;
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_BASE_URL = "https://yybadaccess.3g.qq.com";
const CATALOG_FILE = "models.json";
const CDP_DEFAULT_PORT = 9222;
/** Absolute path of the persisted catalog file. */
function catalogPath(options = {}) {
	return join(stateDir({
		home: options.home,
		env: options.env
	}), CATALOG_FILE);
}
/** Cookie fields we copy into request headers; never persisted. */
function parseCookies(cookie) {
	const jar = {};
	for (const part of cookie.split(";")) {
		const eq = part.indexOf("=");
		if (eq < 1) continue;
		const key = part.slice(0, eq).trim();
		if (key) jar[key] = part.slice(eq + 1).trim();
	}
	return jar;
}
/** Default cookie reader: read `document.cookie` from the Marvis CDP page (read-only). */
async function readCookieViaCdp(cdpPort, timeoutMs) {
	const target = pickPageTarget(await listTargets({
		cdpPort,
		timeoutMs
	}));
	if (!target) throw new Error("cdp has no Marvis page target");
	const value = await evaluate(target.webSocketDebuggerUrl, "document.cookie", { timeoutMs });
	return typeof value === "string" ? value : "";
}
/** Build the signed headers exactly as the verified `audit/probe/rest.mjs` client does. */
function signedHeaders(body, cookie, ak, jar) {
	const ts = String(Date.now());
	const nonce = String(randomInt(0, 1e4));
	const headers = {
		"content-type": "application/json",
		"Ual-Access-Businessid": "marvis_client",
		"Ual-Access-Timestamp": ts,
		"Ual-Access-Nonce": nonce,
		"Ual-Access-Signature": createHash("md5").update(`${body}${ts}${ak}${nonce}`).digest("hex"),
		cookie
	};
	if (jar.accesstoken) {
		headers["Ual-Access-Access-Token"] = jar.accesstoken;
		headers["Ual-Access-Login-Type"] = jar.logintype === "WX" ? "2" : "1";
		headers["Ual-Access-Openid"] = jar.openid ?? "";
	}
	return headers;
}
/**
* Strip credential-ish values from the raw plan metadata before persisting it.
* We keep only the fields that describe the plan/tier; URLs are kept as display metadata
* (they are public docs links in the observed payload), never tokens or cookies.
*/
function redactPlan(plan) {
	const keep = [
		"id",
		"provider_id",
		"name",
		"enable",
		"sort",
		"base_url",
		"display_url",
		"access_url"
	];
	const out = {};
	for (const key of keep) if (key in plan) out[key] = plan[key];
	return out;
}
/** Narrow the untrusted REST JSON into our catalog shape. Empty models => bad_response. */
function parseCatalog(payload, discoveredAt) {
	if (!isRecord(payload) || payload.code !== 0 || !Array.isArray(payload.providers)) return null;
	const models = [];
	const seen = /* @__PURE__ */ new Set();
	for (const rawProvider of payload.providers) {
		if (!isRecord(rawProvider)) continue;
		const providerName = String(rawProvider.provider ?? rawProvider.id ?? "provider");
		const plans = Array.isArray(rawProvider.plans) ? rawProvider.plans : [];
		for (const rawPlan of plans) {
			if (!isRecord(rawPlan) || rawPlan.enable !== 1 && rawPlan.enable !== true && rawPlan.enable !== "1") continue;
			const multiplier = redactPlan(rawPlan);
			const rawModels = Array.isArray(rawPlan.models) ? rawPlan.models : [];
			for (const rawModel of rawModels) {
				if (!isRecord(rawModel)) continue;
				const modelId = String(rawModel.model_id ?? "").trim();
				if (!modelId || seen.has(modelId)) continue;
				seen.add(modelId);
				models.push({
					id: `custom:${modelId}`,
					name: String(rawModel.name ?? modelId),
					description: String(rawModel.description ?? ""),
					provider: providerName,
					modelId,
					multiplier,
					discoveredAt
				});
			}
		}
	}
	if (!models.length) return null;
	return {
		version: 1,
		discoveredAt,
		models
	};
}
/**
* G3 core: fetch the live provider/model directory and persist it immediately.
*
* The write is a single atomic `writeState` into `stateDir()/models.json` — there is no
* draft/apply stage, so the catalog is effective for every later `listModels` call and in
* any new process. Backend/CDP/network failures return `{ ok: false, ... }` and leave an
* existing catalog untouched; they never throw.
*/
async function refreshModelCatalog(options = {}) {
	const file = catalogPath({
		home: options.home,
		env: options.env
	});
	const timeoutMs = options.timeoutMs ?? 8e3;
	const cdpPort = options.cdpPort ?? options.env?.MARVIS_CDP_PORT ?? CDP_DEFAULT_PORT;
	const portNumber = Number(cdpPort) || CDP_DEFAULT_PORT;
	const fetchImpl = options.fetchImpl ?? fetch;
	const accessKey = options.accessKey ?? options.env?.MARVIS_ACCESS_KEY;
	if (!accessKey) return {
		ok: false,
		count: 0,
		path: file,
		reason: "no_access_key"
	};
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		let cookie;
		try {
			cookie = options.cookieReader ? await options.cookieReader(portNumber, timeoutMs) : await readCookieViaCdp(portNumber, timeoutMs);
		} catch {
			return {
				ok: false,
				count: 0,
				path: file,
				reason: "unreachable"
			};
		}
		if (!cookie) return {
			ok: false,
			count: 0,
			path: file,
			reason: "no_cookies"
		};
		const jar = parseCookies(cookie);
		const body = JSON.stringify({});
		const url = `${options.baseUrl ?? DEFAULT_BASE_URL}/v3/marvis_list_custom_llm_provider`;
		let text;
		try {
			const res = await fetchImpl(url, {
				method: "POST",
				headers: signedHeaders(body, cookie, accessKey, jar),
				body,
				signal: controller.signal
			});
			if (!res.ok) return {
				ok: false,
				count: 0,
				path: file,
				reason: "unreachable"
			};
			text = await res.text();
		} catch {
			return {
				ok: false,
				count: 0,
				path: file,
				reason: "unreachable"
			};
		}
		let payload;
		try {
			payload = JSON.parse(text);
		} catch {
			return {
				ok: false,
				count: 0,
				path: file,
				reason: "bad_response"
			};
		}
		const discoveredAt = (/* @__PURE__ */ new Date()).toISOString();
		const catalog = parseCatalog(payload, discoveredAt);
		if (!catalog) return {
			ok: false,
			count: 0,
			path: file,
			reason: "bad_response"
		};
		try {
			writeState(file, catalog);
		} catch {
			return {
				ok: false,
				count: 0,
				path: file,
				reason: "write_failed"
			};
		}
		return {
			ok: true,
			count: catalog.models.length,
			path: file,
			discoveredAt
		};
	} finally {
		clearTimeout(timer);
	}
}
/**
* Pure read of the persisted catalog. Missing file or corrupt JSON returns `undefined`
* so `listModels` can degrade to defaults/config without throwing.
*/
function readCachedCatalog(options = {}) {
	const file = catalogPath(options);
	try {
		if (!existsSync(file)) return void 0;
		const parsed = readState(file, {
			version: 1,
			discoveredAt: "",
			models: []
		});
		if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.models)) return void 0;
		const models = parsed.models.filter((m) => Boolean(m && isRecord(m) && typeof m.id === "string" && typeof m.name === "string"));
		return {
			version: 1,
			discoveredAt: String(parsed.discoveredAt ?? ""),
			models,
			source: parsed.source
		};
	} catch {
		return;
	}
}
/** Remove the persisted catalog (test/maintenance helper). Returns true if a file was removed. */
function clearCachedCatalog(options = {}) {
	const file = catalogPath(options);
	try {
		if (!existsSync(file)) return false;
		unlinkSync(file);
		return true;
	} catch {
		return false;
	}
}
function defaultModel(locale = "en") {
	return {
		id: DEFAULT_MODEL_ID,
		name: t(locale, "defaultModelName"),
		description: t(locale, "defaultModelDescription")
	};
}
function listModels(config = {}, locale = "en", scope = {}) {
	const custom = Array.isArray(config.customModels) ? config.customModels : [];
	const models = [defaultModel(locale)];
	const seen = /* @__PURE__ */ new Set([DEFAULT_MODEL_ID]);
	for (const entry of custom) {
		const id = String(entry?.id ?? "").trim();
		if (!id) continue;
		const key = `custom:${id}`;
		if (seen.has(key)) continue;
		seen.add(key);
		models.push({
			id: key,
			name: String(entry?.name ?? id),
			description: `Marvis custom provider ${id}`
		});
	}
	const cached = readCachedCatalog(scope);
	if (cached) for (const entry of cached.models) {
		if (!entry.id || seen.has(entry.id)) continue;
		seen.add(entry.id);
		models.push({
			id: entry.id,
			name: entry.name,
			description: entry.description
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
function resolveModel(provider, model, config = {}, locale = "en", scope = {}) {
	const id = model || "default";
	const known = listModels(config, locale, scope).find((entry) => entry.id === id);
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
export { CONTEXT_WINDOW, DEFAULT_MAX_TOKENS, DEFAULT_MODEL_ID, catalogPath, clearCachedCatalog, defaultModel, describeProvider, listModels, readCachedCatalog, refreshModelCatalog, resolveModel };
