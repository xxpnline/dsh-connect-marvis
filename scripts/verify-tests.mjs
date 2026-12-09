#!/usr/bin/env node
/**
 * The sixth gate: pin what the tests ARE, then run them and require green + large enough.
 *
 * History, because each round found the previous version trusting something it should not have:
 *
 *   round 4 — none of the five metadata gates executed the suite at all (`grep -rn "node --test"
 *   scripts/*.mjs` was empty), so an attacker who edited every declaration consistently stayed
 *   green while the behaviour was gone. Fixed by running the suite here.
 *
 *   round 5 — this gate then trusted its own input. It gated on `# fail`, `# pass` and a file
 *   count, but nothing said WHICH tests, or what they contain. Reproduced bypasses:
 *     · `killall4`   — 32 function bodies -> `throw` (signatures intact, tsc + tsdown happy) and
 *                      9 test files -> the same number of always-true assertions: all six green.
 *     · `d1-inflate` — append 50 always-true assertions: pass 1489, green (the floor has no ceiling).
 *     · `d1-offset`  — 20 tests -> 1 real + 19 filler elsewhere: pass 1439, green.
 *     · `d1-split`   — delete a file, split another to restore the count, add filler: green.
 *     · `d1-max2`    — keep the 7 cloud file names, replace every test with filler: green.
 *     · `d3-lower2`  — lower both floors; they existed in exactly one file each: green.
 *   Every one of those changes the TEXT of a test file, so every one is a digest hit.
 *
 * So the gate now checks three things, cheapest first:
 *   1. the test tree matches `scripts/approved-tests.mjs` by name AND sha256 — a rewritten,
 *      added, deleted or reordered test file is red before anything runs;
 *   2. the two floors here agree with the second copy in that same anchor file — `d3-lower2` was
 *      a two-line edit with nothing to disagree, now it is a disagreement;
 *   3. `# fail` is 0 and `# pass` meets the floor.
 *
 * Changing a test is a two-step, review-visible act:
 *
 *   node scripts/approved-tests.mjs --write     # rewrite the digests
 *   # bump ANCHOR_MIN_PASS / ANCHOR_MIN_TEST_FILES here and in the anchor when adding tests
 *
 * What this does NOT do: it cannot stop a determined attacker who rewrites the tests, regenerates
 * the anchor and then presses on. No gate in this repository can — the anchor and the thing it
 * guards share one writable tree, and every gate that could arbitrate is itself in that tree. What
 * it does is remove every path that leaves the tests' text untouched, and turn the remaining path
 * into a multi-file diff full of digest changes that a reviewer cannot miss.
 *
 * Usage:
 *   node scripts/verify-tests.mjs            # verify the anchor, run the suite, gate on it
 *   node scripts/verify-tests.mjs --quiet    # only print the verdict line
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'

import {
  ANCHOR_MIN_PASS,
  ANCHOR_MIN_TEST_FILES,
  APPROVED_TEST_FILES,
  REPO_ROOT as ROOT,
  TESTS_DIR,
  digestOf,
  testFilesOnDisk,
} from './approved-tests.mjs'
import { APPROVED_RUNTIME_TOTAL } from './approved-modules.mjs'

const quiet = process.argv.includes('--quiet')

/**
 * Minimum passing tests for v0.7.1. v0.7.0 shipped 1436 passing; v0.7.1 added the budget/ledger
 * tests (1439), then the Windows lock tests in batches, each landing as a commit: D122/D123 for the
 * EPERM contention (1441, 8c56f43), D124/D125 for the tri-state staleness (1443, 8638036),
 * D126–D129 for the identity check, the spin budget and the two loop deadlines (1447, f7aa7f2), and
 * D130–D132 for the default deadline, holder liveness and release identity (1450, 0027f62), and then
 * the round-9 tests for the C-A09 export resolution and the secret scanner's own rules (1456),
 * and finally the entry-point tests the coverage review asked for: `models refresh` was a real
 * function with no caller and `stats`/`daily` had no end-to-end test, so both got product
 * entry points pinned by five tests (1461), and then the round-9 secret-scanner tests that
 * pin the widened rules and the file-scoped allow-list (1463 — that is what the tests were for; the
 * constant itself jumped straight from 1456 to 1461, so 1463 was never a committed floor value).
 * Y114-Y116 add the G5 success path and the catalogue-scope regression (1466); S25 pins the two
 * HTTP readers to the same scope (1467); the shape tests B116/B116b-d, A151b/A151c, B117-B117e and
 * their rewrite of three tests that had certified the erasure (1476); and the array-is-not-a-record
 * case plus the snapshot day table take it to 1481.
 *
 * The intermediate values 1444, 1445 and 1448 appear in earlier drafts of this comment but were
 * never committed as constants: those tests were written between commits. `git log -S` on the two
 * floor constants returns 1439/1441/1443/1447/1450/1452/1456/1461/1466/1467/1476/1481/1485 and nothing else; 1470, 1472 and
 * 1483 are values a comment claimed or a working tree held, and no commit ever carried them. Never lower this to make a deletion
 * pass — add tests instead. It must equal `ANCHOR_MIN_PASS` in `scripts/approved-tests.mjs`; the
 * pair is the anchor.
 */
