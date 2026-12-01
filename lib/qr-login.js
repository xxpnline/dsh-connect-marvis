import { CODES, MarvisError } from "./errors.js";
import { CLOUD_LOGIN_AUTHORIZE_QQ, CLOUD_LOGIN_AUTHORIZE_WX } from "./cloud-accounts.js";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
//#region src/qr-login.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* QR sign-in: the console shows a scannable code, the phone approves, the account lands in the
* vault — no copy-paste of callback URLs.
*
* ── Why a browser at all ─────────────────────────────────────────────────────────────────
* QQ and WeChat both refuse to render their login QR without a real browser: the QR is painted
* by a script inside a cross-origin iframe (`xui.ptlogin2.qq.com` for QQ, `open.weixin.qq.com`
* for WeChat) and that same page polls for approval. Re-implementing the protocol would mean
* impersonating two OAuth front-ends and tracking their changes; driving a real Chromium keeps
* that contract with the vendor instead of with us.
*
* ── The one trick that makes it work ─────────────────────────────────────────────────────
* Once the phone approves, the page navigates to `…/marvis_oauth?code=…`. If that navigation
* reaches the network the endpoint consumes the code (it is single-use) and we lose it. So the
* browser runs with `--host-resolver-rules=MAP yybadaccess.3g.qq.com 127.0.0.1:1`: the
* navigation still happens — the address bar ends up holding the code — but the request fails
* with ERR_CONNECTION_REFUSED and nothing is consumed. We read the URL from the debugger, then
* exchange it ourselves with a real device guid, which is what the endpoint actually requires
* (`-109 RC_PARAMS_INVALID` without that header, `-107` with a wrong code).
*
* ── Failure is normal here ──────────────────────────────────────────────────────────────
* No Chromium installed, a headless build that cannot paint the widget, a scan that takes longer
* than the code lives: all of these are reported as a phase + reason the console can show, and
* the paste-the-callback path keeps working exactly as before.
*/
/** How often the debugger is asked whether the callback has landed. */
const QR_POLL_MS = 600;
/** How long a round stays open; the upstream code itself dies in about five minutes. */
const QR_LIFETIME_MS = 24e4;
const QQ_APP_ID = "1903794758";
const WX_APP_ID = "wxb650708317d56f88";
const CLOUD_LOGIN_CALLBACK = "https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth";
/** The callback host that must never be reached; its requests die on port 1. */
const CALLBACK_HOST = "yybadaccess.3g.qq.com";
/**
* Where a Chromium-family browser tends to live.
*
* The original list only covered machine-wide Windows installs plus two Linux paths, so a
* per-user Chrome (no admin rights — the common case on a locked-down machine) had no QR login
* at all, and the UI has no way to pass `browserPath`, so there was no workaround either.
* Order is "most likely first"; the first entry that exists wins.
*/
const CHROME_CANDIDATES = [
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
	"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
	"C:/Program Files/Microsoft/Edge/Application/msedge.exe",
	"%LOCALAPPDATA%/Google/Chrome/Application/chrome.exe",
	"%LOCALAPPDATA%/Microsoft/Edge/Application/msedge.exe",
	"/usr/bin/google-chrome",
	"/usr/bin/chromium",
	"/usr/bin/chromium-browser",
	"/usr/bin/microsoft-edge",
	"/opt/homebrew/bin/chromium",
	"/opt/homebrew/bin/google-chrome",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
	"/Applications/Chromium.app/Contents/MacOS/Chromium"
];
const sessions = /* @__PURE__ */ new Map();
/**
* How many sign-in rounds may be open at once (v1.24.15 R26).
*
* Each round is a headless Chromium with its own profile directory (measured ~11 MB) plus a
* debugger port. The console opens one at a time, so a larger number only ever comes from a
* client that starts rounds and walks away — the poll loop then keeps a browser alive for the
* full four-minute lifetime, and nothing reclaims the profile until the process exits. Two is
* "one in the panel, one retry"; beyond that it is a leak with a nicer name.
*/
const QR_MAX_SESSIONS = 2;
/** Rounds that are still open: not done, not expired, not faded to failed. */
function isOpen(session) {
	const phase = session.view.phase;
	return (phase === "pending" || phase === "scanned") && !session.closing;
}
const removeDir = (path) => rmSync(path, {
	recursive: true,
	force: true
});
/**
* Test seam: the retry loop cannot be provoked with a real locked directory on Windows (a plain
* open file handle does not deny deletion), so the remover is injectable instead of mocking fs.
*/
function sweepProfileForTest(dir, remove = removeDir) {
	sweepProfile(dir, 0, remove);
}
function sweepProfile(dir, attempt = 0, remove = removeDir) {
	try {
		remove(dir);
		return;
	} catch {
		if (attempt >= 12) return;
	}
	const timer = setTimeout(() => sweepProfile(dir, attempt + 1, remove), 400);
	if (typeof timer.unref === "function") timer.unref();
}
/** Best-effort sweep of every profile a crashed or restarted host left behind. */
/**
* Which open rounds a new one has to displace (v1.24.15).
*
* Oldest deadline first: a round that was opened earlier expires earlier, so evicting it costs
* the least. The result is empty while there is still room, which is the only case the console
* ever hits. Kept pure — this is the rule, and a test that has to start a browser to check it is
* a test that quietly stops running.
*/
function overCapVictims(open, max = 2) {
	const ceiling = Number.isFinite(max) && max >= 1 ? Math.floor(max) : 2;
	if (open.length < ceiling) return [];
	return [...open].sort((left, right) => left.deadline - right.deadline).slice(0, open.length - ceiling + 1).map((entry) => entry.id);
}
/** Rounds that are currently holding a browser. Exported for the cap test and the console. */
function openQrSessions() {
	return [...sessions.values()].filter((session) => isOpen(session)).length;
}
function sweepQrProfiles(root = tmpdir()) {
	let removed = 0;
	let names = [];
	try {
		names = readdirSync(root);
	} catch {
		return 0;
	}
	for (const name of names) {
		if (!name.startsWith("marvis-qr-")) continue;
		sweepProfile(join(root, name));
		removed += 1;
	}
	return removed;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
* Expand the `%NAME%` placeholders the candidate table uses.
*
* Only two names appear there, so they are read literally — the environment gate forbids a
* computed key (`process.env[name]`) for good reason, and a helper that reads anything is
* exactly the shape it is built to catch. An unset name keeps its placeholder, which the caller
* then skips.
*/
function expandEnv(pattern) {
	const slash = (value) => value.replace(/\\/g, "/");
	return pattern.replace(/%LOCALAPPDATA%/g, () => {
		const value = process.env.LOCALAPPDATA;
		return typeof value === "string" && value ? slash(value) : "%LOCALAPPDATA%";
	}).replace(/%ProgramFiles%/g, () => {
		const value = process.env.ProgramFiles;
		return typeof value === "string" && value ? slash(value) : "%ProgramFiles%";
	});
}
function findBrowser(explicit) {
	if (explicit) {
		const expanded = expandEnv(explicit);
		if (existsSync(expanded)) return expanded;
		throw new MarvisError(CODES.CLOUD_UNAVAILABLE, { detail: `browser not found: ${explicit}` });
	}
	for (const candidate of CHROME_CANDIDATES) {
		const expanded = expandEnv(candidate);
		if (expanded.includes("%")) continue;
		if (existsSync(expanded)) return expanded;
	}
	throw new MarvisError(CODES.CLOUD_UNAVAILABLE, { detail: "no Chromium-family browser found; pass browserPath or paste the callback URL instead" });
}
function authorizeUrlFor(loginType, state) {
	if (loginType === "WX") return `${CLOUD_LOGIN_AUTHORIZE_WX}?${new URLSearchParams({
		appid: WX_APP_ID,
		redirect_uri: `${CLOUD_LOGIN_CALLBACK}?login_type=WX`,
		response_type: "code",
		scope: "snsapi_login",
		state
	}).toString()}#wechat_redirect`;
	return `${CLOUD_LOGIN_AUTHORIZE_QQ}?${new URLSearchParams({
		response_type: "code",
		client_id: QQ_APP_ID,
		redirect_uri: `${CLOUD_LOGIN_CALLBACK}?login_type=QC`,
		state,
		scope: "snsapi_login"
	}).toString()}`;
}
/** `<port>/json/list` on the throwaway browser: page URL and debugger socket. */
async function debuggerTargets(port) {
	const controller = new AbortController();
	const killer = setTimeout(() => controller.abort(), 2e3);
	try {
		const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal });
		if (!response.ok) return [];
		const parsed = await response.json();
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	} finally {
		clearTimeout(killer);
	}
}
/** The `code` in the callback address, if the page has reached it. */
function callbackFromUrl(url) {
	if (!url.includes("/marvis_oauth") || !url.includes("code=")) return {
		callback: "",
		code: ""
	};
	const query = url.slice(url.indexOf("?") + 1).split("#")[0] ?? "";
	const code = new URLSearchParams(query).get("code") ?? "";
	return code ? {
		callback: url,
		code
	} : {
		callback: "",
		code: ""
	};
}
function stop(session) {
	if (session.view.phase !== "pending" && session.view.phase !== "scanned") session.deadline = Math.min(session.deadline, Date.now());
	if (session.timer) {
		clearTimeout(session.timer);
		session.timer = null;
	}
	const child = session.child;
	session.child = null;
	if (child && child.exitCode === null) try {
		child.kill();
	} catch {}
	sweepProfile(session.profile);
}
function closeQrSession(id) {
	const session = sessions.get(id);
	if (!session) return;
	session.closing = true;
	stop(session);
	sessions.delete(id);
}
function closeAllQrSessions() {
	for (const id of [...sessions.keys()]) closeQrSession(id);
}
function readQrSession(id) {
	const session = sessions.get(id);
	if (!session) return null;
	const remainingMs = Math.max(0, session.deadline - Date.now());
	return {
		...session.view,
		remainingMs
	};
}
function listQrSessions() {
	return [...sessions.keys()].map((id) => readQrSession(id)).filter((view) => view !== null);
}
/**
* The device id this round was opened with. The exchange must quote the same value the round
* was authorised under, so the route reads it from here rather than inventing a new one.
*/
function qrSessionGuid(id) {
	return sessions.get(id)?.guid ?? "";
}
function markQrSessionDone(id) {
	const session = sessions.get(id);
	if (!session) return;
	session.view = {
		...session.view,
		phase: "done",
		qr: ""
	};
	stop(session);
}
function fade(session, phase, reason) {
	session.view = {
		...session.view,
		phase,
		reason,
		qr: ""
	};
	stop(session);
}
/** Connect once to the page and keep asking for the QR until it paints or the budget runs out. */
async function grabQr(port, session) {
	const deadline = Date.now() + 15e3;
	while (Date.now() < deadline && !session.closing) {
		const page = (await debuggerTargets(port)).find((target) => target.type === "page");
		const url = typeof page?.webSocketDebuggerUrl === "string" ? page.webSocketDebuggerUrl : "";
		if (url) {
			const shot = await shootQr(url);
			if (shot) return shot;
		}
		await sleep(700);
	}
	return "";
}
async function shootQr(debuggerUrl) {
	return await new Promise((resolve) => {
		let settled = false;
		const socket = new WebSocket(debuggerUrl);
		let seq = 0;
		const pending = /* @__PURE__ */ new Map();
		const contexts = [];
		const done = (value) => {
			if (settled) return;
			settled = true;
			clearTimeout(guard);
			try {
				socket.close();
			} catch {}
			resolve(value);
		};
		const guard = setTimeout(() => done(""), 9e3);
		const send = (method, params = {}) => new Promise((res) => {
			const id = ++seq;
			pending.set(id, res);
			try {
				socket.send(JSON.stringify({
					id,
					method,
					params
				}));
			} catch {
				done("");
			}
		});
		const evaluate = async (expression, contextId) => {
			const params = {
				expression,
				returnByValue: true
			};
			if (contextId !== void 0) params.contextId = contextId;
			return (await send("Runtime.evaluate", params)).result?.result?.value;
		};
		socket.onmessage = (event) => {
			let message;
			try {
				message = JSON.parse(String(event.data));
			} catch {
				return;
			}
			if (typeof message.id === "number") {
				const waiter = pending.get(message.id);
				if (waiter) {
					pending.delete(message.id);
					waiter(message);
				}
				return;
			}
			if (message.method === "Runtime.executionContextCreated") {
				const params = message.params;
				if (params?.context) contexts.push(params.context);
			}
		};
		socket.onerror = () => done("");
		socket.onopen = () => {
			(async () => {
				await send("Runtime.enable");
				await sleep(900);
				let box = null;
				for (const context of contexts) {
					if (!/ptlogin2|weixin/i.test(String(context.origin ?? ""))) continue;
					const found = await evaluate(`(() => {
               const imgs = Array.from(document.images || [])
               const qr = imgs.find(i => /ptqrshow|qrcode|qrconnect/i.test(String(i.src)) && i.naturalWidth > 40)
               if (!qr) return null
               const r = qr.getBoundingClientRect()
               return { x: r.x, y: r.y, width: r.width, height: r.height }
             })()`, Number(context.id));
					if (!found || typeof found.width !== "number" || found.width < 20) continue;
					box = {
						x: Number(found.x ?? 0),
						y: Number(found.y ?? 0),
						width: Math.round(found.width),
						height: Math.round(typeof found.height === "number" ? found.height : found.width)
					};
					break;
				}
				if (!box) return done("");
				const frame = await evaluate(`(() => {
             const frames = Array.from(document.querySelectorAll('iframe'))
               .map(f => f.getBoundingClientRect()).filter(r => r.width > 40)
             return frames.length ? { x: frames[0].x, y: frames[0].y } : null
           })()`);
				const data = (await send("Page.captureScreenshot", {
					format: "png",
					clip: {
						x: Math.max(0, Math.round(Number(frame?.x ?? 0) + box.x)),
						y: Math.max(0, Math.round(Number(frame?.y ?? 0) + box.y)),
						width: box.width,
						height: box.height,
						scale: 4
					}
				})).result?.data;
				done(typeof data === "string" && data ? `data:image/png;base64,${data}` : "");
			})().catch(() => done(""));
		};
	});
}
function watch(session) {
	const step = async () => {
		if (session.closing) return;
		if (Date.now() > session.deadline) {
			fade(session, "expired", "the code expired before it was scanned");
			return;
		}
		const targets = await debuggerTargets(session.port);
		for (const target of targets) {
			const found = callbackFromUrl(String(target.url ?? ""));
			if (!found.code) continue;
			session.view = {
				...session.view,
				phase: "scanned",
				callback: found.callback,
				qr: ""
			};
			stop(session);
			return;
		}
		session.timer = setTimeout(() => {
			step();
		}, 600);
	};
	session.timer = setTimeout(() => {
		step();
	}, 600);
}
/**
* Start a round: launch the throwaway browser, grab the QR, and watch for the callback. The
* session stays readable until `closeQrSession` runs or the lifetime ends.
*/
async function startQrSession(loginType, options = {}) {
	if (loginType !== "QC" && loginType !== "WX") throw new MarvisError(CODES.CONFIG, { detail: "loginType must be QC or WX" });
	const browserPath = findBrowser(options.browserPath);
	const profile = mkdtempSync(join(options.profileRoot ?? tmpdir(), "marvis-qr-"));
	const state = randomBytes(6).toString("hex");
	const guid = randomBytes(16).toString("hex");
	const id = `qr_${state}`;
	const open = [...sessions.entries()].filter(([, value]) => isOpen(value));
	for (const staleId of overCapVictims(open.map(([id, value]) => ({
		id,
		deadline: value.deadline
	})))) {
		const victim = sessions.get(staleId);
		if (!victim) continue;
		fade(victim, "expired", "superseded by a newer sign-in round");
		sessions.delete(staleId);
	}
	const lifetime = options.lifetimeMs ?? 24e4;
	const port = 9300 + Math.floor(Math.random() * 400);
	const child = spawn(browserPath, [
		"--headless=new",
		`--remote-debugging-port=${port}`,
		`--user-data-dir=${profile}`,
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-extensions",
		"--window-size=520,700",
		"--force-device-scale-factor=3",
		`--host-resolver-rules=MAP ${CALLBACK_HOST} 127.0.0.1:1`,
		authorizeUrlFor(loginType, state)
	], {
		stdio: "ignore",
		windowsHide: true
	});
	const session = {
		view: {
			id,
			loginType,
			phase: "pending",
			qr: "",
			callback: "",
			reason: "",
			remainingMs: lifetime
		},
		child,
		profile,
		port,
		deadline: Date.now() + lifetime,
		timer: null,
		closing: false,
		guid
	};
	sessions.set(id, session);
	child.on("error", (error) => {
		fade(session, "failed", String(error.message || error));
	});
	const qr = await grabQr(port, session);
	if (!qr) fade(session, "failed", "the sign-in page never painted a QR code");
	else {
		session.view = {
			...session.view,
			qr
		};
		watch(session);
	}
	return readQrSession(id) ?? session.view;
}
//#endregion
export { QR_LIFETIME_MS, QR_MAX_SESSIONS, QR_POLL_MS, authorizeUrlFor, callbackFromUrl, closeAllQrSessions, closeQrSession, findBrowser, listQrSessions, markQrSessionDone, openQrSessions, overCapVictims, qrSessionGuid, readQrSession, startQrSession, sweepProfileForTest, sweepQrProfiles };
