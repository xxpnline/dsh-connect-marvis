// The approved test-file set — the anchor the sixth gate compares against.
//
// Review round 5 (N1 / `killall4`) showed the sixth gate was trusting its own input: it ran the
// suite and gated on `# pass` / `# fail` / file count, but nothing pinned WHAT the tests contain.
// Replacing 32 function bodies with `throw new Error("disabled")` (signatures intact, so `tsc` and
// `tsdown` are happy) plus swapping nine test files for the same number of always-true assertions
// kept `pnpm check` green while the entire cloud provider was dead.
//
// A pass count cannot see that. A digest of each test file can: rewrite a test and its digest no
// longer matches, whatever the count says. Review round 5 also found four cheaper routes into the
// same gate — inflating the pass count with filler (`d1-inflate`), offsetting a deleted test with
// filler elsewhere (`d1-offset`), splitting a file to restore the count (`d1-split`), and simply
// lowering both floors (`d3-lower2`). All four change the test TEXT, so all four are digest hits.
//
// It is deliberately brittle. Adding or editing a test means regenerating this file:
//
//   node scripts/approved-tests.mjs --write
//
// and the regeneration shows up in review as a diff of expected digests. The friction is the
// point, exactly like `approved-modules.mjs`: a gate that reads a list which can be made to agree
// with it by editing one other file has no anchor at all.
//
// What this does NOT do: it cannot stop someone who rewrites the tests AND regenerates this anchor
// AND presses on. No in-repo gate can — the anchor and the thing it guards live in the same
// writable tree. What it does is make that a visible, digest-bearing, multi-file change instead of
// a silent one, and it closes every path that leaves the tests' text untouched (including the
// "rewrite the bodies, keep the names" attack, which is the one that actually happened).

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repo root, from this file. `new URL(...).pathname` keeps `%20` and this tree has a space. */
export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

export const TESTS_DIR = join(REPO_ROOT, 'tests')

