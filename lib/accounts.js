import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { readState, stateDir, updateState } from "./state-store.js";
import { maskToken } from "./tokens.js";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
//#region src/accounts.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Multi-account store (`<stateDir>/accounts.json`, PLAN-v0.2 §2.8).
*
* Accounts are local Marvis gateway endpoints. The token is the only secret: it lives in
* this 0600 state file and in memory, never in logs, docs or CLI output (`maskToken` is
* applied by `list({mask:true})` and by every CLI renderer).
*
* Host policy: only `127.0.0.1` / `localhost`. A remote gateway is out of scope for v0.2 —
* the plugin does not proxy Marvis credentials off-box and must not pretend to.
*
* Failover policy (enforced in `lib/adapter.js`): AUTH may rotate once (the bad account is
* benched for 30 min); QUOTA does not rotate by default; RATE_LIMITED never rotates.
*
* Migrated verbatim from lib/accounts.js (v0.5.1) — behavior unchanged, types added.
*/
const ACCOUNTS_FILE = "accounts.json";
/** How long an account whose credentials failed stays out of rotation (A06). */
const AUTH_BENCH_MS = 1800 * 1e3;
const LOCAL_HOSTS = /* @__PURE__ */ new Set(["127.0.0.1", "localhost"]);
function emptyState(now) {
	return {
		version: 1,
		updatedAt: new Date(now).toISOString(),
		activeId: null,
		accounts: []
	};
}
function nowIso(now) {
	return new Date(now).toISOString();
}
function normalizeHost(host) {
	return String(host ?? "").trim().toLowerCase();
}
/** Narrow guard for a wallet-like object supplied to `markOk`. */
/** Narrow the error's `code`/`detail`/`message` fields read by `markError`/`importAll`. */
function errorFields(error) {
	return isRecord(error) ? error : {};
}
var AccountStore = class {
	constructor({ home, env = process.env, clock = Date.now, lockTimeoutMs } = {}) {
		this.home = home;
		this.env = env;
		this.clock = clock;
		this.lockTimeoutMs = lockTimeoutMs;
		this.dir = stateDir({
			home,
			env
		});
		this.file = join(this.dir, ACCOUNTS_FILE);
	}
	#read() {
		const state = readState(this.file, emptyState(this.clock()));
		if (state.accounts !== void 0 && !Array.isArray(state.accounts)) throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${this.file}: accounts is not an array` });
		if (!Array.isArray(state.accounts)) state.accounts = [];
		return state;
	}
	/**
	* Serialized read-modify-write under `<file>.lock`.
	*/
	async #update(mutate) {
		return updateState(this.file, emptyState(this.clock()), (state) => {
			if (state.accounts !== void 0 && !Array.isArray(state.accounts)) throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${this.file}: accounts is not an array` });
			if (!Array.isArray(state.accounts)) state.accounts = [];
			state.version = 1;
			state.updatedAt = nowIso(this.clock());
			return mutate(state);
		}, this.lockTimeoutMs === void 0 ? {} : { timeoutMs: this.lockTimeoutMs });
	}
	#view(account, mask) {
		return {
			...account,
			token: mask ? maskToken(account.token) : account.token
		};
	}
	/** Created order, token masked by default. */
	list({ mask = true } = {}) {
		return this.#read().accounts.map((account) => this.#view(account, mask));
	}
	/** Full active record (token included) or `null`. */
	active() {
		const state = this.#read();
		return state.accounts.find((account) => account.id === state.activeId) ?? null;
	}
	/** Resolve by id first, then by unique label. */
	#resolve(state, ref) {
		const text = String(ref ?? "").trim();
		if (!text) throw new MarvisError(CODES.NO_ACCOUNT, { detail: "empty account ref" });
		const byId = state.accounts.find((account) => account.id === text);
		if (byId) return byId;
		const byLabel = state.accounts.filter((account) => account.label === text);
		if (byLabel.length === 1) return byLabel[0];
		if (byLabel.length > 1) throw new MarvisError(CODES.CONFIG, { detail: `ambiguous label ${text}; use the account id` });
		throw new MarvisError(CODES.NO_ACCOUNT, { detail: `no account ${text}` });
	}
	async add({ label, host, port, token, tokenSource = "manual" } = {}) {
		const cleanLabel = String(label ?? "").trim();
		if (!cleanLabel) throw new MarvisError(CODES.CONFIG, { detail: "label is required" });
		const cleanHost = normalizeHost(host);
		if (!LOCAL_HOSTS.has(cleanHost)) throw new MarvisError(CODES.CONFIG, { detail: `host must be 127.0.0.1 or localhost (got ${cleanHost || "empty"})` });
		const cleanPort = Number(port);
		if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) throw new MarvisError(CODES.CONFIG, { detail: `port must be 1-65535 (got ${port})` });
		const cleanToken = String(token ?? "").trim();
		if (!cleanToken) throw new MarvisError(CODES.CONFIG, { detail: "token is required (stdin only)" });
		let created = null;
		await this.#update((state) => {
			if (state.accounts.some((account) => account.label === cleanLabel)) throw new MarvisError(CODES.CONFIG, { detail: `label ${cleanLabel} already exists` });
			created = {
				id: `acc_${randomBytes(6).toString("hex")}`,
				label: cleanLabel,
				host: cleanHost,
				port: cleanPort,
				token: cleanToken,
				tokenSource: String(tokenSource || "manual"),
				createdAt: nowIso(this.clock()),
				lastOkAt: null,
				lastError: null,
				wallet: null,
				benchedUntil: 0
			};
			state.accounts.push(created);
			if (!state.activeId) state.activeId = created.id;
			return state;
		});
		return this.#view(created, true);
	}
	/** Set the active account by id or unique label. */
	async use(ref) {
		let chosen = null;
		await this.#update((state) => {
			chosen = this.#resolve(state, ref);
			state.activeId = chosen.id;
			return state;
		});
		return this.#view(chosen, true);
	}
	/** Remove an account; the active account needs `force`. */
	async remove(ref, { force = false } = {}) {
		let removed = null;
		await this.#update((state) => {
			const account = this.#resolve(state, ref);
			if (state.activeId === account.id && !force) throw new MarvisError(CODES.CONFIG, { detail: `account ${account.label} is active; remove needs --force` });
			state.accounts = state.accounts.filter((entry) => entry.id !== account.id);
			if (state.activeId === account.id) state.activeId = null;
			removed = account;
			return state;
		});
		return this.#view(removed, true);
	}
	/**
	* Record a successful health/wallet probe.
	*/
	async markOk(ref, wallet) {
		await this.#update((state) => {
			const account = this.#resolve(state, ref);
			account.lastOkAt = nowIso(this.clock());
			account.lastError = null;
			account.benchedUntil = 0;
			if (wallet && typeof wallet === "object") {
				const w = wallet;
				account.wallet = {
					avail: Number(w.avail ?? 0),
					total: Number(w.total ?? 0),
					used: Number(w.used ?? 0),
					status: w.status ?? null
				};
			}
			return state;
		});
	}
	/**
	* Record a failure. Never touches `lastOkAt` (A05) and never stores the token.
	*/
	async markError(ref, error) {
		await this.#update((state) => {
			const account = this.#resolve(state, ref);
			const err = errorFields(error);
			account.lastError = {
				code: String(err.code ?? "MARVIS_ERROR"),
				message: String(err.detail ?? err.message ?? "").slice(0, 200),
				at: nowIso(this.clock())
			};
			return state;
		});
	}
	/** Bench an account for `ms` milliseconds from now. */
	async bench(ref, ms) {
		await this.#update((state) => {
			const account = this.#resolve(state, ref);
			account.benchedUntil = this.clock() + Math.max(0, Number(ms) || 0);
			return state;
		});
	}
	/** Next account that is not benched and not excluded (A06 rotation candidate). */
	pickNext({ excludeIds = [], now = this.clock() } = {}) {
		const excluded = new Set(excludeIds);
		return this.#read().accounts.find((account) => !excluded.has(account.id) && Number(account.benchedUntil || 0) <= now) ?? null;
	}
	/**
	* Portable snapshot of the pool. Tokens are omitted by default — an export that silently
	* carried credentials would be a leak waiting for a shared screenshot.
	*/
	exportAll({ includeTokens = false } = {}) {
		const state = this.#read();
		const active = state.accounts.find((account) => account.id === state.activeId) ?? null;
		return {
			format: "dsh-connect-marvis/accounts",
			version: 1,
			exportedAt: nowIso(this.clock()),
			activeLabel: active ? active.label : null,
			accounts: state.accounts.map((account) => {
				const base = {
					label: account.label,
					host: account.host,
					port: account.port,
					tokenSource: account.tokenSource ?? "manual",
					lastOkAt: account.lastOkAt ?? null,
					lastError: account.lastError ?? null,
					wallet: account.wallet ?? null
				};
				return includeTokens ? {
					...base,
					token: account.token
				} : {
					...base,
					tokenMasked: maskToken(account.token)
				};
			})
		};
	}
	/**
	* Merge (or replace) a pool snapshot. Each row goes through the same validation as `add()`.
	*/
	async importAll(payload, { mode = "merge" } = {}) {
		const source = isRecord(payload) ? payload : void 0;
		const rows = Array.isArray(source?.accounts) ? source.accounts : [];
		if (!rows.length) throw new MarvisError(CODES.CONFIG, { detail: "import payload has no accounts" });
		if (mode !== "merge" && mode !== "replace") throw new MarvisError(CODES.CONFIG, { detail: `unknown import mode ${mode}` });
		const result = {
			added: 0,
			skipped: 0,
			failed: [],
			total: rows.length
		};
		if (mode === "replace") await this.#update((state) => {
			state.accounts = [];
			state.activeId = null;
			return state;
		});
		for (const raw of rows) {
			const row = isRecord(raw) ? raw : {};
			const token = typeof row.token === "string" ? row.token.trim() : "";
			const label = String(row.label ?? "").trim() || `imported-${result.added + result.skipped + 1}`;
			if (!token) {
				result.skipped += 1;
				result.failed.push({
					label,
					reason: "no token in export (re-export with tokens)"
				});
				continue;
			}
			if (this.#read().accounts.find((account) => account.label === label) && mode === "merge") {
				result.skipped += 1;
				continue;
			}
			try {
				await this.add({
					label,
					host: row.host,
					port: row.port,
					token,
					tokenSource: "import"
				});
				result.added += 1;
			} catch (error) {
				const err = errorFields(error);
				result.failed.push({
					label,
					reason: err.detail ?? err.message ?? "invalid row"
				});
			}
		}
		return result;
	}
};
//#endregion
export { ACCOUNTS_FILE, AUTH_BENCH_MS, AccountStore, AccountStore as default };
