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
	cloudImport: "/marvis/cloud-import",
	cloudSelect: "/marvis/cloud-select",
	cloudRemove: "/marvis/cloud-remove",
	cloudRename: "/marvis/cloud-rename",
	cloudLogin: "/marvis/cloud-login"
});
//#endregion
export { ACTION_PATHS, detectMachineAccount, maskAccount, policyPath, readBody, readPolicy, runAction };
