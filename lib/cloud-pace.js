import { MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { readState, stateDir, updateState } from "./state-store.js";
import { join } from "node:path";
import { renameSync } from "node:fs";
//#region src/cloud-pace.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Cloud request pacing (v1.24).
*
* The gateway path has always gone through `Limiter` (minInterval + jitter + per-minute
* window + cooldown). The cloud path — the one that actually talks to a third-party endpoint
* whose risk control is triggered by request density — had none. The audit behind v1.24 found
* exactly that asymmetry: `grep -rl Limiter src/*.ts` matched `adapter.ts`, `limiter.ts`, and
* three console modules, but never `cloud-adapter.ts` or `cloud-client.ts`.
*
* This module is the cloud path's own gate. It is deliberately *not* `Limiter`:
*
*  - `Limiter` is per-account and owns cooldowns/exponential backoff, which is the wrong
*    hammer here — the endpoint refuses the whole machine, so pacing has to be machine-wide
*    and shared by every concurrent turn.
*  - `Limiter` reads and writes `limiter.json` on every admission. This gate sits in front of
*    a single request and only needs the last send time.
*
* One process-wide clock, persisted to `cloud-pace.json` so a restart does not hand the
* endpoint a fresh burst. Losing the state costs at most one early request, which is why a
* damaged file is rebuilt rather than fail-closed (same reasoning as `limiter.json` in v1.22).
*
* The pure functions own the arithmetic and never touch the filesystem, so tests can assert
* exact timing with an injected clock.
*/
/** Gap between the start of one cloud request and the start of the next. */
const CLOUD_MIN_INTERVAL_MS = 2e3;
/** Upper bound of the random extra delay added to every gap. */
const CLOUD_JITTER_MS = 600;
/** Rolling one-minute ceiling. Deliberately far below the observed trigger density. */
const CLOUD_MAX_PER_MINUTE = 12;
const MINUTE_MS = 6e4;
/**
* A server's `Retry-After` may legitimately be minutes long, but capping it protects two things:
* `setTimeout` overflows (and turns the wait loop into a state-file spin) past 2^31-1 ms, and a
* multi-day silent stall is indistinguishable from a dead provider to the user. Beyond a day a
* fresh 429 simply re-arms the pause.
*/
const MAX_RATE_LIMIT_MS = 1440 * 60 * 1e3;
/** Slack for minor clock nudges when validating a persisted 429 deadline against its duration. */
const RATE_LIMIT_SKEW_MS = 6e4;
const CLOUD_PACE_DEFAULTS = Object.freeze({
	paceMinIntervalMs: CLOUD_MIN_INTERVAL_MS,
	paceJitterMs: 600,
	paceMaxPerMinute: 12,
	paceEnabled: true
});
function numberOr(value, fallback, min, max) {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.max(min, Math.min(max, Math.trunc(num)));
}
/** Normalise a raw config object into pacing numbers. */
function normalizePaceConfig(raw) {
	const source = isRecord(raw) ? raw : {};
	const pick = (short, long) => source[long] === void 0 ? source[short] : source[long];
	return {
		paceMinIntervalMs: numberOr(pick("paceMinIntervalMs", "cloudMinIntervalMs"), CLOUD_PACE_DEFAULTS.paceMinIntervalMs, 0, 6e4),
		paceJitterMs: numberOr(pick("paceJitterMs", "cloudJitterMs"), CLOUD_PACE_DEFAULTS.paceJitterMs, 0, 1e4),
		paceMaxPerMinute: numberOr(pick("paceMaxPerMinute", "cloudMaxPerMinute"), CLOUD_PACE_DEFAULTS.paceMaxPerMinute, 1, 600),
		paceEnabled: (source.cloudPaceEnabled ?? source.paceEnabled) !== false
	};
}
/** An empty pace state: never sent, no bucket open. */
function emptyPaceState() {
	return {
		version: 1,
		lastSentAt: 0,
		nextAllowedAt: 0,
		rateLimitUntil: 0,
		rateLimitSetAt: 0,
		minuteStart: 0,
		minuteCount: 0,
		recent: []
	};
}
/** Read a persisted pace state, treating anything unreadable as "never sent". */
function normalizePaceState(raw) {
	const source = isRecord(raw) ? raw : {};
	return {
		version: 1,
		lastSentAt: Math.max(0, Number(source.lastSentAt) || 0),
		nextAllowedAt: Math.max(0, Number(source.nextAllowedAt) || 0),
		rateLimitUntil: Math.max(0, Number(source.rateLimitUntil) || 0),
		rateLimitSetAt: Math.max(0, Number(source.rateLimitSetAt) || 0),
		minuteStart: Math.max(0, Number(source.minuteStart) || 0),
		minuteCount: Math.max(0, Math.trunc(Number(source.minuteCount) || 0)),
		recent: normalizeRecent(source.recent)
	};
}
/**
* How many admission timestamps are kept.
*
* The ceiling is a few requests a minute; the cap exists so a state file cannot grow without
* bound if the ceiling is ever configured absurdly high, and so a corrupted array with a million
* entries cannot make every decision walk it.
*/
const PACER_RECENT_MAX = 300;
/**
* Read the trailing-window bookkeeping, dropping anything that is not a past timestamp.
*
* Junk here has to be dropped rather than repaired: a `NaN` in the array would make the
* comparison `at > windowStart` false (so it disappears harmlessly), but a string would compare
* lexically and a future stamp would stick to the end of the window forever.
*/
function normalizeRecent(raw) {
	if (!Array.isArray(raw)) return [];
	const out = [];
	for (const entry of raw) {
		const at = Number(entry);
		if (!Number.isFinite(at) || at <= 0) continue;
		out.push(at);
	}
	out.sort((a, b) => a - b);
	return out.length > PACER_RECENT_MAX ? out.slice(out.length - PACER_RECENT_MAX) : out;
}
/**
* Union two sets of admission times, keeping one copy of anything both sides saw.
*
* A restart that re-joined the shared clock mid-window would otherwise double-count its own
* admissions (they are in the file *and* in the private mirror) and throttle a machine that had
* nothing to apologise for.
*/
/**
* Drop one occurrence of `at`, the last one, leaving any duplicate alone.
*
* `lastIndexOf` rather than `filter`: two admissions can share a millisecond when the interval
* is configured to zero, and refunding one must not refund the other.
*/
function removeOnce(list, at) {
	const index = list.lastIndexOf(at);
	if (index < 0) return [...list];
	return [...list.slice(0, index), ...list.slice(index + 1)];
}
function mergeRecent(left, right) {
	if (right.length === 0) return [...left];
	const seen = /* @__PURE__ */ new Set();
	for (const at of left) seen.add(at);
	for (const at of right) seen.add(at);
	const out = [...seen].sort((a, b) => a - b);
	return out.length > PACER_RECENT_MAX ? out.slice(out.length - PACER_RECENT_MAX) : out;
}
/**
* Decide whether a cloud request may start now.
*
* The window is `nextAllowedAt`, written once per admission by `paceCommit`. Putting the whole
* wait in one field means the jitter drawn for request N is honoured exactly — recomputing it
* on every poll would let a caller wait out a big draw and then win a small one.
*
* Order matters: the per-minute ceiling is checked before the interval because its wait is
* derived from the bucket boundary rather than from an estimate.
*/
function paceDecision(input) {
	const state = normalizePaceState(input.state);
	const config = input.config;
	if (!config.paceEnabled) return {
		ok: true,
		waitMs: 0,
		reason: "disabled",
		jitter: 0
	};
	const rateLimitWait = trustedRateLimitWait(state, input.now);
	if (rateLimitWait > 0) return {
		ok: false,
		waitMs: rateLimitWait,
		reason: "rate-limit",
		jitter: 0
	};
	const windowStart = input.now - MINUTE_MS;
	const recent = state.recent.filter((at) => at > windowStart && at <= input.now);
	const oldest = recent[0];
	if (oldest !== void 0 && recent.length >= config.paceMaxPerMinute) return {
		ok: false,
		waitMs: Math.max(1, oldest + MINUTE_MS - input.now),
		reason: "rpm",
		jitter: 0
	};
	const bucketCount = !state.minuteStart || state.minuteStart > input.now || input.now - state.minuteStart >= MINUTE_MS ? 0 : state.minuteCount;
	if (state.recent.length === 0 && bucketCount >= config.paceMaxPerMinute) return {
		ok: false,
		waitMs: Math.max(1, state.minuteStart + MINUTE_MS - input.now),
		reason: "rpm",
		jitter: 0
	};
	const honestCeiling = config.paceMinIntervalMs + config.paceJitterMs;
	if (state.nextAllowedAt > input.now && state.nextAllowedAt - input.now <= honestCeiling) return {
		ok: false,
		waitMs: state.nextAllowedAt - input.now,
		reason: "interval",
		jitter: 0
	};
	const random = input.random ?? Math.random;
	return {
		ok: true,
		waitMs: 0,
		reason: "ok",
		jitter: config.paceJitterMs > 0 ? Math.min(config.paceJitterMs, Math.floor(random() * (config.paceJitterMs + 1))) : 0
	};
}
/**
* How long a persisted 429 deadline still requires, or 0 when it is absent/expired/untrustworthy.
*
* A `Retry-After` can legitimately be minutes long, so the interval's `honestCeiling` guard cannot
* be used here. Instead the recorded duration (`rateLimitUntil - rateLimitSetAt`) bounds the wait:
* if the clock rolled backwards, `until - now` would be far larger than the duration we actually
* published, and such a value is discarded rather than slept through. The slack absorbs small
* clock nudges without re-opening a paused gate a second early.
*/
function trustedRateLimitWait(state, now) {
	const until = state.rateLimitUntil;
	if (!(until > now)) return 0;
	const setAt = state.rateLimitSetAt;
	if (!(setAt > 0)) return 0;
	const duration = until - setAt;
	if (!(duration > 0) || duration > MAX_RATE_LIMIT_MS) return 0;
	const wait = until - now;
	if (wait > duration + RATE_LIMIT_SKEW_MS) return 0;
	return Math.min(wait, MAX_RATE_LIMIT_MS);
}
/** Apply one admission to the state. */
function paceCommit(input) {
	const next = normalizePaceState(input.state);
	const bucketExpired = !next.minuteStart || next.minuteStart > input.now || input.now - next.minuteStart >= MINUTE_MS;
	next.minuteStart = bucketExpired ? input.now : next.minuteStart;
	next.minuteCount = (bucketExpired ? 0 : next.minuteCount) + 1;
	next.lastSentAt = input.now;
	next.nextAllowedAt = input.now + input.config.paceMinIntervalMs + input.jitter;
	if (next.rateLimitUntil > 0 && next.rateLimitUntil <= input.now) {
		next.rateLimitUntil = 0;
		next.rateLimitSetAt = 0;
	}
	const windowStart = input.now - MINUTE_MS;
	next.recent = [...next.recent.filter((at) => at > windowStart && at <= input.now), input.now];
	if (next.recent.length > PACER_RECENT_MAX) next.recent = next.recent.slice(next.recent.length - PACER_RECENT_MAX);
	return next;
}
/** Where the pacing state lives. Mirrors `stateDir` so one setting moves both files. */
function pacePath(options = {}) {
	return join(stateDir({
		home: options.home,
		env: options.env
	}), "cloud-pace.json");
}
/**
* How long the gate stays on its private clock before trying the shared file again.
*
* Shorter than a minute so a transient lock (another instance writing) does not cost a whole
* session of cross-process coordination, long enough that a genuinely read-only state directory
* costs one retry per half minute rather than one per turn — each retry is a lock attempt with a
* 750 ms ceiling, and retrying it in front of every request would be slower than the pacing it
* is trying to enforce.
*/
const CLOUD_PACE_RECOVER_MS = 3e4;
/**
* Lock budget for the pacing gate's own state file.
*
* `withStateLock` defaults to 5 s, which is right for a state file whose contents matter (a
* lost usage increment is a lost number). Here the contents are a cache of "when did we last
* speak", and the caller is waiting in front of the first token of a conversation. Waiting 5 s
* to *maybe* learn that a slot is free is worse than sending one request early, so the gate
* gives the lock 750 ms and then falls back to process-local pacing.
*/
const CLOUD_PACE_LOCK_TIMEOUT_MS = 750;
/**
* Read the pace state, rebuilding a damaged file.
*
* Same reasoning as `limiter.json` (v1.22): a corrupt pacing file means "we forgot when we
* last sent", and the safe reading of that is "assume we just sent", not "stay blocked".
* The unreadable file is moved aside for a post-mortem — `updateState` reads inside its own
* lock and would throw on the same bytes, so healing has to happen before it.
*/
async function readPaceState(path) {
	try {
		return normalizePaceState(readState(path, emptyPaceState()));
	} catch {
		await quarantine(path);
		return emptyPaceState();
	}
}
/** Move an unreadable state file out of the way, best effort. */
async function quarantine(path) {
	try {
		renameSync(path, `${path}.corrupt-${Date.now()}`);
	} catch {}
}
function createCloudPaceStore(options = {}) {
	const path = pacePath(options);
	return {
		path,
		read: () => readPaceState(path),
		async update(mutate) {
			await readPaceState(path);
			let produced;
			await updateState(path, emptyPaceState(), (current) => {
				produced = mutate(normalizePaceState(current));
				return produced.state;
			}, { timeoutMs: 750 });
			return produced;
		}
	};
}
/**
* The gate the adapter awaits before its first byte goes out.
*
* One instance per process, created once in `index.ts` and handed to the adapter, so every
* concurrent turn queues on the same chain: two simultaneous turns cannot both read "the
* window is free" and fire together.
*/
var CloudPacer = class {
	store;
	config;
	clock;
	sleep;
	random;
	#queue = Promise.resolve();
	/**
	* Slots handed out but not yet settled.
	*
	* An id is not bookkeeping for its own sake: minting a request takes time (the beacon addon
	* signs it, the client reads a live cookie jar), and until v1.24.2 the gap between requests
	* was measured from the moment a slot was *reserved*, not from the moment bytes actually left.
	* On a slow turn that let two requests reach the endpoint closer together than the interval the
	* gate believed it was enforcing. Settling at send time is what makes our clock agree with the
	* endpoint's.
	*/
	#slots = /* @__PURE__ */ new Set();
	#nextSlotId = 1;
	/**
	* The admission timestamp each outstanding slot owns.
	*
	* Needed because a slot can be handed back unused (v1.24.11), and handing it back has to give
	* the minute back too. Without the timestamp the gate can only forget the reservation, not the
	* quota it consumed.
	*/
	#slotAt = /* @__PURE__ */ new Map();
	/** Set by `#admit` for the caller in `#waitTurn`; only ever read on the serialized path. */
	#admittedAt = 0;
	/**
	* In-memory mirror used only when the state file cannot be used.
	*
	* Pacing is an optimisation layered on top of a request that would otherwise succeed, so its
	* own bookkeeping must never be the reason a turn fails. A state directory that is read-only,
	* on a disconnected network drive, or briefly locked by another DSH instance used to surface
	* `MARVIS_STATE_LOCK_TIMEOUT` out of `acquire` and end the conversation. The fallback keeps a
	* process-local clock instead: spacing still holds within this process, and the only thing lost
	* is the cross-restart memory — which costs at most one early request.
	*/
	#localAt = 0;
	#localNextAllowedAt = 0;
	#localRateLimitUntil = 0;
	#localRateLimitSetAt = 0;
	#localMinuteStart = 0;
	#localMinuteCount = 0;
	/** The same trailing window, kept privately while the shared file is unreachable. */
	#localRecent = [];
	#degraded = false;
	/** When the gate may try the shared file again. Only meaningful while `#degraded`. */
	#recoverAt = 0;
	constructor(options = {}) {
		this.config = normalizePaceConfig(options.config ?? {});
		this.store = options.store ?? createCloudPaceStore({
			home: options.home,
			env: options.env
		});
		this.clock = options.clock ?? Date.now;
		this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => {
			setTimeout(resolve, ms);
		}));
		this.random = options.random ?? Math.random;
	}
	/**
	* Wait until this machine may speak again, then claim the slot.
	*
	* Serialised on `#queue` so N concurrent turns take N evenly spaced slots. A plain promise
	* chain cannot deadlock because every link settles; this caller's rejection is delivered to
	* it while the chain itself is reset to resolved for the next waiter.
	*/
	async acquire(signal) {
		const run = this.#queue.then(() => this.#waitTurn(signal));
		this.#queue = run.then(() => void 0, () => void 0);
		return run;
	}
	async #waitTurn(signal) {
		for (;;) {
			if (signal?.aborted) throw new PaceAborted();
			const now = this.clock();
			const result = await this.#admit(now);
			if (result.ok) {
				const id = this.#nextSlotId;
				this.#nextSlotId += 1;
				this.#slots.add(id);
				this.#slotAt.set(id, this.#admittedAt);
				return id;
			}
			await this.#sleepAbortable(result.waitMs, signal);
		}
	}
	/**
	* Claim one slot, preferring the shared file and falling back to this process's own clock.
	*
	* A `MarvisError` here means the state file is unreachable (lock timeout, corrupt directory,
	* read-only drive). Anything else is a programming error and is left to bubble: silently
	* degrading on an unexpected exception would hide a real bug behind "it just got faster".
	*/
	async #admit(now) {
		if (this.#degraded) {
			if (now < this.#recoverAt) return this.#admitLocally(now);
			const recovered = await this.#recover(now);
			if (recovered !== null) return recovered;
			this.#recoverAt = now + CLOUD_PACE_RECOVER_MS;
			return this.#admitLocally(now);
		}
		try {
			let admittedAt = 0;
			const { result } = await this.store.update((current) => {
				const decision = paceDecision({
					state: current,
					config: this.config,
					now,
					random: this.random
				});
				if (decision.ok) {
					const next = paceCommit({
						state: current,
						config: this.config,
						now,
						jitter: decision.jitter
					});
					admittedAt = next.recent[next.recent.length - 1] ?? now;
					return {
						state: next,
						result: decision
					};
				}
				return {
					state: current,
					result: decision
				};
			});
			this.#admittedAt = admittedAt;
			return result;
		} catch (err) {
			if (!(err instanceof MarvisError)) throw err;
			this.#degraded = true;
			this.#recoverAt = now + CLOUD_PACE_RECOVER_MS;
			return this.#admitLocally(now);
		}
	}
	/**
	* Try once to rejoin the shared clock, folding in what this process did while it was alone.
	*
	* Returns null when the file is still unreachable — the caller keeps the private clock and
	* pushes the next attempt out by `CLOUD_PACE_RECOVER_MS`. A non-`MarvisError` is a real bug
	* and is left to bubble, exactly as in `#admit`.
	*/
	async #recover(now) {
		try {
			const { result } = await this.store.update((current) => {
				const merged = this.#mergeLocal(current);
				const decision = paceDecision({
					state: merged,
					config: this.config,
					now,
					random: this.random
				});
				if (decision.ok) return {
					state: paceCommit({
						state: merged,
						config: this.config,
						now,
						jitter: decision.jitter
					}),
					result: decision
				};
				return {
					state: merged,
					result: decision
				};
			});
			this.#degraded = false;
			this.#localAt = 0;
			this.#localNextAllowedAt = 0;
			this.#localRateLimitUntil = 0;
			this.#localRateLimitSetAt = 0;
			this.#localMinuteStart = 0;
			this.#localMinuteCount = 0;
			this.#localRecent = [];
			return result;
		} catch (err) {
			if (!(err instanceof MarvisError)) throw err;
			return null;
		}
	}
	/**
	* Fold the private clock into the shared state before rejoining it.
	*
	* Two numbers have to survive the trip. The deadline `nextAllowedAt` keeps the interval this
	* process already promised from collapsing to "free now". The minute bucket matters more: a
	* degraded gate that sent ten requests in the current minute and then re-joined a file that
	* says zero would be allowed twelve more in the same minute — the exact burst the ceiling is
	* there to stop. Over-counting is the safe error here; the bucket rolls over on its own.
	*/
	#mergeLocal(current) {
		const merged = {
			version: 1,
			lastSentAt: Math.max(current.lastSentAt, this.#localAt),
			nextAllowedAt: Math.max(current.nextAllowedAt, this.#localNextAllowedAt),
			rateLimitUntil: Math.max(current.rateLimitUntil, this.#localRateLimitUntil),
			rateLimitSetAt: this.#localRateLimitUntil > current.rateLimitUntil ? this.#localRateLimitSetAt : current.rateLimitSetAt,
			minuteStart: current.minuteStart,
			minuteCount: current.minuteCount,
			recent: mergeRecent(current.recent, this.#localRecent)
		};
		if (this.#localMinuteCount > 0) {
			const sameWindow = merged.minuteStart > 0 && Math.abs(this.#localMinuteStart - merged.minuteStart) < MINUTE_MS;
			const localIsNewer = merged.minuteStart === 0 || this.#localMinuteStart - merged.minuteStart >= MINUTE_MS;
			if (sameWindow) {
				merged.minuteStart = Math.min(merged.minuteStart, this.#localMinuteStart);
				merged.minuteCount += this.#localMinuteCount;
			} else if (localIsNewer) {
				merged.minuteStart = this.#localMinuteStart;
				merged.minuteCount = this.#localMinuteCount;
			}
		}
		return merged;
	}
	/**
	* Report that a reserved slot has been used (or abandoned), and push the interval to now.
	*
	* `sent: false` means the request never went out — the reservation is simply dropped and the
	* deadline it already published lapses on its own. `sent: true` re-arms the interval from the
	* moment the bytes left, which is the whole reason this method exists.
	*
	* Never throws. It runs after the request has been minted but before it is sent; failing the
	* turn because a timing nudge could not be persisted would trade a millisecond of precision for
	* a lost answer. A `MarvisError` therefore degrades to the in-process mirror, and anything else
	* is swallowed for the same reason.
	*/
	async settle(id, sent = true) {
		if (!this.#slots.has(id)) return false;
		this.#slots.delete(id);
		if (!sent) {
			const at = this.#slotAt.get(id) ?? 0;
			this.#slotAt.delete(id);
			await this.#refundAdmission(at);
			return true;
		}
		this.#slotAt.delete(id);
		try {
			if (this.#degraded) {
				this.#armLocal(this.clock());
				return true;
			}
			await this.store.update((current) => {
				const now = this.clock();
				const jitter = Math.trunc(Math.max(0, Math.min(1, this.random())) * this.config.paceJitterMs);
				const nextAllowedAt = Math.max(current.nextAllowedAt, now + this.config.paceMinIntervalMs + jitter);
				return {
					state: {
						...current,
						lastSentAt: now,
						nextAllowedAt
					},
					result: null
				};
			});
		} catch (err) {
			if (err instanceof MarvisError) {
				this.#degraded = true;
				this.#armLocal(this.clock());
			}
		}
		return true;
	}
	/**
	* A 429 arrived: hold the machine-wide gate until the server's deadline.
	*
	* Without this, a rate limit only slowed DSH's own retry of one turn; every other concurrent
	* turn kept receiving slots at the normal cadence and the machine kept hammering the endpoint
	* that had just asked it to stop. Pushing `nextAllowedAt` makes the next `acquire()` on ANY turn
	* wait, and because DSH retries the whole `stream()` call that wait also covers the retry that
	* follows a 429 — including one aimed at a rotated account (the limit is machine-wide).
	*
	* Never throws: a 429 is already being reported to the user, and a bookkeeping failure here
	* must not replace that error. The degraded mirror is armed with the same deadline so a later
	* `#mergeLocal` cannot collapse it when the shared file becomes reachable again.
	*/
	async noteRateLimit(retryAfterMs, now) {
		if (!Number.isFinite(retryAfterMs) || retryAfterMs <= 0) return false;
		const at = now ?? this.clock();
		const deadline = at + Math.min(retryAfterMs, MAX_RATE_LIMIT_MS);
		if (this.#degraded) {
			this.#localNextAllowedAt = Math.max(this.#localNextAllowedAt, deadline);
			this.#localRateLimitUntil = Math.max(this.#localRateLimitUntil, deadline);
			this.#localRateLimitSetAt = Math.max(this.#localRateLimitSetAt, at);
			return true;
		}
		try {
			await this.store.update((current) => ({
				state: {
					...current,
					nextAllowedAt: Math.max(current.nextAllowedAt, deadline),
					rateLimitUntil: Math.max(current.rateLimitUntil, deadline),
					rateLimitSetAt: current.rateLimitUntil >= deadline ? current.rateLimitSetAt : at
				},
				result: null
			}));
			return true;
		} catch (err) {
			if (err instanceof MarvisError) {
				this.#degraded = true;
				this.#recoverAt = at + CLOUD_PACE_RECOVER_MS;
				this.#localNextAllowedAt = Math.max(this.#localNextAllowedAt, deadline);
				this.#localRateLimitUntil = Math.max(this.#localRateLimitUntil, deadline);
				this.#localRateLimitSetAt = Math.max(this.#localRateLimitSetAt, at);
			}
			return false;
		}
	}
	/**
	* Give back the minute a slot consumed, because the request it was reserving never went out.
	*
	* Never throws, for the same reason `settle` does not: it runs on the failure path of a request
	* that is already reporting its own error, and a bookkeeping failure here must not replace it.
	*/
	async #refundAdmission(at) {
		if (!(at > 0)) return;
		if (this.#degraded) {
			this.#localRecent = removeOnce(this.#localRecent, at);
			if (this.#localMinuteCount > 0) this.#localMinuteCount -= 1;
			return;
		}
		try {
			await this.store.update((current) => ({
				state: {
					...current,
					recent: removeOnce(current.recent, at),
					minuteCount: Math.max(0, current.minuteCount - 1)
				},
				result: null
			}));
		} catch (err) {
			if (err instanceof MarvisError) this.#degraded = true;
		}
	}
	/** Re-arm the in-process mirror; used by both the degraded path and a failed settle. */
	#armLocal(now) {
		this.#localAt = now;
		this.#localNextAllowedAt = Math.max(this.#localNextAllowedAt, now + this.config.paceMinIntervalMs);
		if (this.#localRateLimitUntil > 0 && this.#localRateLimitUntil <= now) {
			this.#localRateLimitUntil = 0;
			this.#localRateLimitSetAt = 0;
		}
	}
	/** The degraded path: identical arithmetic, private state, never touches the disk. */
	#admitLocally(_ignored) {
		const now = this.clock();
		const state = {
			version: 1,
			lastSentAt: this.#localAt,
			nextAllowedAt: this.#localNextAllowedAt,
			rateLimitUntil: this.#localRateLimitUntil,
			rateLimitSetAt: this.#localRateLimitSetAt,
			minuteStart: this.#localMinuteStart,
			minuteCount: this.#localMinuteCount,
			recent: this.#localRecent
		};
		const decision = paceDecision({
			state,
			config: this.config,
			now,
			random: this.random
		});
		if (!decision.ok) return decision;
		const committed = paceCommit({
			state,
			config: this.config,
			now,
			jitter: decision.jitter
		});
		this.#admittedAt = committed.recent[committed.recent.length - 1] ?? now;
		this.#localAt = committed.lastSentAt;
		this.#localNextAllowedAt = committed.nextAllowedAt;
		this.#localRateLimitUntil = committed.rateLimitUntil;
		this.#localRateLimitSetAt = committed.rateLimitSetAt;
		this.#localMinuteStart = committed.minuteStart;
		this.#localMinuteCount = committed.minuteCount;
		this.#localRecent = committed.recent;
		return decision;
	}
	async #sleepAbortable(ms, signal) {
		if (!signal) return this.sleep(Math.max(0, ms));
		if (signal.aborted) throw new PaceAborted();
		await new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				signal.removeEventListener("abort", onAbort);
				resolve();
			}, Math.max(0, ms));
			const onAbort = () => {
				clearTimeout(timer);
				reject(new PaceAborted());
			};
			signal.addEventListener("abort", onAbort, { once: true });
		});
	}
	/** Read the current pacing picture for the console. Never throws. */
	async snapshot() {
		let state;
		try {
			state = await this.store.read();
		} catch {
			state = emptyPaceState();
		}
		const now = this.clock();
		const decision = paceDecision({
			state,
			config: this.config,
			now,
			random: () => 0
		});
		return {
			state,
			config: this.config,
			waitMs: decision.ok ? 0 : decision.waitMs
		};
	}
};
/** Thrown when the caller cancels while waiting for a slot; mapped to ABORTED by the adapter. */
var PaceAborted = class extends Error {
	constructor() {
		super("cloud pacing wait aborted");
		this.name = "PaceAborted";
	}
};
//#endregion
export { CLOUD_JITTER_MS, CLOUD_MAX_PER_MINUTE, CLOUD_MIN_INTERVAL_MS, CLOUD_PACE_DEFAULTS, CLOUD_PACE_LOCK_TIMEOUT_MS, CLOUD_PACE_RECOVER_MS, CloudPacer, PaceAborted, createCloudPaceStore, emptyPaceState, normalizePaceConfig, normalizePaceState, paceCommit, paceDecision, pacePath, readPaceState };
