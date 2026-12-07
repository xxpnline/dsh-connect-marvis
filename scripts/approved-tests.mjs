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
  { name: 'account-actions.test.mjs', sha256: '50cd3131a327d32724e9f99ea28ca840eb5646ae30ef39a17766be23f23916b2' },
  { name: 'account-detect.test.mjs', sha256: 'cf768766af7068f295dff9be8bec6fda2190d3776a47fb0ccc95a578d9758a03' },
  { name: 'accounts.test.mjs', sha256: 'bac1af95b903fa5b1527ee2a32a6b7f38461c0226333ccf6009a10947e7b7011' },
  { name: 'activity-byte-bound.test.mjs', sha256: '31dd68a7ef9da3c503db542d97f074384862f04c40a21eba9bdb6e55eb71aa3d' },
  { name: 'activity-secret-shape.test.mjs', sha256: '3125a4ce6f1bbbd5ee394a674a9c9cf755fd5bc87a08cf3a8de89eb1ecc02d91' },
  { name: 'activity.test.mjs', sha256: '2d62892846d944849f260dd3f98715907f09c3632a9f349005ef9e05226ee845' },
  { name: 'adapter.test.mjs', sha256: 'c87790b7d9bdf7c32fda35d2d18400c2d523cbf792406c5aab8cfebe2cc54290' },
  { name: 'bin.test.mjs', sha256: '8c31fdb8814a9e88bc2a94fc97e7333175ee15b4310255fd9784ae53409a434f' },
  { name: 'capabilities.test.mjs', sha256: '6f5e1cddaba412ad0e7d2b448af48d030cbf096eceadf36fcd410d216f2336ec' },
  { name: 'check-hints.test.mjs', sha256: 'c3fc0fe60a9e0c7b204aec8ac84078ecba663231958aa4247a7458ff162e69d8' },
  { name: 'client.test.mjs', sha256: '4e803d3e245b771212ec9f190d76e91a6c553a80a4d4ba25d9500359e86ae3e8' },
  { name: 'cloud-accounts.test.mjs', sha256: '08f5ca58ba052618d70f41bd66aa2fef4ae354e001ada8909b2f85105b260bd7' },
  { name: 'cloud-adapter-concurrency.test.mjs', sha256: 'df2d59496e2e977d6f88b964034cb37784c223c293729ae89d7705e915224b2e' },
  { name: 'cloud-adapter.test.mjs', sha256: '86d7ffd5efb0f8d2a8efee1650b0fc29c67b0c81e34b062aafbad6653c35eda5' },
  { name: 'cloud-beacon.test.mjs', sha256: '96054d89cd696ef7daf8a2903fd92acdf4c546a9e0ecc0f8e74c329d193ab58b' },
  { name: 'cloud-check-inflight.test.mjs', sha256: '436dd8cb399faf4fbf37cece59818ddf9816a97816f1b7ce793c590a00bf5ea2' },
  { name: 'cloud-check-spacing.test.mjs', sha256: 'dacf1fb9064976d17c659a9f6283f9e3934059ea731be62f7c2be06717258af9' },
  { name: 'cloud-checks.test.mjs', sha256: 'e8960f8db4501d370a9aa30b2fbf2300ca28ad049376121038601ca97057fd68' },
  { name: 'cloud-client.test.mjs', sha256: '94e2b9703d262e065f76bd915ca53e359ed6dbfccd27a0e4623291562c9e0734' },
  { name: 'cloud-config.test.mjs', sha256: '832034ea95b75778ab39935ae549f93985c58a1c9b856229e8e505ef2af0ca41' },
  { name: 'cloud-credentials.test.mjs', sha256: 'b02fd7d1ae8587060e62e1fd9a875a59c683d61ca9b3a56635263ec7ec88efdf' },
  { name: 'cloud-estimate-calibration.test.mjs', sha256: '20c3f66ad99c0adccc3b50ed4fc86adc78881776292ec3ede1b082b3c31da45e' },
  { name: 'cloud-guard.test.mjs', sha256: '97f0be07141e409460f293058c0a390853e4ff14effe633a6319079d44e3b26a' },
  { name: 'cloud-images.test.mjs', sha256: 'eb046e4026bbc1443b6c16419a17e8603bfa9ff29f812f82786aa0973b8f7f51' },
  { name: 'cloud-local-fold.test.mjs', sha256: '03745d9a7f31d105764306ae20b04b8e0a6fdb85d0eb43954666102e353b03ea' },
  { name: 'cloud-models.test.mjs', sha256: 'a05b31ba639d9b1cae7e3ef11cadf901d6a1b86826ab9c657ec707becdb643ec' },
  { name: 'cloud-pace-adapter.test.mjs', sha256: '34fe7bdbf51297f416df5f9ede922fa747cc44ab39096cebcebeea5e315129ae' },
  { name: 'cloud-pace-clock.test.mjs', sha256: '598274bacec0c6de7054a6625315bdebf846444558d31b2c3e5860c632c63a46' },
  { name: 'cloud-pace-heal.test.mjs', sha256: 'fb7885e0310d33d0d3c2895654705c8273af89e459afd9416f8aba836062934b' },
  { name: 'cloud-pace-lock.test.mjs', sha256: 'f1a7cd4b651b003aaf6ef35dba16d0098e65bd0d1470d6813973fb95f5a4b1d7' },
  { name: 'cloud-pace-recover.test.mjs', sha256: '4fd7b8d16b209b5ad41f2b217ef8ac1b108d6cd548510ed8e82062d701678515' },
  { name: 'cloud-pace-refund.test.mjs', sha256: '959f0218bce74d7690440feaa85b4c1d0a2556f76aeffcf4e21ebb64a32d1c30' },
  { name: 'cloud-pace-retry.test.mjs', sha256: '6004156109d5b7481807ec81683f24a1e34acf1aefd0d8916a1612bbee462b94' },
  { name: 'cloud-pace-rotate.test.mjs', sha256: '6ffc37135ccfde39380224ac6418d6c24484cf4b24a924e1dc31c4c687ec3f0a' },
  { name: 'cloud-pace-settle.test.mjs', sha256: '11ee216e8b0f5e91363e5fc61d2e4782a4ad2bc80b86204d79e0927697059d8a' },
  { name: 'cloud-pace-slot-leak.test.mjs', sha256: '482856044d5ae9967af3f50246c91d0003940fe932814a450dc27719950f2e30' },
  { name: 'cloud-pace-window.test.mjs', sha256: '7917c1071d55b2087dfbbf64505264a6a11fbcce822b3b491a9554b74e7675a8' },
  { name: 'cloud-pace.test.mjs', sha256: '625c5c17139b366e06ce0a13aef257a455f7e7283ab66a469cdf6e8398b326c4' },
  { name: 'cloud-pool-dead.test.mjs', sha256: '985dbdce61a2824c46948b104302c4971572c8c02f3005c56f6ce4e512e7dd8b' },
  { name: 'cloud-pool-race.test.mjs', sha256: '9b1a9dca63df4d1dcd47038b6961f897bbc4798a3fd8ab3b038b531c1e687770' },
  { name: 'cloud-pool.test.mjs', sha256: 'f40dde4f43e024bf6c2446eb68acc30df7a961381bfa5c531aa0b3eabb394464' },
  { name: 'cloud-refresh-cooldown.test.mjs', sha256: '57c79a23d2e1942034dc012369bd5872358f81b3e89efcdccea103770edc6d8b' },
  { name: 'cloud-refresh-singleflight.test.mjs', sha256: '75f8d16c0f65d851a503a33358e25a1c09efc12b8e266356c707e1e7023aaf9e' },
  { name: 'cloud-refresh.test.mjs', sha256: '1fb8e9ff7b75fc19f8dd74e3164379a3161ee80b8921f47f50d4490bf92ab3f0' },
  { name: 'cloud-renew-pace.test.mjs', sha256: '899f40630251135c0f4fa051d6e2ee8b2a2c2ff2a9f119f24f7af745676f3284' },
  { name: 'cloud-renewer-overlap.test.mjs', sha256: '60c95e448afd9edb27c4374211ac092b273664e27219804cac3587ec99279701' },
  { name: 'cloud-renewer-spacing.test.mjs', sha256: '52cf4aefeb50ebdd9f28ee18cf3675d6c3243f4bef4007f3311d5139dc000404' },
  { name: 'cloud-renewer.test.mjs', sha256: '2c1d2a0f8e44e5847db6b817c3a95a488c100cc1b3e6b81b9bbf3d12a84566d4' },
  { name: 'cloud-rescue-adapter.test.mjs', sha256: '7aef258f35fb8e1f75d306d69ab77c82d79b1292ba49cdb43b8f0392d336fc52' },
  { name: 'cloud-rotate-select.test.mjs', sha256: '168fc3e2c5320e333b43583f859010b0e77371c87cfc883446a9b44f451f3b10' },
  { name: 'cloud-rotate.test.mjs', sha256: '1481799578ba1589c71c148729285ef91785ee88fd05d84385fc33c3becdbf98' },
  { name: 'cloud-vault-exposure.test.mjs', sha256: '0fbe94545f50f507636c4c70cb2e7f017fcf577edc6717097759a7baa5ae9b59' },
  { name: 'cloud-vault-merge.test.mjs', sha256: '1565f8f971c1b274f5218a7036df1b7f50f53bd2fa6ca804762d1a285274ca66' },
  { name: 'cloud-vault-race.test.mjs', sha256: '087e5e4da0fe9f56c2a82a443ead2e95afee8c63786e9eb6209ba935aafda212' },
  { name: 'cloud-wallet-concurrency.test.mjs', sha256: 'fd97a5e56454ac5ba3dbcdfebde37b3bedde03a64b8da67663a32d37f7b359b1' },
  { name: 'cloud-wallet-inflight.test.mjs', sha256: '82a6bc84c0753915624c7757778e62be955e7e2cd88dd0096e10ac56e8472a5c' },
  { name: 'cloud-wallet.test.mjs', sha256: '78dc5959eceab17340b2edcd050b17aaca2bbe8ca9df94596dee75ebe1183b76' },
  { name: 'config-schema.test.mjs', sha256: 'b2d9d2254f1556beb87f65e3059e39110520bfe0fc2361a041a34b4b66c8768f' },
  { name: 'config.test.mjs', sha256: 'eced2c377e9f0ec44e33373e21a8a55c30465256ab443cded74ec539cfd67a20' },
  { name: 'context-rescue.test.mjs', sha256: 'cbf0c2ba5b3fdaba6107445244c59fbc1d29526b26b461764827f83863466c72' },
  { name: 'errors.test.mjs', sha256: 'c37a3228aec571e0b7f4b0989df0eb8dbdc06357e93138673702eded1a13d8ef' },
  { name: 'flatten.test.mjs', sha256: '0cba28207599f94e8a39b2b603a2d390947cda636933bc6dc4e82d40ce5b8782' },
  { name: 'fs-probe.test.mjs', sha256: '668947c79ae35ce6ea7b6d99699707ffeefaefdca591aaf9277efeda351684d4' },
  { name: 'gateway.test.mjs', sha256: '5ae7641350e3bfb2ef4a31c115a66114db01579767589ae3f77275e03ac40596' },
  { name: 'i18n.test.mjs', sha256: 'd191709d81409a8f166e74e197511f5d5670bc2bdd34051205f5bed4ff723ca0' },
  { name: 'identity.test.mjs', sha256: 'cee604da0181ffb200a7457e73ecc15e119d898665645ac02ebe02a893425ec9' },
  { name: 'import-env.test.mjs', sha256: 'eef531352f1ef24f04d91e0864b914b05fef6abbb78be05674b7bf9178e27acb' },
  { name: 'index.test.mjs', sha256: '7464c60e1ddba682b854fbba584d7f942953e325fc7b5d93cdd614329f4a75c4' },
  { name: 'limiter.test.mjs', sha256: 'be5faac88d163838852de498696f3344bb58b9de650d194701ce27203f88af09' },
  { name: 'local-fold.test.mjs', sha256: '7dffa26903b271975f7fd4e90469f3d2ecad5d7c40adab1dd975de599b4d4649' },
  { name: 'lock-liveness-budget.test.mjs', sha256: 'd867386ad32f8800df1a81a8411e56b23858deb3b64f2956ad2d2d564d1d67f4' },
  { name: 'pool-policy-race.test.mjs', sha256: '5807d53ec2d9d72bbc8ec31b1d5bb0dadd6153d25e17c6174922db9b16b500a7' },
  { name: 'pool.test.mjs', sha256: '66ed30ac3e17141c15e44ba1e57120c5a1b6dc13df89da28ff80b220598a63be' },
  { name: 'protocol.test.mjs', sha256: '249874791c4068babdd35928658d18823af376e8ec7fba4295cfdba99c6fdfda' },
  { name: 'qr-login.test.mjs', sha256: '220d298e6eb1b37a35f62f368b7efbb1dcb2bd3fc6a202817618db4c9daa203b' },
  { name: 'qr-session-cap.test.mjs', sha256: '49d1c19380b094738ffc5cd0aaab85b6dff0eca6691735da9410dce9962e658c' },
  { name: 'real-image-shapes.test.mjs', sha256: 'e78f143e56acacc801e670ba84a7f0be7195153c9c23c55e2c567700d9bc9334' },
  { name: 'real-session-shapes.test.mjs', sha256: 'fb04247982c0bd49b07ab4a01a3e97ec4b6709f863dbbb228749296c194fdc92' },
  { name: 'reminder-store.test.mjs', sha256: '11633446f12ec86244ae3a5037b2a1d1eea03c96824326ecf91b6ada1512711e' },
  { name: 'rescue-check.test.mjs', sha256: '2c85a3af43b8259ab0f12e78e86ae3dc62e7195940197803b6a2f5d65123ddc9' },
  { name: 'risk-log-fresh.test.mjs', sha256: '7df3f297c369eb9b99818139f28ece5b732919ab7cabc450c551c92b5de65aa6' },
  { name: 'risk-log.test.mjs', sha256: '6336ed98f758c95489cec45a2b6e07c716f70c37b6750fb52eceb7b9b0d967c7' },
  { name: 'scripts-args.test.mjs', sha256: '11e1d679b12ac32e46a45ecdee26406176d0f326a1f43e7e73bd2fbc47d07f46' },
  { name: 'settings-ns.test.mjs', sha256: '5673ed642b3894bf8bd49f7c91a6848345f91c9d4574634354191aee63fef309' },
  { name: 'state-lock-sync-stale.test.mjs', sha256: 'f09aac16f777f032d1126b185322d3e4b9f0fa6b3345c4a039067f132a2029a5' },
  { name: 'state-store.test.mjs', sha256: 'a7c968b7daaea9d11d454f9ca2c85d015813450d3de15a1bf738a2acdf353d9d' },
  { name: 'stream-map.test.mjs', sha256: '6c634b6b7e7be414b307d62ee7302559d5d9e37cf5f7cb116bc71681d50158a6' },
  { name: 'tokens.test.mjs', sha256: '43c676aad0c092d0964baebe4694b2129466f9eac8902464f32871828413fb30' },
  { name: 'usage-local-day.test.mjs', sha256: '0a694b7ae05b5eed0de81eef456c3b88dcf91f5138a0225d07c45034d507150d' },
  { name: 'usage.test.mjs', sha256: '16efdff900b8db807ef33ed49168478633492207de90291eae56683fc304539f' },
  { name: 'util.test.mjs', sha256: '58de50e6e5e480a5bad7dd795e476a283733ad60dc55b1545062cbb9f6bef3e5' },
  { name: 'v2-core-accounts.test.mjs', sha256: 'b9178d743fd3f5e0d8dc53863eb343d747145cd2f632a513de6192b5f5cf1ce5' },
  { name: 'v2-core-activity.test.mjs', sha256: 'a70311455699e87f4a0fbd96cdd139f19ef426e5514c07f863e7a8cea6b15c31' },
  { name: 'v2-core-adapter-helpers.test.mjs', sha256: 'b5c4778b6200a3706663b24bd82d72878e936f2c506290bd9633460cdff649fb' },
  { name: 'v2-core-adapter.test.mjs', sha256: 'd7d9cb0bff6d17a824520299d2e61c51a6757f3b5792e7b19ce0182e9c23c964' },
  { name: 'v2-core-bin.test.mjs', sha256: '9ddec5f02b13686840c26500f6fc29346f73436fb605cd29dbfb34cd08da5a29' },
  { name: 'v2-core-budget-migration.test.mjs', sha256: '3951bb2228978017efefc1f0119e885e1b039a5394742dc0f03f03507a14eca5' },
  { name: 'v2-core-budget-unlimited.test.mjs', sha256: '647e5c19a12a4e6e46499d9206851d68651d4fc19ae2b193cc1e91186c7ea7ec' },
  { name: 'v2-core-budget.test.mjs', sha256: '0307f7b9e2f5ab59ed33f6fcb8c26bc1b9bfd3073f0a77dc4a9282954fde83f3' },
  { name: 'v2-core-capabilities.test.mjs', sha256: 'e0c7fbdabd2fed0c42a226eeaaf67cbc06958f47a0929749106f422dc488985c' },
  { name: 'v2-core-cdp.test.mjs', sha256: '61da622c7a40aa25e7c480de949d2b5cc2901ae1d40c52f73b7e19ab9afa21d8' },
  { name: 'v2-core-config-errors.test.mjs', sha256: 'bd7d7c8e7cb268602cb63f58c14c2416135748dd48bc551ba22a3e11083063f6' },
  { name: 'v2-core-daily-snapshots.test.mjs', sha256: 'c8b1c6109090b1f529a02da216be454b7086c6c13d8f859aec8c53768afb6733' },
  { name: 'v2-core-flatten.test.mjs', sha256: 'a3009f21198e4d5fcb6263b667c73eece3ca384851ed5f7ba5ea3dab47099613' },
  { name: 'v2-core-gateway.test.mjs', sha256: 'c7ff4bcd79ed220d4b9b1e691b4aca1e95a525792131838ea53f9bfd83ccfa52' },
  { name: 'v2-core-i18n.test.mjs', sha256: '960982b21a56892817bbbfa583948dabde7e0a6950c8564cea7e6d5b10592abb' },
  { name: 'v2-core-identity.test.mjs', sha256: 'd99e305e2d6cb73ef26b60fe5b19defd0988d0b26e62480e5323d6582d48e15f' },
  { name: 'v2-core-index.test.mjs', sha256: 'd14b18c8033a2c4428c699341855af8372231b6c7fad126b4d86c9ddef5374f9' },
  { name: 'v2-core-limiter.test.mjs', sha256: 'bf176a9283c914d26c7fdbfbde2cf133a639dddc9d9f34dd6ec55be8a24fcfb9' },
  { name: 'v2-core-models.test.mjs', sha256: 'd69e24f77e0b167e21cfcb89baa343606032d67ec56c7cf90c88dd511c7d4daa' },
  { name: 'v2-core-pool.test.mjs', sha256: '075ba0bda4820b23a3e54168c79e0e2941a42df82951d812d6e03e01888a11ea' },
  { name: 'v2-core-portable-deep.test.mjs', sha256: '3062b26898f3dc9a8120b7e9ee2ef862999d9e2c7fff232bdc0ccddf33b35acc' },
  { name: 'v2-core-protocol-errors-wallet.test.mjs', sha256: '5554b81f66c1a227e89f5f5e997a356eae262e76dc0854bdd0783ebe8cba6ea0' },
  { name: 'v2-core-pure-helpers.test.mjs', sha256: 'c6255482937372b36ec0ae3f399f83b4fbe9eac1895cebe5678a8da954f9f1b9' },
  { name: 'v2-core-state-store.test.mjs', sha256: 'b8251743e8f4524f63aa8671d4c754ed1b1636ea1099b81bd3da0a19d45608b4' },
  { name: 'v2-core-stream.test.mjs', sha256: 'b28a8ff826f968c61f23a4d0c27a6be29d44c297866e94ce56112f7a0a8e45a6' },
  { name: 'v2-core-tokens.test.mjs', sha256: '070106c1580cb9cf2f2450cec895e43d088c170ef63cc98f233aa46f7f8603fb' },
  { name: 'v2-core-usage.test.mjs', sha256: '130060361d9dd3ba575844e1d800f5c6643426bf058ae8318ece61b0ff29ae11' },
  { name: 'v2-core-wallet.test.mjs', sha256: '3315c88c1c31fbcbf5c59bc1ea67a66b2dbec006a25499caf0955750b8ebb97a' },
  { name: 'v2-routes-order.test.mjs', sha256: 'c899f10fd93b2b411ce983239b661446f1a98b759aa49f9d0a626228e2b98ed4' },
  { name: 'v2-routes-security.test.mjs', sha256: '8e5067bcfc0c9bca00e41db2d803f268704871a8bc12965676cadc8cb1a4bbde' },
  { name: 'v2-routes-validation.test.mjs', sha256: '4a0b1477244b309925221e25d62516d3ab95e319b09a465f0475d59f97a666a0' },
  { name: 'vault-header-safe.test.mjs', sha256: 'ac2bdd010ed75c8381a35e1ea45987d3741ebc572be18cce2ba5adb6d4a16440' },
  { name: 'vault-lock-liveness.test.mjs', sha256: '28ef5eb176b3dad5d030239644f30ffc7a01b63cd875cc4e83592db0f3924be0' },
  { name: 'vault-staging-sweep.test.mjs', sha256: 'f3148f9d839f964e98395d234f6813a3d68ec7e9de83cc251a0bb3632307582d' },
  { name: 'volatile.test.mjs', sha256: 'f69c8c58e086a147f415e30c490563899eb5c09d34fae9f1572f36b7fe9106d8' },
  { name: 'wallet.test.mjs', sha256: '6e8778e8768a1d511c57224a1bc16564876c0cd137a247d26294f59bce7dc8d0' },
  { name: 'web-routes-cloud.test.mjs', sha256: 'c0df4459e2c37425478734b21a0776507a0bcb3f24d4cc7f324279b56dc97603' },
  { name: 'web-routes.test.mjs', sha256: '52fa1a72dc0a07f0ef9d779f452bf346a4ecb6f7872482aee52f94d2800349ed' },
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
export const ANCHOR_MIN_PASS = 2116

/** Second anchor for the minimum test-file count. See `ANCHOR_MIN_PASS`. */
export const ANCHOR_MIN_TEST_FILES = 129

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
