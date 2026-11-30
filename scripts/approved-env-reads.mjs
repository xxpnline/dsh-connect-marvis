// Reading the environment is a syntactic act, and that is what the seventh gate checks.
//
// What went wrong, in order:
//
//   round 6  `if (!process.env.NODE_TEST_CONTEXT) throw new Error("disabled")` as the first line of
//            every cloud function: two files, twelve lines, six gates green, shipped provider dead.
//            The allowlist below and a behavioural diff were added.
//   round 7  `function inTestRunner(env = process.env) { const key = ['NODE','TEST','CONTEXT'].join('_');
//            return Boolean(env[key]) }` — a default-parameter alias with a runtime-assembled key.
//            A runtime census was added: replace `process.env` with a Proxy and watch what arrives.
//   round 8  the census rests on premises that are false. `util.types.isProxy(process.env)` tells the
//            module it is being watched, so it behaves differently and never reads. `process.report`
//            and `Object.getOwnPropertyDescriptor` reach the real environment without touching the
//            Proxy. `Error.prepareStackTrace` rewrites the attribution the census relies on, dropping
//            `census_reads` from 44 to 38 while still printing OK. And the census only ever "called"
//            an async generator (returning one does not run its body), never constructed a class,
//            used `Object.create(fn)` as `this` so private fields threw before a guard placed after
//            them, and walked only own prototype methods so a guard in a base class was unreachable.
//            Nine attack trees, each green on every gate, each dead when really run.
//
// The lesson is not "make the Proxy stronger". It is that a detector that has to *observe* what code
// does at runtime can always be detected and fed a false answer by the code being observed. So the
// gate stops observing and starts reading the source: an environment read must be a **literal name,
// written at the point of the read**, and the handful of primitives that let a module construct or
// discover an environment name at runtime (or hide the stack, or detect a proxy) are banned outright.
//
// Why this is sound for this codebase: 40 sites read the environment, and all 40 are already literal.
//   param-default 6   coalesce-rhs 4    member-read 5   destructuring 23   passed-through 2
// Not one computed key, not one enumeration, not one of the banned primitives. So the rule below
// describes what the product already does rather than asking it to change.
//
// What this gate cannot do: prove that a literal name is a *good* name (that is the allowlist's job),
// or catch a name assembled somewhere this file does not look (it looks at every `.ts` in `src/` and
// every `.js` in `lib/`). It is a rule about how the name arrives, not about what the code then does
// with it — the behavioural layer still covers "same answers with and without a test runner".

/** The only names product code may read. */
export const APPROVED_ENV_READS = Object.freeze([
  { name: 'DSH_HOME', why: 'the host tells every plugin where its profile lives' },
  { name: 'APPDATA', why: 'locating %APPDATA%\\Tencent\\Marvis for credential discovery' },
  { name: 'MARVIS_GATEWAY_HOST', why: 'user override for the local gateway host' },
  { name: 'MARVIS_GATEWAY_PORT', why: 'user override for the local gateway port' },
  { name: 'MARVIS_GATEWAY_TOKEN', why: 'user-supplied gateway token for headless use' },
  { name: 'MARVIS_STATE_DIR', why: 'redirects accounts/usage/limiter state for isolation' },
  { name: 'MARVIS_CDP_PORT', why: 'the port the desktop app exposes for CDP when enabled by hand' },
  { name: 'MARVIS_LOCALE', why: 'selects the message catalogue; never changes behaviour' },
  { name: 'MARVIS_CLOUD_ENABLED', why: 'turns the second provider on for a profile' },
  {
    name: 'MARVIS_CLOUD_ONLY',
    why: 'v1.15: keeps a profile on the cloud-only console (the default); setting it to 0 brings the local gateway UI back — read once at src/cloud-config.ts:68',
  },
  { name: 'MARVIS_REFRESH_ACCESS_KEY', why: 'overrides the upstream protocol signing constant if it rotates' },
  {
    name: 'MARVIS_BEACON_ADDON',
    why: 'v1.19: absolute path to beacon_napi.node (or its Application directory) when the client is installed somewhere the scanner cannot guess — read once at src/cloud-credentials.ts in beaconAddonOverride()',
  },
  { name: 'ProgramFiles', why: 'v1.19: the Windows-provided Program Files root, asked before guessing drive letters' },
  { name: 'LOCALAPPDATA', why: 'v1.19: per-user installs land under %LOCALAPPDATA%\\Programs\\Tencent\\Marvis' },
  {
    name: 'MARVIS_ACCESS_KEY',
    why: 'the REST key that models refresh needs; documented in README.md:130 and docs/CAPABILITIES.md:45, read once at src/models.ts:235 as options.env?.MARVIS_ACCESS_KEY (the optional chain is why gate 7 could not see it for two rounds)',
  },
])

