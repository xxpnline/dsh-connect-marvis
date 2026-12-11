import { CODES, MarvisError } from "./errors.js";
//#region src/cloud-models.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Static model catalogue for the cloud path.
*
* The cloud has no `/v1/models` endpoint (CLOUD-FACTS §17: a direct GET returns 404), and
* the names it accepts are CLIENT SLOT names — passing an upstream model id such as
* `deepseek-v4-1-flash-261017` is rejected with HTTP 400 `code 4130001`. So the catalogue
* is maintained here, measured id-by-id, and each entry records the upstream model it
* actually routes to so diagnostics can explain the indirection.
*/
/** Output ceiling the live endpoint accepts for a real DSH request body. */
const CLOUD_MODEL_MAX_TOKENS = 32e3;
/**
* The seven slots that answered 200. Slots sharing a `routedTo` are distinct names for the
* same upstream model and are documented as such.
*/
const CLOUD_MODELS = Object.freeze([
	{
		id: "main-auto",
		name: "省心组合（自动路由）",
		description: "Marvis 自动选择底层模型；兼容性最好，适合日常对话。该上游不读图（v1.20.2 核实）。",
		contextWindow: 1e6,
		maxTokens: CLOUD_MODEL_MAX_TOKENS,
		vision: false,
		routedTo: "default"
	},
	{
		id: "deepseek-v4-pro-external",
		name: "DeepSeek V4.1 Flash（外链）",
		description: "实测路由到 deepseek-v4-1-flash-261017；推理与长文本较强。",
		contextWindow: 1e6,
		maxTokens: CLOUD_MODEL_MAX_TOKENS,
		vision: false,
		routedTo: "deepseek-v4-1-flash-261017"
	},
	{
		id: "hy3",
		name: "混元 3",
		description: "实测路由到 hy3；上下文 192K，无 reasoning 输出。",
		contextWindow: 192e3,
		maxTokens: CLOUD_MODEL_MAX_TOKENS,
		vision: false,
		routedTo: "hy3"
	},
	{
		id: "hy3-preview-agent",
		name: "DeepSeek V4 Flash（Agent 预览）",
		description: "实测路由到 deepseek-v4-flash-ga-260731，面向 agent 场景；注意它不是混元模型。",
		contextWindow: 1e6,
		maxTokens: CLOUD_MODEL_MAX_TOKENS,
		vision: false,
		routedTo: "deepseek-v4-flash-ga-260731"
	},
	{
		id: "HY-Vision-2.0-instruct",
		name: "混元视觉 2.0",
		description: "视觉模型（实测 base64 图片描述正确）；窗口 44K，输出上限 4096。",
		contextWindow: 44e3,
		maxTokens: 4096,
		vision: true,
		routedTo: "HY-Vision-2.0-instruct"
	},
	{
		id: "hunyuan-turbos-vision",
		name: "混元视觉 2.0（别名）",
		description: "上游槽位 hunyuan-turbos-vision 是 HY-Vision-2.0-instruct 的别名（实测路由相同、能力相同）。",
		contextWindow: 44e3,
		maxTokens: 4096,
		vision: true,
		routedTo: "HY-Vision-2.0-instruct"
	},
	{
		id: "venus-vision-llm",
		name: "Venus（同自动路由）",
		description: "实测路由到 default —— 与省心组合同一条自动路由（不是独立的 Venus 模型），因此同样不支持图片输入（v1.20.2 起两边一致）。需要处理图片请改选「混元视觉 2.0」。",
		contextWindow: 1e6,
		maxTokens: CLOUD_MODEL_MAX_TOKENS,
		vision: false,
		routedTo: "default"
	}
]);
const CLOUD_DEFAULT_MODEL_ID = "main-auto";
/** Upstream model ids that must NOT be sent as `model` (HTTP 400 code 4130001). */
const REJECTED_UPSTREAM_IDS = Object.freeze([
	"deepseek-v4-1-flash-261017",
	"deepseek-v4-flash-202605",
	"deepseek-v4-flash-ga-260731",
	"marvis-vision"
]);
function findCloudModel(id) {
	return CLOUD_MODELS.find((model) => model.id === id);
}
/**
* Resolve a requested id to a catalogue entry. An empty id means the default. A known
* upstream id is rejected with a message that names the slot to use instead, because the
* endpoint's own error is unhelpful.
*/
function resolveCloudModel(id) {
	const requested = typeof id === "string" && id.length > 0 ? id : CLOUD_DEFAULT_MODEL_ID;
	const found = findCloudModel(requested);
	if (found) return found;
	if (REJECTED_UPSTREAM_IDS.includes(requested)) {
		const alias = CLOUD_MODELS.find((model) => model.routedTo === requested);
		const hint = alias ? `use "${alias.id}" instead` : "use one of the slot ids";
		throw new MarvisError(CODES.CONFIG, { detail: `"${requested}" is an upstream model id, not a slot id; ${hint}` });
	}
	throw new MarvisError(CODES.CONFIG, { detail: `unknown cloud model "${requested}"; available: ${CLOUD_MODELS.map((m) => m.id).join(", ")}` });
}
//#endregion
export { CLOUD_DEFAULT_MODEL_ID, CLOUD_MODELS, CLOUD_MODEL_MAX_TOKENS, REJECTED_UPSTREAM_IDS, findCloudModel, resolveCloudModel };
