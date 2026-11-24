// The environment names this plugin is allowed to read, and why each one exists.
//
// Review round 6 (B1) showed that the sixth gate could be defeated by a branch that never appears
// in any digest and never touches a gate script:
//
//   if (!process.env.NODE_TEST_CONTEXT) throw new Error("disabled");
//
// as the first line of every top-level function in the cloud modules. Two files, twelve lines,
// `pnpm check` green, and the shipped provider dead outside `node --test`. Every gate was asking
// "is this declared consistently?" — none was asking "does this code behave the same when nobody
// is testing it?".
//
// Two independent layers answer that, and this file is the first one: a closed allowlist. Product
// code may read the names below and nothing else. A test-runner probe needs a name that is not on
// the list (`NODE_TEST_CONTEXT`, `NODE_V8_COVERAGE`, `JEST_WORKER_ID`, `VITEST`, `CI`, …), so it
// cannot compile past this gate without editing this file — a visible diff in a gate script.
//
// The second layer is behavioural: `scripts/probes/record-surface.mjs` records what every runtime
// module's exports do, and `scripts/verify-env-independence.mjs` runs it twice — once as a plain
// node process, once with the environment a `node --test` child receives — and requires the two
// records to be identical. A branch keyed on anything ambient (env, argv, stdin) makes them differ.
//
// Adding a name here is a deliberate act with a reason. "It made the test pass" is not a reason.
export const APPROVED_ENV_READS = Object.freeze([
  // Where DSH keeps its profile data. The plugin resolves every state file under it.
  { name: 'DSH_HOME', why: 'the host tells every plugin where its profile lives' },
  // Windows' roaming-appdata root; used only to locate the Marvis cookie database.
  { name: 'APPDATA', why: 'locating %APPDATA%\\Tencent\\Marvis for credential discovery' },
  // Gateway coordinates, so a user can point the plugin at a non-default port.
  { name: 'MARVIS_GATEWAY_HOST', why: 'user override for the local gateway host' },
  { name: 'MARVIS_GATEWAY_PORT', why: 'user override for the local gateway port' },
  { name: 'MARVIS_GATEWAY_TOKEN', why: 'user-supplied gateway token for headless use' },
  // State directory, so tests and the harness can isolate their books.
  { name: 'MARVIS_STATE_DIR', why: 'redirects accounts/usage/limiter state for isolation' },
  // Debugging aid for the Chrome DevTools Protocol route.
  { name: 'MARVIS_CDP_PORT', why: 'the port the desktop app exposes for CDP when enabled by hand' },
  // Presentation only.
  { name: 'MARVIS_LOCALE', why: 'selects the message catalogue; never changes behaviour' },
  // Feature switch for the cloud provider.
  { name: 'MARVIS_CLOUD_ENABLED', why: 'turns the second provider on for a profile' },
])

/**
 * Names that must never appear in product code, even inside a string.
 *
 * This is deliberately a blocklist *in addition to* the allowlist: the allowlist already makes
 * every unlisted read illegal, but these are the names a reviewer should see named in the failure
 * message, and a substring test also catches them when they reach env through a helper that takes
 * the variable name as a parameter (`readFlag('NODE_TEST_CONTEXT')`).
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