const APPROVED_MIN_PASS = 2002

/** Minimum number of test FILES. Must equal `ANCHOR_MIN_TEST_FILES`. */
const APPROVED_MIN_TEST_FILES = 122

function fail(message) {
  console.log(`TEST_GATE_FAIL ${message}`)
  process.exit(1)
}

/**
 * Report a failing run by naming the failing tests, not just the count.
 *
 * The gate used to print `TEST_GATE_FAIL 1 test(s) failed` and nothing else — and under `--quiet`
 * (the way the self-test matrix invokes it) not even that, because the summary line is suppressed
 * too. A red gate whose output does not say what broke is not evidence; it cost a full flake hunt
 * to discover that this was happening inside the matrix's baseline check.
 */
function failingTestLines(text, limit = 12) {
  const lines = text.split('\n')
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith('not ok ')) continue
    if (out.length >= limit) {
      out.push(`... and more`)
      break
    }
    out.push(lines[i])
    // The diagnostic block follows the `not ok` line: `  ---`, error/message/stack, `  ...`.
    // Without it the report names a test but not the reason, which is half an answer.
    if (lines[i + 1]?.trim() === '---') {
      let j = i + 2
      while (j < lines.length && lines[j].trim() !== '...') {
        out.push(lines[j])
        j += 1
        if (j - i > 24) break
      }
    }
  }
  if (out.length === 0) return ''
  return `\n${out.join('\n')}`
}

// ---- 1. the floors agree with their second copy -----------------------------
// Deliberately two literals in two files rather than one imported constant: a single constant
// lowered in one place has nothing to contradict it, which is exactly how `d3-lower2` stayed green.
if (APPROVED_MIN_PASS !== ANCHOR_MIN_PASS) {
  fail(`the two copies of the pass floor disagree (verify-tests=${APPROVED_MIN_PASS}, approved-tests=${ANCHOR_MIN_PASS})`)
}
if (APPROVED_MIN_TEST_FILES !== ANCHOR_MIN_TEST_FILES) {
  fail(
    `the two copies of the test-file floor disagree (verify-tests=${APPROVED_MIN_TEST_FILES}, approved-tests=${ANCHOR_MIN_TEST_FILES})`,
  )
}

// ---- 2. the test tree is the approved one, byte for byte --------------------
const onDisk = testFilesOnDisk()
const approvedNames = APPROVED_TEST_FILES.map((entry) => entry.name)
const approvedSet = new Set(approvedNames)
const diskSet = new Set(onDisk)

const missing = approvedNames.filter((name) => !diskSet.has(name))
if (missing.length > 0) fail(`approved test file(s) missing: ${missing.join(', ')}`)

const unapproved = onDisk.filter((name) => !approvedSet.has(name))
if (unapproved.length > 0) {
  fail(`unapproved test file(s): ${unapproved.join(', ')} (run: node scripts/approved-tests.mjs --write)`)
}

const rewritten = []
for (const entry of APPROVED_TEST_FILES) {
  const path = join(TESTS_DIR, entry.name)
  if (!existsSync(path)) continue // already reported as missing above
  const actual = digestOf(path)
  if (actual !== entry.sha256) rewritten.push(`${entry.name} (expected ${entry.sha256.slice(0, 12)}…, found ${actual.slice(0, 12)}…)`)
}
if (rewritten.length > 0) {
  fail(
    `test content changed in ${rewritten.length} file(s): ${rewritten.join('; ')}. ` +
      'If this is a real change, regenerate the anchor with `node scripts/approved-tests.mjs --write` and review the digest diff.',
  )
}

if (onDisk.length < APPROVED_MIN_TEST_FILES) {
  fail(`only ${onDisk.length} test files, expected at least ${APPROVED_MIN_TEST_FILES} (a test file was deleted)`)
}

