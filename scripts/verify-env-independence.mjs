// Gate 7: product code must not behave differently when it is being tested, and it must not be able
// to find out.
//
// What went wrong, in order:
//
//   round 6  `if (!process.env.NODE_TEST_CONTEXT) throw new Error("disabled")` as the first line of
//            every cloud function: two files, twelve lines, six gates green, shipped provider dead.
//            The name allowlist and a behavioural diff were added.
//   round 7  `function inTestRunner(env = process.env) { const key = ['NODE','TEST','CONTEXT'].join('_');
//            return Boolean(env[key]) }`. A runtime census was added: replace `process.env` with a
//            Proxy and watch which names arrive.
//   round 8  the census rested on false premises, and the reviewer built nine trees to prove it.
//            `util.types.isProxy(process.env)` tells the module it is being watched, so it takes a
//            different branch. `process.report.getReport().environmentVariables` is a second,
//            complete view of the environment that no Proxy sees. `Object.getOwnPropertyDescriptor`
//            and `Object.hasOwn` read it without a get trap. `Error.prepareStackTrace` rewrites the
//            attribution the census depends on, dropping `census_reads` from 44 to 38 while still
//            printing OK. And the census never really called anything: an `async function*` returns
//            a generator without running its body, a class was invoked without `new` so it threw
//            before the body, `Object.create(fn)` as `this` meant private fields threw before a
//            guard placed after them, and only own prototype methods were walked so a guard in a
//            base class was unreachable. Nine trees, every gate green, every one dead when run.
//
// The lesson is not "make the Proxy stronger". It is that a detector which has to *observe* what
// code does at runtime can always be detected by the code it observes and fed a false answer. So
// this gate stops observing and reads the source instead: an environment read must be a literal
// name written at the point of the read, the `process` surface is a closed allowlist, and the
// handful of primitives that can assemble or discover a name at runtime (or rewrite a stack) are
// banned outright.
//
// Why this rule is honest for this codebase: 40 sites read the environment and all 40 already name
// it literally — 6 parameter defaults, 4 `??` right-hand sides, 5 member reads, 23 destructuring
// defaults, 2 passed straight to a helper. Not one computed key, not one enumeration, not one of
// the banned primitives. The rule describes what the product already does; it asks for no change.
//
// What this gate cannot do: prove that a literal name is a *good* name (the allowlist does that),
// or follow a name that arrives from outside `src/*.ts` and `lib/*.js` (it reads every file in
// both). It constrains how a name arrives, not what the code then does with it — the behavioural
// layer still answers "same results with and without a test runner".
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { APPROVED_ENV_READS, APPROVED_PROCESS_MEMBERS, BANNED_IDENTIFIERS, TEST_RUNNER_TOKENS } from './approved-env-reads.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const quiet = process.argv.includes('--quiet')

function fail(message) {
  console.log(`ENV_GATE_FAIL ${message}`)
  process.exit(1)
}

const allowed = new Set(APPROVED_ENV_READS.map((entry) => entry.name))
const members = new Set(APPROVED_PROCESS_MEMBERS.map((entry) => entry.name))

// The scan reads `src/*.ts` and `lib/*.js`: both trees ship, and both must obey the same rule.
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

const ts = (await import(pathToFileURL(join(ROOT, 'node_modules', 'typescript', 'lib', 'typescript.js')).href)).default

// ---- 1. names: only the approved ones, and no test-runner token ----------------
//
// Text, not AST, on purpose. A name reaching a helper as a string (`readFlag('VITEST')`) is still a
// mention of the token, and a substring test catches it without having to follow the call.
// The `\??` matters: `options.env?.NAME` is an ordinary way to read the environment, and the first
// version of this pattern required a bare dot, so optional-chained reads were invisible here.
const envReadPattern = /(?:\bprocess\.env|\benv)\??\.([A-Za-z_][A-Za-z0-9_]*)/g
const offenders = []
const unapproved = new Set()

