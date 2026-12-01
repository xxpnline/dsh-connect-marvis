import { CODES, MarvisError } from "./errors.js";
import { readState, stateDir, writeState } from "./state-store.js";
import { switchableOn } from "./pool.js";
import { readCloudAccounts } from "./cloud-accounts.js";
import { join } from "node:path";
//#region src/cloud-pool.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Cloud account health, kept apart from the vault.
*
* The vault (`cloud-accounts.json`) is the list of identities and their tokens; this file is
* the short-lived operational state — "this account just refused a call, leave it alone for a
* while". They are separate on purpose:
*
*  - the vault is written by the console (login, rename, select) and must stay a pure identity
*    list, because `normalizeRecord` rebuilds every record from a fixed field set and would
*    drop a field it does not know;
*  - a bench expires on its own. Its whole life is a few minutes, so a corrupt or stale file
*    must degrade to "nothing is benched" rather than fail a turn.
*
* Times are unix MILLIseconds here. The vault uses seconds for token expiry; mixing the two is
* how the "renewed account still looks expired" bug happened once already.
*/
const CLOUD_POOL_FILE = "cloud-pool.json";
function cloudPoolPath(options = {}) {
	return join(stateDir({
		home: options.home,
		env: options.env
	}), CLOUD_POOL_FILE);
}
function emptyState() {
	return {
		version: 1,
		benched: {}
	};
}
/**
* The stored bench table, with entries that have already expired removed.
*
* A missing file is an empty table (first run). A damaged one is also an empty table: the cost
* of being wrong here is one extra failed call, while the cost of throwing is a dead turn.
*/
function readCloudPool(options = {}) {
	const now = Number((options.now ?? Date.now)());
	let raw = null;
	try {
		raw = readState(cloudPoolPath(options), null);
	} catch {
		return emptyState();
	}
	if (!raw || typeof raw !== "object") return emptyState();
	const benchedRaw = raw.benched;
	if (!benchedRaw || typeof benchedRaw !== "object") return emptyState();
	const benched = {};
	for (const [openid, value] of Object.entries(benchedRaw)) {
		if (!value || typeof value !== "object") continue;
		const until = Number(value.until);
		if (!Number.isFinite(until) || until <= now) continue;
		const reason = typeof value.reason === "string" ? String(value.reason) : "";
		benched[openid] = {
			until: Math.floor(until),
			reason
		};
	}
	return {
		version: 1,
		benched
	};
}
/** Persist the table. Returns the file path so callers can report it. */
function writeCloudPool(state, options = {}) {
	const file = cloudPoolPath(options);
	const benched = {};
	for (const [openid, bench] of Object.entries(state.benched ?? {})) {
		if (!openid || !bench || !Number.isFinite(bench.until)) continue;
		benched[openid] = {
			until: Math.floor(bench.until),
			reason: bench.reason ?? ""
		};
	}
	try {
		writeState(file, {
			version: 1,
			benched
		});
	} catch {}
	return file;
}
/** Take one account out of rotation for `ms` milliseconds. */
function benchCloudAccount(openid, ms, reason, options = {}) {
	if (!openid) return readCloudPool(options);
	const now = Number((options.now ?? Date.now)());
	const clamped = Number.isFinite(ms) ? Math.max(0, Math.min(1440 * 60 * 1e3, Math.trunc(ms))) : 0;
	if (clamped === 0) return readCloudPool(options);
	const state = readCloudPool(options);
	state.benched[openid] = {
		until: now + clamped,
		reason: reason || ""
	};
	writeCloudPool(state, options);
	return state;
}
/** Put an account back in rotation — used after a call succeeds. */
function clearCloudBench(openid, options = {}) {
	const state = readCloudPool(options);
	if (openid && state.benched[openid]) {
		delete state.benched[openid];
		writeCloudPool(state, options);
	}
	return state;
}
/**
* Pick the next account that can answer, skipping the ones this call already tried and the ones
* currently benched. Expired-but-renewable accounts stay in: the lease is advisory (a token the
* server still honours is not dead), and `ensureFreshCredentials` renews before the call.
*/
function pickCloudAccount(options = {}) {
	const now = Number((options.now ?? Date.now)());
	const exclude = new Set(options.exclude ?? []);
	const state = readCloudAccounts(options);
	const pool = readCloudPool(options);
	const candidates = state.accounts.filter((account) => {
		if (exclude.has(account.openid)) return false;
		const bench = pool.benched[account.openid];
		if (bench && bench.until > now) return false;
		return Boolean(account.accessToken);
	});
	const active = state.active;
	const activeType = state.accounts.find((account) => account.openid === active)?.loginType;
	return candidates.find((account) => account.loginType !== activeType) ?? candidates[0] ?? null;
}
/** Whether an account is currently benched; null when it is free. */
function benchOf(openid, options = {}) {
	const now = Number((options.now ?? Date.now)());
	const bench = readCloudPool(options).benched[openid];
	return bench && bench.until > now ? bench : null;
}
/**
* Provider codes that mean "this account cannot answer right now" rather than "the request is bad".
*
* When a policy is supplied the per-code switches decide, exactly as they do on the local gateway
* path: v1.19 and earlier read the policy only to size the bench window, so turning automatic
* switching off still switched accounts.
*/
function cloudSwitchableOn(code, policy) {
	if (policy) return switchableOn(code, policy);
	return code === CODES.AUTH || code === CODES.QUOTA || code === CODES.RATE_LIMITED || code === CODES.COOLDOWN;
}
/** How long the account that produced `code` sits out (milliseconds). */
function cloudBenchMsFor(code, policy) {
	if (code === CODES.QUOTA) return policy.benchQuotaMs;
	if (code === CODES.RATE_LIMITED || code === CODES.COOLDOWN) return policy.benchRateLimitMs;
	if (code === CODES.RISK_BLOCKED) return policy.benchRateLimitMs;
	return policy.benchAuthMs;
}
/** Guard used by tests and by the console: the file must never be silently unreadable. */
function assertCloudPoolReadable(options = {}) {
	const file = cloudPoolPath(options);
	try {
		readState(file, null);
	} catch (err) {
		throw new MarvisError(CODES.STATE_CORRUPT, {
			detail: `${CLOUD_POOL_FILE} is not readable`,
			cause: err
		});
	}
}
//#endregion
export { CLOUD_POOL_FILE, assertCloudPoolReadable, benchCloudAccount, benchOf, clearCloudBench, cloudBenchMsFor, cloudPoolPath, cloudSwitchableOn, pickCloudAccount, readCloudPool, writeCloudPool };
