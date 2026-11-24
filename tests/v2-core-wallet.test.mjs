/**
 * v2 core deep-dive regression suite: state store, wallet, flatten, identity,
 * models, i18n and the cross-process / daily / snapshot helpers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { assertQuota, getWallet, normalizeWallet, peekWalletCache, resetWalletCache, summarizeWallet } from '../.v2-test/targets/wallet.js'

test('W100 normalizeWallet maps every snake_case field', () => {
  assert.deepEqual(normalizeWallet({
    avail_tokens: '10', total_tokens: '20', used_tokens: '5', frozen_tokens: '2',
    saved_tokens: '3', status: '1', openid: 'secret',
  }), { avail: 10, total: 20, used: 5, frozen: 2, saved: 3, status: 1 })
})
test('W101 normalizeWallet coerces invalid numbers to zero', () => {
  assert.deepEqual(normalizeWallet({
    avail_tokens: 'abc', total_tokens: NaN, used_tokens: Infinity, frozen_tokens: null,
  }), { avail: 0, total: 0, used: 0, frozen: 0, saved: 0, status: 0 })
})
test('W102 normalizeWallet handles an undefined input', () => {
  assert.deepEqual(normalizeWallet(), { avail: 0, total: 0, used: 0, frozen: 0, saved: 0, status: 0 })
})
test('W103 assertQuota passes when minAvail is zero', () => {
  assert.doesNotThrow(() => assertQuota({ avail: 0 }))
})
test('W104 assertQuota throws QUOTA below the threshold', () => {
  assert.throws(() => assertQuota({ avail: 9, minAvail: 10 }), (e) => e instanceof MarvisError && e.code === CODES.QUOTA && /avail=9 minAvail=10/.test(e.detail))
})
test('W105 assertQuota passes at exactly the threshold', () => {
  assert.doesNotThrow(() => assertQuota({ avail: 10, minAvail: 10 }))
})
test('W106 assertQuota ignores a non-finite minAvail', () => {
  assert.doesNotThrow(() => assertQuota({ avail: 0, minAvail: Infinity }))
})
test('W107 summarizeWallet returns nulls for a missing total', () => {
  assert.deepEqual(summarizeWallet(null), { remainingPct: null, estimatedDaysLeft: null, lowQuota: false })
  assert.deepEqual(summarizeWallet({ avail: 1, total: 0 }), { remainingPct: null, estimatedDaysLeft: null, lowQuota: false })
})
test('W108 summarizeWallet computes remainingPct to two decimals', () => {
  const r = summarizeWallet({ avail: 1, total: 3 })
  assert.equal(r.remainingPct, 33.33)
  assert.equal(r.lowQuota, false)
})
test('W109 summarizeWallet flags low quota below the configured percentage', () => {
  const r = summarizeWallet({ avail: 4, total: 100 }, { quotaLowPct: 5 })
  assert.equal(r.remainingPct, 4)
  assert.equal(r.lowQuota, true)
})
test('W110 summarizeWallet ignores an invalid quotaLowPct and uses 5', () => {
  const r = summarizeWallet({ avail: 4, total: 100 }, { quotaLowPct: NaN })
  assert.equal(r.lowQuota, true)
})
test('W111 summarizeWallet needs at least two observed days for an estimate', () => {
  assert.equal(summarizeWallet({ avail: 100, total: 200 }, { avgDaily: 10, observedDays: 1 }).estimatedDaysLeft, null)
  assert.equal(summarizeWallet({ avail: 100, total: 200 }, { avgDaily: 10, observedDays: 2 }).estimatedDaysLeft, 10)
})
test('W112 summarizeWallet clamps avgDaily to at least one', () => {
  assert.equal(summarizeWallet({ avail: 5, total: 100 }, { avgDaily: 0, observedDays: 3 }).estimatedDaysLeft, 5)
})
test('W113 peekWalletCache returns null without a token', () => {
  assert.equal(peekWalletCache({ token: '' }), null)
})
test('W114 getWallet opens a gateway, normalizes the ack, and closes it', async () => {
  resetWalletCache()
  const home = tmpDir()
  const events = []
  const gatewayFactory = (opts) => {
    events.push(['create', opts])
    return {
      connect: async () => events.push(['connect']),
      request: async (method, params, options) => {
        events.push(['request', method, params, options])
        return { ack: { request_id: 'req-1', data: { avail_tokens: '42', total_tokens: '100', status: '0' } } }
      },
      close: () => events.push(['close']),
    }
  }
  const r = await getWallet({ token: 'tok-abcd', ttlMs: 0, gatewayFactory, home })
  assert.equal(r.avail, 42)
  assert.equal(r.total, 100)
  assert.equal(r.cached, false)
  assert.equal(r.requestId, 'req-1')
  assert.deepEqual(events.map((e) => e[0]), ['create', 'connect', 'request', 'close'])
})
test('W115 getWallet caches a successful read in memory', async () => {
  resetWalletCache()
  const home = tmpDir()
  let calls = 0
  const gatewayFactory = () => ({
    connect: async () => {},
    request: async () => { calls++; return { ack: { data: { avail_tokens: '7' } } } },
    close: () => {},
  })
  const first = await getWallet({ token: 'tok-cache', ttlMs: 60000, gatewayFactory, home })
  const second = await getWallet({ token: 'tok-cache', ttlMs: 60000, gatewayFactory, home })
  assert.equal(calls, 1)
  assert.equal(first.cached, false)
  assert.equal(second.cached, true)
  assert.equal(second.avail, 7)
})
test('W116 getWallet force bypasses the in-memory cache', async () => {
  resetWalletCache()
  const home = tmpDir()
  let calls = 0
  const gatewayFactory = () => ({
    connect: async () => {},
    request: async () => { calls++; return { ack: { data: { avail_tokens: String(calls) } } } },
    close: () => {},
  })
  await getWallet({ token: 'tok-force', ttlMs: 60000, gatewayFactory, home })
  const forced = await getWallet({ token: 'tok-force', ttlMs: 60000, force: true, gatewayFactory, home })
  assert.equal(calls, 2)
  assert.equal(forced.avail, 2)
  assert.equal(forced.cached, false)
})
test('W117 getWallet reads the persistent disk cache', async () => {
  resetWalletCache()
  const home = tmpDir()
  const key = '127.0.0.1:10123:tok-disk'
  writeFileSync(join(home, 'marvis-wallet-cache.json'), JSON.stringify({
    [key]: { wallet: { avail: 55, total: 100 }, at: Date.now(), requestId: 'disk-req' },
  }))
  const r = await getWallet({ token: 'tok-disk', ttlMs: 60000, home, gatewayFactory: () => { throw new Error('no socket expected') } })
  assert.equal(r.avail, 55)
  assert.equal(r.cached, true)
  assert.equal(r.requestId, 'disk-req')
})
test('W118 getWallet closes the gateway when the request throws', async () => {
  resetWalletCache()
  const home = tmpDir()
  let closed = false
  await assert.rejects(() => getWallet({
    token: 'tok-fail', ttlMs: 0, home,
    gatewayFactory: () => ({
      connect: async () => {},
      request: async () => { throw new Error('socket failed') },
      close: () => { closed = true },
    }),
  }), /socket failed/)
  assert.equal(closed, true)
})
test('W119 peekWalletCache reads values written by getWallet', async () => {
  resetWalletCache()
  const home = tmpDir()
  await getWallet({ token: 'tok-peek', ttlMs: 0, home, gatewayFactory: () => ({
    connect: async () => {},
    request: async () => ({ ack: { data: { avail_tokens: '9', total_tokens: '10' } } }),
    close: () => {},
  }) })
  const peeked = peekWalletCache({ token: 'tok-peek', home })
  assert.equal(peeked.avail, 9)
  assert.equal(peeked.total, 10)
  assert.equal(peeked.cached, true)
})

// ---- end of generated suite ----