for (const file of files) {
  const rel = file.slice(ROOT.length + 1).split(sep).join('/')
  const text = readFileSync(file, 'utf8')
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

// Reported once, after the AST pass below has also contributed names.

// ---- 2. shape: a closed `process` surface, literal keys, no name-assembling primitives ----
//
// A ban list is only honest if the clean tree passes it, so every entry below was measured at zero
// hits before it was written down (`BANNED_IDENTIFIERS` in `scripts/approved-env-reads.mjs`).
for (const file of files) {
  const rel = file.slice(ROOT.length + 1).split(sep).join('/')
  const text = readFileSync(file, 'utf8')
  for (const banned of BANNED_IDENTIFIERS) {
    if (text.includes(banned.text)) offenders.push(`${rel} uses ${banned.text} (${banned.why})`)
  }
}

/**
 * Names bound to `process.env` anywhere in this file.
 *
 * `env` is what the product calls it in all 23 destructuring defaults and 6 parameter defaults, but
 * the walk below does not assume that: it collects every binding whose initialiser is `process.env`
 * and then treats element access on any of them as a computed key.
 */
// Structural, never `node.getText(sf)`: getText re-slices the whole source on every call, and a
// full-tree walk that calls it per node turns a 1.2 MB scan into a quadratic one (measured: 141 s
// with getText, under a second without).
const isProcessEnvNode = (node) =>
  node !== undefined &&
  ts.isPropertyAccessExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === 'process' &&
  node.name.text === 'env'

function collectEnvAliases(sf) {
  const aliases = new Set()
  const isProcessEnv = (node) => isProcessEnvNode(node)
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && isProcessEnv(node.initializer) && ts.isIdentifier(node.name)) {
      aliases.add(node.name.text)
    }
    if (ts.isBindingElement(node) && isProcessEnv(node.initializer)) {
      const name = node.name
      if (ts.isIdentifier(name)) aliases.add(name.text)
    }
    if (ts.isParameter(node) && isProcessEnv(node.initializer) && ts.isIdentifier(node.name)) {
      aliases.add(node.name.text)
    }
    // `const env = option ?? process.env`
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined && ts.isBinaryExpression(node.initializer)) {
      const init = node.initializer
      if (init.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && isProcessEnv(init.right) && ts.isIdentifier(node.name)) {
        aliases.add(node.name.text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return aliases
}

const moduleFiles = files.filter((file) => file.endsWith('.ts') || file.endsWith('.js'))
let envAliasCount = 0

for (const file of moduleFiles) {
  const rel = file.slice(ROOT.length + 1).split(sep).join('/')
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const aliases = collectEnvAliases(sf)
  envAliasCount += aliases.size
  const isEnvish = (node) => node !== undefined && (isProcessEnvNode(node) || (ts.isIdentifier(node) && aliases.has(node.text)))

  const visit = (node) => {
    // `process.report` and friends are already refused by the member allowlist, but naming the
    // member here keeps the message specific ("read process.exitCode" beats "used a banned name").
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'process') {
      if (!members.has(node.name.text)) {
        offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} reads process.${node.name.text}, which is not on the allowlist`)
      }
    }
    // `process['env']`, `process[computed]`
    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'process') {
      offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} indexes process with a computed key`)
    }
    // `env.NAME`, `process.env.NAME`, and their optional-chained forms `env?.NAME`.
    // A property read is the most direct way to read a name; checking it in the AST pass means a
    // receiver renamed by an alias is still caught, which the text pass alone cannot promise.
    if (ts.isPropertyAccessExpression(node) && isEnvish(node.expression) && ts.isIdentifier(node.name)) {
      if (!allowed.has(node.name.text)) {
        unapproved.add(`${node.name.text} (${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1})`)
      }
    }
    // `env[key]`, `process.env[key]`
    if (ts.isElementAccessExpression(node) && isEnvish(node.expression)) {
      offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} reads the environment with a computed key`)
    }
    // `Object.keys(env)`, `Object.assign({}, env)`, `JSON.stringify(env)` — enumeration by another name.
    // `Object.getOwnPropertyDescriptor(env, key)` and friends read the environment without firing a
    // get trap; the identifier as such is ordinary reflection (`lib/client.js` needs it for the
    // decorator helpers), so what is banned is using it *on the environment*.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const owner = ts.isIdentifier(node.expression.expression) ? node.expression.expression.text : ''
      const method = node.expression.name.text
      const enumerates = (owner === 'Object' && ['keys', 'values', 'entries', 'assign', 'fromEntries'].includes(method)) || (owner === 'JSON' && method === 'stringify')
      const inspects = (owner === 'Object' && ['getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getOwnPropertySymbols'].includes(method)) || (owner === 'Reflect' && ['getOwnPropertyDescriptor', 'ownKeys', 'get'].includes(method))
      if (enumerates && node.arguments.length > 0) {
        const first = node.arguments[0]
        const probe = ts.isObjectLiteralExpression(first) && first.properties.length > 0 && ts.isSpreadAssignment(first.properties[0]) ? first.properties[0].expression : first
        if (isEnvish(probe)) {
          offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} enumerates the environment through ${owner}.${method}`)
        }
      }
      if (inspects && node.arguments.length > 0 && isEnvish(node.arguments[0])) {
        offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} inspects the environment through ${owner}.${method}`)
      }
    }
    // `Object.prototype.hasOwnProperty.call(env, key)`
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'call' &&
      ts.isPropertyAccessExpression(node.expression.expression) &&
      ts.isPropertyAccessExpression(node.expression.expression.expression) &&
      node.expression.expression.expression.getText(sf) === 'Object.prototype.hasOwnProperty' &&
      node.arguments.length > 0 &&
      isEnvish(node.arguments[0])
    ) {
      offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} reads the environment through hasOwnProperty.call`)
    }
    // `{ ...env }`
    if (ts.isSpreadAssignment(node) && isEnvish(node.expression)) {
      offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} spreads the environment`)
    }
    // `for (const key in env)`
    if (ts.isForInStatement(node) && isEnvish(node.expression)) {
      offenders.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} iterates the environment`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

