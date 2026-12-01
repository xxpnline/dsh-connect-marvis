import { safeMessage } from "./web-routes-util.js";
import { credentialsFromAccount, readCloudAccounts, tailOf } from "./cloud-accounts.js";
import { refreshAccessKey, refreshNonce } from "./cloud-refresh.js";
import { createHash } from "node:crypto";
//#region src/cloud-wallet.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Per-account credit readings from the cloud endpoint (v1.15).
*
* The vault only knows who is logged in, not how much each login has left. The cloud side
* answers that at `POST /v3/marvis_get_wallet`, signed the same way the renewal endpoint is
* (`md5(body + timestampMs + accessKey + nonce)`), and it answers per credential — which is
* exactly what the cloud account panel needs: one number per row, not one global balance.
*
* Provenance: `cap/wallet.py` in the public MIT implementation
* <https://github.com/yy158358/Marvis-proxy-public> at commit
* `219056ee4372a983613437707e95dd141d32219a`. The payload's numbers arrive as STRINGS
* (`"total_tokens": "10000000"`), so every field goes through a number parser.
*
* Rules here:
*   1. One bad account never fails the batch — its row carries `ok: false` and a reason.
*   2. Results are cached per token for `WALLET_TTL_MS`; the panel polls, the endpoint does not.
*   3. Nothing but the openid tail, the numbers and the reason leaves this module.
*/
/** The endpoint path; the host is the same one renewal uses. */
const CLOUD_WALLET_PATH = "/v3/marvis_get_wallet";
const CLOUD_WALLET_BASE = "https://yybadaccess.3g.qq.com";
const CLOUD_WALLET_BUSINESS_ID = "marvis_client";
/** Sixty seconds, same as the reference implementation: the endpoint can take ten seconds. */
const WALLET_TTL_MS = 6e4;
/**
* How many credit reads may be in flight at once (v1.24.10).
*
* The sweep walks the whole vault. `Promise.all` over eight accounts opened eight authenticated
* requests inside the same millisecond — from the same machine whose request density is what the
* risk layer counts, and re-opened on every forced refresh (the panel's refresh button bypasses
* the TTL cache). Two is the compromise: four rounds for eight accounts, but the first paint of
* the overview still never waits more than two round trips.
*
* One would also bound the burst, and would make a cold overview take eight sequential round
* trips; the endpoint answers a wallet read in well under a second, so two is enough to keep it
* honest without making the panel feel broken.
*/
const WALLET_CONCURRENCY = 2;
/** Ceiling for one wallet call; the panel polls this route, so a hang cannot be left unbounded. */
const WALLET_TIMEOUT_MS = 15e3;
/** The request body the endpoint expects; an empty object, sent verbatim into the signature. */
function walletBody() {
	return "{}";
}
/** `md5(body + timestampMs + accessKey + nonce)` — lowercase hex. */
function walletSignature(body, timestampMs, nonce, accessKey = refreshAccessKey()) {
	return createHash("md5").update(`${body}${timestampMs}${accessKey}${nonce}`).digest("hex");
}
const LOGIN_TYPE_NUM = {
	QC: "1",
	WX: "2"
};
function walletHeaders(credentials, timestampMs, nonce) {
	const body = walletBody();
	return {
		"Content-Type": "application/json; charset=utf-8",
		Accept: "*/*",
		"Ual-Access-Businessid": CLOUD_WALLET_BUSINESS_ID,
		"Ual-Access-Timestamp": String(timestampMs),
		"Ual-Access-Nonce": nonce,
		"Ual-Access-Signature": walletSignature(body, timestampMs, nonce),
		"Ual-Access-Openid": credentials.openid,
		"Ual-Access-Access-Token": credentials.accessToken,
		"Ual-Access-Login-Type": LOGIN_TYPE_NUM[credentials.loginType] ?? "2",
		"Ual-Access-Guid": credentials.guid
	};
}
function toNum(value) {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim()) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return 0;
}
/** Turn a raw endpoint answer into one account's reading; never throws on shape. */
function parseWalletResponse(payload, credentials) {
	const base = {
		openid: credentials.openid,
		tail: tailOf(credentials.openid)
	};
	const code = toNum(payload?.code);
	if (!payload || code !== 0) return {
		...base,
		ok: false,
		total: 0,
		used: 0,
		avail: 0,
		frozen: 0,
		percent: null,
		status: null,
		reason: payload?.msg ? String(payload.msg) : `code=${payload?.code ?? "none"}`
	};
	const data = payload.data ?? {};
	const total = toNum(data.total_tokens);
	const used = toNum(data.used_tokens);
	const avail = toNum(data.avail_tokens);
	const frozen = toNum(data.frozen_tokens);
	const status = data.status === void 0 || data.status === null ? null : toNum(data.status);
	return {
		...base,
		ok: true,
		total,
		used,
		avail,
		frozen,
		percent: total > 0 ? Math.min(100, Math.max(0, Math.round(used * 1e3 / total) / 10)) : null,
		status,
		reason: ""
	};
}
/** Read one account's credits. Resolves to `ok: false` for transport and parse failures. */
async function fetchAccountWallet(record, deps = {}) {
	const credentials = credentialsFromAccount(record);
	const nowMs = Number((deps.now ?? Date.now)());
	const nonce = refreshNonce(deps.random ?? Math.random);
	const fetchImpl = deps.fetchImpl ?? fetch;
	let text;
	let httpStatus = 0;
	try {
		const response = await fetchImpl(`${deps.baseUrl ?? "https://yybadaccess.3g.qq.com"}${CLOUD_WALLET_PATH}`, {
			method: "POST",
			headers: walletHeaders(credentials, nowMs, nonce),
			body: walletBody(),
			signal: AbortSignal.timeout(WALLET_TIMEOUT_MS)
		});
		httpStatus = response.status;
		text = await response.text();
	} catch (err) {
		return {
			...parseWalletResponse(null, credentials),
			reason: safeMessage(err)
		};
	}
	if (httpStatus >= 400) return {
		...parseWalletResponse(null, credentials),
		reason: `HTTP ${httpStatus}: ${text.slice(0, 80)}`
	};
	let payload = null;
	try {
		payload = JSON.parse(text);
	} catch {
		return {
			...parseWalletResponse(null, credentials),
			reason: `not JSON: ${text.slice(0, 80)}`
		};
	}
	return parseWalletResponse(payload, credentials);
}
const CACHE = /* @__PURE__ */ new Map();
/** Test seam: drop the process-wide cache between cases. */
function resetWalletCache() {
	CACHE.clear();
}
/**
* Read every vaulted account's credits, in parallel, with a per-token TTL cache.
*
* The vault read is separate from the network reads so a corrupt vault reports as a read
* error rather than as "every account is dead".
*/
async function cloudWalletReport(options = {}) {
	const state = readCloudAccounts(options);
	const nowMs = Number((options.now ?? Date.now)());
	const ttl = Number(options.ttlMs);
	const life = Number.isFinite(ttl) && ttl > 0 ? ttl : WALLET_TTL_MS;
	const accounts = await mapWithLimit(state.accounts, 2, async (record) => {
		const cached = CACHE.get(record.openid);
		if (!options.force && cached && cached.token === record.accessToken && nowMs - cached.at < life) return cached.wallet;
		const wallet = await fetchAccountWallet(record, options);
		CACHE.set(record.openid, {
			at: nowMs,
			wallet,
			token: record.accessToken
		});
		return wallet;
	});
	return {
		ok: true,
		checkedAt: nowMs,
		active: state.active,
		accounts
	};
}
/**
* `Array.prototype.map` with a ceiling on how many promises are outstanding (v1.24.10).
*
* Order is preserved — the panel prints the vault's order, and an unordered result would make
* two accounts swap rows between refreshes. A rejection propagates after the in-flight work
* settles, so one bad account cannot leave the caller's process holding sockets open.
*/
async function mapWithLimit(items, limit, run) {
	const size = Math.max(1, Math.min(Math.floor(limit) || 1, items.length || 1));
	const out = new Array(items.length);
	let next = 0;
	const worker = async () => {
		for (;;) {
			const index = next;
			next += 1;
			if (index >= items.length) return;
			const item = items[index];
			if (item === void 0) return;
			out[index] = await run(item, index);
		}
	};
	await Promise.all(Array.from({ length: Math.min(size, items.length) }, () => worker()));
	return out;
}
//#endregion
export { CLOUD_WALLET_BASE, CLOUD_WALLET_BUSINESS_ID, CLOUD_WALLET_PATH, WALLET_CONCURRENCY, WALLET_TIMEOUT_MS, WALLET_TTL_MS, cloudWalletReport, fetchAccountWallet, mapWithLimit, parseWalletResponse, resetWalletCache, walletBody, walletHeaders, walletSignature };
