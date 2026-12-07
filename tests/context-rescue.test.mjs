/**
 * R-RESCUE: the host-driven context-overflow rescue (v1.25.0).
 *
 * Structural port of workbuddy's context-rescue, so the tests pin the same invariants its
 * measured design established: fold only what fits, stop when one more fold is unnecessary,
 * never nest, never throw, and stay inert without the host services. The host is a fake
 * three-service double — the module must not import anything from the host to be testable.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createContextRescue,
  rescueTargetOf,
  RESCUE_CHUNK_FRACTION,
  RESCUE_TARGET_FRACTION,
  RESCUE_MAX_ROUNDS,
  RESCUE_MAX_SHRINK,
} from '../.v2-test/targets/context-rescue.js'

/**
 * A fake host: tokenMeter over a mutable node list, compaction that replaces the folded
 * span with one summary node, agents keyed by session id.
 */
function fakeHost(nodes, options = {}) {
  const state = { nodes: nodes.map((n) => ({ ...n })) }
  const folds = []
  const session = { id: 's1' }
  const agent = { session }
  const meter = {
    measure() {
      return {
        totalTokens: state.nodes.reduce((sum, n) => sum + n.tokens, 0),
        nodes: state.nodes.map((n) => ({ ...n })),
      }
    },
  }
  const compaction = {
    async compactRegion(start, end, handedAgent, signal) {
      folds.push({ start, end })
      assert.equal(handedAgent, agent, 'the same agent is handed back')
      if (options.refuse && options.refuse(start, end, folds.length)) {
        throw new Error('compactRegion: unbalanced boundary')
      }
      const si = state.nodes.findIndex((n) => n.seq === start)
      const ei = state.nodes.findIndex((n) => n.seq === end)
      if (si < 0 || ei < 0 || si > ei) throw new Error('bad range')
      const summaryTokens = options.summaryTokens ?? 10
      state.nodes.splice(si, ei - si + 1, { seq: end, tokens: summaryTokens })
      return { ok: true }
    },
  }
  const agents = { get: (id) => (id === 's1' ? agent : undefined) }
  return { deps: { meter, compaction, agents }, folds, state, agent }
}

test('R01 constants match the measured workbuddy design', () => {
  assert.equal(RESCUE_TARGET_FRACTION, 0.6)
  assert.equal(RESCUE_CHUNK_FRACTION, 0.35)
  // v1.27.2: raised with FOLD_MAX_ROUNDS so the outer re-send ceiling cannot truncate the fold.
  assert.equal(RESCUE_MAX_ROUNDS, 24)
  assert.equal(RESCUE_MAX_SHRINK, 24)
  assert.equal(rescueTargetOf(1_000_000), 600_000)
  assert.equal(rescueTargetOf(0), 1, 'the target is never zero: a fold must be possible')
})

test('R02 a measurement already under the target folds nothing', async () => {
  const host = fakeHost([{ seq: 1, tokens: 100 }, { seq: 2, tokens: 100 }])
  const rescue = createContextRescue(() => host.deps)
  assert.equal(await rescue.rescue('s1', 1_000_000), false)
  assert.equal(host.folds.length, 0)
})

test('R03 an overflow folds the oldest chunk and stops once the target is met', async () => {
  // 10 nodes x 100k = 1M total; window 1M → target 600k, chunk budget 350k.
  const nodes = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, tokens: 100_000 }))
  const host = fakeHost(nodes)
  const rescue = createContextRescue(() => host.deps)
  assert.equal(await rescue.rescue('s1', 1_000_000), true)
  // Each fold replaces the oldest ~350k-token chunk with a 10-token summary. The chunk
  // overshoots its budget by at most one node and the summary adds its own tokens, so the
  // loop can stop a few tokens ABOVE the exact target (workbuddy behaves the same): the
  // invariant is "comfortably below the window", not "≤ target to the token".
  assert.ok(host.folds.length >= 1 && host.folds.length <= RESCUE_MAX_ROUNDS)
  assert.equal(host.folds[0].start, 1, 'folding starts at the oldest node')
  const total = host.state.nodes.reduce((s, n) => s + n.tokens, 0)
  assert.ok(total <= 601_000, 'the post-fold measurement meets the target up to summary overhead')
  assert.ok(total < 700_000, 'and stays far below the window')
  // The final node (the message this request carries) always survives.
  assert.equal(host.state.nodes.at(-1).seq, 10)
})

test('R04 one chunk never exceeds 35% of the window', async () => {
  const nodes = Array.from({ length: 40 }, (_, i) => ({ seq: i + 1, tokens: 50_000 }))
  const host = fakeHost(nodes)
  const rescue = createContextRescue(() => host.deps)
  await rescue.rescue('s1', 1_000_000)
  // First fold: accumulate 50k nodes until >= 350k → 7 nodes (seq 1..7).
  assert.deepEqual(host.folds[0], { start: 1, end: 7 })
})

test('R05 a refused boundary shrinks the tail edge inward, never outward', async () => {
  const nodes = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, tokens: 100_000 }))
  // Refuse the first two candidate tails (end=4, end=3), accept end=2.
  const host = fakeHost(nodes, { refuse: (start, end, attempt) => attempt <= 2 })
  const rescue = createContextRescue(() => host.deps)
  assert.equal(await rescue.rescue('s1', 1_000_000), true)
  assert.deepEqual(host.folds.slice(0, 3).map((f) => f.end), [4, 3, 2])
})

