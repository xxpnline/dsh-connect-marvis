/**
 * U66–U69: close-code classification (M6 R2).
 *
 * Gate 0 proved a refused socket usually reports no close code at all (bad token →
 * `opened=false`), so 1005 ("no status received") is the one close code that can stand in for
 * a refused handshake; it maps to AUTH. Everything else — including the 1006 that ends a
 * healthy turn — stays TRANSPORT so a normal end-of-turn close is never reported as an auth
 * failure.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Gateway } from '../.v2-test/targets/gateway.js'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'

class FakeSocket {
  static instances = []
  constructor(url) {
    this.url = url
    this.closed = false
    this.sent = []
    this.listeners = new Map()
    FakeSocket.instances.push(this)
  }
  addEventListener(type, cb) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(cb)
  }
  send(data) {
    this.sent.push(data)
  }
  close() {
    this.closed = true
  }
  emit(type, event = {}) {
    for (const cb of this.listeners.get(type) ?? []) cb(event)
  }
}

function makeGateway() {
  FakeSocket.instances = []
  return new Gateway({ host: '127.0.0.1', port: 10123, token: 'tok-test-0000', webSocketImpl: FakeSocket, connectTimeoutMs: 2000, ackTimeoutMs: 5000 })
}

test('U66 close before open with 1005 rejects MARVIS_AUTH', async () => {
  const gateway = makeGateway()
  const connecting = gateway.connect()
  const socket = FakeSocket.instances.at(-1)
  socket.emit('close', { code: 1005 })
  await assert.rejects(connecting, (err) => err instanceof MarvisError && err.code === CODES.AUTH)
})

test('U67 close before open with 1006 rejects MARVIS_TRANSPORT', async () => {
  const gateway = makeGateway()
  const connecting = gateway.connect()
  const socket = FakeSocket.instances.at(-1)
  socket.emit('close', { code: 1006 })
  await assert.rejects(connecting, (err) => err instanceof MarvisError && err.code === CODES.TRANSPORT)
})

test('U68 a pending ack rejects AUTH when the socket closes with 1005', async () => {
  const gateway = makeGateway()
  const connecting = gateway.connect()
  const socket = FakeSocket.instances.at(-1)
  socket.emit('open')
  await connecting

  const pending = gateway.request('token.wallet', {}, { timeoutMs: 5000 })
  socket.emit('close', { code: 1005 })
  await assert.rejects(pending, (err) => err instanceof MarvisError && err.code === CODES.AUTH)
})

test('U69 a pending ack rejects TRANSPORT when the socket closes with 1006', async () => {
  const gateway = makeGateway()
  const connecting = gateway.connect()
  const socket = FakeSocket.instances.at(-1)
  socket.emit('open')
  await connecting

  const pending = gateway.request('feature.get', {}, { timeoutMs: 5000 })
  socket.emit('close', { code: 1006 })
  await assert.rejects(pending, (err) => err instanceof MarvisError && err.code === CODES.TRANSPORT)
})
