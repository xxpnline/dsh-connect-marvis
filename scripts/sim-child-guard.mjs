/**
 * Child-process network guard for the P4 headless scenario.
 *
 * The simulation's parent process cannot see sockets opened by a `spawn`ed DSH child,
 * so the parent-side guard would report "zero real requests" merely because it is blind.
 * This module is preloaded into the child with `--import`; it records every fetch and
 * WebSocket target, and writes the log to `SIM_CHILD_NETLOG` on exit.
 *
 * It records rather than blocks: the DSH host may legitimately touch unrelated loopback
 * endpoints during startup, and blocking those would make the scenario fail for reasons
 * unrelated to the plugin. The evidence we need is "which hosts did the child contact",
 * not "the child could not contact anything".
 */
import { writeFileSync } from 'node:fs'

const ALLOWED_PORT = Number(process.env.SIM_CHILD_ALLOWED_PORT || 0)
const NETLOG_PATH = process.env.SIM_CHILD_NETLOG || ''
const entries = []

function classify(target) {
  const raw = typeof target === 'string' ? target : target?.url ?? String(target)
  try {
    const url = new URL(raw)
    const defaultPort = url.protocol === 'wss:' ? 443 : 80
    const port = Number(url.port || defaultPort)
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1'
    return {
      url: raw,
      host: url.hostname,
      port,
      mock: local && port === ALLOWED_PORT,
      touched10123: port === 10123,
    }
  } catch {
    return { url: raw, host: null, port: null, mock: false, touched10123: false }
  }
}

function record(kind, target) {
  const entry = { kind, ...classify(target), at: Date.now() }
  entries.push(entry)
  return entry
}

const realFetch = globalThis.fetch
if (typeof realFetch === 'function') {
  globalThis.fetch = (input, init) => {
    record('fetch', input)
    return realFetch(input, init)
  }
}

const RealWebSocket = globalThis.WebSocket
if (typeof RealWebSocket === 'function') {
  globalThis.WebSocket = class GuardedWebSocket extends RealWebSocket {
    constructor(url, protocols) {
      record('ws', url)
      super(url, protocols)
    }
  }
}

let written = false
function flush() {
  if (written || !NETLOG_PATH) return
  written = true
  const mock = entries.filter((entry) => entry.mock).length
  const nonMock = entries.filter((entry) => !entry.mock && !entry.touched10123)
  const touched10123 = entries.some((entry) => entry.touched10123)
  const summary = {
    generatedAt: new Date().toISOString(),
    allowedPort: ALLOWED_PORT,
    total: entries.length,
    mock,
    nonMock: nonMock.length,
    touched10123,
    zeroReal: nonMock.length === 0 && !touched10123,
    entries,
  }
  try {
    writeFileSync(NETLOG_PATH, `${JSON.stringify(summary, null, 2)}\n`)
  } catch {
    /* evidence write must never break the child run */
  }
}

process.on('exit', flush)
process.on('SIGTERM', () => { flush(); process.exit(143) })
process.on('SIGINT', () => { flush(); process.exit(130) })
process.on('beforeExit', flush)
