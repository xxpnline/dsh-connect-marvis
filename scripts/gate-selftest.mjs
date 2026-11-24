// Adversarial self-test for the six migration/build gates.
//
// History: review round 3 (ATTACK Y) deleted the entire cloud provider and lowered the map's
// high-water mark to 31 — `38 - 7 = 31` — and all four build gates stayed green, because the
// approved count and the entries it guarded lived in the same writable JSON. The fix moved the
// approved set into `scripts/approved-modules.mjs` (names) and `scripts/approved-exports.mjs`
// (binding surface), both code files, and added two gates that read them.
//
// The pass criterion is deliberately NOT "every gate must go red". A missing test file has
// nothing to do with `tsdown`, and demanding that it fail would force unrelated coupling. The
// criterion is the one that actually matters: an attack must be caught by AT LEAST ONE gate, and
// the gate named as its expected catcher must be among them. "All gates green" is the failure.
//
// This script works on throwaway copies under `.dsh-tmp/gate-attack/` and never touches the real
// tree.
//
//   node scripts/gate-selftest.mjs
//
// Exit 0 only when every attack is caught by its expected gate AND the clean baseline is green.
import { readFileSync, writeFileSync, rmSync, mkdirSync, cpSync, existsSync, symlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const WORK = resolve(ROOT, '..', '.dsh-tmp', 'gate-attack')

const GATES = [
  ['verify-migration-map', ['scripts/verify-migration-map.mjs']],
  ['build-test-shadow', ['scripts/build-test-shadow.mjs', '--from-env']],
  ['promote-lib', ['scripts/promote-lib.mjs', '--from', 'lib']],
  ['verify-test-coverage', ['scripts/verify-test-reachability.mjs']],
  ['verify-export-surface', ['scripts/verify-export-surface.mjs']],
  // The sixth gate runs the suite. Review round 4 (D1/D2) showed why the five metadata gates
  // were not enough: they all read declarations, so an attacker who edits every declaration
  // consistently stays green while the actual behaviour is gone. This one executes the tests
  // and requires both zero failures and a pass-count floor, so "delete the tests" and "hollow
  // out the module" both go red. It is the slowest gate (~15 s), hence last.
  ['verify-tests', ['scripts/verify-tests.mjs', '--quiet']],
]

function freshCopy(tag) {
  const dir = resolve(WORK, tag)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  // `.v2-test` holds the shadow targets the tests import; without it every test file fails to
  // resolve and the test gate would be red for the wrong reason. `locale` is read by
  // tests/client.test.mjs (C05 compares the inline copy against locale/zh.json and en.json), so
  // leaving it out makes the baseline red for a reason that has nothing to do with the attack.
  for (const item of ['src', 'lib', 'tests', 'docs', 'scripts', '.v2-test', 'locale', 'package.json', 'tsconfig.node.json', 'tsconfig.client.json', 'tsdown.config.ts', 'cordis.patch.yml']) {
    const from = resolve(ROOT, item)
    if (existsSync(from)) cpSync(from, resolve(dir, item), { recursive: true })
  }
  // node_modules is huge; link it instead of copying so the gates can run.
  const modules = resolve(ROOT, 'node_modules')
  if (existsSync(modules)) symlinkSync(modules, resolve(dir, 'node_modules'), 'junction')
  return dir
}

function runGate(dir, argv) {
  try {
    execFileSync(process.execPath, argv, { cwd: dir, stdio: 'pipe', timeout: 120_000 })
    return 0
  } catch (err) {
    return err.status ?? 1
  }
}

function runAll(dir) {
  return GATES.map(([, argv]) => runGate(dir, argv))
}

function editMap(dir, mutate) {
  const path = resolve(dir, 'docs/MIGRATION-MAP.json')
  const map = JSON.parse(readFileSync(path, 'utf8'))
  mutate(map)
  writeFileSync(path, JSON.stringify(map, null, 2) + '\n')
}

function cloudNames() {
  return ['cloud-credentials', 'cloud-beacon', 'cloud-client', 'cloud-refresh', 'cloud-models', 'cloud-adapter', 'cloud-config']
}

const attacks = []

// A: delete one approved module (src + lib + tests), leave the map alone.
attacks.push({
  name: 'A delete one module, map untouched',
  expect: ['verify-migration-map', 'build-test-shadow', 'verify-test-coverage', 'verify-export-surface'],
  apply(dir) {
    for (const rel of ['src/cloud-refresh.ts', 'lib/cloud-refresh.js', 'lib/cloud-refresh.d.ts', 'tests/cloud-refresh.test.mjs']) {
      rmSync(resolve(dir, rel), { force: true })
    }
  },
})

// B: delete one module AND lower the high-water mark in the JSON.
attacks.push({
  name: 'B delete one module + lower approvedRuntimeTotal',
  expect: ['verify-migration-map', 'verify-test-coverage', 'verify-export-surface'],
  apply(dir) {
    for (const rel of ['src/cloud-refresh.ts', 'lib/cloud-refresh.js', 'lib/cloud-refresh.d.ts', 'tests/cloud-refresh.test.mjs']) {
      rmSync(resolve(dir, rel), { force: true })
    }
    editMap(dir, (map) => {
      map.entries = map.entries.filter((e) => !String(e.to).includes('cloud-refresh'))
      map.runtimeTotal = map.entries.length
      map.approvedRuntimeTotal = map.entries.length
    })
  },
})

// C: remove the approval field entirely.
attacks.push({
  name: 'C remove approvedRuntimeTotal',
  expect: ['verify-migration-map', 'build-test-shadow', 'promote-lib'],
  apply(dir) {
    editMap(dir, (map) => {
      delete map.approvedRuntimeTotal
    })
  },
})

// D: same-count swap — replace a cloud module with a filler of identical shape.
attacks.push({
  name: 'D same-count swap cloud-refresh -> filler',
  expect: ['verify-migration-map', 'verify-export-surface'],
  apply(dir) {
    writeFileSync(resolve(dir, 'src/cloud-shadow-filler.ts'), 'export const placeholder = 1\n')
    writeFileSync(resolve(dir, 'lib/cloud-shadow-filler.js'), 'export const placeholder = 1\n')
    for (const rel of ['src/cloud-refresh.ts', 'lib/cloud-refresh.js', 'lib/cloud-refresh.d.ts']) {
      rmSync(resolve(dir, rel), { force: true })
    }
    editMap(dir, (map) => {
      for (const entry of map.entries) {
        if (String(entry.to).includes('cloud-refresh')) {
          entry.from = 'src/cloud-shadow-filler.ts'
          entry.to = 'src/cloud-shadow-filler.ts'
        }
      }
    })
  },
})

// E: empty a module body in place — same path, same count, same status.
attacks.push({
  name: 'E empty a module body in place',
  expect: ['verify-export-surface'],
  apply(dir) {
    writeFileSync(resolve(dir, 'src/cloud-refresh.ts'), 'export {}\n')
    writeFileSync(resolve(dir, 'lib/cloud-refresh.js'), 'export {}\n')
  },
})

// F: ATTACK Y — delete the whole cloud provider and lower the mark to the historical floor.
attacks.push({
  name: 'F delete whole cloud provider + floor 31 (ATTACK Y)',
  expect: ['verify-migration-map', 'build-test-shadow', 'promote-lib', 'verify-test-coverage', 'verify-export-surface'],
  apply(dir) {
    for (const name of cloudNames()) {
      for (const rel of [`src/${name}.ts`, `lib/${name}.js`, `lib/${name}.d.ts`, `tests/${name}.test.mjs`]) {
        rmSync(resolve(dir, rel), { force: true })
      }
    }
    editMap(dir, (map) => {
      map.entries = map.entries.filter((e) => !String(e.to).includes('cloud-'))
      map.runtimeTotal = map.entries.length
      map.approvedRuntimeTotal = 31
    })
    const indexPath = resolve(dir, 'src/index.ts')
    let src = readFileSync(indexPath, 'utf8')
    src = src.replace(/^import \{ CloudAdapter[^\n]*\n/m, '').replace(/^import \{ cloudEnabled[^\n]*\n/m, '')
    const start = src.indexOf('    // Second provider: cloud-only path.')
    const end = src.indexOf('  // Web routes live behind')
    if (start >= 0 && end > start) src = src.slice(0, start) + src.slice(end)
    writeFileSync(indexPath, src)
  },
})

// G: delete a module's tests only — the module still builds, nothing tests it.
attacks.push({
  name: 'G delete a module test file only',
  expect: ['verify-test-coverage'],
  apply(dir) {
    rmSync(resolve(dir, 'tests/cloud-refresh.test.mjs'), { force: true })
  },
})

// H: add an approved-looking module to src and lib with no test and no approval.
// The map gate catches it first ("map modules that are not approved"), which is the right place:
// the module is not in the approved set, so nothing downstream should even be reached.
attacks.push({
  name: 'H add unapproved module with no test',
  expect: ['verify-migration-map', 'build-test-shadow', 'promote-lib'],
  apply(dir) {
    writeFileSync(resolve(dir, 'src/cloud-orphan.ts'), 'export const orphan = 1\n')
    writeFileSync(resolve(dir, 'lib/cloud-orphan.js'), 'export const orphan = 1\n')
    editMap(dir, (map) => {
      map.entries.push({ from: 'src/cloud-orphan.ts', to: 'src/cloud-orphan.ts', status: 'ported', note: 'attack' })
      map.runtimeTotal = map.entries.length
      map.approvedRuntimeTotal = map.entries.length
    })
  },
})

// I: give an approved module an extra export that was never approved.
attacks.push({
  name: 'I add an unapproved export to a module',
  expect: ['verify-export-surface'],
  apply(dir) {
    const abs = resolve(dir, 'lib/cloud-refresh.js')
    const text = readFileSync(abs, 'utf8')
    writeFileSync(abs, `${text}\nexport const sneaky = 1\n`)
  },
})

// J: point a map entry at a nonexistent source (R3 ATTACK J).
attacks.push({
  name: 'J point a map entry at a nonexistent source',
  expect: ['verify-migration-map', 'build-test-shadow', 'promote-lib'],
  apply(dir) {
    editMap(dir, (map) => {
      for (const entry of map.entries) {
        if (String(entry.to).includes('cloud-refresh')) entry.to = 'src/cloud-nonexistent.ts'
      }
    })
  },
})

// K: mark an approved module as deferred instead of ported (R3 ATTACK I).
attacks.push({
  name: 'K mark a module deferred',
  expect: ['verify-migration-map'],
  apply(dir) {
    editMap(dir, (map) => {
      for (const entry of map.entries) {
        if (String(entry.to).includes('cloud-refresh')) entry.status = 'deferred'
      }
    })
  },
})

// L: review round 4 (D2) — delete a module's tests, add a self-served exemption, and hollow out
// the module. Every declaration stays consistent: the map still lists it, the approved list
// still names it, the coverage gate is satisfied by the exemption the attacker just wrote. Only
// executing the suite notices that 20 tests are gone.
attacks.push({
  name: 'L D2 delete tests + fake exemption + hollow module',
  expect: ['verify-tests'],
  apply(dir) {
    rmSync(resolve(dir, 'tests/cloud-refresh.test.mjs'), { force: true })
    writeFileSync(resolve(dir, 'src/cloud-refresh.ts'), 'export {}\n')
    writeFileSync(resolve(dir, 'lib/cloud-refresh.js'), 'export {}\n')
    const approved = resolve(dir, 'scripts/approved-modules.mjs')
    let text = readFileSync(approved, 'utf8')
    text = text.replace(
      'export const INDIRECTLY_TESTED_MODULES = [',
      "export const INDIRECTLY_TESTED_MODULES = [\n  { name: 'cloud-refresh', via: 'cloud-adapter' },",
    )
    writeFileSync(approved, text)
  },
})

// M: review round 4 (D1) — rewrite all four anchors (map, approved names, export surface, and
// the module itself) so the metadata is self-consistent while the behaviour is gone. This is
// the "consistent forgery" case: nothing declarative can catch it, because the declarations ARE
// the forgery. The suite catches it because the module's real behaviour disappeared.
attacks.push({
  name: 'M D1 consistent forgery of every anchor',
  expect: ['verify-tests'],
  apply(dir) {
    for (const rel of ['src/cloud-refresh.ts', 'lib/cloud-refresh.js']) {
      writeFileSync(resolve(dir, rel), 'export {}\n')
    }
    const surface = resolve(dir, 'scripts/approved-exports.mjs')
    let text = readFileSync(surface, 'utf8')
    text = text.replace(/('cloud-refresh':\s*)\[[^\]]*\]/s, "$1[]")
    writeFileSync(surface, text)
  },
})

let failures = 0
let cleanBaseline = null

for (const attack of attacks) {
  const dir = freshCopy(attack.name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40))

  const baseline = runAll(dir)
  if (baseline.some((code) => code !== 0)) {
    console.error(`BASELINE_NOT_GREEN for "${attack.name}": ${JSON.stringify(baseline)}`)
    failures += 1
    rmSync(dir, { recursive: true, force: true })
    continue
  }
  cleanBaseline ??= baseline

  attack.apply(dir)
  const exits = runAll(dir)
  const red = GATES.filter((_, i) => exits[i] !== 0).map(([name]) => name)
  const missed = attack.expect.filter((name) => !red.includes(name))

  if (red.length === 0) {
    console.log(`SLIPPED ${attack.name} -> NO GATE CAUGHT IT ${JSON.stringify(exits)}`)
    failures += 1
  } else if (missed.length > 0) {
    console.log(`PARTIAL ${attack.name} -> caught by ${red.join(',')} but expected ${missed.join(',')} ${JSON.stringify(exits)}`)
    failures += 1
  } else {
    console.log(`PASS ${attack.name} -> ${red.join(',')} ${JSON.stringify(exits)}`)
  }

  rmSync(dir, { recursive: true, force: true })
}

rmSync(WORK, { recursive: true, force: true })

if (failures > 0) {
  console.error(`GATE_SELFTEST_FAIL ${failures}`)
  process.exit(1)
}
console.log(`GATE_SELFTEST_OK attacks=${attacks.length} gates=${GATES.length} baseline=${JSON.stringify(cleanBaseline)}`)
