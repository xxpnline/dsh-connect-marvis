import { CODES, MarvisError } from "./errors.js";
import { findBeaconAddon } from "./cloud-credentials.js";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
//#region src/cloud-beacon.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* uskey ticket minting via the client's own `beacon_napi.node`.
*
* The cloud chat endpoint rejects any request whose `Ual-Access-MarvisExt` header lacks a
* live `uskey` (CLOUD-FACTS §4: a missing/forged one returns HTTP 403 code 4100404). The
* ticket is produced by Tencent's Beacon SDK, which ships as a Node N-API addon inside the
* Marvis install — pure N-API, so it loads in this runtime unchanged (CLOUD-FACTS §3/§17).
*
* The addon is loaded through `createRequire` because it is an absolute `.node` path outside
* this package; it is never bundled.
*/
/**
* Beacon app key, hard-coded by the Marvis client (CLOUD-FACTS §3).
*
* Provenance: a client-identity constant like `REFRESH_ACCESS_KEY` in `cloud-refresh.ts`, not
* a user credential. It selects the Beacon application the client registers with; the ticket
* it mints is what carries authority, and that ticket is derived from the cookie uskey.
* It is 16 characters, so no scanner rule covers it — the comment is the evidence, and the
* day it changes upstream this is where to say so.
*/
const BEACON_APP_KEY = "0WIN06Y06DKV1IUQ";
/** Login type as the Beacon SDK expects it: QQ=1, WX=2. */
function beaconLoginType(loginType) {
	return loginType === "QC" || loginType === "1" ? "1" : "2";
}
/** Generate the per-request identifiers the header set requires. */
function newTicketContext(model) {
	const hex = () => randomUUID().replace(/-/g, "");
	return {
		conversationId: `conv_${hex()}`,
		responseId: `resp_${hex()}`,
		nonce: randomUUID(),
		model
	};
}
/**
* The `busInfo` string. Field order is fixed and must not be reordered: the SDK signs the
* raw string (CLOUD-FACTS §3).
*/
function buildBusInfo(credentials, ticket) {
	return [
		"marvisAgentTag=main",
		`marvisConversationID=${ticket.conversationId}`,
		`marvisResponseID=${ticket.responseId}`,
		"marvisScene=agent_chat",
		`model=${ticket.model}`,
		`nonce=${ticket.nonce}`,
		`originOpenID=${credentials.openid}`
	].join("&");
}
const requireFromHere = createRequire(import.meta.url);
/** Load the addon. Exported so diagnostics can report the resolved path/version. */
function loadBeaconAddon(addon = findBeaconAddon()) {
	if (!addon) throw new MarvisError(CODES.CLOUD_UNAVAILABLE, { detail: "beacon_napi.node not found: looked under Program Files / Program Files (x86) on every drive and under %LOCALAPPDATA%\\Programs (v1.19). If the client is installed somewhere else, point MARVIS_BEACON_ADDON at the file or at its Application directory and restart DSH." });
	let api;
	try {
		api = requireFromHere(addon.file);
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		throw new MarvisError(CODES.CLOUD_UNAVAILABLE, {
			detail: `beacon addon failed to load: ${reason}`,
			cause: err
		});
	}
	for (const method of [
		"init",
		"setCommonParams",
		"getUskey"
	]) if (typeof api?.[method] !== "function") throw new MarvisError(CODES.CLOUD_UNAVAILABLE, { detail: `beacon addon missing ${method}()` });
	return {
		api,
		addon
	};
}
/** One live beacon instance per process: `init` is global state inside the addon. */
let initialized = null;
/**
* Mint a uskey ticket for one request. Reuses the loaded addon; re-initializes when the
* account (guid/openid/login type) changes.
*/
function mintTicket(credentials, model, addon = findBeaconAddon()) {
	const { api, addon: resolved } = loadBeaconAddon(addon);
	const fingerprint = `${credentials.guid}|${credentials.openid}|${credentials.loginType}|${resolved.version}`;
	if (!initialized || initialized.fingerprint !== fingerprint) {
		try {
			api.init(BEACON_APP_KEY, resolved.version);
			api.setCommonParams({
				guid: credentials.guid,
				login_openid: credentials.openid,
				login_type: beaconLoginType(credentials.loginType)
			});
		} catch (err) {
			const reason = err instanceof Error ? err.message : String(err);
			throw new MarvisError(CODES.CLOUD_UNAVAILABLE, {
				detail: `beacon init failed: ${reason}`,
				cause: err
			});
		}
		initialized = {
			api,
			addon: resolved,
			fingerprint
		};
	}
	const ticket = newTicketContext(model);
	const busInfo = buildBusInfo(credentials, ticket);
	let uskey;
	try {
		uskey = api.getUskey("marvis", busInfo);
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		throw new MarvisError(CODES.CLOUD_UNAVAILABLE, {
			detail: `uskey minting failed: ${reason}`,
			cause: err
		});
	}
	if (typeof uskey !== "string" || uskey.length < 256 || uskey.length > 4096) throw new MarvisError(CODES.CLOUD_UNAVAILABLE, { detail: `uskey minting returned ${typeof uskey === "string" ? `${uskey.length} bytes` : typeof uskey}` });
	return {
		uskey,
		addonVersion: resolved.version,
		ticket
	};
}
/** Test seam: forget the cached addon instance. */
function resetBeaconState() {
	initialized = null;
}
//#endregion
export { BEACON_APP_KEY, beaconLoginType, buildBusInfo, loadBeaconAddon, mintTicket, newTicketContext, resetBeaconState };
