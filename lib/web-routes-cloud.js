import { CODES, MarvisError } from "./errors.js";
import { policyPath, readPolicy } from "./pool.js";
import { safeMessage } from "./web-routes-util.js";
import { authorizeUrl, credentialsFromAccount, exchangeCallback, importLiveAccount, listAccounts, readCloudAccounts, removeAccount, renameAccount, selectAccount, tailOf, updateAccountTokens, upsertAccount } from "./cloud-accounts.js";
import { checkLogin, refreshToken, renewedExpiry, shouldRefresh } from "./cloud-refresh.js";
import { readCloudPool } from "./cloud-pool.js";
import { closeQrSession, markQrSessionDone, qrSessionGuid, readQrSession, startQrSession } from "./qr-login.js";
//#region src/web-routes-cloud.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* `/marvis/cloud-*` — the cloud account vault over loopback HTTP (v0.8).
*
* Split out of `web-routes.ts` for the same reason the summary handlers were: the file had
* grown past the 500-line structure limit, and these routes share nothing with the gateway
* account pool except the response envelope.
*
* Rules inherited and not negotiable:
*   1. Loopback only — enforced by the caller (`guard`) before this module runs.
*   2. No credential echo — `maskAccount()` is the only projection; a token never leaves.
*   3. A bad request shape is a 400, and a spent login code is a domain failure, not a crash.
*/
const MAX_BODY = 16 * 1024;
function readJsonBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		let settled = false;
		const finish = (error, value) => {
			if (settled) return;
			settled = true;
			if (error) reject(error);
			else resolve(value ?? {});
		};
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > MAX_BODY) {
				finish(new MarvisError(CODES.CONFIG, { detail: "request body is too large" }));
				return;
			}
			chunks.push(chunk);
		});
		req.on("error", (error) => finish(new MarvisError(CODES.CONFIG, { detail: safeMessage(error) })));
		req.on("end", () => {
			const raw = Buffer.concat(chunks).toString("utf8").trim();
			if (!raw) {
				finish(null, {});
				return;
			}
			try {
				const parsed = JSON.parse(raw);
				if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
					finish(new MarvisError(CODES.CONFIG, { detail: "the body must be a JSON object" }));
					return;
				}
				finish(null, parsed);
			} catch {
				finish(new MarvisError(CODES.CONFIG, { detail: "the body is not valid JSON" }));
			}
		});
	});
}
function requireString(body, key) {
	const value = body[key];
	if (typeof value !== "string" || !value.trim()) throw new MarvisError(CODES.CONFIG, { detail: `\`${key}\` is required` });
	return value.trim();
}
/**
* The bench table, shaped for the console's "paused" badge.
*
* Deliberately boring: only the accounts that are actually out of rotation right now, with the
* instant they come back. The full table also stores the provider code that caused each bench,
* but the row already shows the account's login type and expiry, and a third badge would be
* noise. The code is visible in the activity log's `switch` rows.
*/
/**
* One wallet sweep per scope at a time. Returns the shared promise while one is in flight.
*
* Deliberately does NOT cache the finished report: `?force=1` means "ask again", and answering
* a request with a result computed before it arrived is the bug this replaces.
*/
function cloudWalletOnce(key, run) {
	const existing = walletInflight.get(key);
	if (existing) return existing;
	const task = run().finally(() => {
		if (walletInflight.get(key) === task) walletInflight.delete(key);
	});
	walletInflight.set(key, task);
	return task;
}
function cloudPoolPayload(context = {}) {
	const now = Date.now();
	const pool = readCloudPool({
		home: context.home,
		env: context.env,
		now: () => now
	});
	const { file, ...policy } = readPolicy({
		home: context.home,
		env: context.env
	});
	const fallback = policyPath(context.home, context.env);
	return {
		ok: true,
		checkedAt: now,
		benched: Object.entries(pool.benched).map(([openid, bench]) => ({
			openid,
			until: bench.until,
			reason: bench.reason
		})),
		policy,
		policyFile: String(typeof file === "string" && file ? file : fallback).split(/[\\/]/).pop() || "pool-policy.json"
	};
}
function cloudAccountsPayload(context = {}) {
	const { active, accounts } = listAccounts(context);
	return {
		ok: true,
		active,
		accounts,
		count: accounts.length,
		/** Where an imported account comes from; the client renders it verbatim. */
		loginHint: "close the Marvis client before importing: it keeps the cookie database open"
	};
}
function cloudAuthorizePayload(context = {}, loginType = "QC") {
	const random = context.random ?? Math.random;
	const state = `${Date.now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`;
	const type = loginType === "WX" ? "WX" : "QC";
	return {
		ok: true,
		loginType: type,
		state,
		url: authorizeUrl(type, state)
	};
}
/**
* Open the in-console sign-in round: a headless browser paints the vendor's QR, and once the
* phone approves we come back with the callback address instead of asking the user to paste it.
*
* The browser is a heavy, failure-prone dependency, so every failure is a `reason` on the
* returned view rather than a thrown error — the console keeps the paste path next to it.
*/
/**
* The reason the console prints under a failed round. `safeMessage()` keeps a 200-character
* budget, and the shipped text for a coded error is already longer than that, so the one part
* that says what actually went wrong (the detail) would be cut off. Quote the detail first.
*/
function reasonText(err) {
	if (err instanceof MarvisError && err.detail) return `${err.code}: ${safeMessage(err.detail)}`;
	return safeMessage(err);
}
async function cloudQrStartPayload(context = {}, loginType) {
	if (loginType !== "QC" && loginType !== "WX") return {
		ok: true,
		session: {
			id: "",
			loginType: "QC",
			phase: "failed",
			qr: "",
			callback: "",
			reason: "loginType must be QC or WX",
			remainingMs: 0
		}
	};
	const type = loginType;
	try {
		return {
			ok: true,
			session: await startQrSession(type, context.qr ?? {})
		};
	} catch (err) {
		return {
			ok: true,
			session: {
				id: "",
				loginType: type,
				phase: "failed",
				qr: "",
				callback: "",
				reason: reasonText(err),
				remainingMs: 0
			}
		};
	}
}
/** Poll one round; `id` is required because a stale tab must not read someone else's round. */
function cloudQrPollPayload(id) {
	return {
		ok: true,
		session: readQrSession(id)
	};
}
/**
* Probe every account (or just one) and renew the ones whose lease is running out.
*
* Why renew here rather than on every chat call: renewal is per account, so an account the
* user has not talked to for a month is exactly the one that dies, and it dies silently while
* the vault still shows a future `expiresAt`. Probing from the console is a cheap, explicit
* "keep these logins alive" step that never touches the account currently being used.
*/
/**
* Minimum gap between two accounts in one "check login status" sweep (v1.24.6).
*
* The button is a user action and its natural implementation — walk the vault, probe each account,
* renew the ones inside the window — is up to sixteen exchanges back to back for eight accounts.
* That is the same density shape the risk classifier reacts to, fired on purpose, right before the
* user asks a real question. One and a half seconds between accounts keeps a full sweep under
* fifteen seconds (a click the user will tolerate) while never looking like machine traffic.
*/
const CLOUD_CHECK_SPACING_MS = 1500;
/**
* Concurrent wallet sweeps are the same sweep, not two (v1.24.16).
*
* `?force=1` deliberately bypasses the 60s cache so the panel's refresh button shows a number
* that is actually new. It does not follow that a second click should start a second walk of the
* vault: the first one is already in flight, and both open `WALLET_CONCURRENCY` sockets against
* the same endpoint from the same machine. The panel also polls, so a double-click on a slow
* link routinely produced two overlapping sweeps.
*
* Keyed by scope for the same reason as `runCloudCheck`: a future per-account wallet read asks a
* different question and must not be answered with a whole-vault result.
*/
const walletInflight = /* @__PURE__ */ new Map();
/** Test seam: forget in-flight sweeps between cases. */
function resetCloudWalletInflight() {
	walletInflight.clear();
}
/**
* In-flight sweeps, keyed by scope (v1.24.12).
*
* R14 spaced the probes inside one sweep; nothing stopped two sweeps from running at once. The
* button is not disabled while its request is open, and the route accepts any number of POSTs,
* so an impatient second click interleaved a second eight-account pass. Each pass spaces its own
* counter, so the endpoint saw roughly double the density the gate was tuned for — on the same
* host whose request density is what the risk layer counts.
*
* Same shape as the wallet single-flight in `web-routes-summary.ts`: concurrent calls with the
* same key await one promise, and the entry is dropped as soon as it settles. A finished sweep is
* never reused, because the button's question is "is it alive right now".
*/
const checkInflight = /* @__PURE__ */ new Map();
/** Test-only handle so one suite's leftovers cannot answer another's call. */
function resetCloudCheckInflight() {
	checkInflight.clear();
}
async function cloudCheckPayload(context = {}, openid) {
	const key = openid ? `one:${openid}` : "all";
	const pending = checkInflight.get(key);
	if (pending !== void 0) return pending;
	const task = runCloudCheck(context, openid).finally(() => {
		if (checkInflight.get(key) === task) checkInflight.delete(key);
	});
	checkInflight.set(key, task);
	return task;
}
async function runCloudCheck(context = {}, openid) {
	const state = readCloudAccounts(context);
	const targets = openid ? state.accounts.filter((item) => item.openid === openid) : state.accounts;
	if (openid && targets.length === 0) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
	const nowMs = (context.now ?? Date.now)();
	const nowSeconds = Math.floor(nowMs / 1e3);
	const checked = [];
	const spacingMs = Math.max(0, context.checkSpacingMs ?? 1500);
	const sleep = context.sleep ?? ((ms) => new Promise((resolve) => {
		setTimeout(resolve, ms);
	}));
	let probed = 0;
	for (const record of targets) {
		if (probed > 0 && spacingMs > 0) await sleep(spacingMs);
		probed += 1;
		const base = {
			openid: record.openid,
			tail: tailOf(record.openid)
		};
		const credentials = credentialsFromAccount(record);
		let probe;
		try {
			probe = await checkLogin(credentials, { fetchImpl: context.fetchImpl });
		} catch (err) {
			checked.push({
				...base,
				state: "unknown",
				expiresInSeconds: 0,
				reason: safeMessage(err)
			});
			continue;
		}
		if (!probe.ok) {
			checked.push({
				...base,
				state: "expired",
				expiresInSeconds: 0,
				reason: probe.reason
			});
			continue;
		}
		const observed = credentials;
		if (!shouldRefresh(observed, nowSeconds)) {
			checked.push({
				...base,
				state: "live",
				expiresInSeconds: probe.expiresInSeconds,
				reason: ""
			});
			continue;
		}
		try {
			const renewed = await refreshToken(observed, { fetchImpl: context.fetchImpl });
			const renewedExpiry$1 = renewedExpiry(observed.expiresAt, renewed.expiresInSeconds, nowMs);
			const leaseStart = renewedExpiry$1 > observed.expiresAt ? nowMs : observed.savedAt;
			updateAccountTokens(record.openid, {
				accessToken: renewed.accessToken || observed.accessToken,
				expiresAt: renewedExpiry$1,
				savedAt: leaseStart
			}, context);
			checked.push({
				...base,
				state: "renewed",
				expiresInSeconds: renewed.expiresInSeconds > 0 ? renewed.expiresInSeconds : probe.expiresInSeconds,
				reason: ""
			});
		} catch (err) {
			checked.push({
				...base,
				state: "live",
				expiresInSeconds: probe.expiresInSeconds,
				reason: `renewal failed: ${safeMessage(err)}`
			});
		}
	}
	return {
		ok: true,
		checked
	};
}
/**
* One POST action. Returns the payload the route envelope will send; throws `MarvisError`
* for anything the user can fix (unknown account, spent code, empty name).
*/
async function runCloudAction(id, req, context = {}) {
	const body = id === "cloud-import" ? {} : await readJsonBody(req);
	if (id === "cloud-import") return {
		imported: importLiveAccount(context),
		...cloudAccountsPayload(context)
	};
	if (id === "cloud-check") return {
		...await cloudCheckPayload(context, typeof body.openid === "string" && body.openid.trim() ? body.openid.trim() : void 0),
		...cloudAccountsPayload(context)
	};
	if (id === "cloud-select") {
		selectAccount(requireString(body, "openid"), context);
		return cloudAccountsPayload(context);
	}
	if (id === "cloud-remove") {
		removeAccount(requireString(body, "openid"), context);
		return cloudAccountsPayload(context);
	}
	if (id === "cloud-rename") {
		renameAccount(requireString(body, "openid"), requireString(body, "label"), context);
		return cloudAccountsPayload(context);
	}
	if (id === "cloud-qr-start") return await cloudQrStartPayload(context, typeof body.loginType === "string" ? body.loginType : "QC");
	if (id === "cloud-qr-poll") return cloudQrPollPayload(requireString(body, "sessionId"));
	if (id === "cloud-qr-cancel") {
		closeQrSession(requireString(body, "sessionId"));
		return {
			ok: true,
			cancelled: true
		};
	}
	if (id === "cloud-login") {
		const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
		const session = sessionId ? readQrSession(sessionId) : null;
		const callback = typeof body.callback === "string" && body.callback.trim() ? body.callback.trim() : session?.callback ?? "";
		if (!callback) throw new MarvisError(CODES.CONFIG, { detail: "`callback` is required" });
		const record = await exchangeCallback({
			callback,
			loginType: typeof body.loginType === "string" ? body.loginType : session?.loginType ?? "QC",
			state: typeof body.state === "string" ? body.state : "",
			guid: sessionId ? qrSessionGuid(sessionId) : typeof body.guid === "string" ? body.guid : "",
			fetchImpl: context.fetchImpl
		});
		const nowMs = (context.now ?? Date.now)();
		const saved = {
			...record,
			savedAt: nowMs
		};
		const state = upsertAccount(saved, context);
		selectAccount(saved.openid, context);
		if (sessionId) markQrSessionDone(sessionId);
		return {
			...cloudAccountsPayload(context),
			active: state.active,
			account: listAccounts({
				...context,
				now: () => nowMs
			}).accounts.find((item) => item.openid === saved.openid) ?? null
		};
	}
	throw new MarvisError(CODES.CONFIG, { detail: `unknown cloud action: ${id}` });
}
//#endregion
export { CLOUD_CHECK_SPACING_MS, cloudAccountsPayload, cloudAuthorizePayload, cloudCheckPayload, cloudPoolPayload, cloudQrPollPayload, cloudQrStartPayload, cloudWalletOnce, resetCloudCheckInflight, resetCloudWalletInflight, runCloudAction };
