// The approved runtime module set — the anchor that `docs/MIGRATION-MAP.json` cannot move on
// its own.
//
// Review round 3 (ATTACK Y) showed why the map alone is not enough: `approvedRuntimeTotal` and
// the `entries` it guards live in the SAME writable JSON, and `HISTORICAL_FLOOR` is a constant in
// this same repository. Deleting all seven cloud modules and lowering the high-water mark to 31
// is then a single self-consistent edit — `38 - 7 = 31` — and every gate stayed green. The gates
// verified "the count is high enough, the paths exist, the status says ported"; they never
// verified "these are the same 38 modules that were approved".
//
// So the approved set lives HERE, in code, deliberately separated from the data it guards:
//   * changing it is a source change, which shows up in review as a diff with context
//   * it cannot be edited by a script that only rewrites JSON
//   * it is compared by NAME, not by count, so a same-count swap (ATTACK M2) is a mismatch too
//
// When a module is legitimately added, add it here AND in the map. The friction is the point.
//
// The client bundle is intentionally absent: it is a glob (`src/client/*.tsx`), not a runtime
// module, and it is covered by its own entry in the map.

/**
 * Runtime modules approved for v0.8.0 (v0.6.0's 30 node modules + the 7 cloud provider modules
 * from v0.7.0 + the 2 cloud-vault modules added in v0.8.0 + the QR sign-in module in v1.1.0
 * + the lane-visibility policy module in v1.3.0).
 * Order is the v0.6.0 order followed by the cloud additions, matching `docs/MIGRATION-MAP.json`.
 * @type {readonly string[]}
 */
export const APPROVED_RUNTIME_MODULES = Object.freeze([
  // --- v0.6.0 runtime set (30) ---
  'errors',
  'protocol',
  'config',
  'accounts',
  'activity',
  'adapter',
  'bin',
  'budget',
  'capabilities',
  'cdp',
  'daily',
  'flatten',
  'gateway',
  'i18n',
  'identity',
  'index',
  'limiter',
  'models',
  'pool',
  'snapshots',
  'state-store',
  'stream-map',
  'tokens',
  'usage',
  'wallet',
  'web-routes-actions',
  'web-routes-console',
  'web-routes-util',
  'web-routes-views',
  'web-routes-summary',
  'web-routes',
  // --- v0.7.0 cloud provider (7) ---
  'cloud-credentials',
  'cloud-beacon',
  'cloud-client',
  'cloud-refresh',
  // --- v1.15 cloud credit balances (1) ---
  'cloud-wallet',
  // --- v1.16 settings visibility, volatile refs, cloud switching, renewal (4) ---
  'settings-ns',
  'volatile',
  'cloud-pool',
  'cloud-renewer',
  // --- v1.15 cloud-only diagnostics (1) ---
  'cloud-checks',
  'cloud-models',
  'cloud-adapter',
  // --- v1.20 durable image attachments (1) ---
  'cloud-images',
  // --- v1.21 risk-control circuit breaker (1) ---
  'cloud-guard',
  // --- v1.24 cloud pacing gate + durable risk history (2) ---
  'cloud-pace',
  'cloud-rotate',
  'risk-log',
  'cloud-config',
  // --- v0.8.0 cloud account vault (2) ---
  'cloud-accounts',
  'web-routes-cloud',
  // --- v1.1.0 in-console sign-in (1) ---
  'qr-login',
  // --- v1.5.0 shared guards (1) ---
  'util',
  // --- v1.28.7 context-overflow rescue restored (2) ---
  // v1.28.0 deleted these believing billion-context folded every provider. Measured: bili's
  // `ownsCompaction` returns false when the model has no proxy-able HTTP baseUrl — which is
  // every Marvis model — while its bundle patch disables the host's auto trigger. On a Marvis
  // conversation neither side folded, so a session died at the window edge. Both modules are
  // back; the friction of editing this list is the point.
  'context-rescue',
  'local-fold',
  // --- v1.6.0 route-module split (2) ---
  'account-detect',
  'check-hints',
  // --- v1.7.0 action handlers (1) ---
  'account-actions',
  // --- v1.9.0 filesystem probes (1) ---
  'fs-probe',
  // --- v1.25.0 host-driven context-overflow rescue (1) ---
  // --- v1.26.0 adapter-local history folding (1) ---
  // --- v1.26.6 durable reminder dedupe (1) ---
  // --- v1.27.3 auto-fold diagnostics verdict (1) ---
])

/**
 * Modules with no direct `tests/<name>.test.mjs` of their own. Each is reached through a
 * consumer that IS directly tested, and the consumer path is recorded so the exemption can be
 * re-verified rather than trusted.
 *
 * The exemption is a claim that "this module is covered", not "this module is exempt from
 * coverage". `verify-test-reachability.mjs` checks the claim: the module must be reachable in the
 * import graph, and if it ever gains a direct test the entry must be deleted (stale exemption).
 *
 * Deleting a direct test file is therefore a gate failure (ATTACK G), which closes the path that
 * ATTACK W (empty a module body) relied on: without a test, an empty module would be invisible.
 * @type {readonly {name: string, via: string}[]}
 */
export const INDIRECTLY_TESTED_MODULES = Object.freeze([
  { name: 'budget', via: 'bin' },
  { name: 'cdp', via: 'tokens' },
  { name: 'daily', via: 'bin' },
  { name: 'models', via: 'adapter' },
  { name: 'snapshots', via: 'web-routes-console' },
  { name: 'web-routes-actions', via: 'web-routes' },
  { name: 'web-routes-console', via: 'web-routes' },
  { name: 'web-routes-util', via: 'web-routes' },
  { name: 'web-routes-views', via: 'web-routes' },
  { name: 'web-routes-summary', via: 'web-routes' },
])

/**
 * The approved `runtimeTotal` for v0.7.0: the 37 runtime modules above plus the client bundle,
 * which the map tracks as a single glob entry rather than as a runtime module.
 *
 * This is the anchor `approvedRuntimeTotal` in the map must agree with. Keeping the number here
 * (in code) rather than only in the JSON is what makes lowering the high-water mark a code change
 * instead of a one-line edit to a file the gates themselves read.
 */
export const APPROVED_RUNTIME_TOTAL = APPROVED_RUNTIME_MODULES.length + 1