// ---- 3. this gate judges exactly one tree -----------------------------------
// Round 7 showed why "derive the expected output dir from the environment alone" was still a lever:
// `MARVIS_WAVE` is a plain environment variable, so an attacker who could set it could point this
// gate at a forged `.v2-out/w2` staged from a healthy `lib`, hollow the real `lib`, and stay green
// — the same forgery as Q, with the environment supplying the missing half instead of the manifest.
// An input an attacker can choose is not an expectation, so the expectation here is the constant
// `lib`, the promoted tree, the bytes that ship.
//
// This check runs FIRST, before the shadow refresh below. When it sat after the refresh,
// `MARVIS_WAVE=w2` happened to die in the generator with `TARGET_STALE` instead — red, but for a
// reason that only exists because `.v2-out/w2` is incomplete on this machine. No-op the generator
// and the old ordering would have judged whatever tree the environment named. A refusal that
// depends on another file failing first is not a refusal.
//
// Wave-time runs are a development convenience and they use `pnpm test`, whose `pretest` reads
// `MARVIS_WAVE`; this gate is the release gate and it judges exactly one tree.
const requestedWave = process.env.MARVIS_WAVE
if (requestedWave !== undefined && requestedWave !== 'lib') {
  fail(
    `MARVIS_WAVE=${JSON.stringify(requestedWave)} but this gate only judges the promoted lib, the tree that ships ` +
      '(wave-time runs use `pnpm test`, not `pnpm verify:tests`)',
  )
}
const expectedOut = 'lib'

// ---- 4. run the suite for real ---------------------------------------------
// Refresh the shadow targets first, exactly like `pretest` does. Without this the suite would test
// whatever `.v2-test` happened to hold from the previous run, which is the "green against stale
// artefacts" failure mode this project has hit before.
try {
  execFileSync(process.execPath, ['scripts/build-test-shadow.mjs', '--from-env'], {
    cwd: ROOT,
    stdio: 'pipe',
    // Pin it rather than inheriting: the refusal above already guarantees this is `lib`, and an
    // explicit value means the refresh cannot disagree with the tree this gate is about to judge.
    env: { ...process.env, MARVIS_WAVE: 'lib' },
  })
} catch (err) {
  fail(`could not refresh the test shadow: ${err.message}`)
}

// The failure mode this section exists for: rewrite the 38 forwarding shims to re-export from a
// pristine copy of the code, then make `build-test-shadow.mjs` a no-op so it will not overwrite
// them. The suite then runs against healthy code while the real `lib` is hollow, and `TEST_GATE`
// says OK. Two edits, but nobody was looking at the shims at all.
//
// Two more rounds of the same idea, each one level deeper:
//   · round 6 — keep `manifest.out` inside the directory whitelist (`.v2-out/cutover` is legal),
//     stage a healthy twin there, rewrite the shims to it, hollow the real `lib`. The whitelist
//     constrained a directory NAME; it did not say "the shadow must read the tree that ships".
//     `manifest.out` is itself generated by the file the attacker no-ops, so trusting it certified
//     itself.
//   · round 7 — the same forgery with the environment supplying the direction to aim in, which the
//     refusal at the top of this file now nails down: `expectedOut` is the constant `lib`, and the
//     shim check below verifies every module of that tree against it.
try {
  const manifest = JSON.parse(readFileSync(join(ROOT, '.v2-test', 'manifest.json'), 'utf8'))
  const shimDir = join(ROOT, '.v2-test', 'targets')
  if (manifest.out !== expectedOut) {
    fail(
      `the test shadow points at ${JSON.stringify(manifest.out)} but this gate requires ${JSON.stringify(expectedOut)} ` +
        '(the promoted lib is the tree that ships; wave-time runs use `pnpm test`)',
    )
  }
  // The list of modules is taken from the tree that ships, not from the manifest. Round 6 also
  // showed why: `manifest.modules` decides which shims get inspected, so deleting an entry from it
  // removes that module from scrutiny while leaving its (possibly redirected) shim in place. The
  // directory contents cannot be edited by deleting a line in a JSON file — a module that is gone
  // from `lib` is a missing module, which the coverage gate reports separately.
  const shipped = readdirSync(resolve(ROOT, expectedOut))
    .filter((name) => name.endsWith('.js'))
    .map((name) => name.slice(0, -'.js'.length))
    .sort()
  if (shipped.length !== APPROVED_RUNTIME_TOTAL) {
    fail(`the ${expectedOut} tree has ${shipped.length} runtime modules, expected ${APPROVED_RUNTIME_TOTAL}`)
  }
  const manifestNames = Object.keys(manifest.modules ?? {})
  const missingFromManifest = shipped.filter((name) => !manifestNames.includes(name))
  if (missingFromManifest.length > 0) {
    fail(`the test shadow does not know about ${missingFromManifest.join(', ')} (stale shadow)`)
  }
  const wrong = []
  for (const name of shipped) {
    const target = resolve(ROOT, expectedOut, `${name}.js`)
    if (!existsSync(target)) {
      wrong.push(`${name} (no ${expectedOut}/${name}.js)`)
      continue
    }
    const shimPath = join(shimDir, `${name}.js`)
    if (!existsSync(shimPath)) {
      wrong.push(`${name} (shim missing)`)
      continue
    }
    const expected = relative(shimDir, target).split(sep).join('/')
    const spec = expected.startsWith('.') ? expected : `./${expected}`
    const body = readFileSync(shimPath, 'utf8')
    // The spec must appear as the whole module specifier, not as a prefix of a longer one: a shim
    // reading `'../../lib/cloud-refresh.js.bak'` contains `'../../lib/cloud-refresh.js'`.
    const quoted = new RegExp(`['"]${spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`)
    if (!quoted.test(body)) wrong.push(`${name} (expected ${spec})`)
  }
  if (wrong.length > 0) {
    fail(
      `test shim(s) do not point at ${expectedOut}/: ${wrong.slice(0, 6).join(', ')}${wrong.length > 6 ? ` … +${wrong.length - 6}` : ''}`,
    )
  }
} catch (err) {
  // `fail()` exits the process, so reaching this catch means the manifest could not be read at all
  // — a broken shadow, not a redirected one.
  fail(`could not verify the test shims: ${err.message}`)
}

