import { CODES, MarvisError } from "./errors.js";
import { STATE_DEFAULTS, readState, stateDir } from "./state-store.js";
import { checkBudget as checkBudget$1, localDayKey, migrateBudget } from "./usage.js";
import { join } from "node:path";
//#region src/budget.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Local daily token budget gate (P1 slice of PLAN §2.9).
*
* P1 only needs the *read* side: the adapter must refuse a turn before contacting
* Marvis once `budgetDailyTokens` is spent. Usage accounting (turn/7-day aggregates)
* lands in P3, which will own `usage.json` writes; keeping the gate here now means the
* adapter never imports a half-built usage module.
*
* Migrated verbatim from lib/budget.js — behavior unchanged, types added.
* The `cost = input + cached + output` bookkeeping lives in usage.js and is NOT duplicated here.
*/
function usagePath({ home, config, env = process.env }) {
	return join(config.stateDir || stateDir({
		home,
		env
	}), "usage.json");
}
/**
* The day the counter belongs to. Local, not UTC (v1.24.29): a daily allowance that rolls over
* at 08:00 local is a different feature from the one the setting promises.
*/
function todayKey(now = Date.now()) {
	return localDayKey(now);
}
/**
* Read today's budget consumption without throwing on a missing file.
*/
function readBudget({ home, config, env = process.env, now = Date.now() }) {
	const file = usagePath({
		home,
		config,
		env
	});
	let state;
	try {
		state = readState(file, STATE_DEFAULTS.usage);
	} catch (err) {
		if (err instanceof MarvisError && err.code === CODES.STATE_CORRUPT && config.budgetFailClosed !== true) state = STATE_DEFAULTS.usage;
		else throw err;
	}
	const date = todayKey(now);
	if (state.budget === void 0) {} else if (state.budget === null || typeof state.budget !== "object" || Array.isArray(state.budget)) {
		if (config.budgetFailClosed !== false) throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${file}: budget is not an object` });
	} else {
		const raw = state.budget;
		const badDate = raw.date !== void 0 && typeof raw.date !== "string";
		const badUsed = raw.usedTokens !== void 0 && (typeof raw.usedTokens !== "number" || !Number.isFinite(raw.usedTokens));
		if ((badDate || badUsed) && config.budgetFailClosed !== false) throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${file}: budget.date/usedTokens have the wrong type` });
	}
	const migrated = migrateBudget(state, now);
	const usedTokens = Math.max(0, Math.floor(migrated.usedTokens));
	const limit = Math.max(0, Math.floor(Number(config.budgetDailyTokens) || 0));
	const unlimited = limit <= 0;
	const shapes = state;
	const day = shapes.localDays?.[date] ?? shapes.days?.[date];
	return {
		path: file,
		date,
		usedTokens,
		limit,
		remaining: unlimited ? 0 : Math.max(0, limit - usedTokens),
		unlimited,
		rule: migrated.rule ?? "input+output",
		inputTokens: Number(day?.input) || 0,
		outputTokens: Number(day?.output) || 0,
		cachedTokens: Number(day?.cached) || 0,
		ledgerTokens: Number(day?.total) || 0
	};
}
/**
* Fail-closed budget gate. Throws `MARVIS_BUDGET_EXCEEDED` (mapped to DSH `QUOTA`) when
* today's usage already reached the configured limit.
*/
function checkBudget(options) {
	if (options.config.budgetEnabled === false) return {
		ok: true,
		skipped: true,
		date: todayKey(options.now),
		usedTokens: 0,
		limit: options.config.budgetDailyTokens,
		remaining: options.config.budgetDailyTokens
	};
	const info = readBudget(options);
	return {
		...checkBudget$1({
			state: { budget: {
				date: info.date,
				usedTokens: info.usedTokens
			} },
			config: {
				...options.config,
				budgetDailyTokens: info.limit
			},
			now: options.now ?? Date.now()
		}),
		path: info.path,
		usedTokens: info.usedTokens,
		limit: info.limit
	};
}
//#endregion
export { checkBudget, readBudget, todayKey, usagePath };
