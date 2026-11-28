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
	customModels: [],
	limiterEnabled: true,
	maxConcurrent: 1,
	minIntervalMs: 1500,
	jitterMs: 400,
	maxRequestsPerMinute: 20,
	backoffBaseMs: 1e3,
	backoffMaxMs: 6e4,
	rateLimitCircuitThreshold: 3,
	cooldownStepsMs: [
		6e4,
		3e5,
		9e5
	],
	budgetEnabled: true,
	budgetDailyTokens: 2e7,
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
		backoffBaseMs,
		backoffMaxMs: clampInt(raw.backoffMaxMs, DEFAULTS.backoffMaxMs, backoffBaseMs, 6e5),
		rateLimitCircuitThreshold: clampInt(raw.rateLimitCircuitThreshold, DEFAULTS.rateLimitCircuitThreshold, 1, 10),
		cooldownStepsMs: normalizeSteps(raw.cooldownStepsMs, DEFAULTS.cooldownStepsMs),
		budgetEnabled: raw.budgetEnabled !== false,
		budgetDailyTokens: clampInt(raw.budgetDailyTokens, DEFAULTS.budgetDailyTokens, 1, 1e8),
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
/** Callable schema: kept for compatibility with older cordis, which invoked `Config(input)`. */
const Config = ((input) => normalizeConfig(input));
Config.toString = () => "MarvisProviderConfig";
Config.dict = () => ({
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
	usageRefreshMs: "number",
	quotaLowPct: "number"
});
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
export { Config, DEFAULTS, envDefaults, normalizeConfig };
