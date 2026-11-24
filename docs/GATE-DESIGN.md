# Gate design — what the six gates prove, and what they cannot

This document exists because review round 5 asked a question worth answering in writing: *the gates
keep getting bypassed, so what is the actual claim?* The honest answer has two halves — a precise
statement of what each gate anchors, and an explicit list of the paths that remain open no matter
what is added.

Nothing here is a promise that the gates are unbreakable. A gate that claims to be unbreakable in a
tree it can also be edited in is lying, and this project has already been burned four times by
gates that verified their own input.

## The six gates

`pnpm check` runs, in order:

| # | Command | Anchors | Catches |
|---|---|---|---|
| 1 | `verify:migration-map` | module names in `scripts/approved-modules.mjs` vs `docs/MIGRATION-MAP.json` | deletion, renames, count juggling (ATTACK Y) |
| 2 | `build-test-shadow` | every map entry resolves to a file that exists | missing targets, deferred-after-cutover |
| 3 | `promote-lib` | the promoted tree has exactly one copy of each module | dual-class, stray subdirectories |
| 4 | `verify:coverage` | every approved module is reachable from a test | untested modules, stale exemptions |
| 5 | `verify:surface` | export names in `scripts/approved-exports.mjs` vs the built modules | removed exports, backdoors |
| 6 | `verify:tests` | **the bytes of every test file** (`scripts/approved-tests.mjs`) plus a real suite run | rewritten tests, filler inflation, hollowed bodies |

Gate 6 was added in round 4 and reworked in round 5; it is the only one that executes behaviour.

## Why gate 6 now digests the test files

Round 4's version gated on `# fail`, `# pass` and a file count. Round 5 reproduced six bypasses
against it, all of which changed the *text* of a test file:

| Attack | Method | Now caught by |
|---|---|---|
| `killall4` | 32 function bodies → `throw`, 9 test files → same count of `assert.equal(1,1)` | digest mismatch |
| `d1-inflate` | append 50 always-true assertions (pass 1439 → 1489) | digest mismatch |
| `d1-offset` | 20 real tests → 1 real + 19 filler in another file | digest mismatch |
| `d1-split` | delete a file, split another to restore the count, add filler | digest mismatch |
| `d1-max2` | keep the 7 file names, replace every test with filler | digest mismatch |
| `d3-lower2` | lower both floors (`1439 → 1419`, `59 → 58`) | the two floor copies disagree |
| `d2-stale` | redirect the 38 shims at a pristine `lib` copy + silence the generator | shim spec vs manifest `out` |

The floors now live in two files (`scripts/verify-tests.mjs` and `scripts/approved-tests.mjs`) and
are compared, so lowering one is a disagreement rather than a two-line edit with nothing to
contradict it. The shim check derives the required spec from the module *name* and a `manifest.out`
constrained to a legal build directory, instead of trusting what the generator wrote.

## The residual: what no in-repo gate can stop

**A fully consistent rewrite is undetectable from inside the tree.** An actor willing to:

1. rewrite the module bodies,
2. rewrite the test bodies,
3. run `node scripts/approved-tests.mjs --write` to regenerate the digests,
4. lower both floor copies to match, and
5. edit `scripts/verify-tests.mjs` itself if it objects

...ends with a green `pnpm check` and no working capability. Every check that could object lives in
the same writable tree as the thing it checks. Pinning a digest of `scripts/approved-tests.mjs` only
moves the problem one file further out; the chain has to end somewhere, and the end of the chain is
**a human reading the diff**.

So the design goal changed from "be unbreakable" to the only achievable one:

> **No silent bypass.** Every path to a green gate with dead behaviour must leave a diff that
> contains either digest changes or changes to the gate scripts themselves.

That is what gate 6 plus the anchor file deliver: the cheapest bypasses (one file, no digest churn)
are gone; the remaining ones are a multi-file, digest-bearing, review-visible change. `git log` on
`scripts/approved-tests.mjs` is therefore the thing to read during review — an entry there means
"the tests changed", and the reviewer's job is to confirm the change was a test improvement.

## Rules for people working on this repo

- **Adding or editing a test** means `node scripts/approved-tests.mjs --write` plus a review-visible
  digest diff in the same commit. That is intended friction, not an accident.
- **Adding tests** also means raising `ANCHOR_MIN_PASS` / `APPROVED_MIN_PASS` together. Never lower
  either one to make a deletion pass.
- **Never** make a gate read a declaration that only that gate can write. Round 3's ATTACK Y was
  exactly that: the approved count and the entries it guarded lived in the same JSON.
- **A gate that cannot fail on the current tree is not a gate.** Every gate here has a negative
  control recorded in `$A/GATE0-CLOUD.md` §8c.4 or in `gate-selftest.mjs`.

## Self-test matrix

`pnpm verify:gates` runs 16 attacks × 6 gates on throwaway copies (`GATE_SELFTEST_OK attacks=16
gates=6`). It is wired into `pnpm check`, sized by `--jobs` / `GATE_SELFTEST_JOBS` (default 4). Gates
run serially inside one copy — `build-test-shadow` and `verify-tests` both write `.v2-test/`, and
`promote-lib` rewrites `lib/`, so concurrent gates in one tree would make the matrix flaky, and a
flaky matrix proves nothing. Parallelism is across copies only, where the trees do not overlap.

Attacks A–M cover rounds 3–4. N–P are round 5's three: rewrite-body-keep-names, lower-the-floor, and
redirect-the-shims. Each case also proves its own baseline is green first — otherwise a copy broken
for an unrelated reason would "pass" by going red, which is the exact self-deception this matrix
exists to catch.
