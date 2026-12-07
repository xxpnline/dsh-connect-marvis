import { CODES, MarvisError } from "./errors.js";
import { AccountStore } from "./accounts.js";
import { checkHealth } from "./gateway.js";
import { getWallet } from "./wallet.js";
import { policyPath, readPolicy } from "./pool.js";
import { detectMachineAccount } from "./account-detect.js";
import { isLoopback, sendJson } from "./web-routes-util.js";
import { ACTION_HANDLERS, failure, maskAccount } from "./account-actions.js";
//#region src/web-routes-actions.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Mutating `/marvis` actions for the settings console.
*
* This module is the HTTP shell: who may call (loopback), with which verb (POST), with what
* shape of body (capped, defensively parsed), and with which status code. What each action
* *does* lives in `account-actions.js` since v1.7.0 — the fifteen-branch switch had reached
* 405 lines in a file capped at 500, so every new action was competing for room with the
* dispatch table. The split is by responsibility, not by endpoint: the status policy below
* stays here so it is applied in exactly one place.
*
* Two rules are inherited from the read routes and are not negotiable:
*
*   1. **Loopback only** — `isLoopback(req)` runs before every action. A non-loopback peer
*      gets 403 and the action never touches the store.
*   2. **No credential echo** — every account projection goes through `maskAccount()`, and
*      error text goes through `safeMessage()` plus the canonical code table. A token never
*      leaves this module in plaintext, on success or failure.
*
* POST bodies are read with a hard size cap and parsed defensively: a malformed body is a
* 400, never a 500.
*
* ── HTTP status policy (locked by T33/T34/T39/T40) ──────────────────────────────────
*  200  success, AND domain failures (AUTH / NO_ACCOUNT / AGENT_NOT_READY / QUOTA / ...).
*  400  the request shape is wrong (missing `ref`, bad JSON) → CODES.CONFIG.
*  403  the peer is not loopback (checked before anything else, including the method).
*  404  an unknown action id.
*  405  wrong method: actions are POST-only.
*  500  ONLY for a non-MarvisError exception (unexpected bug).
*/
/**
* Kept as a re-export so `web-routes-actions` stays the single import surface for the route
* module and its tests. The implementation moved to `account-detect.js` in v1.6.0.
*/
/** 256 KiB is far more than any of our bodies need; a bigger one is a bug, not a use case. */
const MAX_BODY = 256 * 1024;
/** @param req */
function readBody(req) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		let settled = false;
		const fail = (error) => {
			if (settled) return;
			settled = true;
			reject(error);
		};
		req.on("data", (chunk) => {
			if (settled) return;
			size += chunk.length;
			if (size > MAX_BODY) {
				fail(new MarvisError(CODES.CONFIG, { detail: "body too large" }));
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (settled) return;
			settled = true;
			const text = Buffer.concat(chunks).toString("utf8").trim();
			if (!text) return resolve({});
			try {
				const parsed = JSON.parse(text);
				resolve(parsed && typeof parsed === "object" ? parsed : {});
			} catch {
				reject(new MarvisError(CODES.CONFIG, { detail: "body is not valid JSON" }));
			}
		});
		req.on("error", fail);
	});
}
/**
* @param o context built by the route module
* @param action
* @param req
* @param res
*/
async function runAction(o, action, req, res) {
	try {
		if (!isLoopback(req)) return sendJson(res, 403, {
			ok: false,
			error: "forbidden"
		});
		if (String(req?.method ?? "GET").toUpperCase() !== "POST") return sendJson(res, 405, {
			ok: false,
			error: "method_not_allowed"
		}, { Allow: "POST" });
		const handler = ACTION_HANDLERS[action];
		if (!handler) return sendJson(res, 404, {
			ok: false,
			error: "unknown_action",
			action
		});
		return sendJson(res, 200, await handler({
			action,
			o,
			body: await readBody(req),
			store: o.deps.accountStore ?? new AccountStore({ home: o.home }, { env: o.env }),
			probeHealth: o.deps.checkHealth ?? checkHealth,
			probeWallet: o.deps.getWallet ?? getWallet
		}));
	} catch (err) {
		const payload = failure(err, o.locale);
		if (err instanceof MarvisError && err.code !== CODES.CONFIG) return sendJson(res, 200, {
			...payload,
			action
		});
		return sendJson(res, err instanceof MarvisError ? 400 : 500, {
			...payload,
			action
		});
	}
}
/** The namespace prefix; `web-routes.ts` re-exports it for its consumers. */
const WEB_ROUTE_PREFIX = "/marvis";
/** Exported for the route table: one exact path, one action id. */
const ACTION_PATHS = Object.freeze({
	accountUse: "/marvis/account-use",
	accountRemove: "/marvis/account-remove",
	accountTest: "/marvis/account-test",
	accountRefresh: "/marvis/account-refresh",
	accountsTestBatch: "/marvis/accounts-test-batch",
	accountsExport: "/marvis/accounts-export",
	accountsImport: "/marvis/accounts-import",
	accountsRedetect: "/marvis/accounts-redetect",
	poolPolicy: "/marvis/pool-policy",
	contextWarn: "/marvis/context-warn",
	contextRescue: "/marvis/context-rescue",
	cloudImport: "/marvis/cloud-import",
	cloudSelect: "/marvis/cloud-select",
	cloudRemove: "/marvis/cloud-remove",
	cloudRename: "/marvis/cloud-rename",
	cloudLogin: "/marvis/cloud-login"
});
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
	}),
	Object.freeze({
		id: "context-rescue",
		path: ACTION_PATHS.contextRescue,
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
	"context-warn",
	"context-rescue"
]);
//#endregion
export { ACTION_IDS, ACTION_PATHS, ROUTE_PATHS, WEB_ROUTE_PREFIX, detectMachineAccount, maskAccount, policyPath, readBody, readPolicy, runAction };
