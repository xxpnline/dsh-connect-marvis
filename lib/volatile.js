//#region src/volatile.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* The Cordis "volatile config" protocol, implemented without importing cosmokit.
*
* Why this exists at all: DSH's settings service only publishes a namespace for a plugin entry
* whose `Config` exposes a readable schema (`"toJSON" in Config`) *and* that schema declares at
* least one field marked `meta.volatile`. A namespace is what the models page looks up — without
* one, a provider is silently filtered out of every list on that page (see `settings-ns.ts`).
*
* The marker is not cosmetic. A field marked volatile is handed to the plugin as a live reference
* instead of a value, and the Loader applies a settings write by calling
* `ref[Symbol.for('cosmokit.volatile.write')](next)` on that object — no remount, no plugin
* restart. A hand-written `~standard.validate` (this plugin has one, deliberately: it normalises
* 40 fields with clamping) does not get that for free, because schemastery only wraps values when
* *it* resolves the schema. So we produce the reference ourselves, and unwrap it wherever the
* plain value is needed.
*
* The protocol is two members: `get()` and a method keyed by the shared symbol. Verified against
* `@deepseek-ai/cosmokit` as bundled with DSH 0.1.7 (`lib/main.js`: `isVolatile`, `updateVolatile`).
*/
/** The write method key shared by every copy of cosmokit in the process. */
const VOLATILE_WRITE = Symbol.for("cosmokit.volatile.write");
/** Whether a value is one of these references. Structural: works across module copies. */
function isVolatile(value) {
	return typeof value === "object" && value !== null && VOLATILE_WRITE in value;
}
/** Peel ONE level. Returns the value unchanged when it is not a reference. */
function unwrapVolatile(value) {
	return isVolatile(value) ? value.get() : value;
}
/** Wrap a value in the shared reference shape. */
function createVolatile(value) {
	let current = value;
	return {
		get: () => current,
		[VOLATILE_WRITE]: (next) => {
			current = next;
		}
	};
}
/**
* A normalised config whose volatile fields stay live.
*
* `base` is the snapshot `normalizeConfig` produced; `raw` is the input the Loader validated,
* which carries live references for the marked fields. Every such field is re-read on each
* property access, so a settings write takes effect on the next call instead of the next
* plugin reload. Fields that are not references fall through to the snapshot.
*/
function liveConfig(base, raw) {
	const source = raw && typeof raw === "object" ? raw : {};
	const volatileKeys = Object.keys(source).filter((key) => isVolatile(source[key]));
	if (volatileKeys.length === 0) return base;
	const out = Object.create(Object.getPrototypeOf(base));
	for (const key of Object.keys(base)) Object.defineProperty(out, key, {
		enumerable: true,
		configurable: true,
		get: () => volatileKeys.includes(key) ? unwrapVolatile(source[key]) : base[key]
	});
	return out;
}
/**
* Shallow copy with every top-level reference resolved, and object/array values swept one level
* deeper. That is enough for this plugin's config: only flat scalars are ever marked volatile.
*/
function unwrapConfig(input) {
	const raw = input && typeof input === "object" ? input : {};
	const out = {};
	for (const [key, value] of Object.entries(raw)) {
		if (isVolatile(value)) {
			out[key] = value.get();
			continue;
		}
		if (Array.isArray(value)) {
			out[key] = value.map((item) => isVolatile(item) ? item.get() : item);
			continue;
		}
		if (value && typeof value === "object" && !isVolatile(value)) {
			const nested = {};
			let changed = false;
			for (const [innerKey, innerValue] of Object.entries(value)) if (isVolatile(innerValue)) {
				nested[innerKey] = innerValue.get();
				changed = true;
			} else nested[innerKey] = innerValue;
			out[key] = changed ? nested : value;
			continue;
		}
		out[key] = value;
	}
	return out;
}
//#endregion
export { VOLATILE_WRITE, createVolatile, isVolatile, liveConfig, unwrapConfig, unwrapVolatile };
