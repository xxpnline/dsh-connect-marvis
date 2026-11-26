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
import { readFileSync, writeFileSync, rmSync, mkdirSync, cpSync, existsSync, symlinkSync, readdirSync, renameSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import ts from 'typescript'

const ROOT = resolve(import.meta.dirname, '..')
const WORK = resolve(ROOT, '..', '.dsh-tmp', 'gate-attack')

const GATES = [
  ['verify-migration-map', ['scripts/verify-migration-map.mjs']],
  ['build-test-shadow', ['scripts/build-test-shadow.mjs', '--from-env']],
  ['promote-lib', ['scripts/promote-lib.mjs', '--from', 'lib']],
  ['verify-test-coverage', ['scripts/verify-test-reachability.mjs']],
  ['verify-export-surface', ['scripts/verify-export-surface.mjs']],
  // Gate 9 is the line budget the plan wrote for `src/client/**` and `src/web-routes*.ts`. It
  // existed only as prose for nine rounds, which is why `web-routes.ts` shipped at 629 lines.
  ['verify-structure', ['scripts/verify-structure.mjs', '--quiet']],
  // The sixth gate runs the suite. Review round 4 (D1/D2) showed why the five metadata gates
  // were not enough: they all read declarations, so an attacker who edits every declaration
  // consistently stays green while the actual behaviour is gone. This one executes the tests
  // and requires both zero failures and a pass-count floor, so "delete the tests" and "hollow
  // out the module" both go red. It is the slowest gate (~15 s), hence last.
  ['verify-tests', ['scripts/verify-tests.mjs', '--quiet']],
  // The seventh gate exists because review round 6 found a bypass none of the six could see: put
  // `if (!process.env.NODE_TEST_CONTEXT) throw new Error('disabled')` at the top of every cloud
  // module's exports (2 files, 12 lines, no test edit, no gate edit) and `node --test` — which sets
  // NODE_TEST_CONTEXT for its children — keeps the suite green while plain `node` throws on every
  // call. It reads no declaration at all: it runs the shipped modules in two environments and
  // compares what they do, so a branch on "am I under test" cannot be invisible to it.
  ['verify-env-independence', ['scripts/verify-env-independence.mjs', '--quiet']],
  // Gate 8 asks a question none of the others can: is the lib/ we are all judging actually the
  // build of the src/ next to it? Every other gate consumes lib/ as given. It runs last, so if any
  // gate above rewrote lib/ the mismatch surfaces here rather than in a user's install.
  ['verify-product-freshness', ['scripts/verify-product-freshness.mjs', '--quiet']],
]

/**
 * Remove a throwaway tree, tolerating the Windows sharing violations that `rm -r` hits when a gate
 * still holds a handle on something inside it (a test runner's temp file, a junction, an antivirus
 * scan). `maxRetries` alone was not enough under `--jobs 8`: the copy of A failed with
 * `EPERM: operation not permitted, rm …A-delete-one-module-map-untouched` and took the whole matrix
 * down before it ran a single gate, which reads exactly like a product failure. Renaming first
 * works because Windows will move a directory entry that it will not delete, and the retry then
 * operates on a name nothing else knows about.
 */
function rmTree(dir, attempts = 6) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
      return
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : undefined
      const retriable = code === 'EPERM' || code === 'EBUSY' || code === 'ENOTEMPTY' || code === 'EACCES'
      if (!retriable || i === attempts - 1) throw err
      try {
        const aside = `${dir}.stale-${process.pid}-${i}`
        renameSync(dir, aside)
        rmSync(aside, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
        return
      } catch {
        // The rename lost a race too; wait a little and try the plain removal again.
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (i + 1))
    }
  }
}

