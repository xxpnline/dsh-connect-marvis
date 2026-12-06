import { CODES, MarvisError, messageFor } from "./errors.js";
import { normalizeConfig } from "./config.js";
import { setConfiguredStateDir } from "./state-store.js";
import { resolveToken } from "./tokens.js";
import { readActivity } from "./activity.js";
import { checkHealth } from "./gateway.js";
import { getWallet, peekWalletCache } from "./wallet.js";
import { emptyUsageState, readUsage, summarizeUsage } from "./usage.js";
import { readSnapshotPoints, recordSnapshot } from "./snapshots.js";
import { TRANSPORT_CODES, cacheStamp, errorObject, failure, isLoopback, parseDays, safeMessage, sanitizeParam, sendJson } from "./web-routes-util.js";
import { ACTION_PATHS, runAction } from "./web-routes-actions.js";
import { handleSummary, resetSummaryInflight } from "./web-routes-summary.js";
import { cloudAccountsPayload, cloudAuthorizePayload, cloudPoolPayload, cloudWalletOnce, runCloudAction } from "./web-routes-cloud.js";
import { cloudWalletReport } from "./cloud-wallet.js";
import { capabilitiesPayload, diagnosticsPayload, modelsPayload, poolPayload } from "./web-routes-console.js";
//#region src/web-routes.ts
const WEB_ROUTE_PREFIX = "/marvis";
/**
* THE route table. Order is load-bearing: `createWebRoutes` emits exactly this order and
* T44 asserts it, so appending is the only safe edit. `ACTION_INDEX` in the test file and
* any `routes[index]` use in scripts depend on it (never insert in the middle).
*
* `methods` is the contract the wrapper enforces (405) and the one the meta route publishes.
*/
const ROUTE_PATHS = Object.freeze([
	Object.freeze({
		id: "summary",
		path: `${WEB_ROUTE_PREFIX}/summary`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "snapshots",
		path: `${WEB_ROUTE_PREFIX}/snapshots`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "usage-days",
		path: `${WEB_ROUTE_PREFIX}/usage-days`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "models",
		path: `${WEB_ROUTE_PREFIX}/models`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "capabilities",
		path: `${WEB_ROUTE_PREFIX}/capabilities`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "diagnostics",
		path: `${WEB_ROUTE_PREFIX}/diagnostics`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "account-use",
		path: ACTION_PATHS.accountUse,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "account-remove",
		path: ACTION_PATHS.accountRemove,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "account-test",
		path: ACTION_PATHS.accountTest,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "account-refresh",
		path: ACTION_PATHS.accountRefresh,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "accounts-test-batch",
		path: ACTION_PATHS.accountsTestBatch,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "accounts-export",
		path: ACTION_PATHS.accountsExport,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "accounts-import",
		path: ACTION_PATHS.accountsImport,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "accounts-redetect",
		path: ACTION_PATHS.accountsRedetect,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "activity",
		path: `${WEB_ROUTE_PREFIX}/activity`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "pool",
		path: `${WEB_ROUTE_PREFIX}/pool`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "pool-policy",
		path: ACTION_PATHS.poolPolicy,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "routes",
		path: `${WEB_ROUTE_PREFIX}/routes`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "cloud-accounts",
		path: `${WEB_ROUTE_PREFIX}/cloud-accounts`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "cloud-authorize",
		path: `${WEB_ROUTE_PREFIX}/cloud-authorize`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "cloud-import",
		path: `${WEB_ROUTE_PREFIX}/cloud-import`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-select",
		path: `${WEB_ROUTE_PREFIX}/cloud-select`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-remove",
		path: `${WEB_ROUTE_PREFIX}/cloud-remove`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-rename",
		path: `${WEB_ROUTE_PREFIX}/cloud-rename`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-login",
		path: `${WEB_ROUTE_PREFIX}/cloud-login`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-check",
		path: `${WEB_ROUTE_PREFIX}/cloud-check`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-qr-start",
		path: `${WEB_ROUTE_PREFIX}/cloud-qr-start`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-qr-poll",
		path: `${WEB_ROUTE_PREFIX}/cloud-qr-poll`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-qr-cancel",
		path: `${WEB_ROUTE_PREFIX}/cloud-qr-cancel`,
		kind: "exact",
		methods: Object.freeze(["POST"])
	}),
	Object.freeze({
		id: "cloud-wallets",
		path: `${WEB_ROUTE_PREFIX}/cloud-wallets`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "cloud-pool",
		path: `${WEB_ROUTE_PREFIX}/cloud-pool`,
		kind: "exact",
		methods: Object.freeze(["GET"])
	}),
	Object.freeze({
		id: "context-warn",
		path: ACTION_PATHS.contextWarn,
		kind: "exact",
		methods: Object.freeze(["POST"])
	})
]);
const ACTION_IDS = /* @__PURE__ */ new Set([
	"account-use",
	"account-remove",
	"account-test",
	"account-refresh",
	"accounts-test-batch",
	"accounts-export",
	"accounts-import",
	"accounts-redetect",
	"pool-policy",
	"cloud-import",
	"cloud-select",
	"cloud-remove",
	"cloud-rename",
	"cloud-login",
	"cloud-check",
	"cloud-qr-start",
	"cloud-qr-poll",
	"cloud-qr-cancel",
	"context-warn"
]);
/**
* Build the per-request context. `deps` lets tests replace the gateway/state calls.
*/
function context({ config, home, env = process.env, locale = "en", deps = {} } = {}) {
	const normalized = normalizeConfig(config);
	setConfiguredStateDir(normalized.stateDir);
	const raw = config && typeof config === "object" ? config : {};
	for (const key of ["cloudOnly", "cloudEnabled"]) {
		const value = raw[key];
		if (value !== void 0 && value !== null) normalized[key] = value;
	}
	return {
		config: normalized,
		home,
		env,
		locale,
		now: deps.now ?? Date.now,
		warnings: [],
		deps: {
			accountStore: deps.accountStore,
			resolveToken: deps.resolveToken ?? resolveToken,
			checkHealth: deps.checkHealth ?? checkHealth,
			getWallet: deps.getWallet ?? getWallet,
			peekWalletCache: deps.peekWalletCache ?? peekWalletCache,
			recordSnapshot: deps.recordSnapshot ?? recordSnapshot,
			readSnapshotPoints: deps.readSnapshotPoints ?? readSnapshotPoints,
			limiterSnapshot: deps.limiterSnapshot,
			detectAccount: deps.detectAccount,
			poolPolicy: deps.poolPolicy,
			saveContextWarnRatio: deps.saveContextWarnRatio,
			fetchImpl: deps.fetchImpl
		}
	};
}
async function handleSnapshots(o, { days, now }) {
	const result = await o.deps.readSnapshotPoints({
		home: o.home,
		config: o.config,
		env: o.env,
		days,
		now
	});
	return {
		ok: true,
		generatedAt: new Date(now).toISOString(),
		...cacheStamp(now, now, 0),
		days,
		source: result.source,
		note: "daily quota snapshot (not check-in)",
		points: result.points
	};
}
async function handleUsageDays(o, { days, now }) {
	let state;
	try {
		state = readUsage({
			home: o.home,
			config: o.config,
			env: o.env
		});
	} catch {
		state = emptyUsageState();
	}
	const summary = summarizeUsage(state, {
		days,
		now,
		quotaLowPct: o.config.quotaLowPct
	});
	const items = summary.days.map((row) => ({
		date: row.date,
		input: row.input,
		output: row.output,
		cached: row.cached,
		total: row.total,
		source: row.source,
		byAgentTag: row.byAgentTag
	}));
	return {
		ok: true,
		generatedAt: new Date(now).toISOString(),
		...cacheStamp(now, now, 0),
		days,
		source: summary.source,
		total: summary.last7,
		window: summary.window,
		items
	};
}
/**
* The self-description route (T38). PURELY STATIC: it reads no `deps`, no config, no disk
* and never opens a socket, so it still answers 200 when Marvis is not installed, the
* state directory is missing, or every injected dependency is a landmine. That is the whole
* point — "is this plugin alive at all?" must be answerable from the browser alone.
*/
function routesPayload() {
	const nowMs = Date.now();
	return {
		ok: true,
		prefix: WEB_ROUTE_PREFIX,
		routes: ROUTE_PATHS.map((spec) => ({
			path: spec.path,
			kind: spec.kind,
			methods: [...spec.methods]
		})),
		...cacheStamp(nowMs, nowMs, 0)
	};
}
/**
* `?limit=` (1..200), `?offset=` (skip that many matching rows) and repeated `?kind=`.
*
* The filter is applied before the limit, so `?kind=switch&limit=20` is the newest twenty
* switches rather than "of the newest twenty, the ones that happen to be switches" — the
* difference is the whole reason the filter exists. Unknown kinds are not an error: a stale
* bookmark must answer an empty list, not a 400.
*/
function activityPayload(o, url, now) {
	const raw = Number(url.searchParams.get("limit"));
	const limit = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 200) : 50;
	const rawOffset = Number(url.searchParams.get("offset"));
	const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
	const kinds = url.searchParams.getAll("kind").map((value) => sanitizeParam(value)).filter((value, index, all) => value && all.indexOf(value) === index);
	const log = readActivity(o.home, {
		env: o.env,
		limit,
		offset,
		kinds
	});
	return {
		ok: log.ok,
		total: log.total,
		matched: log.matched,
		offset: log.offset,
		limit: log.limit,
		next: log.next,
		kinds: log.kinds,
		items: log.items,
		...cacheStamp(now, now, 0)
	};
}
function sendFailure(o, res, err) {
	if (err instanceof MarvisError) {
		const message = safeMessage(err.localized(o.locale));
		return sendJson(res, err.code === CODES.CONFIG ? 400 : 200, failure(err.code, message));
	}
	return sendJson(res, 500, failure(CODES.INTERNAL, safeMessage(err)));
}
/**
* Loopback first, then method: the shared-context iron rule (a remote peer must never learn
* whether its method was acceptable). Every route, including the 404 catch-all, comes here.
*
* @returns {boolean} true when the request may proceed
*/
function guard(req, res, spec) {
	const allowed = spec.methods.join(", ");
	if (!isLoopback(req)) {
		sendJson(res, 403, failure(TRANSPORT_CODES.FORBIDDEN, "Requests must come from loopback."), { Allow: allowed });
		return false;
	}
	const method = String(req?.method ?? "GET").toUpperCase();
	if (!spec.methods.includes(method)) {
		sendJson(res, 405, failure(TRANSPORT_CODES.METHOD_NOT_ALLOWED, `This route only accepts ${allowed}.`), { Allow: allowed });
		return false;
	}
	return true;
}
/**
* Legacy action payloads come from `web-routes-actions.js` (owned elsewhere) with
* `error: '<CODE>'` as a bare string. Until that file switches to `errorObject`, this shim
* rewrites the emitted body so the envelope promised at the top of this file holds for ALL
* routes (T32). It only ever touches a failing body that is still string-shaped, and it
* keeps the top-level `message` for the settings client (`lib/client.js` renders it).
*
* @param o @param res @param spec.methods[0]
*/
function withEnvelopeShim(o, res, spec) {
	const emit = res.end;
	if (typeof emit !== "function") return;
	const method = spec.methods[0];
	res.end = function readEnvelope(body) {
		let next = body;
		try {
			if (typeof body === "string" && body.includes("\"ok\":false")) {
				const payload = JSON.parse(body);
				if (payload && typeof payload === "object" && payload.ok === false && !(payload.error && typeof payload.error === "object")) {
					const legacy = String(payload.error ?? "");
					const code = LEGACY_TRANSPORT[legacy] ?? (legacy || CODES.INTERNAL);
					const message = typeof payload.message === "string" && payload.message ? payload.message : defaultMessage(code, method, o.locale);
					next = `${JSON.stringify({
						...payload,
						error: errorObject(code, message)
					})}\n`;
				}
			}
		} catch {
			next = body;
		}
		return emit.call(this, next);
	};
}
const LEGACY_TRANSPORT = Object.freeze({
	forbidden: TRANSPORT_CODES.FORBIDDEN,
	method_not_allowed: TRANSPORT_CODES.METHOD_NOT_ALLOWED,
	unknown_action: TRANSPORT_CODES.UNKNOWN_ACTION,
	internal: CODES.INTERNAL
});
function defaultMessage(code, method, locale) {
	if (code === TRANSPORT_CODES.FORBIDDEN) return "Requests must come from loopback.";
	if (code === TRANSPORT_CODES.METHOD_NOT_ALLOWED) return `This route only accepts ${method}.`;
	if (code === TRANSPORT_CODES.UNKNOWN_ACTION) return "Unknown action.";
	if (code === TRANSPORT_CODES.NOT_FOUND) return "Unknown /marvis route.";
	return messageFor(code, locale);
}
function readEndpoint(o, spec) {
	return async function handleRead(req, res) {
		if (!guard(req, res, spec)) return;
		try {
			const url = new URL(String(req?.url ?? spec.path), "http://127.0.0.1");
			const days = parseDays(url);
			const now = o.now();
			let payload;
			if (spec.id === "summary") payload = await handleSummary(o, url, {
				days,
				now
			});
			else if (spec.id === "snapshots") payload = await handleSnapshots(o, {
				days,
				now
			});
			else if (spec.id === "usage-days") payload = await handleUsageDays(o, {
				days,
				now
			});
			else if (spec.id === "models") payload = {
				...modelsPayload(o),
				...cacheStamp(now, now, 0)
			};
			else if (spec.id === "capabilities") payload = {
				...capabilitiesPayload(o),
				...cacheStamp(now, now, 0)
			};
			else if (spec.id === "diagnostics") payload = {
				...await diagnosticsPayload(o),
				...cacheStamp(now, now, 0)
			};
			else if (spec.id === "activity") payload = activityPayload(o, url, now);
			else if (spec.id === "pool") payload = {
				...poolPayload(o, now),
				...cacheStamp(now, now, 0)
			};
			else if (spec.id === "cloud-accounts") payload = cloudAccountsPayload(cloudContext(o));
			else if (spec.id === "cloud-wallets") {
				const force = url.searchParams.get("force") === "1";
				payload = {
					...await cloudWalletOnce("all", () => cloudWalletReport({
						...cloudContext(o),
						force,
						ttlMs: Number(o.config?.usageRefreshMs)
					})),
					...cacheStamp(now, now, 0)
				};
			} else if (spec.id === "cloud-pool") payload = {
				...cloudPoolPayload(cloudContext(o)),
				...cacheStamp(now, now, 0)
			};
			else if (spec.id === "cloud-authorize") payload = cloudAuthorizePayload(cloudContext(o), url.searchParams.get("type") ?? "QC");
			else payload = routesPayload();
			return sendJson(res, 200, payload);
		} catch (err) {
			return sendFailure(o, res, err);
		}
	};
}
function actionEndpoint(o, spec) {
	return async function handleAction(req, res) {
		if (!guard(req, res, spec)) return;
		withEnvelopeShim(o, res, spec);
		if (spec.id.startsWith("cloud-")) try {
			return sendJson(res, 200, await runCloudAction(spec.id, req, cloudContext(o)));
		} catch (err) {
			return sendFailure(o, res, err);
		}
		return runAction(o, spec.id, req, res);
	};
}
/**
* JSON 404 for the rest of `/marvis`. Registered as a `prefix` route so the namespace owns
* its own misses; the host's SPA fallback answers every other unknown path (T33).
*/
function notFoundEndpoint() {
	return function handleMissing(req, res) {
		if (!isLoopback(req)) return sendJson(res, 403, failure(TRANSPORT_CODES.FORBIDDEN, "Requests must come from loopback."));
		return sendJson(res, 404, failure(TRANSPORT_CODES.NOT_FOUND, "Unknown /marvis route."));
	};
}
/**
* Everything a cloud route needs, and nothing else: no gateway, no account pool. The
* injected `fetchImpl` lets tests drive the login exchange without the network.
*/
function cloudContext(o) {
	return {
		home: o.home,
		env: o.env,
		now: o.now,
		fetchImpl: o.deps.fetchImpl
	};
}
function createWebRoutes(options = {}) {
	const routes = ROUTE_PATHS.map((spec) => ({
		kind: spec.kind,
		path: spec.path,
		handler: (req, res) => {
			const o = context(options);
			return (ACTION_IDS.has(spec.id) ? actionEndpoint(o, spec) : readEndpoint(o, spec))(req, res);
		}
	}));
	routes.push({
		kind: "prefix",
		path: WEB_ROUTE_PREFIX,
		handler: notFoundEndpoint()
	});
	return routes;
}
/**
* Register the routes on a `webServer` service and return one combined disposer.
* A duplicate `exact` path makes the server throw; already-registered routes from THIS
* call are rolled back and the error is rethrown (PLAN `:382`).
*/
function registerWebRoutes(webCtx, options = {}) {
	const webServer = webCtx?.webServer;
	if (!webServer || typeof webServer.register !== "function") throw new MarvisError(CODES.CONFIG, { detail: "webServer service is not available" });
	const disposers = [];
	try {
		for (const route of createWebRoutes(options)) disposers.push(webServer.register(route));
	} catch (err) {
		while (disposers.length) {
			const dispose = disposers.pop();
			try {
				if (typeof dispose === "function") dispose();
				else if (typeof dispose?.dispose === "function") dispose.dispose();
			} catch {}
		}
		throw err;
	}
	return () => {
		while (disposers.length) {
			const dispose = disposers.pop();
			try {
				if (typeof dispose === "function") dispose();
				else if (typeof dispose?.dispose === "function") dispose.dispose();
			} catch {}
		}
	};
}
//#endregion
export { ROUTE_PATHS, WEB_ROUTE_PREFIX, createWebRoutes, registerWebRoutes, resetSummaryInflight };
