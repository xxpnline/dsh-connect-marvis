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

## Four real defects the gate work exposed

None of these was found by reading the code. All three were found because the matrix went red for a
reason nobody could see, and chasing *that* turned out to be worth more than the matrix itself.

### 1. A contended Windows lock was reported as an error

`withStateLock` opened the lock file with `wx` and treated only `EEXIST` as contention. On Windows,
when another process is between `O_EXCL` and `unlink`, the create fails with a sharing violation
(`EPERM`), not `EEXIST`. A 4-process × 3000-attempt probe produced `open:EEXIST 9779 / open:EPERM
165` — about 1.7% — so two processes writing the same state file would occasionally fail outright.

The fix treats `EPERM`/`EACCES`/`EBUSY` as contention (sleep and retry) but **never** as grounds to
reclaim the lock, because those codes mean the holder is touching the file, not that it is gone.
D122 and D123 pin both paths: retry-through, and eventual `STATE_LOCK_TIMEOUT` rather than a spin.

### 2. A live lock was reclaimed as stale, which silently lost a write

The first fix exposed the second bug. `lockIsStale()` returned `true` from its catch block on the
theory that "it vanished between EEXIST and stat". That is right for `ENOENT` and catastrophic for
`EPERM`: the lock is alive but unreadable, so the code unlinked a lock another process owned, entered
the critical section with zero waits, and two writers each read the same state and wrote it back.

S01 caught it as `99 !== 100` after 120 increments — a lost update, not a timeout. It was invisible
to 40 rounds of targeted stress (`LOST 0/40`) and only appeared under full-suite concurrency.

The fix replaces the boolean with four states:

| State | Meaning | Action |
|---|---|---|
| `stale` | stat succeeded, the mtime is older than `staleMs`, **and** a second stat confirms the same file | unlink and retry immediately |
| `live` | stat succeeded and the lock is fresh | retry (spin, then sleep) |
| `gone` | the file is provably gone (`ENOENT`/`ENOTDIR`) | retry the open at once — **never unlink** |
| `unknown` | stat failed for any other reason | retry (spin, then sleep) — never reclaim |

`unknown` is the whole point. Reclaiming it is a guess, and that guess is what let two writers in at
once. Waiting costs at most one `STATE_LOCK_TIMEOUT`; guessing costs a silently dropped update.

`stale` also earns a second stat before acting: between the stat that judged the lock stale and the
unlink that acts on it, another process may reclaim it and create a new one. The identity check
(`ino` and `mtimeMs` unchanged) is what makes the reclaim safe. D124 pins the unreadable-live path,
D126 the changed-identity path.

### 3. The vanished half: `gone` also unlinked, and deleted a fresh lock

Three states were still not enough, and the way they failed is the same mistake wearing a friendlier
face. The first version treated `ENOENT` as stale, on the theory that "the holder released it, so
there is nothing to delete". But if the holder released it, a **third** process may already have
created a fresh lock at that path; unlinking on `gone` deletes *that* process's live lock, and two
writers enter together. The matrix kept catching S01 at `92 !== 100` after the tri-state fix for
exactly this reason — a bigger loss than the first defect, from a branch that looked harmless because
the file it deleted was momentarily absent.

`gone` now means "go back to `open`", nothing else: no unlink, no reclaim, just retry. D125 originally
asserted the opposite ("a lock that vanished before stat is still reclaimed at once") — that test was
pinning the bug, so it was rewritten rather than kept, and D126 covers the identity case.

### 4. A file lock with no queue starves its waiters

The correctness fixes above made the lock mutually exclusive, and then S01 started failing the other
way: `MARVIS_STATE_LOCK_TIMEOUT` after 17 seconds under full-suite load. The cause was not slow I/O —
`writeState` measured `p50 19ms / p99 121ms` while the suite ran. It was fairness. Release is
`unlink`, acquisition is `open('wx')`, and there is no queue: a waiter only wins inside the few
microseconds between the holder's unlink and its next open, while a holder cycle is about 13ms.
Sleeping 50ms before every retry samples that window and mostly misses it.

Measured on this machine (two processes, 150 increments each):