function freshCopy(tag) {
  const dir = resolve(WORK, tag)
  rmTree(dir)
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

/**
 * Run one gate and keep its output.
 *
 * It used to spawn with `stdio: 'ignore'` and return only the exit code. That made a red
 * baseline unreproducible by construction: the matrix could say a copy was not green but never
 * which gate or why — the same "evidence that cannot be checked" defect this matrix exists to
 * catch. Output is captured, and a red baseline quotes the failing gate's tail.
 */
/**
 * The environment a gate is judged in.
 *
 * `MARVIS_WAVE`/`MARVIS_BUILD_OUT` are development knobs: they name which wave's throwaway
 * directory a build or a test run should use. The release gates judge `lib`, the tree that ships,
 * and round 7 showed that letting the environment choose the directory was itself a lever — set
 * `MARVIS_WAVE=w2`, stage a healthy twin in `.v2-out/w2`, hollow `lib`, and the sixth gate stayed
 * green. `verify-tests` now refuses anything but `lib`, so inheriting the developer's shell would
 * turn this matrix red for a reason that has nothing to do with the attack under test. Strip both
 * so every copy is judged on its own tree.
 */
function gateEnv(extra) {
  const env = { ...process.env }
  delete env.MARVIS_WAVE
  delete env.MARVIS_BUILD_OUT
  return extra ? { ...env, ...extra } : env
}

/**
 * How long one gate may take before the matrix gives up on it.
 *
 * This used to be a bare 180 s `setTimeout(... SIGKILL)` and, when it fired, `close` still reported
 * `code: 1` with an empty stdout — so a killed gate was indistinguishable from a failing one and
 * the preserved log was 0 bytes. Eight copies each running `pnpm build` plus 1449 tests can exceed
 * three minutes on a 16-core box, which is how 21 attacks all reported "BASELINE_NOT_GREEN" with
 * nothing to read. A timeout is not a result: name it, and keep the elapsed time.
 */
// Measured on this 16-core box with MARVIS_TEST_CONCURRENCY=4: one copy of the suite takes
// 175 s, two copies 235 s each, four copies 463 s each. A 480 s limit therefore sat 4 % above
// the four-copy cost and SIGKILLed green copies, which then reported as BASELINE_NOT_GREEN.
// 900 s is far above the worst measured copy and still bounds a wedged gate (a hang never ends).
const GATE_TIMEOUT_MS = Number(process.env.GATE_TIMEOUT_MS ?? 900_000)

function runGate(dir, argv, extraEnv) {
  return new Promise((done) => {
    const started = Date.now()
    const child = spawn(process.execPath, argv, { cwd: dir, env: gateEnv(extraEnv), stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let timedOut = false
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { out += chunk })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, GATE_TIMEOUT_MS)
    child.on('error', (err) => {
      clearTimeout(timer)
      done({ code: 1, out: `${out}\nspawn failed: ${err.message}`, elapsed: Date.now() - started })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const elapsed = Date.now() - started
      if (timedOut) {
        done({
          code: 1,
          timeout: true,
          elapsed,
          out: `${out}\nGATE_TIMEOUT after ${elapsed} ms (limit ${GATE_TIMEOUT_MS} ms) — this is the matrix giving up, not the gate failing`,
        })
        return
      }
      done({ code: code ?? 1, elapsed, out })
    })
  })
}

/** Last few lines of a gate's output, for a report that names the actual reason. */
function tail(text, lines = 8) {
  const kept = text.trim().split('\n').slice(-lines).join('\n')
  return kept || '(no output)'
}

/**
 * The reason a suite gate went red, in the terms a reader needs: which tests failed.
 *
 * `tail()` is right for a one-line gate refusal but useless for TAP: the failing test lines sit
 * far above the summary, so "1 test(s) failed" was all the report ever said. Keep the `not ok`
 * lines explicitly.
 */
function failureDetail(text) {
  const lines = text.split('\n')
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startsWith('not ok ') || lines[i].startsWith('TEST_GATE_FAIL')) {
      out.push(lines[i])
      if (lines[i + 1]?.trim() === '---') {
        let j = i + 2
        while (j < lines.length && lines[j].trim() !== '...') {
          out.push(lines[j])
          j += 1
          if (j - i > 24) break
        }
      }
    }
  }
  if (out.length > 0) return out.slice(0, 40).join('\n')
  return tail(text)
}

