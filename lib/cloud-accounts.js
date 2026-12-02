import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { stateDir } from "./state-store.js";
import { decodeNickname } from "./identity.js";
import { defaultCookieDb, readCredentials } from "./cloud-credentials.js";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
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
/**
* Strip the characters that cannot survive a trip through an HTTP header.
*
* Every value here ends up in one: `openid`, `accessToken`, `refreshToken` and `guid` are all
* header values on the cloud request. undici silently drops a bare \`\n\`, but a \`\r\` or a
* \`\r\n\` pair makes `Headers.append` throw `invalid header value` — a TypeError, which
* `toFailure` folds into `MARVIS_INTERNAL`. That code is deliberately not retryable and not
* switchable, so one malformed record poisons that account with an error that cannot name it,
* cannot be retried and cannot be routed around, while the console lists it as healthy.
*
* Cleaning is the right answer rather than rejecting the record: the realistic way to get here
* is a token pasted or read out of a file with its line ending still attached, and the token
* without it is usually the correct one. A value that is nothing BUT whitespace stops being a
* credential, which is what makes the caller drop the record.
*/
function headerSafe(value) {
	return String(value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, "").trim();
}
function normalizeRecord(raw) {
	if (!isRecord(raw)) return null;
	const openid = headerSafe(raw.openid);
	const accessToken = headerSafe(raw.accessToken);
	if (!openid || !accessToken) return null;
	return {
		openid,
		label: decodeNickname(str(raw.label)) || tailOf(openid),
		loginType: str(raw.loginType) === "WX" ? "WX" : "QC",
		accessToken,
		refreshToken: headerSafe(raw.refreshToken),
		guid: headerSafe(raw.guid),
		...headerSafe(raw.qimei36) ? { qimei36: headerSafe(raw.qimei36) } : {},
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
	const staging = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
	try {
		writeFileSync(staging, `${JSON.stringify(state, null, 2)}\n`, {
			encoding: "utf8",
			mode: 384
		});
		renameSync(staging, file);
	} catch (err) {
		try {
			rmSync(staging, { force: true });
		} catch {}
		throw err;
	}
	try {
		chmodSync(file, 384);
	} catch {}
	return file;
}
/** How long a vault mutation waits for another writer before giving up. */
const VAULT_LOCK_TIMEOUT_MS = 4e3;
/** Poll interval while waiting for the vault lock. */
const VAULT_LOCK_POLL_MS = 15;
function vaultSleepSync(ms) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
/**
* Serialise one vault mutation across processes.
*
* The vault is the only state file holding live credentials, and the first attempt at fixing the
* lost-update bug used compare-and-retry on a content hash — which is not a lock. Two processes
* can both read, both compare cleanly, and both rename; the test kept losing one account between
* one and three runs in five. The failure mode is silent (one fewer account next launch), so it
* has to be excluded structurally rather than made unlikely.
*
* `open(path, 'wx')` is the one primitive that is atomic across processes on both NTFS and POSIX.
* A lock whose body names a pid that is provably gone is reclaimed by renaming it aside first, so
* two reclaimers cannot both then create the lock.
*
* This is deliberately sync: every caller is already sync, and making them async would ripple
* `await` through the route layer for a file that is written a few times per minute.
*/
function withVaultLock(file, run) {
	const lockPath = `${file}.lock`;
	const deadline = Date.now() + VAULT_LOCK_TIMEOUT_MS;
	let fd = null;
	for (;;) try {
		fd = openSync(lockPath, "wx", 384);
		break;
	} catch (err) {
		if (!(isRecord(err) && (err.code === "EEXIST" || err.code === "EPERM" || err.code === "EACCES" || err.code === "EBUSY"))) throw err;
		if (err.code === "EEXIST" && reclaimIfStale(lockPath)) continue;
		if (Date.now() > deadline) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
		vaultSleepSync(VAULT_LOCK_POLL_MS);
	}
	try {
		writeSync(fd, JSON.stringify({
			pid: process.pid,
			at: Date.now()
		}));
	} catch {} finally {
		closeSync(fd);
	}
	try {
		return run();
	} finally {
		try {
			rmSync(lockPath, { force: true });
		} catch {}
	}
}
/**
* Remove a lock whose holder is provably gone.
*
* The rename-aside trick matters: if two waiters both decide the lock is stale and both call
* `unlink`, the second one deletes the fresh lock the first just created, and two writers end up
* inside the section. Renaming is atomic, so only one waiter can move that exact file.
*/
/**
* Whether a pid is provably no longer running.
*
* `true` only on ESRCH — the kernel's own answer that no such process exists. Anything else
* (EPERM: exists but is another user's; EINVAL: nonsense pid; an exception) is `undefined`,
* which callers must treat as "still alive". Being wrong towards "alive" costs one wait cycle;
* being wrong the other way costs two writers on the same vault.
*/
function holderIsGone(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return void 0;
	try {
		process.kill(pid, 0);
		return false;
	} catch (err) {
		if (isRecord(err) && err.code === "ESRCH") return true;
		return;
	}
}
/**
* Take a lock away from a process that is demonstrably no longer there.
*
* v1.24.30 (R42): liveness is the proof, and age is no longer a precondition.
*
* R34 required both, on the theory that age protects against a fresh lock whose pid was reused by
* a foreign process. That is backwards: a reused pid answers "alive", which keeps the lock, while
* ESRCH can only be produced by an absent process. What the age test actually did was postpone
* recovery by VAULT_LOCK_STALE_MS after a kill — 20 s, longer than the 4 s a writer is willing to
* wait — so every vault write in the surviving process failed for those twenty seconds, and the
* renewal that had just succeeded was dropped by `#persistRenewal`'s deliberate swallow.
*
* An unreadable or pid-less lock is still never reclaimed: it cannot be proven abandoned, and the
* cost of guessing is silent corruption of the file that holds every token.
*/
function reclaimIfStale(lockPath) {
	let pid;
	try {
		const parsed = JSON.parse(readFileSync(lockPath, "utf8"));
		if (isRecord(parsed) && typeof parsed.pid === "number") pid = parsed.pid;
	} catch (err) {
		if (isRecord(err) && (err.code === "ENOENT" || err.code === "ENOTDIR")) return true;
	}
	if (pid === void 0 || pid === process.pid || holderIsGone(pid) !== true) return false;
	const aside = `${lockPath}.stale-${randomBytes(4).toString("hex")}`;
	try {
		renameSync(lockPath, aside);
		rmSync(aside, { force: true });
		return true;
	} catch {
		return false;
	}
}
/**
* Read-modify-write the vault under the cross-process lock.
*
* Every mutator routes through here. A missing lock file is created; a lock left by a killed
* process is reclaimed once it is stale; a lock held by a live writer is waited out for up to
* VAULT_LOCK_TIMEOUT_MS and then reported as STATE_LOCK_TIMEOUT — the same code the rest of the
* state layer uses, so the console already knows how to phrase it.
*/
function mutateVaultSync(options, mutate) {
	const file = cloudAccountsPath(options);
	mkdirSync(dirname(file), { recursive: true });
	return withVaultLock(file, () => {
		const state = readCloudAccounts(options);
		const result = mutate(state);
		writeCloudAccounts(state, options);
		return result;
	});
}
function tailOf(openid) {
	const clean = openid.trim();
	if (clean.length <= 4) return clean;
	return clean.slice(-4);
}
/**
* Fields where an empty value means "this source does not know", not "the value became empty".
*
* A live cookie is allowed to omit its refresh token (documented in `cloud-credentials.ts`) and
* its expiry. Before this merge, re-importing an account that was already in the vault replaced
* a working refresh token with `''` and a real expiry with `0`. Nothing failed at import time —
* the account simply died at its next access-token expiry, weeks later, with no line in any log
* connecting the death to the import.
*
* This is not a freeze: a *non-empty* value from the capture always wins (R4c).
*/
const VAULT_INHERIT_WHEN_BLANK = Object.freeze([
	"refreshToken",
	"expiresAt",
	"savedAt",
	"guid",
	"qimei36"
]);
/**
* Merge a freshly captured record over the stored one.
*
* Two rules, both learned from real defects:
*   1. a blank string / zero number in the capture inherits the stored value, so a partial
*      capture cannot erase a credential;
*   2. `savedAt` is the lease start that `shouldRefresh` measures the 50% window from, so a
*      capture that does not genuinely carry a new issue time keeps the stored one. Overwriting
*      it on every import re-arms the v0.9 bug where a 60-day lease is treated as fresh.
*/
function mergeAccount(stored, incoming) {
	const merged = {
		...stored,
		...incoming
	};
	for (const field of VAULT_INHERIT_WHEN_BLANK) {
		const next = merged[field];
		if ((next === void 0 || next === "" || next === 0) && stored[field] !== void 0 && stored[field] !== "" && stored[field] !== 0) merged[field] = stored[field];
	}
	return merged;
}
/** Read the vault's permission bits. Never throws, never returns a secret. */
function vaultExposure(options = {}) {
	const file = cloudAccountsPath(options);
	try {
		const stat = statSync(file);
		const mode = (Number(stat.mode) & 511).toString(8).padStart(3, "0");
		const enforced = process.platform !== "win32";
		const wider = enforced && (Number(stat.mode) & 63) !== 0;
		return {
			exists: true,
			mode,
			wider,
			ownerOnly: enforced && !wider,
			enforced,
			note: enforced ? wider ? "wider-than-owner" : "ok" : "unmeasured"
		};
	} catch {
		return {
			exists: false,
			mode: "",
			wider: false,
			ownerOnly: false,
			enforced: process.platform !== "win32",
			note: "unmeasured"
		};
	}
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
	return mutateVaultSync(options, (state) => {
		const index = state.accounts.findIndex((item) => item.openid === record.openid);
		const stored = index >= 0 ? state.accounts[index] : void 0;
		if (stored) state.accounts[index] = mergeAccount(stored, record);
		else state.accounts.push(record);
		if (!state.active) state.active = record.openid;
		return state;
	});
}
function removeAccount(openid, options = {}) {
	return mutateVaultSync(options, (state) => {
		const before = state.accounts.length;
		state.accounts = state.accounts.filter((item) => item.openid !== openid);
		if (state.accounts.length === before) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
		if (state.active === openid) state.active = state.accounts[0]?.openid ?? null;
		return state;
	});
}
function selectAccount(openid, options = {}) {
	return mutateVaultSync(options, (state) => {
		if (!state.accounts.some((item) => item.openid === openid)) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
		state.active = openid;
		return state;
	});
}
function renameAccount(openid, label, options = {}) {
	const clean = label.trim().slice(0, 40);
	if (!clean) throw new MarvisError(CODES.CONFIG, { detail: "a name cannot be empty" });
	return mutateVaultSync(options, (state) => {
		const record = state.accounts.find((item) => item.openid === openid);
		if (!record) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
		record.label = clean;
		return state;
	});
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
	return mutateVaultSync(options, (state) => {
		const record = state.accounts.find((item) => item.openid === openid);
		if (!record) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` });
		if (headerSafe(patch.accessToken)) record.accessToken = headerSafe(patch.accessToken);
		if (headerSafe(patch.refreshToken)) record.refreshToken = headerSafe(patch.refreshToken);
		if (typeof patch.savedAt === "number" && Number.isFinite(patch.savedAt) && patch.savedAt > 0) record.savedAt = Math.floor(patch.savedAt);
		if (typeof patch.expiresAt === "number" && Number.isFinite(patch.expiresAt) && patch.expiresAt > 0) record.expiresAt = Math.floor(patch.expiresAt);
		return state;
	});
}
/** The account the plugin should talk as, or null when the vault is empty. */
function activeAccount(options = {}) {
	const state = readCloudAccounts(options);
	if (!state.active) return null;
	return state.accounts.find((item) => item.openid === state.active) ?? null;
}
function credentialsFromAccount(record, cookieDb = "") {
	return {
		accessToken: headerSafe(record.accessToken),
		openid: headerSafe(record.openid),
		guid: headerSafe(record.guid),
		qimei36: headerSafe(record.qimei36) || headerSafe(record.guid),
		loginType: record.loginType,
		refreshToken: headerSafe(record.refreshToken),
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
	const credentials = readCredentials(options.env ? defaultCookieDb(options.env) : void 0);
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
/**
* Sweep staging files left behind by writers that are no longer running.
*
* A staging file is a byte-for-byte copy of the vault, tokens included, so one that survives a
* crash is a credential leak sitting in the user's state directory. It is only ever debris,
* though, when its writer is gone: a file owned by this process may belong to a write that is
* happening right now (the renewal loop persists one account while the console renames another),
* and deleting it would fail that write for no reason.
*
* Only the `.tmp-` shape is considered. Everything else in the directory — other state files, a
* user's own backup — is left exactly where it is.
*
* Runs best-effort: a state directory we cannot enumerate must not fail the caller. It is called
* at plugin start, where a crashed predecessor's leftovers are the common case.
*/
function discardStaging(options = {}) {
	const file = cloudAccountsPath(options);
	const dir = dirname(file);
	const prefix = `${file.slice(dir.length + 1)}.tmp-`;
	let names = [];
	try {
		names = readdirSync(dir);
	} catch {
		return;
	}
	const ownPrefix = `${prefix}${process.pid}-`;
	for (const name of names) {
		if (!name.startsWith(prefix)) continue;
		if (name.startsWith(ownPrefix)) continue;
		try {
			rmSync(join(dir, name), { force: true });
		} catch {}
	}
}
//#endregion
export { CLOUD_ACCOUNTS_FILE, CLOUD_LOGIN_AUTHORIZE_QQ, CLOUD_LOGIN_AUTHORIZE_WX, CLOUD_LOGIN_CALLBACK, activeAccount, authorizeUrl, cloudAccountsPath, credentialsFromAccount, discardStaging, exchangeCallback, headerSafe, importLiveAccount, listAccounts, loginTypeId, maskAccount, parseCallback, readCloudAccounts, removeAccount, renameAccount, selectAccount, tailOf, updateAccountTokens, upsertAccount, vaultExposure, writeCloudAccounts };
