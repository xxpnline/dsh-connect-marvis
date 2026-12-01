/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * R27 — `?force=1` skipped the cache and the in-flight sweep both.
 *
 * The wallet route has two ways to avoid work: the 60-second cache, and (after R21) a ceiling on
 * how many accounts are read at once. Neither prevents two overlapping sweeps. The panel polls
 * this route on a timer *and* has a refresh button that appends `?force=1`; on a slow link a
 * double-click, or one click landing on a scheduled poll, opens two full walks of the vault —
 * `WALLET_CONCURRENCY` sockets each, from the same machine, against the same endpoint.
 *
 * `force` is a statement about the *cache*, not about concurrency. Two requests for the same
 * scope that arrive while one is already running are one request's worth of work.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  cloudWalletOnce,
  resetCloudWalletInflight,
} from '../.v2-test/targets/web-routes-cloud.js'

const report = (tag) => ({ ok: true, checkedAt: 1, active: null, accounts: [], tag })

test('R27a: two calls while one sweep is running share the same promise', async () => {
  resetCloudWalletInflight()
  let runs = 0
  const run = async () => {
    runs += 1
    await new Promise((resolve) => setTimeout(resolve, 20))
    return report('first')
  }
  const first = cloudWalletOnce('all', run)
  const second = cloudWalletOnce('all', run)
  assert.equal(first, second, 'the second caller must join, not start a second sweep')
  assert.equal(await first, await second)
  assert.equal(runs, 1)
})

test('R27b: once it settles the next call really runs again', async () => {
  resetCloudWalletInflight()
  let runs = 0
  const run = async () => {
    runs += 1
    return report(`run-${runs}`)
  }
  const first = await cloudWalletOnce('all', run)
  assert.equal(first.tag, 'run-1')
  // A finished sweep is not a cache: `?force=1` exists precisely to get a new number.
  const second = await cloudWalletOnce('all', run)
  assert.equal(second.tag, 'run-2')
  assert.equal(runs, 2)
})

test('R27c: different scopes are different questions and never share', async () => {
  resetCloudWalletInflight()
  const seen = []
  const run = (tag) => async () => {
    seen.push(tag)
    await new Promise((resolve) => setTimeout(resolve, 10))
    return report(tag)
  }
  const [all, one] = await Promise.all([
    cloudWalletOnce('all', run('all')),
    cloudWalletOnce('one:abc', run('one')),
  ])
  assert.equal(all.tag, 'all')
  assert.equal(one.tag, 'one')
  assert.deepEqual(seen.sort(), ['all', 'one'])
})

test('R27d: a failed sweep does not leave the scope wedged', async () => {
  resetCloudWalletInflight()
  let attempts = 0
  const failing = async () => {
    attempts += 1
    throw new Error('wallet endpoint down')
  }
  await assert.rejects(() => cloudWalletOnce('all', failing), /wallet endpoint down/)
  // The entry has to be gone, or every later refresh would await the same dead promise forever.
  const ok = await cloudWalletOnce('all', async () => {
    attempts += 1
    return report('recovered')
  })
  assert.equal(ok.tag, 'recovered')
  assert.equal(attempts, 2)
})