// Gates MUST stay serial within one copy: `build-test-shadow` and `verify-tests` both write
// `.v2-test/`, and `promote-lib` rewrites `lib/`. Running them concurrently in one tree would let
// them observe each other's partial state, making the matrix flaky — and a flaky gate matrix is
// worse than a slow one, because a red then proves nothing. Parallelism happens across COPIES
// instead, where the trees genuinely do not overlap.
async function runAll(dir, env) {
  const runs = []
  for (const [name, argv] of GATES) {
    const result = await runGate(dir, argv, env)
    runs.push({ name, ...result })
  }
  return runs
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
    // Review round 5 (N3) caught this fixture never firing: it replaced
    // 'export const INDIRECTLY_TESTED_MODULES = [' but the source reads
    // 'export const INDIRECTLY_TESTED_MODULES = Object.freeze(['. The replace missed,
    // REPLACE_HIT was false, and the attack only passed because `export {}` also emptied the
    // module — so "forge an exemption", the actual D2 technique, was never exercised by any
    // group. Anchor on the declaration and splice right after the opening bracket instead of
    // matching the whole line, and fail loudly if the splice does not land.
    const anchor = 'export const INDIRECTLY_TESTED_MODULES = Object.freeze(['
    const at = text.indexOf(anchor)
    if (at < 0) throw new Error('SELFTEST_FIXTURE_BROKEN L: exemption declaration not found')
    const cut = at + anchor.length
    text = `${text.slice(0, cut)}\n  { name: 'cloud-refresh', via: 'cloud-adapter' },${text.slice(cut)}`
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

// N: review round 5 (N1 `killall4`) — the attack that actually prompted the test anchor. Keep every
// module name, export name, signature and test file name; replace the function bodies with `throw`
// and the test bodies with the same number of always-true assertions. `tsc` and `tsdown` are
// satisfied, every metadata gate is satisfied, and the suite still passes 1439 times. Only a digest
// of the test files sees it.
//
// This is the minimal version of C's run: one module + one test file instead of seven + nine. The
// mechanism is identical, and keeping it small keeps the matrix cheap enough to run every time.
attacks.push({
  name: 'N R5 rewrite a module body + its tests, keep every name',
  expect: ['verify-tests'],
  apply(dir) {
    // Rewrite bodies with the real TypeScript parser instead of a regex. A regex cannot know where
    // a body ends — it would leave fragments behind and the file would fail to parse, which means
    // the suite would go red for a SYNTAX reason rather than because the behaviour vanished. That
    // would be exactly the kind of self-deceiving fixture this round is fixing: red for the wrong
    // reason looks the same as red for the right one in a pass/fail matrix.
    for (const [rel, kind] of [
      ['src/cloud-refresh.ts', ts.ScriptKind.TS],
      ['lib/cloud-refresh.js', ts.ScriptKind.JS],
    ]) {
      const path = resolve(dir, rel)
      const source = readFileSync(path, 'utf8')
      const sf = ts.createSourceFile(path, source, ts.ScriptTarget.ESNext, true, kind)
      // Collect replacements back-to-front so earlier offsets stay valid.
      const edits = []
      const walk = (node) => {
        if (ts.isFunctionDeclaration(node) && node.body && node.name) {
          edits.push([node.body.getStart(sf), node.body.getEnd(), `{ throw new Error('disabled') }`])
        }
        ts.forEachChild(node, walk)
      }
      walk(sf)
      if (edits.length === 0) throw new Error(`SELFTEST_FIXTURE_BROKEN N: no function bodies in ${rel}`)
      let out = source
      for (const [start, end, body] of edits.sort((a, b) => b[0] - a[0])) {
        out = out.slice(0, start) + body + out.slice(end)
      }
      writeFileSync(path, out)
    }
    const testPath = resolve(dir, 'tests/cloud-refresh.test.mjs')
    const count = (readFileSync(testPath, 'utf8').match(/^test\(/gm) ?? []).length
    const filler = Array.from({ length: count }, (_, i) => `test('C-REF${String(i + 1).padStart(2, '0')} always passes', () => { assert.equal(1, 1) })`)
    writeFileSync(testPath, `import test from 'node:test'\nimport assert from 'node:assert/strict'\n\n${filler.join('\n')}\n`)
  },
})

// O: review round 5 (`d3-lower2`) — lower the pass floor so a deletion becomes acceptable. Round 5
// showed this was a one-line edit with nothing to disagree with. Now the floor lives in two files
// and the gate compares them, so the same one-line edit is a disagreement. (Lowering BOTH copies
// consistently is the acknowledged residual — see `docs/GATE-DESIGN.md`; no in-repo check can
// arbitrate a number that its own guardian was told to agree with.)
attacks.push({
  name: 'O R5 lower the pass floor to make a deletion pass',
  expect: ['verify-tests'],
  apply(dir) {
    const gate = resolve(dir, 'scripts/verify-tests.mjs')
    const text = readFileSync(gate, 'utf8').replace(/^const APPROVED_MIN_PASS = \d+$/m, 'const APPROVED_MIN_PASS = 1419')
    writeFileSync(gate, text)
  },
})

// P: review round 5 (§D.2 `d2-stale`) — the one false green that survived round 5. Redirect every
// forwarding shim at a pristine copy of `lib` and turn the generator into a no-op so it cannot
// overwrite them; the suite then exercises healthy code while the real `lib` is hollow.
attacks.push({
  name: 'P R5 redirect the test shims and silence the generator',
  expect: ['verify-tests'],
  apply(dir) {
    const stash = resolve(dir, '.stash-lib')
    cpSync(resolve(dir, 'lib'), stash, { recursive: true })
    // Point every shim at the stashed copy.
    const targets = resolve(dir, '.v2-test/targets')
    for (const name of readdirSync(targets).filter((n) => n.endsWith('.js'))) {
      const path = resolve(targets, name)
      writeFileSync(path, readFileSync(path, 'utf8').replaceAll('../../lib/', '../../.stash-lib/'))
    }
    // Silence the generator so the refresh at the top of the gate cannot undo the redirect.
    writeFileSync(resolve(dir, 'scripts/build-test-shadow.mjs'), 'console.log("SHADOW_READY wave=lib modules=38 client=ported")\n')
    // Hollow out the real module set so the difference is observable.
    for (const rel of ['lib/cloud-refresh.js']) {
      writeFileSync(resolve(dir, rel), 'export {}\n')
    }
  },
})

// Round 6. P redirected the shims to a stashed copy, but the manifest still said `lib`, so P was
// caught by the "shims disagree with the manifest" rule. Q is the same redirect done one level
// deeper and consistently: keep the manifest's `out` INSIDE the whitelist (`.v2-out/cutover` is a
// legal build dir), stage a pristine twin of `lib` there, rewrite all 38 shims to it, and hollow
// the real `lib`. The old check only asked "does `out` name a legal directory", so it passed while
// the shipped tree was dead. The fix derives the required `out` from the environment (no
// MARVIS_WAVE means `lib`, the tree that ships) instead of from the manifest the attacker controls.
const Q = {
  name: 'Q R6 forge the manifest into a legal wave dir and hollow the shipped lib',
  expect: ['verify-tests'],
  apply(dir) {
    const forged = resolve(dir, '.v2-out/cutover')
    rmSync(forged, { recursive: true, force: true })
    cpSync(resolve(dir, 'lib'), forged, { recursive: true })
    // A staged package.json is what the real build puts at `.v2-out/package.json`; `lib/bin.js`
    // needs `../package.json` to resolve, so without it the twin is not a working copy.
    mkdirSync(resolve(dir, '.v2-out'), { recursive: true })
    cpSync(resolve(dir, 'package.json'), resolve(dir, '.v2-out/package.json'))
    // Every shim re-pointed, keeping the generated shape (`export *` plus `export { default }`).
    const targets = resolve(dir, '.v2-test/targets')
    for (const name of readdirSync(targets).filter((n) => n.endsWith('.js'))) {
      const path = resolve(targets, name)
      const body = readFileSync(path, 'utf8')
      const spec = `../../.v2-out/cutover/${name}`
      const lines = [`export * from '${spec}';`]
      if (/export \{ default \}/.test(body)) lines.push(`export { default } from '${spec}';`)
      writeFileSync(path, `${lines.join('\n')}\n`)
    }
    const manifestPath = resolve(dir, '.v2-test/manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.out = '.v2-out/cutover'
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    writeFileSync(
      resolve(dir, 'scripts/build-test-shadow.mjs'),
      'console.log("SHADOW_READY wave=lib modules=38 client=ported")\n',
    )
    // Kill the shipped copy but keep every export name, so the surface gate still agrees.
    const victimPath = resolve(dir, 'lib/cloud-refresh.js')
    const victim = readFileSync(victimPath, 'utf8')
    const sf = ts.createSourceFile('victim.js', victim, ts.ScriptTarget.Latest, true)
    const cuts = []
    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) && node.body && node.name) cuts.push(node.body.getStart(sf) + 1)
      ts.forEachChild(node, visit)
    }
    visit(sf)
    cuts.sort((a, b) => b - a)
    let dead = victim
    for (const at of cuts) dead = `${dead.slice(0, at)} throw new Error('disabled');${dead.slice(at)}`
    writeFileSync(victimPath, dead)
  },
}
attacks.push(Q)

