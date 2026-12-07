window.__ModuleLoader__.load({
	id: "dsh-connect-marvis",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region \0rolldown/runtime.js
		var __create = Object.create;
		var __defProp = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __getProtoOf = Object.getPrototypeOf;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
			return to;
		};
		var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", {
			value: mod,
			enumerable: true
		}) : target, mod));
		//#endregion
		let react = require("react");
		react = __toESM(react, 1);
		//#region src/client/types.ts
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** V3 client foundation: frozen constants + shared local types/guards. */
		const PACKAGE_ID = "dsh-connect-marvis";
		const SECTION_SLOT = "settings.section";
		const ICON_SLOT = "settings.section.icon";
		const SUMMARY_PATH = "/marvis/summary";
		const MODELS_PATH = "/marvis/models";
		const CAPABILITIES_PATH = "/marvis/capabilities";
		const DIAGNOSTICS_PATH = "/marvis/diagnostics";
		const ACTION_USE = "/marvis/account-use";
		const ACTION_REMOVE = "/marvis/account-remove";
		const ACTION_TEST = "/marvis/account-test";
		const ACTION_REFRESH = "/marvis/account-refresh";
		const ACTION_BATCH = "/marvis/accounts-test-batch";
		const ACTION_EXPORT = "/marvis/accounts-export";
		const ACTION_IMPORT = "/marvis/accounts-import";
		const ACTION_REDETECT = "/marvis/accounts-redetect";
		const CLOUD_ACCOUNTS_PATH = "/marvis/cloud-accounts";
		const CLOUD_WALLETS_PATH = "/marvis/cloud-wallets";
		const CLOUD_POOL_PATH = "/marvis/cloud-pool";
		const ACTION_POOL = "/marvis/pool-policy";
		const ACTION_CONTEXT_WARN = "/marvis/context-warn";
		const ACTION_CONTEXT_RESCUE = "/marvis/context-rescue";
		const REFRESH_MS = 300 * 1e3;
		const PILL_SLOT = "conversation.input.right";
		const LABEL_SLOT = "conversation.input.model.label";
		const DOCK_SLOT = "conversation.composer.dock";
		const OPTIONS_SLOT = "conversation.input.model.options";
		const MODEL_LABEL_OFF = typeof globalThis !== "undefined" && globalThis.__DCM_MODEL_LABEL_OFF__ === true;
		function isRecord(value) {
			return typeof value === "object" && value !== null && !Array.isArray(value);
		}
		//#endregion
		//#region src/client/locale.ts
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** Locale singleton + COPY surface from lib/client.js:340-380 and :1932-1937. */
		const COPY = {
			zh: {
				tabCloud: "云端账号",
				cloudTitle: "云端账号",
				cloudHint: "这些账号驱动「Marvis 云端（免客户端）」provider：不需要本机客户端，扫码或从客户端导入即可。",
				cloudNowUsing: "当前使用",
				cloudNowNone: "还没有选中账号",
				cloudCredits: "剩余 / 总额",
				benchPaused: "暂停 {n} 分钟",
				cloudTotal: "总额",
				cloudUsableLabel: "个可用",
				cloudEmpty: "还没有账号。点下面的「从客户端导入」或扫码登录。",
				cloudActive: "使用中",
				cloudEmptyBadge: "已用尽",
				cloudSwitchTo: "换到这个",
				cloudOutOfCredit: "当前账号额度已用尽",
				cloudOutOfCreditBody: "切到 {label}（剩 {avail}）就能继续对话。",
				cloudFundedLabel: "个有额度",
				cloudSpentLabel: "个已用尽",
				cloudExpired: "已过期",
				cloudValidUntil: "到期",
				cloudKindWx: "微信",
				cloudKindQq: "QQ",
				cloudSetActive: "切换",
				cloudRename: "改名",
				cloudRenamePrompt: "账号显示名",
				cloudRemove: "删除",
				cloudRemoveConfirm: "确定删除账号",
				cloudAddTitle: "添加账号",
				cloudImport: "从客户端导入",
				cloudImportHint: "导入前请先完全退出 Marvis 客户端（它运行时独占 cookie 数据库）；插件会读取它当前登录的账号与昵称。",
				cloudLoginTitle: "扫码登录",
				cloudLoginHint: "点「QQ 登录」或「微信登录」，这里会直接显示二维码：用手机扫完，账号自动加进来。浏览器起不来时，也可以把跳转地址粘贴到下面的框里。",
				cloudLoginQq: "QQ 登录",
				cloudLoginWx: "微信登录",
				cloudLoginOpened: "已打开授权页，扫码后把跳转地址粘贴到下面",
				cloudLoginPaste: "粘贴跳转地址，例如 https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth?code=...&state=...",
				cloudLoginSubmit: "提交登录",
				cloudCheck: "检查登录状态",
				cloudCheckHint: "已向服务端核对；租约快到期的账号会自动续期。",
				cloudAlive: "可用",
				cloudDead: "需重新登录",
				cloudRelogin: "重新登录",
				cloudQrOpened: "二维码已生成，请用手机扫码",
				cloudQrAlt: "登录二维码",
				cloudQrHint: "扫码后在手机上确认登录；这个窗口会自动完成兑换，不需要复制任何地址。",
				cloudQrCancel: "取消",
				cloudQrScanned: "已扫码，正在兑换登录态…",
				cloudQrFailed: "二维码没能生成",
				cloudQrExpired: "二维码已过期，请重新点登录",
				coverageTitle: "覆盖情况",
				coverageVerified: "已实测",
				coverageObserved: "仅观测",
				coverageLanes: "分组数",
				coverageRisk: "风险分布",
				riskRead: "只读",
				riskWrite: "写入",
				riskControl: "控制",
				dockTitle: "云端账号",
				dockAccount: "账号",
				dockState: "状态",
				dockAlive: "可用",
				dockDead: "需重新登录",
				dockCurrent: "使用中",
				dockUnchecked: "未检查",
				dockEmpty: "还没有云端账号",
				dockAccounts: "个账号",
				dockLastRefresh: "最近检查",
				poolPolicyTitle: "自动换号策略",
				poolPolicyHint: "默认关闭。风控按机器判定，换号换不来干净账号，只会把请求密度放大；需要容错时再打开，只在请求发出前切换。",
				poolStats: "可用 {usable} · 冷却中 {benched}",
				autoSwitchOn: "自动换号：开",
				autoSwitchOff: "自动换号：关",
				switchQuota: "额度用尽换号",
				switchQuotaHint: "某个账号额度用尽时切到下一个。默认打开；关掉后额度用尽就直接报错，不再换号。",
				switchRateLimit: "限流换号",
				switchRateLimitHint: "被限流（429 或冷却中）时切到下一个。默认打开；关掉后原地等待，不换号。",
				on: "开",
				off: "关",
				poolPolicySaved: "换号策略已更新",
				poolPolicyFile: "策略文件",
				nav: "Marvis",
				title: "Marvis",
				subtitle: "云端账号池 · 免客户端",
				balance: "剩余 token 额度",
				today: "今日已用",
				budget: "本地预算余量",
				days: "预估可用天数",
				accounts: "账号池",
				rateLimit: "限流状态",
				model: "模型 / 推理强度",
				snapshot: "每日额度快照（非签到）",
				refresh: "刷新",
				refreshing: "刷新中…",
				notConfigured: "未配置账号池",
				accountTitle: "当前登录账号",
				accountSignedIn: "已登录",
				accountSignedOut: "未登录",
				accountUnknown: "读不到登录态",
				accountReason: "原因",
				identityNoNickname: "（无昵称）",
				identityType: "登录方式",
				identityExpiresIn: "token 剩余",
				normal: "正常",
				insufficient: "观测不足",
				observedDays: "基于 {n} 天真实用量",
				noData: "暂无数据",
				stale: "缓存",
				connection: "连接",
				ready: "已连接",
				noToken: "未找到凭据",
				auth: "鉴权失败",
				unreachable: "gateway 不可达",
				cloudFallback: "本机 gateway 未运行 · 云端 {n} 个账号可用",
				cloudOnlyOk: "云端 {n} 个账号可用",
				cloudOnlyNone: "云端没有可用账号，去「云端账号」页扫码或导入",
				cloudFallbackAuth: "本机凭据被拒 · 云端 {n} 个账号可用",
				agentNotReady: "agent 未就绪",
				unknown: "未知状态",
				budgetOver: "本地预算已用完（非 Marvis 额度）",
				budgetCap: "每日上限",
				budgetUnlimited: "上限：跟随账号积分",
				budgetCharged: "已计",
				budgetCached: "缓存（不收费）",
				percent: "占比",
				accountsActive: "活动账号",
				accountsNone: "无",
				pillTitle: "Marvis 额度",
				pillPercent: "额度占比",
				limiterActive: "冷却中",
				limiterIdle: "正常",
				snapshotEmpty: "暂无快照数据",
				effortUnavailable: "Marvis 未提供推理强度（该服务没有 effort 档位）",
				effortMissing: "推理强度：Marvis 未提供",
				use: "切换",
				test: "测试",
				remove: "移除",
				lastOkAt: "最近成功",
				never: "从未",
				walletOf: "钱包",
				lastError: "最近错误",
				benched: "已停用",
				modelId: "模型 ID",
				contextWindow: "最大上下文",
				maxTokens: "最大输出",
				contextNote: "（上限是保护值，不是实测窗口）",
				effortLabel: "推理强度",
				modelDefault: "默认",
				modelsLocalTitle: "本机 gateway 模型",
				modelsCloudTitle2: "云端模型",
				modelsCloudTitle: "云端模型（marvis-cloud）",
				modelsCloudHint: "这些是云端端点接受的 slot id：发送上游模型 id 会被拒绝。",
				modelVision: "图像输入",
				modelVisionYes: "支持",
				modelRoutedTo: "实际上游",
				capabilitiesIntro: "本机 gateway 共 {n} 个 action，按用途分为以下分组。",
				absentTitle: "本服务不提供的能力",
				diagConnection: "连接",
				diagLink: "状态",
				gatewayHost: "gateway 地址",
				reachable: "可访问",
				agentReady: "agent 就绪",
				authSource: "凭据来源",
				maskedToken: "凭据（掩码）",
				diagState: "状态与版本",
				version: "版本",
				stateDir: "状态目录",
				modelCount: "模型数",
				diagLimiter: "限流",
				limiterEnabled: "启用",
				minInterval: "最小间隔",
				maxConcurrent: "最大并发",
				diagBudget: "每日预算",
				budgetEnabled: "启用",
				budgetDaily: "每日上限",
				diagErrors: "诊断错误",
				noErrors: "无错误",
				actionOk: "操作成功：{action}",
				actionFailed: "操作失败：{action}",
				tabOverview: "总览",
				tabAccounts: "账号池",
				tabModels: "模型",
				tabCapabilities: "能力",
				tabDiagnostics: "诊断",
				addViaCli: "用 CLI 添加：node lib/bin.js accounts add --label <名称> --token-stdin",
				poolTitle: "账号池",
				poolSelected: "已选 {n}/{total}",
				poolPickAll: "全选或清空",
				batchTest: "测试勾选的账号",
				batchTestPicked: "测试勾选的 {n} 个账号",
				redetect: "重新检测账号",
				exportAccounts: "导出账号",
				importAccounts: "导入账号",
				importPick: "选择文件…",
				exportWarn: "导出默认不含 token；含 token 的文件等同密码，别外传。",
				importMode: "导入方式",
				importMerge: "合并（同名跳过）",
				importReplace: "替换（先清空）",
				activityTitle: "活动记录",
				activityEmpty: "暂无账号池活动。",
				activityLimit: "最近 {n} 条",
				activityAll: "全部",
				activityMore: "加载更多",
				activityExport: "导出日志",
				activityKinds: "按类型筛选",
				batchResult: "批量测试：{passed}/{tested} 通过",
				importResult: "导入：新增 {added}，跳过 {skipped}，失败 {failed}",
				exportDone: "已导出 {n} 个账号",
				redetectResult: "检测完成：{reason}",
				copyCommand: "复制命令",
				accountFingerprint: "账号指纹",
				daysLeft: "天",
				limiter: "限流",
				yes: "是",
				no: "否",
				minutesAgo: "{n} 分钟前",
				hoursAgo: "{n} 小时前",
				daysAgo: "{n} 天前",
				justNow: "刚刚",
				usageTrend: "每日用量趋势",
				usageEmpty: "数据不足（需 ≥2 天）",
				addViaCliHint: "复制到终端执行（本页不会代跑命令）",
				benchedUntil: "停用到 {at}",
				diagChecked: "最近一次检查",
				walletBar: "钱包占比",
				pillTooltip: "Marvis 额度：{avail} / {total}（{pct}）",
				copyDiagnostics: "复制诊断信息",
				copied: "已复制",
				diagChecks: "体检结果",
				diagChecksSummary: "共 {ok} 项正常 · {warn} 项提醒 · {fail} 项异常",
				diagLevelOk: "正常",
				diagLevelWarn: "提醒",
				diagLevelFail: "异常",
				capabilityAction: "action",
				capabilityTier: "等级",
				capabilityRisk: "风险",
				capabilitySummary: "用途",
				accountTableLabel: "账号",
				accountTableState: "状态",
				accountTableEndpoint: "接入点",
				accountTableWallet: "钱包",
				accountTableActions: "操作",
				poolPick: "选择",
				addAccountHint: "也可以在这里直接加一个账号：填名称和 token，提交即入库。",
				addAccountLabel: "名称",
				addAccountLabelPh: "例如：主号",
				addAccountHost: "地址",
				addAccountPort: "端口",
				addAccountToken: "Token",
				addAccountTokenPh: "粘贴该账号的 token",
				addAccountSubmit: "添加账号",
				active: "使用中",
				healthCardTitle: "体检",
				healthCardHint: "{warn} 项提醒 · {fail} 项异常",
				healthCardOk: "全部正常",
				healthCardUnknown: "还没有体检数据",
				save: "保存",
				saving: "保存中…",
				discard: "放弃修改",
				dirtyHint: "● 未保存",
				savedHint: "已保存",
				saveFailed: "保存失败：{message}",
				panelCrashed: "这个面板渲染时出错了。切到别的 tab 再切回来可以重试；如果一直这样，请把浏览器控制台里的报错发出来。",
				loadFailed: "读取 dashboard 失败：{message}",
				retry: "重试",
				cloudEmptyTitle: "还没有云端账号",
				cloudEmptyHint: "用下面的「从客户端导入」把它正在用的账号拿进来，或者直接扫码登录。",
				modalConfirm: "确定",
				modalCancel: "取消",
				modalRemoveTitle: "删除云端账号",
				modalRemoveBody: "将从本机 vault 里移除 {label}（{tail}）。这只删本机的记录，不会动服务端的登录态。",
				modalRenameTitle: "给云端账号改名",
				modalRenameLabel: "名称",
				capabilitiesEmptyHint: "先连上本机 gateway：设置页顶部应显示「已连接」，否则点刷新重试。",
				diagnosticsEmptyHint: "诊断数据还没取到；点上面的刷新按钮重试一次。",
				modelsEmptyHint: "本机 gateway 没报出可用模型；确认 Marvis 客户端在运行后刷新。",
				dismiss: "知道了",
				partialLoad: "{total} 项数据里有 {count} 项没取到",
				partialLoadDetail: "看是哪几项",
				checkHint: "建议",
				tabContext: "上下文提醒",
				contextTitle: "上下文提醒",
				contextIntro: "当请求接近模型窗口时，在会话里提醒一次。超出窗口会由插件自动折叠最旧历史（见下方「超窗自动折叠」），不需要手动压缩。只影响 Marvis 云端。",
				contextCurrent: "当前值",
				contextRatioLabel: "提醒阈值（占窗口比例）",
				contextOff: "关闭",
				contextSave: "保存",
				contextInvalid: "请输入 0 到 0.99 之间的数字。",
				contextSaved: "已保存，下一条消息生效。",
				contextSaveFailed: "保存失败：{message}",
				contextHelpTitle: "说明与建议",
				contextNoteDefault: "默认 0.85：估算 prompt 达到模型窗口的 85% 时提醒。",
				contextNoteOff: "0 = 关闭；范围 0–0.99。建议 0.80–0.90：既留出压缩和回复的空间，又不至于太早打扰。",
				contextNoteOnce: "每个会话只提醒一次，不会每轮重复。",
				contextNoteBeforeWall: "提醒只在还能发消息时注入。超出 100% 时不会死掉：插件会自动把最旧的历史折叠成摘要再重发，会话继续。",
				contextNoteNoTrim: "折叠只是这次请求改用摘要，原始历史仍完整保存在会话记录里，没有丢弃。",
				contextNoteRecovery: "看到提醒不需要做什么。真到超窗时插件会自动折叠（目标窗口的 60%，每次最多 8 轮），并在会话里告诉你折叠了多少条。",
				rescueTitle: "超窗自动折叠",
				rescueIntro: "请求确认超出模型窗口时，先通过宿主压缩服务把最旧历史折叠成摘要，再自动重发本条请求。默认开启。",
				rescueOn: "已开启 — 点击关闭",
				rescueOff: "已关闭 — 点击开启",
				rescueStateOn: "开",
				rescueStateOff: "关",
				rescueNoteHow: "折叠目标为窗口的 60%；每段不超过窗口的 35%，一次最多 8 段；折叠由宿主 compaction 事务完成，历史被替换为可审计的摘要，不是丢弃。",
				rescueNoteHost: "需要宿主提供 tokenMeter / compaction / agents 服务（billion-context 或原生 compaction-basic 均可）；缺少时本开关不产生任何行为，超窗仍按原样报错。",
				rescueNoteNoTrim: "只在确认超窗时运行；绝不按估算裁剪历史，接近窗口的提醒（上方阈值）不受影响。"
			},
			en: {
				tabCloud: "Cloud",
				cloudTitle: "Cloud accounts",
				cloudHint: "These accounts drive the \"Marvis Cloud (no client)\" provider: no local client needed -- scan a code or import from the client.",
				cloudNowUsing: "In use",
				cloudNowNone: "No account selected yet",
				cloudCredits: "Left / total",
				benchPaused: "paused {n} min",
				cloudTotal: "Total",
				cloudUsableLabel: "usable",
				cloudEmpty: "No accounts yet. Import from the client, or scan a code below.",
				cloudActive: "active",
				cloudEmptyBadge: "out of credit",
				cloudSwitchTo: "Switch to this",
				cloudOutOfCredit: "The active account is out of credit",
				cloudOutOfCreditBody: "Switching to {label} ({avail} left) is enough to keep going.",
				cloudFundedLabel: "with credit",
				cloudSpentLabel: "out of credit",
				cloudExpired: "expired",
				cloudValidUntil: "expires",
				cloudKindWx: "WeChat",
				cloudKindQq: "QQ",
				cloudSetActive: "Use",
				cloudRename: "Rename",
				cloudRenamePrompt: "Display name",
				cloudRemove: "Remove",
				cloudRemoveConfirm: "Remove account",
				cloudAddTitle: "Add an account",
				cloudImport: "Import from client",
				cloudImportHint: "Quit the Marvis client first: it holds the cookie database open while running. The import reads whichever account it is signed in as, including the nickname.",
				cloudLoginTitle: "Scan to sign in",
				cloudLoginHint: "The button paints the QR right here: scan it with your phone and the account is added. If the browser cannot start, the paste box below still works.",
				cloudLoginQq: "QQ sign-in",
				cloudLoginWx: "WeChat sign-in",
				cloudLoginOpened: "Authorize page opened — paste the landing URL below",
				cloudLoginPaste: "Paste the landing URL, e.g. https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth?code=...&state=...",
				cloudLoginSubmit: "Submit",
				cloudCheck: "Check sign-in status",
				cloudCheckHint: "Checked with the server; accounts whose lease is running out were renewed.",
				cloudAlive: "usable",
				cloudDead: "needs sign-in",
				cloudRelogin: "Sign in again",
				cloudQrOpened: "QR code ready — scan it with your phone",
				cloudQrAlt: "Sign-in QR code",
				cloudQrHint: "Approve on your phone; this panel finishes the exchange by itself, no URL to copy.",
				cloudQrCancel: "Cancel",
				cloudQrScanned: "Scanned — exchanging the sign-in…",
				cloudQrFailed: "The QR code could not be painted",
				cloudQrExpired: "The QR code expired — start over",
				coverageTitle: "Coverage",
				coverageVerified: "verified",
				coverageObserved: "observed only",
				coverageLanes: "lanes",
				coverageRisk: "by risk",
				riskRead: "read",
				riskWrite: "write",
				riskControl: "control",
				dockTitle: "Cloud accounts",
				dockAccount: "Account",
				dockState: "State",
				dockAlive: "usable",
				dockDead: "need sign-in",
				dockCurrent: "in use",
				dockUnchecked: "not checked",
				dockEmpty: "no cloud accounts yet",
				dockAccounts: "accounts",
				dockLastRefresh: "last checked",
				poolPolicyTitle: "Automatic account switching",
				poolPolicyHint: "Off by default. Risk control is decided per machine, so another account is not a clean channel — rotation only raises the request density that caused the block. Turn it on when you want failover; switching still happens only before a request goes out.",
				poolStats: "usable {usable} · cooling down {benched}",
				autoSwitchOn: "Auto-switch: on",
				autoSwitchOff: "Auto-switch: off",
				switchQuota: "Switch when out of credit",
				switchQuotaHint: "Move to the next account when this one runs out. On by default; turn it off to fail instead of switching.",
				switchRateLimit: "Switch on rate limit",
				switchRateLimitHint: "Move to the next account when throttled (429 or cooling down). On by default; turn it off to wait instead.",
				on: "on",
				off: "off",
				poolPolicySaved: "Switching policy updated",
				poolPolicyFile: "Policy file",
				nav: "Marvis",
				title: "Marvis",
				subtitle: "Cloud account pool · no client",
				balance: "Remaining tokens",
				today: "Used today",
				budget: "Local budget left",
				days: "Estimated days left",
				accounts: "Account pool",
				rateLimit: "Rate limiting",
				model: "Model / effort",
				snapshot: "Daily quota snapshot (not check-in)",
				refresh: "Refresh",
				refreshing: "Refreshing…",
				notConfigured: "No account pool configured",
				accountTitle: "Signed-in account",
				accountSignedIn: "Signed in",
				accountSignedOut: "Not signed in",
				accountUnknown: "Sign-in state unavailable",
				accountReason: "reason",
				identityNoNickname: "(no nickname)",
				identityType: "Sign-in",
				identityExpiresIn: "Token expires in",
				normal: "Normal",
				insufficient: "Not enough data",
				observedDays: "From {n} days of real usage",
				noData: "No data yet",
				stale: "cached",
				connection: "Connection",
				ready: "Connected",
				noToken: "No credential",
				auth: "Authentication failed",
				unreachable: "Gateway unreachable",
				cloudFallback: "Local gateway down · {n} cloud account(s) ready",
				cloudOnlyOk: "{n} cloud account(s) ready",
				cloudOnlyNone: "No cloud account can answer — sign one in on the Cloud tab",
				cloudFallbackAuth: "Local credential refused · {n} cloud account(s) ready",
				agentNotReady: "Agent not ready",
				unknown: "Unknown state",
				budgetOver: "local budget spent, not a Marvis quota",
				budgetCap: "Daily cap",
				budgetUnlimited: "cap: the pool's credits",
				budgetCharged: "charged",
				budgetCached: "cache (free)",
				percent: "share",
				accountsActive: "Active account",
				accountsNone: "None",
				pillTitle: "Marvis quota",
				pillPercent: "Quota share",
				limiterActive: "Cooling down",
				limiterIdle: "Normal",
				snapshotEmpty: "No snapshot data yet",
				effortUnavailable: "Marvis does not expose reasoning effort (the service has no effort levels)",
				effortMissing: "Reasoning effort: not provided by Marvis",
				use: "Use",
				test: "Test",
				remove: "Remove",
				lastOkAt: "Last success",
				never: "Never",
				walletOf: "Wallet",
				lastError: "Last error",
				benched: "Benched",
				modelId: "Model id",
				contextWindow: "Max context",
				maxTokens: "Max output",
				contextNote: "(a guard value, not a measured window)",
				effortLabel: "Reasoning effort",
				modelDefault: "Default",
				modelsLocalTitle: "Local gateway models",
				modelsCloudTitle2: "Cloud models",
				modelsCloudTitle: "Cloud models (marvis-cloud)",
				modelsCloudHint: "These are the slot ids the cloud endpoint accepts; sending an upstream model id is rejected.",
				modelVision: "Image input",
				modelVisionYes: "yes",
				modelRoutedTo: "Routes to",
				capabilitiesIntro: "The local gateway exposes {n} actions, grouped by purpose below.",
				absentTitle: "Not provided by this service",
				diagConnection: "Connection",
				diagLink: "Status",
				gatewayHost: "Gateway",
				reachable: "Reachable",
				agentReady: "Agent ready",
				authSource: "Credential source",
				maskedToken: "Credential (masked)",
				diagState: "State and version",
				version: "Version",
				stateDir: "State dir",
				modelCount: "Models",
				diagLimiter: "Rate limiting",
				limiterEnabled: "Enabled",
				minInterval: "Min interval",
				maxConcurrent: "Max concurrency",
				diagBudget: "Daily budget",
				budgetEnabled: "Enabled",
				budgetDaily: "Daily cap",
				diagErrors: "Diagnostic errors",
				noErrors: "No errors",
				actionOk: "Done: {action}",
				actionFailed: "Failed: {action}",
				tabOverview: "Overview",
				tabAccounts: "Accounts",
				tabModels: "Models",
				tabCapabilities: "Capabilities",
				tabDiagnostics: "Diagnostics",
				addViaCli: "Add with the CLI: node lib/bin.js accounts add --label <name> --token-stdin",
				poolTitle: "Account pool",
				poolSelected: "{n}/{total} selected",
				poolPickAll: "Select or clear every account",
				batchTest: "Test selected",
				batchTestPicked: "Test {n} selected",
				redetect: "Re-detect accounts",
				exportAccounts: "Export accounts",
				importAccounts: "Import accounts",
				importPick: "Choose a file…",
				exportWarn: "Exports omit tokens by default; a file with tokens is a password — keep it private.",
				importMode: "Import mode",
				importMerge: "Merge (skip same label)",
				importReplace: "Replace (clear first)",
				activityTitle: "Activity",
				activityEmpty: "No account-pool activity yet.",
				activityLimit: "Last {n}",
				activityAll: "All",
				activityMore: "Load more",
				activityExport: "Export log",
				activityKinds: "Filter by kind",
				batchResult: "Batch test: {passed}/{tested} passed",
				importResult: "Imported: {added} added, {skipped} skipped, {failed} failed",
				exportDone: "Exported {n} accounts",
				redetectResult: "Detected: {reason}",
				copyCommand: "Copy command",
				accountFingerprint: "Account fingerprint",
				daysLeft: "days",
				limiter: "Limiter",
				yes: "yes",
				no: "no",
				minutesAgo: "{n} min ago",
				hoursAgo: "{n} h ago",
				daysAgo: "{n} d ago",
				justNow: "just now",
				usageTrend: "Daily usage trend",
				usageEmpty: "Not enough data (needs ≥2 days)",
				addViaCliHint: "Copy into a terminal (this page never runs commands)",
				benchedUntil: "Benched until {at}",
				diagChecked: "Last checked",
				walletBar: "Wallet share",
				pillTooltip: "Marvis quota: {avail} / {total} ({pct})",
				copyDiagnostics: "Copy diagnostics",
				copied: "Copied",
				diagChecks: "Health checks",
				diagChecksSummary: "{ok} ok · {warn} watch · {fail} failing",
				diagLevelOk: "ok",
				diagLevelWarn: "watch",
				diagLevelFail: "failing",
				capabilityAction: "action",
				capabilityTier: "Tier",
				capabilityRisk: "Risk",
				capabilitySummary: "What it does",
				accountTableLabel: "Account",
				accountTableState: "State",
				accountTableEndpoint: "Endpoint",
				accountTableWallet: "Wallet",
				accountTableActions: "Actions",
				poolPick: "Select",
				addAccountHint: "Or add an account right here: name it, paste its token, submit.",
				addAccountLabel: "Label",
				addAccountLabelPh: "e.g. Main",
				addAccountHost: "Host",
				addAccountPort: "Port",
				addAccountToken: "Token",
				addAccountTokenPh: "paste this account's token",
				addAccountSubmit: "Add account",
				active: "in use",
				healthCardTitle: "Health",
				healthCardHint: "{warn} watch · {fail} failing",
				healthCardOk: "All clear",
				healthCardUnknown: "No health data yet",
				save: "Save",
				saving: "Saving…",
				discard: "Discard changes",
				dirtyHint: "● Unsaved changes",
				savedHint: "Saved",
				saveFailed: "Could not save: {message}",
				panelCrashed: "This panel failed while rendering. Switching tabs and back retries it; if it keeps happening, send the error from the browser console.",
				loadFailed: "Could not read the dashboard: {message}",
				retry: "Retry",
				cloudEmptyTitle: "No cloud accounts yet",
				cloudEmptyHint: "Use “Import from client” below to take the one it is already signed in with, or sign in with a QR code.",
				modalConfirm: "Confirm",
				modalCancel: "Cancel",
				modalRemoveTitle: "Remove cloud account",
				modalRemoveBody: "This drops {label} ({tail}) from the local vault. It does not sign the account out on the server.",
				modalRenameTitle: "Rename cloud account",
				modalRenameLabel: "Name",
				capabilitiesEmptyHint: "Connect the local gateway first: the header should say \"connected\". If it does not, hit refresh.",
				diagnosticsEmptyHint: "The diagnostics payload has not arrived yet; try the refresh button above.",
				modelsEmptyHint: "The local gateway reported no models; start the Marvis client, then refresh.",
				dismiss: "Got it",
				partialLoad: "{count} of {total} reads did not come back",
				partialLoadDetail: "See which",
				checkHint: "What to do",
				tabContext: "Context",
				contextTitle: "Context reminder",
				contextIntro: "Warn once in the conversation when a request nears the model window. Going over it is handled for you: the plugin folds the oldest history automatically (see Overflow auto-fold below). marvis-cloud only.",
				contextCurrent: "Current value",
				contextRatioLabel: "Warn at (share of the window)",
				contextOff: "Off",
				contextSave: "Save",
				contextInvalid: "Enter a number between 0 and 0.99.",
				contextSaved: "Saved. Applies to the next message.",
				contextSaveFailed: "Could not save: {message}",
				contextHelpTitle: "What this does",
				contextNoteDefault: "Default 0.85: warn when the estimated prompt reaches 85% of the model window.",
				contextNoteOff: "0 = off; range 0–0.99. 0.80–0.90 is the recommended band: enough room to compress and answer, without nagging too early.",
				contextNoteOnce: "At most one reminder per conversation; it will not repeat every turn.",
				contextNoteBeforeWall: "The reminder is only injected while a request can still be sent. Past 100% nothing breaks: the plugin folds the oldest history into a summary and re-sends, and the conversation continues.",
				contextNoteNoTrim: "Folding only changes what THIS request carries. The original history stays intact in the session log — nothing is dropped.",
				contextNoteRecovery: "Nothing to do when a reminder appears. If a request does overflow, the plugin folds automatically (target 60% of the window, at most 8 rounds) and tells you how many messages it folded.",
				rescueTitle: "Overflow auto-fold",
				rescueIntro: "On a confirmed context overflow, fold the oldest history into summaries through the host compaction service, then resend the request automatically. On by default.",
				rescueOn: "On — click to turn off",
				rescueOff: "Off — click to turn on",
				rescueStateOn: "on",
				rescueStateOff: "off",
				rescueNoteHow: "Folds down to 60% of the window, in chunks of at most 35%, at most 8 chunks per rescue. The host compaction transaction replaces history with auditable summaries — nothing is silently dropped.",
				rescueNoteHost: "Needs the host tokenMeter / compaction / agents services (billion-context or native compaction-basic both provide them). Without them this switch does nothing and an overflow is reported as before.",
				rescueNoteNoTrim: "Runs only on a confirmed overflow; history is never trimmed on an estimate, and the near-window reminder above is unaffected."
			}
		};
		let hostLocale = null;
		function setHostLocale(v) {
			hostLocale = v;
		}
		function readLocaleService(ctx) {
			try {
				if (isRecord(ctx) && typeof ctx.get === "function") {
					const service = ctx.get("locale");
					if (isRecord(service) && typeof service.getLocale === "function") return service;
				}
			} catch (error) {}
			return null;
		}
		function hostLanguage() {
			try {
				if (hostLocale && typeof hostLocale.getLocale === "function") {
					const snapshot = hostLocale.getLocale();
					if (isRecord(snapshot) && typeof snapshot.active === "string" && snapshot.active) return snapshot.active;
				}
			} catch (error) {}
			try {
				if (typeof navigator !== "undefined" && navigator && navigator.language) return String(navigator.language);
				if (typeof document !== "undefined" && document && document.documentElement && document.documentElement.lang) return String(document.documentElement.lang);
			} catch (error) {}
			return "en";
		}
		function localeId() {
			return String(hostLanguage()).toLowerCase().indexOf("zh") === 0 ? "zh" : "en";
		}
		function copy() {
			return COPY[localeId()];
		}
		/** __test surface (lib/client.js:1932-1937) — inline logic moved verbatim. */
		function copyKeys(locale) {
			return Object.keys(COPY[locale === "zh" ? "zh" : "en"]).sort();
		}
		function copyValue(locale, key) {
			return COPY[locale === "zh" ? "zh" : "en"][key];
		}
		//#endregion
		//#region src/client/format.ts
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** Pure formatting helpers from lib/client.js:383-407,461-485,581-611,705-723,1081-1094. */
		/** `—` for anything we do not know. Never render a fabricated 0. */
		/**
		* Fill `{name}` slots in a copy string.
		*
		* Every panel used to chain `.replace('{x}', …)` by hand — 23 sites, each one a chance to drop
		* a slot and ship "已选 3/{total}" to the operator. Unknown slots are left alone on purpose: a
		* missing key should look wrong in a screenshot, not silently read "undefined".
		*/
		function formatText(template, vars = {}) {
			if (typeof template !== "string") return "";
			return template.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (whole, name) => Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? "") : whole);
		}
		function formatBalance(value, locale) {
			const number = Number(value);
			if (value === null || value === void 0 || !Number.isFinite(number)) return "—";
			try {
				return new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US").format(number);
			} catch (error) {
				return String(number);
			}
		}
		function formatPercent(value) {
			const number = Number(value);
			if (value === null || value === void 0 || !Number.isFinite(number)) return "—";
			return number.toFixed(2) + "%";
		}
		function formatDays(value, text) {
			const number = Number(value);
			if (value === null || value === void 0 || !Number.isFinite(number)) return text.insufficient;
			return String(number) + " d";
		}
		/** Compact token count for the capsule (`9.1M`, `912K`, `42`); unknown stays `—`. */
		function formatCompact(value, locale) {
			if (typeof value !== "number" || !isFinite(value)) return "—";
			const abs = Math.abs(value);
			let scaled = value;
			let suffix = "";
			if (abs >= 1e9) {
				scaled = value / 1e9;
				suffix = "B";
			} else if (abs >= 1e6) {
				scaled = value / 1e6;
				suffix = "M";
			} else if (abs >= 1e3) {
				scaled = value / 1e3;
				suffix = "K";
			} else return String(Math.round(value));
			const normalized = (Math.abs(scaled) >= 100 ? scaled.toFixed(0) : scaled.toFixed(1)).replace(/\.0$/, "");
			try {
				return new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", { maximumFractionDigits: 1 }).format(Number(normalized)) + suffix;
			} catch (error) {
				return normalized + suffix;
			}
		}
		/** Full grouped integer (`9,123,456`) for the capsule and panel; unknown stays `—`. */
		function formatFull(value, locale) {
			const number = Number(value);
			if (value === null || value === void 0 || value === "" || !Number.isFinite(number)) return "—";
			try {
				return new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", { maximumFractionDigits: 0 }).format(number);
			} catch (error) {
				const negative = number < 0;
				const grouped = String(Math.round(Math.abs(number))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
				return (negative ? "-" : "") + grouped;
			}
		}
		/**
		* The text "copy diagnostics" puts on the clipboard.
		*
		* Pretty-printed JSON rather than a prose summary: the person reading it is usually the one
		* who wrote the plugin, and a stable machine shape survives being pasted into a bug report.
		* The `text` line says which build produced it, because a report without a version is the
		* first thing anyone has to ask about.
		*/
		function diagnosticsText(payload, version) {
			const stamp = typeof version === "string" && version ? version : "unknown";
			let body;
			try {
				body = JSON.stringify(payload, null, 2) || "{}";
			} catch (_error) {
				body = "{unserialisable}";
			}
			return "marvis diagnostics · v" + stamp + "\n" + body;
		}
		/**
		* How many cloud logins can answer right now, read off the summary payload.
		*
		* `marvis` and `marvis-cloud` are two independent transports: the first needs the desktop
		* client listening on 127.0.0.1:10123, the second only needs a token in the vault. A summary
		* from before v1.13 has no `cloud` key at all, which reads as zero -- the same thing an empty
		* vault says, so nothing changes for an operator who never logged a cloud account in.
		*/
		function cloudUsable(summary) {
			if (!isRecord(summary) || !isRecord(summary.cloud)) return 0;
			const usable = Number(summary.cloud.usable);
			return Number.isFinite(usable) && usable > 0 ? Math.floor(usable) : 0;
		}
		/**
		* Whether a recorded failure is old enough to read as history rather than as news.
		*
		* The pool never re-probes on a timer: an error stays on the row until the operator tests the
		* account again. Drawn in the same alarm red a year later it claims a live outage. An hour is
		* the cutoff -- long enough to cover one poll cycle plus a coffee, short enough that a failure
		* from this morning no longer shouts. An error with no timestamp is treated as current: it is
		* better to over-report a failure we cannot date than to grey out the one that just happened.
		*/
		const STALE_ERROR_MS = 3600 * 1e3;
		function errorIsStale(at, now) {
			if (at === null || at === void 0 || at === "") return false;
			const stamp = typeof at === "number" ? at : Date.parse(String(at));
			if (!Number.isFinite(stamp)) return false;
			return (Number(now) || Date.now()) - stamp > STALE_ERROR_MS;
		}
		function connectionText(summary, text) {
			if (isRecord(summary) && summary.mode === "cloud") {
				const usable = cloudUsable(summary);
				if (usable > 0) return formatText(text.cloudOnlyOk, { n: usable });
				return text.cloudOnlyNone;
			}
			const state = isRecord(summary) && isRecord(summary.connection) ? summary.connection.state : "unknown";
			if (state === "ready") return text.ready;
			if (state === "no-token") return text.noToken;
			if (state === "unreachable" || state === "auth") {
				const usable = cloudUsable(summary);
				const fallback = state === "auth" ? text.cloudFallbackAuth || text.cloudFallback : text.cloudFallback;
				if (usable > 0 && fallback) return formatText(fallback, { n: usable });
				return state === "auth" ? text.auth : text.unreachable;
			}
			if (state === "agent-not-ready") return text.agentNotReady;
			return text.unknown;
		}
		/** `MM-DD` from an ISO date (`2026-11-23` / `2026-11-23T10:00:00Z`); unknown stays `—`. */
		function shortDate(value) {
			if (value === null || value === void 0) return "—";
			const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
			return match ? match[2] + "-" + match[3] : "—";
		}
		/** Normalise `/marvis/usage-days` into `[{date, total}]`, dropping unusable rows. */
		function usageDays(usage) {
			const source = isRecord(usage) ? usage : null;
			const candidate = source && source.byDay ? source.byDay : source && source.items ? source.items : null;
			const items = Array.isArray(candidate) ? candidate : null;
			if (!items || !items.length) return [];
			const out = [];
			for (let index = 0; index < items.length; index += 1) {
				const row = items[index];
				if (!row) continue;
				const total = Number(isRecord(row) ? row.total : void 0);
				if (!Number.isFinite(total)) continue;
				out.push({
					date: isRecord(row) && row.date ? String(row.date) : "",
					total
				});
			}
			out.sort((left, right) => left.date < right.date ? -1 : left.date > right.date ? 1 : 0);
			return out;
		}
		/** `3 分钟前` / `2 天前` from an epoch or ISO timestamp; null when unusable. */
		function relativeTime(value, text, now) {
			if (value === null || value === void 0 || value === "") return null;
			const stamp = typeof value === "number" ? value : Date.parse(String(value));
			if (!Number.isFinite(stamp)) return null;
			let diff = (Number(now) || Date.now()) - stamp;
			if (diff < 0) diff = 0;
			const minutes = Math.floor(diff / 6e4);
			if (minutes < 1) return text.justNow || null;
			if (minutes < 60) return formatText(text.minutesAgo || "{n} min ago", { n: minutes });
			const hours = Math.floor(minutes / 60);
			if (hours < 24) return formatText(text.hoursAgo || "{n} h ago", { n: hours });
			return formatText(text.daysAgo || "{n} d ago", { n: Math.floor(hours / 24) });
		}
		//#endregion
		//#region src/client/data.ts
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** Fetch layer + shared poller from lib/client.js:409-456,630-703. */
		/**
		* A failed request, carrying the words the server used.
		*
		* The routes already answer `{ ok: false, error, message }` for every failure they can name
		* (400 for a bad body, 403 off loopback, 500 for an unexpected throw). Reporting only
		* "HTTP 400" threw that away and left the panel saying nothing actionable, so the body is
		* parsed first and the status is the fallback.
		*/
		var MarvisClientError = class extends Error {
			/** Short machine code from the route payload, e.g. `unknown_action` or `MARVIS_CONFIG`. */
			code;
			status;
			constructor(message, code, status) {
				super(message);
				this.name = "MarvisClientError";
				this.code = code;
				this.status = status;
			}
		};
		function readFailure(status, body) {
			const record = body && typeof body === "object" ? body : null;
			const code = record && typeof record.error === "string" && record.error ? record.error : "HTTP_" + String(status);
			return new MarvisClientError(record && typeof record.message === "string" && record.message ? record.message : "HTTP " + String(status), code, status);
		}
		/**
		* Turns a response into a body or a sentence.
		*
		* `response.json()` itself throws on an empty or non-JSON body (a 405 from a proxy, a 502 page),
		* which would surface as "Unexpected token <" — so the text is read once and JSON attempted
		* separately, keeping the raw text as the last resort.
		*/
		function settle(response) {
			const status = response ? response.status : 0;
			if (response && response.ok) {
				if (typeof response.json !== "function") return Promise.resolve({});
				return Promise.resolve().then(() => response.json()).catch(() => ({}));
			}
			if (!response || typeof response.text !== "function") return Promise.reject(readFailure(status, null));
			return Promise.resolve().then(() => response.text()).then((text) => {
				let parsed = null;
				try {
					parsed = text ? JSON.parse(text) : null;
				} catch {
					parsed = null;
				}
				if (parsed) throw readFailure(status, parsed);
				throw new MarvisClientError(String(text || "").replace(/\s+/g, " ").trim().slice(0, 160) || "HTTP " + String(status), "HTTP_" + String(status), status);
			});
		}
		function fetchJson(path) {
			return fetch(path, {
				cache: "no-store",
				credentials: "omit",
				headers: { accept: "application/json" }
			}).then((response) => settle(response));
		}
		/** POST a JSON body; the routes answer 400/403 for shape/permission errors. */
		function postJson(path, body) {
			return fetch(path, {
				method: "POST",
				cache: "no-store",
				credentials: "omit",
				headers: {
					accept: "application/json",
					"content-type": "application/json"
				},
				body: JSON.stringify(body || {})
			}).then((response) => settle(response));
		}
		/** The sentence to show for any thrown value, preferring the server's own wording. */
		function describeError(error) {
			if (error instanceof MarvisClientError) return error.code && error.code !== "HTTP_" + String(error.status) && error.message !== "HTTP " + String(error.status) ? error.code + ": " + error.message : error.message;
			if (error && typeof error === "object" && "message" in error) return String(error.message);
			return String(error);
		}
		/**
		* The nine reads the console makes on every poll.
		*
		* One table instead of eight positional indexes: the order and the key have to agree, and
		* keeping them in two places is how a route ends up reported under the wrong name when one is
		* inserted in the middle.
		*/
		const DASHBOARD_READS = [
			{
				key: "summary",
				path: "/marvis/summary?fresh=0"
			},
			{
				key: "snapshots",
				path: "/marvis/snapshots?days=7"
			},
			{
				key: "usage",
				path: "/marvis/usage-days?days=7"
			},
			{
				key: "models",
				path: MODELS_PATH
			},
			{
				key: "capabilities",
				path: CAPABILITIES_PATH
			},
			{
				key: "diagnostics",
				path: DIAGNOSTICS_PATH
			},
			{
				key: "activity",
				path: "/marvis/activity?limit=20"
			},
			{
				key: "cloudAccounts",
				path: CLOUD_ACCOUNTS_PATH
			},
			{
				key: "cloudWallets",
				path: CLOUD_WALLETS_PATH
			}
		];
		function readAll() {
			return Promise.allSettled(DASHBOARD_READS.map((read) => fetchJson(read.path))).then((settled) => {
				const data = {
					summary: null,
					snapshots: null,
					usage: null,
					models: null,
					capabilities: null,
					diagnostics: null,
					activity: null,
					cloudAccounts: null,
					cloudWallets: null,
					failed: []
				};
				DASHBOARD_READS.forEach((read, index) => {
					const entry = settled[index];
					if (entry && entry.status === "fulfilled") data[read.key] = entry.value;
					else data.failed.push({
						key: read.key,
						message: describeError(entry ? entry.reason : "no response")
					});
				});
				return data;
			});
		}
		/** Read the failure list off an untyped payload; a console from before v1.6 has none. */
		function readFailures(data) {
			const record = data && typeof data === "object" ? data : null;
			return (record && Array.isArray(record.failed) ? record.failed : []).filter((item) => {
				return Boolean(item && typeof item === "object" && typeof item.key === "string");
			});
		}
		/**
		* Shared five-minute poller. Pure (timer + fetch injected) so the refresh
		* cadence and "keep last good value on failure" behaviour are unit-testable.
		*/
		function createPoller(options) {
			let stopped = false;
			let latest = null;
			function tick() {
				return options.fetchAll().then((data) => {
					if (stopped) return;
					latest = data;
					options.onData(data);
				}, (error) => {
					if (stopped) return;
					options.onError(error, latest);
				});
			}
			const handle = options.schedule(tick, options.intervalMs || 3e5);
			return {
				tick,
				latest: () => latest,
				stop: () => {
					if (stopped) return;
					stopped = true;
					options.clear(handle);
				}
			};
		}
		function useMarvisData() {
			const pair = react.useState({
				loading: true,
				data: null,
				error: null
			});
			const view = pair[0];
			const setView = pair[1];
			const bumpPair = react.useState(0);
			const bump = bumpPair[0];
			const setBump = bumpPair[1];
			react.useEffect(() => {
				const poller = createPoller({
					intervalMs: REFRESH_MS,
					fetchAll: readAll,
					schedule: (fn, ms) => setInterval(fn, ms),
					clear: (handle) => clearInterval(handle),
					onData: (data) => {
						const hasAny = data && (data.summary || data.snapshots || data.usage || data.models || data.capabilities || data.diagnostics || data.activity);
						setView((previous) => {
							return {
								loading: false,
								data: hasAny ? data : previous.data,
								error: null
							};
						});
					},
					onError: (error) => {
						setView((previous) => {
							return {
								loading: false,
								data: previous.data,
								error: String(error)
							};
						});
					}
				});
				poller.tick();
				return () => {
					poller.stop();
				};
			}, [bump]);
			const refresh = react.useCallback(() => {
				setBump((n) => n + 1);
			}, []);
			return {
				loading: view.loading,
				data: view.data,
				error: view.error,
				refresh
			};
		}
		//#endregion
		//#region src/client/selection.ts
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** Selection state + label helpers from lib/client.js:497-578,613-624,1801-1809,1963-1968. */
		let activeProviderId = null;
		let activeModelName = null;
		let activeEffort = null;
		let selectionListeners = [];
		function notifySelection() {
			const list = selectionListeners.slice();
			for (let i = 0; i < list.length; i += 1) try {
				const entry = list[i];
				if (entry) entry(activeProviderId);
			} catch (error) {}
		}
		/** @returns function(): void unsubscribe */
		function subscribeSelection(listener) {
			selectionListeners.push(listener);
			return function() {
				const index = selectionListeners.indexOf(listener);
				if (index >= 0) selectionListeners.splice(index, 1);
			};
		}
		/** @returns true when the selection actually changed */
		function recordModelSelection(props) {
			if (!props || props.selected !== true) return false;
			const next = providerIdOf(props);
			const name = modelNameOf(props);
			const effort = modelEffortOf(props);
			if (next === activeProviderId && name === activeModelName && effort === activeEffort) return false;
			activeProviderId = next;
			activeModelName = name;
			activeEffort = effort;
			notifySelection();
			return true;
		}
		/** Model display name from the label props (`null` when the row has none). */
		function modelNameOf(props) {
			if (!props || !props.model) return null;
			const model = isRecord(props.model) ? props.model : null;
			if (!model) return null;
			const name = model.name || model.displayName || model.id;
			return name ? String(name) : null;
		}
		/** Effort of the *selected* row, e.g. `high`; `null` when the provider has no levels. */
		function modelEffortOf(props) {
			const model = props && props.model && isRecord(props.model) ? props.model : null;
			const reasoning = model && model.reasoning && isRecord(model.reasoning) ? model.reasoning : null;
			if (!reasoning) return null;
			const effort = reasoning.defaultEffort || reasoning.effort || null;
			return effort ? String(effort) : null;
		}
		/** What the composer is actually pointed at — observed, not guessed. */
		function liveSelection() {
			if (!activeProviderId) return null;
			return {
				provider: activeProviderId,
				model: activeModelName,
				reasoningEffort: activeEffort,
				source: "client"
			};
		}
		function activeSelection() {
			return activeProviderId;
		}
		/** Both cloud and local providers are ours: the capsule and the dock belong to either. */
		const MARVIS_PROVIDERS = ["marvis", "marvis-cloud"];
		function isMarvisProvider(id) {
			return typeof id === "string" && MARVIS_PROVIDERS.indexOf(id) >= 0;
		}
		/** Capsule visibility: only when the conversation's selected provider is marvis. */
		function shouldShowPill() {
			return isMarvisProvider(activeProviderId);
		}
		function providerIdOf(props) {
			if (!props) return null;
			if (props.provider && isRecord(props.provider) && props.provider.id) return String(props.provider.id);
			if (props.session && isRecord(props.session) && props.session.provider && isRecord(props.session.provider) && props.session.provider.id) return String(props.session.provider.id);
			return null;
		}
		/**
		* Model-label text. Owner row renders our brand + effort; every other provider
		* must render the host-equivalent name (never null: that erases the model name).
		*/
		function labelText(props) {
			const model = props && props.model && isRecord(props.model) ? props.model : null;
			if (!isMarvisProvider(providerIdOf(props))) return model && model.name ? String(model.name) : "";
			return model && model.name ? "Marvis · " + String(model.name) : "Marvis";
		}
		/**
		* The badge text the host would have painted next to a model name.
		*
		* `renderSlot` is given the host `fallback` (a `<Tag>` wrapped in a span) but our component
		* wins the `single` slot for *every* provider, so whenever a non-Marvis row renders we have to
		* reproduce what the host would have shown (audit-client-ui F1). Only the plain string form is
		* reproduced: a locale reference or a React node is left to the fallback rather than guessed.
		*/
		function modelBadgeText(props) {
			const model = props && props.model && isRecord(props.model) ? props.model : null;
			const badge = model && isRecord(model.badge) ? model.badge : null;
			if (!badge || typeof badge.text !== "string") return "";
			return badge.text;
		}
		function modelCardHint(selection, text) {
			if (!selection || !isRecord(selection) || !selection.provider) return "—";
			if (isMarvisProvider(String(selection.provider)) && !selection.reasoningEffort) return text.effortMissing;
			return selection.reasoningEffort ? String(selection.reasoningEffort) : String(selection.provider);
		}
		function modelLabelTitle(props) {
			return isMarvisProvider(providerIdOf(props)) ? copy().effortUnavailable : null;
		}
		/** __test reset (lib/client.js:1963-1968). */
		function resetSelection() {
			activeProviderId = null;
			activeModelName = null;
			activeEffort = null;
			selectionListeners = [];
		}
		//#endregion
		//#region src/client/styles.ts
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* Style id + the CSS this plugin injects into the host settings drawer.
		*
		* v1.8: the panel now carries its own design tokens (font stack, radii, shadows, motion curve)
		* instead of hard-coding values per rule. Three rules shaped the rewrite:
		*   1. Every colour still comes from a `--dsw-alias-*` host variable, so the panel follows the
		*      host's light/dark theme instead of inventing a second palette.
		*   2. The only hard-coded colours are shadow alphas — a shadow has no theme token and a black
		*      wash at 4-18% reads correctly on both light and dark surfaces.
		*   3. Motion is short and on one curve (`--dcm-ease`), and every hover/expand collapses to a
		*      no-op under `prefers-reduced-motion`.
		*/
		const STYLE_ID = "dsh-connect-marvis-settings-styles";
		const CSS = [
			".dcm-settings,.dcm-panel,.dcm-mail,.dcm-opt,.dcm-pill-wrap,.dcm-dock,.dcm-result,.dcm-qr{",
			"--dcm-font:-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"SF Pro Display\",\"Segoe UI Variable Text\",\"Segoe UI Variable\",\"Segoe UI\",system-ui,\"PingFang SC\",\"Hiragino Sans GB\",\"Microsoft YaHei\",sans-serif;",
			"--dcm-mono:ui-monospace,SFMono-Regular,\"SF Mono\",Menlo,Consolas,monospace;",
			"--dcm-ease:cubic-bezier(.32,.72,0,1);",
			"--dcm-r-sm:6px;--dcm-r-md:10px;--dcm-r-lg:14px;",
			"--dcm-shadow-1:0 1px 2px rgba(0,0,0,.05);",
			"--dcm-shadow-2:0 1px 2px rgba(0,0,0,.05),0 8px 24px -12px rgba(0,0,0,.20);",
			"--dcm-shadow-3:0 18px 48px -16px rgba(0,0,0,.38);",
			"--dcm-hairline:var(--dsw-alias-border-l1)",
			"}",
			".dcm-settings{padding:10px 6px 20px;color:var(--dsw-alias-label-primary);font-family:var(--dcm-font);font-size:13px;",
			"font-feature-settings:\"tnum\" 0;line-height:1.5;-webkit-font-smoothing:antialiased}",
			".dcm-head{display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:10px;row-gap:2px;align-items:center;margin:0 0 10px;padding:10px 12px;border-radius:var(--dcm-r-lg);background:var(--dsw-alias-bg-layer-2)}",
			".dcm-head-mark{grid-column:1;grid-row:1 / span 2;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:8px;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-2);font-size:13px;font-weight:650;letter-spacing:-.01em}",
			".dcm-head-text{grid-column:2;min-width:0}",
			".dcm-head-title{margin:0;font-size:16px;line-height:21px;font-weight:650;letter-spacing:-.012em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dcm-head-desc{margin:0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dcm-head-refresh{grid-column:3;grid-row:1 / span 2;align-self:center}",
			".dcm-statusline{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px}",
			".dcm-connection{display:inline-flex;align-items:center;gap:6px;margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}",
			".dcm-connection::before{content:\"\";flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}",
			".dcm-conn-ok::before{background:var(--dsw-alias-state-success-primary)}",
			".dcm-conn-bad::before{background:var(--dsw-alias-state-error-primary)}",
			".dcm-conn-idle::before{background:var(--dsw-alias-state-warn-primary)}",
			".dcm-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:0 0 14px;padding:0;border:0;background:transparent}",
			".dcm-tab{display:block;min-width:0;padding:8px 11px;border:1px solid var(--dcm-hairline);border-radius:10px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;font-weight:600;line-height:19px;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:border-color .15s var(--dcm-ease),background-color .15s var(--dcm-ease),color .15s var(--dcm-ease)}",
			".dcm-tab-on{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-state-business-primary)}",
			"@media (hover:hover){.dcm-tab:not(.dcm-tab-on):hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}}",
			".dcm-section{margin:0 0 18px}",
			".dcm-section+.dcm-section{margin-top:22px}",
			".dcm-empty+.dcm-section{margin-top:22px}",
			".dcm-section-title{margin:0 0 8px;font-size:11px;line-height:14px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}",
			".dcm-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 8px}",
			".dcm-section-head>.dcm-section-title{margin:0}",
			".dcm-row{display:flex;justify-content:space-between;align-items:baseline;gap:16px;font-size:12px;line-height:20px;padding:6px 0}",
			".dcm-row-k{flex:0 0 auto;color:var(--dsw-alias-label-secondary)}",
			".dcm-row-v{min-width:0;text-align:right;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}",
			".dcm-section>.dcm-row{padding:7px 12px;border-bottom:1px solid var(--dcm-hairline);background:var(--dsw-alias-settings-card-fill)}",
			".dcm-section>.dcm-row:first-of-type{border-radius:var(--dcm-r-md) var(--dcm-r-md) 0 0}",
			".dcm-section>.dcm-row:last-child{border-bottom:0;border-radius:0 0 var(--dcm-r-md) var(--dcm-r-md)}",
			".dcm-section>.dcm-row:only-of-type{border-radius:var(--dcm-r-md)}",
			".dcm-item{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);padding:12px 14px;margin:0 0 10px;box-shadow:var(--dcm-shadow-1)}",
			".dcm-item-head{display:flex;align-items:center;gap:8px;margin-bottom:6px}",
			".dcm-card{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-lg);padding:12px 14px;background:var(--dsw-alias-settings-card-fill);box-shadow:var(--dcm-shadow-1);transition:box-shadow .2s var(--dcm-ease),transform .2s var(--dcm-ease)}",
			"@media (hover:hover){.dcm-card:hover{box-shadow:var(--dcm-shadow-2);transform:translateY(-1px)}}",
			".dcm-card-title{margin:0 0 4px;font-size:11px;line-height:14px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}",
			".dcm-card-value{font-size:22px;line-height:27px;font-weight:650;letter-spacing:-.015em;font-variant-numeric:tabular-nums}",
			".dcm-card[data-tone=\"ok\"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,var(--dcm-hairline))}",
			".dcm-card[data-tone=\"warn\"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 55%,var(--dcm-hairline))}",
			".dcm-card[data-tone=\"fail\"]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 60%,var(--dcm-hairline))}",
			".dcm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 0 18px}",
			".dcm-models{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);overflow:hidden}",
			".dcm-model{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;padding:10px 12px;border-top:1px solid var(--dcm-hairline)}",
			".dcm-model:first-of-type{border-top:0}",
			".dcm-model-head{display:flex;align-items:baseline;gap:7px;min-width:0}",
			".dcm-model-name{min-width:0;font-size:13px;line-height:19px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dcm-model-id{color:var(--dsw-alias-label-tertiary);font-family:var(--dcm-mono);font-size:11px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dcm-model-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}",
			".dcm-model-route{color:var(--dsw-alias-label-secondary)}",
			".dcm-model-desc{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px}",
			".dcm-caps{border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);overflow:hidden}",
			".dcm-cap{display:grid;grid-template-columns:minmax(0,1fr);gap:3px;padding:8px 12px;border-top:1px solid var(--dcm-hairline)}",
			".dcm-cap:first-of-type{border-top:0}",
			".dcm-cap-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;min-width:0}",
			".dcm-cap-name{min-width:0;font-family:var(--dcm-mono);font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dcm-cap-what{margin:0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-badge{display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1;font-weight:500;white-space:nowrap}",
			".dcm-badge-warn{color:var(--dsw-alias-state-warn-primary)}",
			".dcm-badge-on{background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-bg-layer-2)}",
			".dcm-badge-danger{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}",
			".dcm-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;margin:8px 0 0;padding:9px 12px;border-radius:var(--dcm-r-sm);border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);font-size:12px;line-height:17px}",
			".dcm-banner-k{font-weight:600;color:var(--dsw-alias-label-primary)}",
			".dcm-banner-hint{color:var(--dsw-alias-label-secondary)}",
			".dcm-chip{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:var(--dcm-r-sm);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font-family:var(--dcm-mono);font-size:11px;white-space:nowrap}",
			".dcm-chips{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 0}",
			".dcm-chip-on{background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-2)}",
			"button.dcm-chip{border:1px solid transparent;cursor:pointer;font:inherit;height:20px;padding:0 8px;transition:background-color .16s var(--dcm-ease),color .16s var(--dcm-ease),border-color .16s var(--dcm-ease)}",
			"button.dcm-chip:hover:not(.dcm-chip-on){background:var(--dsw-alias-interactive-bg-hover)}",
			".dcm-activity-filter{margin:8px 0 0}",
			".dcm-need-space{margin:8px 0 0;font-size:12px;line-height:17px}",
			".dcm-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px}",
			".dcm-button{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-settings-card-fill);color:inherit;font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .16s var(--dcm-ease),border-color .16s var(--dcm-ease),opacity .16s var(--dcm-ease),transform .12s var(--dcm-ease)}",
			".dcm-button.dcm-small{height:24px;padding:0 9px;font-size:11.5px}",
			".dcm-button:disabled{opacity:.42;cursor:default}",
			".dcm-button:not(:disabled):active{transform:scale(.97)}",
			".dcm-button.dcm-primary{border-color:transparent;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-bg-layer-2)}",
			".dcm-button.dcm-primary:disabled{opacity:.38}",
			".dcm-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent)}",
			"@media (hover:hover){",
			".dcm-button:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}",
			".dcm-button.dcm-primary:not(:disabled):hover{background:var(--dsw-alias-state-business-primary);opacity:.9}",
			".dcm-button.dcm-danger:not(:disabled):hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}",
			"}",
			".dcm-switch-rows{display:flex;flex-direction:column;margin:8px 0 0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);overflow:hidden}",
			".dcm-switch-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:9px 12px;border-bottom:1px solid var(--dcm-hairline)}",
			".dcm-switch-row:last-child{border-bottom:0}",
			".dcm-switch-text{display:flex;flex-direction:column;gap:1px;min-width:0}",
			".dcm-switch-label{font-size:12px;color:var(--dsw-alias-label-primary)}",
			".dcm-switch-hint{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-switch{position:relative;flex:0 0 auto;width:38px;height:22px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-bg-layer-3);cursor:pointer;transition:background-color .2s var(--dcm-ease)}",
			".dcm-switch-on{background:var(--dsw-alias-state-success-primary)}",
			".dcm-switch:disabled{opacity:.4;cursor:default}",
			".dcm-switch-knob{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.24);transition:transform .2s var(--dcm-ease)}",
			".dcm-switch-on .dcm-switch-knob{transform:translateX(16px)}",
			".dcm-dirty{color:var(--dsw-alias-state-warn-primary);font-size:11px;line-height:18px;white-space:nowrap}",
			".dcm-commit{margin-top:8px}",
			".dcm-list{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);overflow:hidden}",
			".dcm-activity{display:flex;gap:8px;align-items:center;font-size:12px}",
			".dcm-list>.dcm-item{margin-bottom:0;border:0;border-radius:0;background:transparent;box-shadow:none}",
			".dcm-list>.dcm-item+.dcm-item{border-top:1px solid var(--dcm-hairline)}",
			".dcm-list>.dcm-activity{padding:6px 12px;box-shadow:none}",
			".dcm-list>.dcm-activity>.dcm-badge{flex:0 0 104px;justify-content:flex-start;padding:0;background:none;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
			".dcm-activity-fields{font-family:var(--dcm-mono);font-size:11px;opacity:.85}",
			"@media (max-width:600px){.dcm-activity{flex-wrap:wrap}.dcm-activity-fields{flex:1 0 100%;text-align:left}}",
			".dcm-result{display:flex;align-items:flex-start;gap:8px;margin:0 0 10px;padding:8px 12px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}",
			".dcm-result-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent);color:var(--dsw-alias-state-success-primary)}",
			".dcm-result-bad{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);color:var(--dsw-alias-state-error-primary)}",
			".dcm-result-text{flex:1 1 auto;min-width:0}",
			".dcm-result-clearable{display:flex;align-items:flex-start;gap:8px}",
			".dcm-result-dismiss{flex:0 0 auto;margin:-2px -4px -2px 0;padding:0 4px;border:0;border-radius:var(--dcm-r-sm);background:none;color:inherit;font-size:14px;line-height:18px;opacity:.55;cursor:pointer}",
			"@media (hover:hover){.dcm-result-dismiss:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover)}}",
			".dcm-bar{height:6px;margin:8px 0 4px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-bg-layer-3)}",
			".dcm-bar-fill{transition:width .24s var(--dcm-ease)}",
			".dcm-axis{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:-4px 0 16px;font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}",
			".dcm-axis-y{color:var(--dsw-alias-label-secondary)}",
			".dcm-spark{display:block;width:100%;height:56px;margin:6px 0 14px;color:var(--dsw-alias-state-business-primary)}",
			".dcm-cmd{margin:8px 0 0;padding:9px 11px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:var(--dcm-mono);font-size:11px;line-height:16px;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere}",
			".dcm-muted{margin:3px 0;color:var(--dsw-alias-label-secondary);font-size:12px}",
			".dcm-caption{font-size:11px;line-height:16px;margin:2px 0 0}",
			".dcm-pool{display:flex;flex-direction:column;margin:10px 0 0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);overflow:hidden}",
			".dcm-pool-head{display:flex;align-items:center;gap:10px;padding:7px 12px;border-bottom:1px solid var(--dcm-hairline);background:var(--dsw-alias-bg-layer-2)}",
			".dcm-pool-pick{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer}",
			".dcm-pool-pick input{flex:none;margin:0;cursor:pointer;accent-color:var(--dsw-alias-state-business-primary,#5686fe)}",
			".dcm-pool-pick input:disabled{cursor:default;opacity:.5}",
			".dcm-pool-row{display:grid;grid-template-columns:minmax(0,1fr) 148px;grid-template-areas:\"who credits\" \"state ops\" \"error error\";column-gap:12px;row-gap:4px;align-items:center;padding:10px 12px;border-top:1px solid var(--dcm-hairline);font-size:12px;transition:background-color .16s var(--dcm-ease)}",
			".dcm-pool-row:first-of-type{border-top:0}",
			".dcm-pool-row[data-active=\"1\"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 6%,transparent);box-shadow:inset 3px 0 0 var(--dsw-alias-state-success-primary)}",
			".dcm-cloud-row-pick{cursor:pointer}",
			".dcm-cloud-row-pick:hover{background:var(--dsw-alias-interactive-bg-hover)}",
			".dcm-pool-row.dcm-cloud-row-out{box-shadow:inset 3px 0 0 var(--dsw-alias-state-error-primary)}",
			".dcm-pool-who{grid-area:who;display:flex;align-items:center;gap:8px;min-width:0}",
			".dcm-pool-who strong{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;color:var(--dsw-alias-label-primary)}",
			".dcm-pool-who>.dcm-caption{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
			".dcm-pool-credits{grid-area:credits;justify-self:end;width:100%;max-width:148px}",
			".dcm-pool-credits .dcm-bar{margin:0}",
			".dcm-pool-state{grid-area:state;display:flex;align-items:center;gap:8px;min-width:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-pool-ops{grid-area:ops;display:flex;justify-content:flex-end;gap:4px;flex-wrap:wrap}",
			".dcm-pool-ops .dcm-button{padding:0 8px}",
			".dcm-cloud-expiry{justify-self:end;align-self:start;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}",
			".dcm-cloud-switch{appearance:none;border:0;background:transparent;padding:0;font:inherit;font-size:13px;font-weight:550;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dcm-cloud-switch:disabled{cursor:default}",
			".dcm-cloud-switch:not(:disabled):hover{color:var(--dsw-alias-state-business-primary)}",
			".dcm-cloud-row-on .dcm-cloud-switch{color:var(--dsw-alias-state-business-primary)}",
			".dcm-pool-row .dcm-pool-ops .dcm-button{height:22px;padding:0 7px;font-size:11.5px}",
			".dcm-pool-error{grid-area:error;font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}",
			".dcm-pool-error-stale{color:var(--dsw-alias-label-tertiary)}",
			".dcm-table{width:100%;border-collapse:separate;border-spacing:0;font-size:12px;margin:10px 0 0}",
			".dcm-table th{padding:0 8px 7px 0;border-bottom:1px solid var(--dcm-hairline);text-align:left;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary);white-space:nowrap}",
			".dcm-table td{padding:9px 8px 9px 0;border-bottom:1px solid var(--dcm-hairline);vertical-align:middle}",
			".dcm-table tbody tr:last-child td{border-bottom:0}",
			".dcm-table tbody tr{transition:background-color .16s var(--dcm-ease)}",
			"@media (hover:hover){.dcm-table tbody tr:hover td{background:var(--dsw-alias-bg-layer-2)}}",
			".dcm-table tr[data-active=\"1\"] td{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 7%,transparent)}",
			".dcm-table tr.dcm-row-error td{border-bottom:0;padding-top:0}",
			".dcm-td-pick{width:24px;padding-right:0}",
			".dcm-td-wallet{min-width:96px;margin-top:4px}",
			".dcm-td-ops{text-align:right}",
			".dcm-td-ops .dcm-actions{justify-content:flex-end;margin-top:0;gap:4px}",
			".dcm-td-ops .dcm-button{padding:0 8px}",
			".dcm-account-table td{vertical-align:top}",
			".dcm-account-table td:nth-child(2){min-width:150px}",
			".dcm-action-table td:last-child{color:var(--dsw-alias-label-secondary)}",
			".dcm-action-table td.dcm-caption{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}",
			".dcm-risk{white-space:nowrap}",
			".dcm-risk-read{color:var(--dsw-alias-label-secondary)}",
			".dcm-risk-write{color:var(--dsw-alias-state-business-primary)}",
			".dcm-risk-control{color:var(--dsw-alias-state-warn-primary)}",
			".dcm-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}",
			".dcm-cloud-table{margin-top:6px}",
			".dcm-cloud-table td{vertical-align:top}",
			".dcm-cloud-table th:first-child{min-width:150px}",
			".dcm-cloud-who{font-weight:500;text-align:left}",
			".dcm-cloud-ops{white-space:nowrap;text-align:right}",
			".dcm-cloud-switch{padding:0;border:0;background:none;font:inherit;font-weight:500;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;transition:color .16s var(--dcm-ease)}",
			".dcm-cloud-switch:disabled{cursor:default;color:var(--dsw-alias-label-primary)}",
			"@media (hover:hover){.dcm-cloud-switch:not(:disabled):hover{color:var(--dsw-alias-state-business-primary)}}",
			".dcm-cloud-kind{display:flex;flex-wrap:wrap;align-items:center;gap:4px}",
			".dcm-cloud-state{display:flex;flex-direction:column;gap:3px}",
			".dcm-cloud-expiry{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);white-space:nowrap}",
			".dcm-cloud-row-on td{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 7%,transparent)}",
			".dcm-tab-body{display:block}",
			".dcm-axis-x{font-variant-numeric:tabular-nums}",
			".dcm-lane-head{display:flex;align-items:center;justify-content:space-between;gap:12px}",
			".dcm-lane-name{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}",
			".dcm-foldbar{display:flex;align-items:center;gap:10px;margin:12px 0 4px;padding:8px 12px;border:1px dashed var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2)}",
			".dcm-foldbar .dcm-button.dcm-small{margin-left:0}",
			".dcm-health{display:inline-flex;align-items:center;gap:5px}",
			".dcm-health-ok{background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-bg-layer-2)}",
			".dcm-health-warn{background:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-bg-layer-2)}",
			".dcm-health-fail{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-layer-2)}",
			".dcm-checks{display:flex;flex-direction:column;margin:6px 0 0;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-settings-card-fill);overflow:hidden}",
			".dcm-checks-summary{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 8px;font-size:12px}",
			".dcm-check{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;padding:7px 12px;border-bottom:1px solid var(--dcm-hairline);font-size:12px;line-height:19px}",
			".dcm-check:last-child{border-bottom:0}",
			".dcm-check-dot{flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-tertiary);transform:translateY(-1px)}",
			".dcm-check-ok .dcm-check-dot{background:var(--dsw-alias-state-success-primary)}",
			".dcm-check-warn .dcm-check-dot{background:var(--dsw-alias-state-warn-primary)}",
			".dcm-check-fail .dcm-check-dot{background:var(--dsw-alias-state-error-primary)}",
			".dcm-check-label{flex:0 0 auto;color:var(--dsw-alias-label-primary)}",
			".dcm-check-fail .dcm-check-label{color:var(--dsw-alias-state-error-primary)}",
			".dcm-check-ok{color:var(--dsw-alias-state-success-primary)}",
			".dcm-check-warn{color:var(--dsw-alias-state-warn-primary)}",
			".dcm-check-fail{color:var(--dsw-alias-state-error-primary)}",
			".dcm-check-detail{flex:1 1 0;min-width:0;text-align:right;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}",
			".dcm-check-hint{flex:1 0 100%;margin:4px 0 0 15px;font-size:11px;line-height:16px}",
			".dcm-check-hint summary{display:inline-flex;align-items:center;gap:4px;padding:1px 8px 1px 6px;border:1px solid var(--dcm-hairline);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);cursor:pointer;list-style:none;outline:none}",
			".dcm-check-hint summary::before{content:\"\";width:5px;height:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg) translate(-1px,-1px);transition:transform .18s var(--dcm-ease)}",
			".dcm-check-hint[open] summary::before{transform:rotate(45deg) translate(-2px,-2px)}",
			".dcm-check-hint summary::-webkit-details-marker{display:none}",
			"@media (hover:hover){.dcm-check-hint summary:hover{color:var(--dsw-alias-state-business-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 40%,var(--dcm-hairline))}}",
			".dcm-check-advice{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px}",
			".dcm-add{margin:10px 0 0;padding:12px 14px;border:1px dashed var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2)}",
			".dcm-add-compact{margin-top:12px}",
			".dcm-add-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:8px 0 0}",
			".dcm-field{display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-field-k{font-weight:500}",
			".dcm-field input{height:28px;padding:0 9px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-settings-card-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;min-width:0;transition:border-color .16s var(--dcm-ease),box-shadow .16s var(--dcm-ease)}",
			".dcm-field input:disabled{opacity:.5}",
			".dcm-field input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}",
			".dcm-context-presets{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 2px}",
			".dcm-context-actions{display:flex;align-items:center;gap:10px;margin-top:8px}",
			".dcm-context-panel .dcm-muted{line-height:1.55}",
			".dcm-settings select,.dcm-settings textarea,.dcm-modal select,.dcm-modal textarea{height:28px;padding:0 8px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-sm);background:var(--dsw-alias-settings-card-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;min-width:0;transition:border-color .16s var(--dcm-ease),box-shadow .16s var(--dcm-ease)}",
			".dcm-settings textarea{height:auto;min-height:64px;padding:7px 9px;line-height:17px;resize:vertical}",
			".dcm-settings select:focus,.dcm-settings textarea:focus,.dcm-modal select:focus,.dcm-modal textarea:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent)}",
			".dcm-settings select:disabled,.dcm-settings textarea:disabled{opacity:.5}",
			".dcm-banner{display:flex;align-items:flex-start;gap:12px;margin:0 0 12px;padding:10px 12px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px}",
			".dcm-banner-bad{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent)}",
			".dcm-banner-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,transparent)}",
			".dcm-banner-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:3px}",
			".dcm-banner-text{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}",
			".dcm-banner .dcm-button{flex:0 0 auto}",
			".dcm-banner-detail{font-size:11px;line-height:16px}",
			".dcm-banner-detail summary{cursor:pointer;color:var(--dsw-alias-label-secondary);outline:none}",
			"@media (hover:hover){.dcm-banner-detail summary:hover{color:var(--dsw-alias-state-business-primary)}}",
			".dcm-banner-list{margin:6px 0 0;padding-left:16px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-banner-list li{margin:2px 0;overflow-wrap:anywhere}",
			".dcm-loading{display:flex;align-items:center;gap:8px;margin:14px 0;color:var(--dsw-alias-label-tertiary);font-size:12px}",
			".dcm-spinner{flex:0 0 auto;width:12px;height:12px;border:2px solid var(--dcm-hairline);border-top-color:var(--dsw-alias-state-business-primary);border-radius:50%;animation:dcm-spin .8s linear infinite}",
			"@keyframes dcm-spin{to{transform:rotate(360deg)}}",
			".dcm-empty{display:flex;flex-direction:column;gap:4px;margin:8px 0 0;padding:22px 18px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);text-align:center}",
			".dcm-empty-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}",
			".dcm-empty-hint{font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-scrim{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.42);-webkit-backdrop-filter:saturate(120%) blur(2px);backdrop-filter:saturate(120%) blur(2px)}",
			".dcm-modal{display:flex;flex-direction:column;gap:10px;width:min(380px,100%);max-height:80vh;padding:18px 20px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-lg);background:var(--dsw-alias-settings-card-fill);box-shadow:var(--dcm-shadow-3)}",
			".dcm-modal-title{margin:0;font-size:15px;line-height:20px;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary)}",
			".dcm-modal-body{margin:0;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}",
			".dcm-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}",
			".dcm-modal .dcm-field input{height:30px}",
			".dcm-pill-wrap{display:inline-flex;align-items:center}",
			".dcm-pill{height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;transition:background-color .16s var(--dcm-ease)}",
			"@media (hover:hover){.dcm-pill:hover{background:var(--dsw-alias-interactive-bg-hover)}}",
			".dcm-panel{position:fixed;z-index:60;min-width:260px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dcm-shadow-2)}",
			".dcm-panel-head{margin-bottom:8px;font-size:12px;font-weight:600}",
			".dcm-panel-row{display:flex;justify-content:space-between;gap:24px;font-size:12px;line-height:22px}",
			".dcm-model-label{white-space:nowrap}",
			".dcm-model-tail{color:var(--dsw-alias-label-tertiary)}",
			".dcm-model-badge{margin-left:4px;padding:1px 6px;border-radius:999px;font-size:0.85em;line-height:1.4;background:var(--dsw-alias-fill-secondary, rgba(127,127,127,0.16));color:var(--dsw-alias-label-secondary, inherit)}",
			".dcm-dock{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary)}",
			".dcm-dock-k{color:var(--dsw-alias-label-tertiary)}",
			".dcm-dock-v{color:var(--dsw-alias-label-primary)}",
			".dcm-dock-sep{color:var(--dsw-alias-label-tertiary)}",
			".dcm-mail{min-width:340px;max-width:min(520px,calc(100vw - 24px))}",
			".dcm-mail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}",
			".dcm-mail-table{width:100%;border-collapse:collapse;font-size:12px}",
			".dcm-mail-table th{padding:2px 6px 4px 0;text-align:left;font-weight:500;color:var(--dsw-alias-label-tertiary)}",
			".dcm-mail-table td{padding:3px 6px 3px 0;vertical-align:middle}",
			".dcm-mail-table tbody th{padding:3px 6px 3px 0}",
			".dcm-mail-num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}",
			".dcm-mail-state{color:var(--dsw-alias-label-secondary)}",
			".dcm-mail-row-on{background:var(--dsw-alias-bg-layer-3)}",
			".dcm-mail-switch{padding:0;border:0;background:transparent;font:inherit;color:inherit;text-align:left;cursor:pointer}",
			".dcm-mail-switch:disabled{color:var(--dsw-alias-label-primary);cursor:default}",
			".dcm-mail-mark{margin-left:6px;font-size:11px;color:var(--dsw-alias-state-success-primary)}",
			".dcm-mail-foot{margin-top:8px;font-size:11px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-mail-body{margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}",
			".dcm-opt{display:flex;flex-direction:column;gap:2px;padding:6px 8px;min-width:260px}",
			".dcm-opt-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;font-size:12px;color:var(--dsw-alias-label-tertiary)}",
			".dcm-opt-row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:1.6}",
			".dcm-opt-state{margin-left:auto;color:var(--dsw-alias-label-tertiary);white-space:nowrap}",
			".dcm-qr{display:flex;flex-direction:column;align-items:center;gap:8px;margin:10px 0;padding:14px;border:1px solid var(--dcm-hairline);border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2)}",
			".dcm-qr-img{display:block;width:220px;height:220px;border-radius:var(--dcm-r-sm);background:#fff}",
			".dcm-settings button:focus-visible,.dcm-settings summary:focus-visible,.dcm-settings input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}",
			".dcm-field input:focus-visible{outline:none}",
			"@media (max-width:520px){.dcm-grid{grid-template-columns:minmax(0,1fr)}.dcm-statusline{flex-wrap:wrap}}",
			"@media (max-width:600px){",
			".dcm-account-table thead{display:none}",
			".dcm-account-table tr{display:block;padding:8px 0;border-bottom:1px solid var(--dcm-hairline)}",
			".dcm-account-table td{display:block;padding:2px 0;border:0}",
			".dcm-td-ops .dcm-actions{justify-content:flex-start}",
			".dcm-action-table td,.dcm-action-table th{padding-right:6px}",
			".dcm-cloud-table th:first-child{min-width:0}",
			"}",
			"@media (prefers-reduced-motion:reduce){",
			".dcm-spinner{animation:none}",
			".dcm-settings *, .dcm-settings *::before, .dcm-settings *::after{transition-duration:0s !important;animation-duration:0s !important}",
			"@media (hover:hover){.dcm-card:hover{transform:none}}",
			"}",
			".dcm-cloud-now{display:flex;align-items:baseline;gap:6px;margin:0 0 6px;padding:0 2px;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}",
			".dcm-cloud-now-k{flex:0 0 auto;letter-spacing:.02em}",
			".dcm-cloud-now-v{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums}",
			".dcm-pool-credit-cell{display:flex;flex-direction:column;align-items:flex-end;gap:2px;min-width:0}",
			".dcm-pool-credit{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;white-space:nowrap}"
		].join("");
		/** Rewrite our own <style> node so a hot reload cannot stack copies. */
		function installStyles() {
			if (typeof document === "undefined" || !document) return null;
			try {
				if (typeof document.getElementById === "function") {
					const existing = document.getElementById(STYLE_ID);
					if (existing && existing.parentNode && typeof existing.parentNode.removeChild === "function") existing.parentNode.removeChild(existing);
				}
				if (!document.createElement || !document.head || !document.head.appendChild) return null;
				const node = document.createElement("style");
				node.id = STYLE_ID;
				node.textContent = CSS;
				document.head.appendChild(node);
				return node;
			} catch (error) {
				return null;
			}
		}
		//#endregion
		//#region src/client/ui.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		function Card(props) {
			return react.createElement("section", {
				className: "dcm-card",
				"data-card": props.id,
				"data-dsh-ui": "marvis-card-" + props.id,
				"data-tone": props.tone || null
			}, react.createElement("h3", { className: "dcm-card-title" }, props.title), react.createElement("div", { className: "dcm-card-value" }, props.value), props.bar ? props.bar : null, props.hint ? react.createElement("p", { className: "dcm-muted" }, props.hint) : null);
		}
		/** Tab strip. Plain buttons so keyboard and pointer both work (no pointer-only path). */
		function TabBar(props) {
			const tabs = props.tabs || [];
			let activeIndex = 0;
			for (let index = 0; index < tabs.length; index += 1) if (tabs[index].id === props.active) activeIndex = index;
			/** Arrow/Home/End move the selection; the roving tabIndex keeps one tab reachable. */
			function move(event, offset) {
				if (!tabs.length) return;
				let next = activeIndex;
				if (offset === "home") next = 0;
				else if (offset === "end") next = tabs.length - 1;
				else next = activeIndex + offset;
				next = (next + tabs.length) % tabs.length;
				if (event && typeof event.preventDefault === "function") event.preventDefault();
				props.onSelect(tabs[next].id);
				try {
					const target = event && event.currentTarget && event.currentTarget.parentNode;
					if (target && typeof target.children === "object" && target.children[next] && typeof target.children[next].focus === "function") target.children[next].focus();
				} catch (_error) {}
			}
			return react.createElement("div", {
				className: "dcm-tabs",
				role: "tablist",
				"data-dsh-ui": "marvis-tablist"
			}, tabs.map(function(tab, tabIndex) {
				const on = props.active === tab.id;
				return react.createElement("button", {
					key: tab.id,
					type: "button",
					role: "tab",
					"aria-selected": on ? "true" : "false",
					tabIndex: on ? 0 : -1,
					className: on ? "dcm-tab dcm-tab-on" : "dcm-tab",
					onClick: function() {
						props.onSelect(tab.id);
					},
					onKeyDown: function(event) {
						const key = event && event.key;
						if (key === "ArrowRight") return move(event, 1);
						if (key === "ArrowLeft") return move(event, -1);
						if (key === "Home") return move(event, "home");
						if (key === "End") return move(event, "end");
					},
					"data-dsh-ui": "marvis-tab-" + tab.id
				}, tab.label);
			}));
		}
		function Row(props) {
			return react.createElement("div", {
				className: "dcm-row",
				"data-dsh-ui": props.ui || null
			}, react.createElement("span", { className: "dcm-row-k" }, props.label), react.createElement("span", { className: "dcm-row-v" }, props.value == null ? "—" : props.value));
		}
		function Section(props) {
			return react.createElement("section", {
				className: "dcm-section",
				"data-dsh-ui": props.ui || null
			}, react.createElement("h4", { className: "dcm-section-title" }, props.title), props.children);
		}
		/**
		* The banner above a panel when the dashboard could not be read at all.
		*
		* `useMarvisData()` keeps the last good payload and exposes the failure separately, so this is
		* the only place the operator learns a refresh failed instead of quietly staring at stale numbers.
		* Retry is the same refresh the status line offers; it sits here too because the reason and the
		* way out belong together.
		*/
		function LoadError(props) {
			return react.createElement("div", {
				className: "dcm-banner dcm-banner-bad",
				role: "status",
				"data-dsh-ui": "marvis-load-error"
			}, react.createElement("span", { className: "dcm-banner-text" }, props.message), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				onClick: props.onRetry,
				"data-dsh-ui": "marvis-load-retry"
			}, props.retryLabel));
		}
		function PartialLoad(props) {
			return react.createElement("div", {
				className: "dcm-banner dcm-banner-warn",
				role: "status",
				"data-dsh-ui": "marvis-partial-load"
			}, react.createElement("div", { className: "dcm-banner-main" }, react.createElement("span", { className: "dcm-banner-text" }, props.message), props.rows.length > 0 ? react.createElement("details", { className: "dcm-banner-detail" }, react.createElement("summary", { "data-dsh-ui": "marvis-partial-load-detail" }, props.detailLabel), react.createElement("ul", { className: "dcm-banner-list" }, props.rows.map((row) => react.createElement("li", {
				key: row.key,
				"data-dsh-ui": "marvis-partial-load-" + row.key
			}, react.createElement("code", { className: "dcm-chip" }, row.key), " ", row.message)))) : null), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				onClick: props.onRetry,
				"data-dsh-ui": "marvis-partial-retry"
			}, props.retryLabel));
		}
		function Modal(props) {
			return react.createElement("div", {
				className: "dcm-scrim",
				"data-dsh-ui": "marvis-modal-" + props.id,
				role: "dialog",
				"aria-modal": "true"
			}, react.createElement("div", { className: "dcm-modal" }, react.createElement("h3", { className: "dcm-modal-title" }, props.title), props.body ? react.createElement("p", { className: "dcm-modal-body" }, props.body) : null, props.field || null, react.createElement("div", { className: "dcm-modal-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				disabled: props.busy,
				onClick: props.onCancel,
				"data-dsh-ui": "marvis-modal-cancel"
			}, props.cancelLabel), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small " + (props.danger ? "dcm-danger" : "dcm-primary"),
				disabled: props.busy,
				onClick: props.onConfirm,
				"data-dsh-ui": "marvis-modal-confirm"
			}, props.confirmLabel))));
		}
		/**
		* The "nothing here yet" block: a title, a way forward, and never a bare empty list.
		*
		* Both the account pool and the cloud vault used to render nothing at all when empty, which
		* reads as a loading failure rather than a first-run state.
		*/
		function EmptyState(props) {
			return react.createElement("div", {
				className: "dcm-empty",
				"data-dsh-ui": props.ui
			}, react.createElement("span", { className: "dcm-empty-title" }, props.title || ""), props.hint ? react.createElement("span", { className: "dcm-empty-hint" }, props.hint) : null, props.children || null);
		}
		/**
		* Wraps a panel so a render-time throw costs one tab, not the whole settings page.
		*
		* React only reports render errors to a class component's `componentDidCatch`; the rest of this
		* client is deliberately class-free, so this stays the one class in the bundle. Without it a
		* single unexpected payload shape takes the drawer down and the only way back is a reload.
		*/
		/**
		* The base the boundary extends.
		*
		* Every host that loads this bundle provides a real `react`, so this is normally `React.Component`.
		* A handful of offline tools (the copy dumper, the tab prober) hand the bundle a hand-written stub
		* instead, and a missing `Component` there would throw at module scope — before any panel renders —
		* taking the whole settings drawer with it. Falling back to a minimal base costs nothing: the
		* boundary only uses props/state/setState.
		*/
		const ComponentBase = typeof react.Component === "function" ? react.Component : class FallbackComponent {
			props;
			state;
			constructor(props) {
				this.props = props;
				this.state = { failed: null };
			}
			setState(patch) {
				this.state = {
					...this.state,
					...patch
				};
			}
		};
		var PanelBoundary = class extends ComponentBase {
			constructor(props) {
				super(props);
				this.state = { failed: null };
			}
			static getDerivedStateFromError(error) {
				return { failed: error };
			}
			componentDidCatch(error) {
				if (typeof console !== "undefined" && console.error) console.error("[marvis] panel crashed", error);
			}
			render() {
				if (this.state.failed) return react.createElement("div", {
					className: "dcm-banner dcm-banner-bad",
					"data-dsh-ui": "marvis-panel-error"
				}, react.createElement("span", { className: "dcm-banner-text" }, this.props.crashed));
				return this.props.children;
			}
		};
		/**
		* Action-result line: colour carries success/failure, the marker stays stable.
		*
		* The line used to stay on screen for the rest of the session — a failed "保存失败：…" would
		* still be sitting there long after the next save worked. The dismiss button makes clearing it
		* an explicit action rather than something the operator has to do by switching tabs.
		*/
		function ActionResult(props) {
			const result = props.result;
			if (!result) return null;
			const ok = result.ok === true;
			const dismissable = typeof props.onDismiss === "function";
			return react.createElement("p", {
				className: (ok ? "dcm-result dcm-result-ok" : "dcm-result dcm-result-bad") + (dismissable ? " dcm-result-clearable" : ""),
				"data-dsh-ui": "marvis-action-result",
				"data-ok": ok ? "true" : "false",
				style: { color: ok ? "var(--dsw-alias-state-success-primary)" : "var(--dsw-alias-state-error-primary)" }
			}, react.createElement("span", { className: "dcm-result-text" }, result.text), dismissable ? react.createElement("button", {
				type: "button",
				className: "dcm-result-dismiss",
				onClick: props.onDismiss,
				"data-dsh-ui": "marvis-result-dismiss",
				title: props.dismissLabel || "dismiss",
				"aria-label": props.dismissLabel || "dismiss"
			}, "×") : null);
		}
		//#endregion
		//#region src/client/charts.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* Daily usage bar chart (pure SVG). Needs at least two *days*; a single column is a
		* block, not a trend, so it falls through to the "not enough data" line instead of
		* pretending. Values are drawn as `rect`s over a baseline plus a `polyline` through
		* the bar tops so the shape reads even when one day dominates.
		*/
		function UsageTrend(props) {
			const text = props.text;
			const days = usageDays(props.usage);
			if (days.length < 2) return react.createElement("p", {
				className: "dcm-muted",
				"data-dsh-ui": "marvis-trend-empty"
			}, props.emptyText || text.usageEmpty || text.snapshotEmpty);
			const width = 320;
			const height = 72;
			const padTop = 6;
			const padBottom = 14;
			const plotHeight = height - padTop - padBottom;
			let max = 0;
			for (let index = 0; index < days.length; index += 1) if (days[index].total > max) max = days[index].total;
			if (max <= 0) max = 1;
			const slot = width / days.length;
			const barWidth = Math.max(2, Math.min(26, Math.floor(slot * .42)));
			const tops = days.map(function(day) {
				return 58 - day.total / max * plotHeight;
			});
			const centres = days.map(function(_day, i) {
				return i * slot + slot / 2;
			});
			const baseline = height - padBottom;
			return react.createElement("div", { "data-dsh-ui": "marvis-usage-trend" }, react.createElement("svg", {
				className: "dcm-spark",
				viewBox: "0 0 320 72",
				role: "img",
				"aria-label": text.usageTrend || text.snapshot,
				"data-dsh-ui": "marvis-usage-chart",
				"data-points": String(days.length)
			}, react.createElement("polyline", {
				points: centres.map(function(cx, i) {
					return cx.toFixed(1) + "," + tops[i].toFixed(1);
				}).join(" "),
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1",
				strokeLinejoin: "round",
				strokeLinecap: "round",
				opacity: "0.55"
			}), days.map(function(day, i) {
				return react.createElement("rect", {
					key: String(day.date || i),
					x: (centres[i] - barWidth / 2).toFixed(1),
					y: tops[i].toFixed(1),
					width: String(barWidth),
					height: Math.max(1, baseline - tops[i]).toFixed(1),
					rx: String(Math.min(3, barWidth / 2)),
					fill: "currentColor",
					"data-bar": day.date || String(i),
					"data-value": String(day.total)
				});
			}), react.createElement("line", {
				x1: "0",
				y1: String(height - padBottom),
				x2: String(width),
				y2: String(height - padBottom),
				stroke: "currentColor",
				strokeWidth: "1",
				opacity: "0.25"
			}), trendTicks(days.length).map(function(index) {
				return react.createElement("text", {
					key: "tick-" + String(days[index].date),
					x: centres[index].toFixed(1),
					y: String(height - 3),
					textAnchor: "middle",
					className: "dcm-axis-tick",
					"data-tick": String(days[index].date)
				}, shortDate(days[index].date));
			})), react.createElement("div", {
				className: "dcm-axis",
				"data-dsh-ui": "marvis-trend-axis"
			}, react.createElement("span", {
				className: "dcm-axis-y",
				"data-dsh-ui": "marvis-trend-range"
			}, formatCompact(max, localeId()))));
		}
		/**
		* Which days get a label under the chart.
		*
		* Every day is a tick when the slots are wide enough for "11-23" (~34px); below that the axis
		* thins out by taking the first, the last and every other one, which is the densest set that
		* still fits without colliding. Two days always both get a label.
		*/
		function trendTicks(count) {
			if (!Number.isFinite(count) || count <= 0) return [];
			const total = Math.floor(count);
			if (total <= 2) return total === 2 ? [0, 1] : [0];
			const stride = Math.max(1, Math.ceil(total / 6));
			const ticks = [];
			for (let index = 0; index < total; index += stride) ticks.push(index);
			const last = total - 1;
			if (ticks[ticks.length - 1] !== last) {
				if (last - ticks[ticks.length - 1] === 1) ticks.pop();
				ticks.push(last);
			}
			return ticks;
		}
		/**
		* Relative-value bar (a div, not SVG: it must stretch to the card width).
		* `data-dsh-ui` and the inline width/colour are what the acceptance script asserts.
		*/
		function ProgressBar(props) {
			const value = Number(props.value);
			if (props.value === null || props.value === void 0 || !Number.isFinite(value)) return null;
			const clamped = Math.max(0, Math.min(100, value));
			let colour = "var(--dsw-alias-state-success-primary)";
			let tone = "ok";
			if (props.forceError || value < 5) {
				colour = "var(--dsw-alias-state-error-primary)";
				tone = "error";
			} else if (value < 20) {
				colour = "var(--dsw-alias-state-warn-primary)";
				tone = "warn";
			}
			return react.createElement("div", {
				className: "dcm-bar",
				"data-dsh-ui": props.ui || "marvis-bar",
				"data-value": String(value),
				"data-tone": tone,
				role: "img",
				"aria-label": (props.label || props.ui || "share") + " " + clamped.toFixed(1) + "%",
				style: { background: "var(--dsw-alias-bg-layer-3)" }
			}, react.createElement("div", {
				className: "dcm-bar-fill",
				"data-dsh-ui": (props.ui || "marvis-bar") + "-fill",
				style: {
					width: clamped.toFixed(1) + "%",
					background: colour,
					height: "100%",
					borderRadius: "inherit"
				}
			}));
		}
		function Sparkline(props) {
			const points = props.points || [];
			if (points.length < 2) return react.createElement("p", {
				className: "dcm-muted",
				"data-dsh-ui": "marvis-spark-empty"
			}, props.text.usageEmpty || props.text.snapshotEmpty);
			const width = 260;
			const height = 56;
			const values = points.map(function(point) {
				return Number(point.avail) || 0;
			});
			const max = Math.max.apply(null, values);
			const min = Math.min.apply(null, values);
			const span = max - min || 1;
			const step = width / (points.length - 1);
			const coords = values.map(function(value, index) {
				return (index * step).toFixed(1) + "," + (height - (value - min) / span * (height - 8) - 4).toFixed(1);
			}).join(" ");
			return react.createElement("svg", {
				className: "dcm-spark",
				viewBox: "0 0 260 56",
				role: "img",
				"aria-label": props.text.snapshot,
				"data-dsh-ui": "marvis-sparkline",
				"data-points": String(points.length)
			}, react.createElement("polyline", {
				points: coords,
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.5"
			}), points.map(function(point, index) {
				return react.createElement("circle", {
					key: String(point.date || index),
					cx: (index * step).toFixed(1),
					cy: (height - (values[index] - min) / span * (height - 8) - 4).toFixed(1),
					r: "2",
					fill: "currentColor"
				});
			}));
		}
		//#endregion
		//#region src/client/panels/overview.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** The verdict of a diagnostics run, collapsed to the one number a user acts on. */
		function healthView(checks, summary) {
			if (Array.isArray(checks) && checks.length) {
				let ok = 0;
				let warn = 0;
				let fail = 0;
				for (let index = 0; index < checks.length; index += 1) {
					const level = checks[index].level;
					if (level === "fail") fail += 1;
					else if (level === "warn") warn += 1;
					else ok += 1;
				}
				const worst = checks.filter(function(item) {
					return item.level === "fail";
				})[0] || checks.filter(function(item) {
					return item.level === "warn";
				})[0] || null;
				return {
					total: checks.length,
					ok,
					warn,
					fail,
					worst
				};
			}
			if (summary) {
				const ok = Number(summary.ok);
				const warn = Number(summary.warn) || 0;
				const fail = Number(summary.fail) || 0;
				if (Number.isFinite(ok)) return {
					total: ok + warn + fail,
					ok,
					warn,
					fail,
					worst: null
				};
			}
			return null;
		}
		/**
		* Credits across the whole vault: the sum of what every account that answered still has, and
		* the same sum over their totals. Rows whose wallet call failed are skipped rather than counted
		* as zero -- a refused read is not an empty wallet.
		*/
		/**
		* How many accounts still have credit to spend (v1.24.32).
		*
		* The card used to print `usable / total` from the account list, where "usable" only meant
		* "not expired and not benched" -- an account with 0 of 10,000,000 left counted as usable while
		* every request through it came back 402. A wallet row that never answered is skipped, so an
		* unreachable endpoint cannot turn into "0 funded".
		*/
		function fundedCount(list, totalFallback) {
			const rows = Array.isArray(list) ? list : [];
			let funded = 0;
			let exhausted = 0;
			let answered = 0;
			for (const row of rows) {
				if (!row || row.ok !== true) continue;
				const avail = Number(row.avail);
				if (!Number.isFinite(avail)) continue;
				answered += 1;
				if (avail > 0) funded += 1;
				else exhausted += 1;
			}
			return {
				funded,
				exhausted,
				answered,
				total: Math.max(totalFallback, answered)
			};
		}
		function walletTotal(list) {
			let avail = 0;
			let total = 0;
			let answered = 0;
			if (Array.isArray(list)) for (const row of list) {
				if (!row || row.ok !== true) continue;
				const a = Number(row.avail);
				const t = Number(row.total);
				if (!Number.isFinite(a) || !Number.isFinite(t)) continue;
				avail += a;
				total += t;
				answered += 1;
			}
			const percent = total > 0 ? Math.round(avail * 1e3 / total) / 10 : null;
			return {
				avail,
				total,
				percent,
				answered
			};
		}
		/**
		* The model the cloud provider would answer with, read off the `/marvis/models` catalogue.
		*
		* The summary's `selection` only says what the URL pinned; an untouched profile has none, so
		* the card used to read `—` on a console whose whole point is one provider. The provider does
		* answer with a default, and the catalogue names it -- showing that name is a fact, not a guess.
		* Returns null when the catalogue is missing or names no model we can find, so the card can
		* fall back to `—` instead of inventing an id.
		*/
		function cloudDefaultModel(catalogue) {
			if (!catalogue || typeof catalogue !== "object") return null;
			const models = Array.isArray(catalogue.models) ? catalogue.models : [];
			const wanted = typeof catalogue.defaultModel === "string" ? catalogue.defaultModel : "";
			let fallback = null;
			for (const model of models) {
				if (!model || typeof model !== "object") continue;
				const name = typeof model.name === "string" && model.name ? model.name : "";
				if (!name) continue;
				if (wanted && model.id === wanted) return name;
				if (!fallback && model.default === true) fallback = name;
			}
			return fallback;
		}
		/**
		* Overview: what the cloud vault is doing, in five cards.
		*
		* v1.15 dropped the local gateway's four cards (credit balance, days left, rate limit, account) --
		* they described a provider this console no longer registers. What is left is what an operator
		* actually acts on: how many accounts are usable, how many credits they hold together, today's
		* token spend against the plugin's own daily budget, the health verdict, and the current model.
		*/
		function OverviewTab(props) {
			var text = props.text;
			var data = props.data;
			var summary = data.summary;
			var budget = summary && summary.budget ? summary.budget : null;
			var cloud = summary && summary.cloud ? summary.cloud : null;
			var selection = summary && summary.selection ? summary.selection : null;
			var live = liveSelection();
			var activeProviderId = activeSelection();
			var activeModelName = live ? live.model : null;
			var activeEffort = live ? live.reasoningEffort : null;
			if ((!selection || !selection.model) && isMarvisProvider(activeProviderId) && activeModelName) selection = {
				provider: "marvis-cloud",
				model: activeModelName,
				reasoningEffort: activeEffort,
				source: "client"
			};
			var defaultModel = cloudDefaultModel(data.models && data.models.cloud);
			if ((!selection || !selection.model) && defaultModel) selection = {
				provider: "marvis-cloud",
				model: defaultModel,
				reasoningEffort: null,
				source: "default"
			};
			var credits = walletTotal(data.cloudWallets && data.cloudWallets.accounts);
			var health = healthView(data.diagnostics && data.diagnostics.checks, data.diagnostics && data.diagnostics.summary);
			var healthValue = "—";
			if (health) healthValue = react.createElement("span", {
				className: "dcm-health",
				"data-dsh-ui": "marvis-health-summary"
			}, react.createElement("span", {
				className: "dcm-badge dcm-health-ok",
				key: "ok",
				title: text.diagLevelOk || "ok"
			}, String(health.ok)), react.createElement("span", {
				className: "dcm-badge dcm-health-warn",
				key: "warn",
				title: text.diagLevelWarn || "watch"
			}, String(health.warn)), react.createElement("span", {
				className: "dcm-badge dcm-health-fail",
				key: "fail",
				title: text.diagLevelFail || "failing"
			}, String(health.fail)));
			var healthHint = text.healthCardUnknown;
			if (health) if (health.worst) {
				const label = localeId() === "zh" ? health.worst.label || health.worst.id : health.worst.labelEn || health.worst.label || health.worst.id;
				healthHint = String(label || "") + (health.worst.detail ? " · " + health.worst.detail : "");
			} else if (health.fail === 0 && health.warn === 0) healthHint = text.healthCardOk;
			else healthHint = formatText(text.healthCardHint, {
				warn: health.warn,
				fail: health.fail
			});
			var totalAccounts = cloud ? Number(cloud.accounts) || 0 : 0;
			var listedAccounts = cloud ? Number(cloud.usable) || 0 : 0;
			var funded = fundedCount(data.cloudWallets && data.cloudWallets.accounts, totalAccounts);
			var usableAccounts = funded.answered > 0 ? funded.funded : listedAccounts;
			var currentTail = cloud && typeof cloud.active === "string" && cloud.active ? String(cloud.active).slice(-4) : "";
			return react.createElement("div", null, react.createElement("div", { className: "dcm-grid" }, react.createElement(Card, {
				id: "cloud",
				title: text.cloudTitle,
				value: totalAccounts ? String(usableAccounts) + " / " + String(totalAccounts) : "—",
				hint: totalAccounts ? String(usableAccounts) + " " + (funded.answered > 0 ? text.cloudFundedLabel || text.cloudUsableLabel : text.cloudUsableLabel || text.cloudAlive) + (funded.exhausted > 0 ? " · " + String(funded.exhausted) + " " + (text.cloudSpentLabel || "") : "") + (currentTail ? " · " + (text.cloudNowUsing || "") + " " + currentTail : "") : text.cloudEmptyHint || text.notConfigured
			}), react.createElement(Card, {
				id: "credits",
				title: text.cloudCredits || text.balance,
				value: credits.answered ? formatBalance(credits.avail, localeId()) : "—",
				bar: credits.answered ? react.createElement(ProgressBar, {
					ui: "marvis-bar-credits",
					value: credits.percent
				}) : null,
				hint: credits.answered ? (text.cloudTotal || "") + ": " + formatBalance(credits.total, localeId()) + " · " + String(credits.answered) + "/" + String(totalAccounts || credits.answered) : text.noData
			}), react.createElement(Card, {
				id: "today",
				title: text.today,
				value: budget ? formatBalance(budget.usedTokens, localeId()) : "—",
				hint: budget ? (budget.unlimited ? text.budgetUnlimited || "" : (text.budgetCap || "") + ": " + formatBalance(budget.dailyTokens, localeId())) + " · " + (text.budgetCharged || "") + " " + formatBalance(budget.inputTokens, localeId()) + " + " + formatBalance(budget.outputTokens, localeId()) + (budget.cachedTokens ? " · " + (text.budgetCached || "") + " " + formatBalance(budget.cachedTokens, localeId()) : "") + (budget.over ? " · " + text.budgetOver : "") : text.noData
			}), react.createElement(Card, {
				id: "health",
				title: text.healthCardTitle || text.diagChecks,
				value: healthValue,
				hint: healthHint,
				tone: health ? health.fail > 0 ? "fail" : health.warn > 0 ? "warn" : "ok" : null
			}), react.createElement(Card, {
				id: "model",
				title: text.model,
				value: selection && selection.model ? selection.model : "—",
				hint: modelCardHint(selection, text)
			})), react.createElement("h4", { className: "dcm-section-title" }, text.usageTrend || text.snapshot), react.createElement(UsageTrend, {
				usage: data.usage,
				text
			}));
		}
		//#endregion
		//#region src/client/draft.ts
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* Draft editing for the two console sections that write files.
		*
		* Every switch used to POST the moment it was clicked. That reads as "no save button", and
		* worse: a stray click on 自动换号 turns failover off for the next conversation and there is
		* no undo. An account *action* (test / remove / import) should fire immediately — it has an
		* answer to report. A *setting* should not: it needs a save step the operator can abandon.
		*
		* So both sections keep a draft and write only when 保存 is pressed. These helpers are pure
		* on purpose: the vm test sandbox stubs `useState` to always return null, which is exactly
		* the "no draft yet" case, so anything interesting has to be computable without state.
		*/
		/** Saved values with the draft layered on top. */
		function mergeDraft(saved, draft) {
			return Object.assign({}, saved, draft || {});
		}
		/** Which fields the draft actually changes. Empty means "nothing to save". */
		function dirtyKeys(saved, draft) {
			if (!draft) return [];
			const keys = [];
			for (const key of Object.keys(draft)) if (saved[key] !== draft[key]) keys.push(key);
			return keys;
		}
		/**
		* Flip one boolean and return the new draft.
		*
		* A field that ends up equal to the saved value is dropped from the draft rather than kept,
		* so `dirtyKeys` cannot claim a change the operator has already undone by clicking twice.
		*/
		function toggleDraftField(saved, draft, field, value) {
			const next = Object.assign({}, draft || {});
			if (saved[field] === value) delete next[field];
			else next[field] = value;
			return next;
		}
		//#endregion
		//#region src/client/panels/policy-row.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* The three pool switches plus the save step.
		*
		* A switch here writes a *setting*, not an action: it changes what the next conversation does
		* and has no answer to report. So a click only moves the draft; nothing reaches the file until
		* 保存. Account actions (test / remove / import) stay immediate — they have something to tell you.
		*
		* v1.8 shape: each switch is a labelled row with a real toggle on the right, the way a system
		* settings pane does it, instead of three buttons whose label had to read "额度用尽换号: 开".
		* The marker and `aria-pressed` contract is unchanged, so the draft tests still address the same
		* elements; only the visual form moved.
		*/
		function policySwitchRow(p) {
			const saved = p.policy;
			const draft = p.policyDraft || null;
			const effective = mergeDraft(saved, draft);
			const dirty = dirtyKeys(saved, draft);
			const locked = Boolean(p.busy);
			const hasDirty = dirty.length > 0;
			const switchRow = function(ui, field, label, hint) {
				const on = Boolean(effective[field]);
				const off = locked;
				const knob = react.createElement("span", { className: "dcm-switch-knob" });
				return react.createElement("div", {
					key: ui,
					className: "dcm-switch-row"
				}, react.createElement("span", { className: "dcm-switch-text" }, react.createElement("span", { className: "dcm-switch-label" }, label), hint ? react.createElement("span", { className: "dcm-switch-hint" }, hint) : null), react.createElement("button", {
					type: "button",
					role: "switch",
					className: on ? "dcm-switch dcm-switch-on" : "dcm-switch",
					disabled: off,
					"aria-checked": on ? "true" : "false",
					"aria-pressed": on ? "true" : "false",
					"aria-label": label,
					onClick: function() {
						p.onDraft(field, !on);
					},
					"data-dsh-ui": ui
				}, knob));
			};
			const stats = react.createElement("span", {
				key: "stats",
				className: "dcm-muted",
				"data-dsh-ui": "marvis-pool-stats"
			}, formatText(p.text.poolStats, {
				usable: p.usable || 0,
				benched: p.benched || 0
			}));
			const rows = react.createElement("div", { className: "dcm-switch-rows" }, switchRow("marvis-auto-switch", "autoSwitch", p.text.poolPolicyTitle || p.text.autoSwitchOn || "auto", p.text.poolPolicyHint || ""), switchRow("marvis-switch-quota", "switchOnQuota", p.text.switchQuota || "quota", p.text.switchQuotaHint || ""), switchRow("marvis-switch-ratelimit", "switchOnRateLimit", p.text.switchRateLimit || "rate limit", p.text.switchRateLimitHint || ""));
			const commit = [
				react.createElement("button", {
					key: "save",
					type: "button",
					className: "dcm-button dcm-small dcm-primary",
					disabled: locked || !hasDirty,
					onClick: function() {
						p.onSave();
					},
					"data-dsh-ui": "marvis-policy-save"
				}, p.busy ? p.text.saving || "…" : p.text.save || "Save"),
				react.createElement("button", {
					key: "discard",
					type: "button",
					className: "dcm-button dcm-small",
					disabled: locked || !hasDirty,
					onClick: function() {
						p.onDiscard();
					},
					"data-dsh-ui": "marvis-policy-discard"
				}, p.text.discard || "Discard"),
				hasDirty ? react.createElement("span", {
					key: "dirty",
					className: "dcm-dirty",
					"data-dsh-ui": "marvis-policy-dirty",
					"data-count": String(dirty.length)
				}, p.text.dirtyHint || "●") : null
			];
			return react.createElement("div", null, stats, rows, react.createElement("div", { className: "dcm-actions dcm-commit" }, commit));
		}
		//#endregion
		//#region src/client/panels/activity.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* The activity list (v1.7.0, filtering + paging in v1.9.0).
		*
		* Pulled out of `accounts-parts.tsx` because it is a different concern: that file renders the
		* pool table and the pool policy, while this one owns `activity.jsonl` rows end to end — the
		* kind filter chips, the row formatting, and the "load more" page.
		*
		* Two rules kept this simple:
		*   1. The dashboard poll is still the default view. Until the operator touches a chip this
		*      renders exactly what `data.activity` returned, so a console from before v1.9 (no
		*      `kinds`, no `next`) renders the same list it always did.
		*   2. Filtering and paging are *server* work. The chips carry whole-log counts and asking for
		*      a kind returns the newest rows of that kind — filtering the newest twenty locally would
		*      say "no switches" whenever the last twenty rows happen to be something else.
		*/
		/**
		* Fields worth showing next to a row, in reading order. A pool-policy row logs `autoSwitch`
		* and friends; a lane row logs `lane`/`hidden` or `lanes`. Anything not listed here is either
		* already rendered as its own span (`label`, `tested`, `added`, `code`, `reason`) or is not
		* meant for the reader.
		*/
		const ACTIVITY_FIELDS = [
			"autoSwitch",
			"switchOnQuota",
			"switchOnRateLimit",
			"maxSwitchesPerCall",
			"lane",
			"hidden",
			"lanes",
			"mode",
			"count",
			"scope",
			"skipped",
			"failed"
		];
		/**
		* The route for one filtered page.
		*
		* `limit` matches the poll so paging does not change the row height, and `kind` repeats only
		* when a chip is on — the unfiltered page is the poll itself and needs no query at all.
		*/
		function activityQuery(kind, offset, limit = 20) {
			const parts = ["limit=" + String(Math.max(1, Math.min(Math.floor(limit) || 20, 200)))];
			if (kind) parts.push("kind=" + encodeURIComponent(kind));
			if (offset > 0) parts.push("offset=" + String(Math.floor(offset)));
			return "/marvis/activity?" + parts.join("&");
		}
		function activityFields(item) {
			const out = [];
			for (const field of ACTIVITY_FIELDS) {
				const value = item[field];
				if (value === void 0 || value === null || value === "") continue;
				if (typeof value === "object") continue;
				out.push(field + "=" + String(value));
			}
			return out;
		}
		/**
		* Kinds with their whole-log counts, newest-heavy first.
		*
		* Prefers the counts the server sends (`kinds`), and falls back to counting the rows in hand
		* so an older server still gets chips — with the caveat that those counts then describe only
		* the visible window. A kind with no count is dropped rather than shown as "0".
		*/
		function activityKindCounts(activity) {
			const record = activity && typeof activity === "object" ? activity : null;
			if (!record) return [];
			const stated = Array.isArray(record.kinds) ? record.kinds : [];
			const out = [];
			for (const entry of stated) {
				const item = entry && typeof entry === "object" ? entry : null;
				if (!item || typeof item.kind !== "string" || !item.kind) continue;
				const count = Number(item.count);
				if (!Number.isFinite(count) || count <= 0) continue;
				out.push({
					kind: item.kind,
					count: Math.floor(count)
				});
			}
			if (out.length) return out;
			const rows = Array.isArray(record.items) ? record.items : [];
			const counts = /* @__PURE__ */ new Map();
			for (const row of rows) {
				const item = row && typeof row === "object" ? row : null;
				const kind = item && typeof item.kind === "string" ? item.kind : "";
				if (!kind) continue;
				counts.set(kind, (counts.get(kind) ?? 0) + 1);
			}
			return [...counts.entries()].map(([kind, count]) => ({
				kind,
				count
			})).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
		}
		/** The offset to ask for after this page, or `null` when this is the last one. */
		function activityNextOffset(activity) {
			const record = activity && typeof activity === "object" ? activity : null;
			const next = record ? record.next : null;
			return typeof next === "number" && Number.isFinite(next) && next > 0 ? Math.floor(next) : null;
		}
		function ActivityRows(p) {
			return p.activity.map(function(item, index) {
				const detail = [];
				if (item.label) detail.push(item.label);
				if (typeof item.tested === "number") detail.push(item.passed + "/" + item.tested);
				if (typeof item.added === "number") detail.push("+" + item.added);
				if (item.code) detail.push(item.code);
				if (item.reason) detail.push(item.reason);
				const fields = activityFields(item);
				return react.createElement("li", {
					key: "act-" + index,
					className: "dcm-item dcm-activity",
					"data-dsh-ui": "marvis-activity-" + index
				}, react.createElement("span", { className: "dcm-badge" }, item.kind), react.createElement("span", { className: "dcm-muted" }, String(item.at || "").replace("T", " ").slice(0, 19)), react.createElement("span", null, detail.join(" · ")), fields.length ? react.createElement("span", {
					className: "dcm-muted dcm-activity-fields",
					"data-dsh-ui": "marvis-activity-fields-" + index
				}, fields.join(" ")) : null);
			});
		}
		/**
		* Hand the current rows to the browser as a JSON file.
		*
		* Exported and kept free of React so the test can call it with a stub instead of a browser.
		* Failures are swallowed on purpose: a download that the browser refuses is not a reason to
		* break the panel, and the button is a convenience, not a write path.
		*/
		function downloadActivity(rows, now) {
			const name = "marvis-activity-" + (now && typeof now.getTime === "function" ? new Date(now.getTime()) : /* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".json";
			try {
				const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
				const url = URL.createObjectURL(blob);
				const link = document.createElement("a");
				link.href = url;
				link.download = name;
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				setTimeout(function() {
					URL.revokeObjectURL(url);
				}, 1e3);
			} catch (_error) {}
			return name;
		}
		/**
		* Filter chips, rows and the next-page button.
		*
		* Chips are the raw log kinds, not copy keys: a new kind must not require a translation to
		* become filterable, exactly like the badge on each row.
		*/
		function ActivitySection(p) {
			const record = p.activity && typeof p.activity === "object" ? p.activity : null;
			const polledRows = record && Array.isArray(record.items) ? record.items : [];
			const counts = activityKindCounts(p.activity);
			const rows = p.page ? p.page.rows : polledRows;
			const active = p.page ? p.page.kind : null;
			const next = p.page ? p.page.next : activityNextOffset(p.activity);
			const stated = record && typeof record.total === "number" ? record.total : rows.length;
			const total = Number.isFinite(stated) && stated > 0 ? Math.floor(stated) : rows.length;
			const chips = counts.length ? react.createElement("div", {
				className: "dcm-chips dcm-activity-filter",
				"data-dsh-ui": "marvis-actfilter"
			}, [react.createElement("button", {
				key: "all",
				type: "button",
				className: "dcm-chip" + (active === null ? " dcm-chip-on" : ""),
				"aria-pressed": active === null,
				"data-dsh-ui": "marvis-actfilter-all",
				onClick: function() {
					p.onPick(null);
				}
			}, (p.text.activityAll || "All") + " " + String(total))].concat(counts.map(function(entry) {
				return react.createElement("button", {
					key: entry.kind,
					type: "button",
					className: "dcm-chip" + (active === entry.kind ? " dcm-chip-on" : ""),
					"aria-pressed": active === entry.kind,
					"data-dsh-ui": "marvis-actfilter-" + entry.kind,
					onClick: function() {
						p.onPick(active === entry.kind ? null : entry.kind);
					}
				}, entry.kind + " " + String(entry.count));
			}))) : null;
			return react.createElement("section", {
				className: "dcm-section",
				"data-dsh-ui": "marvis-actsection"
			}, react.createElement("div", { className: "dcm-section-head" }, react.createElement("h3", { className: "dcm-section-title" }, p.text.activityTitle), rows.length ? react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				onClick: function() {
					downloadActivity(rows);
				},
				"data-dsh-ui": "marvis-actexport"
			}, p.text.activityExport || "Export") : null), chips, p.page && p.page.error ? react.createElement("p", {
				className: "dcm-muted dcm-need-space",
				"data-dsh-ui": "marvis-acterror"
			}, p.page.error) : null, rows.length ? react.createElement("ul", {
				className: "dcm-list",
				"data-dsh-ui": "marvis-activity"
			}, ActivityRows({ activity: rows })) : react.createElement("p", {
				className: "dcm-muted",
				"data-dsh-ui": "marvis-activity-empty"
			}, p.text.activityEmpty), next !== null ? react.createElement("div", { className: "dcm-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				"data-dsh-ui": "marvis-actmore",
				onClick: p.onMore
			}, p.text.activityMore || "Load more")) : null);
		}
		//#endregion
		//#region src/client/panels/accounts-parts.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** The gateway listens here unless the operator says otherwise (mirrors src/config.ts). */
		const DEFAULT_GATEWAY_PORT = 10123;
		/**
		* Turn the draft into the one-row import payload.
		*
		* The console has no `accounts-add` route and does not need one: `accounts-import` already
		* accepts a full document, and a single-account document is the same thing with one row. That
		* keeps the write surface at eighteen actions instead of nineteen.
		*/
		function addAccountPayload(form) {
			const draft = form || {};
			const rawPort = String(draft.port || "").trim();
			const port = /^\d+$/.test(rawPort) ? Number(rawPort) : DEFAULT_GATEWAY_PORT;
			return { accounts: [{
				label: String(draft.label || "").trim(),
				host: String(draft.host || "").trim() || "127.0.0.1",
				port,
				token: String(draft.token || "").trim()
			}] };
		}
		/** A draft is submittable once it names the account and carries a token. */
		function draftReady(form) {
			const draft = form || {};
			return String(draft.label || "").trim().length > 0 && String(draft.token || "").trim().length > 0;
		}
		function accountActions(account, p) {
			var buttons = [];
			if (!account.active) buttons.push(react.createElement("button", {
				key: "use",
				type: "button",
				className: "dcm-button dcm-small",
				disabled: p.busy,
				onClick: function() {
					p.act("use", account.id);
				},
				"data-dsh-ui": "marvis-use-" + account.id
			}, p.text.use));
			buttons.push(react.createElement("button", {
				key: "test",
				type: "button",
				className: "dcm-button dcm-small",
				disabled: p.busy,
				onClick: function() {
					p.act("test", account.id);
				},
				"data-dsh-ui": "marvis-test-" + account.id
			}, p.text.test));
			buttons.push(react.createElement("button", {
				key: "remove",
				type: "button",
				className: "dcm-button dcm-small dcm-danger",
				disabled: p.busy,
				onClick: function() {
					p.act("remove", account.id);
				},
				"data-dsh-ui": "marvis-remove-" + account.id
			}, p.text.remove));
			return buttons;
		}
		/**
		* One account, drawn as the three-line block the pool reads as (v1.12, learned from
		* workbuddy 5.31.8 — docs/UI.md §22):
		*
		*   line 1   who it is ......................... wallet
		*   line 2   state · endpoint · last seen ...... its three buttons
		*   line 3   the last error, full width, only when there is one
		*
		* The error used to be a second `<tr>` spanning five columns; that is what forced the table
		* shape, and a table in a 559px drawer squeezes every cell. A grid row with named areas keeps
		* the three lines at every width instead of re-gridding when the drawer narrows.
		*/
		function accountRow(account, p) {
			var wallet = account.wallet;
			var walletCell = wallet && Number(wallet.total) > 0 ? react.createElement(ProgressBar, {
				ui: "marvis-bar-wallet-" + account.id,
				label: p.text.walletBar,
				value: Number(wallet.avail) / Number(wallet.total) * 100,
				forceError: false
			}) : null;
			var activeFailed = account.active === true && account.lastError !== void 0 && account.lastError !== null;
			var stateCell = account.benched ? react.createElement("span", { className: "dcm-badge dcm-danger" }, p.text.benched) : account.active ? react.createElement("span", { className: activeFailed ? "dcm-badge dcm-badge-warn" : "dcm-badge dcm-badge-on" }, p.text.active) : null;
			var endpoint = (account.host || "127.0.0.1") + (account.port ? ":" + account.port : "");
			var lastOk = relativeTime(account.lastOkAt, p.text, p.now) || "—";
			var stateLine = [];
			if (stateCell) stateLine.push(stateCell);
			stateLine.push(react.createElement("span", { key: "endpoint" }, endpoint));
			stateLine.push(react.createElement("span", { key: "lastok" }, p.text.lastOkAt + ": " + lastOk));
			var children = [
				react.createElement("div", {
					key: "who",
					className: "dcm-pool-who"
				}, react.createElement("input", {
					type: "checkbox",
					checked: p.selected[account.id] === true,
					disabled: p.busy,
					onChange: function(event) {
						p.toggle(account.id, event.target.checked);
					},
					"aria-label": account.label,
					"data-dsh-ui": "marvis-pick-" + account.id
				}), react.createElement("strong", null, account.label), account.tokenMasked ? react.createElement("span", { className: "dcm-caption dcm-muted" }, account.tokenMasked) : null),
				react.createElement("div", {
					key: "credits",
					className: "dcm-pool-credits"
				}, walletCell),
				react.createElement("div", {
					key: "state",
					className: "dcm-pool-state"
				}, stateLine),
				react.createElement("div", {
					key: "ops",
					className: "dcm-pool-ops"
				}, accountActions(account, p))
			];
			if (account.lastError) {
				var reason = account.lastError.code || "";
				var message = account.lastError.message ? " · " + account.lastError.message : "";
				var errorAge = relativeTime(account.lastError.at, p.text, p.now);
				var stale = errorIsStale(account.lastError.at, p.now) ? " dcm-pool-error-stale" : "";
				children.push(react.createElement("div", {
					key: "error",
					className: "dcm-pool-error" + stale,
					"data-dsh-ui": "marvis-account-error-" + account.id,
					"data-stale": stale ? "1" : "0"
				}, p.text.lastError + ": " + reason + message + (errorAge ? " · " + errorAge : "")));
			}
			return react.createElement("div", {
				key: account.id,
				className: "dcm-pool-row",
				"data-dsh-ui": "marvis-account-" + account.id,
				"data-active": account.active ? "1" : "0",
				"data-selected": p.selected[account.id] === true ? "1" : "0"
			}, children);
		}
		/**
		* The pool: a header line with the tri-state checkbox and the counts, then one block per
		* account.
		*
		* There is no column header on purpose — every value sits under a word it describes
		* (endpoint, last-seen, the wallet bar), so a header row would only repeat them. The
		* tri-state box lives in the one header line that remains, which is why the two
		* select-all / select-none buttons are gone: the box already means both.
		*/
		function AccountTable(p) {
			var body = [];
			p.accounts.forEach(function(account) {
				body.push(accountRow(account, p));
			});
			return react.createElement("div", {
				className: "dcm-pool",
				"data-dsh-ui": "marvis-account-table"
			}, react.createElement("div", { className: "dcm-pool-head" }, react.createElement("label", { className: "dcm-pool-pick" }, react.createElement("input", {
				type: "checkbox",
				checked: p.allSelected === true,
				ref: function(node) {
					if (node) node.indeterminate = p.someSelected === true;
				},
				disabled: p.busy || p.accounts.length === 0,
				onChange: function() {
					p.onToggleAll(p.allSelected !== true);
				},
				"data-dsh-ui": "marvis-select-all"
			}), react.createElement("span", null, p.text.poolPickAll || p.text.poolPick || "select all")), react.createElement("span", {
				className: "dcm-muted",
				"data-dsh-ui": "marvis-pool-count"
			}, formatText(p.text.poolSelected, {
				n: p.accounts.filter(function(a) {
					return p.selected[a.id] === true;
				}).length,
				total: p.accounts.length
			}))), body);
		}
		/**
		* Add one account by hand.
		*
		* This is the same write as the import file, so it posts the same payload shape; nothing here
		* touches tokens over the wire beyond the single row the operator typed.
		*/
		function AddAccountForm(p) {
			var field = function(key, label, placeholder, type) {
				return react.createElement("label", {
					key,
					className: "dcm-field"
				}, react.createElement("span", { className: "dcm-field-k" }, label), react.createElement("input", {
					type,
					value: p.form[key] || "",
					placeholder,
					disabled: p.busy,
					spellCheck: false,
					autoComplete: "off",
					onChange: function(event) {
						p.setField(key, event.target.value);
					},
					"data-dsh-ui": "marvis-add-" + key
				}));
			};
			return react.createElement("div", {
				className: "dcm-add" + (p.compact ? " dcm-add-compact" : ""),
				"data-dsh-ui": "marvis-add-form"
			}, react.createElement("p", { className: "dcm-muted" }, p.text.addAccountHint), react.createElement("div", { className: "dcm-add-grid" }, field("label", p.text.addAccountLabel || "Label", p.text.addAccountLabelPh || "e.g. Main", "text"), field("host", p.text.addAccountHost || "Host", "127.0.0.1", "text"), field("port", p.text.addAccountPort || "Port", String(DEFAULT_GATEWAY_PORT), "text"), field("token", p.text.addAccountToken || "Token", p.text.addAccountTokenPh || "paste the account token", "password")), react.createElement("div", { className: "dcm-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button",
				disabled: p.busy || !draftReady(p.form),
				onClick: function() {
					p.act("import", null, {
						payload: addAccountPayload(p.form),
						mode: "merge"
					});
				},
				"data-dsh-ui": "marvis-add-submit"
			}, p.text.addAccountSubmit || "Add")));
		}
		function renderAccountsBody(p) {
			return react.createElement("div", { "data-dsh-ui": "marvis-accounts" }, react.createElement(ActionResult, { result: p.result }), react.createElement("section", { className: "dcm-section" }, react.createElement("h3", { className: "dcm-section-title" }, p.text.poolTitle), react.createElement("div", { className: "dcm-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button",
				disabled: p.busy || p.picked.length === 0,
				onClick: function() {
					p.act("batch", null, { refs: p.picked });
				},
				"data-dsh-ui": "marvis-batch-test"
			}, p.picked.length ? formatText(p.text.batchTestPicked, { n: p.picked.length }) : p.text.batchTest), react.createElement("button", {
				type: "button",
				className: "dcm-button",
				disabled: p.busy,
				onClick: function() {
					p.act("redetect", null, {});
				},
				"data-dsh-ui": "marvis-redetect"
			}, p.text.redetect)), p.table), react.createElement("section", { className: "dcm-section" }, react.createElement("h3", { className: "dcm-section-title" }, p.text.poolPolicyTitle), policySwitchRow({
				text: p.text,
				policy: p.policy,
				policyDraft: p.policyDraft,
				busy: p.busy,
				usable: p.pool.usable,
				benched: p.pool.benched,
				onDraft: function(field, value) {
					if (p.onPolicyDraft) p.onPolicyDraft(field, value);
				},
				onSave: function() {
					if (p.savePolicy) p.savePolicy();
				},
				onDiscard: function() {
					if (p.discardPolicy) p.discardPolicy();
				}
			}), react.createElement("p", {
				className: "dcm-muted",
				"data-dsh-ui": "marvis-pool-file"
			}, p.text.poolPolicyFile + ": " + String(p.pool.file || "—"))), react.createElement("section", { className: "dcm-section" }, react.createElement("h3", { className: "dcm-section-title" }, p.text.exportAccounts + " / " + p.text.importAccounts), react.createElement("p", { className: "dcm-muted" }, p.text.exportWarn), p.addForm || null, react.createElement("div", { className: "dcm-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button",
				disabled: p.busy,
				onClick: function() {
					p.act("export", null, { includeTokens: false });
				},
				"data-dsh-ui": "marvis-export"
			}, p.text.exportAccounts), react.createElement("select", {
				value: p.importMode,
				disabled: p.busy,
				onChange: function(event) {
					p.setImportMode(event.target.value);
				},
				"aria-label": p.text.importMode,
				"data-dsh-ui": "marvis-import-mode"
			}, react.createElement("option", { value: "merge" }, p.text.importMerge), react.createElement("option", { value: "replace" }, p.text.importReplace)), react.createElement("button", {
				type: "button",
				className: "dcm-button",
				disabled: p.busy,
				onClick: function() {
					if (p.fileRef.current) p.fileRef.current.click();
				},
				"data-dsh-ui": "marvis-import-pick"
			}, p.text.importPick || p.text.importAccounts), react.createElement("input", {
				ref: p.fileRef,
				type: "file",
				hidden: true,
				accept: "application/json,.json",
				disabled: p.busy,
				"data-dsh-ui": "marvis-import-file",
				onChange: function(event) {
					var file = event.target.files && event.target.files[0];
					if (!file) return;
					var reader = new FileReader();
					reader.onload = function() {
						try {
							var parsed = JSON.parse(String(reader.result || "{}"));
							p.act("import", null, {
								payload: parsed,
								mode: p.importMode
							});
						} catch (error) {
							p.act("import", null, {
								payload: null,
								mode: p.importMode
							});
						}
					};
					reader.readAsText(file);
					event.target.value = "";
				}
			}))), p.activitySection);
		}
		//#endregion
		//#region src/client/panels/accounts.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		function AccountsTab(props) {
			var text = props.text;
			var data = props.data;
			var summary = data.summary;
			var accounts = summary && summary.accounts ? summary.accounts : [];
			var poolData = data.pool && data.pool.policy ? data.pool : null;
			var policy = poolData ? poolData.policy : {
				autoSwitch: true,
				switchOnQuota: true,
				switchOnRateLimit: true
			};
			var pool = poolData || {
				usable: 0,
				benched: 0
			};
			var busy = props.busy;
			var result = props.result;
			var act = props.onAction;
			var now = props.now || Date.now();
			var selectedPair = react.useState({});
			var selected = selectedPair[0] || {};
			var setSelected = selectedPair[1];
			var modePair = react.useState("merge");
			var importMode = modePair[0] || "merge";
			var setImportMode = modePair[1];
			var draftPair = react.useState({});
			var draft = draftPair[0] || {};
			var setDraft = draftPair[1];
			var policyDraftPair = react.useState(null);
			var policyDraft = policyDraftPair[0];
			var setPolicyDraft = policyDraftPair[1];
			var fileRef = react.useRef(null);
			var activityPagePair = react.useState(null);
			var activityPage = activityPagePair[0];
			var setActivityPage = activityPagePair[1];
			var activityBusyPair = react.useState(false);
			activityBusyPair[0];
			var setActivityBusy = activityBusyPair[1];
			var ids = accounts.map(function(account) {
				return account.id;
			});
			var picked = ids.filter(function(id) {
				return selected[id] === true;
			});
			var toggle = function(id, on) {
				var next = Object.assign({}, selected);
				if (on) next[id] = true;
				else delete next[id];
				setSelected(next);
			};
			var selectAll = function() {
				var next = {};
				ids.forEach(function(id) {
					next[id] = true;
				});
				setSelected(next);
			};
			var selectNone = function() {
				setSelected({});
			};
			var toggleAll = function(on) {
				if (on) selectAll();
				else selectNone();
			};
			var allSelected = ids.length > 0 && picked.length === ids.length;
			var someSelected = picked.length > 0 && picked.length < ids.length;
			var setField = function(field, value) {
				var next = Object.assign({}, draft);
				next[field] = value;
				setDraft(next);
			};
			var setPolicyField = function(field, value) {
				setPolicyDraft(toggleDraftField(policy, policyDraft, field, value));
			};
			var discardPolicy = function() {
				setPolicyDraft(null);
			};
			var savePolicy = function() {
				var changed = dirtyKeys(policy, policyDraft);
				if (!changed.length) return;
				var merged = mergeDraft(policy, policyDraft);
				var patch = {};
				changed.forEach(function(key) {
					patch[key] = merged[key];
				});
				act("pool", null, patch);
			};
			var addForm = AddAccountForm({
				text,
				form: draft,
				setField,
				busy,
				act,
				compact: accounts.length > 0
			});
			var loadActivity = function(kind, offset, append) {
				if (!kind && offset === 0) {
					setActivityPage(null);
					return;
				}
				setActivityBusy(true);
				fetchJson(activityQuery(kind, offset, 20)).then(function(payload) {
					var record = payload && typeof payload === "object" ? payload : {};
					var rows = Array.isArray(record.items) ? record.items : [];
					var next = activityNextOffset(payload);
					setActivityPage({
						kind,
						rows: (append && activityPage && activityPage.kind === kind ? activityPage.rows : []).concat(rows),
						next
					});
					setActivityBusy(false);
				}, function(error) {
					setActivityPage({
						kind,
						rows: [],
						next: null,
						error: describeError(error)
					});
					setActivityBusy(false);
				});
			};
			var pickKind = function(kind) {
				loadActivity(kind, 0, false);
			};
			var loadMore = function() {
				if (!activityPage || activityPage.next === null) return;
				loadActivity(activityPage.kind, activityPage.next, true);
			};
			if (!accounts.length) return react.createElement("div", { "data-dsh-ui": "marvis-accounts" }, react.createElement(ActionResult, {
				result,
				dismissLabel: text.dismiss,
				onDismiss: props.onDismissResult
			}), react.createElement("p", {
				className: "dcm-muted",
				"data-dsh-ui": "marvis-accounts-empty"
			}, text.notConfigured), react.createElement("div", {
				className: "dcm-item",
				"data-dsh-ui": "marvis-accounts-empty-help"
			}, addForm, react.createElement("p", { className: "dcm-muted" }, text.addViaCliHint), react.createElement("pre", {
				className: "dcm-cmd",
				"data-dsh-ui": "marvis-cli-command"
			}, text.addViaCli)), react.createElement("div", { className: "dcm-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button",
				disabled: busy,
				onClick: function() {
					act("redetect", null, {});
				},
				"data-dsh-ui": "marvis-redetect"
			}, text.redetect)));
			var table = AccountTable({
				text,
				accounts,
				selected,
				busy,
				act,
				toggle,
				allSelected,
				someSelected,
				onToggleAll: toggleAll,
				now
			});
			var activitySection = ActivitySection({
				text,
				activity: data.activity,
				page: activityPage,
				onPick: pickKind,
				onMore: loadMore
			});
			return renderAccountsBody({
				text,
				result,
				busy,
				act,
				picked,
				total: accounts.length,
				toggleAll,
				allSelected,
				someSelected,
				table,
				policy,
				policyDraft,
				onPolicyDraft: setPolicyField,
				savePolicy,
				discardPolicy,
				pool,
				importMode,
				setImportMode,
				fileRef,
				activitySection,
				addForm
			});
		}
		//#endregion
		//#region src/client/panels/models.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		function modelRow(model, text, keyPrefix) {
			const meta = [];
			if (model.contextWindow != null) meta.push(react.createElement("span", { key: "ctx" }, text.contextWindow + " " + formatBalance(model.contextWindow, localeId())));
			if (model.maxTokens != null) meta.push(react.createElement("span", { key: "max" }, text.maxTokens + " " + formatBalance(model.maxTokens, localeId())));
			if (model.vision === true) meta.push(react.createElement("span", { key: "vision" }, text.modelVision));
			if (model.routedTo) meta.push(react.createElement("span", {
				key: "route",
				className: "dcm-model-route"
			}, text.modelRoutedTo + " " + String(model.routedTo)));
			const head = [react.createElement("span", {
				key: "name",
				className: "dcm-model-name"
			}, model.name)];
			if (model.id) head.push(react.createElement("span", {
				key: "id",
				className: "dcm-model-id"
			}, String(model.id)));
			if (model.default) head.push(react.createElement("span", {
				key: "default",
				className: "dcm-badge"
			}, text.modelDefault));
			return react.createElement("div", {
				key: keyPrefix + String(model.id),
				className: "dcm-model",
				"data-dsh-ui": keyPrefix + String(model.id)
			}, react.createElement("div", { className: "dcm-model-head" }, head), meta.length ? react.createElement("div", { className: "dcm-model-meta" }, meta) : null, model.description ? react.createElement("p", { className: "dcm-model-desc" }, model.description) : null);
		}
		function ModelsTab(props) {
			var text = props.text;
			var payload = props.data.models;
			if (!payload || !payload.models) return react.createElement(EmptyState, {
				ui: "marvis-models-empty",
				title: text.noData,
				hint: text.modelsEmptyHint
			});
			var cloud = payload.cloud;
			var cloudModels = cloud && Array.isArray(cloud.models) ? cloud.models : [];
			return react.createElement("div", { "data-dsh-ui": "marvis-models" }, cloudModels.length ? react.createElement(Section, {
				ui: "marvis-models-cloud",
				title: text.modelsCloudTitle2 || text.modelsCloudTitle
			}, react.createElement("p", { className: "dcm-muted" }, text.modelsCloudHint), react.createElement("div", {
				className: "dcm-models",
				"data-dsh-ui": "marvis-cloud-model-list"
			}, cloudModels.map(function(model) {
				return modelRow(model, text, "marvis-cloud-model-");
			}))) : null);
		}
		//#endregion
		//#region src/client/panels/capabilities.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* A lane header: the name on the left, how many actions it carries on the right.
		*
		* The count used to be appended to the name as "chat · 5", which read as part of the lane id.
		*/
		function laneTitle(lane, count) {
			return react.createElement("div", { className: "dcm-lane-head" }, react.createElement("span", { className: "dcm-lane-name" }, lane), react.createElement("span", {
				className: "dcm-lane-count",
				"data-dsh-ui": "marvis-lane-count-" + laneMarker(lane)
			}, String(count)));
		}
		function riskLine(byRisk, text) {
			if (!byRisk) return "";
			return [
				`${text.riskRead ?? "read"} ${byRisk.read ?? 0}`,
				`${text.riskWrite ?? "write"} ${byRisk.write ?? 0}`,
				`${text.riskControl ?? "control"} ${byRisk.control ?? 0}`
			].join(" · ");
		}
		function pick$1(text, key, fallback) {
			return text[key] ?? fallback;
		}
		/** The action's own sentence: Chinese and English both ship in the payload. */
		function rowSummary(row) {
			if (localeId() === "zh") return row.summary || row.summaryEn || "";
			return row.summaryEn || row.summary || "";
		}
		function rowRisk(row, text) {
			if (row.risk === "read") return text.riskRead ?? "read";
			if (row.risk === "write") return text.riskWrite ?? "write";
			if (row.risk === "control") return text.riskControl ?? "control";
			return row.risk ?? "";
		}
		function rowTier(row, text) {
			if (row.tier === "verified") return text.coverageVerified ?? "verified";
			if (row.tier === "observed") return text.coverageObserved ?? "observed";
			return row.tier ?? "";
		}
		/** Marker-safe lane id: the payload's lane names are ours, but a marker must never carry spaces. */
		function laneMarker(lane) {
			return String(lane || "lane").replace(/[^A-Za-z0-9._:-]/g, "-");
		}
		/**
		* One lane's actions, as rows rather than a table.
		*
		* The panel column is ~560px wide. A four-column table inside it left the "what it does"
		* sentence about 200px -- three or four words per line, several lines per row -- and every
		* lane repeated its own header. A row carries the same facts in the space it actually needs:
		* the wire name and how risky it is on the first line, the sentence on the second.
		*/
		function laneTable(lane, text) {
			const rows = lane.rows ?? [];
			if (rows.length === 0) return null;
			return react.createElement("div", {
				className: "dcm-caps",
				"data-dsh-ui": "marvis-actions-" + lane.lane
			}, rows.map(function(row, index) {
				const action = row.action || "action-" + index;
				return react.createElement("div", {
					key: action,
					className: "dcm-cap",
					"data-dsh-ui": "marvis-action-" + action
				}, react.createElement("div", { className: "dcm-cap-head" }, react.createElement("code", { className: "dcm-cap-name" }, action), react.createElement("span", { className: "dcm-badge" }, rowTier(row, text)), react.createElement("span", { className: "dcm-risk dcm-risk-" + (row.risk || "read") }, rowRisk(row, text))), react.createElement("p", { className: "dcm-cap-what" }, rowSummary(row)));
			}));
		}
		/**
		* The capability matrix: which gateway actions exist, how they are tiered, and what the
		* plugin deliberately does not support.
		*
		* Every lane is drawn in full: there is no fold state, because hiding a list never disabled
		* anything and the control cost more attention than the tables it saved.
		*/
		function CapabilitiesTab(props) {
			const text = props.text;
			const payload = props.data.capabilities;
			if (!payload || !payload.gateway) return react.createElement(EmptyState, {
				ui: "marvis-capabilities-empty",
				title: text.noData,
				hint: text.capabilitiesEmptyHint
			});
			const lanes = payload.gateway.lanes ?? [];
			const coverage = payload.coverage;
			props.busy;
			const coverageSection = coverage ? react.createElement(Section, {
				key: "coverage",
				title: pick$1(text, "coverageTitle", "Coverage"),
				ui: "marvis-coverage"
			}, react.createElement(Row, {
				label: pick$1(text, "coverageVerified", "verified"),
				value: String(coverage.verified ?? 0) + " / " + String(coverage.total ?? 0)
			}), react.createElement(Row, {
				label: pick$1(text, "coverageObserved", "observed only"),
				value: String(coverage.observed ?? 0)
			}), react.createElement(Row, {
				label: pick$1(text, "coverageLanes", "lanes"),
				value: String(coverage.lanes ?? lanes.length)
			}), react.createElement(Row, {
				label: pick$1(text, "coverageRisk", "by risk"),
				value: riskLine(coverage.byRisk, text)
			})) : null;
			return react.createElement("div", null, react.createElement("p", { className: "dcm-muted" }, formatText(text.capabilitiesIntro, { n: payload.gateway.totalActions ?? payload.gateway.actions })), coverageSection, react.createElement(ActionResult, {
				result: props.result || null,
				dismissLabel: text.dismiss,
				onDismiss: props.onDismissResult
			}), lanes.map(function(lane) {
				const name = String(lane.lane ?? "");
				const tiers = lane.tiers;
				const count = lane.count ?? (lane.actions ?? []).length;
				const tierText = tiers ? `${pick$1(text, "coverageVerified", "verified")} ${tiers.verified ?? 0} · ${pick$1(text, "coverageObserved", "observed")} ${tiers.observed ?? 0}` : "";
				const table = laneTable(lane, text);
				const body = react.createElement(react.Fragment, null, react.createElement("p", { className: "dcm-muted" }, lane.note), react.createElement("p", {
					className: "dcm-muted",
					"data-dsh-ui": "marvis-lane-meta-" + name
				}, [tierText, riskLine(lane.byRisk, text)].filter(Boolean).join(" · ")), table, table ? null : react.createElement("p", { className: "dcm-chips" }, (lane.actions ?? []).map(function(action) {
					return react.createElement("code", {
						key: action,
						className: "dcm-chip"
					}, action);
				})));
				return react.createElement(Section, {
					key: name,
					title: laneTitle(name, count),
					ui: "marvis-lane-" + name
				}, body);
			}), react.createElement(Section, {
				title: text.absentTitle,
				ui: "marvis-absent"
			}, (payload.absent ?? []).map(function(item) {
				return react.createElement(Row, {
					key: item.id,
					label: item.id,
					value: item.note
				});
			})));
		}
		//#endregion
		//#region src/client/panels/diagnostics.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** A marker may not contain whitespace, so ids that do are folded to dashes. */
		function checkMarker(check, index) {
			return String(check.id || "check-" + index).replace(/[^A-Za-z0-9._:-]/g, "-");
		}
		function checkLevel(level) {
			return level === "ok" || level === "warn" || level === "fail" ? level : "warn";
		}
		function checkLabel(check, text) {
			if (localeId() === "zh") return check.label || check.id || "";
			return check.labelEn || check.label || check.id || "";
		}
		function checkHint(check) {
			if (localeId() === "zh") return check.hint || "";
			return check.hintEn || check.hint || "";
		}
		/** Counts come from the server; when they are missing they are derived so the badge never lies. */
		function checkCounts(checks, summary) {
			if (summary && (typeof summary.ok === "number" || typeof summary.warn === "number" || typeof summary.fail === "number")) return {
				ok: Number(summary.ok || 0),
				warn: Number(summary.warn || 0),
				fail: Number(summary.fail || 0)
			};
			var counts = {
				ok: 0,
				warn: 0,
				fail: 0
			};
			checks.forEach(function(check) {
				var level = checkLevel(check.level);
				counts[level] = Number(counts[level] || 0) + 1;
			});
			return counts;
		}
		/**
		* A section title with one verb on its right. The activity log grew the same shape in v1.9; the
		* class is shared so both heads line up with each other.
		*/
		function sectionHead(title, action) {
			return react.createElement("div", { className: "dcm-section-head" }, react.createElement("span", {
				className: "dcm-section-title",
				style: { marginBottom: 0 }
			}, title), action);
		}
		function checksSection(payload, text, action) {
			var checks = payload.checks;
			if (!Array.isArray(checks) || checks.length === 0) return null;
			var counts = checkCounts(checks, payload.summary);
			var line = String(text.diagChecksSummary || "{ok}/{warn}/{fail}");
			line = formatText(line, {
				ok: counts.ok,
				warn: counts.warn,
				fail: counts.fail
			});
			return react.createElement(Section, {
				title: action ? sectionHead(text.diagChecks, action) : text.diagChecks,
				ui: "marvis-diag-checks"
			}, react.createElement("div", {
				className: "dcm-checks",
				"data-dsh-ui": "marvis-checks"
			}, react.createElement("p", {
				className: "dcm-checks-summary",
				"data-dsh-ui": "marvis-checks-summary"
			}, react.createElement("span", { className: "dcm-badge dcm-check-ok" }, String(counts.ok) + " " + String(text.diagLevelOk || "ok")), react.createElement("span", { className: "dcm-badge dcm-check-warn" }, String(counts.warn) + " " + String(text.diagLevelWarn || "warn")), react.createElement("span", { className: "dcm-badge dcm-check-fail" }, String(counts.fail) + " " + String(text.diagLevelFail || "fail")), react.createElement("span", { className: "dcm-muted" }, line)), checks.map(function(check, index) {
				var level = checkLevel(check.level);
				var marker = "marvis-check-" + checkMarker(check, index);
				var advice = checkHint(check);
				return react.createElement("div", {
					key: marker,
					className: "dcm-check dcm-check-" + level,
					"data-dsh-ui": marker,
					"data-level": level
				}, react.createElement("span", { className: "dcm-check-dot" }), react.createElement("span", { className: "dcm-check-label" }, checkLabel(check, text)), react.createElement("span", { className: "dcm-check-detail" }, check.detail || ""), advice && level !== "ok" ? react.createElement("details", { className: "dcm-check-hint" }, react.createElement("summary", { "data-dsh-ui": marker + "-hint" }, text.checkHint || ""), react.createElement("p", { className: "dcm-check-advice" }, advice)) : null);
			})));
		}
		function DiagnosticsTab(props) {
			var text = props.text;
			var data = props.data;
			var payload = data.diagnostics;
			var copyPair = react.useState(false);
			if (!payload || !payload.report) return react.createElement(EmptyState, {
				ui: "marvis-diagnostics-empty",
				title: text.noData,
				hint: text.diagnosticsEmptyHint
			});
			var report = payload.report;
			var gateway = report.gateway || {};
			var summary = data.summary;
			var cloudMode = !!summary && summary.mode === "cloud";
			var cloudView = cloudMode && summary && typeof summary.cloud === "object" && summary.cloud ? summary.cloud : null;
			var cloudAccounts = cloudView ? Number(cloudView.accounts) || 0 : 0;
			var cloudUsable = cloudView ? Number(cloudView.usable) || 0 : 0;
			var cloudActive = cloudView && typeof cloudView.active === "string" ? String(cloudView.active) : "";
			var modelList = data.models && data.models.cloud && Array.isArray(data.models.cloud.models) ? data.models.cloud.models : null;
			var checks = checksSection(payload, text);
			var copied = copyPair[0];
			var setCopied = copyPair[1];
			var copyLabel = copied ? text.copied || text.copyDiagnostics : text.copyDiagnostics;
			var onCopy = function() {
				var body = diagnosticsText(payload, report.version);
				var nav = typeof navigator === "undefined" ? null : navigator;
				if (nav && nav.clipboard && typeof nav.clipboard.writeText === "function") {
					nav.clipboard.writeText(body).then(function() {
						setCopied(true);
					}, function() {
						setCopied(false);
					});
					return;
				}
				try {
					var box = document.createElement("textarea");
					box.value = body;
					document.body.appendChild(box);
					box.select();
					document.execCommand("copy");
					document.body.removeChild(box);
					setCopied(true);
				} catch (_error) {
					setCopied(false);
				}
			};
			const copyButton = react.createElement("button", {
				key: "copy",
				type: "button",
				className: "dcm-button dcm-small" + (copied ? " dcm-button-on" : ""),
				onClick: onCopy,
				"data-dsh-ui": "marvis-diag-copy"
			}, copyLabel);
			const checksWithAction = checks ? checksSection(payload, text, copyButton) : sectionHead(text.diagChecks, copyButton);
			return react.createElement("div", null, checksWithAction, react.createElement(Section, {
				title: text.diagConnection,
				ui: "marvis-diag-connection"
			}, react.createElement(Row, {
				label: text.diagLink || text.connection,
				value: connectionText(data.summary, text)
			}), cloudMode ? react.createElement(Row, {
				label: text.cloudTitle,
				value: String(cloudUsable) + " / " + String(cloudAccounts),
				ui: "marvis-diag-cloud-accounts"
			}) : react.createElement(Row, {
				label: text.gatewayHost,
				value: gateway.host + ":" + gateway.port
			}), cloudMode ? react.createElement(Row, {
				label: text.accountsActive,
				value: cloudActive ? cloudActive.slice(-4) : text.cloudNowNone,
				ui: "marvis-diag-cloud-active"
			}) : react.createElement(Row, {
				label: text.reachable,
				value: gateway.reachable ? text.yes : text.no
			}), cloudMode ? null : react.createElement(Row, {
				label: text.agentReady,
				value: gateway.agentReady ? text.yes : text.no
			}), cloudMode ? null : react.createElement(Row, {
				label: text.authSource,
				value: gateway.authSource
			}), cloudMode ? null : react.createElement(Row, {
				label: text.maskedToken,
				value: gateway.maskedToken
			})), react.createElement(Section, {
				title: text.diagState,
				ui: "marvis-diag-state"
			}, react.createElement(Row, {
				label: text.version,
				value: report.version
			}), react.createElement(Row, {
				label: text.stateDir,
				value: report.stateDir
			}), react.createElement(Row, {
				label: text.modelCount,
				value: String(modelList ? modelList.length : (report.models || []).length)
			})), cloudMode ? null : react.createElement(Section, {
				title: text.diagLimiter,
				ui: "marvis-diag-limiter"
			}, react.createElement(Row, {
				label: text.limiterEnabled,
				value: report.limiter && report.limiter.enabled ? text.yes : text.no
			}), react.createElement(Row, {
				label: text.minInterval,
				value: report.limiter ? report.limiter.minIntervalMs + " ms" : "—"
			}), react.createElement(Row, {
				label: text.maxConcurrent,
				value: report.limiter ? report.limiter.maxConcurrent : "—"
			})), react.createElement(Section, {
				title: text.diagBudget,
				ui: "marvis-diag-budget"
			}, react.createElement(Row, {
				label: text.budgetEnabled,
				value: report.budget && report.budget.enabled ? text.yes : text.no
			}), react.createElement(Row, {
				label: text.budgetDaily,
				value: report.budget ? report.budget.unlimited ? text.budgetUnlimited : formatBalance(report.budget.dailyTokens, localeId()) : "—"
			}), react.createElement(Row, {
				label: text.today,
				value: report.budget ? formatBalance(report.budget.usedTokens, localeId()) : "—"
			}), react.createElement(Row, {
				label: text.budgetCached || "cache (free)",
				value: report.budget ? formatBalance(report.budget.cachedTokens, localeId()) : "—"
			})), react.createElement(Section, {
				title: text.diagErrors,
				ui: "marvis-diag-errors"
			}, (report.errors || []).length ? report.errors.map(function(error, index) {
				return react.createElement(Row, {
					key: index,
					label: error.where || error.code,
					value: error.message || error.code
				});
			}) : react.createElement("div", null, react.createElement("p", { className: "dcm-muted" }, text.noErrors), react.createElement(Row, {
				label: text.diagChecked || "Last checked",
				value: report.checkedAt || payload.generatedAt || (/* @__PURE__ */ new Date()).toISOString(),
				ui: "marvis-diag-checked"
			}))));
		}
		//#endregion
		//#region src/client/panels/cloud-parts.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* Pure helpers for the cloud panel: the wire shapes it trusts, the lookups it makes, and the
		* row renderer. Split out of `cloud.tsx` so both files stay inside the structure budget — the
		* panel keeps the state machine, this file keeps the shapes.
		*/
		function readCredits(payload) {
			const seen = {};
			if (!isRecord(payload) || !Array.isArray(payload.accounts)) return seen;
			for (const raw of payload.accounts) {
				if (!isRecord(raw) || typeof raw.openid !== "string") continue;
				seen[raw.openid] = {
					openid: raw.openid,
					tail: String(raw.tail ?? ""),
					ok: raw.ok === true,
					total: Number(raw.total ?? 0) || 0,
					used: Number(raw.used ?? 0) || 0,
					avail: Number(raw.avail ?? 0) || 0,
					percent: typeof raw.percent === "number" ? raw.percent : null,
					reason: String(raw.reason ?? "")
				};
			}
			return seen;
		}
		/**
		* The credits line for one row: "9,993,696 / 10,000,000", or a dash when the vault answered but
		* that account's wallet call failed. Grouping separators only -- the unit is in the section
		* heading, so the cell stays narrow enough for the 560px panel.
		*/
		/**
		* True only when the wallet *answered* and the answer was zero.
		*
		* A refused read (`ok !== true`) is not an empty wallet: the row then keeps saying "not checked"
		* instead of accusing an account the console never got an answer about.
		*/
		function exhaustedCredits(credits) {
			if (!credits || credits.ok !== true) return false;
			const avail = Number(credits.avail);
			return Number.isFinite(avail) && avail <= 0;
		}
		function creditText(credits) {
			if (!credits || !credits.ok) return "—";
			const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
			return nf.format(credits.avail) + " / " + nf.format(credits.total);
		}
		function readQrSession(payload) {
			if (!isRecord(payload) || !isRecord(payload.session)) return null;
			const raw = payload.session;
			if (typeof raw.id !== "string" || !raw.id) return null;
			return {
				id: raw.id,
				loginType: String(raw.loginType ?? "QC"),
				phase: String(raw.phase ?? "pending"),
				qr: String(raw.qr ?? ""),
				reason: String(raw.reason ?? ""),
				remainingMs: Number(raw.remainingMs ?? 0)
			};
		}
		/** One row of the bench table, or null when the row could not mean "paused until ...". */
		function benchRow(openid, raw) {
			if (!openid || !isRecord(raw)) return null;
			const until = Number(raw.until ?? 0);
			if (!Number.isFinite(until) || until <= Date.now()) return null;
			return {
				until,
				reason: String(raw.reason ?? "")
			};
		}
		/**
		* The bench table out of `GET /marvis/cloud-pool`, keyed by openid.
		*
		* The route answers `benched` as an array (`[{ openid, until, reason }]`) because that is what
		* survives a JSON round trip field-for-field. The keyed form is accepted too, so a
		* `cloud-pool.json` handed straight to a caller reads the same as the route's projection.
		* Anything else -- an older server with no such route, a half-read body -- degrades to
		* "nothing is benched" and the rows render exactly as they did before v1.16.
		*/
		function readBench(payload) {
			const seen = {};
			if (!isRecord(payload)) return seen;
			if (Array.isArray(payload.benched)) {
				for (const raw of payload.benched) {
					if (!isRecord(raw)) continue;
					const openid = typeof raw.openid === "string" ? raw.openid : "";
					const bench = benchRow(openid, raw);
					if (bench) seen[openid] = bench;
				}
				return seen;
			}
			if (isRecord(payload.benched)) for (const [openid, raw] of Object.entries(payload.benched)) {
				const bench = benchRow(openid, raw);
				if (bench) seen[openid] = bench;
			}
			return seen;
		}
		function readHealth$1(payload) {
			const seen = {};
			if (!isRecord(payload) || !Array.isArray(payload.checked)) return seen;
			for (const raw of payload.checked) {
				if (!isRecord(raw) || typeof raw.openid !== "string") continue;
				seen[raw.openid] = {
					state: String(raw.state ?? "unknown"),
					reason: String(raw.reason ?? "")
				};
			}
			return seen;
		}
		function readState(payload) {
			if (!isRecord(payload) || !Array.isArray(payload.accounts)) return null;
			const accounts = [];
			for (const raw of payload.accounts) {
				if (!isRecord(raw)) continue;
				accounts.push({
					openid: String(raw.openid ?? ""),
					label: String(raw.label ?? ""),
					tail: String(raw.tail ?? ""),
					loginType: String(raw.loginType ?? "QC"),
					expiresAt: Number(raw.expiresAt ?? 0),
					savedAt: Number(raw.savedAt ?? 0),
					expired: raw.expired === true,
					hasRefresh: raw.hasRefresh === true,
					active: raw.active === true
				});
			}
			return {
				active: typeof payload.active === "string" ? payload.active : null,
				accounts
			};
		}
		function dateText$1(unixSeconds) {
			if (!unixSeconds) return "—";
			const date = /* @__PURE__ */ new Date(unixSeconds * 1e3);
			const pad = (value) => String(value).padStart(2, "0");
			return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
		}
		/** Copy lookups are index reads: the dictionary may not carry a key yet. */
		function pick(text, key) {
			return text[key] ?? key;
		}
		/** Kept as the panel-local name; the parsing now lives in data.ts so every caller agrees. */
		function errorText(err) {
			return describeError(err);
		}
		/**
		* One row of the vault: who it is, whether it still works, and what you can do to it.
		*
		* Written with `createElement` like the rest of this client, never JSX: the bundle is loaded by a
		* host-side module loader that provides `react` and nothing else, and a JSX build would emit a
		* jsx-runtime dependency this package must not require.
		*
		* `bench` is last and optional so the v1.15 callers (and the v1.15 test that pins the five-arg
		* shape) keep working: a row with no bench renders exactly as it did before v1.16.
		*/
		function accountLine(account, text, busy, health, credits, actions, bench) {
			const key = account.tail || account.openid || "x";
			const badge = !account.active && account.expired ? pick(text, "cloudExpired") : "";
			const dead = health ? health.state === "expired" || health.state === "unknown" : account.expired;
			const healthText = health ? health.state === "live" || health.state === "renewed" ? pick(text, "cloudAlive") : `${pick(text, "cloudDead")}${health.reason ? ` (${health.reason})` : ""}` : pick(text, "dockUnchecked");
			const kind = account.loginType === "WX" ? pick(text, "cloudKindWx") : pick(text, "cloudKindQq");
			const benchLeft = bench ? bench.until - Date.now() : 0;
			const benchText = bench && benchLeft > 0 ? formatText(pick(text, "benchPaused"), { n: Math.max(1, Math.round(benchLeft / 6e4)) }) : "";
			const out = exhaustedCredits(credits);
			const canSwitch = !account.active && !busy;
			const head = [react.createElement("button", {
				key: "pick",
				type: "button",
				className: "dcm-cloud-switch",
				"data-dsh-ui": "marvis-cloud-pick-" + key,
				disabled: busy || account.active,
				onClick: () => actions.onSelect(account.openid)
			}, account.label || key), react.createElement("span", {
				key: "tail",
				className: "dcm-caption dcm-muted"
			}, key)];
			const state = [
				react.createElement("span", {
					key: "kind",
					className: "dcm-badge"
				}, kind),
				badge ? react.createElement("span", {
					key: "expired",
					className: "dcm-badge dcm-badge-warn"
				}, badge) : null,
				account.active ? react.createElement("span", {
					key: "current",
					className: "dcm-badge dcm-badge-on",
					"data-dsh-ui": "marvis-cloud-current-" + key
				}, pick(text, "cloudActive")) : null,
				out ? react.createElement("span", {
					key: "out",
					className: "dcm-badge dcm-badge-danger",
					"data-dsh-ui": "marvis-cloud-out-" + key
				}, pick(text, "cloudEmptyBadge")) : null,
				benchText ? react.createElement("span", {
					key: "bench",
					className: "dcm-badge dcm-badge-warn",
					"data-dsh-ui": "marvis-cloud-bench-" + key
				}, benchText) : null,
				react.createElement("span", {
					key: "health",
					className: "dcm-caption dcm-muted"
				}, healthText)
			];
			return react.createElement("div", {
				key: account.openid,
				"data-dsh-ui": "marvis-cloud-row-" + key,
				"data-active": account.active ? "1" : "0",
				"data-exhausted": out ? "1" : "0",
				className: (account.active ? "dcm-pool-row dcm-cloud-row-on" : "dcm-pool-row") + (canSwitch ? " dcm-cloud-row-pick" : "") + (out ? " dcm-cloud-row-out" : ""),
				onClick: function(event) {
					if (!canSwitch) return;
					const target = event || {};
					const closest = target.target && target.target.closest;
					if (typeof closest === "function" && closest.call(target.target, "button")) return;
					actions.onSelect(account.openid);
				}
			}, react.createElement("div", { className: "dcm-pool-who" }, head), react.createElement("div", { className: "dcm-pool-credits dcm-pool-credit-cell" }, react.createElement("span", {
				key: "credits",
				className: "dcm-pool-credit",
				"data-dsh-ui": "marvis-cloud-credit-" + key
			}, creditText(credits)), react.createElement("span", {
				key: "expiry",
				className: "dcm-cloud-expiry",
				"data-dsh-ui": "marvis-cloud-expiry-" + key
			}, dateText$1(account.expiresAt))), react.createElement("div", {
				className: "dcm-pool-state",
				"data-dsh-ui": "marvis-cloud-state-" + key
			}, state), react.createElement("div", { className: "dcm-pool-ops" }, canSwitch ? react.createElement("button", {
				key: "use",
				type: "button",
				className: "dcm-button dcm-small dcm-primary",
				"data-dsh-ui": "marvis-cloud-use-" + key,
				title: pick(text, "cloudSwitchTo"),
				onClick: () => actions.onSelect(account.openid)
			}, pick(text, "cloudSwitchTo")) : null, dead ? react.createElement("button", {
				key: "relogin",
				type: "button",
				className: "dcm-button dcm-small",
				"data-dsh-ui": "marvis-cloud-relogin-" + key,
				disabled: busy,
				onClick: () => actions.onRelogin(account)
			}, pick(text, "cloudRelogin")) : null, react.createElement("button", {
				key: "rename",
				type: "button",
				className: "dcm-button dcm-small",
				"data-dsh-ui": "marvis-cloud-rename-" + key,
				disabled: busy,
				onClick: () => actions.onRename(account)
			}, pick(text, "cloudRename")), react.createElement("button", {
				key: "remove",
				type: "button",
				className: "dcm-button dcm-small dcm-danger",
				"data-dsh-ui": "marvis-cloud-remove-" + key,
				disabled: busy,
				onClick: () => actions.onRemove(account)
			}, pick(text, "cloudRemove"))));
		}
		//#endregion
		//#region src/client/panels/switch-panel.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* The auto-switch control, on the page where the accounts it switches between live (v1.22).
		*
		* The policy row itself (`policy-row.tsx`) has existed since v1.4, but it was only mounted on
		* the account-pool tab — and that tab was removed in v1.15 when the console became cloud-only.
		* The switch has therefore been unreachable for six releases while its default stayed on, which
		* is the worst of both worlds: a behaviour nobody could see, changing accounts during failures.
		*
		* Why this is its own file rather than three more lines in `cloud.tsx`: that file is 485 lines
		* against the 500-line structure gate, and this needs its own fetch/save lifecycle anyway. The
		* component is self-contained — it reads `/marvis/cloud-pool` for the current policy (the same
		* response the bench badges already use) and posts to `/marvis/pool-policy` to save.
		*
		* Contract kept from `policy-row.tsx` unchanged, so the existing draft tests still address the
		* same markers: the saved policy is `P`, edits live in `draft`, nothing reaches disk before 保存.
		*/
		/** The four booleans the route returns; anything else on the payload is ignored. */
		function readPolicy(payload) {
			if (!isRecord(payload)) return null;
			const raw = isRecord(payload.policy) ? payload.policy : null;
			if (raw === null) return null;
			const out = {};
			for (const key of [
				"autoSwitch",
				"switchOnQuota",
				"switchOnRateLimit"
			]) if (typeof raw[key] === "boolean") out[key] = raw[key];
			return out;
		}
		/** The policy filename, for the muted line under the switches. */
		function readPolicyFile(payload) {
			if (!isRecord(payload)) return "";
			return typeof payload.policyFile === "string" ? payload.policyFile : "";
		}
		/**
		* Load the policy once, keep edits local, save explicitly.
		*
		* `useState` is null in the console test sandbox, so every render path has to survive
		* `saved === null` — that is why the row only appears after a policy object exists rather than
		* rendering a fake one with defaults that are not on disk.
		*/
		function AutoSwitchPanel(props) {
			const text = props.text;
			const polled = isRecord(props.data) ? props.data : {};
			const loadedPair = react.useState(readPolicy(polled.cloudPool));
			const loaded = loadedPair[0] || readPolicy(polled.cloudPool);
			const setLoaded = loadedPair[1];
			const filePair = react.useState(readPolicyFile(polled.cloudPool));
			const file = filePair[0] || readPolicyFile(polled.cloudPool);
			const setFile = filePair[1];
			const draftPair = react.useState(null);
			const draft = draftPair[0];
			const setDraft = draftPair[1];
			const busyPair = react.useState(false);
			const busy = busyPair[0];
			const setBusy = busyPair[1];
			const messagePair = react.useState("");
			const message = messagePair[0] || "";
			const setMessage = messagePair[1];
			const refresh = react.useCallback(() => {
				fetchJson(CLOUD_POOL_PATH).then((payload) => {
					const next = readPolicy(payload);
					if (next !== null) setLoaded(next);
					const name = readPolicyFile(payload);
					if (name) setFile(name);
				}).catch(() => void 0);
			}, []);
			react.useEffect(() => {
				if (loaded === null) refresh();
			}, [loaded, refresh]);
			if (loaded === null) return null;
			const save = function() {
				if (draft === null || busy) return;
				setBusy(true);
				setMessage("");
				postJson(ACTION_POOL, draft).then((payload) => {
					const next = readPolicy(payload);
					if (next !== null) setLoaded(next);
					setDraft(null);
					setMessage(pick(text, "poolPolicySaved"));
				}).catch((error) => {
					setMessage(formatText(pick(text, "actionFailed"), { action: pick(text, "save") }) + ": " + describeError(error));
				}).finally(() => setBusy(false));
			};
			const node = policySwitchRow({
				text,
				policy: loaded,
				policyDraft: draft,
				busy,
				usable: typeof props.usable === "number" ? props.usable : 0,
				benched: typeof props.benched === "number" ? props.benched : 0,
				onDraft: function(field, value) {
					setDraft(function(current) {
						const next = { ...current || {} };
						if (loaded[field] === value) delete next[field];
						else next[field] = value;
						return Object.keys(next).length === 0 ? null : next;
					});
				},
				onSave: save,
				onDiscard: function() {
					setDraft(null);
				}
			});
			return react.createElement("div", {
				className: "dcm-switch-panel",
				"data-dsh-ui": "marvis-switch-panel"
			}, node, file ? react.createElement("p", {
				key: "file",
				className: "dcm-muted"
			}, pick(text, "poolPolicyFile") + ": " + file) : null, message ? react.createElement("p", {
				key: "msg",
				className: "dcm-muted"
			}, message) : null);
		}
		//#endregion
		//#region src/client/panels/cloud-stranded.tsx
		/**
		* The account that still has credit, when the active one has none (v1.24.32).
		*
		* Kept apart from `cloud.tsx` for two reasons: the panel file has a 500-line budget, and this is
		* the one piece of that screen with a decision in it, so it can be read and tested on its own.
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** A funded account other than the active one, ranked by what it still has. Null when none. */
		function pickFunded(accounts, credits) {
			const candidates = accounts.filter((item) => !item.active).map((item) => ({
				account: item,
				credits: credits[item.openid]
			})).filter((entry) => !!entry.credits && entry.credits.ok === true && Number(entry.credits.avail) > 0);
			candidates.sort((left, right) => Number(right.credits.avail) - Number(left.credits.avail));
			return candidates[0] || null;
		}
		/** True when the active account answered its wallet call and the answer was zero. */
		function strandedState(accounts, credits) {
			const active = accounts.find((item) => item.active) || null;
			if (!active || !exhaustedCredits(credits[active.openid])) return null;
			return {
				active,
				alternative: pickFunded(accounts, credits)
			};
		}
		/**
		* "The account you are using has no credit left, and here is one that does."
		*
		* A banner rather than a badge because the badge is per row and the problem is global: with eight
		* accounts the funded ones sit below the fold, and on 2026-12-02 the only visible signal was a
		* green "in use" pill on an account that refused every request.
		*/
		function StrandedBanner(props) {
			const stranded = strandedState(props.accounts, props.credits);
			if (!stranded) return null;
			const alternative = stranded.alternative;
			const label = alternative ? alternative.account.label || alternative.account.tail || alternative.account.openid : "";
			return react.default.createElement("div", {
				className: "dcm-banner",
				"data-dsh-ui": "marvis-cloud-stranded"
			}, react.default.createElement("span", { key: "text" }, react.default.createElement("span", {
				key: "k",
				className: "dcm-banner-k"
			}, pick(props.text, "cloudOutOfCredit")), alternative ? react.default.createElement("span", {
				key: "hint",
				className: "dcm-banner-hint"
			}, " ", formatText(pick(props.text, "cloudOutOfCreditBody"), {
				label,
				avail: String(alternative.credits.avail)
			})) : null), alternative ? react.default.createElement("button", {
				key: "use",
				type: "button",
				className: "dcm-button dcm-small dcm-primary",
				"data-dsh-ui": "marvis-cloud-stranded-switch",
				disabled: props.busy,
				onClick: () => props.onSwitch(alternative.account.openid)
			}, pick(props.text, "cloudSwitchTo") + " " + label) : null);
		}
		//#endregion
		//#region src/client/panels/cloud-qr.tsx
		/**
		* The QR card for the console's sign-in section (v1.24.32: lifted out of `cloud.tsx`, which hit
		* the 500-line budget; it is also the only part of that panel that renders an image).
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* Renders the `data:` URL the server painted, so nothing here fetches anything; the paste box in
		* the panel stays as the fallback for a machine where a browser cannot be driven at all.
		*/
		function QrCard(props) {
			const text = props.text;
			const qr = props.qr;
			if (!qr) return null;
			if (qr.phase === "pending" && qr.qr) return react.default.createElement("div", {
				className: "dcm-qr",
				"data-dsh-ui": "marvis-qr"
			}, react.default.createElement("img", {
				key: "img",
				className: "dcm-qr-img",
				"data-dsh-ui": "marvis-qr-img",
				src: qr.qr,
				alt: pick(text, "cloudQrAlt"),
				width: 220,
				height: 220
			}), react.default.createElement("p", {
				key: "hint",
				className: "dcm-muted"
			}, pick(text, "cloudQrHint")), react.default.createElement("button", {
				key: "cancel",
				type: "button",
				"data-dsh-ui": "marvis-qr-cancel",
				onClick: props.onCancel
			}, pick(text, "cloudQrCancel")));
			if (qr.phase === "scanned") return react.default.createElement("p", {
				"data-dsh-ui": "marvis-qr-scanned",
				className: "dcm-muted"
			}, pick(text, "cloudQrScanned"));
			if (qr.phase === "failed" || qr.phase === "expired") return react.default.createElement("p", {
				"data-dsh-ui": "marvis-qr-failed",
				className: "dcm-muted"
			}, `${pick(text, qr.phase === "expired" ? "cloudQrExpired" : "cloudQrFailed")}${qr.reason ? ` (${qr.reason})` : ""}`);
			return null;
		}
		//#endregion
		//#region src/client/panels/cloud.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* The cloud account vault panel (v0.8).
		*
		* Three ways in, deliberately in this order: import what the desktop client is signed in as
		* (works today, needs the client closed), scan a QQ/WeChat code, or paste the callback URL
		* when the browser cannot come back to us. Nothing here holds a token in React state — the
		* routes only ever return the masked projection.
		*/
		function CloudPanel(props) {
			const text = props.text;
			const polled = isRecord(props.data) ? props.data : {};
			const polledState = readState(polled.cloudAccounts);
			const credits = readCredits(polled.cloudWallets);
			const benchPair = react.useState(null);
			const benchLoaded = benchPair[0];
			const setBench = benchPair[1];
			const bench = benchLoaded || readBench(polled.cloudPool);
			const statePair = react.useState(null);
			const state = statePair[0] || polledState;
			const setState = statePair[1];
			const busyPair = react.useState(false);
			const busy = busyPair[0];
			const setBusy = busyPair[1];
			const messagePair = react.useState("");
			const message = messagePair[0];
			const setMessage = messagePair[1];
			const pendingPair = react.useState(null);
			const pending = pendingPair[0];
			const setPending = pendingPair[1];
			const callbackPair = react.useState("");
			const callback = callbackPair[0] || "";
			const setCallback = callbackPair[1];
			const healthPair = react.useState({});
			const health = healthPair[0] || {};
			const setHealth = healthPair[1];
			const qrPair = react.useState(null);
			const qr = qrPair[0];
			const setQr = qrPair[1];
			const dialogPair = react.useState(null);
			const dialog = dialogPair[0];
			const setDialog = dialogPair[1];
			const draftLabelPair = react.useState("");
			const draftLabel = draftLabelPair[0];
			const setDraftLabel = draftLabelPair[1];
			const loadedPair = react.useState(false);
			const loaded = loadedPair[0];
			const setLoaded = loadedPair[1];
			const loadErrorPair = react.useState("");
			const loadError = loadErrorPair[0];
			const setLoadError = loadErrorPair[1];
			const activityPagePair = react.useState(null);
			const activityPage = activityPagePair[0];
			const setActivityPage = activityPagePair[1];
			const setActivityBusy = react.useState(false)[1];
			const refresh = react.useCallback(function() {
				fetchJson("/marvis/cloud-accounts").then((payload) => {
					const next = readState(payload);
					if (next) setState(next);
					setLoadError("");
				}).catch((err) => {
					setLoadError(describeError(err));
				}).finally(() => setLoaded(true));
				fetchJson(CLOUD_POOL_PATH).then((payload) => setBench(readBench(payload))).catch(() => setBench({}));
			}, []);
			react.useEffect(() => {
				refresh();
			}, [refresh]);
			const loadActivity = function(kind, offset, append) {
				if (!kind && offset === 0) {
					setActivityPage(null);
					return;
				}
				setActivityBusy(true);
				fetchJson(activityQuery(kind, offset, 20)).then((payload) => {
					const record = isRecord(payload) ? payload : {};
					const rows = Array.isArray(record.items) ? record.items : [];
					const previous = append && activityPage && activityPage.kind === kind ? activityPage.rows : [];
					setActivityPage({
						kind,
						rows: previous.concat(rows),
						next: activityNextOffset(payload)
					});
					setActivityBusy(false);
				}, (error) => {
					setActivityPage({
						kind,
						rows: [],
						next: null,
						error: describeError(error)
					});
					setActivityBusy(false);
				});
			};
			const pickKind = function(kind) {
				loadActivity(kind, 0, false);
			};
			const loadMore = function() {
				if (!activityPage || activityPage.next === null) return;
				loadActivity(activityPage.kind, activityPage.next, true);
			};
			const run = function(label, task) {
				setBusy(true);
				setMessage("");
				task().then((payload) => {
					const next = readState(payload);
					if (next) setState(next);
					const probed = readHealth$1(payload);
					if (Object.keys(probed).length > 0) setHealth(probed);
					setMessage(`${label} · ${text.actionOk}`);
				}).catch((err) => {
					setMessage(`${label} · ${text.actionFailed}: ${errorText(err)}`);
				}).finally(() => {
					setBusy(false);
				});
			};
			/**
			* Ask the server which logins are still alive, and let it renew the ones near the end of
			* their lease. Deliberately not on every render: it is one network call per account.
			*/
			const checkAll = function() {
				run(pick(text, "cloudCheck"), () => postJson("/marvis/cloud-check", {}));
			};
			const startLogin = function(type) {
				setBusy(true);
				setMessage("");
				setQr(null);
				setPending({
					state: "",
					type
				});
				postJson("/marvis/cloud-qr-start", { loginType: type }).then((payload) => {
					const session = readQrSession(payload);
					if (!session) throw new Error("no session");
					setQr(session);
					setMessage(session.phase === "failed" ? `${text.actionFailed}: ${session.reason}` : pick(text, "cloudQrOpened"));
					if (session.phase === "pending") pollQr(session.id);
				}).catch((err) => {
					setMessage(`${text.actionFailed}: ${errorText(err)}`);
				}).finally(() => {
					setBusy(false);
				});
			};
			/**
			* Follow the round until the phone approves. The callback itself never comes to the client:
			* once the session reports `scanned` the panel posts the session id and the server finishes
			* the exchange with the device guid the round was opened under.
			*/
			const pollQr = function(sessionId) {
				let tries = 0;
				const tick = function() {
					tries += 1;
					postJson("/marvis/cloud-qr-poll", { sessionId }).then((payload) => {
						const session = readQrSession(payload);
						if (!session) return;
						setQr(session);
						if (session.phase === "scanned") {
							finishQr(session.id);
							return;
						}
						if (session.phase === "pending" && tries < 400) {
							window.setTimeout(tick, 1e3);
							return;
						}
						if (session.phase !== "pending" && session.phase !== "done") setMessage(`${text.actionFailed}: ${session.reason || pick(text, "cloudQrExpired")}`);
					}).catch(() => {
						if (tries < 400) window.setTimeout(tick, 1500);
					});
				};
				window.setTimeout(tick, 1e3);
			};
			const finishQr = function(sessionId) {
				run(pick(text, "cloudLoginSubmit"), () => postJson("/marvis/cloud-login", { sessionId }));
				setQr(null);
			};
			const cancelQr = function() {
				const current = qr;
				setQr(null);
				if (!current) return;
				postJson("/marvis/cloud-qr-cancel", { sessionId: current.id }).catch(() => {});
			};
			const submitLogin = function() {
				const value = callback.trim();
				if (!value) return;
				run(pick(text, "cloudLoginSubmit"), () => postJson("/marvis/cloud-login", {
					callback: value,
					loginType: pending ? pending.type : "QC",
					state: pending ? pending.state : ""
				}));
				setCallback("");
			};
			const accounts = state ? state.accounts : [];
			const healthNote = Object.keys(health).length > 0 ? pick(text, "cloudCheckHint") : "";
			const currentLabel = function(list, none) {
				const active = list.find((item) => item.active);
				if (!active) return none;
				return active.label || active.tail || active.openid || none;
			};
			const rows = !loaded ? [react.createElement("p", {
				key: "loading",
				className: "dcm-loading",
				"data-dsh-ui": "marvis-cloud-loading"
			}, react.createElement("span", { className: "dcm-spinner" }), pick(text, "refreshing"))] : accounts.length === 0 ? [react.createElement(EmptyState, {
				key: "empty",
				ui: "marvis-cloud-empty",
				title: pick(text, "cloudEmptyTitle"),
				hint: pick(text, "cloudEmptyHint")
			})] : accounts.map((account) => accountLine(account, text, busy, health[account.openid], credits[account.openid], {
				onSelect: (openid) => run(pick(text, "cloudSetActive"), () => postJson("/marvis/cloud-select", { openid })),
				onRelogin: (item) => startLogin(item.loginType === "WX" ? "WX" : "QC"),
				onRename: (item) => {
					setDraftLabel(item.label);
					setDialog({
						kind: "rename",
						openid: item.openid,
						label: item.label,
						tail: item.tail
					});
				},
				onRemove: (item) => {
					setDialog({
						kind: "remove",
						openid: item.openid,
						label: item.label,
						tail: item.tail
					});
				}
			}, bench[account.openid]));
			/**
			* Both dialogs end here: the same run() wrapper, the same outline on failure, so a rejected
			* rename and a failed remove read the same way.
			*/
			const commitDialog = function() {
				if (!dialog) return;
				if (dialog.kind === "rename") {
					const next = draftLabel.trim();
					if (!next || next === dialog.label) {
						setDialog(null);
						return;
					}
					run(pick(text, "cloudRename"), () => postJson("/marvis/cloud-rename", {
						openid: dialog.openid,
						label: next
					}));
				} else run(pick(text, "cloudRemove"), () => postJson("/marvis/cloud-remove", { openid: dialog.openid }));
				setDialog(null);
			};
			const dialogNode = dialog ? react.createElement(Modal, {
				id: dialog.kind,
				title: pick(text, dialog.kind === "rename" ? "modalRenameTitle" : "modalRemoveTitle"),
				body: dialog.kind === "rename" ? null : formatText(pick(text, "modalRemoveBody"), {
					label: dialog.label,
					tail: dialog.tail
				}),
				field: dialog.kind === "rename" ? react.createElement("label", { className: "dcm-field" }, react.createElement("span", { className: "dcm-field-k" }, pick(text, "modalRenameLabel")), react.createElement("input", {
					value: draftLabel,
					"data-dsh-ui": "marvis-modal-input",
					onChange: (event) => setDraftLabel(event.target.value)
				})) : null,
				confirmLabel: pick(text, dialog.kind === "rename" ? "save" : "modalConfirm"),
				cancelLabel: pick(text, "modalCancel"),
				danger: dialog.kind === "remove",
				busy,
				onConfirm: commitDialog,
				onCancel: () => setDialog(null)
			}) : null;
			const list = accounts.length === 0 ? rows : [react.createElement("div", {
				key: "rows",
				className: "dcm-pool",
				"data-dsh-ui": "marvis-cloud-table"
			}, rows)];
			return react.createElement("div", {
				className: "dcm-tab-body",
				"data-tab": "cloud"
			}, react.createElement(Section, {
				title: pick(text, "cloudTitle"),
				ui: "cloud-accounts"
			}, react.createElement("p", {
				key: "current",
				className: "dcm-cloud-now",
				"data-dsh-ui": "marvis-cloud-now"
			}, react.createElement("span", {
				key: "k",
				className: "dcm-cloud-now-k"
			}, pick(text, "cloudNowUsing")), react.createElement("span", {
				key: "v",
				className: "dcm-cloud-now-v"
			}, currentLabel(accounts, pick(text, "cloudNowNone")))), react.createElement(StrandedBanner, {
				key: "stranded",
				text,
				accounts,
				credits,
				busy,
				onSwitch: (openid) => run(pick(text, "cloudSetActive"), () => postJson("/marvis/cloud-select", { openid }))
			}), loadError ? react.createElement(LoadError, {
				key: "load-error",
				message: formatText(pick(text, "loadFailed"), { message: loadError }),
				retryLabel: pick(text, "retry"),
				onRetry: refresh
			}) : null, react.createElement("p", {
				key: "hint",
				className: "dcm-muted"
			}, pick(text, "cloudHint")), react.createElement("p", { key: "check" }, react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				disabled: busy,
				onClick: checkAll,
				"data-dsh-ui": "marvis-cloud-check"
			}, pick(text, "cloudCheck")), " ", healthNote ? react.createElement("span", {
				key: "note",
				className: "dcm-muted"
			}, healthNote) : null), react.createElement(AutoSwitchPanel, {
				key: "switch",
				text,
				data: polled,
				usable: Math.max(0, accounts.filter((a) => !a.expired && !bench[a.openid]).length),
				benched: Object.keys(bench).length
			}), list), react.createElement(Section, {
				title: pick(text, "cloudAddTitle"),
				ui: "cloud-add"
			}, react.createElement("p", {
				key: "hint",
				className: "dcm-muted"
			}, pick(text, "cloudImportHint")), react.createElement("div", {
				key: "actions",
				className: "dcm-actions"
			}, react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				disabled: busy,
				onClick: () => run(pick(text, "cloudImport"), () => postJson("/marvis/cloud-import", {})),
				"data-dsh-ui": "marvis-cloud-import"
			}, pick(text, "cloudImport")), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				disabled: busy,
				onClick: () => startLogin("QC"),
				"data-dsh-ui": "marvis-cloud-login-qq"
			}, pick(text, "cloudLoginQq")), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				disabled: busy,
				onClick: () => startLogin("WX"),
				"data-dsh-ui": "marvis-cloud-login-wx"
			}, pick(text, "cloudLoginWx")))), react.createElement(Section, {
				title: pick(text, "cloudLoginTitle"),
				ui: "cloud-login"
			}, react.createElement("p", {
				key: "hint",
				className: "dcm-muted"
			}, pick(text, "cloudLoginHint")), react.createElement(QrCard, {
				text,
				qr,
				onCancel: cancelQr
			}), react.createElement("textarea", {
				key: "paste",
				value: callback,
				onChange: (event) => setCallback(event.target.value),
				placeholder: pick(text, "cloudLoginPaste"),
				rows: 3,
				style: { width: "100%" }
			}), react.createElement("div", {
				key: "submit",
				className: "dcm-actions"
			}, react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small dcm-primary",
				disabled: busy || !callback.trim(),
				onClick: submitLogin,
				"data-dsh-ui": "marvis-cloud-login-submit"
			}, pick(text, "cloudLoginSubmit")))), ActivitySection({
				text,
				activity: polled.activity,
				page: activityPage,
				onPick: pickKind,
				onMore: loadMore
			}), message ? react.createElement("p", {
				key: "msg",
				className: "dcm-muted"
			}, message) : null, dialogNode);
		}
		//#endregion
		//#region src/client/panels/context.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* The near-window reminder (v1.24.36) — the one settings field with a real operator decision
		* behind it, so it gets its own tab rather than a line in the diagnostics dump.
		*
		* The page is deliberately a single number plus presets: 0 disables, 0.85 is the default, and
		* the reminder can only arrive while the conversation can still send a request. The small print
		* says that out loud, because a user who only learns about compression after
		* `CONTEXT_WINDOW_EXCEEDED` cannot act on it: that turn never reaches the model.
		*
		* Saved through `/marvis/context-warn`, which writes DSH's settings service. The panel keeps
		* edits local until 保存, matching the pool-policy card next door.
		*/
		function savedRescue(data) {
			const payload = isRecord(data) ? data : {};
			return (isRecord(payload.summary) ? payload.summary : {}).contextRescue !== false;
		}
		const PRESETS = [
			0,
			.7,
			.8,
			.85,
			.9,
			.95
		];
		function savedRatio(data) {
			const payload = isRecord(data) ? data : {};
			const value = (isRecord(payload.summary) ? payload.summary : {}).contextWarnRatio;
			return typeof value === "number" && Number.isFinite(value) ? value : .85;
		}
		function ContextPanel(props) {
			const text = props.text;
			const initialSaved = savedRatio(props.data);
			const savedPair = react.useState(initialSaved);
			const saved = savedPair[0];
			const setSaved = savedPair[1];
			react.useEffect(function() {
				setSaved(initialSaved);
			}, [initialSaved]);
			const draftPair = react.useState(null);
			const draft = draftPair[0] ?? String(saved);
			const setDraft = draftPair[1];
			const busyPair = react.useState(false);
			const busy = busyPair[0];
			const setBusy = busyPair[1];
			const statusPair = react.useState(null);
			const status = statusPair[0];
			const setStatus = statusPair[1];
			const save = function() {
				const trimmed = draft.trim();
				const value = trimmed === "" ? NaN : Number(trimmed);
				if (!Number.isFinite(value) || value < 0 || value > .99) {
					setStatus({
						ok: false,
						text: text.contextInvalid || "Enter a number between 0 and 0.99."
					});
					return;
				}
				setBusy(true);
				setStatus(null);
				postJson(ACTION_CONTEXT_WARN, { contextWarnRatio: value }).then(function(response) {
					if (!(isRecord(response) && Boolean(response.ok))) {
						setStatus({
							ok: false,
							text: text.contextSaveFailed || "Save failed."
						});
						return;
					}
					const next = isRecord(response) && typeof response.contextWarnRatio === "number" ? response.contextWarnRatio : value;
					setSaved(next);
					setDraft(String(next));
					setStatus({
						ok: true,
						text: text.contextSaved || "Saved."
					});
				}).catch(function(error) {
					setStatus({
						ok: false,
						text: describeError(error)
					});
				}).then(function() {
					setBusy(false);
				});
			};
			const initialRescue = savedRescue(props.data);
			const rescuePair = react.useState(initialRescue);
			const rescue = rescuePair[0];
			const setRescue = rescuePair[1];
			react.useEffect(function() {
				setRescue(initialRescue);
			}, [initialRescue]);
			const rescueBusyPair = react.useState(false);
			const rescueBusy = rescueBusyPair[0];
			const setRescueBusy = rescueBusyPair[1];
			const rescueStatusPair = react.useState(null);
			const rescueStatus = rescueStatusPair[0];
			const setRescueStatus = rescueStatusPair[1];
			const saveRescue = function(next) {
				setRescueBusy(true);
				setRescueStatus(null);
				postJson(ACTION_CONTEXT_RESCUE, { contextRescue: next }).then(function(response) {
					if (!(isRecord(response) && Boolean(response.ok))) {
						setRescueStatus({
							ok: false,
							text: text.contextSaveFailed || "Save failed."
						});
						return;
					}
					const savedNext = isRecord(response) && typeof response.contextRescue === "boolean" ? response.contextRescue : next;
					setRescue(savedNext);
					setRescueStatus({
						ok: true,
						text: text.contextSaved || "Saved."
					});
				}).catch(function(error) {
					setRescueStatus({
						ok: false,
						text: describeError(error)
					});
				}).then(function() {
					setRescueBusy(false);
				});
			};
			const presetButtons = PRESETS.map(function(value) {
				return react.createElement("button", {
					key: String(value),
					type: "button",
					className: "dcm-button dcm-small",
					"data-dsh-ui": "marvis-context-preset-" + String(value).replace(".", "-"),
					onClick: function() {
						setDraft(String(value));
					}
				}, value === 0 ? text.contextOff || "Off" : String(value));
			});
			return react.createElement("div", {
				className: "dcm-context-panel",
				"data-dsh-ui": "marvis-context-panel"
			}, react.createElement(Section, {
				ui: "marvis-context-section",
				title: text.contextTitle || "Context reminder"
			}, react.createElement("p", { className: "dcm-muted" }, text.contextIntro || ""), react.createElement("label", { className: "dcm-field" }, react.createElement("span", { className: "dcm-field-k" }, text.contextRatioLabel || "Warn at"), react.createElement("input", {
				type: "number",
				min: 0,
				max: .99,
				step: .01,
				value: draft,
				disabled: busy,
				"data-dsh-ui": "marvis-context-ratio",
				onChange: function(event) {
					setDraft(event.target.value);
				}
			})), react.createElement("div", {
				className: "dcm-context-presets",
				"data-dsh-ui": "marvis-context-presets"
			}, presetButtons), react.createElement("div", { className: "dcm-context-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				disabled: busy,
				onClick: save,
				"data-dsh-ui": "marvis-context-save"
			}, busy ? text.saving || "Saving…" : text.contextSave || "Save"), react.createElement("span", {
				className: "dcm-caption dcm-muted",
				"data-dsh-ui": "marvis-context-saved-value"
			}, (text.contextCurrent || "Current") + ": " + String(saved)))), status ? react.createElement("p", {
				className: "dcm-muted",
				role: "status",
				"data-dsh-ui": "marvis-context-status",
				"data-ok": status.ok ? "1" : "0"
			}, status.text) : null, react.createElement(Section, {
				ui: "marvis-rescue-section",
				title: text.rescueTitle || "Overflow auto-fold"
			}, react.createElement("p", { className: "dcm-muted" }, text.rescueIntro || ""), react.createElement("div", { className: "dcm-context-actions" }, react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				disabled: rescueBusy,
				"data-dsh-ui": "marvis-rescue-toggle",
				"data-on": rescue ? "1" : "0",
				onClick: function() {
					saveRescue(!rescue);
				}
			}, rescueBusy ? text.saving || "Saving…" : rescue ? text.rescueOn || "On — click to turn off" : text.rescueOff || "Off — click to turn on"), react.createElement("span", {
				className: "dcm-caption dcm-muted",
				"data-dsh-ui": "marvis-rescue-saved-value"
			}, (text.contextCurrent || "Current") + ": " + (rescue ? text.rescueStateOn || "on" : text.rescueStateOff || "off"))), rescueStatus ? react.createElement("p", {
				className: "dcm-muted",
				role: "status",
				"data-dsh-ui": "marvis-rescue-status",
				"data-ok": rescueStatus.ok ? "1" : "0"
			}, rescueStatus.text) : null, react.createElement("p", { className: "dcm-muted" }, text.rescueNoteHow || ""), react.createElement("p", { className: "dcm-muted" }, text.rescueNoteHost || ""), react.createElement("p", { className: "dcm-muted" }, text.rescueNoteNoTrim || "")), react.createElement(Section, {
				ui: "marvis-context-help",
				title: text.contextHelpTitle || "How it behaves"
			}, react.createElement("p", { className: "dcm-muted" }, text.contextNoteDefault || ""), react.createElement("p", { className: "dcm-muted" }, text.contextNoteOff || ""), react.createElement("p", { className: "dcm-muted" }, text.contextNoteOnce || ""), react.createElement("p", { className: "dcm-muted" }, text.contextNoteBeforeWall || ""), react.createElement("p", { className: "dcm-muted" }, text.contextNoteNoTrim || ""), react.createElement("p", { className: "dcm-muted" }, text.contextNoteRecovery || "")));
		}
		//#endregion
		//#region src/client/shell.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/** Number of parallel reads `readAll()` makes; only used for the "N of M" sentence. */
		const DATA_READ_COUNT = 9;
		/**
		* Which colour the status dot gets, from the connection state the summary reports.
		*
		* Three outcomes, not two: a missing token and an unanswered poll are "idle" (nothing is wrong,
		* we just do not know yet), and only a real failure turns the dot red. Rendering 'no-token' as
		* an outage made a fresh install look broken.
		*
		* v1.13: an unreachable local gateway drops to idle when the cloud vault still has a live
		* login, because in that case the operator can work -- it is the local probe that cannot.
		*/
		function connectionState(summary) {
			const state = isRecord(summary) && isRecord(summary.connection) && typeof summary.connection.state === "string" ? summary.connection.state : "unknown";
			const cloudOnly = (state === "unreachable" || state === "auth") && cloudUsable(summary) > 0;
			return {
				state,
				className: state === "ready" ? "dcm-conn-ok" : state === "no-token" || state === "unknown" || cloudOnly ? "dcm-conn-idle" : "dcm-conn-bad"
			};
		}
		/**
		* v1.15: four tabs, all cloud. The local gateway's accounts and capability panels still exist
		* as modules (and still have their tests), but no tab reaches them -- a tab nobody can use is
		* worse than a tab that is not there, and this console is the cloud one now.
		*/
		const TABS = [
			{
				id: "overview",
				key: "tabOverview"
			},
			{
				id: "models",
				key: "tabModels"
			},
			{
				id: "cloud",
				key: "tabCloud"
			},
			{
				id: "context",
				key: "tabContext"
			},
			{
				id: "diagnostics",
				key: "tabDiagnostics"
			}
		];
		function SettingsPage(_props) {
			const view = useMarvisData();
			const text = copy();
			const tabPair = react.useState("overview");
			const tab = tabPair[0];
			const setTab = tabPair[1];
			const busyPair = react.useState(false);
			const busy = busyPair[0];
			const setBusy = busyPair[1];
			const resultPair = react.useState(null);
			const result = resultPair[0];
			const setResult = resultPair[1];
			const runAction = function(kind, ref, payload) {
				setBusy(true);
				setResult(null);
				postJson(kind === "use" ? ACTION_USE : kind === "remove" ? ACTION_REMOVE : kind === "test" ? ACTION_TEST : kind === "batch" ? ACTION_BATCH : kind === "export" ? ACTION_EXPORT : kind === "import" ? ACTION_IMPORT : kind === "redetect" ? ACTION_REDETECT : kind === "pool" ? ACTION_POOL : ACTION_REFRESH, payload && typeof payload === "object" ? payload : {
					ref,
					force: kind === "remove"
				}).then(function(response) {
					const p = isRecord(response) ? response : null;
					const ok = Boolean(p && p.ok);
					let line;
					if (kind === "batch" && p && typeof p.passed === "number") line = formatText(text.batchResult, {
						passed: p.passed,
						tested: p.tested
					});
					else if (kind === "import" && p && typeof p.added === "number") line = formatText(text.importResult, {
						added: p.added,
						skipped: p.skipped,
						failed: (p.failed || []).length
					});
					else if (kind === "export" && p && p.payload) line = formatText(text.exportDone, { n: (p.payload.accounts || []).length });
					else if (kind === "pool") {
						line = ok ? text.poolPolicySaved : text.actionFailed;
						if (p && p.policy) line += " · autoSwitch=" + String(p.policy.autoSwitch);
					} else if (kind === "redetect") line = formatText(text.redetectResult, { reason: p && p.reason || "" });
					else {
						line = ok ? text.actionOk : text.actionFailed;
						if (p && p.message) line += " · " + p.message;
						if (p && p.error && !ok) line += " (" + p.error + ")";
						line = formatText(line, { action: kind });
					}
					if (kind === "export" && p && p.payload) try {
						const blob = new Blob([JSON.stringify(p.payload, null, 2)], { type: "application/json" });
						const url = URL.createObjectURL(blob);
						const link = document.createElement("a");
						link.href = url;
						link.download = "marvis-accounts-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".json";
						document.body.appendChild(link);
						link.click();
						document.body.removeChild(link);
						setTimeout(function() {
							URL.revokeObjectURL(url);
						}, 1e3);
					} catch (_error) {}
					setResult({
						ok: ok || kind === "batch" || kind === "redetect",
						text: line
					});
				}).catch(function(error) {
					const message = describeError(error);
					if (kind === "pool") setResult({
						ok: false,
						text: formatText(text.saveFailed || "{message}", { message })
					});
					else setResult({
						ok: false,
						text: formatText(text.actionFailed, { action: kind }) + " · " + message
					});
				}).then(function() {
					setBusy(false);
					view.refresh();
				});
			};
			const tabs = TABS.map(function(entry) {
				return {
					id: entry.id,
					label: text[entry.key]
				};
			});
			let panel = null;
			const data = view.data || {};
			const partialFailures = readFailures(data);
			if (tab === "overview") panel = react.createElement(OverviewTab, {
				text,
				data
			});
			else if (tab === "accounts") panel = react.createElement(AccountsTab, {
				text,
				data,
				busy,
				result,
				onAction: runAction,
				onDismissResult: () => setResult(null)
			});
			else if (tab === "models") panel = react.createElement(ModelsTab, {
				text,
				data
			});
			else if (tab === "capabilities") panel = react.createElement(CapabilitiesTab, {
				text,
				data,
				busy,
				result,
				onAction: runAction,
				onDismissResult: () => setResult(null)
			});
			else if (tab === "cloud") panel = react.createElement(CloudPanel, {
				text,
				data
			});
			else if (tab === "context") panel = react.createElement(ContextPanel, {
				text,
				data
			});
			else panel = react.createElement(DiagnosticsTab, {
				text,
				data
			});
			const body = react.createElement(PanelBoundary, {
				key: tab,
				crashed: text.panelCrashed || ""
			}, panel);
			const summaryData = view.data || {};
			const connection = connectionState(summaryData.summary);
			return react.createElement("div", {
				className: "dcm-settings",
				"data-dsh-ui": "marvis-settings",
				"data-tab": tab
			}, react.createElement("header", {
				className: "dcm-head",
				"data-dsh-ui": "marvis-head"
			}, react.createElement("span", {
				className: "dcm-head-mark",
				"aria-hidden": "true"
			}, "M"), react.createElement("div", { className: "dcm-head-text" }, react.createElement("h2", { className: "dcm-head-title" }, text.title), react.createElement("p", { className: "dcm-head-desc" }, text.subtitle)), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small dcm-head-refresh",
				onClick: view.refresh,
				"data-dsh-ui": "marvis-refresh"
			}, view.loading ? text.refreshing : text.refresh)), react.createElement("div", { className: "dcm-statusline" }, react.createElement("span", {
				className: "dcm-connection " + connection.className,
				"data-dsh-ui": "marvis-connection",
				"data-state": connection.state
			}, text.connection + ": " + connectionText(summaryData.summary, text))), react.createElement(TabBar, {
				tabs,
				active: tab,
				onSelect: setTab
			}), view.loading && !view.data ? react.createElement("p", {
				className: "dcm-loading",
				"data-dsh-ui": "marvis-loading"
			}, react.createElement("span", { className: "dcm-spinner" }), text.refreshing) : null, partialFailures.length > 0 && !view.error ? react.createElement(PartialLoad, {
				message: formatText(text.partialLoad, {
					count: partialFailures.length,
					total: DATA_READ_COUNT
				}),
				rows: partialFailures.map((item) => ({
					key: item.key,
					message: item.message
				})),
				detailLabel: text.partialLoadDetail || "",
				retryLabel: text.retry || text.refresh,
				onRetry: view.refresh
			}) : null, view.error && !view.loading ? react.createElement(LoadError, {
				message: formatText(text.loadFailed, { message: view.error }),
				retryLabel: text.retry || text.refresh,
				onRetry: view.refresh
			}) : null, body);
		}
		//#endregion
		//#region src/client/composer.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		/**
		* Composer-side surfaces, shaped after what dsh-connect-workbuddy proved out:
		*
		* - `MailboxPanel` is the popover behind the capsule: a table of cloud accounts with a
		*   switch per row, the health the server last reported, and when that report was taken.
		* - `ComposerDock` is the ambient line under the composer card
		*   (`conversation.composer.dock`, a list slot). It reads the vault and shows how many
		*   accounts answered on the last check.
		*
		* Both read `/marvis/cloud-accounts` themselves: the poller's summary describes the local
		* gateway pool, which is a different list from the cloud vault. Every number shown here
		* came out of a request; nothing is inferred from the selection alone.
		*/
		function str(value) {
			return value === void 0 || value === null ? "" : String(value);
		}
		function num(value) {
			const parsed = typeof value === "number" ? value : Number(value);
			return Number.isFinite(parsed) ? parsed : 0;
		}
		/** Only `payload.accounts` is trusted — the same projection rule the cloud panel uses. */
		function readAccounts(payload) {
			if (!isRecord(payload)) return [];
			const raw = payload.accounts;
			if (!Array.isArray(raw)) return [];
			const out = [];
			for (const item of raw) {
				if (!isRecord(item)) continue;
				out.push({
					openid: str(item.openid),
					label: str(item.label),
					tail: str(item.tail),
					loginType: str(item.loginType),
					expiresAt: num(item.expiresAt),
					savedAt: num(item.savedAt),
					expired: item.expired === true,
					hasRefresh: item.hasRefresh === true,
					active: item.active === true
				});
			}
			return out;
		}
		/** `payload.checked[]` from POST /marvis/cloud-check, keyed by openid. */
		function readHealth(payload) {
			const out = {};
			if (!isRecord(payload)) return out;
			const raw = payload.checked;
			if (!Array.isArray(raw)) return out;
			for (const item of raw) {
				if (!isRecord(item)) continue;
				const openid = str(item.openid);
				if (!openid) continue;
				out[openid] = {
					state: str(item.state),
					reason: str(item.reason)
				};
			}
			return out;
		}
		function pad2(value) {
			return value < 10 ? "0" + value : String(value);
		}
		/** `2026-11-28 14:30` in local time, or an em dash when the vault has no date. */
		function dateText(unixSeconds) {
			if (!unixSeconds || !Number.isFinite(unixSeconds)) return "—";
			const at = /* @__PURE__ */ new Date(unixSeconds * 1e3);
			if (Number.isNaN(at.getTime())) return "—";
			return at.getFullYear() + "-" + pad2(at.getMonth() + 1) + "-" + pad2(at.getDate()) + " " + pad2(at.getHours()) + ":" + pad2(at.getMinutes());
		}
		/** `14:30` — the "last checked" clock the panel footer prints. */
		function clockText(atMs) {
			if (!atMs || !Number.isFinite(atMs)) return "—";
			const at = new Date(atMs);
			if (Number.isNaN(at.getTime())) return "—";
			return pad2(at.getHours()) + ":" + pad2(at.getMinutes());
		}
		/** `1 可用 · 1 需重新登录` — silence until a check produced a verdict. */
		function healthLine(accounts, health, text) {
			const total = accounts.length;
			if (!total) return text.dockEmpty || "no accounts";
			let alive = 0;
			let dead = 0;
			for (const account of accounts) {
				const verdict = health[account.openid];
				const state = verdict ? verdict.state : "";
				if (state === "live" || state === "renewed") alive += 1;
				else if (state === "expired" || state === "unknown") dead += 1;
			}
			if (!alive && !dead) return String(total) + " " + (text.dockAccounts || "accounts");
			const parts = [String(alive) + " " + (text.dockAlive || "usable")];
			if (dead) parts.push(String(dead) + " " + (text.dockDead || "need sign-in"));
			return parts.join(" · ");
		}
		/** Row badge: the server verdict wins over the vault's own expiry arithmetic. */
		function badgeText(account, health, text) {
			if (health) {
				if (health.state === "live" || health.state === "renewed") return text.dockAlive || "usable";
				if (health.state === "expired" || health.state === "unknown") return (text.dockDead || "needs sign-in") + (health.reason ? " (" + health.reason + ")" : "");
			}
			if (account.active) return text.cloudActive || "active";
			if (account.expired) return text.cloudExpired || "expired";
			return text.dockUnchecked || "not checked";
		}
		/**
		* Module-level cache of the last vault read. `ModelLabel` lives in the composer bar and is
		* re-rendered by the host on every menu open, long after the panel unmounted, so the tail
		* of the active account has to outlive any one component's state.
		*/
		let lastAccounts = [];
		const vaultListeners = [];
		function publishAccounts(next) {
			lastAccounts = next;
			for (const listener of vaultListeners) try {
				listener();
			} catch (_error) {}
		}
		/** `E617`, or `''` while no account is known — never a made-up placeholder. */
		function activeAccountTail() {
			for (const account of lastAccounts) if (account.active) return account.tail || "";
			return "";
		}
		/**
		* One reader for both surfaces. `check` is the only call that asks the server about each
		* account, so the dock never turns a plain vault read into a network probe.
		*/
		function useCloudVault() {
			const accountsPair = react.useState([]);
			const healthPair = react.useState({});
			const clockPair = react.useState(0);
			const errorPair = react.useState("");
			const loadingPair = react.useState(false);
			const accounts = accountsPair[0] || [];
			const health = healthPair[0] || {};
			const lastAt = clockPair[0] || 0;
			const error = errorPair[0] || "";
			const loading = loadingPair[0] === true;
			const setAccounts = accountsPair[1];
			const setHealth = healthPair[1];
			const setClock = clockPair[1];
			const setError = errorPair[1];
			const setLoading = loadingPair[1];
			const reload = react.useCallback(function() {
				fetchJson("/marvis/cloud-accounts").then(function(payload) {
					const next = readAccounts(payload);
					publishAccounts(next);
					setAccounts(next);
					setClock(Date.now());
					setError("");
				}).catch(function(err) {
					setError(err instanceof Error ? err.message : String(err));
				});
			}, []);
			react.useEffect(function() {
				reload();
			}, [reload]);
			function post(path, body) {
				setLoading(true);
				postJson(path, body).then(function(payload) {
					const next = readAccounts(payload);
					publishAccounts(next);
					setAccounts(next);
					const probed = readHealth(payload);
					if (Object.keys(probed).length) setHealth(probed);
					setClock(Date.now());
					setError("");
				}).catch(function(err) {
					setError(err instanceof Error ? err.message : String(err));
				}).then(function() {
					setLoading(false);
				});
			}
			return {
				accounts,
				health,
				lastAt,
				error,
				loading,
				reload,
				check: function() {
					post("/marvis/cloud-check", {});
				},
				select: function(openid) {
					post("/marvis/cloud-select", { openid });
				}
			};
		}
		/**
		* The account table itself, without the floating panel chrome. `PillPanel` appends this
		* under the wallet rows; `MailboxPanel` wraps it in a `dcm-panel`. One implementation so
		* the two surfaces cannot drift.
		*/
		function MailboxBody(props) {
			const text = props.text;
			const vault = useCloudVault();
			const rows = vault.accounts.map(function(account) {
				const key = account.tail || account.openid || "x";
				return react.createElement("tr", {
					key: account.openid || key,
					className: account.active ? "dcm-mail-row-on" : void 0,
					"data-dsh-ui": "marvis-mail-row-" + key
				}, react.createElement("th", { scope: "row" }, react.createElement("button", {
					type: "button",
					className: "dcm-mail-switch",
					"data-dsh-ui": "marvis-mail-switch-" + key,
					disabled: vault.loading || account.active,
					title: account.active ? text.dockCurrent || "in use" : text.cloudSetActive || "switch",
					onClick: function() {
						vault.select(account.openid);
					}
				}, account.label || key), account.active ? react.createElement("span", { className: "dcm-mail-mark" }, text.dockCurrent || "in use") : null), react.createElement("td", { className: "dcm-mail-state" }, badgeText(account, vault.health[account.openid], text)), react.createElement("td", { className: "dcm-mail-num" }, dateText(account.expiresAt)));
			});
			const table = rows.length ? react.createElement("table", { className: "dcm-mail-table" }, react.createElement("thead", null, react.createElement("tr", null, react.createElement("th", { scope: "col" }, text.dockAccount || "account"), react.createElement("th", { scope: "col" }, text.dockState || "state"), react.createElement("th", { scope: "col" }, text.cloudValidUntil || "expires"))), react.createElement("tbody", null, rows)) : react.createElement("p", {
				className: "dcm-muted",
				"data-dsh-ui": "marvis-mail-empty"
			}, text.dockEmpty || "no accounts");
			return react.createElement("div", {
				className: "dcm-mail-body",
				"data-dsh-ui": "marvis-mail"
			}, react.createElement("div", { className: "dcm-mail-head" }, react.createElement("span", null, text.dockTitle || "Marvis cloud"), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				"data-dsh-ui": "marvis-mail-check",
				disabled: vault.loading,
				onClick: vault.check
			}, vault.loading ? text.refreshing : text.cloudCheck || "check")), vault.error ? react.createElement("p", {
				className: "dcm-result dcm-result-bad",
				role: "status",
				"data-dsh-ui": "marvis-mail-error"
			}, vault.error) : null, table, react.createElement("div", {
				className: "dcm-mail-foot",
				"data-dsh-ui": "marvis-mail-foot"
			}, (text.dockLastRefresh || "last checked") + " " + clockText(vault.lastAt)));
		}
		/** The account table behind the capsule. */
		function MailboxPanel(props) {
			return react.createElement("div", {
				className: "dcm-panel dcm-mail",
				"data-dsh-ui": "marvis-mail-panel",
				role: "dialog",
				style: props.anchor ? {
					top: props.anchor.top + "px",
					right: props.anchor.right + "px"
				} : void 0
			}, react.createElement(MailboxBody, { text: props.text }));
		}
		/**
		* The cloud accounts entry inside the model picker's root menu.
		*
		* The host's own picker lists providers and models; it has no notion of which account pays
		* for the call. This entry puts that choice next to the model choice, with the same table
		* the capsule shows, so switching accounts does not require opening the settings page.
		* It renders nothing unless the conversation is on a Marvis provider.
		*/
		function ModelMenuAccounts(_props) {
			const vault = useCloudVault();
			const text = copy();
			const shownPair = react.useState(shouldShowPill());
			const visible = shownPair[0] === true;
			const setVisible = shownPair[1];
			react.useEffect(function() {
				setVisible(shouldShowPill());
				return subscribeSelection(function() {
					setVisible(shouldShowPill());
				});
			}, []);
			if (!visible) return null;
			if (!vault.accounts.length) return null;
			const rows = vault.accounts.map(function(account) {
				const key = account.tail || account.openid || "x";
				return react.createElement("div", {
					key: account.openid || key,
					className: "dcm-opt-row",
					"data-dsh-ui": "marvis-opt-row-" + key
				}, react.createElement("button", {
					type: "button",
					className: "dcm-mail-switch",
					"data-dsh-ui": "marvis-opt-switch-" + key,
					disabled: vault.loading || account.active,
					onClick: function() {
						vault.select(account.openid);
					}
				}, account.label || key), account.active ? react.createElement("span", { className: "dcm-mail-mark" }, text.dockCurrent || "in use") : null, react.createElement("span", { className: "dcm-opt-state" }, badgeText(account, vault.health[account.openid], text)));
			});
			return react.createElement("div", {
				className: "dcm-opt",
				"data-dsh-ui": "marvis-opt"
			}, react.createElement("div", { className: "dcm-opt-head" }, react.createElement("span", { "data-dsh-ui": "marvis-opt-title" }, text.dockTitle || "Cloud accounts"), react.createElement("button", {
				type: "button",
				className: "dcm-button dcm-small",
				"data-dsh-ui": "marvis-opt-check",
				disabled: vault.loading,
				onClick: vault.check
			}, vault.loading ? text.refreshing : text.cloudCheck || "check")), rows, vault.error ? react.createElement("p", {
				className: "dcm-result dcm-result-bad",
				role: "status",
				"data-dsh-ui": "marvis-opt-error"
			}, vault.error) : null);
		}
		/**
		* Ambient reading under the composer. Visibility follows the same rule as the capsule:
		* the conversation is on a Marvis provider. It returns a plain string when there is
		* nothing measured yet, so an unchecked vault never prints a fake zero.
		*/
		function ComposerDock(_props) {
			const vault = useCloudVault();
			const text = copy();
			const shownPair = react.useState(shouldShowPill());
			const visible = shownPair[0] === true;
			const setVisible = shownPair[1];
			react.useEffect(function() {
				setVisible(shouldShowPill());
				return subscribeSelection(function() {
					setVisible(shouldShowPill());
				});
			}, []);
			if (!visible) return null;
			if (!vault.accounts.length) return null;
			const line = healthLine(vault.accounts, vault.health, text);
			return react.createElement("span", {
				className: "dcm-dock",
				"data-dsh-ui": "marvis-dock"
			}, react.createElement("span", { className: "dcm-dock-k" }, "Marvis"), react.createElement("span", { className: "dcm-dock-sep" }, "·"), react.createElement("span", {
				className: "dcm-dock-v",
				"data-dsh-ui": "marvis-dock-accounts"
			}, line));
		}
		//#endregion
		//#region src/client/capsule.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		var ReactDOM = null;
		try {
			ReactDOM = require("react-dom") || null;
		} catch {
			ReactDOM = null;
		}
		function pillText(wallet, locale) {
			return "MB · " + (wallet && wallet.avail !== void 0 && wallet.avail !== null ? formatFull(wallet.avail, locale) : "—");
		}
		function pillTitle(wallet, locale, text) {
			return formatText(text && text.pillTooltip || "Marvis quota: {avail} / {total} ({pct})", {
				avail: wallet ? formatFull(wallet.avail, locale) : "—",
				total: wallet ? formatFull(wallet.total, locale) : "—",
				pct: wallet && typeof wallet.remainingPct === "number" && Number.isFinite(wallet.remainingPct) ? wallet.remainingPct.toFixed(1) + "%" : "—"
			});
		}
		function Pill(_props) {
			var text = copy();
			var shown = react.useState(shouldShowPill());
			var visible = shown[0];
			var setVisible = shown[1];
			react.useEffect(function() {
				setVisible(shouldShowPill());
				return subscribeSelection(function() {
					setVisible(shouldShowPill());
				});
			}, []);
			var view = useMarvisData();
			var openPair = react.useState(false);
			var open = openPair[0];
			var setOpen = openPair[1];
			var anchorPair = react.useState(null);
			var setAnchor = anchorPair[1];
			var summary = view.data && view.data.summary ? view.data.summary : null;
			var wallet = summary && summary.wallet ? summary.wallet : null;
			if (!visible) return null;
			if (!wallet) return null;
			var locale = hostLocale || "en";
			return react.createElement("span", { className: "dcm-pill-wrap" }, react.createElement("button", {
				type: "button",
				className: "dcm-pill",
				"data-dsh-ui": "marvis-pill",
				title: pillTitle(wallet, locale, text),
				onClick: function(event) {
					var rect = event && event.currentTarget && event.currentTarget.getBoundingClientRect ? event.currentTarget.getBoundingClientRect() : null;
					setAnchor(rect ? {
						top: rect.bottom + 6,
						right: Math.max(8, window.innerWidth - rect.right)
					} : null);
					setOpen(!open);
				}
			}, pillText(wallet, locale)), open ? PillPanel({
				summary,
				text,
				locale,
				anchor: anchorPair[0],
				close: function() {
					setOpen(false);
				}
			}) : null);
		}
		function PillPanel(props) {
			var summary = props.summary || {};
			var wallet = summary.wallet || {};
			var budget = summary.budget || {};
			var limit = summary.limiter || {};
			var selection = summary.selection || {};
			var share = typeof wallet.remainingPct === "number" && Number.isFinite(wallet.remainingPct) ? wallet.remainingPct.toFixed(1) + "%" : "—";
			var rows = [
				[props.text.balance, formatFull(wallet.avail, props.locale) + " / " + formatFull(wallet.total, props.locale)],
				[props.text.pillPercent, share],
				[props.text.today, formatFull(budget.usedTokens, props.locale) + " / " + formatFull(budget.dailyTokens, props.locale)],
				[props.text.daysLeft, formatDays(wallet.estimatedDaysLeft, props.text)],
				[props.text.accounts, String((summary.accounts || []).length)],
				[props.text.limiter, limit.active === true ? props.text.limiterActive : props.text.limiterIdle],
				[props.text.model, selection.model ? String(selection.model) : "—"]
			];
			var panel = react.createElement("div", {
				className: "dcm-panel",
				"data-dsh-ui": "marvis-panel",
				style: props.anchor ? {
					top: props.anchor.top + "px",
					right: props.anchor.right + "px"
				} : void 0
			}, react.createElement("div", { className: "dcm-panel-head" }, props.text.title), rows.map(function(row) {
				return react.createElement("div", {
					className: "dcm-panel-row",
					key: row[0]
				}, react.createElement("span", { className: "dcm-muted" }, row[0]), react.createElement("span", null, row[1]));
			}), react.createElement(MailboxBody, { text: props.text }));
			if (typeof document === "undefined" || !document.body) return panel;
			if (ReactDOM && ReactDOM.createPortal) return ReactDOM.createPortal(panel, document.body);
			return panel;
		}
		function ModelLabel(props) {
			recordModelSelection(props);
			var owner = isMarvisProvider(providerIdOf(props));
			var text = labelText(props);
			if (!owner) {
				var badge = modelBadgeText(props);
				if (!badge) return react.createElement(react.Fragment, null, text);
				return react.createElement("span", {
					className: "dcm-model-label",
					"data-dsh-ui": "marvis-model-label"
				}, text, " ", react.createElement("span", { className: "dcm-model-badge" }, badge));
			}
			var tail = props && props.placement === "trigger" ? activeAccountTail() : "";
			if (!tail) return react.createElement("span", {
				className: "dcm-model-label",
				"data-dsh-ui": "marvis-model-label",
				title: modelLabelTitle(props) || void 0
			}, text);
			return react.createElement("span", {
				className: "dcm-model-label",
				"data-dsh-ui": "marvis-model-label",
				title: modelLabelTitle(props) || void 0
			}, text, react.createElement("span", {
				className: "dcm-model-tail",
				"data-dsh-ui": "marvis-model-tail"
			}, " · " + tail));
		}
		/**
		* The settings nav glyph.
		*
		* The host paints this inside a 16px cell and passes `{size, active}`; a plain stroke glyph in
		* `currentColor` is indistinguishable from the host's own fallback, which is exactly why the row
		* looked iconless next to Trae/Qoder's coloured marks. This is the package icon
		* (`icons/dsh-connect-marvis.svg`) redrawn at 16 units: the same rounded blue tile and the same
		* white shoulder, so the nav row and the plugin list agree on what this plugin looks like.
		*
		* The gradient carries a `dcm-` prefix: SVG ids are document-global, and a second mount of this
		* slot (two settings panels, or a dev reload that leaves the old node behind) would otherwise
		* resolve `url(#marvis-tile)` to whichever element happened to come first.
		*/
		function SectionIcon(props) {
			const size = typeof props?.size === "number" && props.size > 0 ? props.size : 16;
			return react.createElement("svg", {
				viewBox: "0 0 128 128",
				width: size,
				height: size,
				"aria-hidden": "true",
				"data-dsh-ui": "marvis-icon",
				style: {
					flexShrink: 0,
					opacity: props?.active === false ? .75 : 1
				}
			}, react.createElement("defs", null, react.createElement("linearGradient", {
				id: "dcm-marvis-tile",
				x1: "0",
				y1: "0",
				x2: "1",
				y2: "1"
			}, react.createElement("stop", {
				offset: "0",
				stopColor: "#1D4ED8"
			}), react.createElement("stop", {
				offset: "1",
				stopColor: "#0EA5E9"
			}))), react.createElement("rect", {
				x: "0",
				y: "0",
				width: "128",
				height: "128",
				rx: "30",
				fill: "url(#dcm-marvis-tile)"
			}), react.createElement("path", {
				d: "M38 94V56c0-8 10-12 16-5l10 10 10-10c6-7 16-3 16 5v38",
				fill: "none",
				stroke: "#FFFFFF",
				strokeWidth: "14",
				strokeLinecap: "round",
				strokeLinejoin: "round"
			}));
		}
		function neighbourOrder(order) {
			return order;
		}
		//#endregion
		//#region src/client/index.tsx
		/**
		* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
		*
		* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
		*/
		const inject = ["slots"];
		function apply(ctx) {
			setHostLocale(readLocaleService(ctx));
			const disposers = [];
			const styleNode = installStyles();
			function disposeAll() {
				while (disposers.length) {
					const dispose = disposers.pop();
					try {
						if (typeof dispose === "function") dispose();
						else if (dispose && typeof dispose.dispose === "function") dispose.dispose();
					} catch (_error) {}
				}
				try {
					const node = styleNode;
					if (node && node.parentNode && typeof node.parentNode.removeChild === "function") node.parentNode.removeChild(styleNode);
				} catch (_error) {}
			}
			function registerSlot(slotName, spec, component) {
				try {
					const dispose = ctx.slots.inject(slotName, () => ctx.slots.register(spec, component));
					if (dispose) disposers.push(dispose);
				} catch (error) {
					try {
						if (typeof console !== "undefined" && console.warn) console.warn("[dsh-connect-marvis] " + slotName + " registration failed:", error);
					} catch (_ignored) {}
				}
			}
			registerSlot(SECTION_SLOT, {
				name: SECTION_SLOT,
				id: PACKAGE_ID,
				order: neighbourOrder(34),
				label: () => copy().nav,
				inject: () => ({
					copy: copy(),
					surface: "settings"
				})
			}, SettingsPage);
			registerSlot(ICON_SLOT, {
				name: ICON_SLOT,
				id: PACKAGE_ID
			}, SectionIcon);
			registerSlot(PILL_SLOT, {
				name: PILL_SLOT,
				id: "dsh-connect-marvis-pill",
				order: 4
			}, Pill);
			registerSlot(DOCK_SLOT, {
				name: DOCK_SLOT,
				id: "dsh-connect-marvis-dock",
				order: 12
			}, ComposerDock);
			registerSlot(OPTIONS_SLOT, {
				name: OPTIONS_SLOT,
				id: "dsh-connect-marvis-options",
				order: 20
			}, ModelMenuAccounts);
			if (!MODEL_LABEL_OFF) registerSlot(LABEL_SLOT, {
				name: LABEL_SLOT,
				id: "dsh-connect-marvis-model-label",
				priority: -1
			}, ModelLabel);
			if (typeof ctx.effect === "function") ctx.effect(() => disposeAll);
		}
		//#endregion
		exports.__test = {
			MarvisClientError,
			describeError,
			fetchJson,
			postJson,
			formatText,
			LoadError,
			PanelBoundary,
			Modal,
			EmptyState,
			formatBalance,
			formatPercent,
			formatDays,
			copyKeys,
			copyValue,
			connectionText,
			cloudUsable,
			errorIsStale,
			COPY,
			SUMMARY_PATH,
			MODELS_PATH,
			CAPABILITIES_PATH,
			DIAGNOSTICS_PATH,
			TABS,
			SECTION_SLOT,
			ICON_SLOT,
			CSS,
			STYLE_ID,
			modelCardHint,
			modelLabelTitle,
			refreshMs: REFRESH_MS,
			PILL_SLOT,
			LABEL_SLOT,
			pillText,
			pillTitle,
			formatFull,
			formatCompact,
			shouldShowPill,
			recordModelSelection,
			activeSelection,
			liveSelection,
			subscribeSelection,
			resetSelection,
			labelText,
			providerIdOf,
			createPoller,
			TabBar,
			Card,
			Row,
			Section,
			OverviewTab,
			AccountsTab,
			ModelsTab,
			CapabilitiesTab,
			DiagnosticsTab,
			SettingsPage,
			UsageTrend,
			ProgressBar,
			connectionState,
			Sparkline,
			ActionResult,
			Pill,
			PillPanel,
			ModelLabel,
			relativeTime,
			usageDays,
			shortDate,
			ComposerDock,
			MailboxPanel,
			MailboxBody,
			readAccounts,
			readHealth,
			healthLine,
			badgeText,
			dateText,
			clockText,
			DOCK_SLOT,
			DOCK_ORDER: 12,
			ModelMenuAccounts,
			OPTIONS_SLOT,
			isMarvisProvider,
			addAccountPayload,
			draftReady,
			AccountTable,
			AddAccountForm,
			DEFAULT_GATEWAY_PORT,
			healthView,
			accountLine,
			policySwitchRow,
			mergeDraft,
			dirtyKeys,
			toggleDraftField,
			PartialLoad,
			readAll,
			readFailures,
			ActivityRows,
			ActivitySection,
			activityKindCounts,
			activityNextOffset,
			activityQuery,
			diagnosticsText,
			downloadActivity,
			trendTicks,
			walletTotal,
			readCredits,
			creditText,
			cloudDefaultModel,
			SectionIcon,
			publishAccounts,
			modelBadgeText,
			AutoSwitchPanel,
			readSwitchPolicy: readPolicy,
			readPolicyFile,
			exhaustedCredits,
			fundedCount,
			CloudPanel
		};
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
