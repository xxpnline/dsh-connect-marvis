#!/usr/bin/env node
// B0 shadow-target auditor + negative control (V1-EXEC-MECHANICS.md §2.4 gates 3-4).
//   --wave <name>   audit <repo-root>/.v2-test/manifest.json against the migration map
//   --self-test     flip one ported target back to lib/, prove the checker fails
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const MAP_PATH = join(ROOT, 'docs', 'MIGRATION-MAP.json')
const MANIFEST_PATH = join(ROOT, '.v2-test', 'manifest.json')

function fail(msg) {
  console.error(msg)
  process.exit(1)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

// Core invariant (hybrid build, docs/V1-HYBRID-BUILD.md): EVERY module targets the
// current wave output dir — a `lib/` target means a second physical copy of that
// module against the same process, which breaks class identity. `ported` status
// must additionally agree with the migration map.
function checkManifest(manifest, map) {
  const problems = []
  const modules = manifest.modules || {}
  const entries = map.entries || []
  const expectedWave = `.v2-out/${manifest.wave}/`

  for (const e of entries) {
    const name = e.to.split('/').pop().replace(/\.tsx?$/, '')
    if (e.to.includes('*')) continue // client wildcard; audited separately
    const info = modules[name]
    if (!info) {
      problems.push(`MISSING_MODULE ${name}`)
      continue
    }
    const ported = e.status === 'ported'
    if (ported !== (info.status === 'ported')) problems.push(`STATUS_MISMATCH ${name}`)
    if (typeof info.target !== 'string' || info.target.startsWith('lib/')) {
      problems.push(`TARGET_STALE ${name}`)
    } else if (!info.target.startsWith(expectedWave)) {
      problems.push(`TARGET_NOT_WAVE ${name}`)
    }
  }

  // Node entries exclude the wildcard client entry (`src/client/*.tsx`). The
  // manifest, however, tracks client as a module too; when V3 ports the real
  // client bundle it becomes one more 'ported' module. Count it so the
  // `migrated === portedCount` gate stays correct for v3/cutover.
  let portedCount = entries.filter((e) => e.status === 'ported' && !e.to.includes('*')).length
  const clientEntry = entries.find((e) => e.to.includes('*'))
  if (clientEntry?.status === 'ported') portedCount += 1
  if (Object.keys(modules).length !== map.runtimeTotal) problems.push('MANIFEST_INCOMPLETE')
  return { problems, portedCount }
}

// ---- --wave <name> --------------------------------------------------------
const args = process.argv.slice(2)
if (args.includes('--wave')) {
  const wave = args[args.indexOf('--wave') + 1]
  let manifest, map
  try {
    manifest = readJson(MANIFEST_PATH)
    map = readJson(MAP_PATH)
  } catch {
    fail('MANIFEST_UNREADABLE')
  }
  if (manifest.wave !== wave) fail(`WAVE_MISMATCH expected=${wave} got=${manifest.wave}`)
  const { problems, portedCount } = checkManifest(manifest, map)
  const migrated = Object.values(manifest.modules).filter((m) => m.status === 'ported').length
  const legacy = Object.values(manifest.modules).filter((m) => m.status === 'pending' || m.status === 'legacy').length
  const total = Object.keys(manifest.modules).length

  if (problems.length) {
    console.error('TARGETS_FAIL\n - ' + problems.join('\n - '))
    fail('TARGETS_INVALID')
  }
  if (migrated !== portedCount) fail(`MIGRATED_MISMATCH expected=${portedCount} got=${migrated}`)
  if (migrated + legacy !== map.runtimeTotal || total !== map.runtimeTotal) fail('TARGETS_INVALID')

  console.log(`TARGETS wave=${wave} migrated=${migrated} legacy=${legacy} total=${total}`)
  process.exit(0)
}

// ---- --self-test ----------------------------------------------------------
if (args.includes('--self-test')) {
  let manifest, map
  try {
    manifest = readJson(MANIFEST_PATH)
    map = readJson(MAP_PATH)
  } catch {
    fail('MANIFEST_UNREADABLE')
  }
  const original = readFileSync(MANIFEST_PATH, 'utf8')
  const portedName = Object.entries(manifest.modules).find(([, m]) => m.status === 'ported')?.[0]
  if (!portedName) fail('NO_PORTED_MODULE')

  let got = 0
  try {
    // Mutate in memory, write a deliberately stale manifest, then run the checker.
    const poisoned = structuredClone(manifest)
    poisoned.modules[portedName].target = `lib/${portedName}.js`
    writeFileSync(MANIFEST_PATH, JSON.stringify(poisoned, null, 2) + '\n')
    const result = checkManifest(poisoned, map)
    got = result.problems.some((p) => p.startsWith('TARGET_STALE')) ? 1 : 0
  } finally {
    // Always restore the original manifest, even on checker throw.
    writeFileSync(MANIFEST_PATH, original)
  }

  if (got !== 1) fail(`NEGATIVE_CONTROL_FAIL expected=1 got=${got}`)
  console.log('NEGATIVE_CONTROL_FAIL_OK expected=1 got=1')
  process.exit(0)
}

fail('USAGE check-test-targets.mjs --wave <name> | --self-test')