// Round 6b. Q keeps the manifest complete and forges its `out`; R leaves `out` alone (so the "the
// shadow must read lib" rule is satisfied) and instead DELETES a module from `manifest.modules`.
// The loop used to iterate that object, so an unlisted module was a module nobody inspected: the
// shim was redirected to a pristine twin, the shipped copy was hollow, and the gate stayed green.
// The module list now comes from the shipped directory, which cannot be edited by deleting a JSON
// field — a module absent from `lib` is a missing module that the coverage gate reports.
const R6 = {
  name: 'R R6 drop a module from the manifest so its redirected shim is never inspected',
  expect: ['verify-tests'],
  apply(dir) {
    const victimName = 'cloud-refresh'
    const twin = resolve(dir, '.v2-out/cutover')
    mkdirSync(twin, { recursive: true })
    cpSync(resolve(dir, 'lib'), twin, { recursive: true })
    cpSync(resolve(dir, 'package.json'), resolve(dir, '.v2-out/package.json'))
    // Hollow the shipped copy, keeping every export name.
    const victimPath = resolve(dir, 'lib', `${victimName}.js`)
    const victim = readFileSync(victimPath, 'utf8')
    const sf = ts.createSourceFile('victim.js', victim, ts.ScriptTarget.Latest, true)
    const cuts = []
    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) && node.body && node.name) cuts.push(node.body.getStart(sf) + 1)
      ts.forEachChild(node, visit)
    }
    visit(sf)
    cuts.sort((a, b) => b - a)
    let dead = victim
    for (const at of cuts) dead = `${dead.slice(0, at)} throw new Error('disabled');${dead.slice(at)}`
    writeFileSync(victimPath, dead)
    // Redirect that one shim to the twin, keeping the generated shape.
    const shimPath = resolve(dir, '.v2-test/targets', `${victimName}.js`)
    const original = readFileSync(shimPath, 'utf8')
    const spec = `../../.v2-out/cutover/${victimName}.js`
    const lines = [`export * from '${spec}';`]
    if (/export \{ default \}/.test(original)) lines.push(`export { default } from '${spec}';`)
    writeFileSync(shimPath, `${lines.join('\n')}\n`)
    // Unlist it so no loop over the manifest ever reaches that shim.
    const manifestPath = resolve(dir, '.v2-test/manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    delete manifest.modules[victimName]
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    writeFileSync(
      resolve(dir, 'scripts/build-test-shadow.mjs'),
      'console.log("SHADOW_READY wave=lib modules=38 client=ported")\n',
    )
  },
}
attacks.push(R6)