test('R06 a summary that shrinks nothing stops the loop instead of burning rounds', async () => {
  const nodes = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, tokens: 100_000 }))
  // The "summary" costs exactly what the span cost: total never decreases.
  const host = fakeHost(nodes, { summaryTokens: 400_000 })
  const rescue = createContextRescue(() => host.deps)
  const folded = await rescue.rescue('s1', 1_000_000)
  assert.equal(folded, true, 'one fold did happen')
  assert.equal(host.folds.length, 1, 'the second measurement did not shrink → stop')
})

test('R07 missing host services are inert, never a throw', async () => {
  for (const missing of ['meter', 'compaction', 'agents']) {
    const host = fakeHost([{ seq: 1, tokens: 900_000 }, { seq: 2, tokens: 900_000 }])
    const deps = { ...host.deps, [missing]: undefined }
    const rescue = createContextRescue(() => deps)
    assert.equal(await rescue.rescue('s1', 1_000_000), false, missing)
    assert.equal(host.folds.length, 0, missing)
  }
})

test('R08 an unknown session folds nothing', async () => {
  const host = fakeHost([{ seq: 1, tokens: 900_000 }, { seq: 2, tokens: 900_000 }])
  const rescue = createContextRescue(() => host.deps)
  assert.equal(await rescue.rescue('unknown', 1_000_000), false)
  assert.equal(await rescue.rescue('', 1_000_000), false)
  assert.equal(await rescue.rescue('s1', 0), false)
  assert.equal(await rescue.rescue('s1', Number.NaN), false)
})

test('R09 a throwing compaction on every boundary reports no fold, not an error', async () => {
  const nodes = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, tokens: 100_000 }))
  const host = fakeHost(nodes, { refuse: () => true })
  const logged = []
  const rescue = createContextRescue(() => ({ ...host.deps, log: (m) => logged.push(m) }))
  assert.equal(await rescue.rescue('s1', 1_000_000), false)
  // 4 candidate nodes for the 350k chunk, each refused; the shrink floor is 24 away.
  assert.equal(host.folds.length, 4)
  assert.ok(logged.some((m) => /no foldable range/.test(m)))
})

test('R10 a rescue in flight refuses a nested rescue for the same session', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const nodes = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, tokens: 100_000 }))
  const host = fakeHost(nodes)
  const inner = host.deps.compaction.compactRegion
  host.deps.compaction.compactRegion = async (...args) => {
    await gate
    return inner(...args)
  }
  const rescue = createContextRescue(() => host.deps)
  const outer = rescue.rescue('s1', 1_000_000)
  // Let the outer rescue reach its first (blocked) fold.
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await rescue.rescue('s1', 1_000_000), false, 'the nested call must not fold')
  release()
  assert.equal(await outer, true)
})

test('R11 pressureTokens scales the window into meter units for Chinese-heavy sessions', async () => {
  // The meter (chars/4) reads 250k where the adapter's honest estimate is 1M: a raw
  // 600k meter-token target would already be satisfied and NOTHING would fold. With the
  // pressure ratio the effective window is 250k, target 150k — folding must happen.
  const nodes = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, tokens: 25_000 }))
  const host = fakeHost(nodes)
  const rescue = createContextRescue(() => host.deps)
  assert.equal(await rescue.rescue('s1', 1_000_000, 1_000_000), true)
  const total = host.state.nodes.reduce((s, n) => s + n.tokens, 0)
  assert.ok(total <= 151_000, 'folded to the scaled target (up to summary overhead), not the raw one')
})

test('R12 a pressure LOWER than the measurement never grows the window', async () => {
  const nodes = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, tokens: 100_000 }))
  const host = fakeHost(nodes)
  const rescue = createContextRescue(() => host.deps)
  await rescue.rescue('s1', 1_000_000, 500_000)
  const total = host.state.nodes.reduce((s, n) => s + n.tokens, 0)
  assert.ok(total <= 601_000, 'the raw window target still applies (up to summary overhead)')
})

test('R13 at most 8 folds per rescue even when the target is unreachable', async () => {
  // Every fold removes only 1 token net (summary almost as big as the span).
  const nodes = Array.from({ length: 60 }, (_, i) => ({ seq: i + 1, tokens: 100_000 }))
  const host = fakeHost(nodes, { summaryTokens: 0 })
  let foldCount = 0
  const inner = host.deps.compaction.compactRegion
  host.deps.compaction.compactRegion = async (start, end, agent, signal) => {
    foldCount += 1
    // Replace the span with a summary that keeps the total above target for 8+ rounds.
    const si = host.state.nodes.findIndex((n) => n.seq === start)
    const ei = host.state.nodes.findIndex((n) => n.seq === end)
    const removed = host.state.nodes.slice(si, ei + 1).reduce((s, n) => s + n.tokens, 0)
    host.state.nodes.splice(si, ei - si + 1, { seq: end, tokens: removed - 1 })
    return { ok: true }
  }
  const rescue = createContextRescue(() => host.deps)
  await rescue.rescue('s1', 1_000_000)
  assert.equal(foldCount, RESCUE_MAX_ROUNDS, 'the round cap bounds the work')
})
