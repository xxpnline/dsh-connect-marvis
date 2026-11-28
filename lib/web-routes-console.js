import { AccountStore } from "./accounts.js";
import { CONTEXT_WINDOW, DEFAULT_MAX_TOKENS, DEFAULT_MODEL_ID, listModels } from "./models.js";
import { describeCandidates, policyPath, readPolicy } from "./pool.js";
import { readBudget } from "./budget.js";
import { doctorReport } from "./bin.js";
import { ACTION_COUNT, LANE_ACTIONS, OBSERVED_ACTIONS, VERIFIED_ACTIONS, assertCoverage, lanes, riskBreakdown } from "./capabilities.js";
import { readSnapshots, snapshotsPath } from "./snapshots.js";
import { LANE_IDS, readLanePolicy } from "./capability-policy.js";
import { safeMessage } from "./web-routes-util.js";
import { CLOUD_DEFAULT_MODEL_ID, CLOUD_MODELS } from "./cloud-models.js";
import { checkHintFor } from "./check-hints.js";
import { basename } from "node:path";
import { accessSync, constants, existsSync, statSync } from "node:fs";
//#region src/web-routes-console.ts
/**
* Console read routes (v0.4): the three payloads the tabbed settings page needs but
* `/summary` does not carry — the model directory, the gateway capability surface, and
* the doctor report.
*
* Everything here is read-only and offline-safe: `models` and `capabilities` never touch
* the network, and `diagnostics` degrades to a report with recorded errors instead of
* throwing when the gateway is down (that is exactly the state a user opens it to see).
*
* v0.4 also makes the two thin tabs dense:
*   `capabilities` gains `coverage` (tier/risk counts) and an `evidence` sentence on every
*   recorded negative, so "not supported" is a claim with a probe behind it rather than
*   a shrug.
*   `diagnostics` gains `checks` — eight-plus verdicts recomputed from live state on every
*   request, each `ok|warn|fail` with a next step in `detail`. A check that cannot be
*   computed is reported as `warn` with the reason, never silently dropped.
*
* Redaction: credentials never enter this file's output. The only token-ish values that
* reach a payload are `maskToken` results and source names (`cache`/`env`/`config`/`cdp`);
* `detail` strings are built from our own code table, never from gateway text.
*/
const CLOUD_PROVIDER = "marvis-cloud";
/** Snapshots older than this mean the daily writer probably stopped. */
const SNAPSHOT_STALE_MS = 2880 * 60 * 1e3;
/** A cached balance older than two throttle windows is treated as stale for the check. */
const WALLET_STALE_MS = 12e4;
function modelsPayload(o) {
	const models = listModels(o.config, o.locale, {
		home: o.home,
		env: o.env
	}).map((model) => ({
		id: model.id,
		name: model.name,
		description: model.description ?? null,
		default: model.id === DEFAULT_MODEL_ID,
		contextWindow: CONTEXT_WINDOW,
		maxTokens: DEFAULT_MAX_TOKENS
	}));
	return {
		ok: true,
		provider: {
			id: "marvis",
			defaultModel: DEFAULT_MODEL_ID
		},
		contextNote: "guard value, not a measured window",
		models,
		cloud: {
			provider: CLOUD_PROVIDER,
			defaultModel: CLOUD_DEFAULT_MODEL_ID,
			models: CLOUD_MODELS.map((model) => ({
				id: model.id,
				name: model.name,
				description: model.description,
				default: model.id === CLOUD_DEFAULT_MODEL_ID,
				contextWindow: model.contextWindow,
				maxTokens: model.maxTokens,
				vision: model.vision,
				routedTo: model.routedTo
			}))
		}
	};
}
/**
* Recorded negatives. Each entry names the probe that produced it, because "we did not
* find it" is only worth printing when the search is stated.
*/
const ABSENT_CAPABILITIES = Object.freeze([
	{
		id: "checkin",
		note: "网关与 REST 侧都没有签到/登录奖励动作",
		noteEn: "no check-in/sign-in action on the gateway or the REST surface",
		evidence: "31 个 gateway action 无 signin/checkin；REST /v3/get_pc_activity 返回 400、/v3/marvis_commerce_list_coupons 返回 403"
	},
	{
		id: "points",
		note: "没有积分体系，额度只有 token 信用额度",
		noteEn: "no points system; the quota is token credit only",
		evidence: "token.wallet 只返回 avail/total/used/frozen/saved_tokens，无积分字段；gateway 无 points.* 动作"
	},
	{
		id: "account-pool",
		note: "一台机器一个 Marvis 登录；ACCOUNT 组是本地条目",
		noteEn: "one Marvis login per machine; the ACCOUNT group is local entries",
		evidence: "user.login 不接收账号参数；accounts.json 是本插件自己的本地文件，由 CLI accounts add 写入"
	},
	{
		id: "reasoning-effort",
		note: "agent.run 不携带推理强度字段",
		noteEn: "agent.run carries no effort field",
		evidence: "agent.run 请求体只接受 conversation_id 与 message，无 effort/reasoning 字段；探针传入被忽略"
	}
]);
function capabilitiesPayload(o) {
	assertCoverage();
	const policy = readLanePolicy({
		home: o.home,
		env: o.env
	});
	return {
		ok: true,
		gateway: {
			actions: LANE_ACTIONS.length,
			totalActions: ACTION_COUNT,
			lanes: lanes()
		},
		view: {
			lanes: LANE_IDS.length,
			hidden: [...policy.hidden],
			expanded: LANE_IDS.length - policy.hidden.length,
			file: basename(policy.file)
		},
		coverage: {
			verified: VERIFIED_ACTIONS.length,
			observed: OBSERVED_ACTIONS.length,
			total: ACTION_COUNT,
			lanes: LANE_ACTIONS.length,
			byRisk: riskBreakdown()
		},
		absent: ABSENT_CAPABILITIES.map((item) => ({ ...item }))
	};
}
function check(id, label, labelEn, level, detail) {
	const hint = checkHintFor(id);
	return {
		id,
		label,
		labelEn,
		level,
		detail,
		hint: hint.zh,
		hintEn: hint.en
	};
}
/**
* Can the plugin write into `dir`?
*
* A state directory that does not exist yet is not a failure: `writeState` creates it with
* `mkdirSync(recursive)`. What matters is the nearest existing ancestor: it must be a
* directory and it must be writable. Walking up means a fresh profile passes while a path
* routed through a regular file (`<file>/state`) still fails, which is exactly the case a
* user hits after a bad `stateDir`.
*/
function canWrite(dir) {
	const target = String(dir ?? "").trim();
	if (!target) return {
		ok: false,
		probed: "",
		pending: false,
		reason: "missing"
	};
	let probe = target;
	let pending = false;
	for (let hops = 0; hops < 16; hops += 1) {
		if (existsSync(probe)) break;
		const parent = dirnameOf(probe);
		if (!parent || parent === probe) return {
			ok: false,
			probed: probe,
			pending,
			reason: "missing"
		};
		probe = parent;
		pending = true;
	}
	try {
		if (!statSync(probe).isDirectory()) return {
			ok: false,
			probed: probe,
			pending,
			reason: "not-a-directory"
		};
	} catch {
		return {
			ok: false,
			probed: probe,
			pending,
			reason: "missing"
		};
	}
	try {
		accessSync(probe, constants.W_OK);
		return {
			ok: true,
			probed: probe,
			pending
		};
	} catch {
		return {
			ok: false,
			probed: probe,
			pending,
			reason: "not-writable"
		};
	}
}
/** POSIX or Windows separators; `node:path` would also work but this keeps one import. */
function dirnameOf(file) {
	const text = String(file).replace(/[\\/]+$/, "");
	const cut = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
	if (cut <= 0) return cut === 0 ? text.slice(0, 1) : "";
	return text.slice(0, cut);
}
/** Newest snapshot day as epoch ms, or `null` when nothing was ever recorded. */
function newestSnapshotAt(file) {
	try {
		if (!existsSync(file)) return null;
		const state = readSnapshots(file);
		const dates = Object.keys(state.days ?? {}).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date));
		if (!dates.length) return null;
		const newest = dates.sort().at(-1);
		const at = Date.parse(`${newest}T00:00:00.000Z`);
		return Number.isFinite(at) ? at : null;
	} catch {
		return null;
	}
}
/**
* Build the eight-plus verdicts from data we already have. Each check is independent:
* a throw inside one becomes a `warn` naming that check and the others still run.
*/
function buildChecks(o, report, facts) {
	const { now, budget, accounts, snapshots, modelCount } = facts;
	const gateway = report?.gateway ?? {};
	const account = (report?.limiter ?? {}).account ?? {};
	const checks = [];
	const add = (fn) => {
		try {
			checks.push(fn());
		} catch (err) {
			checks.push(check("check.error", "检查项计算失败", "Check could not be computed", "warn", safeMessage(err)));
		}
	};
	add(() => {
		if (gateway.reachable === true) return check("gateway.reachable", "网关可达", "Gateway reachable", "ok", `${gateway.host ?? "?"}:${gateway.port ?? "?"} 已应答健康检查`);
		const first = Array.isArray(report?.errors) ? report.errors.find((e) => e && (e.code || e.where)) : null;
		return check("gateway.reachable", "网关可达", "Gateway reachable", "fail", `无法连接 ${gateway.host ?? "?"}:${gateway.port ?? "?"}${first?.code ? `（${first.code}）` : ""}；确认 Marvis 客户端在运行，或检查 gatewayPort`);
	});
	add(() => {
		if (gateway.agentReady === true) return check("gateway.agentReady", "助手就绪", "Agent ready", "ok", "agent_ready=true");
		if (gateway.reachable !== true) return check("gateway.agentReady", "助手就绪", "Agent ready", "warn", "网关不可达，无法判断 agent_ready");
		return check("gateway.agentReady", "助手就绪", "Agent ready", "fail", "agent_ready=false：网关在跑但助手未就绪，请求会排队或失败");
	});
	add(() => {
		const source = String(gateway.authSource ?? "");
		if (!source) return check("auth.source", "凭据来源", "Credential source", "fail", "没有解析到凭据；先在本机登录 Marvis，或跑 dsh-marvis login");
		const masked = String(gateway.maskedToken ?? "");
		if (source === "cache") return check("auth.source", "凭据来源", "Credential source", "warn", `来自本地缓存${masked ? `（${masked}）` : ""}，可能已过期；健康检查失败时用 dsh-marvis login 刷新`);
		return check("auth.source", "凭据来源", "Credential source", "ok", `来源 ${source}，不依赖过期缓存`);
	});
	add(() => {
		const wallet = facts.wallet;
		if (!wallet) return check("wallet.fresh", "额度新鲜度", "Credit balance freshness", "ok", "还没有余额读数（概览页会显示 —）；本项只在读到过期缓存时才告警");
		const ageMs = Number(wallet.cachedAt) > 0 ? now - Number(wallet.cachedAt) : 0;
		if (wallet.stale === true || ageMs > 12e4) return check("wallet.fresh", "额度新鲜度", "Credit balance freshness", "warn", `余额来自缓存，已 ${Math.round(ageMs / 1e3)}s 未刷新（阈值 ${Math.round(WALLET_STALE_MS / 1e3)}s）；打开概览页加 fresh=1 可强制刷新`);
		return check("wallet.fresh", "额度新鲜度", "Credit balance freshness", "ok", `余额 ${Math.round(ageMs / 1e3)}s 前读取，仍在新鲜窗口内`);
	});
	add(() => {
		const limit = Number(budget?.limit) || 0;
		const used = Number(budget?.usedTokens) || 0;
		if (o?.config?.budgetEnabled === false) return check("budget.over", "今日预算", "Daily budget", "ok", `本地预算已关闭（budgetEnabled=false），今日已用 ${used} token 不计入拦截`);
		if (limit > 0 && used >= limit) return check("budget.over", "今日预算", "Daily budget", "fail", `今日已用 ${used}/${limit} token，超出本地预算上限；提高 budgetDailyTokens 或等明日重置`);
		return check("budget.over", "今日预算", "Daily budget", "ok", `今日已用 ${used}/${limit} token`);
	});
	add(() => {
		const consecutive = Number(account.consecutiveRateLimits) || 0;
		if (consecutive > 0) {
			const cooldown = Number(account.cooldownUntil) || 0;
			return check("limiter.consecutiveRateLimits", "限流计数", "Rate-limit streak", "warn", `连续 ${consecutive} 次 429${cooldown > now ? `，冷却还剩 ${Math.ceil((cooldown - now) / 1e3)}s` : ""}；降低并发或调大 minIntervalMs`);
		}
		return check("limiter.consecutiveRateLimits", "限流计数", "Rate-limit streak", "ok", "近期没有连续 429");
	});
	add(() => {
		const dir = String(report?.stateDir ?? "");
		if (!dir) return check("state.dir", "状态目录", "State directory", "fail", "没有解析到状态目录；配置 stateDir 或设置 DSH_HOME");
		const result = canWrite(dir);
		if (result.ok) return check("state.dir", "状态目录", "State directory", "ok", result.pending ? `${dir} 尚不存在，其上级 ${result.probed} 可写，首次写入会自动创建` : `${dir} 可写`);
		return check("state.dir", "状态目录", "State directory", "fail", `${dir} 不可写${result.reason === "not-a-directory" ? `（${result.probed} 不是目录）` : `（探测 ${result.probed || "—"}）`}；限流/预算/快照都写不进去，检查目录权限或换 stateDir`);
	});
	add(() => {
		if (facts.modelCount <= 0) return check("models.count", "模型数", "Model count", "fail", "模型目录为空，provider 无法被选中");
		return check("models.count", "模型数", "Model count", "ok", `${facts.modelCount} 个模型可选`);
	});
	add(() => {
		if (snapshots.at === null) return check("snapshots.age", "快照新鲜度", "Snapshot freshness", "warn", `${snapshots.file} 里还没有任何一天；打开一次概览页即可写入今日快照`);
		const ageMs = now - snapshots.at;
		if (ageMs > 1728e5) return check("snapshots.age", "快照新鲜度", "Snapshot freshness", "warn", `最新快照是 ${Math.round(ageMs / 36e5)}h 前，超过 48h；每日快照可能没在跑`);
		return check("snapshots.age", "快照新鲜度", "Snapshot freshness", "ok", `最新快照 ${Math.round(ageMs / 36e5)}h 内`);
	});
	add(() => {
		if (accounts.length > 0) return check("accounts.empty", "账号池", "Account pool", "ok", `本地有 ${accounts.length} 个账号条目`);
		return check("accounts.empty", "账号池", "Account pool", "warn", "本地账号池为空；用 CLI 添加：dsh-marvis accounts add --label <名字>（token 从 stdin 读）");
	});
	return checks;
}
function summarizeChecks(checks) {
	const summary = {
		ok: 0,
		warn: 0,
		fail: 0
	};
	for (const item of checks) if (item.level === "ok" || item.level === "warn" || item.level === "fail") summary[item.level] += 1;
	return summary;
}
async function diagnosticsPayload(o) {
	const now = Number(typeof o.now === "function" ? o.now() : Date.now()) || Date.now();
	const report = await doctorReport({
		config: o.config,
		home: o.home,
		locale: o.locale
	});
	let budget = null;
	try {
		budget = readBudget({
			home: o.home,
			config: o.config,
			now
		});
	} catch {
		budget = null;
	}
	let accounts = [];
	try {
		accounts = (o.deps?.accountStore ?? new AccountStore({
			home: o.home,
			env: o.env
		})).list({ mask: true });
	} catch {
		accounts = [];
	}
	const snapshots = {
		file: snapshotsPath({
			home: o.home,
			config: o.config,
			env: o.env
		}),
		at: null
	};
	try {
		snapshots.at = newestSnapshotAt(snapshots.file);
	} catch {
		snapshots.at = null;
	}
	let wallet = null;
	try {
		wallet = o.deps?.peekWalletCache ? o.deps.peekWalletCache({
			host: o.config.gatewayHost,
			port: o.config.gatewayPort,
			home: o.home,
			ttlMs: 0
		}) : null;
	} catch {
		wallet = null;
	}
	const checks = buildChecks(o, report, {
		now,
		budget,
		accounts,
		snapshots,
		wallet,
		modelCount: Array.isArray(report?.models) ? report.models.length : 0
	});
	return {
		ok: true,
		generatedAt: new Date(now).toISOString(),
		report,
		checks,
		summary: summarizeChecks(checks)
	};
}
/**
* The account-pool tab: the effective switch policy plus every account's candidacy.
*
* Why a dedicated route instead of folding this into `/summary`: the console needs to explain
* an empty pool ("a1 is benched until 18:40 because MARVIS_QUOTA") and the user needs to change
* the policy without editing YAML. Both are state the per-turn summary does not carry.
*
* The policy view drops the absolute file path (only the basename is shown) and never includes
* tokens; candidates reuse the masked store rows.
*/
function poolPayload(o, now) {
	const store = o.deps.accountStore;
	const policy = o.deps.poolPolicy?.() ?? readPolicy({
		home: o.home,
		env: o.env
	});
	const accounts = typeof store?.list === "function" ? store.list({ mask: true }) : [];
	const active = typeof store?.active === "function" ? store.active() : null;
	const candidates = describeCandidates(accounts.map((account) => ({
		...account,
		active: active?.id === account.id
	})), now);
	const { file, ...values } = policy;
	return {
		ok: true,
		policy: values,
		file: typeof file === "string" ? file.split(/[\\/]/).pop() : policyPath(o.home, o.env).split(/[\\/]/).pop(),
		activeId: active?.id ?? null,
		accounts: candidates,
		usable: candidates.filter((entry) => !entry.benched).length,
		benched: candidates.filter((entry) => entry.benched).length
	};
}
//#endregion
export { ABSENT_CAPABILITIES, SNAPSHOT_STALE_MS, WALLET_STALE_MS, buildChecks, canWrite, capabilitiesPayload, diagnosticsPayload, modelsPayload, newestSnapshotAt, poolPayload, summarizeChecks };
