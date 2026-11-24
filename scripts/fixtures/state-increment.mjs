#!/usr/bin/env node
/**
 * S01 fixture: bump a shared counter `n` times through `updateState`.
 * Usage: node state-increment.mjs <counter.json> <n> [timeoutMs]
 *
 * `timeoutMs` exists because two different properties were being measured through one knob:
 *   - serialization (S01): no increment is lost when two OS processes interleave. That is an
 *     invariant and must hold no matter how loaded the machine is.
 *   - the lock deadline (S04, D123, D128, D129): a stuck holder must not wedge a writer forever.
 *     That is a policy, and it is pinned by tests that inject a holder and measure the boundary.
 * S01 used to inherit the 5 s default, so a single acquisition that was merely *descheduled* past
 * 5 s failed a test whose assertion is about lost updates. Passing the deadline explicitly keeps
 * S01 measuring serialization only; the default stays covered by S04 and friends.
 */
import { updateState } from '../../lib/state-store.js'

const file = process.argv[2]
const times = Number(process.argv[3] ?? 50)
const timeoutMs = process.argv[4] === undefined ? undefined : Number(process.argv[4])

for (let i = 0; i < times; i += 1) {
  await updateState(file, { count: 0 }, (state) => ({ count: (Number(state.count) || 0) + 1 }), timeoutMs === undefined ? {} : { timeoutMs })
}
process.stdout.write(`DONE ${times}\n`)
