import { CODES, MarvisError } from "./errors.js";
import { safeMessage } from "./web-routes-util.js";
import { authorizeUrl, credentialsFromAccount, exchangeCallback, importLiveAccount, listAccounts, readCloudAccounts, removeAccount, renameAccount, selectAccount, tailOf, updateAccountTokens, upsertAccount } from "./cloud-accounts.js";
import { checkLogin, refreshToken, shouldRefresh } from "./cloud-refresh.js";
//#region src/web-routes-cloud.ts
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
* Probe every account (or just one) and renew the ones whose lease is running out.
*
* Why renew here rather than on every chat call: renewal is per account, so an account the
* user has not talked to for a month is exactly the one that dies, and it dies silently while
* the vault still shows a future `expiresAt`. Probing from the console is a cheap, explicit
* "keep these logins alive" step that never touches the account currently being used.
*/
async function cloudCheckPayload(context = {}, openid) {
	const state = readCloudAccounts(context);
	const targets = openid ? state.accounts.filter((item) => item.openid === openid) : state.accounts;
	if (openid && targets.length === 0) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
	const nowMs = (context.now ?? Date.now)();
	const nowSeconds = Math.floor(nowMs / 1e3);
	const checked = [];
	for (const record of targets) {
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
		const observed = probe.expiresInSeconds > 0 ? {
			...credentials,
			expiresAt: nowSeconds + probe.expiresInSeconds
		} : credentials;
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
			const renewedExpiry = renewed.expiresInSeconds > 0 ? nowSeconds + renewed.expiresInSeconds : observed.expiresAt;
			updateAccountTokens(record.openid, {
				accessToken: renewed.accessToken || observed.accessToken,
				expiresAt: renewedExpiry,
				savedAt: nowMs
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
	if (id === "cloud-login") {
		const record = await exchangeCallback({
			callback: requireString(body, "callback"),
			loginType: typeof body.loginType === "string" ? body.loginType : "QC",
			state: typeof body.state === "string" ? body.state : "",
			fetchImpl: context.fetchImpl
		});
		const nowMs = (context.now ?? Date.now)();
		const saved = {
			...record,
			savedAt: nowMs
		};
		const state = upsertAccount(saved, context);
		selectAccount(saved.openid, context);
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
export { cloudAccountsPayload, cloudAuthorizePayload, cloudCheckPayload, runCloudAction };
