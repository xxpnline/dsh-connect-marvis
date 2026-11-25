// Gate 7: product code must not behave differently when it is being tested.
//
// Review round 6 (B1) defeated the sixth gate without touching a single test or gate script:
//
//   if (!process.env.NODE_TEST_CONTEXT) throw new Error("disabled");
//
// as the first line of every top-level function in `cloud-client`. Two files, twelve lines,
// `pnpm check` green, and the shipped module was dead in every plain `node` process. The suite was
// running — the code only worked inside the test runner. `docs/GATE-DESIGN.md` had promised that
// the remaining bypasses would be "multi-file, digest-bearing, review-visible"; this one was none
// of those, so the promise was wrong and this gate is the correction.
//
// Two independent layers, because one can be satisfied by a careful attacker:
//
//   1. Static: product code may read only the names in `scripts/approved-env-reads.mjs`, and may
//      not contain a test-runner token at all. A probe needs a name that is not on the list, so it
//      cannot pass without editing that file — a visible diff in a gate script.
//   2. Behavioural: record what every runtime module's exports do, once as a plain node process
//      and once with the environment a `node --test` child receives, and require the two records
//      to be identical. This does not need to know which variable the attacker keys on.
//
//   node scripts/verify-env-independence.mjs [--quiet]
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { APPROVED_ENV_READS, TEST_RUNNER_TOKENS } from './approved-env-reads.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const quiet = process.argv.includes('--quiet')

function fail(message) {
  console.log(`ENV_GATE_FAIL ${message}`)
  process.exit(1)
}

const allowed = new Set(APPROVED_ENV_READS.map((entry) => entry.name))

// ---- 1. static: only the approved names, and no test-runner token -------------
//
// The scan looks at `src/*.ts` and `lib/*.js`, the two trees that both ship. It reads the code as
// text on purpose: a name assembled at runtime (`process.env['NODE_' + 'TEST_CONTEXT']`) is caught
// by the behavioural check, and a plain substring test is what makes the blocklist work for names
// passed through a helper.
const files = []
for (const tree of ['src', 'lib']) {
  const dir = join(ROOT, tree)
  let names
  try {
    names = readdirSync(dir)
  } catch {
    continue
  }
  for (const name of names) {
    if (tree === 'src' && name.endsWith('.ts')) files.push(join(dir, name))
    if (tree === 'lib' && name.endsWith('.js')) files.push(join(dir, name))
  }
}

