import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { STATE_DEFAULTS, readState, stateDir, updateState, withStateLock, writeState } from "./state-store.js";
import { Gateway } from "./gateway.js";
import { summarizeWallet } from "./wallet.js";
//#region src/usage.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Usage accounting (P3): gateway `token.usage_logs` normalization, per-turn budget
* bookkeeping and the 7-day summary used by `stats` / `daily` / `doctor`.
*
* Money rule: the LEDGER records `input + cacheRead + output` — all three are real
* traffic and the trend chart must not lose the cached mass. The BUDGET gate counts
* `input + output` only: cache reads are the same prompt re-sent, they cost a fraction of
* fresh input upstream, and charging them at 1:1 grew the counter to ~97% cache in a long
* conversation while the wallet had barely moved (v1.17, measured below). A counter that
* refuses a turn Marvis would have served for pennies is a false limit, not a guard.
*
* The two numbers are computed separately and never derived from one another.
*
* Locking rule (PLAN §2.9): `recordTurnUsage` and the budget gate both go through the
* SAME `usage.json.lock`. Two independent locks would let two concurrent turns each read
* a stale budget and overshoot the daily limit.
*
* The state file is `<stateDir>/usage.json` and follows PLAN §2.2:
* `{version, updatedAt, days:{YYYY-MM-DD:{input,output,cached,total,byAgentTag,source}},
*   lastWallet, walletBaseline, budget:{date,usedTokens}}`.
*
* Migrated verbatim from lib/usage.js (v0.5.1) — behavior unchanged, types added.
*/
const USAGE_FILE = "usage.json";
/** Local guard for the dynamic JSON state this module reads and writes. */
/**
* Stricter guard for the fields this module itself writes.
*
* An array passes `isRecord` -- it is an object -- and that is the right answer to "did
* JSON.parse give me something" but the wrong answer to "is this the field I wrote". Arrays are
* where the shapes diverge most quietly: `JSON.stringify` drops named keys set on an array, and
* `Object.entries` turns `[a, b]` into index keys, so a `days` or `budget` that became `[]`
* survives as a thing that looks present and behaves empty.
*/
function isPlainRecord(value) {
	return isRecord(value) && !Array.isArray(value);
}
function dayKey(now = Date.now()) {
	return new Date(now).toISOString().slice(0, 10);
}
/**
* The calendar day as this machine's clock reads it (v1.24.29).
*
* `dayKey` is UTC, which is the right key for a file nobody looks at and the wrong key for a
* number labelled 今日. On a UTC+8 machine the two disagree for eight hours a day: at 07:30 local
* `dayKey` still says yesterday, so the card shows the previous day's total; at 08:00 it drops to
* near zero even though the user has been working since nine the night before. The ledger day
* has to be the day the person is living in.
*
* `offsetMinutes` is minutes east of UTC and defaults to this machine's own offset at `now`. It is
* injectable so a test can ask about a fixed zone without controlling the runner's `TZ`.
*/
function localDayKey(now = Date.now(), offsetMinutes) {
	const offset = Number.isFinite(offsetMinutes) ? Number(offsetMinutes) : -new Date(now).getTimezoneOffset();
	return new Date(now + offset * 6e4).toISOString().slice(0, 10);
}
/**
* The budget rule this build writes. A stored counter without this marker was written by
* the old cache-inclusive rule and must be rebuilt once (see `migrateBudget`).
*/
const BUDGET_RULE = "input+output";
/**
* Which calendar the counter's `date` belongs to (v1.24.29). Absent means the counter was
* stamped with a UTC date; `migrateBudget` rebuilds it once against the local bucket.
*/
const BUDGET_BASIS = "local-day";
/**
* The today-counter as the current rule would have counted it.
*
* A pre-v1.17 file has no `rule` marker and its number includes cache reads. Rebuilding it
* from `days[today].input + days[today].output` is exact, not an estimate: every turn that
* ever advanced the counter also wrote its input/output into that day entry. A file whose
* counter belongs to a different day is simply reset, exactly as `checkBudget` would.
*/
function migrateBudget(state, now = Date.now()) {
	const today = localDayKey(now);
	const file = isPlainRecord(state) ? state : {};
	const rawBudget = isPlainRecord(file.budget) ? file.budget : {};
	const rawDays = isPlainRecord(file.days) ? file.days : {};
	const rawLocal = isPlainRecord(file.localDays) ? file.localDays : void 0;
	const sameDay = rawBudget.date === today;
	const stored = sameDay ? num(rawBudget.usedTokens) : 0;
	if (sameDay && rawBudget.rule === "input+output" && rawBudget.basis === "local-day") return {
		date: today,
		usedTokens: stored,
		rule: BUDGET_RULE,
		changed: false
	};
	const local = rawLocal?.[today];
	const legacy = rawDays[today];
	const day = isPlainRecord(local) ? local : isPlainRecord(legacy) ? legacy : void 0;
	const rebuilt = day === void 0 ? stored : num(day.input) + num(day.output);
	return {
		date: today,
		usedTokens: rebuilt,
		rule: BUDGET_RULE,
		changed: !sameDay || !(day === void 0 && sameDay) && rebuilt !== stored || rawBudget.rule !== "input+output" || rawBudget.basis !== "local-day"
	};
}
/**
* Empty usage state. Kept separate from `STATE_DEFAULTS.usage` so callers can build a
* fixture without importing the store.
*/
function emptyUsageState() {
	return {
		version: 1,
		updatedAt: 0,
		days: {},
		localDays: {},
		lastWallet: null,
		walletBaseline: null,
		budget: {
			date: "",
			usedTokens: 0
		}
	};
}
function usagePath({ home, config, env = process.env } = {}) {
	return `${config?.stateDir || stateDir({
		home,
		env
	})}/${USAGE_FILE}`;
}
function num(value) {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : 0;
}
function dayEntry(date, source = "usage_logs") {
	return {
		input: 0,
		output: 0,
		cached: 0,
		total: 0,
		byAgentTag: {},
		source,
		date
	};
}
function extractItems(raw) {
	if (Array.isArray(raw)) return raw;
	if (!isRecord(raw)) return [];
	for (const key of [
		"items",
		"logs",
		"list",
		"days",
		"data"
	]) if (Array.isArray(raw[key])) return raw[key];
	return [];
}
/**
* Normalize the gateway's sparse, string-typed usage items.
*
* Real shape (measured 2026-11-23, `scripts/fixtures/usage-logs.json`):
* 20 items, only 6 dates, every value a string:
* `{agent_tag,input_tokens,log_date,output_tokens,total_tokens}`.
* Tolerates the wrapper arrays PLAN §2.9 lists (`items|logs|list|days|data`) and both
* snake_case and camelCase fields.
*/
function normalizeUsageLogs(raw, { now = Date.now() } = {}) {
	const days = {};
	for (const item of extractItems(raw)) {
		if (!isRecord(item)) continue;
		const date = String(item.log_date ?? item.date ?? "").slice(0, 10);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
		const input = num(item.input_tokens ?? item.inputTokens ?? item.input);
		const output = num(item.output_tokens ?? item.outputTokens ?? item.output);
		const cached = num(item.cached_tokens ?? item.cachedTokens ?? item.cached);
		const total = num(item.total_tokens ?? item.totalTokens ?? item.total) || input + output;
		const tag = String(item.agent_tag ?? item.agentTag ?? "default") || "default";
		const entry = days[date] ??= dayEntry(date);
		entry.input += input;
		entry.output += output;
		entry.cached += cached;
		entry.total += total;
		entry.byAgentTag[tag] = (entry.byAgentTag[tag] ?? 0) + total;
	}
	return {
		version: 1,
		updatedAt: new Date(now).toISOString(),
		days
	};
}
/** Narrow `response?.payload ?? response?.ack?.data` without assuming its shape. */
function responsePayload(response) {
	if (!isRecord(response)) return void 0;
	const payload = response.payload;
	if (payload !== null && payload !== void 0) return payload;
	const ack = response.ack;
	if (isRecord(ack)) return ack.data;
}
/**
* Ask the gateway for `token.usage_logs`. The request takes `{}` — measured on
* 2026-11-23: `{}` succeeds, other payloads are rejected.
*/
async function fetchUsageLogs({ host = "127.0.0.1", port = 10123, token, timeoutMs = 1e4, gatewayFactory } = {}) {
	if (!token) throw new MarvisError(CODES.AUTH, { detail: "no gateway token" });
	const gateway = (gatewayFactory ?? ((options) => new Gateway(options)))({
		host,
		port,
		token,
		connectTimeoutMs: timeoutMs
	});
	try {
		await gateway.connect();
		const payload = responsePayload(await gateway.request("token.usage_logs", {}, { timeoutMs })) ?? {};
		return {
			raw: payload,
			items: extractItems(payload).length,
			...normalizeUsageLogs(payload)
		};
	} finally {
		await gateway.close?.();
	}
}
/**
* Normalise whatever is on disk into the shape this module writes back.
*
* A `days` that is present and the wrong shape always refuses here -- writers, reporting readers and
* the pre-turn gate alike.
*
* This started out asymmetric: the gate tolerated a broken day table on the argument that it says
* nothing about how much of today's budget is spent. That argument was wrong in a way only a
* combination shows. With `days` tolerated, the gate answered "0 spent"; then `recordTurnUsage`
* threw on the same file for the same reason, so `budget.usedTokens` never advanced. Three turns in
* a row reported `used: 0` and the daily cap was silently unenforced -- the one invariant this
* module exists to keep. Refusing the turn is the only answer that keeps it: a cap that cannot be
* counted cannot be enforced, so the turn does not run.
*/
function ensureUsageState(state) {
	const base = emptyUsageState();
	if (!isPlainRecord(state)) return base;
	const badDays = daysShapeError(state);
	if (badDays !== null) throw new MarvisError(CODES.STATE_CORRUPT, { detail: badDays });
	return {
		version: 1,
		updatedAt: state.updatedAt ?? 0,
		days: isPlainRecord(state.days) ? state.days : base.days,
		localDays: isPlainRecord(state.localDays) ? state.localDays : {},
		lastWallet: state.lastWallet ?? null,
		walletBaseline: state.walletBaseline ?? null,
		budget: isPlainRecord(state.budget) ? state.budget : base.budget
	};
}
/**
* Add one finished turn to `usage.json` and to today's budget, under the usage lock.
*
* `cost = input + output` is what the budget gate is charged. `total = input + cached +
* output` is what the day entry records, so the trend chart keeps seeing the cached mass
* and the two numbers can no longer be confused for one another.
*/
async function recordTurnUsage({ file, tokens = {}, accountId, now = Date.now(), attribution, timeoutMs }) {
	const input = num(tokens.input ?? tokens.inputTokens);
	const cached = num(tokens.cacheRead ?? tokens.cacheReadTokens);
	const output = num(tokens.output ?? tokens.outputTokens);
	const cost = input + output;
	const total = input + cached + output;
	const utcDate = dayKey(now);
	const date = localDayKey(now);
	await updateState(file, emptyUsageState(), (state) => {
		const next = ensureUsageState(state);
		const entry = next.days[utcDate] ??= dayEntry(utcDate, "local");
		const seed = date === utcDate && isPlainRecord(next.days[utcDate]) ? next.days[utcDate] : void 0;
		const localEntry = next.localDays[date] ??= seed === void 0 ? dayEntry(date, "local") : {
			...seed,
			date,
			byAgentTag: { ...seed.byAgentTag ?? {} }
		};
		for (const target of [entry, localEntry]) {
			target.input += input;
			target.cached += cached;
			target.output += output;
			target.total += total;
			if (accountId) target.accountId = accountId;
			if (attribution) target.byAgentTag[attribution] = (target.byAgentTag[attribution] ?? 0) + total;
		}
		const carried = next.budget.date === date && next.budget.rule === "input+output" && next.budget.basis === "local-day" ? next.budget : void 0;
		const usedTokens = carried !== void 0 ? num(carried.usedTokens) + cost : num(localEntry.input) + num(localEntry.output);
		next.budget = {
			date,
			usedTokens,
			rule: BUDGET_RULE,
			basis: BUDGET_BASIS
		};
		next.updatedAt = new Date(now).toISOString();
		return next;
	}, {
		lockPath: `${file}.lock`,
		timeoutMs
	});
	return {
		date,
		cost,
		total,
		input,
		cached,
		output
	};
}
/**
* Why a usage file cannot be trusted to carry a budget, or null when it can.
*
* A missing field is an older file and stays tolerated. A field that is present and the wrong
* shape is not: reading it as "nothing spent" would un-spend the day, and this is the gate that
* decides whether a request may run, so that mistake is the expensive one.
*/
function budgetShapeError(state) {
	if (!isPlainRecord(state)) return null;
	const raw = state.budget;
	if (raw === void 0) return null;
	if (!isPlainRecord(raw)) return "budget is not an object";
	const badDate = raw.date !== void 0 && typeof raw.date !== "string";
	const badUsed = raw.usedTokens !== void 0 && (typeof raw.usedTokens !== "number" || !Number.isFinite(raw.usedTokens));
	if (badDate || badUsed) return "budget.date/usedTokens have the wrong type";
	return null;
}
/**
* Why a usage file cannot be trusted to carry the day table, or null when it can.
*
* Same rule as the budget, different consequence. A broken `days` cannot un-spend anything --
* the budget is its own field -- so it must not refuse a turn (see `ensureUsageState`). It must
* not be overwritten either: `recordTurnUsage` writes the whole state back, and an array or a
* string read as "no days" would be replaced by an empty table on the next finished turn, which
* is the one thing worse than reporting the damage.
*/
function daysShapeError(state) {
	if (!isPlainRecord(state)) return null;
	const raw = state.days;
	if (raw === void 0) return null;
	if (!isPlainRecord(raw)) return "days is not an object";
	const local = state.localDays;
	if (local === void 0) return null;
	return isPlainRecord(local) ? null : "localDays is not an object";
}
/**
* Pure daily-budget decision (PLAN §2.9 signature).
*
* `budgetFailClosed === false` turns "limit reached" into a warning instead of a hard
* failure; that is the optimistic mode an operator can opt into knowingly.
*/
function checkBudget({ state, config, now = Date.now() }) {
	const limit = num(config?.budgetDailyTokens);
	if (config?.budgetEnabled === false) return {
		ok: true,
		skipped: true,
		used: 0,
		limit,
		remaining: limit
	};
	const shape = budgetShapeError(state);
	if (shape !== null && config?.budgetFailClosed !== false) throw new MarvisError(CODES.STATE_CORRUPT, { detail: shape });
	const budget = migrateBudget(state, now);
	const today = budget.date;
	const used = budget.usedTokens;
	if (!(limit > 0)) return {
		ok: true,
		skipped: true,
		unlimited: true,
		used,
		limit: 0,
		remaining: 0,
		date: today
	};
	const remaining = Math.max(0, limit - used);
	if (used >= limit) {
		if (config?.budgetFailClosed === false) return {
			ok: true,
			over: true,
			used,
			limit,
			remaining: 0,
			date: today
		};
		throw new MarvisError(CODES.BUDGET_EXCEEDED, { detail: `${used}/${limit} tokens (${today})` });
	}
	return {
		ok: true,
		used,
		limit,
		remaining,
		date: today
	};
}
/**
* Read `usage.json` under the same lock and run the budget gate. The lock is held only
* for the read, which is enough because every writer goes through the same lock file.
*/
async function checkBudgetFile({ home, config, env = process.env, now = Date.now() }) {
	const file = usagePath({
		home,
		config,
		env
	});
	let state = void 0;
	await withStateLock(`${file}.lock`, () => {
		state = readState(file, emptyUsageState());
	});
	const shape = budgetShapeError(state);
	if (shape !== null && config?.budgetFailClosed !== false) throw new MarvisError(CODES.STATE_CORRUPT, { detail: shape });
	const daysShape = daysShapeError(state);
	if (daysShape !== null && config?.budgetFailClosed !== false) throw new MarvisError(CODES.STATE_CORRUPT, { detail: daysShape });
	if (isPlainRecord(state)) {
		if (state.localDays !== void 0 && !isPlainRecord(state.localDays)) delete state.localDays;
		const migrated = migrateBudget(state, now);
		const storedBudget = isPlainRecord(state.budget) ? state.budget : void 0;
		if (storedBudget === void 0 || storedBudget.date !== migrated.date || num(storedBudget.usedTokens) !== migrated.usedTokens || storedBudget.rule !== migrated.rule) {
			try {
				await updateState(file, emptyUsageState(), (current) => {
					const next = ensureUsageState(current);
					const value = migrateBudget(next, now);
					next.budget = {
						date: value.date,
						usedTokens: value.usedTokens,
						rule: value.rule
					};
					next.updatedAt = new Date(now).toISOString();
					return next;
				}, { lockPath: `${file}.lock` });
			} catch {}
			state = {
				...state,
				budget: {
					date: migrated.date,
					usedTokens: migrated.usedTokens,
					rule: migrated.rule
				}
			};
		}
	}
	return checkBudget({
		state: ensureUsageState(state),
		config,
		now
	});
}
/**
* 7-day (default) summary for `stats`. Sparse dates are expected: the gateway only
* returns days that have usage, so `days` is a windowed view, not a dense calendar.
*
* `estimatedDaysLeft` is `avail / max(1, 7-day average)`; with fewer than 2 observed days
* in the window it returns `null` instead of extrapolating from one day.
*/
function summarizeUsage(state, { days = 7, now = Date.now(), quotaLowPct } = {}) {
	const safe = ensureUsageState(state);
	const span = Math.max(1, Math.floor(Number(days) || 7));
	const todayKeyValue = localDayKey(now);
	const start = (/* @__PURE__ */ new Date(Date.parse(`${todayKeyValue}T00:00:00.000Z`) - (span - 1) * 864e5)).toISOString().slice(0, 10);
	const merged = {
		...safe.days,
		...safe.localDays
	};
	const rows = [];
	const byAgentTag = {};
	let last7 = 0;
	let observedDays = 0;
	for (const [date, entry] of Object.entries(merged)) {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
		if (date < start || date > todayKeyValue) continue;
		const total = num(entry.total);
		rows.push({
			date,
			input: num(entry.input),
			output: num(entry.output),
			cached: num(entry.cached),
			total,
			source: entry.source ?? "usage_logs",
			byAgentTag: { ...entry.byAgentTag ?? {} }
		});
		last7 += total;
		if (total > 0) observedDays += 1;
		for (const [tag, value] of Object.entries(entry.byAgentTag ?? {})) byAgentTag[tag] = (byAgentTag[tag] ?? 0) + num(value);
	}
	rows.sort((a, b) => a.date < b.date ? 1 : -1);
	const todayRow = rows.find((row) => row.date === todayKeyValue);
	const wallet = safe.lastWallet ?? null;
	const source = rows.some((row) => row.source === "usage_logs") ? "usage_logs" : wallet ? "wallet_delta" : "none";
	let today = todayRow ? todayRow.total : null;
	if (today === null && wallet) {
		const baseline = safe.walletBaseline;
		if (baseline && baseline.date === todayKeyValue && Number.isFinite(Number(baseline.used))) {
			const delta = num(wallet.used) - num(baseline.used);
			if (Number.isFinite(delta) && delta >= 0) today = delta;
		}
	}
	const avg = last7 / span;
	const walletSummary = summarizeWallet(wallet ? {
		avail: num(wallet.avail),
		total: num(wallet.total),
		used: num(wallet.used)
	} : null, {
		avgDaily: avg,
		observedDays,
		now,
		quotaLowPct
	});
	return {
		days: rows,
		today,
		last7,
		byAgentTag,
		observedDays,
		remainingPct: walletSummary.remainingPct,
		estimatedDaysLeft: walletSummary.estimatedDaysLeft,
		lowQuota: walletSummary.lowQuota,
		source,
		window: {
			days: span,
			start,
			end: todayKeyValue
		}
	};
}
/**
* Merge freshly fetched gateway logs into the stored state (fetched days win).
*/
async function mergeUsageLogs({ home, config, env = process.env, normalized, now = Date.now() }) {
	const file = usagePath({
		home,
		config,
		env
	});
	await updateState(file, emptyUsageState(), (state) => {
		const next = ensureUsageState(state);
		for (const [date, entry] of Object.entries(normalized?.days ?? {})) next.days[date] = {
			...dayEntry(date),
			...entry,
			source: "usage_logs"
		};
		next.lastSource = "usage_logs";
		next.updatedAt = new Date(now).toISOString();
		return next;
	}, { lockPath: `${file}.lock` });
	return file;
}
/**
* Remember the wallet and today's starting `used` so the wallet-delta fallback has a
* baseline. Called by `stats` / `daily` after a successful wallet read.
*/
async function rememberWallet({ home, config, env = process.env, wallet, now = Date.now() }) {
	const file = usagePath({
		home,
		config,
		env
	});
	const date = dayKey(now);
	await updateState(file, emptyUsageState(), (state) => {
		const next = ensureUsageState(state);
		next.lastWallet = {
			avail: num(wallet.avail),
			total: num(wallet.total),
			used: num(wallet.used),
			at: now
		};
		if (!next.walletBaseline || next.walletBaseline.date !== date) next.walletBaseline = {
			date,
			used: num(wallet.used)
		};
		next.updatedAt = new Date(now).toISOString();
		return next;
	}, { lockPath: `${file}.lock` });
	return file;
}
/** Read the stored usage file (missing → empty state). */
function readUsage({ home, config, env = process.env }) {
	return ensureUsageState(readState(usagePath({
		home,
		config,
		env
	}), emptyUsageState()));
}
/** Overwrite usage state (tests / repair tooling). */
function writeUsageFile({ home, config, env = process.env, state }) {
	return writeState(usagePath({
		home,
		config,
		env
	}), ensureUsageState(state));
}
//#endregion
export { BUDGET_BASIS, BUDGET_RULE, STATE_DEFAULTS, USAGE_FILE, checkBudget, checkBudgetFile, dayKey, emptyUsageState, fetchUsageLogs, localDayKey, mergeUsageLogs, migrateBudget, normalizeUsageLogs, readUsage, recordTurnUsage, rememberWallet, summarizeUsage, usagePath, writeUsageFile };