if (unapproved.size > 0) {
  offenders.push(`reads environment name(s) that are not approved: ${[...unapproved].sort().join(', ')}`)
}

if (offenders.length > 0) {
  fail(`product code may not key on, enumerate, or probe its own environment: ${offenders.slice(0, 8).join('; ')}`)
}

// ---- 3. behaviour: the same answers with and without a test runner ------------
//
// A module that only works while a test runner is present answers differently in the two runs. The
// sweep runs one child per module so a module that exits or hangs is recorded as such, and the
// records are compared after the paths inside messages are normalised.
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
 * Both runs also get their own state directory. The probe calls exported functions with no
 * arguments, and some of them write: `pool.writePolicy()` with no arguments persists the default
 * policy to `stateDir()`, which without this would be the user's real `~/.dsh/marvis`. That is both
 * a side effect on live state and a data race — eight matrix copies writing one file turned into a
 * `pool.writePolicy: plain "throw EPERM" vs under-test "resolved"` difference, which the gate
 * would have reported as a product bug. Isolation has to happen before the first call.
 */
function isolatedEnv(base, sweep) {
  // One state root per sweep, not one shared by all three. A shared root made the sweeps
  // observers of each other: the probe calls every export with no arguments, and
  // `cloud-accounts.importLiveAccount()` reads the desktop client's cookie jar and then
  // `upsertAccount()`s the result. The plain sweep writes `cloud-accounts.json`, the later
  // sweeps read it back, and `activeAccount()` answers `null` in one run and an account in the
  // next — which the gate reported as "behaviour depends on whether a test runner is present"
  // when the only thing that varied was which sweep ran first. Isolation must be per sweep.
  return {
    ...base,
    MARVIS_STATE_DIR: join(work, sweep, 'state'),
    DSH_HOME: join(work, sweep, 'home'),
    // `defaultCookieDb()` falls back to `%APPDATA%\\Tencent\\Marvis\\...\\Cookies` when APPDATA is
    // unset, so a sweep that does not redirect it reads whatever the machine is signed in to: the
    // answer then depends on the developer's desktop client, and reading the live SQLite jar races
    // the client's own lock. Pointing APPDATA at the scratch directory makes the lookup fail the
    // same way in all three sweeps — the "no cookie db" branch is the one being recorded.
    APPDATA: join(work, sweep, 'appdata'),
    // Nothing here should open a socket; if an export does, fail fast instead of reaching out.
    MARVIS_GATEWAY_HOST: '127.0.0.1',
    MARVIS_GATEWAY_PORT: '9',
  }
}

const testLike = isolatedEnv(
  {
    ...process.env,
    NODE_TEST_CONTEXT: 'child-v8',
    NODE_V8_COVERAGE: join(work, 'coverage'),
    VITEST: 'true',
    JEST_WORKER_ID: '1',
    MOCHA: 'true',
  },
  'sweep2',
)

function record(moduleNames, outDir, env, extraArgv = []) {
  mkdirSync(outDir, { recursive: true })
  const records = {}
  for (const name of moduleNames) {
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

const plain = record(modules, join(work, 'sweep1'), isolatedEnv(process.env, 'sweep1'))
const underTest = record(modules, join(work, 'sweep2'), testLike)
// A third sweep, because `node --test` leaves fingerprints beyond the environment: its child
// processes carry `--test-*` flags in `process.execArgv`. A guard keyed on that would agree with the
// plain run whenever the environment matched, so the environment sweep alone would miss it.
const argvLike = record(modules, join(work, 'sweep3'), isolatedEnv(process.env, 'sweep3'), ['--test-concurrency=0', '--test-isolation=process'])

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
rmSync(work, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })

if (differences.length > 0) {
  fail(
    `behaviour depends on whether a test runner is present (${differences.length} difference(s)): ` +
      differences.slice(0, 6).join(' | '),
  )
}

if (!quiet) {
  console.log(
    `ENV_GATE files=${files.length} modules=${modules.length} approved_env_reads=${allowed.size} ` +
      `process_members=${members.size} banned=${BANNED_IDENTIFIERS.length} env_aliases=${envAliasCount}`,
  )
}
console.log('ENV_GATE_OK')