| strategy | worst wait | total |
|---|---|---|
| sleep 50ms every retry | 2069ms | 7212ms |
| sleep 5ms every retry | 713ms | — |
| sleep 1ms every retry | 803ms | — |
| spin 0, then 50ms | 1754ms | 3839ms |
| spin 20, then 50ms | 510ms | 2027ms |
| spin 50, then 50ms | **25ms** | 1956ms |
| spin 200, then 50ms | 22ms | 1923ms |

Shrinking the sleep barely helps because the retry is still a sample. Spinning captures the win: 50
attempts gets essentially all of it, 200 buys 3ms more while burning an order of magnitude more CPU
time.
`LOCK_SPIN_ATTEMPTS = 50` is therefore a measured boundary rather than a taste, and it is commented
with these numbers in `src/state-store.ts`. D127 pins the boundary itself: 61 opens must produce
exactly 10 sleeps, so neither "never spin" nor "never sleep" survives.

The spin also forced two test doubles to change. `D117` and `D123` injected a clock that only advanced
when `sleep()` was called; under a spinning implementation the deadline could never arrive, so a bug
would hang the file instead of failing the assertion. Both now advance the clock on each attempt. A
mutation that hangs the suite proves nothing — it just stalls the run.

### What these four cost, and why it is a gate lesson

All four defects sat behind a **red baseline with no message**. The matrix ran its gates with
`stdio: 'ignore'`, so a failure surfaced as `BASELINE_NOT_GREEN for "K mark a module deferred":
[0,0,0,0,0,1]` — a position, not a cause. Three lessons went into the code:

1. **A gate that fails silently is not evidence.** Every gate now pipes its output; failures are
   copied to `.dsh-tmp/gate-attack-logs/` before the throwaway tree is deleted, and
   `verify-tests.mjs` extracts the failing `not ok` lines plus their YAML diagnostics even in
   `--quiet` mode. Two hours were spent here mostly because the failure had no reason attached.
2. **A fallback return inside a `catch` is the most dangerous line in the file.** `catch { return
   true }` converted "I could not read this" into "this is definitely stale". Six characters caused
   lost data. When a catch must return something, the safe direction is the one that waits.
3. **"I stressed it 40 times and it passed" does not refute a race.** A narrow window under
   full-suite load is still a window. The way to prove it is deterministic injection — an `fsShim`
   that throws `EPERM` or `ENOENT` on command — which pins each branch separately and runs in
   milliseconds every time.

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

`pnpm verify:gates` runs 18 attacks × 6 gates on throwaway copies (`GATE_SELFTEST_OK attacks=18
gates=6`). It is wired into `pnpm check`, sized by `--jobs` / `GATE_SELFTEST_JOBS` (default 4). Gates
run serially inside one copy — `build-test-shadow` and `verify-tests` both write `.v2-test/`, and
`promote-lib` rewrites `lib/`, so concurrent gates in one tree would make the matrix flaky, and a
flaky matrix proves nothing. Parallelism is across copies only, where the trees do not overlap.

Attacks A–M cover rounds 3–4. N–P are round 5's three: rewrite-body-keep-names, lower-the-floor, and
redirect-the-shims. Q–R are round 6's two: forge `manifest.out` into a legal wave directory and
hollow the shipped `lib`, and drop a module from the manifest so its redirected shim is never
inspected. Both are caught by `verify-tests`, which now derives what it expects from the environment
and the shipped directory rather than from the generator that the attack rewrites. Each case also
proves its own baseline is green first — otherwise a copy broken for an unrelated reason would
"pass" by going red, which is the exact self-deception this matrix exists to catch.

The matrix is not flaky. Every time it went red intermittently it was reporting a real lock defect —
the EPERM contention, the reclaimed live lock, the `gone` unlink, and then the starvation those
correctness fixes exposed. Those are now fixed and pinned by D122–D129: the four verdicts, the
identity check, the spin budget, and a deadline on each of the two branches that never sleep. A copy
that fails its baseline is a real failure of the tree, and the retained gate log names the failing
test and its assertion, which is what made the difference between two hours of guessing and one
afternoon of fixing.
