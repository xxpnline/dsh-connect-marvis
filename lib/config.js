//#region src/config.ts
const DEFAULTS = Object.freeze({
	gatewayHost: "127.0.0.1",
	gatewayPort: 10123,
	gatewayToken: "",
	cdpPort: 9222,
	autoDiscover: true,
	reuseConversation: true,
	requestTimeoutMs: 18e4,
	idleTimeoutMs: 6e4,
	connectTimeoutMs: 1e4,
	ackTimeoutMs: 15e3,
	showReasoning: false,
	imageInput: false,
	locale: "auto",
	quotaGuardEnabled: true,
	quotaMinAvail: 1e3,
	quotaTtlMs: 6e4,
	maxRetries: 1,
	contextWarnRatio: .85,
	contextRescue: true,
	customModels: [],
	limiterEnabled: true,
	maxConcurrent: 1,
	minIntervalMs: 1500,
	jitterMs: 400,
	maxRequestsPerMinute: 20,
	cloudPaceEnabled: true,
	cloudMinIntervalMs: 2e3,
	cloudJitterMs: 600,
	cloudMaxPerMinute: 12,
	backoffBaseMs: 1e3,
	backoffMaxMs: 6e4,
	rateLimitCircuitThreshold: 3,
	cooldownStepsMs: [
		6e4,
		3e5,
		9e5
	],
	budgetEnabled: true,
	budgetDailyTokens: 0,
	budgetFailClosed: true,
	stateDir: "",
	failoverOnAuth: true,
	failoverOnQuota: true,
	failoverOnRateLimit: true,
	autoSwitch: true,
	maxSwitchesPerCall: 2,
	usageRefreshMs: 3e5,
	quotaLowPct: 5
});
function toInt(value, fallback) {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
function clampInt(value, fallback, min, max) {
	const n = Number(value);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, Math.floor(n)));
}
function normalizeSteps(value, fallback) {
	if (!Array.isArray(value)) return [...fallback];
	const steps = value.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0).map((n) => Math.floor(n)).sort((a, b) => a - b);
	return steps.length ? steps : [...fallback];
}
/**
* A ratio field must not let JavaScript coercion decide the default: `Number(null)`,
* `Number('')`, `Number([])` are all 0 and `Number(true)` is 1, which would silently turn
* the near-window reminder off (or pin it at 0.99) when a config value is absent or malformed.
* Accept a finite number, or a non-empty numeric string (settings forms may send one).
*/
function normalizeRatio(value, fallback) {
	const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
	return Number.isFinite(n) ? Math.max(0, Math.min(.99, n)) : fallback;
}
/** Merge user config over defaults. Never throws: a half-written config must not break plugin loading. */
function normalizeConfig(input = {}) {
	const raw = input && typeof input === "object" ? input : {};
	const quota = raw.quotaGuard && typeof raw.quotaGuard === "object" ? raw.quotaGuard : {};
	const backoffBaseMs = clampInt(raw.backoffBaseMs, DEFAULTS.backoffBaseMs, 50, 6e4);
	const clamped = {};
	const locale = raw.locale;
	return {
		gatewayHost: typeof raw.gatewayHost === "string" && raw.gatewayHost ? raw.gatewayHost : DEFAULTS.gatewayHost,
		gatewayPort: toInt(raw.gatewayPort, DEFAULTS.gatewayPort),
		gatewayToken: typeof raw.gatewayToken === "string" ? raw.gatewayToken : "",
		cdpPort: toInt(raw.cdpPort, DEFAULTS.cdpPort),
		autoDiscover: raw.autoDiscover !== false,
		reuseConversation: raw.reuseConversation !== false,
		requestTimeoutMs: toInt(raw.requestTimeoutMs, DEFAULTS.requestTimeoutMs),
		idleTimeoutMs: toInt(raw.idleTimeoutMs, DEFAULTS.idleTimeoutMs),
		connectTimeoutMs: toInt(raw.connectTimeoutMs, DEFAULTS.connectTimeoutMs),
		ackTimeoutMs: toInt(raw.ackTimeoutMs, DEFAULTS.ackTimeoutMs),
		showReasoning: raw.showReasoning === true,
		imageInput: raw.imageInput === true,
		locale: locale === "zh-CN" || locale === "en" ? locale : "auto",
		quotaGuardEnabled: quota.enabled !== false && raw.quotaGuardEnabled !== false,
		quotaMinAvail: toInt(quota.minAvail ?? raw.quotaMinAvail, DEFAULTS.quotaMinAvail),
		quotaTtlMs: toInt(quota.ttlMs ?? raw.quotaTtlMs, DEFAULTS.quotaTtlMs),
		maxRetries: Number.isFinite(Number(raw.maxRetries)) ? Math.max(0, Math.min(5, Number(raw.maxRetries))) : DEFAULTS.maxRetries,
		contextWarnRatio: normalizeRatio(raw.contextWarnRatio, DEFAULTS.contextWarnRatio),
		contextRescue: raw.contextRescue !== false,
		customModels: Array.isArray(raw.customModels) ? raw.customModels.filter((m) => Boolean(m && typeof m === "object" && typeof m.id === "string" && String(m.id).trim())).map((m) => ({
			id: String(m.id).trim(),
			name: String(m.name ?? m.id).trim() || String(m.id).trim(),
			...typeof m.imageInput === "boolean" ? { imageInput: m.imageInput } : {}
		})) : [],
		limiterEnabled: raw.limiterEnabled !== false,
		maxConcurrent: clampInt(raw.maxConcurrent, DEFAULTS.maxConcurrent, 1, 10),
		minIntervalMs: clampInt(raw.minIntervalMs, DEFAULTS.minIntervalMs, 0, 6e4),
		jitterMs: clampInt(raw.jitterMs, DEFAULTS.jitterMs, 0, 5e3),
		maxRequestsPerMinute: clampInt(raw.maxRequestsPerMinute, DEFAULTS.maxRequestsPerMinute, 1, 600),
		cloudPaceEnabled: raw.cloudPaceEnabled !== false,
		cloudMinIntervalMs: clampInt(raw.cloudMinIntervalMs, DEFAULTS.cloudMinIntervalMs, 0, 6e4),
		cloudJitterMs: clampInt(raw.cloudJitterMs, DEFAULTS.cloudJitterMs, 0, 1e4),
		cloudMaxPerMinute: clampInt(raw.cloudMaxPerMinute, DEFAULTS.cloudMaxPerMinute, 1, 600),
		backoffBaseMs,
		backoffMaxMs: clampInt(raw.backoffMaxMs, DEFAULTS.backoffMaxMs, backoffBaseMs, 6e5),
		rateLimitCircuitThreshold: clampInt(raw.rateLimitCircuitThreshold, DEFAULTS.rateLimitCircuitThreshold, 1, 10),
		cooldownStepsMs: normalizeSteps(raw.cooldownStepsMs, DEFAULTS.cooldownStepsMs),
		budgetEnabled: raw.budgetEnabled !== false,
		budgetDailyTokens: clampInt(raw.budgetDailyTokens, DEFAULTS.budgetDailyTokens, 0, 1e8),
		budgetFailClosed: raw.budgetFailClosed !== false,
		stateDir: typeof raw.stateDir === "string" ? raw.stateDir.trim() : "",
		failoverOnAuth: raw.failoverOnAuth !== false,
		failoverOnQuota: raw.failoverOnQuota !== false,
		failoverOnRateLimit: raw.failoverOnRateLimit !== false,
		autoSwitch: raw.autoSwitch !== false,
		maxSwitchesPerCall: clampInt(raw.maxSwitchesPerCall, DEFAULTS.maxSwitchesPerCall, 0, 5),
		usageRefreshMs: clampInt(raw.usageRefreshMs, DEFAULTS.usageRefreshMs, 1e3, 864e5),
		quotaLowPct: clampInt(raw.quotaLowPct, DEFAULTS.quotaLowPct, 0, 100),
		clamped
	};
}
/**
* The fields the settings card may edit without a plugin reload.
*
* Each one is a plain scalar the running adapters read at call time (`showReasoning` when a
* stream starts, `autoSwitch`/`maxSwitchesPerCall` when a call fails, the budget pair in
* `usage.ts`). Marking a field volatile is a promise that a write takes effect on the next
* request; a field that is only read in `apply()` must NOT be listed here, because a write
* would look accepted and do nothing.
*/
const VOLATILE_FIELDS = Object.freeze([
	"showReasoning",
	"autoSwitch",
	"maxSwitchesPerCall",
	"budgetEnabled",
	"budgetDailyTokens",
	"contextWarnRatio",
	"contextRescue"
]);
/** Descriptions double as the settings card's help text, so they say what changes when. */
const FIELD_META = {
	showReasoning: {
		type: "boolean",
		default: DEFAULTS.showReasoning,
		description: "Show the model's reasoning blocks in the conversation."
	},
	autoSwitch: {
		type: "boolean",
		default: DEFAULTS.autoSwitch,
		description: "Move to another cloud account when the current one refuses a call (auth, quota or rate limit) — before any output is produced."
	},
	maxSwitchesPerCall: {
		type: "number",
		default: DEFAULTS.maxSwitchesPerCall,
		description: "How many accounts one call may try before the original error is reported. 0 disables switching."
	},
	budgetEnabled: {
		type: "boolean",
		default: DEFAULTS.budgetEnabled,
		description: "Keep the local daily counter. With the budget below at 0 nothing is refused — the pool's credits decide when to stop."
	},
	budgetDailyTokens: {
		type: "number",
		default: DEFAULTS.budgetDailyTokens,
		description: "Optional local daily token budget (all accounts together). 0 = no local ceiling: the accounts' own credits are the limit."
	},
	contextWarnRatio: {
		type: "number",
		default: DEFAULTS.contextWarnRatio,
		description: "When a request is estimated to use this fraction of the model window, inject one reminder asking the user to compress the conversation (0 = off; default 0.85). Once the window is exceeded the model cannot run, so the reminder must arrive before that."
	},
	contextRescue: {
		type: "boolean",
		default: DEFAULTS.contextRescue,
		description: "On a confirmed context overflow, fold the oldest history through the host compaction service (chunks of at most 35% of the window, down to 60%, at most 8 folds) and resend. Needs the host tokenMeter/compaction/agents services; inert without them. Never trims history on an estimate."
	}
};
/** The legacy `Record<string, string>` type map, still read by tests and older cordis builds. */
const DICT_TYPES = {
	gatewayHost: "string",
	gatewayPort: "number",
	gatewayToken: "string",
	cdpPort: "number",
	autoDiscover: "boolean",
	reuseConversation: "boolean",
	showReasoning: "boolean",
	imageInput: "boolean",
	locale: "'auto' | 'zh-CN' | 'en'",
	quotaGuard: "{ enabled?: boolean, minAvail?: number, ttlMs?: number }",
	limiterEnabled: "boolean",
	maxConcurrent: "number",
	minIntervalMs: "number",
	jitterMs: "number",
	maxRequestsPerMinute: "number",
	cloudPaceEnabled: "boolean",
	cloudMinIntervalMs: "number",
	cloudJitterMs: "number",
	cloudMaxPerMinute: "number",
	backoffBaseMs: "number",
	backoffMaxMs: "number",
	rateLimitCircuitThreshold: "number",
	cooldownStepsMs: "number[]",
	budgetEnabled: "boolean",
	budgetDailyTokens: "number",
	budgetFailClosed: "boolean",
	stateDir: "string",
	failoverOnAuth: "boolean",
	failoverOnQuota: "boolean",
	failoverOnRateLimit: "boolean",
	autoSwitch: "boolean",
	maxSwitchesPerCall: "integer 0..5",
	contextWarnRatio: "number",
	contextRescue: "boolean",
	usageRefreshMs: "number",
	quotaLowPct: "number"
};
function schemaNode(key) {
	const field = FIELD_META[key];
	if (!field) return void 0;
	const node = {
		type: field.type,
		meta: {
			default: field.default,
			description: field.description,
			volatile: true
		}
	};
	node.toJSON = () => ({
		type: field.type,
		meta: { ...node.meta }
	});
	return node;
}
/**
* The field table: callable (legacy `Config.dict()` contract) with one enumerable own property
* per schema node. `Object.entries(dict)` is exactly how the host's `volatileForm()` walks it.
*/
const DICT = Object.assign(() => DICT_TYPES, Object.fromEntries(VOLATILE_FIELDS.flatMap((key) => {
	const node = schemaNode(key);
	return node === void 0 ? [] : [[key, node]];
})));
/** Callable schema: kept for compatibility with older cordis, which invoked `Config(input)`. */
const Config = ((input) => normalizeConfig(input));
Config.toString = () => "MarvisProviderConfig";
Config.dict = DICT;
Config.type = "object";
Config.meta = { default: {} };
/** Standard Schema v1 surface — current cordis validates exclusively through this. */
Config["~standard"] = {
	version: 1,
	vendor: "dsh-connect-marvis",
	validate(input) {
		try {
			return { value: normalizeConfig({
				...envDefaults(process.env),
				...input && typeof input === "object" ? input : {}
			}) };
		} catch (err) {
			return { issues: [{
				message: err instanceof Error ? err.message : String(err),
				path: []
			}] };
		}
	}
};
/**
* The schema DSH's settings service rehydrates and renders.
*
* Two host behaviours make this mandatory rather than cosmetic:
*  1. `SettingsForms.describe()` skips any entry whose `Config` lacks `toJSON`, so the plugin
*     never publishes a settings namespace at all.
*  2. The models page then resolves providers with `namespaces.get(entry.settingsNs)` and
*     filters out every provider whose namespace is missing — the provider vanishes from all
*     three lists (configured / configurable / addable) without an error anywhere. That is
*     why this plugin was invisible on "Settings → Models" while its neighbours were listed.
*
* The JSON is plain schemastery form (`{type, meta, dict}`); the host rebuilds it with
* `new Schema(json)`. It is hand-written on purpose: a real `@deepseek-ai/schemastery` import
* would break the "zero host imports" build rule, and the shape is 5 fixed scalars.
*
* The nodes are the same objects `Config.dict` carries, so `toJSON()` and the live table can
* never drift — the host walks the live table for volatility and the JSON for the form.
*/
Config.toJSON = () => {
	const dict = {};
	for (const key of VOLATILE_FIELDS) {
		const node = schemaNode(key);
		if (node) dict[key] = {
			type: node.type,
			meta: { ...node.meta }
		};
	}
	return {
		type: "object",
		meta: { default: {} },
		dict
	};
};
/** Environment defaults for the hosted plugin. Explicit config always wins. */
function envDefaults(env = process.env) {
	const out = {};
	if (env.MARVIS_GATEWAY_HOST) out.gatewayHost = env.MARVIS_GATEWAY_HOST;
	if (env.MARVIS_GATEWAY_PORT) {
		const port = Number(env.MARVIS_GATEWAY_PORT);
		if (Number.isInteger(port) && port > 0 && port <= 65535) out.gatewayPort = port;
	}
	if (env.MARVIS_GATEWAY_TOKEN) out.gatewayToken = env.MARVIS_GATEWAY_TOKEN;
	return out;
}
//#endregion
export { Config, DEFAULTS, VOLATILE_FIELDS, envDefaults, normalizeConfig };
