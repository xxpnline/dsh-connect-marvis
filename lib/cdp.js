/**
 * Chrome DevTools Protocol client for the Marvis desktop app.
 *
 * We only ever READ `window.marvis.getServicePorts()` from Marvis' own page — no page
 * mutation, no cookie access, no history. CDP is loopback-only (`127.0.0.1:<cdpPort>`).
 */
import { CODES, MarvisError } from './errors.js'

const DEFAULT_CDP_PORT = 9222
const DEFAULT_TIMEOUT = 5000

/** `fetch` with an AbortSignal timeout, translating network failures into MarvisError. */
async function fetchJson(url, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (res.status === 401 || res.status === 403) {
      throw new MarvisError(CODES.AUTH, { status: res.status, detail: `cdp http ${res.status}` })
    }
    if (!res.ok) {
      throw new MarvisError(CODES.UNREACHABLE, { status: res.status, detail: `cdp http ${res.status}` })
    }
    return await res.json()
  } catch (err) {
    if (err instanceof MarvisError) throw err
    throw new MarvisError(CODES.UNREACHABLE, { detail: `cdp ${err?.name === 'AbortError' ? 'timeout' : String(err?.message ?? err)}`, cause: err })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param {{cdpPort?: number, timeoutMs?: number}} [options]
 * @returns {Promise<Array<any>>}
 */
export async function listTargets({ cdpPort = DEFAULT_CDP_PORT, timeoutMs = DEFAULT_TIMEOUT } = {}) {
  const targets = await fetchJson(`http://127.0.0.1:${cdpPort}/json/list`, timeoutMs)
  if (!Array.isArray(targets)) throw new MarvisError(CODES.UNREACHABLE, { detail: 'cdp /json/list did not return an array' })
  return targets
}

/** Prefer Marvis' page target; fall back to any page with an inspector URL. */
export function pickPageTarget(targets) {
  const pages = (targets ?? []).filter((t) => t && t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string')
  return pages.find((t) => /marvis-client\.yyb\.qq\.com|^Marvis$/i.test(`${t.url} ${t.title}`)) ?? pages[0]
}

/**
 * Evaluate an expression in a page target and return its JSON value.
 * @param {string} webSocketDebuggerUrl
 * @param {string} expression
 * @param {{timeoutMs?: number}} [options]
 */
export function evaluate(webSocketDebuggerUrl, expression, { timeoutMs = DEFAULT_TIMEOUT } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(webSocketDebuggerUrl)
    let settled = false
    const timer = setTimeout(() => finish(new MarvisError(CODES.TIMEOUT, { detail: 'cdp evaluate timeout' })), timeoutMs)
    function finish(err, value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        /* already closed */
      }
      if (err) reject(err)
      else resolve(value)
    }
    ws.addEventListener('open', () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true, allowUnsafeEvalBlockedByCSP: true },
        }),
      )
    })
    ws.addEventListener('message', (message) => {
      let frame
      try {
        frame = JSON.parse(String(message.data))
      } catch {
        return
      }
      if (frame?.id !== 1) return
      if (frame.error) {
        finish(new MarvisError(CODES.UNREACHABLE, { detail: `cdp ${frame.error.message ?? 'evaluate failed'}` }))
        return
      }
      if (frame.result?.exceptionDetails) {
        const details = frame.result.exceptionDetails
        finish(new MarvisError(CODES.UNREACHABLE, { detail: `cdp exception ${details.text ?? details.exception?.description ?? ''}` }))
        return
      }
      finish(null, frame.result?.result?.value)
    })
    ws.addEventListener('error', () => finish(new MarvisError(CODES.UNREACHABLE, { detail: 'cdp socket error' })))
    ws.addEventListener('close', () => finish(new MarvisError(CODES.UNREACHABLE, { detail: 'cdp socket closed before a reply' })))
  })
}

/**
 * Discover the gateway endpoint through Marvis' renderer.
 * @param {{cdpPort?: number, timeoutMs?: number}} [options]
 * @returns {Promise<{gateway: {host: string, port: number, token: string}, ports: Record<string, any>, targetUrl: string}>}
 */
export async function discoverServicePorts({ cdpPort = DEFAULT_CDP_PORT, timeoutMs = DEFAULT_TIMEOUT } = {}) {
  const targets = await listTargets({ cdpPort, timeoutMs })
  const target = pickPageTarget(targets)
  if (!target) throw new MarvisError(CODES.UNREACHABLE, { detail: 'cdp has no Marvis page target' })
  const ports = await evaluate(
    target.webSocketDebuggerUrl,
    'window.marvis && typeof window.marvis.getServicePorts === "function" ? window.marvis.getServicePorts() : null',
    { timeoutMs },
  )
  const gateway = ports?.gateway
  if (!gateway || !gateway.port || !gateway.token) {
    throw new MarvisError(CODES.AUTH, { detail: 'window.marvis.getServicePorts() returned no gateway token' })
  }
  return {
    gateway: {
      host: typeof gateway.host === 'string' && gateway.host ? gateway.host : '127.0.0.1',
      port: Number(gateway.port),
      token: String(gateway.token),
    },
    ports,
    targetUrl: target.url ?? '',
  }
}