/** Digest of one test file, exactly as `--write` records it. */
export function digestOf(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** The 61 test files currently on disk, sorted, so the comparison is order-independent. */
export function testFilesOnDisk() {
  return readdirSync(TESTS_DIR)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
}

// --- BEGIN GENERATED ROWS ---------------------------------------------------
// Everything between the BEGIN and END markers is rewritten by `--write`. Do not hand-edit: the
// whole value of this file is that its contents are a recorded fact about the tests, and the
// script below is the only thing that is allowed to decide what that fact is.
/** @type {readonly {name: string, sha256: string}[]} */
export const APPROVED_TEST_FILES = Object.freeze([
  { name: 'account-actions.test.mjs', sha256: '017c3f40bd000e0bf971fbe1afd6cd14450b905f58052e39ad102019365c2da7' },
  { name: 'account-detect.test.mjs', sha256: 'cf768766af7068f295dff9be8bec6fda2190d3776a47fb0ccc95a578d9758a03' },
  { name: 'accounts.test.mjs', sha256: '19d3fe00cc8cf47e4d9d602d1611d1f4c64c21e9c45832030be2d8d5c36d06d7' },
  { name: 'activity.test.mjs', sha256: 'cad5e54a24af771eac34b83eb86f87282a34f969960f2157f4d136d68cd7520a' },
  { name: 'adapter.test.mjs', sha256: '1f1b926136e18d8294f290dd1ed6b63d925afb535d02266eaeb020f66631d3bf' },
  { name: 'bin.test.mjs', sha256: '8c31fdb8814a9e88bc2a94fc97e7333175ee15b4310255fd9784ae53409a434f' },
  { name: 'capabilities.test.mjs', sha256: '3c9c98a5d1f15d9935d88a416b12b6d14035f437e4f75e1948fa5b8df5391549' },
  { name: 'capability-policy.test.mjs', sha256: '8cad71136477b3e564a21a67bd59f3db33d0f76a8b9efae5c04bf6f06d7bd018' },
  { name: 'check-hints.test.mjs', sha256: '667d905652efe29b8d142443cc8568e46ab21a8ca37647c782c828555a956fde' },
  { name: 'client.test.mjs', sha256: '9bbf6a19ce67985e595752570694b3eaaa2fbb5ec0f9fd0fbfa638ae7b0daa02' },
  { name: 'cloud-accounts.test.mjs', sha256: '4bc63b84b34751da6d26b7b133b529a8f36d3cbbe79db6313fa5825de87cb29e' },
  { name: 'cloud-adapter.test.mjs', sha256: 'a0ef77fb1475ac1db64708f3d8bfb4df5b0f7de1f48e94af1fb22d6f08acc691' },
  { name: 'cloud-beacon.test.mjs', sha256: '96054d89cd696ef7daf8a2903fd92acdf4c546a9e0ecc0f8e74c329d193ab58b' },
  { name: 'cloud-client.test.mjs', sha256: 'f845903f71569c63458983aa4501bc4b9d8c22fd420b6f37882485df527cfa59' },
  { name: 'cloud-config.test.mjs', sha256: '832034ea95b75778ab39935ae549f93985c58a1c9b856229e8e505ef2af0ca41' },
  { name: 'cloud-credentials.test.mjs', sha256: 'eb6910535f9f369ff40292aa789e9e8234a3f87bb8f6f1347efb2da93e4ba089' },
  { name: 'cloud-models.test.mjs', sha256: 'd0e23c2a26067bbe506eb47353687008438fb7326669b41810779b2028371c30' },
  { name: 'cloud-refresh.test.mjs', sha256: '1fb8e9ff7b75fc19f8dd74e3164379a3161ee80b8921f47f50d4490bf92ab3f0' },
  { name: 'config.test.mjs', sha256: 'a2744977455238ef53dd12f7a4d4b401e025748436f5153ebcdd9e7d0a1efde5' },
  { name: 'errors.test.mjs', sha256: 'cb063a2005e873a743c0d81aff1678e14c2aad3f6219b4b3ae17534bde10ec77' },
  { name: 'flatten.test.mjs', sha256: '0cba28207599f94e8a39b2b603a2d390947cda636933bc6dc4e82d40ce5b8782' },
  { name: 'fs-probe.test.mjs', sha256: '668947c79ae35ce6ea7b6d99699707ffeefaefdca591aaf9277efeda351684d4' },
  { name: 'gateway.test.mjs', sha256: '5ae7641350e3bfb2ef4a31c115a66114db01579767589ae3f77275e03ac40596' },
  { name: 'i18n.test.mjs', sha256: 'd191709d81409a8f166e74e197511f5d5670bc2bdd34051205f5bed4ff723ca0' },
  { name: 'identity.test.mjs', sha256: 'cee604da0181ffb200a7457e73ecc15e119d898665645ac02ebe02a893425ec9' },
  { name: 'index.test.mjs', sha256: '86e13efeeab27c7ab3393e0062f844fec4177e489787ef1a793a15542b021605' },
  { name: 'limiter.test.mjs', sha256: '5de204d85e3f03f15295b4e4340b0a5c806b17b3772d8f36a6a63d70678b108b' },
  { name: 'pool.test.mjs', sha256: 'f57b2389e65849d87ddc0dea24f0fb67906ebf9f40dcd3863483bc6936658e38' },
  { name: 'protocol.test.mjs', sha256: '249874791c4068babdd35928658d18823af376e8ec7fba4295cfdba99c6fdfda' },
  { name: 'qr-login.test.mjs', sha256: '268e69dc9e56cfffb3efe6fd3f271a20aebcc7b41f1252dbef482fe783bff16d' },
  { name: 'scripts-args.test.mjs', sha256: '11e1d679b12ac32e46a45ecdee26406176d0f326a1f43e7e73bd2fbc47d07f46' },
  { name: 'state-store.test.mjs', sha256: 'a7c968b7daaea9d11d454f9ca2c85d015813450d3de15a1bf738a2acdf353d9d' },
  { name: 'stream-map.test.mjs', sha256: '6c634b6b7e7be414b307d62ee7302559d5d9e37cf5f7cb116bc71681d50158a6' },
  { name: 'tokens.test.mjs', sha256: '43c676aad0c092d0964baebe4694b2129466f9eac8902464f32871828413fb30' },
  { name: 'usage.test.mjs', sha256: 'bd3b95960a278250360c97081004c341af60a4a93871723635f5a8da695dce19' },
  { name: 'util.test.mjs', sha256: '58de50e6e5e480a5bad7dd795e476a283733ad60dc55b1545062cbb9f6bef3e5' },
  { name: 'v2-core-accounts.test.mjs', sha256: 'b9178d743fd3f5e0d8dc53863eb343d747145cd2f632a513de6192b5f5cf1ce5' },
  { name: 'v2-core-activity.test.mjs', sha256: '23b725fcdfe389c0a9989538857b377fb3d593da60822432002b393d300f92bc' },
  { name: 'v2-core-adapter-helpers.test.mjs', sha256: 'd1294a8213b2de2c77354064cc6a920d5513d5737ef6b1852dfa853da8a46d0a' },
  { name: 'v2-core-adapter.test.mjs', sha256: 'd7d9cb0bff6d17a824520299d2e61c51a6757f3b5792e7b19ce0182e9c23c964' },
  { name: 'v2-core-bin.test.mjs', sha256: '9ddec5f02b13686840c26500f6fc29346f73436fb605cd29dbfb34cd08da5a29' },
  { name: 'v2-core-budget.test.mjs', sha256: 'c37c930fec45ea8a0d89502bcef9ff6c99e516a207be1d0d4582ac5a11400cc6' },
  { name: 'v2-core-capabilities.test.mjs', sha256: 'e0c7fbdabd2fed0c42a226eeaaf67cbc06958f47a0929749106f422dc488985c' },
  { name: 'v2-core-cdp.test.mjs', sha256: '61da622c7a40aa25e7c480de949d2b5cc2901ae1d40c52f73b7e19ab9afa21d8' },
  { name: 'v2-core-config-errors.test.mjs', sha256: 'e8c875171e3d2964a84919e82848755549aa420f37a79ae41209bb77807bd0c8' },
  { name: 'v2-core-daily-snapshots.test.mjs', sha256: 'c8b1c6109090b1f529a02da216be454b7086c6c13d8f859aec8c53768afb6733' },
  { name: 'v2-core-flatten.test.mjs', sha256: 'a3009f21198e4d5fcb6263b667c73eece3ca384851ed5f7ba5ea3dab47099613' },
  { name: 'v2-core-gateway.test.mjs', sha256: 'c7ff4bcd79ed220d4b9b1e691b4aca1e95a525792131838ea53f9bfd83ccfa52' },
  { name: 'v2-core-i18n.test.mjs', sha256: '960982b21a56892817bbbfa583948dabde7e0a6950c8564cea7e6d5b10592abb' },
  { name: 'v2-core-identity.test.mjs', sha256: 'd99e305e2d6cb73ef26b60fe5b19defd0988d0b26e62480e5323d6582d48e15f' },
  { name: 'v2-core-index.test.mjs', sha256: 'b8d6139500a50ba7a924f089f3ae34f50347361f1d0879b97e4bf5d832ab987b' },
  { name: 'v2-core-limiter.test.mjs', sha256: '7f03228753515ef05d9f7a0b298fa520a4c57742aec4f0d5f4f831f05e84c3a3' },
  { name: 'v2-core-models.test.mjs', sha256: 'd69e24f77e0b167e21cfcb89baa343606032d67ec56c7cf90c88dd511c7d4daa' },
  { name: 'v2-core-pool.test.mjs', sha256: '38bdf4c47bda81c6dee2dcad1de0a15b78554dbf3e69643472b97a703ec285a4' },
  { name: 'v2-core-portable-deep.test.mjs', sha256: 'c099329825ef7a0d9630e61634bd9867e5af9fdcb0a6b61c748c7674e371c19a' },
  { name: 'v2-core-protocol-errors-wallet.test.mjs', sha256: '167b39ac89b569eff68f28776c5e4cbf8ca867447546ed2017d1d8ee22df4c91' },
  { name: 'v2-core-pure-helpers.test.mjs', sha256: '43501950afee37c744b23c7d4de85c242fabc4111495499fd3c9fbbc04f5a54e' },
  { name: 'v2-core-state-store.test.mjs', sha256: '51d8ae438b1ba5ec2f60c563f9bd16c02f6cabf67dd3d89ed56e845a572b6c4a' },
  { name: 'v2-core-stream.test.mjs', sha256: 'b28a8ff826f968c61f23a4d0c27a6be29d44c297866e94ce56112f7a0a8e45a6' },
  { name: 'v2-core-tokens.test.mjs', sha256: '070106c1580cb9cf2f2450cec895e43d088c170ef63cc98f233aa46f7f8603fb' },
  { name: 'v2-core-usage.test.mjs', sha256: '096e9a4dc30885f1c6802e980f5a1a683f15c2eeb09e50eeccd01d67521a020e' },
  { name: 'v2-core-wallet.test.mjs', sha256: '3315c88c1c31fbcbf5c59bc1ea67a66b2dbec006a25499caf0955750b8ebb97a' },
  { name: 'v2-routes-order.test.mjs', sha256: 'db1c7687f647d3644b03662dc282fa7900b86e1286567709420eb872ef9c9a84' },
  { name: 'v2-routes-security.test.mjs', sha256: '8e5067bcfc0c9bca00e41db2d803f268704871a8bc12965676cadc8cb1a4bbde' },
  { name: 'v2-routes-validation.test.mjs', sha256: '4a0b1477244b309925221e25d62516d3ab95e319b09a465f0475d59f97a666a0' },
  { name: 'wallet.test.mjs', sha256: '6e8778e8768a1d511c57224a1bc16564876c0cd137a247d26294f59bce7dc8d0' },
  { name: 'web-routes-cloud.test.mjs', sha256: 'a6f8a5702f0831ef4d0499ee78f3d8d0e78ee3590a340a202fb1c8b9a54e01c4' },
  { name: 'web-routes.test.mjs', sha256: '0109f10208587b3a98946c38a58e8d9e6690669b182055dbef95707f735d3c60' },
])
// --- END GENERATED ROWS -----------------------------------------------------

/**
 * Second anchor for the two floors in `scripts/verify-tests.mjs`.
 *
 * Review round 5 (`d3-lower2`) found both numbers existed in exactly one file, so lowering them
 * was a two-line edit with nothing to disagree with. Keeping a copy here means the two must match
 * and a one-sided edit is red. Neither copy is privileged — the PAIR is the anchor, which is why
 * the failure message says "the two copies disagree" rather than "you edited the wrong file".
 */
export const ANCHOR_MIN_PASS = 1596

/** Second anchor for the minimum test-file count. See `ANCHOR_MIN_PASS`. */
export const ANCHOR_MIN_TEST_FILES = 68

const BEGIN = '// --- BEGIN GENERATED ROWS'
const END = '// --- END GENERATED ROWS'

/**
 * Rewrite the generated region in place from what is actually on disk.
 *
 * Self-hosting on purpose: the writer and the anchor are the same file, so there is no way to
 * regenerate the anchor while leaving the gate reading a different list.
 */
export function writeAnchor() {
  const self = fileURLToPath(import.meta.url)
  const text = readFileSync(self, 'utf8')
  const start = text.indexOf(BEGIN)
  const end = text.indexOf(END)
  if (start < 0 || end < 0 || end < start) throw new Error('ANCHOR_MARKERS_MISSING')

  const rows = testFilesOnDisk().map((name) => `  { name: '${name}', sha256: '${digestOf(join(TESTS_DIR, name))}' },`)
  const beginLine = `${BEGIN} ---------------------------------------------------`
  const endLine = `${END} -----------------------------------------------------`
  const body = [
    beginLine,
    '// Everything between the BEGIN and END markers is rewritten by `--write`. Do not hand-edit: the',
    '// whole value of this file is that its contents are a recorded fact about the tests, and the',
    '// script below is the only thing that is allowed to decide what that fact is.',
    '/** @type {readonly {name: string, sha256: string}[]} */',
    'export const APPROVED_TEST_FILES = Object.freeze([',
    ...rows,
    '])',
    endLine,
  ].join('\n')

  const after = text.indexOf('\n', end)
  const tail = after < 0 ? '' : text.slice(after)
  writeFileSync(self, text.slice(0, start) + body + tail)
  return rows.length
}

// Run `--write` only when executed directly, never when imported by a gate.
const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (invokedDirectly) {
  if (!process.argv.includes('--write')) {
    console.error('usage: node scripts/approved-tests.mjs --write')
    process.exit(2)
  }
  const count = writeAnchor()
  console.log(`ANCHOR_WRITTEN files=${count}`)
}
