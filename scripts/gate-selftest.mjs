// Gate hardening self-check (Gate0 R2 attack matrix).
//
// Review round 2 found that the runtime floor could be bypassed: deleting
// `approvedRuntimeTotal`, setting it to null / 31 / a string, or adding an orphan source file
// all left the gates green. This script runs that attack matrix and asserts every attack now
// fails, then restores the map and asserts the clean state passes. It is meant to be run by a
// human or by CI; it exits non-zero if any attack slips through.
//
// Usage: node scripts/gate-selftest.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const MAP = 'docs/MIGRATION-MAP.json'
const original = readFileSync(MAP, 'utf8')

function run(label, command, args, env = {}) {
  try {
    execFileSync(command, args, {
      stdio: 'pipe',
      env: { ...process.env, ...env },
      shell: false,
    })
    return { label, exit: 0 }
  } catch (err) {
    return { label, exit: typeof err.status === 'number' ? err.status : 1 }
  }
}

const GATES = [
  ['verify-migration-map', 'node', ['scripts/verify-migration-map.mjs'], {}],
  ['build-test-shadow', 'node', ['scripts/build-test-shadow.mjs', '--from-env'], {}],
  ['promote-lib', 'node', ['scripts/promote-lib.mjs', '--from', 'lib'], {}],
  ['tsdown', process.execPath, ['node_modules/tsdown/dist/run.mjs'], { MARVIS_WAVE: 'lib' }],
]

function writeMap(mutate) {
  const map = JSON.parse(original)
  mutate(map)
  writeFileSync(MAP, `${JSON.stringify(map, null, 2)}\n`)
}

function dropCloudModule(map) {
  map.entries = map.entries.filter((e) => !String(e.to).includes('cloud-refresh'))
  map.runtimeTotal = map.entries.length
}

const attacks = [
  ['A: delete a module, floor untouched', () => writeMap(dropCloudModule)],
  ['B: delete a module and lower the floor', () => writeMap((m) => { dropCloudModule(m); m.approvedRuntimeTotal = 37 })],
  ['C: delete a module, delete the floor field', () => writeMap((m) => { dropCloudModule(m); delete m.approvedRuntimeTotal })],
  ['D: delete a module, floor = null', () => writeMap((m) => { dropCloudModule(m); m.approvedRuntimeTotal = null })],
  ['E: delete a module, floor = 31', () => writeMap((m) => { dropCloudModule(m); m.approvedRuntimeTotal = 31 })],
  ['F: delete a module, floor = "abc"', () => writeMap((m) => { dropCloudModule(m); m.approvedRuntimeTotal = 'abc' })],
  ['G: pad the count with a duplicate entry', () => writeMap((m) => {
    dropCloudModule(m)
    m.entries.push({ ...m.entries[0] })
    m.runtimeTotal = m.entries.length
  })],
  ['H: map entry pointing at a nonexistent source', () => writeMap((m) => {
    m.entries[0] = { ...m.entries[0], to: 'src/does-not-exist.ts' }
  })],
]

let failures = 0
console.log('== clean baseline (all four gates must exit 0) ==')
for (const [label, command, args, env] of GATES) {
  const result = run(label, command, args, env)
  const ok = result.exit === 0
  if (!ok) failures += 1
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label} exit=${result.exit}`)
}

for (const [label, mutate] of attacks) {
  mutate()
  console.log(`== attack ${label} (all four gates must exit != 0) ==`)
  for (const [gate, command, args, env] of GATES) {
    const result = run(gate, command, args, env)
    const ok = result.exit !== 0
    if (!ok) failures += 1
    console.log(`  ${ok ? 'PASS' : 'SLIPPED'} ${gate} exit=${result.exit}`)
  }
}

writeFileSync(MAP, original)
console.log('== restored (all four gates must exit 0 again) ==')
for (const [label, command, args, env] of GATES) {
  const result = run(label, command, args, env)
  const ok = result.exit === 0
  if (!ok) failures += 1
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label} exit=${result.exit}`)
}

console.log(failures === 0 ? 'GATE_SELFTEST_OK' : `GATE_SELFTEST_FAIL ${failures}`)
process.exit(failures === 0 ? 0 : 1)