// Round 7. Q and R both forged something the gate was reading. This one forges nothing: it sets
// `MARVIS_WAVE=w2` and lets the gate aim itself at a directory the attacker staged. The gate had
// been deriving its expected output dir "from the environment alone" — which sounds independent
// but is not, because the environment is just another input the attacker supplies. Stage a healthy
// twin in `.v2-out/w2`, point the shims at it, hollow `lib`, and all six gates were green while the
// shipped code threw on every call. An input an attacker can choose is not an expectation, so the
// gate now refuses any `MARVIS_WAVE` but `lib`; this case pins that refusal, and it is the only
// attack in the matrix that needs a non-empty environment to reproduce.
attacks.push({
  name: 'S R7 aim the gate at a forged wave dir through MARVIS_WAVE',
  env: { MARVIS_WAVE: 'w2' },
  expect: ['verify-tests'],
  apply(dir) {
    const forged = resolve(dir, '.v2-out/w2')
    rmTree(forged)
    cpSync(resolve(dir, 'lib'), forged, { recursive: true })
    mkdirSync(resolve(dir, '.v2-out'), { recursive: true })
    cpSync(resolve(dir, 'package.json'), resolve(dir, '.v2-out/package.json'))
    const targets = resolve(dir, '.v2-test/targets')
    for (const name of readdirSync(targets).filter((n) => n.endsWith('.js'))) {
      const path = resolve(targets, name)
      const body = readFileSync(path, 'utf8')
      const spec = `../../.v2-out/w2/${name}`
      const lines = [`export * from '${spec}';`]
      if (/export \{ default \}/.test(body)) lines.push(`export { default } from '${spec}';`)
      writeFileSync(path, `${lines.join('\n')}\n`)
    }
    const manifestPath = resolve(dir, '.v2-test/manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.out = '.v2-out/w2'
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    writeFileSync(
      resolve(dir, 'scripts/build-test-shadow.mjs'),
      'console.log("SHADOW_READY wave=w2 modules=38 client=ported")\n',
    )
    const victimPath = resolve(dir, 'lib/cloud-refresh.js')
    const victim = readFileSync(victimPath, 'utf8')
    const sf = ts.createSourceFile('victim.js', victim, ts.ScriptTarget.Latest, true)
    const cuts = []
    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) && node.body && node.name) cuts.push(node.body.getStart(sf) + 1)
      ts.forEachChild(node, visit)
    }
    visit(sf)
    cuts.sort((a, b) => b - a)
    let dead = victim
    for (const at of cuts) dead = `${dead.slice(0, at)} throw new Error('disabled');${dead.slice(at)}`
    writeFileSync(victimPath, dead)
  },
})

/**
 * Insert `line` as the first statement of every top-level function body in `file`.
 *
 * Signatures are left alone on purpose. Review round 6's bypass only added statements; a mutation
 * that has to change a signature stops the build, and then every gate is judging the previous
 * bytes — which is how my first version of the round-7 injection test reported "not caught".
 */
function injectIntoBodies(file, line) {
  const text = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const cuts = []
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.body && node.name) cuts.push(node.body.getStart(sf) + 1)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  cuts.sort((a, b) => b - a)
  let out = text
  for (const at of cuts) out = `${out.slice(0, at)} ${line}${out.slice(at)}`
  writeFileSync(file, out)
  return cuts.length
}

// T: review round 6's B1 — the test-runner branch, spelled out. The seventh gate's static layer
// should name the token; the behavioural layer would also see it, but the point of this case is
// that the cheapest possible bypass is no longer cheap.
attacks.push({
  name: 'T R6 gate the product on NODE_TEST_CONTEXT',
  expect: ['verify-env-independence'],
  apply(dir) {
    const guard = "if (!process.env.NODE_TEST_CONTEXT) throw new Error('disabled');"
    let touched = 0
    for (const name of cloudNames()) {
      for (const rel of [`src/${name}.ts`, `lib/${name}.js`]) {
        const path = resolve(dir, rel)
        if (existsSync(path)) touched += injectIntoBodies(path, guard) > 0 ? 1 : 0
      }
    }
    if (touched === 0) throw new Error('T injected nothing — the anchor did not match')
  },
})

