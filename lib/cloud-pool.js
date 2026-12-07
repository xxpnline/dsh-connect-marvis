import { CODES, MarvisError } from "./errors.js";
import { readState, stateDir, withStateLockSync, writeState } from "./state-store.js";
import { readPolicy, switchableOn } from "./pool.js";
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
/**
* How long a bench write waits for another writer. Short on purpose: this sits inside a turn
* that is about to retry a request, and a bench that cannot be recorded is a lost optimisation,
* not a lost turn.
*/
const CLOUD_POOL_LOCK_TIMEOUT_MS = 2e3;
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
/**
* Rewrite the table, merging whatever is on disk at write time (v1.24.2 R9).
*
* The bench file has three independent writers — a turn rotating accounts, the console, and the
* renewal loop — and they are separate processes as soon as a second `dsh` window is open. The
* old read → mutate → write had nothing in between, so the later writer replaced the whole map
* and the other account's bench vanished. An account that had just been refused then got retried
* immediately: on a density-driven risk control that is the worst possible outcome, and it is
* the exact case a bench exists to prevent.
*
* So the merge happens *inside* the lock, against a fresh read, and the caller's intent is
* expressed as a delta rather than as a complete state object.
*/
function writeCloudPool(state, options = {}) {
	const file = cloudPoolPath(options);
	const rows = normaliseRows(state.benched);
	mergeCloudPool(file, () => rows, options);
	return file;
}
/**
* Take one account out of rotation for `ms` milliseconds.
*
* Delta write: only this account's row is touched, so a concurrent bench of a different account
* survives. Returns the table as it stands after the write.
*/
function benchCloudAccount(openid, ms, reason, options = {}) {
	if (!openid) return readCloudPool(options);
	const now = Number((options.now ?? Date.now)());
	const clamped = Number.isFinite(ms) ? Math.max(0, Math.min(1440 * 60 * 1e3, Math.trunc(ms))) : 0;
	if (clamped === 0) return readCloudPool(options);
	mergeCloudPool(cloudPoolPath(options), (current) => ({
		...current,
		[openid]: {
			until: now + clamped,
			reason: reason || ""
		}
	}), options);
	return readCloudPool(options);
}
/** Put an account back in rotation — used after a call succeeds. */
function clearCloudBench(openid, options = {}) {
	if (!openid) return readCloudPool(options);
	mergeCloudPool(cloudPoolPath(options), (current) => {
		if (!current[openid]) return current;
		const next = {};
		for (const [key, row] of Object.entries(current)) if (key !== openid) next[key] = row;
		return next;
	}, options);
	return readCloudPool(options);
}
/** Drop anything the file format cannot represent, before it reaches the disk. */
function normaliseRows(input) {
	const rows = {};
	for (const [openid, bench] of Object.entries(input ?? {})) {
		if (!openid || !bench || !Number.isFinite(bench.until)) continue;
		rows[openid] = {
			until: Math.floor(bench.until),
			reason: bench.reason ?? ""
		};
	}
	return rows;
}
/**
* Apply one delta to the file under the cross-process lock.
*
* A read-only state directory must not fail a turn — the bench is an optimisation and the caller
* already knows which accounts it exhausted — so every filesystem failure here is swallowed.
* Lock contention is *not* swallowed the same way: `withStateLockSync` bounds it with a
* timeout and it surfaces as STATE_LOCK_TIMEOUT, which the router already knows how to phrase.
* In practice the lock is held for one small JSON write, so that timeout means something is
* genuinely wrong rather than merely busy.
*/
function mergeCloudPool(file, mutate, options) {
	try {
		withStateLockSync(`${file}.lock`, () => {
			writeState(file, {
				version: 1,
				benched: normaliseRows(mutate(liveRows(file, Number((options.now ?? Date.now)()))))
			});
		}, { timeoutMs: CLOUD_POOL_LOCK_TIMEOUT_MS });
	} catch (err) {
		if (err instanceof MarvisError && err.code === CODES.STATE_LOCK_TIMEOUT) throw err;
	}
}
/** Rows still in the future, read straight off the file so a merge cannot resurrect an expired one. */
function liveRows(file, now) {
	let raw = null;
	try {
		raw = readState(file, null);
	} catch {
		return {};
	}
	if (!raw || typeof raw !== "object") return {};
	const benchedRaw = raw.benched;
	if (!benchedRaw || typeof benchedRaw !== "object") return {};
	const rows = {};
	for (const [openid, value] of Object.entries(benchedRaw)) {
		if (!value || typeof value !== "object") continue;
		const until = Number(value.until);
		if (!Number.isFinite(until) || until <= now) continue;
		const reason = typeof value.reason === "string" ? String(value.reason) : "";
		rows[openid] = {
			until: Math.floor(until),
			reason
		};
	}
	return rows;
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
		if (!account.accessToken) return false;
		return canStillAnswer(account, now);
	});
	const active = state.active;
	const activeType = state.accounts.find((account) => account.openid === active)?.loginType;
	return candidates.find((account) => account.loginType !== activeType) ?? candidates[0] ?? null;
}
/**
* Whether this record has any path to a working token (v1.24.8).
*
* An account is unusable when its lease has run out AND there is no refresh token to renew it
* with: the call would be a guaranteed 401, which the adapter turns into a second request, a
* 30-minute auth bench, and one more count on the machine whose density is what gets it blocked.
*
* Two deliberate non-rules:
*
*   - Expiry alone is not disqualifying. The lease is advisory, the upstream honours a token for
*     a while past it, and `ensureFreshCredentials` renews before the call — an expired account
*     WITH a refresh token is exactly the case rotation exists for.
*   - `expiresAt: 0` (lease never learned, as in the earliest captures) is uncertainty, not
*     death. Treating it as dead would silently truncate every old record out of the pool.
*/
function canStillAnswer(account, nowMs) {
	const expiresAt = Number(account.expiresAt);
	if (!Number.isFinite(expiresAt) || expiresAt <= 0) return true;
	if (expiresAt * 1e3 > nowMs) return true;
	return Boolean(account.refreshToken);
}
/**
* v1.24.40: the account a NEW turn should start on.
*
* Rotation only overrides the current call (`CallContext.override`) and deliberately leaves the
* vault's `active` alone (R20). That rule is right — a 429 must not silently rewrite the user's
* chosen account — but it had a cost nobody measured: every subsequent turn still started on the
* very account that had just been benched, burned one QUOTA/AUTH request, and only then rotated.
* With a 30-minute QUOTA bench that is a guaranteed failed first request on EVERY turn until the
* bench expires, which is what users reported as "用一会就不能用".
*
* This function closes that gap without breaking R20: the vault selection is still untouched,
* but when the active account is resting we START the turn on a healthy alternate. The preference
* chain deliberately ends at the active account (and at the cookie-jar path via `null`), so a
* benched active with no healthy alternate still produces a real provider error on the wire —
* never a local "no account" failure that would be harder to diagnose.
*
* `autoSwitch === false` is a hard off: the user asked for the active account, so that is what
* they get, benched or not.
*/
function pickStartingAccount(options = {}) {
	const state = readCloudAccounts(options);
	const active = state.active ? state.accounts.find((item) => item.openid === state.active) ?? null : null;
	if (!active) return null;
	if (options.enabled === false) return active;
	let autoSwitch = true;
	try {
		autoSwitch = readPolicy(options).autoSwitch !== false;
	} catch {}
	if (!autoSwitch) return active;
	if (!benchOf(active.openid, options)) return active;
	return pickCloudAccount({
		...options,
		exclude: [active.openid]
	}) ?? active;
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
export { CLOUD_POOL_FILE, assertCloudPoolReadable, benchCloudAccount, benchOf, clearCloudBench, cloudBenchMsFor, cloudPoolPath, cloudSwitchableOn, pickCloudAccount, pickStartingAccount, readCloudPool, writeCloudPool };
