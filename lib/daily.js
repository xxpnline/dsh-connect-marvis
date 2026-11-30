import { isRecord } from "./util.js";
import { stateDir, withStateLock, writeState } from "./state-store.js";
import { dayKey } from "./usage.js";
import { join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
//#region src/daily.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Daily snapshot (`<stateDir>/daily/<YYYY-MM-DD>.json`), PLAN §2.2/§2.9.
*
* Idempotent by design: the first `marvis daily` of a date creates the file; every later
* call that day returns `created:false` and leaves the file (and its mtime) untouched.
*
* The snapshot is NOT a sign-in record. Marvis exposes no sign-in/credit-claim API
* (docs/CHECKIN-REALITY.md), so `checkin.supported` is always false and the reason is
* spelled out in the payload instead of being silently omitted.
*
* Migrated verbatim from lib/daily.js — behavior unchanged, types added.
*/
const CHECKIN_REASON = "Marvis has no sign-in API";
const CHECKIN_EVIDENCE = "docs/CHECKIN-REALITY.md";
function dailyDir({ home, config, env = process.env } = {}) {
	return join(config?.stateDir || stateDir({
		home,
		env
	}), "daily");
}
/**
* Build the snapshot payload from already-collected data (pure; used by tests).
*/
function buildDailySnapshot({ date, account, wallet, usage, limiter, now = Date.now() } = {}) {
	const day = date ?? dayKey(now);
	const a = isRecord(account) ? account : void 0;
	const w = isRecord(wallet) ? wallet : void 0;
	const u = isRecord(usage) ? usage : void 0;
	const l = isRecord(limiter) ? limiter : void 0;
	return {
		version: 1,
		date: day,
		generatedAt: new Date(now).toISOString(),
		accountId: a?.id ?? a?.accountId ?? null,
		wallet: {
			avail: Number(w?.avail ?? 0),
			total: Number(w?.total ?? 0),
			used: Number(w?.used ?? 0),
			frozen: Number(w?.frozen ?? 0)
		},
		usage: {
			today: u?.today ?? null,
			last7: u?.last7 ?? 0,
			byAgentTag: u?.byAgentTag ?? {},
			source: u?.source ?? "none"
		},
		limiter: {
			cooldownUntil: Number(l?.cooldownUntil ?? 0),
			consecutiveRateLimits: Number(l?.consecutiveRateLimits ?? 0)
		},
		checkin: {
			supported: false,
			reason: CHECKIN_REASON,
			evidence: CHECKIN_EVIDENCE
		}
	};
}
/**
* Write today's snapshot exactly once.
*/
async function writeDailySnapshot({ home, env = process.env, config, date, account, wallet, usage, limiter, now = Date.now() } = {}) {
	const day = date ?? dayKey(now);
	const dir = dailyDir({
		home,
		config,
		env
	});
	const file = join(dir, `${day}.json`);
	return withStateLock(`${file}.lock`, async () => {
		if (existsSync(file)) return {
			created: false,
			path: file
		};
		mkdirSync(dir, { recursive: true });
		const payload = buildDailySnapshot({
			date: day,
			account,
			wallet,
			usage,
			limiter,
			now
		});
		writeState(file, payload);
		return {
			created: true,
			path: file,
			payload
		};
	});
}
//#endregion
export { CHECKIN_EVIDENCE, CHECKIN_REASON, buildDailySnapshot, dailyDir, writeDailySnapshot };