const envReadPattern = /(?:\bprocess\.env|\benv)\.([A-Za-z_][A-Za-z0-9_]*)/g
const computedPattern = /\bprocess\.env\s*\[|\bprocess\s*\[\s*['"]env/
const offenders = []
const unapproved = new Set()

for (const file of files) {
  const rel = file.slice(ROOT.length + 1).split(sep).join('/')
  const text = readFileSync(file, 'utf8')
  if (computedPattern.test(text)) {
    offenders.push(`${rel} reads the environment with a computed key`)
  }
  for (const token of TEST_RUNNER_TOKENS) {
    if (text.includes(token)) offenders.push(`${rel} mentions the test-runner token ${token}`)
  }
  for (const match of text.matchAll(envReadPattern)) {
    const name = match[1]
    // `env.` on a parameter object is how most modules take their environment; treat those names
    // exactly like `process.env.X` so a refactor cannot slip past the list.
    if (!allowed.has(name)) unapproved.add(`${name} (${rel})`)
  }
}

if (unapproved.size > 0) {
  offenders.push(`reads environment name(s) that are not approved: ${[...unapproved].sort().join(', ')}`)
}
if (offenders.length > 0) {
  fail(`product code may not key on the environment: ${offenders.slice(0, 8).join('; ')}`)
}

// ---- 2. behavioural: the same answers with and without a test runner ----------
//
// A module that only works while a test runner is present answers differently in the two runs.
// The sweep runs one child per module so a module that exits or hangs is recorded as such, and the
// two records are compared byte for byte after the paths inside messages are normalised.
const work = mkdtempSync(join(tmpdir(), 'marvis-envgate-'))
const probe = join(ROOT, 'scripts', 'probes', 'record-module.mjs')
// Every probe runs with its cwd inside the scratch directory, never the repository. The sample
// arguments include plain strings, and some exports treat their first argument as a path:
// `writeState('x', value)` writes a file called `x`. Round 7 shipped this probe running with
// `cwd: ROOT` and it left three untracked files (`a`, `main-auto`, `x`) in the repository root —
// the same defect as the probe that wrote to the user's real state directory, one layer down.
// The tree being measured is not a place to put things.
const probeCwd = join(work, 'cwd')
mkdirSync(probeCwd, { recursive: true })

/**
 * The environment a `node --test` child receives, plus the names other runners set.
 *
 * Both runs also get their own state directory. The probe calls every exported function with no
 * arguments, and some of them write: `pool.writePolicy()` with no arguments persists the default
 * policy to `stateDir()`, which without this would be the user's real `~/.dsh/marvis`. That is
 * both a side effect on live state and a data race — eight matrix copies writing one file turned
 * into a `pool.writePolicy: plain "throw EPERM" vs under-test "resolved"` difference, which the
 * gate would have reported as a product bug. Isolation has to happen before the first call, not in
 * a comment.
 */
function isolatedEnv(base) {
  return {
    ...base,
    MARVIS_STATE_DIR: join(work, 'state'),
    DSH_HOME: join(work, 'home'),
    // Nothing here should open a socket; if an export does, fail fast instead of reaching out.
    MARVIS_GATEWAY_HOST: '127.0.0.1',
    MARVIS_GATEWAY_PORT: '9',
  }
}

const testLike = isolatedEnv({
  ...process.env,
  NODE_TEST_CONTEXT: 'child-v8',
  NODE_V8_COVERAGE: join(work, 'coverage'),
  VITEST: 'true',
  JEST_WORKER_ID: '1',
  MOCHA: 'true',
})

function record(modules, outDir, env, extraArgv = []) {
  mkdirSync(outDir, { recursive: true })
  const records = {}
  for (const name of modules) {
    const out = join(outDir, `${name}.json`)
    try {
      execFileSync(process.execPath, [...extraArgv, probe, name, out], {
        cwd: probeCwd,
        env,
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 60_000,
      })
    } catch (err) {
      records[name] = { probeError: String(err.message).split('\n')[0] }
      continue
    }
    try {
      records[name] = JSON.parse(readFileSync(out, 'utf8'))
    } catch {
      records[name] = { probeError: 'no record written' }
    }
  }
  return records
}

const modules = readdirSync(join(ROOT, 'lib'))
  .filter((name) => name.endsWith('.js'))
  .map((name) => name.slice(0, -'.js'.length))
  .sort()

let plain
let underTest
let argvLike
try {
  plain = record(modules, join(work, 'plain'), isolatedEnv(process.env))
  underTest = record(modules, join(work, 'test'), testLike)
  // A third sweep, because `node --test` leaves fingerprints beyond the environment: its child
  // processes carry `--test-*` flags in `process.execArgv`. A guard keyed on that would agree with
  // the plain run whenever the environment matched, so the environment sweep alone would miss it.
  argvLike = record(modules, join(work, 'argv'), isolatedEnv(process.env), ['--test-concurrency=0', '--test-isolation=process'])
} finally {
  // Keep the records when the gate fails so the report can name the module and the export, but do
  // not leave a temp tree behind on success.
}

function diffAgainst(plainRecords, variantRecords, variantName) {
  const found = []
  for (const name of modules) {
    const a = plainRecords[name] ?? {}
    const b = variantRecords[name] ?? {}
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    if ('probeError' in a || 'probeError' in b) {
      found.push(`${name} [${variantName}]: ${a.probeError ?? b.probeError}`)
      continue
    }
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const left = a[key]
      const right = b[key]
      if (left !== right) {
        found.push(`${name}.${key} [${variantName}]: plain ${JSON.stringify(left)} vs ${JSON.stringify(right)}`)
      }
    }
  }
  return found
}

const differences = [...diffAgainst(plain, underTest, 'test runner env'), ...diffAgainst(plain, argvLike, 'test runner argv')]
if (differences.length > 0) {
  fail(
    `behaviour depends on whether a test runner is present (${differences.length} difference(s)): ` +
      differences.slice(0, 6).join(' | '),
  )
}

// ---- 3. census: the names each module actually asks for at runtime ----------------
//
// Review round 7 (I9c) went around both layers above with six lines: a helper whose parameter
// defaults to `process.env`, a key assembled from three strings, and a bracket on the bare alias.
// No name follows `process.env.`, no bracket hangs on it, no token appears in one piece, and the
// behavioural layer calls exports with no arguments so the one guarded call threw the same
// TypeError in both runs. The fix is to stop reading the source: replace `process.env` with a
// Proxy before the module is imported and let the module ask for whatever it wants.
//
// A name has to reach the trap as a string eventually. That is what this layer depends on, and it
// is the one thing an attacker cannot avoid while still reading the environment.
const censusProbe = join(ROOT, "scripts", "probes", "census-env.mjs")

// The probe attributes every read before it gets here: a `node:` frame above the trap means a
// built-in read the name on the product's behalf (`os.tmpdir()` reads TEMP, and the cookie reader
// calls `tmpdir()` on purpose), a `lib/` frame means the product read it. Only the second kind is
// reported. Both are kept in the record so a reviewer can check the attribution rather than trust
// it, and a read that cannot be attributed is counted against the product.

const censusDir = join(work, "census")
mkdirSync(censusDir, { recursive: true })
const censusReads = {}
const censusViolations = []
for (const name of modules) {
  const out = join(censusDir, name + ".json")
  try {
    execFileSync(process.execPath, [censusProbe, name, out], {
      cwd: probeCwd,
      env: isolatedEnv(process.env),
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 120_000,
    })
  } catch (err) {
    censusViolations.push(name + ": census probe failed: " + String(err.message).split("\n")[0])
    continue
  }
  let result
  try {
    result = JSON.parse(readFileSync(out, "utf8"))
  } catch {
    censusViolations.push(name + ": census probe wrote no record")
    continue
  }
  // productReads, not reads: `reads` also holds what node itself asked for.
  const names = Array.isArray(result.productReads) ? result.productReads : []
  censusReads[name] = names
  for (const entry of names) {
    const key = String(entry).replace(/^(?:get|has):/, "")
    const runner = TEST_RUNNER_TOKENS.find((token) => key.toUpperCase().includes(token))
    if (runner) {
      censusViolations.push(name + " reads the test-runner name " + key + " (matched " + runner + ")")
      continue
    }
    if (key === "ownKeys") {
      censusViolations.push(name + " enumerates the whole environment")
      continue
    }
    if (allowed.has(key)) continue
    censusViolations.push(name + " reads the unapproved name " + key)
  }
}
if (censusViolations.length > 0) {
  fail("a module read an environment name it may not read (" + censusViolations.length + "): " + censusViolations.slice(0, 6).join(" | "))
}
const censusTotal = Object.values(censusReads).reduce((sum, list) => sum + list.length, 0)
rmSync(work, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })

if (!quiet) {
  console.log(`ENV_GATE files=${files.length} modules=${modules.length} approved_env_reads=${allowed.size} census_reads=${censusTotal}`)
}
console.log('ENV_GATE_OK')