/**
 * Run the suite with the state directory redirected.
 *
 * The suite does write real state: several `createWebRoutes({...})` calls omit `home`, so
 * `appendActivity` falls back to the host home and appends to `~/.dsh/marvis/activity.jsonl`.
 * Under `GATE_SELFTEST_JOBS=8` eight copies then contend for one file, which shows up as a
 * flaky gate and, worse, edits the machine that is being measured. Isolate before the first
 * call — a note in a comment does not isolate anything.
 */
const suiteEnv = (() => {
  const work = mkdtempSync(join(tmpdir(), 'marvis-suite-'))
  return {
    // Only DSH_HOME, never MARVIS_STATE_DIR: MARVIS_STATE_DIR is the top of the precedence
    // chain, so setting it would override the per-test `home` directories the suite creates and
    // make independent tests share one state file (that broke A09/A10/A12 when I tried it).
    // DSH_HOME is only the fallback for the code paths that pass no home at all — the ones that
    // used to append to the real `~/.dsh/marvis/activity.jsonl`.
    env: {
      ...process.env,
      DSH_HOME: join(work, 'home'),
    },
    cleanup: () => {
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
      } catch {
        /* a leftover temp dir is not a gate failure */
      }
    },
  }
})()

let tap
try {
  // Pass the file list explicitly instead of `tests/*.test.mjs` + shell:true: on Windows the shell
  // would be cmd.exe (the glob would not expand) and mixing `args` with `shell: true` triggers
  // DEP0190. The list is already in hand above.
  // One worker per core is the default, and it is wrong here: the matrix runs several copies of
  // this gate at once, so the default multiplies into more workers than the machine has cores.
  // Measured on 16 cores — 84 s at concurrency 16, 86 s at concurrency 4: the extra parallelism
  // buys nothing and costs four times the CPU pressure, which is what made the copies' own
  // concurrency tests (S01, U165) measure scheduling delay. The count is fixed, not adaptive,
  // so a gate run on a small machine is not silently slower.
  const SUITE_CONCURRENCY = Number(process.env.MARVIS_TEST_CONCURRENCY ?? 4)
  tap = execFileSync(
    process.execPath,
    ['--test', '--test-reporter=tap', `--test-concurrency=${SUITE_CONCURRENCY}`, ...onDisk.map((name) => join('tests', name))],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: suiteEnv.env,
    },
  )
} catch (err) {
  // A non-zero exit means at least one test failed; keep the TAP output for the parse below.
  tap = `${err.stdout ?? ''}`
  if (!tap) fail(`the suite could not run: ${err.message}`)
}

suiteEnv.cleanup()

const number = (label) => {
  const match = tap.match(new RegExp(`^# ${label} (\\d+)$`, 'm'))
  return match ? Number(match[1]) : null
}
const passed = number('pass')
const failed = number('fail')
const skipped = number('skipped')

if (passed === null || failed === null) fail('could not parse the TAP summary (pass/fail)')
if (!quiet) {
  console.log(`TEST_ANCHOR files=${onDisk.length} verified=${APPROVED_TEST_FILES.length}`)
  console.log(`TEST_GATE files=${onDisk.length} pass=${passed} fail=${failed} skipped=${skipped}`)
}
if (failed !== 0) fail(`${failed} test(s) failed${failingTestLines(tap)}`)
if (passed < APPROVED_MIN_PASS) {
  fail(`only ${passed} passing tests, expected at least ${APPROVED_MIN_PASS} (tests were deleted; add tests instead of lowering the floor)`)
}

console.log('TEST_GATE_OK')
