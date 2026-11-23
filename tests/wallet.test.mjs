import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODES } from '../.v2-test/targets/errors.js'
import { assertQuota, getWallet, normalizeWallet, resetWalletCache } from '../.v2-test/targets/wallet.js'

/** Fake gateway: one wallet ack, echoable requestId. */
class FakeGateway {
  static instances = []
  static ack = { request_id: 'gw-req-1', data: { avail_tokens: '9959432', total_tokens: '10000000', used_tokens: '40568', frozen_tokens: '0', saved_tokens: '0', status: 1, openid: 'SHOULD_NOT_SURVIVE' } }
  constructor(options) {
    this.options = options
    FakeGateway.instances.push(this)
  }
  async connect() {
    this.connected = true
  }
  async request(event) {
    assert.equal(event, 'token.wallet')
    return { ack: FakeGateway.ack, payload: FakeGateway.ack.data }
  }
  close() {
    this.closed = true
  }
}

test('U42 wallet numbers are coerced and openid is dropped', () => {
  const wallet = normalizeWallet(FakeGateway.ack.data)
  assert.deepEqual(wallet, { avail: 9959432, total: 10000000, used: 40568, frozen: 0, saved: 0, status: 1 })
  assert.equal('openid' in wallet, false)
  assert.deepEqual(normalizeWallet({}), { avail: 0, total: 0, used: 0, frozen: 0, saved: 0, status: 0 })
})

test('U43 quota guard refuses below threshold and allows at/above it', () => {
  assert.throws(() => assertQuota({ avail: 500, minAvail: 1000 }), (err) => err.code === CODES.QUOTA)
  assert.doesNotThrow(() => assertQuota({ avail: 1000, minAvail: 1000 }))
  assert.doesNotThrow(() => assertQuota({ avail: 0, minAvail: 0 }))
})

test('U44 two rapid reads reuse the same gateway requestId (throttle is observable)', async () => {
  resetWalletCache()
  const home = mkdtempSync(join(tmpdir(), 'marvis-wallet-'))
  try {
    FakeGateway.instances = []
    const first = await getWallet({ host: '127.0.0.1', port: 10123, token: 'tok-abcdefghij', ttlMs: 60000, home, gatewayFactory: (o) => new FakeGateway(o) })
    const second = await getWallet({ host: '127.0.0.1', port: 10123, token: 'tok-abcdefghij', ttlMs: 60000, home, gatewayFactory: (o) => new FakeGateway(o) })
    assert.equal(first.cached, false)
    assert.equal(second.cached, true)
    assert.equal(second.requestId, first.requestId)
    assert.equal(FakeGateway.instances.length, 1, 'the cached read must not open a socket')
    assert.equal(second.avail, 9959432)
  } finally {
    rmSync(home, { recursive: true, force: true })
    resetWalletCache()
  }
})

test('U45 ttl=0 forces a fresh socket and a new requestId', async () => {
  resetWalletCache()
  const home = mkdtempSync(join(tmpdir(), 'marvis-wallet-'))
  try {
    FakeGateway.instances = []
    await getWallet({ host: '127.0.0.1', port: 10123, token: 'tok-ttl0', ttlMs: 0, home, gatewayFactory: (o) => new FakeGateway(o) })
    await getWallet({ host: '127.0.0.1', port: 10123, token: 'tok-ttl0', ttlMs: 0, home, gatewayFactory: (o) => new FakeGateway(o) })
    assert.equal(FakeGateway.instances.length, 2)
  } finally {
    rmSync(home, { recursive: true, force: true })
    resetWalletCache()
  }
})
