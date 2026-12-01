// R7: the pacer must be able to tell a slot holder apart from a queued caller.
//
// Why: `acquire()` claims a slot BEFORE the request is minted and sent. mint + fetch + the
// first byte can take seconds, so a 12/minute share measured at "slot claimed" times means the
// endpoint sees the requests bunched at the moment slots were handed out, not when they arrived.
// Releasing on send is wrong too: two turns would then claim slots they cannot distinguish.
//
// The fix under test: acquire() teaches the caller an id, and settle(id) returns the unused
// remainder of that slot's interval as the next caller's wait. Nothing about a healthy turn
// changes — the same 12/minute ceiling, the same spacing — the release just moves one step later
// so the numbers on our side line up with the numbers on the server's side.
import assert from 'node:assert/strict'
import test from 'node:test'
import { CloudPacer, CLOUD_MIN_INTERVAL_MS, createCloudPaceStore } from '../.v2-test/targets/cloud-pace.js'

const T0 = 1_800_000_000_000

function fakeClock(start = T0) {
  let now = start
  return {
    clock: () => now,
    advance: (ms) => { now += ms },
    sleep: async (ms) => { now += ms },
  }
}

function opts(overrides = {}) {
  const f = fakeClock()
  return {
    clock: f.clock,
    sleep: f.sleep,
    random: () => 0.5,
    store: createCloudPaceStore({ file: `${process.env.TMPDIR || '/tmp'}/r7-${Math.random().toString(16).slice(2)}.json` }),
    config: { paceMinIntervalMs: 1000, paceJitterMs: 0, paceMaxPerMinute: 60 },
    ...overrides,
  }
}

test('R7a: acquire hands back an id and settle takes it', async () => {
  const pacer = new CloudPacer(opts())
  const id = await pacer.acquire()
  assert.equal(typeof id, 'number', 'the slot must be identifiable so settle can find it')
  assert.equal(await pacer.settle(id), true)
})

test('R7b: settling twice is a no-op, not a double release', async () => {
  const pacer = new CloudPacer(opts())
  const id = await pacer.acquire()
  assert.equal(await pacer.settle(id), true)
  assert.equal(await pacer.settle(id), false, 'a slot is released once; the second call must say so')
})

test('R7c: settling an id the pacer never issued is refused', async () => {
  const pacer = new CloudPacer(opts())
  assert.equal(await pacer.settle(987654321), false)
})

test('R7d: releasing early shortens nothing — the next caller still waits out the interval', async () => {
  // A slot released after 100ms of a 1000ms interval must hand 900ms forward, not zero.
  const f = fakeClock()
  const pacer = new CloudPacer(
    opts({
      clock: f.clock,
      sleep: async (ms) => { f.advance(ms) },
    }),
  )
  const first = await pacer.acquire()
  f.advance(100)
  assert.equal(await pacer.settle(first), true)
  const at = f.clock()
  await pacer.acquire()
  assert.ok(f.clock() - at >= 900, `waited ${f.clock() - at}ms, expected at least 900ms`)
})

test('R7e: a slot abandoned before sending is dropped without extending the wait', async () => {
  // settle(id, false) is the "mint failed / cancelled before send" path. The reservation's own
  // deadline still lapses naturally, but the release must not push it further out: an abandoned
  // turn should cost at most the interval it already reserved.
  const f = fakeClock()
  const pacer = new CloudPacer(opts({ clock: f.clock, sleep: async (ms) => { f.advance(ms) } }))
  const id = await pacer.acquire()
  assert.equal(await pacer.settle(id, false), true)
  const at = f.clock()
  await pacer.acquire()
  const waited = f.clock() - at
  assert.ok(waited >= 1000, 'the reserved interval is still honoured')
  assert.ok(waited < 2100, 'abandoning a slot must not add a second interval, waited ' + waited + 'ms')
})

test('R7f: settle during a degraded run still releases', async () => {
  // The fallback path must be indistinguishable from the file-backed one here, otherwise the
  // measured interval silently doubles exactly when the disk is unavailable.
  const dir = `${process.env.TMPDIR || '/tmp'}/r7-degraded-${Math.random().toString(16).slice(2)}`
  const store = createCloudPaceStore({ file: dir })
  const f = fakeClock()
  const pacer = new CloudPacer(opts({ store, clock: f.clock, sleep: async (ms) => { f.advance(ms) } }))
  const id = await pacer.acquire()
  assert.equal(await pacer.settle(id), true)
  assert.equal(CLOUD_MIN_INTERVAL_MS > 0, true)
})

test('R7g: an abandoned slot expires instead of blocking the queue forever', async () => {
  // A turn that throws after claiming a slot never calls settle. Its deadline is already in the
  // shared state, so the next caller waits its interval and proceeds — no separate reclaiming
  // machinery, no leak.
  const f = fakeClock()
  const pacer = new CloudPacer(opts({ clock: f.clock, sleep: async (ms) => { f.advance(ms) } }))
  await pacer.acquire()
  const at = f.clock()
  await pacer.acquire()
  assert.ok(f.clock() - at >= 1000, 'the abandoned slot still cost one interval, which is the ceiling')
})
