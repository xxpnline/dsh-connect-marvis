import { readPolicy } from "./pool.js";
import { credentialsFromAccount } from "./cloud-accounts.js";
import { benchCloudAccount, cloudBenchMsFor, cloudSwitchableOn, pickCloudAccount } from "./cloud-pool.js";
//#region src/cloud-rotate.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* The rotation decision, on its own (v1.24.9).
*
* This used to live inline inside `index.ts`'s `rotate` closure, where it could not be tested
* without mounting the whole plugin. Pulling it out is what made R20 visible: the closure
* benched the refused account and then called `selectAccount(next.openid)`, rewriting the
* vault's `active` — that is, turning a fallback for THIS turn into the default for every
* future turn.
*
* Two things a rotation is allowed to change:
*   - the bench table (`cloud-pool.json`), so the refused account rests;
*   - the account THIS turn continues on (`CallContext.override`, handled by the adapter).
*
* One thing it is not: the stored selection. A user picks an account; a 429 does not get to
* overrule them.
*/
/**
* Decide where (if anywhere) this call continues. Never throws on an operational problem: an
* unreadable policy, an unwritable bench or a read-only vault degrade to "no rotation" because a
* lost fallback is a lost convenience, while a thrown rotate is a lost turn.
*/
function planRotation(input) {
	const { credentials, code, tried } = input;
	const options = input.options ?? {};
	if (input.enabled === false) return {
		ok: false,
		next: null,
		reason: "disabled",
		benched: null
	};
	let policy;
	try {
		policy = readPolicy(options);
	} catch {
		return {
			ok: false,
			next: null,
			reason: "not-switchable",
			benched: null
		};
	}
	if (policy.autoSwitch === false) return {
		ok: false,
		next: null,
		reason: "disabled",
		benched: null
	};
	if (!cloudSwitchableOn(code, policy)) return {
		ok: false,
		next: null,
		reason: "not-switchable",
		benched: null
	};
	try {
		benchCloudAccount(credentials.openid, cloudBenchMsFor(code, policy), code, options);
	} catch {}
	const next = pickCloudAccount({
		...options,
		exclude: tried
	});
	if (!next) return {
		ok: false,
		next: null,
		reason: "exhausted",
		benched: credentials.openid
	};
	return {
		ok: true,
		next: credentialsFromAccount(next),
		reason: "picked",
		benched: credentials.openid
	};
}
//#endregion
export { planRotation };
