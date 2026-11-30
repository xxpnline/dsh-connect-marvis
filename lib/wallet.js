import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { Gateway } from "./gateway.js";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
//#region src/wallet.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Credit balance (`token.wallet`) and the pre-flight quota guard.
*
* Marvis returns all numbers as strings, and the ack payload is nested one level deeper
* than `agent.run` (`data.data`). `openid` is an account identifier and is DROPPED here —
* it must never reach a log, an error or the UI.
*
* Throttling: results are cached per endpoint for `quotaGuard.ttlMs` (default 60 s). A
* cached read reuses the gateway-issued `requestId`, which is the observable proof that
* no second socket was opened (docs/TEST-REPORT.md §MUST 7).
*/
const cache = /* @__PURE__ */ new Map();
/** Persistent throttle so two separate CLI processes still share the 60 s window. */
function diskPath(home) {
	return join(home || process.env.DSH_HOME || join(homedir(), ".dsh"), "marvis-wallet-cache.json");
}
function readDisk(home) {
	try {
		const file = diskPath(home);
		if (!existsSync(file)) return {};
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		return isRecord(parsed) ? parsed : {};
	} catch {
		return {};
	}
}
function writeDisk(home, key, entry) {
	try {
		const file = diskPath(home);
		mkdirSync(dirname(file), { recursive: true });
		const data = readDisk(home);
		data[key] = entry;
		writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 384 });
	} catch {}
}
function keyOf({ host, port, token }) {
	return `${host}:${port}:${String(token).slice(0, 8)}`;
}
async function getWallet({ host = "127.0.0.1", port = 10123, token, timeoutMs = 1e4, ttlMs = 6e4, force = false, gatewayFactory, home } = {}) {
	const key = keyOf({
		host,
		port,
		token
	});
	const cached = cache.get(key);
	if (!force && cached && Date.now() - cached.at < ttlMs) return {
		...cached.wallet,
		cached: true,
		cachedAt: cached.at,
		requestId: cached.requestId
	};
	if (!force) {
		const diskRaw = readDisk(home)[key];
		const disk = isRecord(diskRaw) ? diskRaw : void 0;
		if (disk && Date.now() - Number(disk.at ?? 0) < ttlMs) {
			const at = Number(disk.at);
			const wallet = isRecord(disk.wallet) ? disk.wallet : {};
			const requestId = disk.requestId;
			cache.set(key, {
				wallet,
				at,
				requestId
			});
			return {
				...wallet,
				cached: true,
				cachedAt: at || 0,
				requestId
			};
		}
	}
	const gateway = (gatewayFactory ?? ((options) => new Gateway(options)))({
		host,
		port,
		token,
		connectTimeoutMs: timeoutMs,
		ackTimeoutMs: timeoutMs
	});
	await gateway.connect();
	try {
		const response = await gateway.request("token.wallet", {}, { timeoutMs });
		const ack = isRecord(response) ? isRecord(response.ack) ? response.ack : {} : {};
		const wallet = normalizeWallet(isRecord(ack.data) ? ack.data : {});
		const entry = {
			wallet,
			at: Date.now(),
			requestId: typeof ack.request_id === "string" ? ack.request_id : null
		};
		cache.set(key, entry);
		writeDisk(home, key, entry);
		return {
			...wallet,
			cached: false,
			requestId: entry.requestId
		};
	} finally {
		gateway.close();
	}
}
/**
* Read-only view of the wallet cache (memory first, then disk). Never opens a socket.
*
* @returns normalized wallet or null when unknown
*/
function peekWalletCache({ host = "127.0.0.1", port = 10123, token, home, ttlMs = 0 } = {}) {
	if (!token) return null;
	const key = keyOf({
		host,
		port,
		token
	});
	const raw = cache.get(key) ?? readDisk(home)[key];
	const entry = isRecord(raw) ? raw : void 0;
	if (!entry || !entry.wallet) return null;
	if (ttlMs > 0 && Date.now() - Number(entry.at ?? 0) > ttlMs) return null;
	return {
		...isRecord(entry.wallet) ? entry.wallet : {},
		cached: true,
		cachedAt: Number(entry.at) || 0,
		requestId: typeof entry.requestId === "string" ? entry.requestId : null
	};
}
function normalizeWallet(raw = {}) {
	const toNumber = (value) => {
		const n = Number(value);
		return Number.isFinite(n) ? n : 0;
	};
	return {
		avail: toNumber(raw.avail_tokens),
		total: toNumber(raw.total_tokens),
		used: toNumber(raw.used_tokens),
		frozen: toNumber(raw.frozen_tokens),
		saved: toNumber(raw.saved_tokens),
		status: Number(raw.status ?? 0) || 0
	};
}
/**
* Refuse the call before touching the gateway when the balance is under the threshold.
*/
function assertQuota({ avail, minAvail = 0 }) {
	if (Number.isFinite(minAvail) && minAvail > 0 && avail < minAvail) throw new MarvisError(CODES.QUOTA, { detail: `avail=${avail} minAvail=${minAvail}` });
}
/**
* Derived wallet numbers shared by `stats`, `daily` and the model description (PLAN §2.9).
*
* `estimatedDaysLeft` only exists once at least two days were observed in the window —
* extrapolating a week from a single busy day would be a made-up number, so it stays
* `null` instead.
*/
function summarizeWallet(wallet, { avgDaily = 0, observedDays = 0, quotaLowPct = 5 } = {}) {
	if (!wallet || !Number.isFinite(Number(wallet.total)) || Number(wallet.total) <= 0) return {
		remainingPct: null,
		estimatedDaysLeft: null,
		lowQuota: false
	};
	const avail = Number(wallet.avail);
	const total = Number(wallet.total);
	const remainingPct = Math.round(avail / total * 100 * 100) / 100;
	return {
		remainingPct,
		estimatedDaysLeft: observedDays >= 2 && Number.isFinite(avgDaily) ? Math.round(avail / Math.max(1, avgDaily) * 100) / 100 : null,
		lowQuota: remainingPct < (Number.isFinite(Number(quotaLowPct)) ? Number(quotaLowPct) : 5)
	};
}
/** Test helper: forget cached balances. */
function resetWalletCache() {
	cache.clear();
}
//#endregion
export { assertQuota, getWallet, normalizeWallet, peekWalletCache, resetWalletCache, summarizeWallet };
