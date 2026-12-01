import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { STATE_DEFAULTS, readState, stateDir, updateState } from "./state-store.js";
import { dayKey } from "./usage.js";
import { join } from "node:path";
import { renameSync } from "node:fs";
//#region src/limiter.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Marvis rate limiter (PLAN §2.2 / §2.3, GATE0 v0.2 G0-2).
*
* The pure functions (`admit` / `recordSuccess` / `recordFailure`) own the scheduling
* math and never touch the filesystem or the clock; `Limiter` wires them to a store and
* to the `maxConcurrent` queue. Clock, sleep, RNG, and store are injectable so the ten
* unit tests can assert exact timing without flakiness.
*
* Rules: cooldown > per-minute window > minimum interval (+ jitter) > concurrency.
* A 429 with `retryAfter` wins over exponential backoff; repeated 429s escalate the
* cooldown ladder and the limiter refuses before a single `agent.run` frame is sent.
*
* Migrated verbatim from lib/limiter.js (v0.5.1) — behavior unchanged, types added.
*/
const MINUTE_MS = 6e4;
const ACCOUNT_DEFAULT = "acc_default";
function emptyAccount() {
	return {
		nextAllowedAt: 0,
		minuteStart: 0,
		minuteCount: 0,
		consecutiveRateLimits: 0,
		cooldownUntil: 0,
		lastErrorCode: null,
		lastRequestAt: 0,
		consecutiveFailures: 0,
		cooldownLevel: 0,
		daily429: {
			date: "",
			count: 0
		}
	};
}
function emptyState(state) {
	if (!isRecord(state)) return {
		version: 1,
		updatedAt: 0,
		accounts: {}
	};
	const accounts = isRecord(state.accounts) ? { ...state.accounts } : {};
	return {
		version: 1,
		updatedAt: Number(state.updatedAt) || 0,
		accounts
	};
}
function accountEntry(state, accountId = ACCOUNT_DEFAULT) {
	const entry = (isRecord(state) && isRecord(state.accounts) ? state.accounts : {})[accountId];
	const merged = {
		...emptyAccount(),
		...isRecord(entry) ? entry : {}
	};
	const daily = isRecord(merged.daily429) ? merged.daily429 : {};
	merged.daily429 = {
		date: typeof daily.date === "string" ? daily.date : "",
		count: Number(daily.count) || 0
	};
	return merged;
}
function cloneState(state) {
	return JSON.parse(JSON.stringify(emptyState(state)));
}
function stepsOf(config) {
	return (Array.isArray(config.cooldownStepsMs) && config.cooldownStepsMs.length ? config.cooldownStepsMs : [
		6e4,
		3e5,
		9e5
	]).slice().sort((a, b) => a - b);
}
function backoffFor(failures, config) {
	if (failures <= 0) return 0;
	const base = Number(config.backoffBaseMs) > 0 ? Number(config.backoffBaseMs) : 1e3;
	const max = Number(config.backoffMaxMs) > 0 ? Number(config.backoffMaxMs) : 6e4;
	const value = base * 2 ** Math.min(failures - 1, 20);
	if (value >= max / 2) return max;
	return Math.min(value, max);
}
function admit({ state, config, accountId = ACCOUNT_DEFAULT, now, random = Math.random }) {
	const account = accountEntry(state, accountId);
	const result = {
		ok: true,
		waitMs: 0,
		code: null,
		retryAfterMs: 0,
		reason: "ok",
		jitter: 0
	};
	if (config.limiterEnabled === false) {
		result.reason = "disabled";
		return result;
	}
	if (account.cooldownUntil > now) return {
		...result,
		ok: false,
		code: CODES.COOLDOWN,
		retryAfterMs: account.cooldownUntil - now,
		reason: "cooldown"
	};
	if ((!account.minuteStart || now - account.minuteStart >= MINUTE_MS ? 0 : account.minuteCount) >= config.maxRequestsPerMinute) {
		const retryAfterMs = Math.max(1, account.minuteStart + MINUTE_MS - now);
		return {
			...result,
			ok: false,
			code: CODES.RATE_LIMITED,
			retryAfterMs,
			reason: "rpm"
		};
	}
	const jitter = config.jitterMs > 0 ? Math.min(config.jitterMs, Math.floor(random() * (config.jitterMs + 1))) : 0;
	const earliest = Math.max(account.nextAllowedAt || 0, (account.lastRequestAt || 0) + config.minIntervalMs + jitter);
	if (now < earliest) return {
		...result,
		ok: false,
		waitMs: earliest - now,
		code: null,
		reason: "interval",
		jitter
	};
	return {
		...result,
		jitter
	};
}
function commitAdmission({ state, config, accountId = ACCOUNT_DEFAULT, now, jitter = 0 }) {
	const next = emptyState(state);
	const account = accountEntry(next, accountId);
	const minuteExpired = !account.minuteStart || now - account.minuteStart >= MINUTE_MS;
	account.minuteStart = minuteExpired ? now : account.minuteStart;
	account.minuteCount = (minuteExpired ? 0 : account.minuteCount) + 1;
	account.lastRequestAt = now;
	account.nextAllowedAt = now + config.minIntervalMs + jitter;
	next.accounts[accountId] = account;
	next.updatedAt = now;
	return next;
}
function recordSuccess(state, { accountId = ACCOUNT_DEFAULT, now }) {
	const next = emptyState(state);
	const account = accountEntry(next, accountId);
	account.consecutiveRateLimits = 0;
	account.consecutiveFailures = 0;
	account.cooldownLevel = 0;
	account.cooldownUntil = 0;
	account.lastErrorCode = null;
	account.lastRequestAt = now;
	next.accounts[accountId] = account;
	next.updatedAt = now;
	return next;
}
function recordFailure(state, { accountId = ACCOUNT_DEFAULT, now, error, config }) {
	const next = emptyState(state);
	const account = accountEntry(next, accountId);
	const errorRecord = isRecord(error) ? error : void 0;
	const code = errorRecord?.code ?? CODES.GATEWAY_ERROR;
	account.consecutiveFailures = (account.consecutiveFailures || 0) + 1;
	account.lastErrorCode = code;
	account.lastRequestAt = now;
	let cooldownMs = 0;
	if (code === CODES.RATE_LIMITED) {
		account.consecutiveRateLimits = (account.consecutiveRateLimits || 0) + 1;
		const day = dayKey(now);
		const daily = account.daily429?.date === day ? account.daily429 : {
			date: day,
			count: 0
		};
		account.daily429 = {
			date: day,
			count: (Number(daily.count) || 0) + 1
		};
		if (account.consecutiveRateLimits >= config.rateLimitCircuitThreshold) {
			const steps = stepsOf(config);
			const level = account.cooldownLevel || 0;
			cooldownMs = steps[Math.min(level, steps.length - 1)];
			account.cooldownLevel = level + 1;
			account.cooldownUntil = now + cooldownMs;
		}
	}
	const backoff = backoffFor(account.consecutiveFailures, config);
	const retryAfter = Number(errorRecord?.retryAfterMs) > 0 ? Number(errorRecord.retryAfterMs) : 0;
	const delay = Math.max(backoff, retryAfter);
	account.nextAllowedAt = Math.max(account.nextAllowedAt || 0, now + delay);
	next.accounts[accountId] = account;
	next.updatedAt = now;
	return {
		state: next,
		cooldownMs
	};
}
/**
* Read the limiter state, rebuilding it when the file on disk is unreadable.
*
* v1.22. `limiter.json` is a *local* guard: its whole job is to slow this machine down, and
* losing it costs one burst. Treating a damaged file as fail-closed therefore bought nothing
* and cost everything — a 10-byte `undefined\n` left behind by an interrupted write made the
* diagnostics page report `ok:false` forever, because nothing in the read path could ever
* replace the file: only a successful write would, and the reader that refuses to start never
* writes.
*
* A corrupt limiter file is now moved aside (`.corrupt-<timestamp>`, kept for a post-mortem)
* and the defaults are returned, so the next `updateState` writes a clean file. The budget
* gate deliberately does NOT do this: its number is money, and a silent reset there would
* hand out a fresh allowance. The distinction is "what does losing this cost".
*/
async function readLimiterState(path) {
	try {
		return readState(path, STATE_DEFAULTS.limiter);
	} catch {
		try {
			renameSync(path, `${path}.corrupt-${Date.now()}`);
		} catch {}
		return JSON.parse(JSON.stringify(STATE_DEFAULTS.limiter));
	}
}
function createLimiterStore({ file, home, config = {}, env = process.env } = {}) {
	const path = file ?? join(config.stateDir || stateDir({
		home,
		env
	}), "limiter.json");
	return {
		path,
		async read() {
			return readLimiterState(path);
		},
		async update(mutate) {
			await readLimiterState(path);
			let produced;
			await updateState(path, STATE_DEFAULTS.limiter, (current) => {
				produced = mutate(current);
				return produced.state;
			});
			return produced;
		}
	};
}
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var Limiter = class {
	config;
	accountId;
	clock;
	sleep;
	random;
	store;
	active;
	waiters;
	constructor({ config, home, accountId = ACCOUNT_DEFAULT, clock = Date.now, sleep = defaultSleep, store, random = Math.random }) {
		this.config = config;
		this.accountId = accountId;
		this.clock = clock;
		this.sleep = sleep;
		this.random = random;
		this.store = store ?? createLimiterStore({
			home,
			config
		});
		this.active = 0;
		this.waiters = [];
	}
	async #sleepAbortable(ms, signal) {
		if (!signal) return this.sleep(ms);
		if (signal.aborted) throw new MarvisError(CODES.ABORTED);
		await new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				signal.removeEventListener("abort", onAbort);
				resolve();
			}, Math.max(0, ms));
			const onAbort = () => {
				clearTimeout(timer);
				reject(new MarvisError(CODES.ABORTED));
			};
			signal.addEventListener("abort", onAbort, { once: true });
		});
	}
	async #acquireSlot(signal) {
		if (this.active < this.config.maxConcurrent) {
			this.active += 1;
			return;
		}
		await new Promise((resolve, reject) => {
			const waiter = {
				resolve,
				reject,
				signal,
				onAbort: null
			};
			if (signal) {
				waiter.onAbort = () => {
					const index = this.waiters.indexOf(waiter);
					if (index >= 0) this.waiters.splice(index, 1);
					reject(new MarvisError(CODES.ABORTED));
				};
				signal.addEventListener("abort", waiter.onAbort, { once: true });
			}
			this.waiters.push(waiter);
		});
		this.active += 1;
	}
	#releaseSlot() {
		this.active = Math.max(0, this.active - 1);
		const waiter = this.waiters.shift();
		if (waiter) {
			if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener("abort", waiter.onAbort);
			waiter.resolve();
		}
	}
	/**
	* Wait until a request may start, then reserve the slot.
	*/
	async acquire({ signal } = {}) {
		const startedAt = this.clock();
		await this.#acquireSlot(signal);
		let released = false;
		const release = () => {
			if (released) return;
			released = true;
			this.#releaseSlot();
		};
		try {
			for (;;) {
				if (signal?.aborted) throw new MarvisError(CODES.ABORTED);
				const now = this.clock();
				const { result } = await this.store.update((current) => {
					const draft = cloneState(current);
					const decision = admit({
						state: draft,
						config: this.config,
						accountId: this.accountId,
						now,
						random: this.random
					});
					if (decision.ok) return {
						state: commitAdmission({
							state: draft,
							config: this.config,
							accountId: this.accountId,
							now,
							jitter: decision.jitter
						}),
						result: decision
					};
					return {
						state: draft,
						result: decision
					};
				});
				if (result.ok) return {
					release,
					waitedMs: this.clock() - startedAt
				};
				if (result.code === CODES.COOLDOWN) throw new MarvisError(CODES.COOLDOWN, {
					detail: `cooldown ${result.retryAfterMs}ms`,
					retryAfterMs: result.retryAfterMs
				});
				if (result.code === CODES.RATE_LIMITED) throw new MarvisError(CODES.RATE_LIMITED, {
					detail: `rate limit ${result.retryAfterMs}ms`,
					retryAfterMs: result.retryAfterMs,
					retryable: true
				});
				if (this.clock() - startedAt > this.config.requestTimeoutMs) throw new MarvisError(CODES.TIMEOUT, { detail: "limiter wait exceeded requestTimeoutMs" });
				await this.#sleepAbortable(Math.max(0, result.waitMs), signal);
			}
		} catch (err) {
			release();
			throw err;
		}
	}
	async recordSuccess() {
		const now = this.clock();
		await this.store.update((current) => ({
			state: recordSuccess(current, {
				accountId: this.accountId,
				now
			}),
			result: null
		}));
	}
	async recordFailure(error) {
		const now = this.clock();
		const { result } = await this.store.update((current) => {
			const outcome = recordFailure(current, {
				accountId: this.accountId,
				now,
				error,
				config: this.config
			});
			return {
				state: outcome.state,
				result: outcome
			};
		});
		return result;
	}
	async snapshot() {
		const account = accountEntry(await this.store.read(), this.accountId);
		const today = dayKey(this.clock());
		const daily = account.daily429?.date === today ? account.daily429 : {
			date: today,
			count: 0
		};
		return {
			accountId: this.accountId,
			active: this.active,
			config: {
				limiterEnabled: this.config.limiterEnabled,
				maxConcurrent: this.config.maxConcurrent,
				minIntervalMs: this.config.minIntervalMs,
				jitterMs: this.config.jitterMs,
				maxRequestsPerMinute: this.config.maxRequestsPerMinute,
				backoffBaseMs: this.config.backoffBaseMs,
				backoffMaxMs: this.config.backoffMaxMs,
				rateLimitCircuitThreshold: this.config.rateLimitCircuitThreshold,
				cooldownStepsMs: this.config.cooldownStepsMs
			},
			account,
			today429: Number(daily.count) || 0,
			today429Date: today,
			storePath: this.store.path ?? null
		};
	}
	async reset() {
		const now = this.clock();
		await this.store.update((current) => {
			const next = cloneState(current);
			next.accounts[this.accountId] = emptyAccount();
			next.updatedAt = now;
			return {
				state: next,
				result: null
			};
		});
	}
};
//#endregion
export { Limiter, accountEntry, admit, backoffFor, commitAdmission, createLimiterStore, recordFailure, recordSuccess };
