import { CODES, MarvisError } from "./errors.js";
import { readIdentity } from "./identity.js";
import { AccountStore } from "./accounts.js";
import { DEFAULT_MODEL_ID, listModels } from "./models.js";
import { emptyUsageState, readUsage, summarizeUsage } from "./usage.js";
import { cacheStamp, safeMessage, sanitizeParam, warning } from "./web-routes-util.js";
import { cloudOnly } from "./cloud-config.js";
import { listAccounts } from "./cloud-accounts.js";
import { accountsView, budgetView, limiterView, walletView } from "./web-routes-views.js";
//#region src/web-routes-summary.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* The `/summary` payload for the settings console: the account list, budget, limiter, the
* identity probe, and the single-flight wallet read behind all of it.
*
* Split out of `web-routes.js` in round 9. Nothing here changed: the router still owns HTTP,
* the envelope and the status policy, and this file only builds one payload. The split exists
* because the plan caps a single file in this scope at 500 lines.
*/
/**
* The per-request context the router hands over. Declared as a shape rather than imported as
* a value: the router imports this file, so only types may travel back the other way.
*/
/**
* How many cloud logins are ready to answer, for the status line (v1.13).
*
* The console had one red dot for "gateway unreachable" while the operator was happily
* running on `marvis-cloud`, which needs no local client at all. Reporting the local probe
* alone made a working setup look broken. This is a plain file read -- no network -- and a
* corrupt vault is a warning, never a reason to lose the whole summary.
*/
function cloudView(o, now, warnings) {
	try {
		const { active, accounts } = listAccounts({
			home: o.home,
			env: o.env,
			now: () => now
		});
		return {
			accounts: accounts.length,
			usable: accounts.filter((account) => !account.expired).length,
			active
		};
	} catch (err) {
		warnings.push(warning("CLOUD_ACCOUNTS_CORRUPT", err));
		return {
			accounts: 0,
			usable: 0,
			active: null
		};
	}
}
/**
* Single-flight for the wallet read behind `/summary` (T36/T37).
*
* Five console tabs poll `/summary` at once; without this every poll opens its own gateway
* socket for the same token. Concurrent reads with the same `fresh` semantics now share one
* `getWallet` promise. `fresh=1` deliberately does NOT participate: the user asked for a
* forced refresh, so debouncing it would be lying about what the button does.
*
* Keyed by endpoint+token prefix so two accounts never share a balance. The entry is
* removed when the read settles, so a later poll starts a new one.
*/
const summaryInflight = /* @__PURE__ */ new Map();
/** @param {string} key @param {() => Promise<unknown>} run */
function walletOnce(key, run) {
	const pending = summaryInflight.get(key);
	if (pending !== void 0) return pending;
	const task = (async () => run())().finally(() => {
		if (summaryInflight.get(key) === task) summaryInflight.delete(key);
	});
	summaryInflight.set(key, task);
	return task;
}
/** Test-only handle so a suite can prove nothing leaks between cases. */
function resetSummaryInflight() {
	summaryInflight.clear();
}
/** Echo, never invent: absent parameters stay null (PLAN-UI §2.2 `selection`). */
function selectionView(url, config, locale, scope) {
	const providerParam = url.searchParams.get("provider");
	const modelParam = url.searchParams.get("model");
	const effortParam = url.searchParams.get("reasoningEffort") ?? url.searchParams.get("effort");
	if (providerParam === null && modelParam === null && effortParam === null) return {
		provider: null,
		model: null,
		reasoningEffort: null,
		source: "unknown"
	};
	const models = listModels(config, locale, scope);
	const requestedModel = modelParam === null ? "" : sanitizeParam(modelParam, "");
	return {
		provider: providerParam === null ? null : sanitizeParam(providerParam, "") || null,
		model: requestedModel && models.some((item) => item.id === requestedModel) ? requestedModel : null,
		reasoningEffort: effortParam === null ? null : sanitizeParam(effortParam, "") || null,
		source: "query"
	};
}
/**
* Who is signed in to the local Marvis app.
*
* Expected to be unavailable when the app runs without the debugging port, so this never fails
* the payload: it reports `available:false` with the reason and the console renders "unknown".
*/
async function identityView(o, now, warnings) {
	const probe = o.deps.readIdentity ?? readIdentity;
	try {
		const live = await probe({ cdpPort: o.config?.cdpPort });
		if (!live?.available) return {
			available: false,
			reason: live?.reason ?? "unknown",
			checkedAt: new Date(now).toISOString(),
			loggedIn: false
		};
		const identity = live.identity ?? {};
		return {
			available: true,
			loggedIn: identity.loggedIn === true,
			loginType: identity.loginType ?? "unknown",
			nickname: identity.nickname ?? "",
			openidMasked: identity.openidMasked ?? "",
			hasAvatar: identity.hasAvatar === true,
			tokenExpiresAt: identity.tokenExpiresAt ?? null,
			tokenExpiresInSec: identity.tokenExpiresInSec ?? null,
			tokenExpired: identity.tokenExpired ?? null,
			checkedAt: new Date(now).toISOString()
		};
	} catch (err) {
		warnings.push(warning("IDENTITY_UNAVAILABLE", err));
		return {
			available: false,
			reason: "probe_failed",
			checkedAt: new Date(now).toISOString(),
			loggedIn: false
		};
	}
}
/** Read-only `GET /marvis/summary` payload. */
async function handleSummary(o, url, { days, now }) {
	const warnings = [];
	const store = o.deps.accountStore ?? new AccountStore({
		home: o.home,
		env: o.env
	});
	const accounts = (() => {
		try {
			return store.list({ mask: true });
		} catch (err) {
			warnings.push(warning("ACCOUNTS_CORRUPT", err));
			return [];
		}
	})();
	const active = (() => {
		try {
			return store.active();
		} catch {
			return null;
		}
	})();
	let usage;
	try {
		usage = readUsage({
			home: o.home,
			config: o.config,
			env: o.env
		});
	} catch (err) {
		warnings.push(warning("USAGE_UNAVAILABLE", err));
		usage = emptyUsageState();
	}
	let summary;
	try {
		summary = summarizeUsage(usage, {
			days,
			now,
			quotaLowPct: o.config.quotaLowPct
		});
	} catch (err) {
		warnings.push(warning("USAGE_UNAVAILABLE", err));
		summary = summarizeUsage(emptyUsageState(), {
			days,
			now,
			quotaLowPct: o.config.quotaLowPct
		});
	}
	let credential = null;
	let activeAccount = active;
	if (activeAccount) credential = {
		token: activeAccount.token,
		host: activeAccount.host,
		port: Number(activeAccount.port) || o.config.gatewayPort,
		source: "account"
	};
	else try {
		const found = await o.deps.resolveToken({
			config: o.config,
			home: o.home,
			env: o.env
		});
		credential = {
			...found,
			source: found.source ?? "token"
		};
		activeAccount = null;
	} catch {
		credential = null;
	}
	const limiter = await limiterView({
		...o,
		warnings
	}, now);
	const account = await identityView(o, now, warnings);
	const base = {
		ok: true,
		generatedAt: new Date(now).toISOString(),
		provider: {
			id: "marvis",
			displayName: "Marvis",
			defaultModel: DEFAULT_MODEL_ID,
			defaultModelName: "Marvis 默认"
		},
		budget: budgetView(usage, o.config, now),
		accounts: accountsView(accounts, active?.id ?? null, now, o.locale),
		cloud: cloudView(o, now, warnings),
		mode: cloudOnly(o.config, o.env) ? "cloud" : "gateway",
		contextWarnRatio: o.config.contextWarnRatio,
		contextRescue: o.config.contextRescue,
		account,
		limiter,
		selection: selectionView(url, o.config, o.locale, {
			home: o.home,
			env: o.env
		}),
		warnings
	};
	const fresh = url.searchParams.get("fresh") === "1";
	const ttlMs = fresh ? 0 : Number(o.config.quotaTtlMs) || 6e4;
	if (!credential?.token) return {
		...base,
		...cacheStamp(now, now, ttlMs),
		connection: {
			state: "no-token",
			agentReady: false,
			checkedAt: new Date(now).toISOString(),
			error: null
		},
		wallet: null
	};
	const { host, port, token } = credential;
	const key = `${host}:${port}:${String(token).slice(0, 8)}`;
	const readWallet = () => o.deps.getWallet({
		host,
		port,
		token,
		timeoutMs: 5e3,
		ttlMs,
		force: fresh,
		home: o.home
	});
	const walletPromise = fresh ? readWallet() : walletOnce(key, readWallet);
	const [healthResult, walletResult] = await Promise.allSettled([o.deps.checkHealth({
		host,
		port,
		token,
		timeoutMs: 5e3
	}), walletPromise]);
	let connection;
	if (healthResult.status === "fulfilled") {
		const ready = healthResult.value?.agentReady === true;
		connection = {
			state: ready ? "ready" : "agent-not-ready",
			agentReady: ready,
			checkedAt: new Date(now).toISOString(),
			error: ready ? null : {
				code: "MARVIS_AGENT_NOT_READY",
				message: "agent_ready=false"
			}
		};
	} else {
		const err = healthResult.reason;
		const state = err instanceof MarvisError && err.code === CODES.AUTH ? "auth" : err instanceof MarvisError && err.code === CODES.UNREACHABLE ? "unreachable" : "unknown";
		warnings.push(warning("HEALTH_FAILED", err));
		connection = {
			state,
			agentReady: false,
			checkedAt: new Date(now).toISOString(),
			error: {
				code: err instanceof MarvisError && err.code || "MARVIS_UNKNOWN",
				message: safeMessage(err)
			}
		};
	}
	let wallet = null;
	let walletRaw = null;
	if (walletResult.status === "fulfilled") {
		walletRaw = walletResult.value;
		wallet = walletView(walletRaw, summary, o.config, now);
	} else {
		const cached = o.deps.peekWalletCache({
			host,
			port,
			token,
			home: o.home,
			ttlMs: 0
		});
		if (cached) {
			walletRaw = cached;
			wallet = walletView(cached, summary, o.config, now);
		} else warnings.push(warning("WALLET_UNAVAILABLE", walletResult.reason));
	}
	if (wallet) try {
		await o.deps.recordSnapshot({
			home: o.home,
			config: o.config,
			env: o.env,
			wallet,
			now
		});
	} catch (err) {
		warnings.push(warning("SNAPSHOT_WRITE_FAILED", err));
	}
	const walletAt = Number(walletRaw?.cachedAt) || 0;
	return {
		...base,
		...cacheStamp(walletAt || now, now, ttlMs),
		connection,
		wallet
	};
}
//#endregion
export { handleSummary, resetSummaryInflight };
