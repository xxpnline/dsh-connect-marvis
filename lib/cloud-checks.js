import { listAccounts } from "./cloud-accounts.js";
//#region src/cloud-checks.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* The cloud half of the diagnostics list (v1.15).
*
* The local checks in `web-routes-console.ts` answer "is the Marvis gateway healthy", which
* stopped being the question once the console became cloud-only: a machine with no Marvis
* client installed at all is a perfectly healthy install. These six verdicts describe the
* vault the cloud provider actually reads.
*
* Split out of `web-routes-console.ts` for the same reason `fs-probe.ts` was: that module sits
* against the 500-line structure gate, and this is a self-contained read of one file.
*
* Nothing here touches the network, and nothing here returns a credential: the only fields
* that leave are counts, a whole-day figure, and whether an account can renew itself.
*/
/** Accounts without a refresh token that expire within this window are called out. */
const STRANDED_WINDOW_MS = 10080 * 60 * 1e3;
/** Read the vault and reduce it to counts and ages. Throws only when the file cannot be read. */
function cloudFacts(options) {
	const nowMs = options.now;
	const day = 1440 * 60 * 1e3;
	const state = listAccounts({
		home: options.home,
		env: options.env,
		now: () => nowMs
	});
	const rows = state.accounts;
	const expiryMs = (row) => Number(row.expiresAt) > 0 ? Number(row.expiresAt) * 1e3 : null;
	let usable = 0;
	let renewing = 0;
	let stranded = 0;
	let expired = 0;
	let nearest = null;
	for (const row of rows) {
		if (row.expired) expired += 1;
		else usable += 1;
		const at = expiryMs(row);
		if (row.expired || at === null) continue;
		if (row.hasRefresh) renewing += 1;
		else if (at - nowMs < 6048e5) stranded += 1;
		if (nearest === null || at < nearest) nearest = at;
	}
	return {
		accounts: rows.length,
		usable,
		active: state.active,
		renewing,
		stranded,
		expired,
		nearestDays: nearest === null ? null : Math.max(0, Math.round((nearest - nowMs) / day)),
		addon: null,
		riskPausedMs: 0,
		riskWindow: null
	};
}
/**
* The six cloud verdicts. `cloud === null` means the vault read threw, which is itself a
* finding: it must not degrade into "the vault looks fine".
*/
function cloudVerdicts(facts) {
	const cloud = facts ?? null;
	const verdicts = [];
	if (cloud !== null && Number(cloud.riskPausedMs) > 0) {
		const seconds = Math.ceil(Number(cloud.riskPausedMs) / 1e3);
		verdicts.push({
			id: "cloud.risk",
			level: "warn",
			label: "风控退避",
			labelEn: "Risk backoff",
			detail: `云端以风控码拒绝了最近的请求，正在退避 ${seconds} 秒；这与账号无关，期间不会发出请求`
		});
	}
	if (cloud !== null && cloud.riskWindow) {
		const w = cloud.riskWindow;
		const span = w.minutes >= 60 ? `${Math.floor(w.minutes / 60)} 小时 ${w.minutes % 60} 分` : `${w.minutes} 分钟`;
		verdicts.push({
			id: "cloud.riskHistory",
			level: w.open ? "warn" : "ok",
			label: w.open ? "风控中" : "上次风控",
			labelEn: w.open ? "Risk blocked" : "Last risk block",
			detail: w.open ? `本次已被风控 ${span}（${w.count} 次拒绝），还没有成功过；不要连续重试` : `上次被风控持续 ${span}（${w.count} 次拒绝），之后已恢复正常`
		});
	}
	if (cloud !== null && cloud.addon !== null && cloud.addon !== void 0) verdicts.push(cloud.addon.found ? {
		id: "cloud.addon",
		level: "ok",
		label: "出票组件",
		labelEn: "Ticket addon",
		detail: `已找到 beacon_napi.node${cloud.addon.version ? `（${cloud.addon.version}）` : ""}`
	} : {
		id: "cloud.addon",
		level: "fail",
		label: "出票组件",
		labelEn: "Ticket addon",
		detail: "没有找到 beacon_napi.node；云端请求会失败。装一次 Marvis 客户端，或用 MARVIS_BEACON_ADDON 指向它"
	});
	if (cloud === null) verdicts.push({
		id: "cloud.vault",
		level: "fail",
		label: "云端金库",
		labelEn: "Cloud vault",
		detail: "读取云端账号库失败；文件可能损坏，可在「云端账号」页重新导入"
	});
	else if (cloud.accounts === 0) verdicts.push({
		id: "cloud.vault",
		level: "warn",
		label: "云端金库",
		labelEn: "Cloud vault",
		detail: "云端账号库是空的；用「QQ 登录」「微信登录」或从客户端导入一个账号"
	});
	else verdicts.push({
		id: "cloud.vault",
		level: "ok",
		label: "云端金库",
		labelEn: "Cloud vault",
		detail: `云端账号库有 ${cloud.accounts} 个账号`
	});
	if (cloud === null) verdicts.push({
		id: "cloud.usable",
		level: "warn",
		label: "可用账号",
		labelEn: "Usable accounts",
		detail: "云端账号库读取失败，无法判断可用账号"
	});
	else if (cloud.usable === 0) verdicts.push({
		id: "cloud.usable",
		level: "fail",
		label: "可用账号",
		labelEn: "Usable accounts",
		detail: `${cloud.accounts} 个账号全部过期；重新登录其中一个即可恢复`
	});
	else verdicts.push({
		id: "cloud.usable",
		level: "ok",
		label: "可用账号",
		labelEn: "Usable accounts",
		detail: `${cloud.usable}/${cloud.accounts} 个账号仍可用（${cloud.expired} 个已过期）`
	});
	if (cloud === null) verdicts.push({
		id: "cloud.renewal",
		level: "warn",
		label: "续期窗口",
		labelEn: "Renewal window",
		detail: "云端账号库读取失败，无法判断到期时间"
	});
	else if (cloud.accounts === 0) verdicts.push({
		id: "cloud.renewal",
		level: "warn",
		label: "续期窗口",
		labelEn: "Renewal window",
		detail: "还没有账号，续期无从谈起"
	});
	else if (cloud.stranded > 0) verdicts.push({
		id: "cloud.renewal",
		level: "warn",
		label: "续期窗口",
		labelEn: "Renewal window",
		detail: `${cloud.stranded} 个账号 ${cloud.nearestDays ?? "?"} 天内到期且没有 refresh token，到期后只能重新登录`
	});
	else if (cloud.expired > 0) verdicts.push({
		id: "cloud.renewal",
		level: "warn",
		label: "续期窗口",
		labelEn: "Renewal window",
		detail: `${cloud.expired} 个账号已过期；其余最近的在 ${cloud.nearestDays ?? "?"} 天后到期`
	});
	else verdicts.push({
		id: "cloud.renewal",
		level: "ok",
		label: "续期窗口",
		labelEn: "Renewal window",
		detail: `最近的在 ${cloud.nearestDays ?? "?"} 天后到期，可自动续期`
	});
	if (cloud === null) verdicts.push({
		id: "cloud.credits",
		level: "warn",
		label: "云端积分",
		labelEn: "Cloud credits",
		detail: "云端账号库读取失败，积分未读取"
	});
	else if (cloud.usable === 0) verdicts.push({
		id: "cloud.credits",
		level: "warn",
		label: "云端积分",
		labelEn: "Cloud credits",
		detail: "没有可用账号，积分无法读取"
	});
	else verdicts.push({
		id: "cloud.credits",
		level: "ok",
		label: "云端积分",
		labelEn: "Cloud credits",
		detail: `${cloud.usable} 个可用账号的积分显示在「云端账号」页`
	});
	if (cloud === null) verdicts.push({
		id: "cloud.active",
		level: "warn",
		label: "当前账号",
		labelEn: "Active account",
		detail: "云端账号库读取失败，无法判断当前账号"
	});
	else if (cloud.accounts === 0) verdicts.push({
		id: "cloud.active",
		level: "warn",
		label: "当前账号",
		labelEn: "Active account",
		detail: "还没有账号可用"
	});
	else if (!cloud.active) verdicts.push({
		id: "cloud.active",
		level: "warn",
		label: "当前账号",
		labelEn: "Active account",
		detail: `${cloud.accounts} 个账号里没有选中任何一个；在「云端账号」页点一行即可选定`
	});
	else {
		const tail = cloud.active.length > 4 ? cloud.active.slice(-4) : cloud.active;
		verdicts.push({
			id: "cloud.active",
			level: cloud.usable > 0 ? "ok" : "warn",
			label: "当前账号",
			labelEn: "Active account",
			detail: `当前使用尾号 ${tail} 的账号`
		});
	}
	return verdicts;
}
//#endregion
export { STRANDED_WINDOW_MS, cloudFacts, cloudVerdicts };
