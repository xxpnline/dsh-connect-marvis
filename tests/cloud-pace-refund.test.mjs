/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * R39 — a reserved slot that never sent must hand its minute back.
 *
 * `settle(id, false)` exists because `prepare()` can throw before any byte leaves (missing
 * beacon addon, uskey too short, locked cookie jar). Releasing only the interval left the
 * admission counted: twelve failed mints used up the whole per-minute ceiling while the endpoint
 * never heard from this machine, and the gate then sat idle for the rest of the minute.
 *
 * The clock here only moves when the gate itself sleeps, and each claim first jumps the clock to
 * the interval deadline it is already entitled to — so any *extra* wait observed is the ceiling,
 * which is exactly what this file is about.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CLOUD_JITTER_MS,
  CLOUD_MAX_PER_MINUTE,
  CLOUD_MIN_INTERVAL_MS,
  CloudPacer,
  normalizePaceState,
} from '../.v2-test/targets/cloud-pace.js'

const CONFIG = Object.freeze({
  paceMinIntervalMs: CLOUD_MIN_INTERVAL_MS,
  paceJitterMs: 0,
  paceMaxPerMinute: CLOUD_MAX_PER_MINUTE,
  paceEnabled: true,
})

/** A store that keeps the state in memory and normalizes it exactly like the file would. */
function memoryStore() {
  let state = normalizePaceState({})
  return {
    path: 'memory',
    async read() {
      return state
    },
    async update(mutate) {
      const produced = mutate(normalizePaceState(state))
      state = normalizePaceState(produced.state)
      return produced
    },
    peek() {
      return state
    },
  }
}

/** A pacer whose clock advances only when it sleeps, starting at a real epoch. */
function makePacer() {
  const store = memoryStore()
  const box = { now: 1_800_000_000_000 }
  const pacer = new CloudPacer({
    store,
    config: CONFIG,
    clock: () => box.now,
    sleep: async (ms) => {
      box.now += Math.max(1, ms)
    },
    random: () => 0,
  })
  return { pacer, store, box }
}

/**
 * Claim one slot without letting the interval clock interfere: jump to the deadline already
 * earned, then report how long the gate made us wait *beyond* it.
 */
async function claimPast(pacer, store, box, settle) {
  box.now = Math.max(box.now, store.peek().nextAllowedAt)
  const target = box.now
  const id = await pacer.acquire()
  const waited = box.now - target
  if (settle === false) await pacer.settle(id, false)
  else if (settle === true) await pacer.settle(id, true)
  return waited
}

// ---------------------------------------------------------------- the refund

test('R39a: slots handed back unused do not consume the ceiling', async () => {
  const { pacer, store, box } = makePacer()

  // Sixteen mints fail before sending; each reservation is handed back.
  for (let i = 0; i < CLOUD_MAX_PER_MINUTE + 4; i += 1) {
    const waited = await claimPast(pacer, store, box, false)
    assert.equal(waited, 0, 'a refunded reservation must not push the interval either:' + i)
  }
  assert.equal(store.peek().recent.length, 0, 'every handed-back admission is gone from the window')

  // The whole ceiling is still available: twelve more claims, none of which waits on the ceiling.
  for (let i = 0; i < CLOUD_MAX_PER_MINUTE; i += 1) {
    const waited = await claimPast(pacer, store, box, false)
    assert.equal(waited, 0, 'the freed ceiling refused claim ' + i)
  }
})

test('R39b: slots that did send still count', async () => {
  const { pacer, store, box } = makePacer()
  for (let i = 0; i < CLOUD_MAX_PER_MINUTE; i += 1) {
    assert.equal(await claimPast(pacer, store, box, true), 0, 'sending must not wait either')
  }

  const waited = await claimPast(pacer, store, box, true)
  assert.ok(waited > 0, 'a spent ceiling must still make the next request wait')
  assert.ok(waited > CLOUD_MIN_INTERVAL_MS, 'it has to wait for a slot, not just for the interval: ' + waited)
})

test('R39c: refunding the same slot twice is a no-op, not a second credit', async () => {
  const { pacer, store, box } = makePacer()
  const id = await pacer.acquire()
  assert.equal(await pacer.settle(id, false), true)
  const after = store.peek().recent.length
  assert.equal(await pacer.settle(id, false), false, 'an unknown id is not settled again')
  assert.equal(store.peek().recent.length, after)
  void box
})

test('R39d: an unknown slot id is refused without touching the state', async () => {
  const { pacer, store } = makePacer()
  const before = JSON.stringify(store.peek())
  assert.equal(await pacer.settle(999, true), false)
  assert.equal(await pacer.settle(-1, false), false)
  assert.equal(JSON.stringify(store.peek()), before)
})
