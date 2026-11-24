#!/usr/bin/env node
/**
 * The sixth gate: run the test suite and require it to be green AND large enough.
 *
 * Review round 4 found the root cause behind the two remaining bypasses: none of the five
 * metadata gates executes the test suite (`grep -rn "node --test" scripts/*.mjs` was empty).
 * Every attack the reviewer tried eventually turned the suite red — the deletion of the seven
 * cloud modules left `# fail 7`, and the emptied-module-with-deleted-test attack was only
 * caught by putting the deleted test file back. Nobody was looking.
 *
 * So this gate looks, and it looks at two things:
 *   1. `# fail` must be 0 — the obvious half.
 *   2. `# pass` must be at least `APPROVED_MIN_PASS` — the half that matters for deletion
 *      attacks. Deleting `tests/cloud-refresh.test.mjs` does not make anything fail; it makes
 *      the suite smaller. A floor turns "silently smaller" into a red gate.
 *
 * The floor is a code constant on purpose, exactly like the approved module list: lowering it
 * has to show up in review as a source diff, and raising it is what a normal feature commit
 * does when it adds tests.
 *
 * Usage:
 *   node scripts/verify-tests.mjs            # run the suite, gate on it
 *   node scripts/verify-tests.mjs --quiet    # only print the verdict line
 */
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// `new URL(...).pathname` keeps percent-escapes, and this repo lives under "H:/DeepSeek Harness",
// so a space turns into `%20` and every fs call fails with ENOENT. fileURLToPath decodes it.
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const quiet = process.argv.includes('--quiet')

/**
 * Minimum passing tests for v0.7.1. v0.7.0 shipped 1436 passing; the budget/ledger tests added
 * in v0.7.1 bring it to 1439. Never lower this to make a deletion pass — add tests instead.
 */
export const APPROVED_MIN_PASS = 1439

/** Minimum number of test FILES. Deleting a whole file is the cheapest way to shrink a suite. */
export const APPROVED_MIN_TEST_FILES = 59

function fail(message) {
  console.log(`TEST_GATE_FAIL ${message}`)
  process.exit(1)
}

const tests = readdirSync(join(ROOT, 'tests')).filter((name) => name.endsWith('.test.mjs'))
if (tests.length < APPROVED_MIN_TEST_FILES) {
  fail(`only ${tests.length} test files, expected at least ${APPROVED_MIN_TEST_FILES} (a test file was deleted)`)
}

// Refresh the shadow targets first, exactly like `pretest` does. Without this the suite would
// test whatever `.v2-test` happened to hold from the previous run, which is the "green against
// stale artefacts" failure mode this project has hit before.
try {
  execFileSync(process.execPath, ['scripts/build-test-shadow.mjs', '--from-env'], { cwd: ROOT, stdio: 'pipe' })
} catch (err) {
  fail(`could not refresh the test shadow: ${err.message}`)
}

let tap
try {
  // Pass the file list explicitly instead of `tests/*.test.mjs` + shell:true: on Windows the
  // shell would be cmd.exe (the glob would not expand) and mixing `args` with `shell: true`
  // triggers DEP0190. The list is already in hand above.
  tap = execFileSync(process.execPath, ['--test', '--test-reporter=tap', ...tests.map((name) => join('tests', name))], {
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
if (!quiet) console.log(`TEST_GATE files=${tests.length} pass=${passed} fail=${failed} skipped=${skipped}`)
if (failed !== 0) fail(`${failed} test(s) failed`)
if (passed < APPROVED_MIN_PASS) {
  fail(`only ${passed} passing tests, expected at least ${APPROVED_MIN_PASS} (tests were deleted; add tests instead of lowering the floor)`)
}

console.log('TEST_GATE_OK')
