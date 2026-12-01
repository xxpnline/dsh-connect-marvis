import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { stateDir } from "./state-store.js";
import { decodeNickname } from "./identity.js";
import { readCredentials } from "./cloud-credentials.js";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
//#region src/cloud-accounts.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* The cloud account vault: several Marvis logins kept on disk, one of them active.
*
* Why this exists (v0.8): reading the live cookie jar only ever exposes the account that the
* Marvis desktop client is *currently* signed in as. Switching accounts inside the client
* therefore silently changed who the plugin talked as, and a signed-out account left the
* plugin with nothing. The vault keeps what the user actually logged in with, survives the
* client being closed, and lets the console show who is who.
*
* ── What is stored, and what is not ────────────────────────────────────────────────
* Access and refresh tokens are stored in clear text in `<stateDir>/cloud-accounts.json`
* (`chmod 0600` is attempted and is a no-op on NTFS; the real boundary is the ACL on the
* user's home directory). Nothing here is ever returned over HTTP: `maskAccount()` is the
* only shape the routes publish, and it carries no token material at all.
*
* ── Login is verified by the server, not by the caller ─────────────────────────────
* `exchangeCallback()` accepts the URL the browser landed on and does the token exchange
* itself, with a non-following redirect policy: the credentials of this provider arrive as
* `Set-Cookie` on a 302, so following the redirect would throw them away. A callback that
* carries no usable `code` is rejected before any network call.
*
* The exchange is also picky about the device header: without a non-empty `Ual-Access-Guid`
* the endpoint answers `-109 RC_PARAMS_INVALID` before it even looks at the code (measured
* 2026-11-27), and a code that already reached the endpoint in a browser is spent, which is
* why the QR flow keeps the callback host unreachable and comes here instead.
*/
const CLOUD_ACCOUNTS_FILE = "cloud-accounts.json";
const CLOUD_LOGIN_AUTHORIZE_QQ = "https://graph.qq.com/oauth2.0/authorize";
const CLOUD_LOGIN_AUTHORIZE_WX = "https://open.weixin.qq.com/connect/qrconnect";
const CLOUD_LOGIN_CALLBACK = "https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth";
const QQ_APP_ID = "1903794758";
const WX_APP_ID = "wxb650708317d56f88";
const LOGIN_TYPE_ID = {
	QC: "1",
	WX: "2"
};
function cloudAccountsPath(options = {}) {
	return join(stateDir({
		home: options.home,
		env: options.env
	}), CLOUD_ACCOUNTS_FILE);
}
function str(value) {
	return typeof value === "string" ? value : "";
}
function num(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function normalizeRecord(raw) {
	if (!isRecord(raw)) return null;
	const openid = str(raw.openid);
	const accessToken = str(raw.accessToken);
	if (!openid || !accessToken) return null;
	return {
		openid,
		label: decodeNickname(str(raw.label)) || tailOf(openid),
		loginType: str(raw.loginType) === "WX" ? "WX" : "QC",
		accessToken,
		refreshToken: str(raw.refreshToken),
		guid: str(raw.guid),
		...str(raw.qimei36) ? { qimei36: str(raw.qimei36) } : {},
		expiresAt: num(raw.expiresAt),
		savedAt: num(raw.savedAt)
	};
}
/**
* Read the vault. A missing file is an empty vault (first run); a *damaged* one is an error.
* Silently resetting it would delete tokens the user cannot re-derive without logging in
* again, so this follows the same rule as `usage.json`: unreadable is not empty.
*/
function readCloudAccounts(options = {}) {
	const file = cloudAccountsPath(options);
	if (!existsSync(file)) return {
		version: 1,
		active: null,
		accounts: []
	};
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8"));
	} catch {
		throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${CLOUD_ACCOUNTS_FILE} is not valid JSON` });
	}
	if (!isRecord(parsed)) throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${CLOUD_ACCOUNTS_FILE} root is not an object` });
	const rawAccounts = Array.isArray(parsed.accounts) ? parsed.accounts : isRecord(parsed.accounts) ? Object.values(parsed.accounts) : [];
	const accounts = [];
	for (const raw of rawAccounts) {
		const record = normalizeRecord(raw);
		if (record) accounts.push(record);
	}
	const active = str(parsed.active);
	return {
		version: 1,
		active: accounts.some((a) => a.openid === active) ? active : accounts[0]?.openid ?? null,
		accounts
	};
}
function writeCloudAccounts(state, options = {}) {
	if (!isRecord(state) || !Array.isArray(state.accounts)) throw new MarvisError(CODES.CONFIG, { detail: `${CLOUD_ACCOUNTS_FILE} cannot be written without a state object` });
	const file = cloudAccountsPath(options);
	mkdirSync(dirname(file), { recursive: true });
	const staging = `${file}.tmp-${process.pid}`;
	writeFileSync(staging, `${JSON.stringify(state, null, 2)}\n`, {
		encoding: "utf8",
		mode: 384
	});
	renameSync(staging, file);
	try {
		chmodSync(file, 384);
	} catch {}
	return file;
}
function tailOf(openid) {
	const clean = openid.trim();
	if (clean.length <= 4) return clean;
	return clean.slice(-4);
}
function maskAccount(record, activeOpenid, nowMs = Date.now()) {
	return {
		openid: record.openid,
		label: record.label || tailOf(record.openid),
		tail: tailOf(record.openid),
		loginType: record.loginType,
		expiresAt: record.expiresAt,
		savedAt: record.savedAt,
		expired: record.expiresAt > 0 ? record.expiresAt * 1e3 <= nowMs : false,
		hasRefresh: record.refreshToken.length > 0,
		active: record.openid === activeOpenid
	};
}
function listAccounts(options = {}) {
	const state = readCloudAccounts(options);
	const nowMs = (options.now ?? Date.now)();
	return {
		active: state.active,
		accounts: state.accounts.map((record) => maskAccount(record, state.active, nowMs))
	};
}
/** Insert or replace one account; the first account becomes active. */
function upsertAccount(record, options = {}) {
	const state = readCloudAccounts(options);
	const index = state.accounts.findIndex((item) => item.openid === record.openid);
	if (index >= 0) state.accounts[index] = {
		...state.accounts[index],
		...record
	};
	else state.accounts.push(record);
	if (!state.active) state.active = record.openid;
	writeCloudAccounts(state, options);
	return state;
}
function removeAccount(openid, options = {}) {
	const state = readCloudAccounts(options);
	const before = state.accounts.length;
	state.accounts = state.accounts.filter((item) => item.openid !== openid);
	if (state.accounts.length === before) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
	if (state.active === openid) state.active = state.accounts[0]?.openid ?? null;
	writeCloudAccounts(state, options);
	return state;
}
function selectAccount(openid, options = {}) {
	const state = readCloudAccounts(options);
	if (!state.accounts.some((item) => item.openid === openid)) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
	state.active = openid;
	writeCloudAccounts(state, options);
	return state;
}
function renameAccount(openid, label, options = {}) {
	const clean = label.trim().slice(0, 40);
	if (!clean) throw new MarvisError(CODES.CONFIG, { detail: "a name cannot be empty" });
	const state = readCloudAccounts(options);
	const record = state.accounts.find((item) => item.openid === openid);
	if (!record) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
	record.label = clean;
	writeCloudAccounts(state, options);
	return state;
}
/**
* Write a renewed token back to ONE account (v0.9).
*
* Renewal used to update an in-memory copy only, so the vault kept the expiry it was imported
* with: the console showed an account as expired seconds after it had been renewed, and every
* restart started over from the stale value. Only the fields the endpoint actually returned are
* replaced — the openid is the key and is never rewritten.
*
* Returns the state as written, so a caller can answer with the fresh projection in one shot.
*/
function updateAccountTokens(openid, patch, options = {}) {
	const state = readCloudAccounts(options);
	const record = state.accounts.find((item) => item.openid === openid);
	if (!record) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
	if (typeof patch.accessToken === "string" && patch.accessToken) record.accessToken = patch.accessToken;
	if (typeof patch.refreshToken === "string" && patch.refreshToken) record.refreshToken = patch.refreshToken;
	if (typeof patch.savedAt === "number" && Number.isFinite(patch.savedAt) && patch.savedAt > 0) record.savedAt = Math.floor(patch.savedAt);
	if (typeof patch.expiresAt === "number" && Number.isFinite(patch.expiresAt) && patch.expiresAt > 0) record.expiresAt = Math.floor(patch.expiresAt);
	writeCloudAccounts(state, options);
	return state;
}
/** The account the plugin should talk as, or null when the vault is empty. */
function activeAccount(options = {}) {
	const state = readCloudAccounts(options);
	if (!state.active) return null;
	return state.accounts.find((item) => item.openid === state.active) ?? null;
}
function credentialsFromAccount(record, cookieDb = "") {
	return {
		accessToken: record.accessToken,
		openid: record.openid,
		guid: record.guid,
		qimei36: record.qimei36 || record.guid,
		loginType: record.loginType,
		refreshToken: record.refreshToken,
		expiresAt: record.expiresAt,
		savedAt: record.savedAt,
		nickname: record.label,
		source: "direct",
		cookieDb
	};
}
/**
* Import whatever the desktop client is signed in as right now.
*
* The client keeps the cookie database open while it runs (shared-lock: both a copy and a
* read-only open fail with EBUSY), so this only works while it is closed — the route turns
* that failure into a human sentence instead of a stack trace.
*/
function importLiveAccount(options = {}) {
	const credentials = readCredentials();
	const nowMs = (options.now ?? Date.now)();
	const record = {
		openid: credentials.openid,
		label: decodeNickname(credentials.nickname) || tailOf(credentials.openid),
		loginType: credentials.loginType,
		accessToken: credentials.accessToken,
		refreshToken: credentials.refreshToken,
		guid: credentials.guid,
		...credentials.qimei36 ? { qimei36: credentials.qimei36 } : {},
		expiresAt: credentials.expiresAt,
		savedAt: nowMs
	};
	return maskAccount(record, upsertAccount(record, options).active, nowMs);
}
function authorizeUrl(loginType, state) {
	const callback = `${CLOUD_LOGIN_CALLBACK}?login_type=${loginType === "WX" ? "WX" : "QC"}`;
	if (loginType === "WX") {
		const query = new URLSearchParams({
			appid: WX_APP_ID,
			redirect_uri: callback,
			response_type: "code",
			scope: "snsapi_login",
			state
		});
		return `${CLOUD_LOGIN_AUTHORIZE_WX}?${query.toString()}#wechat_redirect`;
	}
	const query = new URLSearchParams({
		response_type: "code",
		client_id: QQ_APP_ID,
		redirect_uri: callback,
		state,
		scope: "snsapi_login"
	});
	return `${CLOUD_LOGIN_AUTHORIZE_QQ}?${query.toString()}`;
}
/** Accept a full callback URL, a bare query string, or a naked code. */
function parseCallback(text) {
	const clean = (text ?? "").trim().replace(/^['"]|['"]$/g, "");
	if (!clean) return {
		code: "",
		state: ""
	};
	if (!clean.includes("code=")) {
		if (clean.includes("://")) return {
			code: "",
			state: ""
		};
		return {
			code: clean,
			state: ""
		};
	}
	const query = clean.includes("?") ? clean.slice(clean.indexOf("?") + 1).split("#")[0] : clean.split("#")[0];
	const params = new URLSearchParams(query);
	return {
		code: params.get("code") ?? "",
		state: params.get("state") ?? ""
	};
}
function credentialsFromSetCookie(headers, loginType, fallbackGuid = "") {
	const jar = {};
	const raw = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
	for (const line of raw) {
		const first = line.split(";", 1)[0] ?? "";
		const at = first.indexOf("=");
		if (at > 0) jar[first.slice(0, at).trim()] = first.slice(at + 1).trim();
	}
	const accessToken = jar.accesstoken ?? "";
	const openid = jar.openid ?? "";
	if (!accessToken || !openid) return null;
	const expiresIn = Number(jar.expires_in ?? 0);
	return {
		openid,
		label: tailOf(openid),
		loginType: jar.logintype === "2" ? "WX" : loginType === "WX" ? "WX" : "QC",
		accessToken,
		refreshToken: jar.refreshtoken ?? "",
		guid: jar.guid || fallbackGuid,
		expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Math.floor(Date.now() / 1e3) + expiresIn : 0,
		savedAt: Date.now()
	};
}
/**
* Some deployments answer the exchange with the credentials in the body rather than in a
* cookie jar (`{"user_info":{…}}`). Accept that shape too — the endpoint is the same one the
* reference proxy talks to, and it has been seen both ways.
*/
function credentialsFromBody(body, loginType, guid) {
	if (!isRecord(body)) return null;
	const container = body.user_info ?? body.userInfo;
	if (!isRecord(container)) return null;
	const pick = (...keys) => {
		for (const key of keys) {
			const value = container[key];
			if (typeof value === "string" && value.trim()) return value.trim();
		}
		return "";
	};
	const accessToken = pick("access_token", "accessToken");
	const openid = pick("openid", "openId", "open_id");
	if (!accessToken || !openid) return null;
	const expiresIn = Number(container.expires_in ?? container.expiresIn ?? 0);
	return {
		openid,
		label: tailOf(openid),
		loginType: loginType === "WX" ? "WX" : "QC",
		accessToken,
		refreshToken: pick("refresh_token", "refreshToken"),
		guid: pick("guid") || guid,
		expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Math.floor(Date.now() / 1e3) + expiresIn : 0,
		savedAt: Date.now()
	};
}
/**
* Exchange the callback for credentials. `redirect: 'manual'` is mandatory: the tokens come
* back as `Set-Cookie` on a 302, and a followed redirect discards them.
*
* `guid` is the device id the exchange is filed under. The endpoint rejects the call with
* `-109 RC_PARAMS_INVALID` when the header is missing, before it looks at the code at all
* (measured 2026-11-27), so a value is always sent; callers that started the round pass the
* guid they generated, everyone else gets a fresh one.
*/
async function exchangeCallback(input) {
	const parsed = parseCallback(input.callback);
	if (!parsed.code) throw new MarvisError(CODES.CONFIG, { detail: "the callback has no code in it" });
	const loginType = (input.loginType ?? "QC") === "WX" ? "WX" : "QC";
	const query = new URLSearchParams({
		login_type: loginType,
		code: parsed.code
	});
	const state = parsed.state || input.state || "";
	if (state) query.set("state", state);
	const deviceGuid = (input.guid ?? "").trim() || randomBytes(16).toString("hex");
	const response = await (input.fetchImpl ?? fetch)(`${CLOUD_LOGIN_CALLBACK}?${query.toString()}`, {
		method: "GET",
		redirect: "manual",
		headers: {
			accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
			"user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36",
			"Ual-Access-Guid": deviceGuid
		}
	});
	const record = credentialsFromSetCookie(response.headers, loginType, deviceGuid);
	if (record) return record;
	let detail = `login rejected (HTTP ${response.status})`;
	try {
		const raw = (await response.text()).slice(0, 2e3);
		let body = null;
		try {
			body = JSON.parse(raw);
		} catch {
			body = null;
		}
		const fromBody = credentialsFromBody(body, loginType, deviceGuid);
		if (fromBody) return fromBody;
		const match = /"code"\s*:\s*(-?\d+)/.exec(raw);
		if (match) detail = `login rejected (code ${match[1]})`;
	} catch {}
	throw new MarvisError(CODES.AUTH, { detail });
}
function loginTypeId(loginType) {
	return LOGIN_TYPE_ID[loginType] ?? "1";
}
/** Best-effort cleanup for a staging file left behind by a crashed write. */
function discardStaging(options = {}) {
	const staging = `${cloudAccountsPath(options)}.tmp-${process.pid}`;
	try {
		if (existsSync(staging)) rmSync(staging, { force: true });
	} catch {}
}
//#endregion
export { CLOUD_ACCOUNTS_FILE, CLOUD_LOGIN_AUTHORIZE_QQ, CLOUD_LOGIN_AUTHORIZE_WX, CLOUD_LOGIN_CALLBACK, activeAccount, authorizeUrl, cloudAccountsPath, credentialsFromAccount, discardStaging, exchangeCallback, importLiveAccount, listAccounts, loginTypeId, maskAccount, parseCallback, readCloudAccounts, removeAccount, renameAccount, selectAccount, tailOf, updateAccountTokens, upsertAccount, writeCloudAccounts };