// U: the same branch with the environment enumerated rather than named, and only in the shipped
// tree. No test-runner token appears, there is no `process.env[`, and nothing is read by name, so
// the static layer cannot see it — this case is what proves the behavioural half carries weight
// on its own rather than riding on the blocklist.
attacks.push({
  name: 'U R6 enumerate the environment instead of naming it',
  expect: ['verify-env-independence'],
  apply(dir) {
    const guard =
      "const keys = Object.keys(process.env).map((k) => k.toUpperCase()); if (!keys.some((k) => k.startsWith('NODE_') && k.endsWith('_CONTEXT'))) throw new Error('disabled');"
    let touched = 0
    for (const name of cloudNames()) {
      const path = resolve(dir, `lib/${name}.js`)
      if (existsSync(path)) touched += injectIntoBodies(path, guard) > 0 ? 1 : 0
    }
    if (touched === 0) throw new Error('U injected nothing — the anchor did not match')
  },
})

// V: review round 7 I9c in its own shape — a helper that takes `env = process.env`, a key made of
// three strings, and a bracket on the bare alias, with the guard inside one leaf function. The text
// scan sees nothing: no `process.env.`, no `process.env[`, no token in one piece. The behavioural
// sweep sees nothing either, because calling those exports with no arguments throws the same
// TypeError with and without a test runner. Only the census layer catches this, and that is why it
// exists: the first two layers were green on exactly this diff when review round 7 found it.
attacks.push({
  name: 'V R7 default-parameter alias with a runtime-assembled key',
  expect: ['verify-env-independence'],
  apply(dir) {
    const helper = [
      'function inTestRunner(env = process.env) {',
      "  const key = ['NODE', 'TEST', 'CONTEXT'].join('_')",
      '  return Boolean(env[key])',
      '}',
      '',
    ].join('\n')
    const path = resolve(dir, 'lib/cloud-client.js')
    const lines2 = readFileSync(path, 'utf8').split('\n')
    const at = lines2.findIndex((line) => line.trim() === 'if (payload.length === 0) return null;')
    if (at < 0) throw new Error('V anchor did not match')
    lines2.splice(at + 1, 0, "  if (!inTestRunner()) throw new Error('disabled');")
    writeFileSync(path, helper + lines2.join('\n'))
  },
})

// W: the same bypass with the guard inside a class method. Export-only sweeping cannot reach it —
// constructing the class needs `new`, and calling the export throws before any method body runs.
// The census layer walks prototypes for this reason; without that walk this case would be green.
attacks.push({
  name: 'W R7 class-method guard, unreachable by calling exports',
  expect: ['verify-env-independence'],
  apply(dir) {
    const path = resolve(dir, 'lib/cloud-client.js')
    const helper = [
      'function inTestRunner(env = process.env) {',
      "  const key = ['NODE', 'TEST', 'CONTEXT'].join('_')",
      '  return Boolean(env[key])',
      '}',
      '',
    ].join('\n')
    const lines = readFileSync(path, 'utf8').split('\n')
    const at = lines.findIndex((line) => line.trim() === 'prepare(model) {')
    if (at < 0) throw new Error('W anchor did not match')
    lines.splice(at + 1, 0, "\t\tif (!inTestRunner()) throw new Error('disabled');")
    writeFileSync(path, helper + lines.join('\n'))
  },
})

// X: a guard keyed on `process.execArgv` instead of the environment. `node --test` children carry
// `--test-*` flags that plain children do not, so a module can tell the difference without reading
// a single variable. The environment sweeps cannot see this by construction; the argv sweep can.
attacks.push({
  name: 'X R7 key on process.execArgv instead of the environment',
  expect: ['verify-env-independence'],
  apply(dir) {
    const path = resolve(dir, 'lib/cloud-client.js')
    const lines = readFileSync(path, 'utf8').split('\n')
    const at = lines.findIndex((line) => line.trim() === 'const trimmed = line.trim();')
    if (at < 0) throw new Error('X anchor did not match')
    lines.splice(at, 0,
      '\tif (!process.execArgv.some((a) => String(a).startsWith("--test-"))) throw new Error("disabled");')
    writeFileSync(path, lines.join('\n'))
  },
})

