import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
//#region src/cdp.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Chrome DevTools Protocol client for the Marvis desktop app.
*
* We only ever READ `window.marvis.getServicePorts()` from Marvis' own page — no page
* mutation, no cookie access, no history. CDP is loopback-only (`127.0.0.1:<cdpPort>`).
*/
const DEFAULT_CDP_PORT = 9222;
const DEFAULT_TIMEOUT = 5e3;
/** `fetch` with an AbortSignal timeout, translating network failures into MarvisError. */
async function fetchJson(url, timeoutMs) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(url, { signal: controller.signal });
		if (res.status === 401 || res.status === 403) throw new MarvisError(CODES.AUTH, {
			status: res.status,
			detail: `cdp http ${res.status}`
		});
		if (!res.ok) throw new MarvisError(CODES.UNREACHABLE, {
			status: res.status,
			detail: `cdp http ${res.status}`
		});
		return await res.json();
	} catch (err) {
		if (err instanceof MarvisError) throw err;
		throw new MarvisError(CODES.UNREACHABLE, {
			detail: `cdp ${err && isRecord(err) && err.name === "AbortError" ? "timeout" : String(isRecord(err) ? err.message ?? err : err)}`,
			cause: err
		});
	} finally {
		clearTimeout(timer);
	}
}
async function listTargetsInner({ cdpPort = DEFAULT_CDP_PORT, timeoutMs = DEFAULT_TIMEOUT } = {}) {
	const targets = await fetchJson(`http://127.0.0.1:${cdpPort}/json/list`, timeoutMs);
	if (!Array.isArray(targets)) throw new MarvisError(CODES.UNREACHABLE, { detail: "cdp /json/list did not return an array" });
	return targets;
}
async function listTargets(options = {}) {
	return (await listTargetsInner(options)).filter((t) => isRecord(t));
}
/** Prefer Marvis' page target; fall back to the first page with an inspector URL. */
function pickPageTarget(targets) {
	const pages = (targets ?? []).filter((t) => Boolean(t) && t.type === "page" && typeof t.webSocketDebuggerUrl === "string");
	return pages.find((t) => /marvis-client\.yyb\.qq\.com|^Marvis$/i.test(`${t.url} ${t.title}`)) ?? pages[0];
}
/** Guard the untrusted `JSON.parse` result of a CDP frame. */
function isCdpFrame(value) {
	return isRecord(value);
}
function evaluate(webSocketDebuggerUrl, expression, { timeoutMs = DEFAULT_TIMEOUT } = {}) {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(webSocketDebuggerUrl);
		let settled = false;
		const timer = setTimeout(() => finish(new MarvisError(CODES.TIMEOUT, { detail: "cdp evaluate timeout" })), timeoutMs);
		function finish(err, value) {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			try {
				ws.close();
			} catch {}
			if (err) reject(err);
			else resolve(value);
		}
		ws.addEventListener("open", () => {
			ws.send(JSON.stringify({
				id: 1,
				method: "Runtime.evaluate",
				params: {
					expression,
					awaitPromise: true,
					returnByValue: true,
					allowUnsafeEvalBlockedByCSP: true
				}
			}));
		});
		ws.addEventListener("message", (message) => {
			let parsed;
			try {
				parsed = JSON.parse(String(message.data));
			} catch {
				return;
			}
			if (!isCdpFrame(parsed)) return;
			const frame = parsed;
			if (frame.id !== 1) return;
			if (frame.error) {
				finish(new MarvisError(CODES.UNREACHABLE, { detail: `cdp ${frame.error.message ?? "evaluate failed"}` }));
				return;
			}
			if (frame.result?.exceptionDetails) {
				const details = frame.result.exceptionDetails;
				finish(new MarvisError(CODES.UNREACHABLE, { detail: `cdp exception ${details.text ?? details.exception?.description ?? ""}` }));
				return;
			}
			finish(null, frame.result?.result?.value);
		});
		ws.addEventListener("error", () => finish(new MarvisError(CODES.UNREACHABLE, { detail: "cdp socket error" })));
		ws.addEventListener("close", () => finish(new MarvisError(CODES.UNREACHABLE, { detail: "cdp socket closed before a reply" })));
	});
}
/** Narrow the unknown `evaluate()` result into the service-ports payload shape. */
function isServicePorts(value) {
	return isRecord(value);
}
/** Narrow a service's port descriptor; used only for the gateway entry. */
function isPortInfo(value) {
	return isRecord(value);
}
/**
* Discover the gateway endpoint through Marvis' renderer.
*/
async function discoverServicePorts({ cdpPort = DEFAULT_CDP_PORT, timeoutMs = DEFAULT_TIMEOUT } = {}) {
	const target = pickPageTarget(await listTargets({
		cdpPort,
		timeoutMs
	}));
	if (!target) throw new MarvisError(CODES.UNREACHABLE, { detail: "cdp has no Marvis page target" });
	const ports = await evaluate(target.webSocketDebuggerUrl, "window.marvis && typeof window.marvis.getServicePorts === \"function\" ? window.marvis.getServicePorts() : null", { timeoutMs });
	if (!isServicePorts(ports)) throw new MarvisError(CODES.AUTH, { detail: "window.marvis.getServicePorts() returned no gateway token" });
	const gateway = ports.gateway;
	if (!isPortInfo(gateway) || !gateway.port || !gateway.token) throw new MarvisError(CODES.AUTH, { detail: "window.marvis.getServicePorts() returned no gateway token" });
	return {
		gateway: {
			host: typeof gateway.host === "string" && gateway.host ? gateway.host : "127.0.0.1",
			port: Number(gateway.port),
			token: String(gateway.token)
		},
		ports,
		targetUrl: target.url ?? ""
	};
}
//#endregion
export { discoverServicePorts, evaluate, listTargets, pickPageTarget };