/**
 * Names that must never appear in product code, even inside a string.
 *
 * The allowlist already makes an unlisted read illegal, but a substring test also catches these when
 * they arrive through a helper that takes the variable name as a parameter (`readFlag('VITEST')`),
 * and it names them in the failure message.
 */
export const TEST_RUNNER_TOKENS = Object.freeze([
  'NODE_TEST_CONTEXT',
  'NODE_V8_COVERAGE',
  'TEST_UV_INDEX',
  'JEST_WORKER_ID',
  'VITEST',
  'MOCHA',
  'VITEST_POOL_ID',
])

/**
 * `process` members product code may touch.
 *
 * Everything not listed is banned, which is how the runtime-environment back doors are closed:
 *
 *   `process.report`       a second, complete view of the OS environment that no Proxy sees.
 *   `process.execArgv`     how a module asks "was I started by a test runner?".
 *   `process.allowedNodeEnvironmentFlags`, `process.getBuiltinModule`, …
 *
 * `process.env` is in the list, of course — it is the one this gate polices by shape instead.
 * `process.argv` is listed because the CLI genuinely parses its own arguments; the behavioural layer
 * re-runs every module with `--test-*` argv and requires identical answers, so argv cannot become a
 * second way to ask "am I under test?" without being seen there.
 *
 * `process.kill` is listed for the lock's liveness probe (`kill(pid, 0)`); `process.platform`,
 * `process.pid`, `process.exitCode` and the three stdio streams are ordinary program needs.
 */
export const APPROVED_PROCESS_MEMBERS = Object.freeze([
  { name: 'env', why: 'the one ambient input this plugin is built on' },
  { name: 'argv', why: 'the CLI parses its own arguments' },
  { name: 'argv0', why: 'a CLI may report how it was invoked' },
  { name: 'exitCode', why: 'a CLI sets its exit status' },
  { name: 'kill', why: 'the state lock asks whether a holder pid is still alive' },
  { name: 'pid', why: 'the state lock stamps its own identity' },
  { name: 'platform', why: 'Windows needs a different release path for a busy lock' },
  { name: 'stdin', why: 'a token may be piped in rather than passed on the command line' },
  { name: 'stdout', why: 'the CLI writes its reports' },
  { name: 'stderr', why: 'the CLI writes its diagnostics' },
])

/**
 * Identifiers that must not appear in product code at all, in any spelling.
 *
 * These are not "suspicious"; each one is either a way to build an environment name without writing
 * it, or a way to change what the process reports about itself:
 *
 *   `process.report` / `process.execArgv`     covered by the member allowlist, named here too so the
 *                                             failure message is specific.
 *   `util.types` / `isProxy`                  detects the census Proxy and behaves differently.
 *   `Error.prepareStackTrace` / `stackTraceLimit`
 *                                             lets a module rewrite the attribution of any stack.
 *   `Reflect.ownKeys` / `Reflect.getOwnPropertyDescriptor`
 *                                             enumerates or reads object state without triggering a
 *                                             getter trap, i.e. reads the environment invisibly.
 *   `node:test` / `node:test/reporters`       imports the test runner itself.
 *   `worker_threads`                          a worker has its own real `process.env`.
 *   `Object.hasOwn`                           reads presence without a get trap.
 *
 * `Object.getOwnPropertyDescriptor` and `Object.getOwnPropertyNames` are NOT banned: the type
 * checker's decorator helpers emit them into `lib/client.js`, and they are used by ordinary
 * reflection in the client bundle. Their `Reflect` counterparts are banned because the client bundle
 * does not use those.
 */
export const BANNED_IDENTIFIERS = Object.freeze([
  { text: 'process.report', why: 'a second view of the environment that no Proxy intercepts' },
  { text: 'process.execArgv', why: 'asks whether the process was started by a test runner' },
  { text: 'util.types', why: 'lets a module detect the census Proxy and take a different branch' },
  { text: 'isProxy', why: 'lets a module detect the census Proxy and take a different branch' },
  { text: 'prepareStackTrace', why: 'lets a module rewrite the attribution of its own stack frames' },
  { text: 'stackTraceLimit', why: 'lets a module rewrite the attribution of its own stack frames' },
  { text: 'Reflect.ownKeys', why: 'enumerates the environment without triggering a get trap' },
  { text: 'Reflect.getOwnPropertyDescriptor', why: 'reads the environment without triggering a get trap' },
  { text: 'node:test', why: 'imports the test runner into product code' },
  { text: 'worker_threads', why: 'a worker thread gets its own real process.env' },
  { text: 'Object.hasOwn', why: 'reads presence without triggering a get trap' },
])
