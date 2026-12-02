import { CODES, MarvisError, messageFor } from "./errors.js";
import { normalizeWallet, summarizeWallet } from "./wallet.js";
import { checkBudget, dayKey, localDayKey, migrateBudget } from "./usage.js";
import { Limiter } from "./limiter.js";
import { safeMessage, warning } from "./web-routes-util.js";
//#region src/web-routes-views.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Projections for `/marvis/summary` (PLAN-UI §2.2): wallet, budget, accounts and
* limiter views. Kept separate from the route handlers so their line budgets hold
* (U1-R6 split); all credential strings pass through `safeMessage` before leaving.
*/
/** @param state @param config @param now */
function budgetView(state, config, now) {
	const enabled = config.budgetEnabled !== false;
	const limit = Number(config.budgetDailyTokens) || 0;
	const unlimited = limit <= 0;
	const date = localDayKey(now);
	const migrated = migrateBudget(state, now);
	const used = migrated.date === date ? migrated.usedTokens : 0;
	let over = false;
	if (enabled) try {
		checkBudget({
			state,
			config,
			now
		});
	} catch (err) {
		if (err instanceof MarvisError && err.code === CODES.BUDGET_EXCEEDED) over = true;
		else throw err;
	}
	const day = state?.days?.[date] ?? {};
	return {
		enabled,
		dailyTokens: limit,
		usedTokens: used,
		inputTokens: Number(day.input) || 0,
		outputTokens: Number(day.output) || 0,
		cachedTokens: Number(day.cached) || 0,
		ledgerTokens: Number(day.total) || 0,
		unlimited,
		remainingTokens: unlimited ? 0 : Math.max(0, limit - used),
		over,
		failClosed: config.budgetFailClosed !== false,
		date,
		source: "usage"
	};
}
/**
* A store asked with `mask: true` hands back an already-masked `token`. Masking that again
* reports the mask's length (16) instead of the secret's (36) — a wrong number that makes the
* console look like it stores 16-char tokens. Recognise the shape and pass it through.
*
* @param token
*/
function maskAlready(token) {
	if (!token) return null;
	const text = String(token);
	if (text.includes("****(")) return text;
	return `${text.slice(0, 8)}****(${text.length})`;
}
/** Gateway frames use `*_tokens`; `getWallet`/`peekWalletCache` already normalize. Accept both. */
function walletNumbers(raw) {
	if (!raw || typeof raw !== "object") return null;
	if ("avail_tokens" in raw || "total_tokens" in raw || "used_tokens" in raw) return normalizeWallet(raw);
	const num = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
	return {
		avail: num(raw.avail),
		total: num(raw.total),
		used: num(raw.used),
		frozen: num(raw.frozen),
		saved: num(raw.saved),
		status: num(raw.status)
	};
}
/** @param raw @param usage @param config @param now */
function walletView(raw, usage, config, now) {
	const base = walletNumbers(raw);
	if (!base) return null;
	const span = Math.max(1, Number(usage?.window?.days) || 7);
	const derived = summarizeWallet(base, {
		avgDaily: (Number(usage?.last7) || 0) / span,
		observedDays: Number(usage?.observedDays) || 0,
		quotaLowPct: Number(config.quotaLowPct)
	});
	const cached = Boolean(raw?.cached);
	const cachedAt = Number(raw?.cachedAt) || 0;
	const ttl = Number(config.quotaTtlMs) || 6e4;
	const stale = cached ? cachedAt > 0 ? now - cachedAt > ttl : true : false;
	const updatedAt = cached && cachedAt > 0 ? new Date(cachedAt).toISOString() : new Date(now).toISOString();
	return {
		avail: base.avail,
		total: base.total,
		used: base.used,
		frozen: base.frozen,
		remainingPct: derived.remainingPct,
		estimatedDaysLeft: derived.estimatedDaysLeft,
		observedDays: Number(usage?.observedDays) || 0,
		lowQuota: derived.lowQuota,
		source: cached ? "cache" : "live",
		updatedAt,
		stale
	};
}
/** @param accounts @param activeId @param now @param locale */
function accountsView(accounts, activeId, now, locale = "en") {
	return accounts.map((account) => {
		const benchedUntil = Number(account?.benchedUntil) || 0;
		const wallet = account?.wallet;
		const lastError = account?.lastError;
		return {
			id: account.id,
			label: account.label,
			host: account.host ?? null,
			port: account.port ?? null,
			tokenMasked: account.tokenMasked ?? maskAlready(account.token),
			active: account.id === activeId,
			lastOkAt: account.lastOkAt ?? null,
			lastError: lastError ? {
				code: lastError.code ?? "MARVIS_UNKNOWN",
				message: safeMessage(canonicalMessage(lastError.code, locale)),
				at: lastError.at ?? null
			} : null,
			benched: benchedUntil > now,
			benchedRemainingMs: Math.max(0, benchedUntil - now),
			wallet: wallet ? {
				avail: Number(wallet.avail) || 0,
				total: Number(wallet.total) || 0,
				used: Number(wallet.used) || 0,
				status: Number(wallet.status) || 0
			} : null
		};
	});
}
/** Canonical, locale-aware text for an error code; unknown codes fall back to a generic line. */
function canonicalMessage(code, locale) {
	try {
		return messageFor(code, locale);
	} catch {
		return messageFor(CODES.GATEWAY_ERROR, locale);
	}
}
/** @param o @param now */
async function limiterView(o, now) {
	try {
		const snap = o.deps.limiterSnapshot ? await o.deps.limiterSnapshot() : await new Limiter({
			config: o.config,
			home: o.home
		}).snapshot();
		const account = snap?.account ?? {};
		const cooldownUntil = Number(account.cooldownUntil) || 0;
		const nextAllowedAt = Number(account.nextAllowedAt) || 0;
		const daily = account.daily429?.date === dayKey(now) ? account.daily429 : {
			date: dayKey(now),
			count: 0
		};
		return {
			active: Number(snap?.active) > 0,
			cooldownUntil: cooldownUntil > 0 ? cooldownUntil : null,
			cooldownRemainingMs: cooldownUntil > 0 ? Math.max(0, cooldownUntil - now) : 0,
			consecutiveRateLimits: Number(account.consecutiveRateLimits) || 0,
			today429: Number(daily.count) || 0,
			today429Date: daily.date,
			nextAllowedAt: nextAllowedAt > 0 ? nextAllowedAt : null,
			minIntervalMs: Number(snap?.config?.minIntervalMs ?? o.config.minIntervalMs)
		};
	} catch (err) {
		o.warnings.push(warning("LIMITER_UNAVAILABLE", err));
		return {
			active: false,
			cooldownUntil: null,
			cooldownRemainingMs: 0,
			consecutiveRateLimits: 0,
			today429: 0,
			today429Date: dayKey(now),
			nextAllowedAt: null,
			minIntervalMs: Number(o.config.minIntervalMs)
		};
	}
}
//#endregion
export { accountsView, budgetView, limiterView, walletView };
