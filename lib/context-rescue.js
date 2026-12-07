//#region src/context-rescue.ts
/** Share of the window one fold chunk may consume, leaving room for the prompt. */
const RESCUE_CHUNK_FRACTION = .35;
/** Post-fold measurement target: comfortably below the window the route allows. */
const RESCUE_TARGET_FRACTION = .6;
/**
* How many times the adapter may re-enter its rescue loop for one request.
*
* v1.27.2: raised from 8 to match {@link FOLD_MAX_ROUNDS}. The two ceilings bound the same work
* from different sides — the fold loop counts summary chunks, this one counts re-sends — and an
* outer ceiling BELOW the inner one silently truncates the fold. Measured: a 4.36M-token session
* folded correctly for 11 rounds and was cut off by this constant while still over the window.
*/
const RESCUE_MAX_ROUNDS = 24;
/** How many times one chunk may shrink its tail edge before giving up. */
const RESCUE_MAX_SHRINK = 24;
/** A single fold is abandoned after this long. */
const RESCUE_FOLD_TIMEOUT_MS = 18e4;
/**
* The fold target for one rescue, in the measurement's own unit (tokens).
* Pure so the arithmetic is testable without a host.
*/
function rescueTargetOf(window) {
	return Math.max(1, Math.floor(window * RESCUE_TARGET_FRACTION));
}
/**
* Create the rescue bound to a live host.
*
* @param resolve - resolves host services at call time (plugin load order decides when
*   each service exists, so nothing may be captured at construction).
* @returns the rescue handle the adapter calls on a confirmed overflow.
*/
function createContextRescue(resolve) {
	const inflight = /* @__PURE__ */ new Set();
	return { async rescue(sessionId, window, pressureTokens) {
		if (typeof sessionId !== "string" || sessionId === "") return false;
		if (!Number.isFinite(window) || window <= 0) return false;
		if (inflight.has(sessionId)) return false;
		inflight.add(sessionId);
		try {
			return await foldUntilFits(resolve(), sessionId, window, pressureTokens);
		} catch (error) {
			resolve().log?.("dsh-connect-marvis: context rescue failed", error);
			return false;
		} finally {
			inflight.delete(sessionId);
		}
	} };
}
async function foldUntilFits(deps, sessionId, window, pressureTokens) {
	const { meter, compaction, agents } = deps;
	if (meter === void 0 || compaction === void 0 || agents === void 0) return false;
	const agent = agents.get(sessionId);
	if (agent === void 0) return false;
	let effectiveWindow = window;
	if (typeof pressureTokens === "number" && Number.isFinite(pressureTokens) && pressureTokens > 0) {
		const first = meter.measure(agent.session);
		if (first.totalTokens > 0 && pressureTokens > first.totalTokens) effectiveWindow = Math.max(1, Math.floor(window * (first.totalTokens / pressureTokens)));
	}
	const target = rescueTargetOf(effectiveWindow);
	let foldedAny = false;
	let previous = Number.POSITIVE_INFINITY;
	for (let round = 0; round < 24; round += 1) {
		const measurement = meter.measure(agent.session);
		if (measurement.totalTokens <= target) return foldedAny;
		if (measurement.totalTokens >= previous) return foldedAny;
		previous = measurement.totalTokens;
		if (!await foldOnce(deps, agent, measurement, effectiveWindow, target)) return foldedAny;
		foldedAny = true;
	}
	return foldedAny;
}
/**
* Fold the oldest chunk that fits, shrinking its tail edge when the host refuses the range.
*
* The host rejects a range whose edges split a tool call from its result, and it rejects an
* active or missing range before appending anything — so a refused attempt costs no durable
* state and the edge can simply move inward.
*
* @returns whether one chunk was folded.
*/
async function foldOnce(deps, agent, measurement, window, target) {
	const nodes = measurement.nodes;
	if (nodes.length < 2) return false;
	const budget = Math.floor(window * RESCUE_CHUNK_FRACTION);
	const excess = measurement.totalTokens - target;
	const chunk = Math.max(1, Math.min(budget, excess));
	const head = nodes[0];
	const compaction = deps.compaction;
	if (head === void 0 || compaction === void 0) return false;
	let end = -1;
	let accumulated = 0;
	for (let index = 0; index < nodes.length - 1; index += 1) {
		const node = nodes[index];
		if (node === void 0) break;
		accumulated += node.tokens;
		end = index;
		if (accumulated >= chunk) break;
	}
	if (end < 0) return false;
	const signal = AbortSignal.timeout(RESCUE_FOLD_TIMEOUT_MS);
	const floor = Math.max(0, end - 24);
	for (; end >= floor; end -= 1) {
		const tail = nodes[end];
		if (tail === void 0) break;
		try {
			await compaction.compactRegion(head.seq, tail.seq, agent, signal);
			return true;
		} catch (error) {
			if (signal.aborted) {
				deps.log?.("dsh-connect-marvis: context rescue timed out", error);
				return false;
			}
		}
	}
	deps.log?.("dsh-connect-marvis: context rescue found no foldable range");
	return false;
}
//#endregion
export { RESCUE_CHUNK_FRACTION, RESCUE_FOLD_TIMEOUT_MS, RESCUE_MAX_ROUNDS, RESCUE_MAX_SHRINK, RESCUE_TARGET_FRACTION, createContextRescue, rescueTargetOf };
