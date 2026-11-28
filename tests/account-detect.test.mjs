/**
 * Direct tests for the module split out of `web-routes-actions.ts` in v1.6.0.
 *
 * `web-routes-actions` is only covered indirectly (through `web-routes`), so carving a module
 * out of it without a test of its own would have left `detectMachineAccount` covered only by
 * the route-level happy path. These four cases are the branches that actually differ: create,
 * reuse, no token, and a resolver that throws.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { AccountStore } from '../.v2-test/targets/accounts.js'
import { detectMachineAccount } from '../.v2-test/targets/account-detect.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-detect-'))
}

function storeAt(home) {
  return new AccountStore({ home, env: {} })
}

test('D01 a discovered token becomes a detected account labelled by the nickname', async () => {
  const home = tempDir()
  const store = storeAt(home)
  const result = await detectMachineAccount({
    home,
    store,
    resolve: async () => ({ token: 'detected-token-0001', host: '127.0.0.1', port: 10123 }),
    identity: async () => ({ available: true, identity: { nickname: 'tester' } }),
  })
  assert.equal(result.found, true)
  assert.equal(result.created, true)
  assert.equal(result.label, '本机登录 · tester', 'the nickname wins over host:port')
  assert.equal(result.reason, 'created from the machine login')
  const account = await store.active()
  assert.equal(account.token, 'detected-token-0001')
  assert.equal(account.tokenSource, 'detected')
})

test('D02 the same token twice is reported as already in the pool, not added again', async () => {
  const home = tempDir()
  const store = storeAt(home)
  const resolve = async () => ({ token: 'detected-token-0002', host: '127.0.0.1', port: 10123 })
  const first = await detectMachineAccount({
    home,
    store,
    resolve,
    identity: async () => ({ available: true, identity: { nickname: 'first-name' } }),
  })
  const second = await detectMachineAccount({
    home,
    store,
    resolve,
    identity: async () => ({ available: true, identity: { nickname: 'second-name' } }),
  })
  assert.equal(second.found, true)
  assert.equal(second.created, false)
  assert.equal(second.reason, 'already in pool')
  assert.equal(second.label, first.label, 'an existing row keeps its original label')
  assert.equal((await store.list({ mask: false })).length, 1)
})

test('D03 no token means no account, and the resolver reason is carried out', async () => {
  const home = tempDir()
  const store = storeAt(home)
  const missing = await detectMachineAccount({
    home,
    store,
    resolve: async () => null,
    identity: async () => ({ available: false, reason: 'cdp_unreachable' }),
  })
  assert.equal(missing.found, false)
  assert.equal(missing.created, false)
  assert.equal(missing.reason, 'not found')
  assert.equal(missing.identity, null)
  assert.equal((await store.list({ mask: false })).length, 0, 'nothing is written without a token')

  const thrown = await detectMachineAccount({
    home,
    store,
    resolve: async () => {
      throw Object.assign(new Error('gateway closed'), { code: 'MARVIS_UNREACHABLE' })
    },
    identity: async () => ({ available: true, identity: { nickname: 'whoever' } }),
  })
  assert.equal(thrown.found, false)
  assert.equal(thrown.reason, 'MARVIS_UNREACHABLE', 'a thrown resolver becomes the reason, not a crash')
})

test('D04 a missing identity probe still creates the account keyed by host:port', async () => {
  const home = tempDir()
  const store = storeAt(home)
  const result = await detectMachineAccount({
    home,
    store,
    resolve: async () => ({ token: 'detected-token-0004', host: '127.0.0.1', port: 10199 }),
    identity: async () => {
      throw new Error('cdp is not answering')
    },
  })
  assert.equal(result.created, true)
  assert.equal(result.label, '本机登录 · 127.0.0.1:10199')
  assert.equal(result.identity, null, 'a failed identity probe degrades to no identity, not a failure')
})
