/**
 * v2 core deep-dive regression suite: daily snapshots, point history, activity log
 * and the gateway WebSocket/health client.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { Gateway, checkHealth } from '../.v2-test/targets/gateway.js'

class FakeSocket {
  constructor(url) {
    this.url = url
    this.listeners = {}
    this.sent = []
    this.closed = false
  }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn) }
  emit(name, event = {}) { for (const fn of this.listeners[name] || []) fn(event) }
  send(text) { this.sent.push(text) }
  close() { this.closed = true; this.emit('close', { code: 1000 }) }
}

test('Q100 checkHealth returns the parsed health payload', async () => {
  const r = await checkHealth({ token: 'tok', fetchImpl: async () => ({ ok: true, json: async () => ({ code: 0, agent_ready: true, extra: 1 }) }) })
  assert.deepEqual(r, { code: 0, agentReady: true, raw: { code: 0, agent_ready: true, extra: 1 } })
})
test('Q101 checkHealth maps HTTP 401 to AUTH', async () => {
  await assert.rejects(() => checkHealth({ fetchImpl: async () => ({ ok: false, status: 401 }) }), (e) => e.code === CODES.AUTH && /health http 401/.test(e.detail))
})
test('Q102 checkHealth maps HTTP 500 to GATEWAY_ERROR', async () => {
  await assert.rejects(() => checkHealth({ fetchImpl: async () => ({ ok: false, status: 500 }) }), (e) => e.code === CODES.GATEWAY_ERROR)
})
test('Q103 checkHealth translates a network error to UNREACHABLE', async () => {
  await assert.rejects(() => checkHealth({ fetchImpl: async () => { throw new Error('offline') } }), (e) => e.code === CODES.UNREACHABLE && /health offline/.test(e.detail))
})
test('Q104 checkHealth treats agent_ready=false as not ready', async () => {
  const r = await checkHealth({ fetchImpl: async () => ({ ok: true, json: async () => ({ code: 7, agent_ready: false }) }) })
  assert.equal(r.agentReady, false)
  assert.equal(r.code, 7)
})
test('Q105 Gateway.connect resolves on the socket open event', async () => {
  const sockets = []
  const g = new Gateway({ webSocketImpl: function (url) { const s = new FakeSocket(url); sockets.push(s); return s } })
  const p = g.connect()
  sockets[0].emit('open')
  assert.equal(await p, g)
  assert.equal(g.closed, false)
})
test('Q106 Gateway.connect encodes the token into the URL', async () => {
  let url
  const g = new Gateway({ host: '127.0.0.1', port: 10123, token: 'a b&c', webSocketImpl: function (u) { url = u; return new FakeSocket(u) } })
  const p = g.connect()
  assert.match(url, /token=a%20b%26c/)
  g.ws.emit('open')
  await p
})
test('Q107 Gateway.connect rejects a pre-open 1005 close with AUTH', async () => {
  const sockets = []
  const g = new Gateway({ webSocketImpl: function () { const s = new FakeSocket('ws://x'); sockets.push(s); return s } })
  const p = g.connect()
  sockets[0].emit('close', { code: 1005 })
  await assert.rejects(p, (e) => e.code === CODES.AUTH && /before open/.test(e.detail))
})
test('Q108 Gateway.connect rejects a pre-open 1006 close with TRANSPORT', async () => {
  const sockets = []
  const g = new Gateway({ webSocketImpl: function () { const s = new FakeSocket('ws://x'); sockets.push(s); return s } })
  const p = g.connect()
  sockets[0].emit('close', { code: 1006 })
  await assert.rejects(p, (e) => e.code === CODES.TRANSPORT)
})
test('Q109 Gateway.connect times out when the socket never opens', async () => {
  const g = new Gateway({ connectTimeoutMs: 5, webSocketImpl: function () { return new FakeSocket('ws://x') } })
  await assert.rejects(g.connect(), (e) => e.code === CODES.TIMEOUT && /connect timeout/.test(e.detail))
})
test('Q110 Gateway.connect classifies a constructor throw as UNREACHABLE', async () => {
  const g = new Gateway({ webSocketImpl: function () { throw new Error('bad url') } })
  await assert.rejects(g.connect(), (e) => e.code === CODES.UNREACHABLE && /bad url/.test(e.detail))
})
test('Q111 Gateway.request rejects when called before connect', async () => {
  const g = new Gateway({ token: 't' })
  await assert.rejects(g.request('x.y'), (e) => e.code === CODES.TRANSPORT && /closed socket/.test(e.detail))
})
function connectedGateway(opts = {}) {
  const sockets = []
  const g = new Gateway({ webSocketImpl: function () { const s = new FakeSocket('ws://x'); sockets.push(s); return s }, ...opts })
  const p = g.connect()
  sockets[0].emit('open')
  return { g, sockets, ready: p.then(() => g) }
}
test('Q112 Gateway.request sends a framed request and resolves an ack', async () => {
  const { g, sockets, ready } = connectedGateway()
  await ready
  const req = g.request('token.wallet', { a: 1 })
  const frame = JSON.parse(sockets[0].sent[0])
  assert.equal(frame.event, 'token.wallet')
  assert.deepEqual(frame.payload, { a: 1 })
  sockets[0].emit('message', { data: JSON.stringify({ type: 'ack', requestId: frame.requestId, data: { ok: true, data: { avail: 1 } } }) })
  assert.deepEqual(await req, { ack: { ok: true, data: { avail: 1 } }, payload: { avail: 1 } })
})
test('Q113 Gateway.request rejects a failed ack via fromGatewayError', async () => {
  const { g, sockets, ready } = connectedGateway()
  await ready
  const req = g.request('bad.call')
  const frame = JSON.parse(sockets[0].sent[0])
  sockets[0].emit('message', { data: JSON.stringify({ type: 'ack', requestId: frame.requestId, data: { ok: false, error: { code: '401', message: 'nope' } } }) })
  await assert.rejects(req, (e) => e.code === CODES.AUTH)
})
test('Q114 Gateway.request ignores unrelated request ids', async () => {
  const { g, sockets, ready } = connectedGateway()
  await ready
  let settledEarly = false
  const req = g.request('x.y', {}, { timeoutMs: 30 })
  req.then(() => { settledEarly = true }, () => {})
  sockets[0].emit('message', { data: JSON.stringify({ type: 'ack', requestId: 'unrelated', data: { ok: true } }) })
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(settledEarly, false, 'an ack for another requestId must not settle this request')
  await assert.rejects(req, (e) => e.code === CODES.TIMEOUT)
})
test('Q115 Gateway.request times out when the ack never arrives', async () => {
  const { g, ready } = connectedGateway()
  await ready
  await assert.rejects(g.request('x.y', {}, { timeoutMs: 5 }), (e) => e.code === CODES.TIMEOUT && /ack timeout/.test(e.detail))
})
test('Q116 Gateway.request rejects pending calls when the socket closes', async () => {
  const { g, sockets, ready } = connectedGateway()
  await ready
  const req = g.request('x.y')
  sockets[0].emit('close', { code: 1006 })
  await assert.rejects(req, (e) => e.code === CODES.TRANSPORT && /socket closed/.test(e.detail))
  assert.equal(g.closed, true)
})
test('Q117 Gateway routes ag_ui events to onEvent and ignores bad JSON', async () => {
  const frames = []
  const { g, sockets, ready } = connectedGateway()
  g.onEvent = (f) => frames.push(f)
  await ready
  const frame = { type: 'event', event: 'ag_ui_event', data: { type: 'TEXT_MESSAGE_CONTENT' } }
  sockets[0].emit('message', { data: JSON.stringify(frame) })
  sockets[0].emit('message', { data: '{bad' })
  assert.deepEqual(frames, [frame])
})
test('Q118 Gateway.close marks the socket closed', async () => {
  const { g, sockets, ready } = connectedGateway()
  await ready
  g.close()
  assert.equal(g.closed, true)
  assert.equal(sockets[0].closed, true)
  await assert.rejects(g.request('x.y'), (e) => e.code === CODES.TRANSPORT)
})
test('Q119 Gateway.connect uses a provided onClose callback after a later close', async () => {
  const sockets = []
  let closed = null
  const g = new Gateway({ webSocketImpl: function () { const s = new FakeSocket('ws://x'); sockets.push(s); return s } })
  g.onClose = (e) => { closed = e }
  const p = g.connect()
  sockets[0].emit('open')
  await p
  sockets[0].emit('close', { code: 1000 })
  assert.deepEqual(closed, { code: 1000 })
})
// ---- end of generated suite ----
