/**
 * Minimal Marvis gateway WebSocket client.
 *
 * One socket per request (measured: a fresh socket costs ~2 ms locally, and per-request
 * isolation makes turn attribution trivial). Acks are matched by requestId; ag_ui frames
 * are pushed to the `onEvent` callback.
 *
 * Auth verdicts do not depend on close codes: Gate 0 proved a bad token yields
 * `opened=false` (health then answers 401) and a healthy socket may close with 1006. The one
 * exception is code 1005 ("no status received"), which happens when the server refuses the
 * handshake without a status — it is classified as `MARVIS_AUTH`. Every other close code is a
 * transport failure. A refused socket is also classified by probing `/health` with the same
 * token → 401 means AUTH.
 */
import { CODES, MarvisError, codeForStatus, fromGatewayError } from './errors.js'
import { ackError, ackOk, ackPayload, gatewayUrl, healthUrl, isAck, isEvent, makeRequest } from './protocol.js'

/**
 * @param {{host?: string, port?: number, token: string, timeoutMs?: number, fetchImpl?: typeof fetch}} input
 */
export async function checkHealth({ host = '127.0.0.1', port = 10123, token, timeoutMs = 5000, fetchImpl = fetch }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(healthUrl({ host, port, token }), { signal: controller.signal })
    if (!res.ok) {
      throw new MarvisError(codeForStatus(res.status), { status: res.status, detail: `health http ${res.status}` })
    }
    const body = await res.json()
    return { code: body?.code ?? 0, agentReady: body?.agent_ready === true, raw: body }
  } catch (err) {
    if (err instanceof MarvisError) throw err
    throw new MarvisError(CODES.UNREACHABLE, {
      detail: err?.name === 'AbortError' ? 'health timeout' : `health ${String(err?.message ?? err)}`,
      cause: err,
    })
  } finally {
    clearTimeout(timer)
  }
}

export class Gateway {
  /**
   * @param {{host?: string, port?: number, token: string, connectTimeoutMs?: number,
   *          ackTimeoutMs?: number, idleTimeoutMs?: number, webSocketImpl?: any}} options
   */
  constructor({ host = '127.0.0.1', port = 10123, token, connectTimeoutMs = 10000, ackTimeoutMs = 15000, idleTimeoutMs = 60000, webSocketImpl = globalThis.WebSocket }) {
    this.host = host
    this.port = port
    this.token = token
    this.connectTimeoutMs = connectTimeoutMs
    this.ackTimeoutMs = ackTimeoutMs
    this.idleTimeoutMs = idleTimeoutMs
    this.WebSocketImpl = webSocketImpl
    this.ws = null
    this.pending = new Map()
    this.onEvent = null
    this.onClose = null
    this.closed = false
  }

  /** Open the socket; rejects with AUTH/UNREACHABLE/TRANSPORT classified via /health. */
  connect() {
    return new Promise((resolve, reject) => {
      let settled = false
      const fail = (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          this.ws?.close()
        } catch {
          /* ignore */
        }
        reject(err)
      }
      const timer = setTimeout(() => fail(new MarvisError(CODES.TIMEOUT, { detail: 'gateway connect timeout' })), this.connectTimeoutMs)
      let ws
      try {
        ws = new this.WebSocketImpl(gatewayUrl({ host: this.host, port: this.port, token: this.token }))
      } catch (err) {
        fail(new MarvisError(CODES.UNREACHABLE, { detail: String(err?.message ?? err), cause: err }))
        return
      }
      this.ws = ws
      ws.addEventListener('open', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(this)
      })
      ws.addEventListener('message', (message) => this._onMessage(message))
      ws.addEventListener('error', () => {
        if (!settled) {
          // Socket refused: classify with /health using the same token (401 → AUTH).
          checkHealth({ host: this.host, port: this.port, token: this.token })
            .then(() => fail(new MarvisError(CODES.TRANSPORT, { detail: 'socket refused but gateway health is OK' })))
            .catch((err) => fail(err instanceof MarvisError ? err : new MarvisError(CODES.UNREACHABLE, { detail: String(err) })))
        }
      })
      ws.addEventListener('close', (event) => {
        this.closed = true
        const code = event?.code
        // 1005 = "no status received": the only close code that can stand in for a refused
        // handshake. Classify it as AUTH (same bucket as HTTP 401 / connect failure); every
        // other close code stays a transport problem. 1006 after a healthy run remains
        // TRANSPORT, so a normal end-of-turn close is never misread as an auth failure.
        const reason = code === 1005 ? CODES.AUTH : CODES.TRANSPORT
        for (const [, waiter] of this.pending) {
          clearTimeout(waiter.timer)
          waiter.reject(new MarvisError(reason, { detail: `socket closed (${code ?? 'unknown'})` }))
        }
        this.pending.clear()
        if (!settled) {
          fail(new MarvisError(reason, { detail: `socket closed before open (${code ?? 'unknown'})` }))
          return
        }
        if (this.onClose) this.onClose(event)
      })
    })
  }

  /** @param {MessageEvent} message */
  _onMessage(message) {
    let frame
    try {
      frame = JSON.parse(String(message.data))
    } catch {
      return
    }
    if (isAck(frame)) {
      const waiter = this.pending.get(frame.requestId)
      if (!waiter) return
      this.pending.delete(frame.requestId)
      clearTimeout(waiter.timer)
      if (ackOk(frame)) waiter.resolve({ ack: frame.data, payload: ackPayload(frame) })
      else waiter.reject(fromGatewayError(ackError(frame)))
      return
    }
    if (isEvent(frame) && this.onEvent) {
      try {
        this.onEvent(frame)
      } catch {
        /* consumer errors must not kill the socket reader */
      }
    }
  }

  /**
   * @param {string} event
   * @param {Record<string, unknown>} payload
   * @param {{timeoutMs?: number}} [options]
   */
  request(event, payload = {}, { timeoutMs = this.ackTimeoutMs } = {}) {
    if (!this.ws || this.closed) return Promise.reject(new MarvisError(CODES.TRANSPORT, { detail: 'request on closed socket' }))
    const frame = makeRequest(event, payload)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(frame.requestId)
        reject(new MarvisError(CODES.TIMEOUT, { detail: `${event} ack timeout` }))
      }, timeoutMs)
      this.pending.set(frame.requestId, { resolve, reject, timer, event })
      try {
        this.ws.send(JSON.stringify(frame))
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(frame.requestId)
        reject(new MarvisError(CODES.TRANSPORT, { detail: String(err?.message ?? err), cause: err }))
      }
    })
  }

  close() {
    this.closed = true
    try {
      this.ws?.close()
    } catch {
      /* ignore */
    }
  }
}
