#!/usr/bin/env node
/**
 * S01 fixture: bump a shared counter `n` times through `updateState`.
 * Usage: node state-increment.mjs <counter.json> <n>
 */
import { updateState } from '../../lib/state-store.js'

const file = process.argv[2]
const times = Number(process.argv[3] ?? 50)

for (let i = 0; i < times; i += 1) {
  await updateState(file, { count: 0 }, (state) => ({ count: (Number(state.count) || 0) + 1 }))
}
process.stdout.write(`DONE ${times}\n`)
