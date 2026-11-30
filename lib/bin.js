#!/usr/bin/env node
import { CODES, MarvisError, toFailure } from "./errors.js";
import { normalizeConfig } from "./config.js";
import { stateDir } from "./state-store.js";
import { readIdentity } from "./identity.js";
import { login, maskToken, rememberIdentity, resolveToken } from "./tokens.js";
import { AccountStore } from "./accounts.js";
import { checkHealth } from "./gateway.js";
import { resolveLocale, t } from "./i18n.js";
import { getWallet } from "./wallet.js";
import { DEFAULT_MODEL_ID, listModels, refreshModelCatalog } from "./models.js";
import { fetchUsageLogs, mergeUsageLogs, readUsage, rememberWallet, summarizeUsage } from "./usage.js";
import { Limiter } from "./limiter.js";
import { readBudget } from "./budget.js";
import { CHECKIN_REASON, writeDailySnapshot } from "./daily.js";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { chmodSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
const VERSION = createRequire(import.meta.url)("../package.json").version;
function parseArgs(argv = []) {
	const flags = {
		json: false,
		lang: void 0,
		help: false,
		fresh: false,
		force: false,
		label: void 0,
		host: void 0,
		port: void 0,
		tokenStdin: false,
		days: void 0,
		out: void 0,
		includeTokens: false
	};
	const rest = [];
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--json") flags.json = true;
		else if (arg === "--fresh") flags.fresh = true;
		else if (arg === "--force") flags.force = true;
		else if (arg === "--token-stdin") flags.tokenStdin = true;
		else if (arg === "--include-tokens") flags.includeTokens = true;
		else if (arg === "--out") flags.out = argv[++i];
		else if (arg === "--token") throw new MarvisError(CODES.CONFIG, { detail: "--token is not accepted; use --token-stdin" });
		else if (arg === "--label") flags.label = argv[++i];
		else if (arg === "--host") flags.host = argv[++i];
		else if (arg === "--port") flags.port = argv[++i];
		else if (arg === "--days") {
			const value = Number(argv[++i]);
			if (!Number.isFinite(value) || value <= 0) throw new MarvisError(CODES.CONFIG, { detail: `--days expects a positive number, got ${Number.isFinite(value) ? value : "<missing>"}` });
			flags.days = Math.floor(value);
		} else if (arg === "--lang") {
			const value = argv[++i];
			if (value === "zh") flags.lang = "zh";
			else if (value === "en") flags.lang = "en";
			else throw new MarvisError(CODES.CONFIG, { detail: `--lang expects zh|en, got ${value ?? "<missing>"}` });
		} else if (arg === "--help" || arg === "-h") flags.help = true;
		else if (arg.startsWith("-")) throw new MarvisError(CODES.CONFIG, { detail: `unknown flag ${arg}` });
		else rest.push(arg);
	}
	return {
		command: rest[0],
		subcommand: rest[1],
		args: rest,
		flags
	};
}
/** CLI config: defaults + env overrides + an optional user-level JSON file. */
function loadConfig(env = process.env) {
	const home = env.DSH_HOME || join(homedir(), ".dsh");
	return {
		config: normalizeConfig({
			gatewayHost: env.MARVIS_GATEWAY_HOST,
			gatewayPort: env.MARVIS_GATEWAY_PORT ? Number(env.MARVIS_GATEWAY_PORT) : void 0,
			cdpPort: env.MARVIS_CDP_PORT ? Number(env.MARVIS_CDP_PORT) : void 0,
			gatewayToken: env.MARVIS_GATEWAY_TOKEN,
			locale: env.MARVIS_LOCALE
		}),
		home
	};
}
function line(locale, key, value) {
	return `${t(locale, key)}: ${value}`;
}
/**
* Prefer an explicit account from the P2 store; fall back to the v0.1 token chain
* (config → env → cache → CDP) so an account-less install keeps working.
*/
async function activeCredential({ config, home, env, locale }) {
	const active = new AccountStore({
		home,
		env
	}).active();
	if (active?.token) return {
		host: active.host,
		port: active.port,
		token: active.token,
		account: active
	};
	const resolved = await resolveToken({
		config,
		home,
		locale
	});
	return {
		host: resolved.host ?? config.gatewayHost,
		port: resolved.port ?? config.gatewayPort,
		token: resolved.token,
		account: null
	};
}
/**
* Data collection shared by `stats` and `daily`: gateway usage logs (sparse, 6 of 20 days
* in the measured data), wallet, and the merged local usage state.
*
* Failures are recorded per source instead of aborting: a missing wallet still lets
* `stats` print the gateway log totals. The returned `ok` is true only when every source
* succeeded, which is what the CLI maps to exit code 0.
*
* The account token is never copied into the report — only a masked form.
*/
async function collectUsage({ config, home, env, locale, days = 7, force = false }) {
	const credential = await activeCredential({
		config,
		home,
		env,
		locale
	});
	const problems = [];
	let logs = null;
	try {
		logs = await fetchUsageLogs({
			host: credential.host,
			port: credential.port,
			token: credential.token,
			timeoutMs: config.connectTimeoutMs
		});
		await mergeUsageLogs({
			home,
			config,
			env,
			normalized: logs
		});
	} catch (error) {
		problems.push({
			where: "usage_logs",
			...toFailure(error, locale)
		});
	}
	let wallet = null;
	try {
		wallet = await getWallet({
			host: credential.host,
			port: credential.port,
			token: credential.token,
			ttlMs: config.quotaTtlMs,
			home,
			force
		});
		await rememberWallet({
			home,
			config,
			env,
			wallet
		});
	} catch (error) {
		problems.push({
			where: "wallet",
			...toFailure(error, locale)
		});
	}
	const usage = summarizeUsage(readUsage({
		home,
		config,
		env
	}), {
		days,
		quotaLowPct: config.quotaLowPct
	});
	return {
		ok: problems.length === 0,
		provider: "marvis",
		accountId: credential.account?.id ?? null,
		accountLabel: credential.account?.label ?? null,
		maskedAccount: credential.account ? maskToken(credential.account.token) : null,
		...usage,
		wallet: wallet ? {
			avail: wallet.avail,
			total: wallet.total,
			used: wallet.used,
			cached: Boolean(wallet.cached)
		} : null,
		usageLogs: {
			ok: Boolean(logs),
			items: logs?.items ?? 0
		},
		problems,
		generatedAt: (/* @__PURE__ */ new Date()).toISOString()
	};
}
/** Extract an error's `code` the same way optional chaining does, without assuming a shape. */
function codeOf(error) {
	if (error === null || error === void 0) return void 0;
	return error.code;
}
async function main(argv = process.argv.slice(2), io = {}) {
	const out = io.stdout ?? ((text) => process.stdout.write(text));
	const err = io.stderr ?? ((text) => process.stderr.write(text));
	const env = io.env ?? process.env;
	const { config, home } = loadConfig(env);
	let locale = resolveLocale({
		configLocale: config.locale,
		home
	});
	let command;
	let flags;
	let args = [];
	try {
		const parsed = parseArgs(argv);
		command = parsed.command;
		flags = parsed.flags;
		args = parsed.args;
		if (flags.lang) locale = flags.lang === "zh" ? "zh-CN" : "en";
	} catch (e) {
		const failure = toFailure(e, locale);
		err(`${JSON.stringify({
			ok: false,
			...failure
		})}\n`);
		return 2;
	}
	if (!command && !flags.help) {
		err(`${t(locale, "usageHint")}\n`);
		return 2;
	}
	const json = flags.json;
	try {
		switch (command) {
			case "version":
				if (json) out(`${JSON.stringify({
					ok: true,
					name: "dsh-connect-marvis",
					version: VERSION
				})}\n`);
				else out(`dsh-connect-marvis ${VERSION}\n`);
				return 0;
			case "models": {
				if (args[1] === "refresh") {
					const result = await refreshModelCatalog({
						home,
						env,
						cdpPort: config.cdpPort
					});
					if (json) out(`${JSON.stringify(result)}\n`);
					else out(`${result.ok ? "MODELS_REFRESHED" : "MODELS_REFRESH_FAILED"} count=${result.count} reason=${result.reason ?? "none"} path=${result.path}\n`);
					return result.ok ? 0 : 1;
				}
				if (args[1] !== void 0) throw new MarvisError(CODES.CONFIG, { detail: `models subcommand must be refresh (got ${args[1]})` });
				const models = listModels(config, locale, {
					home,
					env
				});
				if (json) out(`${JSON.stringify({
					ok: true,
					default: DEFAULT_MODEL_ID,
					models
				})}\n`);
				else out(models.map((m) => `${m.id}\t${m.name}`).join("\n") + "\n");
				return 0;
			}
			case "login": {
				const found = await login({
					cdpPort: config.cdpPort,
					home,
					config
				});
				if (json) out(`${JSON.stringify({
					ok: true,
					host: found.host,
					port: found.port,
					masked: found.masked,
					source: "cdp",
					identity: found.identity ?? null
				})}\n`);
				else out(`${t(locale, "tokenMasked", {
					mask: found.masked,
					source: "cdp"
				})}\n`);
				return 0;
			}
			case "identity":
			case "whoami": {
				const live = await readIdentity({ cdpPort: config.cdpPort });
				if (json) out(`${JSON.stringify({
					ok: true,
					available: live.available,
					reason: live.reason ?? null,
					detail: live.detail ?? null,
					identity: live.identity ?? null
				})}\n`);
				else if (!live.available) {
					err(`${t(locale, "identityUnavailable", { reason: live.reason ?? "unknown" })}\n`);
					return 1;
				} else {
					const id = live.identity;
					if (!id.loggedIn) {
						err(`${t(locale, "identityLoggedOut")}\n`);
						return 1;
					}
					out([
						`${t(locale, "identityLabel")}${id.nickname || t(locale, "identityNoNickname")}`,
						`${t(locale, "identityTypeLabel")}${id.loginType}`,
						`${t(locale, "identityOpenidLabel")}${id.openidMasked}`,
						`${t(locale, "identityExpiresLabel")}${id.tokenExpiresAt ?? "-"} (${id.tokenExpiresInSec ?? "-"}s)`
					].join("\n") + "\n");
				}
				if (live.available && live.identity?.loggedIn) rememberIdentity(home, {
					...live.identity,
					openid: live.session?.openid
				});
				return 0;
			}
			case "wallet": {
				const credential = await resolveToken({
					config,
					home,
					locale
				});
				const wallet = await getWallet({
					host: credential.host ?? config.gatewayHost,
					port: credential.port ?? config.gatewayPort,
					token: credential.token,
					ttlMs: config.quotaTtlMs,
					home,
					force: flags.fresh
				});
				if (json) out(`${JSON.stringify({
					ok: true,
					...wallet
				})}\n`);
				else out(`${t(locale, "walletOk")}: ${wallet.avail}/${wallet.total} (${wallet.used} used${wallet.cached ? ", cached" : ""})\n`);
				return 0;
			}
			case "stats": {
				const report = await collectUsage({
					config,
					home,
					env,
					locale,
					days: flags.days ?? 7,
					force: flags.fresh
				});
				if (json) out(`${JSON.stringify(report)}\n`);
				else {
					out(`${t(locale, "statsOk")}\n`);
					out(`${t(locale, "statsSource", {
						source: report.source,
						days: report.window.days,
						last7: report.last7
					})}\n`);
					if (report.wallet) out(`${t(locale, "quotaDescription", {
						avail: report.wallet.avail,
						total: report.wallet.total,
						used: report.wallet.used
					})}\n`);
					if (report.estimatedDaysLeft !== null) out(`estimatedDaysLeft: ${report.estimatedDaysLeft}\n`);
				}
				return report.ok ? 0 : 1;
			}
			case "daily": {
				const stats = await collectUsage({
					config,
					home,
					env,
					locale,
					days: 7,
					force: flags.fresh
				});
				const limiter = await new Limiter({
					config,
					home,
					accountId: stats.accountId ?? "acc_default"
				}).snapshot();
				const date = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
				const snapshot = await writeDailySnapshot({
					home,
					config,
					env,
					date,
					account: stats.accountId ? {
						id: stats.accountId,
						label: stats.accountLabel
					} : null,
					wallet: stats.wallet,
					usage: stats,
					limiter: limiter.account ?? {}
				});
				const report = {
					ok: true,
					provider: "marvis",
					created: snapshot.created,
					date,
					path: snapshot.path,
					checkin: {
						supported: false,
						reason: CHECKIN_REASON
					},
					wallet: stats.wallet,
					usage: {
						today: stats.today,
						last7: stats.last7,
						byAgentTag: stats.byAgentTag,
						source: stats.source
					},
					generatedAt: (/* @__PURE__ */ new Date()).toISOString()
				};
				if (json) out(`${JSON.stringify(report)}\n`);
				else {
					out(`${snapshot.created ? t(locale, "dailyCreated") : t(locale, "dailyExists")}: ${report.date}\n`);
					out(`${t(locale, "checkinUnsupported")}\n`);
				}
				return 0;
			}
			case "accounts": return await runAccounts({
				subcommand: args[1],
				ref: args[2],
				flags,
				config,
				home,
				env,
				locale,
				json,
				out,
				err,
				io
			});
			case "doctor":
			case "help":
			case void 0: {
				if (command === "help" || flags.help) {
					out(`${t(locale, "usageHint")}\n`);
					return 0;
				}
				const report = await doctorReport({
					config,
					home,
					locale,
					env
				});
				if (json) out(`${JSON.stringify(report)}\n`);
				else {
					out(`${report.ok ? t(locale, "doctorOk") : t(locale, "doctorFailed")}\n`);
					out(`${line(locale, "providerName", `${report.provider} (${report.models.length} models)`)}\n`);
					out(`${line(locale, "walletOk", JSON.stringify(report.gateway))}\n`);
				}
				return report.ok ? 0 : 1;
			}
			default: {
				const failure = {
					ok: false,
					code: CODES.CONFIG,
					message: t(locale, "unknownCommand", { cmd: command })
				};
				if (json) err(`${JSON.stringify(failure)}\n`);
				else err(`${failure.message}\n${t(locale, "usageHint")}\n`);
				return 1;
			}
		}
	} catch (e) {
		const failure = toFailure(e, locale);
		if (json) err(`${JSON.stringify({
			ok: false,
			...failure
		})}\n`);
		else err(`${failure.message}\n`);
		return exitCodeFor(e);
	}
}
/**
* PLAN §2.6 exit codes: 0 ok, 1 runtime/auth/unreachable, 2 usage, 3 rate-limited/cooldown,
* 4 budget, 5 no usable account, 6 state lock/corruption.
*/
function exitCodeFor(error) {
	switch (codeOf(error)) {
		case CODES.RATE_LIMITED:
		case CODES.COOLDOWN: return 3;
		case CODES.BUDGET_EXCEEDED: return 4;
		case CODES.NO_ACCOUNT: return 5;
		case CODES.STATE_LOCK_TIMEOUT:
		case CODES.STATE_CORRUPT: return 6;
		case CODES.CONFIG: return 2;
		default: return 1;
	}
}
async function readAllStdin() {
	let text = "";
	for await (const chunk of process.stdin) text += chunk;
	return text;
}
function maskedAccount(account) {
	return {
		...account,
		token: maskToken(account.token)
	};
}
function targetAccount(store, ref) {
	if (ref) {
		const found = store.list({ mask: false }).find((entry) => entry.id === ref || entry.label === ref);
		if (!found) throw new MarvisError(CODES.NO_ACCOUNT, { detail: `no account ${ref}` });
		return found;
	}
	const active = store.active();
	if (!active) throw new MarvisError(CODES.NO_ACCOUNT, { detail: "no active account" });
	return active;
}
/**
* `accounts list|add|use|remove|test|refresh|export` (PLAN §2.6/§2.8).
*/
async function runAccounts({ subcommand, ref, flags, config, home, env, locale, json, out, io }) {
	const store = new AccountStore({
		home,
		env
	});
	const walletOf = (account) => getWallet({
		host: account.host,
		port: account.port,
		token: account.token,
		timeoutMs: config.connectTimeoutMs,
		ttlMs: config.quotaTtlMs,
		home,
		force: true
	});
	switch (subcommand) {
		case "list": {
			const accounts = store.list();
			const activeId = store.active()?.id ?? null;
			if (json) out(`${JSON.stringify({
				ok: true,
				action: "list",
				activeId,
				accounts
			})}\n`);
			else if (!accounts.length) out(`${t(locale, "accountsEmpty")}\n`);
			else for (const account of accounts) out(`${account.label}\t${account.host}:${account.port}\t${account.token}\n`);
			return 0;
		}
		case "add": {
			if (!flags.label) throw new MarvisError(CODES.CONFIG, { detail: "accounts add needs --label" });
			if (!flags.host) throw new MarvisError(CODES.CONFIG, { detail: "accounts add needs --host" });
			if (!flags.tokenStdin) throw new MarvisError(CODES.CONFIG, { detail: "accounts add needs --token-stdin" });
			const token = String(await (io?.readStdin ? io.readStdin() : readAllStdin())).trim();
			const account = await store.add({
				label: flags.label,
				host: flags.host,
				port: flags.port === void 0 ? 10123 : Number(flags.port),
				token
			});
			if (json) out(`${JSON.stringify({
				ok: true,
				action: "add",
				account
			})}\n`);
			else out(`${t(locale, "accountsAdded", { label: account.label })}\n`);
			return 0;
		}
		case "use": {
			const account = await store.use(ref ?? "");
			if (json) out(`${JSON.stringify({
				ok: true,
				action: "use",
				account
			})}\n`);
			else out(`${t(locale, "accountsActive", { label: account.label })}\n`);
			return 0;
		}
		case "remove": {
			const account = await store.remove(ref ?? "", { force: flags.force === true });
			if (json) out(`${JSON.stringify({
				ok: true,
				action: "remove",
				account
			})}\n`);
			else out(`${t(locale, "accountsRemoved", { label: account.label })}\n`);
			return 0;
		}
		case "export": {
			if (flags.includeTokens && !flags.out) throw new MarvisError(CODES.CONFIG, { detail: "accounts export --include-tokens needs --out <file>" });
			const payload = store.exportAll({ includeTokens: flags.includeTokens });
			const text = JSON.stringify(payload, null, 2);
			if (flags.out) {
				const target = resolve(flags.out);
				const finalPath = join(realpathSync(dirname(target)), basename(target));
				const staging = `${finalPath}.tmp-${process.pid}`;
				writeFileSync(staging, text, { mode: 384 });
				try {
					chmodSync(staging, 384);
				} catch {}
				try {
					renameSync(staging, finalPath);
				} catch (error) {
					try {
						unlinkSync(staging);
					} catch {}
					throw error;
				}
				out(`EXPORTED ${finalPath}\n`);
			} else out(`${text}\n`);
			return 0;
		}
		case "test":
		case "refresh": {
			const account = targetAccount(store, ref);
			try {
				if (subcommand === "test") {
					if (!(await checkHealth({
						host: account.host,
						port: account.port,
						token: account.token,
						timeoutMs: config.connectTimeoutMs
					})).agentReady) throw new MarvisError(CODES.AGENT_NOT_READY, { detail: "agent_ready=false" });
				}
				const wallet = await walletOf(account);
				await store.markOk(account.id, wallet);
				if (json) out(`${JSON.stringify({
					ok: true,
					action: subcommand,
					account: maskedAccount(account),
					wallet
				})}\n`);
				else if (subcommand === "test") out(`${t(locale, "accountsTestOk", { label: account.label })}\n`);
				else out(`${t(locale, "walletOk")}: ${wallet.avail}/${wallet.total} (${wallet.used} used)\n`);
				if (subcommand === "test") out(`ACCOUNTS_TEST_OK ${account.label}\n`);
				return 0;
			} catch (error) {
				try {
					await store.markError(account.id, error);
				} catch {}
				if (subcommand === "test") out(`ACCOUNTS_TEST_FAIL ${account.label} ${codeOf(error) ?? "ERROR"}\n`);
				throw error;
			}
		}
		default: throw new MarvisError(CODES.CONFIG, { detail: `accounts subcommand must be list|add|use|remove|test|refresh|export (got ${subcommand ?? "<none>"})` });
	}
}
async function doctorReport({ config, home, locale, env = process.env }) {
	const models = listModels(config, locale, {
		home,
		env
	});
	const stateRoot = config.stateDir || stateDir({ home });
	const report = {
		ok: false,
		provider: "marvis",
		locale,
		version: VERSION,
		models,
		stateDir: stateRoot,
		limiter: {
			enabled: config.limiterEnabled !== false,
			maxConcurrent: config.maxConcurrent,
			minIntervalMs: config.minIntervalMs,
			jitterMs: config.jitterMs,
			maxRequestsPerMinute: config.maxRequestsPerMinute,
			backoffBaseMs: config.backoffBaseMs,
			backoffMaxMs: config.backoffMaxMs,
			rateLimitCircuitThreshold: config.rateLimitCircuitThreshold,
			cooldownStepsMs: config.cooldownStepsMs,
			stateFile: join(stateRoot, "limiter.json"),
			account: null
		},
		budget: {
			enabled: config.budgetEnabled !== false,
			dailyTokens: config.budgetDailyTokens,
			failClosed: config.budgetFailClosed !== false,
			stateFile: join(stateRoot, "usage.json"),
			usedTokens: 0,
			remaining: config.budgetDailyTokens,
			unlimited: !(config.budgetDailyTokens > 0),
			date: null,
			rule: null,
			inputTokens: 0,
			outputTokens: 0,
			cachedTokens: 0,
			ledgerTokens: 0
		},
		gateway: {
			host: config.gatewayHost,
			port: config.gatewayPort,
			reachable: false,
			agentReady: false,
			authSource: null,
			maskedToken: null
		},
		identity: null,
		errors: []
	};
	try {
		const live = await readIdentity({ cdpPort: config.cdpPort });
		if (live.available) {
			report.identity = live.identity ?? null;
			if (live.identity?.loggedIn) rememberIdentity(home, {
				...live.identity,
				openid: live.session?.openid
			});
		} else report.identity = {
			loggedIn: false,
			reason: live.reason ?? "unknown"
		};
	} catch (e) {
		report.identity = {
			loggedIn: false,
			reason: "probe_failed"
		};
	}
	try {
		report.limiter.account = (await new Limiter({
			config,
			home
		}).snapshot()).account;
	} catch (e) {
		report.errors.push({
			...toFailure(e, locale),
			where: "limiter"
		});
	}
	try {
		const budget = readBudget({
			home,
			config
		});
		report.budget.usedTokens = budget.usedTokens;
		report.budget.remaining = budget.remaining;
		report.budget.unlimited = budget.unlimited;
		report.budget.date = budget.date;
		report.budget.rule = budget.rule;
		report.budget.inputTokens = budget.inputTokens;
		report.budget.outputTokens = budget.outputTokens;
		report.budget.cachedTokens = budget.cachedTokens;
		report.budget.ledgerTokens = budget.ledgerTokens;
	} catch (e) {
		report.errors.push({
			...toFailure(e, locale),
			where: "budget"
		});
	}
	try {
		const credential = await resolveToken({
			config,
			home,
			locale
		});
		report.gateway.authSource = credential.source;
		report.gateway.maskedToken = maskToken(credential.token);
		const health = await checkHealth({
			host: credential.host ?? config.gatewayHost,
			port: credential.port ?? config.gatewayPort,
			token: credential.token,
			timeoutMs: config.connectTimeoutMs
		});
		report.gateway.reachable = true;
		report.gateway.agentReady = health.agentReady;
		report.ok = health.agentReady;
		if (!health.agentReady) report.errors.push({
			code: CODES.AGENT_NOT_READY,
			message: "agent_ready=false"
		});
	} catch (e) {
		const failure = toFailure(e, locale);
		report.errors.push(failure);
	}
	return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
//#endregion
export { VERSION, doctorReport, exitCodeFor, loadConfig, main, parseArgs, runAccounts };
