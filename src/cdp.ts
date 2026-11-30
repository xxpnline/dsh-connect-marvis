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
import { CODES, MarvisError } from './errors.js'
import { isRecord } from './util.js'

const DEFAULT_CDP_PORT = 9222
const DEFAULT_TIMEOUT = 5000

/** A target entry as returned by `/json/list`; fields beyond the known ones stay unknown. */
interface CdpTarget {
  id?: string
  type?: string
  title?: string
  url?: string
  webSocketDebuggerUrl?: string
  [key: string]: unknown
}

/**
 * A page target narrowed by `pickPageTarget`: it always carries an inspector URL, so
 * `evaluate(target.webSocketDebuggerUrl, ...)` needs no non-null assertion.
 */
interface CdpPageTarget extends CdpTarget {
  webSocketDebuggerUrl: string
}

/** `fetch` with an AbortSignal timeout, translating network failures into MarvisError. */
async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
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
    throw new MarvisError(CODES.UNREACHABLE, { detail: `cdp ${err && isRecord(err) && err.name === 'AbortError' ? 'timeout' : String(isRecord(err) ? err.message ?? err : err)}`, cause: err })
  } finally {
    clearTimeout(timer)
  }
}

interface CdpOptions {
  cdpPort?: number
  timeoutMs?: number
}

async function listTargetsInner({ cdpPort = DEFAULT_CDP_PORT, timeoutMs = DEFAULT_TIMEOUT }: CdpOptions = {}): Promise<unknown> {
  const targets = await fetchJson(`http://127.0.0.1:${cdpPort}/json/list`, timeoutMs)
  if (!Array.isArray(targets)) throw new MarvisError(CODES.UNREACHABLE, { detail: 'cdp /json/list did not return an array' })
  return targets
}

export async function listTargets(options: CdpOptions = {}): Promise<CdpTarget[]> {
  const targets = await listTargetsInner(options)
  return (targets as unknown[]).filter((t): t is CdpTarget => isRecord(t)) as CdpTarget[]
}

/** Prefer Marvis' page target; fall back to the first page with an inspector URL. */
export function pickPageTarget(targets: CdpTarget[] | null | undefined): CdpPageTarget | undefined {
  const pages = (targets ?? []).filter(
    (t): t is CdpPageTarget => Boolean(t) && t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string',
  )
  return pages.find((t) => /marvis-client\.yyb\.qq\.com|^Marvis$/i.test(`${t.url} ${t.title}`)) ?? pages[0]
}

/** Guard the untrusted `JSON.parse` result of a CDP frame. */
function isCdpFrame(value: unknown): value is CdpFrame {
  return isRecord(value)
}

interface CdpExceptionDetails {
  text?: string
  exception?: { description?: string }
}

interface CdpFrame {
  id?: number
  result?: {
    result?: { value?: unknown }
    exceptionDetails?: CdpExceptionDetails
  }
  error?: { message?: string }
}

interface EvaluateOptions {
  timeoutMs?: number
}

export function evaluate(webSocketDebuggerUrl: string, expression: string, { timeoutMs = DEFAULT_TIMEOUT }: EvaluateOptions = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(webSocketDebuggerUrl)
    let settled = false
    const timer = setTimeout(() => finish(new MarvisError(CODES.TIMEOUT, { detail: 'cdp evaluate timeout' })), timeoutMs)
    function finish(err: MarvisError | null, value?: unknown): void {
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
    ws.addEventListener('message', (message: MessageEvent) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(String(message.data))
      } catch {
        return
      }
      if (!isCdpFrame(parsed)) return
      const frame: CdpFrame = parsed
      if (frame.id !== 1) return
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

interface GatewayInfo {
  host: string
  port: number
  token: string
}

interface PortInfo {
  host?: string
  port?: number
  token?: string
  gateway?: unknown
  [key: string]: unknown
}

interface DiscoverResult {
  gateway: GatewayInfo
  ports: Record<string, PortInfo>
  targetUrl: string
}

interface ServicePortsResponse {
  gateway?: { host?: unknown; port?: unknown; token?: unknown }
  [key: string]: unknown
}

/** Narrow the unknown `evaluate()` result into the service-ports payload shape. */
function isServicePorts(value: unknown): value is ServicePortsResponse {
  return isRecord(value)
}

/** Narrow a service's port descriptor; used only for the gateway entry. */
function isPortInfo(value: unknown): value is PortInfo {
  return isRecord(value)
}

/**
 * Discover the gateway endpoint through Marvis' renderer.
 */
export async function discoverServicePorts({ cdpPort = DEFAULT_CDP_PORT, timeoutMs = DEFAULT_TIMEOUT }: CdpOptions = {}): Promise<DiscoverResult> {
  const targets = await listTargets({ cdpPort, timeoutMs })
  const target = pickPageTarget(targets)
  if (!target) throw new MarvisError(CODES.UNREACHABLE, { detail: 'cdp has no Marvis page target' })
  const ports = await evaluate(
    target.webSocketDebuggerUrl,
    'window.marvis && typeof window.marvis.getServicePorts === "function" ? window.marvis.getServicePorts() : null',
    { timeoutMs },
  )
  if (!isServicePorts(ports)) {
    throw new MarvisError(CODES.AUTH, { detail: 'window.marvis.getServicePorts() returned no gateway token' })
  }
  const gateway = ports.gateway
  if (!isPortInfo(gateway) || !gateway.port || !gateway.token) {
    throw new MarvisError(CODES.AUTH, { detail: 'window.marvis.getServicePorts() returned no gateway token' })
  }
  return {
    gateway: {
      host: typeof gateway.host === 'string' && gateway.host ? gateway.host : '127.0.0.1',
      port: Number(gateway.port),
      token: String(gateway.token),
    },
    ports: ports as unknown as Record<string, PortInfo>,
    targetUrl: target.url ?? '',
  }
}
