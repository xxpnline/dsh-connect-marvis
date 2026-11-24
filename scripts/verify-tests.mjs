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
import { existsSync, readFileSync } from 'node:fs'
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

const quiet = process.argv.includes('--quiet')

/**
 * Minimum passing tests for v0.7.1. v0.7.0 shipped 1436 passing; the budget/ledger tests added in
 * v0.7.1 bring it to 1439. Never lower this to make a deletion pass — add tests instead. It must
 * equal `ANCHOR_MIN_PASS` in `scripts/approved-tests.mjs`; the pair is the anchor.
 */
const APPROVED_MIN_PASS = 1443

/** Minimum number of test FILES. Must equal `ANCHOR_MIN_TEST_FILES`. */
const APPROVED_MIN_TEST_FILES = 59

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

// ---- 3. run the suite for real ---------------------------------------------
// Refresh the shadow targets first, exactly like `pretest` does. Without this the suite would test
// whatever `.v2-test` happened to hold from the previous run, which is the "green against stale
// artefacts" failure mode this project has hit before.
try {
  execFileSync(process.execPath, ['scripts/build-test-shadow.mjs', '--from-env'], { cwd: ROOT, stdio: 'pipe' })
} catch (err) {
  fail(`could not refresh the test shadow: ${err.message}`)
}

// ---- 3b. the shims point where THIS gate says, not where the generator says --
// Review round 5 (§D.2 `d2-stale`) found a false green one level deeper: rewrite the 38 forwarding
// shims to re-export from a pristine copy of `lib`, then make `build-test-shadow.mjs` a no-op so it
// will not overwrite them. The suite then runs against healthy code while the real `lib` is hollow,
// and `TEST_GATE` says OK. Two edits, but nobody was looking at the shims at all.
//
// Fix: derive the required spec from the module NAME and the manifest's `out` dir, and require the
// manifest's `out` to be one of the legal build directories. A redirected shim no longer agrees
// with that, and forging agreement means setting `out` to a path outside the build tree — which is
// its own red. (The manifest is a generated artifact, so it is not itself trustworthy; `out` being
// constrained to `lib` / `.v2-out/<known wave>` is what makes it usable here.)
const LEGAL_OUT = /^(lib|\.v2-out\/(b0|w1|w2|w3|w4|w5|w6|v2|v3|cutover))$/
try {
  const manifest = JSON.parse(readFileSync(join(ROOT, '.v2-test', 'manifest.json'), 'utf8'))
  const shimDir = join(ROOT, '.v2-test', 'targets')
  if (typeof manifest.out !== 'string' || !LEGAL_OUT.test(manifest.out)) {
    fail(`the test shadow points at an illegal output dir: ${JSON.stringify(manifest.out)}`)
  }
  const names = Object.keys(manifest.modules ?? {})
  if (names.length === 0) fail('the test shadow has no modules')
  const wrong = []
  for (const name of names) {
    const shimPath = join(shimDir, `${name}.js`)
    if (!existsSync(shimPath)) {
      wrong.push(`${name} (shim missing)`)
      continue
    }
    const expected = relative(shimDir, resolve(ROOT, manifest.out, `${name}.js`)).split(sep).join('/')
    const spec = expected.startsWith('.') ? expected : `./${expected}`
    const body = readFileSync(shimPath, 'utf8')
    if (!body.includes(`'${spec}'`)) wrong.push(`${name} (expected ${spec})`)
  }
  if (wrong.length > 0) {
    fail(
      `test shim(s) do not point at ${manifest.out}/: ${wrong.slice(0, 6).join(', ')}${wrong.length > 6 ? ` … +${wrong.length - 6}` : ''}`,
    )
  }
} catch (err) {
  // `fail()` exits the process, so reaching this catch means the manifest could not be read at all
  // — a broken shadow, not a redirected one.
  fail(`could not verify the test shims: ${err.message}`)
}

let tap
try {
  // Pass the file list explicitly instead of `tests/*.test.mjs` + shell:true: on Windows the shell
  // would be cmd.exe (the glob would not expand) and mixing `args` with `shell: true` triggers
  // DEP0190. The list is already in hand above.
  tap = execFileSync(process.execPath, ['--test', '--test-reporter=tap', ...onDisk.map((name) => join('tests', name))], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
} catch (err) {
  // A non-zero exit means at least one test failed; keep the TAP output for the parse below.
  tap = `${err.stdout ?? ''}`
  if (!tap) fail(`the suite could not run: ${err.message}`)
}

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
