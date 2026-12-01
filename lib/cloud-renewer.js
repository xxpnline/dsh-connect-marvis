import { credentialsFromAccount, readCloudAccounts, updateAccountTokens } from "./cloud-accounts.js";
import { refreshToken, renewedExpiry, shouldRefresh } from "./cloud-refresh.js";
//#region src/cloud-renewer.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Background renewal.
*
* Why this exists: renewal used to happen only when something else asked for it — a chat turn
* (`CloudAdapter.ensureFreshCredentials`) or the console's "check login" button. An account the
* user simply did not touch therefore drifted to its expiry while the console claimed "accounts
* close to expiry renew automatically". That claim was false, and it mattered most for WeChat:
* measured on this machine (2026-11-29), the QQ login endpoint grants a **60-day** lease while
* the WeChat one grants **2 hours**. Two hours is shorter than a working session, so "renew when
* you happen to make a request" is not renewal at all for a WeChat account.
*
* The loop is deliberately small and boring: every few minutes look at the vault, renew the
* accounts whose lease is inside the refresh window, write each renewal back, and say nothing
* when there is nothing to do. Failures are per-account and never escalate — one dead account
* must not stop the others from renewing.
*
* It never runs in a bare test harness: see `START_CONDITION` in `index.ts`. A background timer
* that touched the network during a unit-test run would be a foot-gun, so it is started only for
* a plugin instance the Loader actually mounted.
*/
/** How often the loop looks for due accounts. Cheap: the vault read is local. */
const RENEW_TICK_MS = 300 * 1e3;
/**
* How long after start the first sweep runs. Long enough that a CLI process which loads the
* plugin and exits never reaches it; short enough that a desktop session renews promptly.
*/
const RENEW_FIRST_DELAY_MS = 15 * 1e3;
/**
* Minimum gap between two renewal exchanges in the same sweep (v1.24.5).
*
* A sweep walks the whole vault, so a machine that has been asleep with eight WeChat accounts
* (two-hour leases) wakes up with eight renewals due at once. Sending them back to back is a
* burst: eight requests inside a second, from the machine whose request density is what the risk
* layer counts — and it happens while the user is doing nothing, so the block is waiting for the
* first real question.
*
* Three seconds is short enough that a sweep never outlives its tick and long enough that eight
* accounts spread over a full minute of background traffic instead of one second.
*/
const RENEW_SPACING_MS = 3 * 1e3;
/**
* When an exchange did not extend the lease, remember it until a later retry is worth making.
*
* `shouldRefresh` is a pure function of the lease, so an account the endpoint declines to extend
* stays "due" forever and the five-minute heartbeat re-asks every tick. Measured on a 60-day QQ
* lease over a 61-day sweep: 8643 refresh calls, 24 of them on the last day alone, every one of
* them returning the same `expires_in: 7200`. The account was never in danger; the loop was
* just hammering an endpoint that had nothing to give.
*
* A cooldown, not a permanent skip: a token that really was revoked still gets retried, just at
* a rate derived from the lease it holds (a tenth of what is left, between an hour and a day).
*/
const retryAfter = /* @__PURE__ */ new Map();
/** Drop the cooldown for one account (or all). Exported for tests and for a manual retry. */
function forgetRenewalCooldown(openid) {
	if (typeof openid === "string") retryAfter.delete(openid);
	else retryAfter.clear();
}
/** How long to wait before re-asking an account whose lease did not grow. */
function renewalCooldownMs(remainingSeconds) {
	const hour = 3600 * 1e3;
	const day = 24 * hour;
	const tenth = Number.isFinite(remainingSeconds) && remainingSeconds > 0 ? remainingSeconds * 1e3 / 10 : hour;
	return Math.min(day, Math.max(hour, Math.round(tenth)));
}
/**
* Renew every account that is inside its refresh window. Never throws: a broken vault yields an
* empty sweep, and a rejected account is reported through `failed`.
*/
async function renewDueAccounts(options = {}) {
	const sweep = {
		attempted: [],
		renewed: [],
		failed: [],
		skipped: 0
	};
	const doRefresh = options.refresh ?? ((credentials) => refreshToken(credentials));
	const now = options.now ?? Date.now;
	let state;
	try {
		state = readCloudAccounts(options);
	} catch {
		return sweep;
	}
	const nowMs = now();
	const nowSeconds = Math.floor(nowMs / 1e3);
	const spacingMs = Math.max(0, options.spacingMs ?? 3e3);
	const sleep = options.sleep ?? ((ms) => new Promise((resolve) => {
		setTimeout(resolve, ms);
	}));
	let exchanges = 0;
	for (const record of state.accounts) {
		const credentials = credentialsFromAccount(record);
		const coolUntil = retryAfter.get(record.openid);
		if (coolUntil !== void 0 && nowMs < coolUntil) {
			sweep.skipped += 1;
			continue;
		}
		if (!shouldRefresh(credentials, nowSeconds)) {
			retryAfter.delete(record.openid);
			sweep.skipped += 1;
			continue;
		}
		if (exchanges > 0 && spacingMs > 0) await sleep(spacingMs);
		exchanges += 1;
		sweep.attempted.push(record.openid);
		try {
			const result = await doRefresh(credentials);
			if (!result.ok) {
				sweep.failed.push(record.openid);
				continue;
			}
			const expiresAt = renewedExpiry(credentials.expiresAt, result.expiresInSeconds, now());
			const leaseStart = expiresAt > credentials.expiresAt ? now() : credentials.savedAt;
			if (expiresAt > credentials.expiresAt) retryAfter.delete(record.openid);
			else retryAfter.set(record.openid, nowMs + renewalCooldownMs(expiresAt - nowSeconds));
			updateAccountTokens(record.openid, {
				accessToken: result.accessToken || credentials.accessToken,
				expiresAt,
				savedAt: leaseStart
			}, options);
			sweep.renewed.push(record.openid);
			options.onRenewed?.(record.openid, result);
		} catch (err) {
			sweep.failed.push(record.openid);
			options.onError?.(err, record.openid);
		}
	}
	return sweep;
}
/**
* Single-flight wrapper around one renewal sweep.
*
* v1.24.18: the interval below had no re-entrancy guard. A sweep is up to eight accounts with a
* 3 s gap plus a network round trip each — long enough that a stalled endpoint, or a machine that
* slept and resumed with a backlog, starts the next tick while the previous sweep is still
* walking the same vault. Both then refresh the same accounts, doubling traffic on the login
* endpoint for a user action nobody triggered.
*
* A dropped tick is the right failure mode here: the next one is only five minutes away, and the
* sweep it would have joined is already doing the same work.
*/
function createSweepRunner(sweep) {
	let running = false;
	const run = (() => {
		if (running) return false;
		running = true;
		Promise.resolve().then(sweep).catch(() => {}).finally(() => {
			running = false;
		});
		return true;
	});
	run.busy = () => running;
	return run;
}
/**
* Start the loop. Returns a stop function; calling it twice is a no-op.
*
* Timers are `unref()`ed so an embedded host that shuts down does not wait for them.
*/
function startRenewalLoop(options = {}) {
	const tickMs = Math.max(30 * 1e3, options.tickMs ?? 3e5);
	const firstDelayMs = Math.max(0, options.firstDelayMs ?? 15e3);
	let stopped = false;
	let timer = null;
	const sweep = createSweepRunner(() => renewDueAccounts(options));
	const run = () => {
		if (stopped) return;
		sweep();
	};
	timer = setTimeout(() => {
		run();
		if (stopped) return;
		timer = setInterval(run, tickMs);
		timer.unref?.();
	}, firstDelayMs);
	timer.unref?.();
	return () => {
		if (stopped) return;
		stopped = true;
		if (timer) clearTimeout(timer);
		timer = null;
	};
}
//#endregion
export { RENEW_FIRST_DELAY_MS, RENEW_SPACING_MS, RENEW_TICK_MS, createSweepRunner, forgetRenewalCooldown, renewDueAccounts, renewalCooldownMs, startRenewalLoop };
