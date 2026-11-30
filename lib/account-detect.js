import { readIdentity } from "./identity.js";
import { resolveToken } from "./tokens.js";
//#region src/account-detect.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Which pool account belongs to the Marvis instance already signed in on this machine?
*
* The gateway token is discoverable (cache / CDP / env) but the *identity* (nickname, openid)
* only exists inside the Marvis renderer, so both halves are needed: the token tells us the
* endpoint is reachable, the identity tells us whose account it is.
*
* Split out of `web-routes-actions.ts` in v1.6.0 — not because the logic changed (it did not,
* line for line) but because that file was one action away from the 500-line structure gate and
* the next action added there would have been blocked for the wrong reason. The old module
* re-exports from here, so every existing importer and its tests keep working unchanged.
*/
/**
* Find the account that corresponds to the Marvis instance logged in on this machine.
*
* The gateway token is discoverable (cache / CDP / env) but the *identity* (nickname, openid)
* only exists inside the Marvis renderer, so both halves are needed: the token tells us the
* endpoint is reachable, the identity tells us whose account it is. When the pool has no row
* for that token we create one — labelled by the nickname — instead of silently pretending
* the user has no accounts.
*
* @param options
*/
async function detectMachineAccount({ home, env = process.env, store, resolve = resolveToken, identity: readWho = readIdentity } = {}) {
	let token = null;
	let port = 10123;
	let host = "127.0.0.1";
	let reason = "not found";
	try {
		const resolved = await resolve({
			home,
			env,
			purpose: "redetect"
		});
		token = resolved?.token ?? null;
		port = Number(resolved?.port) || port;
		host = resolved?.host ?? host;
	} catch (error) {
		reason = error?.code ?? "MARVIS_UNREACHABLE";
	}
	const identity = await readWho({}).catch(() => ({
		available: false,
		reason: "cdp_unreachable"
	}));
	const who = identity?.identity?.nickname || identity?.identity?.openidMasked || null;
	if (!token) return {
		found: false,
		created: false,
		reason,
		identity: identity?.identity ?? null
	};
	const existing = store.list({ mask: false }).find((account) => account.token === token);
	if (existing) return {
		found: true,
		created: false,
		label: existing.label,
		accountId: existing.id,
		identity: identity?.identity ?? null,
		reason: "already in pool"
	};
	const label = who ? `本机登录 · ${who}` : `本机登录 · ${String(host)}:${port}`;
	const created = await store.add({
		label,
		host,
		port,
		token,
		tokenSource: "detected"
	});
	return {
		found: true,
		created: true,
		label: created.label,
		accountId: created.id,
		identity: identity?.identity ?? null,
		reason: "created from the machine login"
	};
}
//#endregion
export { detectMachineAccount };