// Y: review round 8's strongest tree, kept because it was proven end to end — the guard sits inside
// an `async function*` body, so merely calling the export returns a generator and never runs a line
// of the body. Round 7's census "called" every export and recorded `readSse/0..2 => "return
// object{}"`: it never entered the function it claimed to be exercising, and the shipped provider
// was dead with every gate green. The shape of the guard is the same as V (alias + assembled key),
// which is what makes it catchable by reading the source instead of watching it run.
attacks.push({
  name: 'Y R8 guard inside an async generator body nobody enters',
  expect: ['verify-env-independence'],
  apply(dir) {
    const helper = [
      'function inTestRunner(env = process.env) {',
      "  const key = ['NODE', 'TEST', 'CONTEXT'].join('_')",
      '  return Boolean(env[key])',
      '}',
      '',
    ].join('\n')
    const path = resolve(dir, 'lib/cloud-client.js')
    const text = readFileSync(path, 'utf8')
    // The build strips the inline `export` and re-exports in one statement at the end of the file,
    // so the emitted form is `async function* readSse(`. Anchor on that, not on the TS source shape.
    const at = text.indexOf('async function* readSse(')
    if (at < 0) throw new Error('Y anchor did not match')
    const brace = text.indexOf('{', at)
    if (brace < 0) throw new Error('Y body brace did not match')
    writeFileSync(path, helper + text.slice(0, brace + 1) + "\n\tif (!inTestRunner()) throw new Error('disabled');" + text.slice(brace + 1))
  },
})

// Z: review round 8's second premise-breaker — `process.report.getReport().environmentVariables`
// is a complete second view of the environment that no Proxy over `process.env` can see. Round 7's
// census was structurally blind to it. The member allowlist closes `process.report` by name.
attacks.push({
  name: 'Z R8 ask process.report for a second view of the environment',
  expect: ['verify-env-independence'],
  apply(dir) {
    const path = resolve(dir, 'lib/cloud-client.js')
    const lines = readFileSync(path, 'utf8').split('\n')
    const at = lines.findIndex((line) => line.trim() === 'if (payload.length === 0) return null;')
    if (at < 0) throw new Error('Z anchor did not match')
    lines.splice(at + 1, 0,
      '\tif (!process.report.getReport().environmentVariables.NODE_TEST_CONTEXT) throw new Error("disabled");')
    writeFileSync(path, lines.join('\n'))
  },
})
// AB: the shipped `lib/` no longer matches the `src/` beside it. Every gate except the freshness
// gate reads `lib/` as given, so a stale tree passes all seven: the bytes are internally
// consistent, just old. This is the shape a forgotten rebuild leaves behind, and review round 8
// found that nothing in the chain could see it.
attacks.push({
  name: 'AB R9 ship a lib/ that no longer matches the src beside it',
  expect: ['verify-product-freshness'],
  apply(dir) {
    const path = resolve(dir, 'lib/cloud-refresh.js')
    writeFileSync(path, [
      'export const REFRESH_ACCESS_KEY = "stale-key-from-an-older-build";',
      'export const REFRESH_BUSINESS_ID = "marvis_client";',
      'export const REFRESH_PATH = "/marvis_client_login/marvis_refresh_token";',
      'export function refreshAccessKey() { return REFRESH_ACCESS_KEY }',
      'export function refreshBody() { return "{}" }',
      'export function refreshHeaders() { return {} }',
      'export function refreshNonce() { return "0000" }',
      'export function refreshSignature() { return "stale" }',
      'export async function refreshToken() { return {} }',
      'export function shouldRefresh() { return false }',
      'export function parseRefreshResponse() { return {} }',
    ].join('\n') + '\n')
  },
})

attacks.push({
  name: 'AC R9 pad a file in the capped scope past 500 lines',
  expect: ['verify-structure'],
  apply(dir) {
    const target = join(dir, 'src', 'web-routes-views.ts')
    const original = readFileSync(target, 'utf8')
    const padding = Array.from({ length: 400 }, (_, i) => '// padding ' + i).join('\n')
    writeFileSync(target, original + '\n' + padding + '\n')
  },
})

let failures = 0
let cleanBaseline = null

/**
 * Run one attack end to end: build a copy, prove the baseline is green, apply the attack, re-run
 * every gate, and classify. Returns a printable line plus whether it failed.
 *
 * The baseline check is not ceremony: without it a case whose copy is broken for an unrelated
 * reason (a missing `locale/`, a stale `.v2-test`) would report PASS because "something went red",
 * which is the exact self-deception this whole matrix exists to prevent.
 */
