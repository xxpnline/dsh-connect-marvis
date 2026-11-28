import { CODES, MarvisError } from "./errors.js";
import { readState, stateDir, writeState } from "./state-store.js";
import { LANE_ACTIONS } from "./capabilities.js";
import { basename, dirname, join } from "node:path";
import { mkdirSync } from "node:fs";
//#region src/capability-policy.ts
/**
* Which capability lanes the console keeps expanded (`<stateDir>/capability-policy.json`).
*
* The capabilities tab prints the gateway's whole action table — 33 actions in seven lanes.
* Most of it is reference material: this plugin speaks four actions (`conversations.create`,
* `agent.run`, `token.wallet`, `token.usage_logs`) and never calls `mcp.*`, `tools.*`,
* `browser.*` or the rest. Seven open lanes at once is accurate and unreadable at the same
* time, so each lane can be folded away and the choice survives a reload.
*
* This is a **display** policy, and the file name says so: folding a lane changes what the
* console draws, never what the gateway accepts. Nothing on the call path reads this file —
* that is why it is separate from `pool-policy.json`, which decides whether a failed account
* rotates and can therefore spend money.
*
* Same storage discipline as the pool policy: user state next to `accounts.json`, written
* atomically through `writeState`, unknown lanes dropped so a hand-edited file cannot make
* the console render a section that does not exist.
*/
const LANE_POLICY_FILE = "capability-policy.json";
/** The lane ids the console knows. Folding anything else is a typo, not a preference. */
const LANE_IDS = Object.freeze(LANE_ACTIONS.map((lane) => lane.lane));
function lanePolicyPath(home, env = process.env) {
	return join(stateDir({
		home,
		env
	}), LANE_POLICY_FILE);
}
/**
* Canonical order, unknown lanes dropped, duplicates collapsed. Sorting by the lane table
* (not alphabetically) means the payload reads in the same order the page draws.
*/
function normalizeLanePolicy(raw) {
	const picked = /* @__PURE__ */ new Set();
	const list = raw && typeof raw === "object" ? raw.hidden : void 0;
	if (Array.isArray(list)) for (const item of list) {
		const lane = String(item ?? "").trim();
		if (LANE_IDS.includes(lane)) picked.add(lane);
	}
	return { hidden: LANE_IDS.filter((lane) => picked.has(lane)) };
}
/** A missing or corrupt file degrades to "everything expanded" instead of failing the page. */
function readLanePolicy({ home, env = process.env } = {}) {
	const file = lanePolicyPath(home, env);
	let stored = null;
	try {
		stored = readState(file, null);
	} catch {
		stored = null;
	}
	return {
		...normalizeLanePolicy(stored),
		file
	};
}
/**
* Replace the whole folded set in one write.
*
* The console edits a draft and saves it, so what it sends is "these lanes are folded", not
* "flip this one". Sending a set rather than a diff also means a save cannot half-apply: the
* file either holds the new set or the old one.
*/
async function writeLanePolicy({ home, env = process.env } = {}, lanes) {
	if (!Array.isArray(lanes)) throw new MarvisError(CODES.CONFIG, { detail: "lanes must be an array" });
	for (const item of lanes) {
		const lane = String(item ?? "").trim();
		if (!lane) throw new MarvisError(CODES.CONFIG, { detail: "lanes must not contain blank entries" });
		if (!LANE_IDS.includes(lane)) throw new MarvisError(CODES.CONFIG, { detail: `unknown lane: ${lane}` });
	}
	const before = readLanePolicy({
		home,
		env
	});
	const merged = normalizeLanePolicy({ hidden: lanes });
	mkdirSync(dirname(before.file), { recursive: true });
	await writeState(before.file, {
		hidden: merged.hidden,
		updatedAt: (/* @__PURE__ */ new Date()).toISOString()
	});
	const after = readLanePolicy({
		home,
		env
	});
	return {
		hiddenLanes: [...after.hidden],
		file: basename(after.file)
	};
}
/**
* Fold or unfold one lane and return the new state. Validation lives here rather than in the
* route so the CLI and the HTTP action cannot disagree about what a legal lane is.
*/
async function updateLaneVisibility({ home, env = process.env } = {}, body = {}) {
	const lane = String(body.lane ?? "").trim();
	if (!lane) throw new MarvisError(CODES.CONFIG, { detail: "lane is required" });
	if (lane !== "*" && !LANE_IDS.includes(lane)) throw new MarvisError(CODES.CONFIG, { detail: `unknown lane: ${lane}` });
	if (typeof body.hidden !== "boolean") throw new MarvisError(CODES.CONFIG, { detail: "hidden must be a boolean" });
	const before = readLanePolicy({
		home,
		env
	});
	const next = new Set(before.hidden);
	if (lane === "*") if (body.hidden) for (const id of LANE_IDS) next.add(id);
	else next.clear();
	else if (body.hidden) next.add(lane);
	else next.delete(lane);
	const merged = normalizeLanePolicy({ hidden: [...next] });
	mkdirSync(dirname(before.file), { recursive: true });
	await writeState(before.file, {
		hidden: merged.hidden,
		updatedAt: (/* @__PURE__ */ new Date()).toISOString()
	});
	const after = readLanePolicy({
		home,
		env
	});
	return {
		lane,
		hidden: body.hidden,
		hiddenLanes: [...after.hidden],
		file: basename(after.file)
	};
}
//#endregion
export { LANE_IDS, LANE_POLICY_FILE, lanePolicyPath, normalizeLanePolicy, readLanePolicy, updateLaneVisibility, writeLanePolicy };