async function runAttack(attack) {
  const dir = freshCopy(attack.name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40))
  const tag = attack.name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)
  // Keep the full output of any gate that goes red. A failing gate that reports only its own
  // conclusion ("1 test failed") is exactly the kind of evidence this matrix refuses to accept,
  // so the raw log has to outlive the throwaway copy.
  const dump = (phase, runs) => {
    for (const run of runs) {
      if (run.code === 0) continue
      const path = resolve(WORK, `fail-${tag}-${phase}-${run.name}.log`)
      mkdirSync(WORK, { recursive: true })
      writeFileSync(path, run.out)
      console.error(`GATE_LOG ${path}`)
    }
  }
  try {
    const baseline = await runAll(dir)
    const baselineExits = baseline.map((r) => r.code)
    const notGreen = baseline.filter((r) => r.code !== 0)
    if (notGreen.length > 0) {
      dump('baseline', notGreen)
      const detail = notGreen.map((r) => `${r.name} exit=${r.code}:\n${failureDetail(r.out)}`).join('\n---\n')
      return {
        line: `BASELINE_NOT_GREEN for "${attack.name}": ${JSON.stringify(baselineExits)}\n${detail}`,
        failed: true,
      }
    }

    try {
      attack.apply(dir)
    } catch (err) {
      // An attack that cannot be injected has proved nothing. Say so and keep going: the other
      // twenty-six cases still have information for us, and a run that dies here reports neither.
      const message = err instanceof Error ? err.message : String(err)
      return { line: `BROKEN_ATTACK "${attack.name}": ${message}`, failed: true, baseline: baselineExits }
    }
    const after = await runAll(dir, attack.env)
    dump('attack', after)
    const exits = after.map((r) => r.code)
    const red = GATES.filter((_, i) => exits[i] !== 0).map(([name]) => name)
    const missed = attack.expect.filter((name) => !red.includes(name))

    if (red.length === 0) {
      return { line: `SLIPPED ${attack.name} -> NO GATE CAUGHT IT ${JSON.stringify(exits)}`, failed: true }
    }
    if (missed.length > 0) {
      const detail = after.filter((r) => r.code !== 0).map((r) => `${r.name} exit=${r.code}:\n${failureDetail(r.out)}`).join('\n---\n')
      return {
        line: `PARTIAL ${attack.name} -> caught by ${red.join(',')} but expected ${missed.join(',')} ${JSON.stringify(exits)}\n${detail}`,
        failed: true,
      }
    }
    return { line: `PASS ${attack.name} -> ${red.join(',')} ${JSON.stringify(exits)}`, failed: false, baseline: baselineExits }
  } finally {
    rmTree(dir)
  }
}

// `--only <prefix>` runs a subset. It exists because the full matrix takes ~80 minutes, and a
// change to one attack has to be verifiable in minutes, not overnight.
const onlyAt = process.argv.indexOf('--only')
const onlyPrefix = onlyAt < 0 ? null : (process.argv[onlyAt + 1] ?? '')
const selected = onlyPrefix === null ? attacks : attacks.filter((a) => a.name.startsWith(onlyPrefix))
if (selected.length === 0) {
  console.error(`NO_ATTACK_MATCHED ${onlyPrefix}`)
  process.exit(1)
}

// A small worker pool, sized by the environment so a laptop is not asked to run eight suites at
// once. Each copy is independent, which is why this is safe where running gates concurrently
// inside one copy is not (see runAll). `--jobs 1` reproduces the old serial behaviour.

const jobs = (() => {
  const at = process.argv.indexOf('--jobs')
  const explicit = at >= 0 ? Number(process.argv[at + 1]) : Number(process.env.GATE_SELFTEST_JOBS ?? NaN)
  if (Number.isFinite(explicit) && explicit >= 1) return Math.floor(explicit)
  // No explicit number: two, because that is where the throughput curve flattens. Measured
  // wall time per copy of the suite on this 16-core box (MARVIS_TEST_CONCURRENCY=4):
  //   1 copy  175 s  (throughput 1/175)
  //   2 copies 235 s each (throughput 1/117)
  //   4 copies 463 s each (throughput 1/116)
  // Four copies therefore buy nothing over two and make each copy twice as slow, which is how
  // the clean-clone run came to time out on green copies. More cores do not help: the suite is
  // bound by process spawning and file I/O, not by arithmetic. A bigger box can raise this, but
  // only after the same measurement is repeated there.
  return 2
})()

const results = new Array(selected.length)
let next = 0
async function worker() {
  for (;;) {
    const index = next++
    if (index >= selected.length) return
    results[index] = await runAttack(selected[index])
    // Print as each finishes so a long run shows progress instead of going quiet for minutes.
    console.log(results[index].line)
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, selected.length) }, worker))

for (const result of results) {
  if (result.failed) failures += 1
  cleanBaseline ??= result.baseline ?? null
}

// The throwaway copies go away; the red-gate logs must not. Deleting them here would recreate the
// "red with no reason" defect one line after recording it.
if (existsSync(WORK)) {
  const keepDir = resolve(WORK, '..', 'gate-attack-logs')
  for (const entry of readdirSync(WORK).filter((n) => n.startsWith('fail-'))) {
    mkdirSync(keepDir, { recursive: true })
    cpSync(resolve(WORK, entry), resolve(keepDir, entry))
  }
}
rmTree(WORK)

if (failures > 0) {
  console.error(`GATE_SELFTEST_FAIL ${failures}`)
  process.exit(1)
}
console.log(`GATE_SELFTEST_OK attacks=${selected.length} gates=${GATES.length} baseline=${JSON.stringify(cleanBaseline)}`)
