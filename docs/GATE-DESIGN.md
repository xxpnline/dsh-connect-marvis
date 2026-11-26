# Gate design — what the nine gates prove, and what they cannot

This document exists because review round 5 asked a question worth answering in writing: *the gates
keep getting bypassed, so what is the actual claim?* The honest answer has two halves — a precise
statement of what each gate anchors, and an explicit list of the paths that remain open no matter
what is added.

Nothing here is a promise that the gates are unbreakable. A gate that claims to be unbreakable in a
tree it can also be edited in is lying, and this project has already been burned four times by
gates that verified their own input.

## The nine gates

`pnpm check` runs, in order:

| # | Command | Anchors | Catches |
|---|---|---|---|
| 1 | `verify:migration-map` | module names in `scripts/approved-modules.mjs` vs `docs/MIGRATION-MAP.json` | deletion, renames, count juggling (ATTACK Y) |
| 2 | `build-test-shadow` | every map entry resolves to a file that exists | missing targets, deferred-after-cutover |
| 3 | `promote-lib` | the promoted tree has exactly one copy of each module | dual-class, stray subdirectories |
| 4 | `verify:coverage` | every approved module is reachable from a test | untested modules, stale exemptions |
| 5 | `verify:surface` | export names in `scripts/approved-exports.mjs` vs the built modules | removed exports, backdoors |
| 6 | `verify:tests` | **the bytes of every test file** (`scripts/approved-tests.mjs`) plus a real suite run | rewritten tests, filler inflation, hollowed bodies |
| 7 | `verify:env` | the **shape of the source**: every environment read must spell its name at the read site (no computed keys, no enumeration, no runtime-assembled names), the `process` surface is a closed ten-name whitelist, and eleven identifier forms that exist only to discover or disguise an environment are banned; plus a behavioural diff of all 39 modules with and without a test-runner environment **and** with and without `--test-*` argv | gating behaviour on `NODE_TEST_CONTEXT` & friends, computed `process.env[k]` lookups, environment enumeration, default-parameter aliases with runtime-assembled keys (round 6 B1, round 7 I9c, round 8 B1/B2) |
| 8 | `verify:fresh` | **the bytes of `lib/` against a fresh build of `src/`** — hashes the shipped tree, rebuilds, hashes again, and fails when the two disagree | a stale `lib/`: every gate above judges the bytes on disk, so a forgotten rebuild leaves seven greens over code that is not the code under review (round 8, reproducible-dimension finding) |
| 9 | `verify:struct` | **the line budget the plan wrote for `src/client/**` and `src/web-routes*.ts`** — 500 lines per file, one line over is red | a rule that existed only as prose: `grep -rn T-STRUCT` over the code matched nothing, so `web-routes.ts` shipped through nine review rounds at 629 lines while every gate stayed green (round 9, maintainability-dimension finding) |

Gate 6 was added in round 4 and reworked in round 5; it is the first one that executes behaviour. Gate 7
was added in round 6 after a two-file bypass made gate 6's green meaningless: see "The residual" below.
Gate 8 was added in round 8, when the reproducible dimension asked a question none of the other seven
could answer: every one of them reads `lib/` as given, and nothing compared those bytes to `src/`.
Gate 6 executes behaviour by running the suite. Gate 7 asks two different questions: does the source
shape permit a disguised environment read at all, and does the module behave differently when a test
runner is present. It used to ask a third question — what does the module read while it runs — and
round 8 proved that question cannot be answered by a probe the module itself can fool.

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

**A fully consistent rewrite is undetectable from inside the tree.** An actor willing to rewrite the
module bodies, rewrite the test bodies, regenerate the digests with
`node scripts/approved-tests.mjs --write`, lower both floor copies, and finally edit the gate
scripts themselves ends with a green `pnpm check` and no working capability. Every check that could
object lives in the same writable tree as the thing it checks. Pinning a digest of
`scripts/approved-tests.mjs` only moves the problem one file further out; the chain ends at **a
human reading the diff**.

Two things that used to be claimed here are not true, and the corrections matter more than the
original claim:

* **"the remaining bypasses are multi-file, digest-bearing and review-visible"** — false. Round 6
  showed a two-file, twelve-line change that adds
  `if (!process.env.NODE_TEST_CONTEXT) throw new Error('disabled')` to the top of a function body:
  no test edit, no digest churn, no gate-script edit, six gates green, and every export dead under
  plain `node`. That is why gate 7 exists (see below). A change being small and plausible is
  precisely what makes it survive review, so "it shows up in the diff" was never the guarantee it
  was written as.
* **"all five steps are needed"** — too strong, and in the wrong direction: it *underestimated* the
  defences. Round 6's `resid2` (one module rewritten to constant-true assertions, its seven function
  bodies thrown away, digests regenerated) was still caught by a cross-module test
  (`C-ADP20 a text-only response emits start/delta/end, usage, then finish`, 22 failures), and
  `resid3` (seven modules, 203 constant-true assertions, 32 thrown bodies, digests regenerated, both
  floors lowered to 1435) was caught by a wiring test (`U57 apply releases all six registrations
  through ctx.entry`, `tests/index.test.mjs:53`). Steps 1–4 without step 5 are *not* invisible:
  behaviour that other modules depend on is exercised by tests the rewriter did not think about.

So the design goal is the only achievable one:

> **No silent bypass.** Every path to a green gate with dead behaviour must leave a diff that
> contains digest changes, changes to the gate scripts, or changes to files the gate anchors. The
> chain ends with a human reading that diff; the gates exist to make the diff small enough to read.

`git log` on `scripts/approved-tests.mjs` and `scripts/verify-*.mjs` is therefore the thing to read
during review: an entry there means the tests or the rules changed, and the reviewer's job is to
confirm the change was an improvement rather than an accommodation.

**The end of the chain is the gate's own source file.** `verify-tests.mjs` cannot prove it was not
replaced by a two-line `TEST_GATE_OK`. Running it alone is therefore a self-report; only
`pnpm verify:gates` gives it meaning, because the matrix copies the tree, applies attacks to the
copy, and expects *specific* gates to object. Replacing the gate script makes the matrix report
`SLIPPED`/`PARTIAL` for every attack that the replaced gate was supposed to catch — which is how a
silenced gate becomes visible. That is also why `verify:gates` is part of `pnpm check`.

## Six real defects the gate work exposed

None of these was found by reading the code. All six were found because the matrix went red for a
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
| `stale` | stat succeeded, the mtime is older than `staleMs`, **and** a second stat confirms the same file, **and** the holder pid is provably gone | unlink and retry immediately |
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

### 5. A stale mtime was treated as a death certificate

The four states above made the lock mutually exclusive in every case where the holder had *stopped*.
They did not cover the case where the holder is merely *slow*. A critical section can legitimately
outlive `staleMs`: an `fsync` on a busy Windows volume, a 200 KB usage file being rewritten, a
process the scheduler pauses. Judging such a lock by mtime alone reclaims it, hands the section to
a second writer, and the two of them read the same file and write it back — the lost update is back,
now through a legitimate long section instead of a crash.

It surfaced as `U165 concurrent recordTurnUsage calls serialize under one lock` failing `18 !== 20`
with **zero errors thrown**, and the second shape of the same failure was `MARVIS_STATE_LOCK_TIMEOUT`
after 84 s. An instrumented mirror of `updateState` recorded `max_concurrent_inside = 2` with a
single section lasting **35.4 s** against a `staleMs` of 30 s. Two writers inside at once is the
definition of the failure; the 35 s section is *why*.

A stale mtime is evidence that time passed, not evidence that the writer died. The pid the holder
writes into its own lock is the evidence mtime cannot supply: `process.kill(pid, 0)` answers
"alive" (`false`), "provably gone" (`ESRCH` → `true`), or "cannot tell" (anything else →
`undefined`, which is treated as alive because reclaiming on a guess is what caused every one of
these defects). D131 pins it: a lock with an mtime 10 minutes old and a live pid must time out,
never be unlinked.

### 6. Releasing a lock deleted whichever lock happened to be at that path

The release path was `unlink(lockPath)`. That deletes whatever is at the path *now*, which is not
necessarily the file this acquisition created. Sequence: A holds the lock and runs long past
`staleMs`; B judges it abandoned, replaces it, and enters; A finishes and unlinks — B's lock — so C
opens successfully and enters alongside B. The proof is four lines: hold the lock, replace the file
from inside the callback, and observe that the replacement is gone on return. Before the fix it
printed `b_lock_still_present=false` and `PROVEN: A finished and unlinked B's live lock, so C enters
while B is still inside`.

The fix is identity, not timing: each acquisition writes a random `token` into its lock file and, on
release, reads the file back and unlinks only if the token is still its own. D132 pins it with an
`fsShim` whose file changes owner between acquisition and release: the release path reads the file,
sees `someone-else`, and leaves it alone.

### What these six cost, and why it is a gate lesson

All six defects sat behind a **red baseline with no message**, or behind a green one that was
measuring the wrong thing. The matrix ran its gates with
`stdio: 'ignore'`, so a failure surfaced as `BASELINE_NOT_GREEN for "K mark a module deferred":
[0,0,0,0,0,1]` — a position, not a cause. Five lessons went into the code:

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
4. **A field written for diagnostics can become load-bearing.** The lock file carried `pid` "for
   diagnostics only" for many rounds. It turned out to be the only evidence that distinguishes a
   crashed holder from a slow one, and the only way to tell your own lock from a stranger's.
   Writing a field you never read is not harmless: it invites the false confidence that the state
   has been checked.
5. **"It is written atomically" says nothing about who may delete it.** `writeState` was careful —
   temp file, `fsync`, `rename` — and the lock around it was not. Correctness at one layer does
   not survive a `unlink` that names a path instead of an owner.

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

`pnpm verify:gates` runs 28 attacks × 9 gates on throwaway copies (`GATE_SELFTEST_OK attacks=28
gates=9`). It is wired into `pnpm check`, sized by `--jobs` / `GATE_SELFTEST_JOBS` (**default 2**,
which is where the throughput curve flattens: on this 16-core box one copy of the suite takes 175 s,
two copies 235 s each, four copies 463 s each — so four copies buy nothing over two and make every
copy twice as slow). Each gate has 900 s before the matrix gives up on it, which is more than twice
the worst measured copy; a smaller number kills green copies and reports the kill as a failure.
Those two numbers are measurements from this machine, not constants of the design — re-measure
before changing the hardware, or the matrix will lie in the shape of "capacity".

Gates run serially inside one copy — `build-test-shadow` and `verify-tests` both write `.v2-test/`,
and `promote-lib` rewrites `lib/`, so concurrent gates in one tree would make the matrix flaky, and
a flaky matrix proves nothing. Parallelism is across copies only, where the trees do not overlap.

Attacks A–M cover rounds 3–4. N–P are round 5's three: rewrite-body-keep-names, lower-the-floor, and
redirect-the-shims. Q–R are round 6's two: forge `manifest.out` into a legal wave directory and
hollow the shipped `lib`, and drop a module from the manifest so its redirected shim is never
inspected. S is the `MARVIS_WAVE` lever: aim the gate at a healthy twin copy through a legal wave
name while the shipped tree is hollow. T and U are gate 7's round-6 shapes: gate the product on the
literal `NODE_TEST_CONTEXT`, and enumerate the environment without ever naming it. V, W and X are
gate 7's round-7 shapes, and each one defeats a different layer: V is a default-parameter alias with
a runtime-assembled key (only the shape check sees it), W puts the same guard in a class method (the
shape check sees the method body regardless of reachability), and X keys on `process.execArgv`
(only the argv sweep sees it). These three were originally written against the round-7 Proxy census; the
census was removed in round 8 and the same three attacks now pin the shape check, which is the point —
an attack outlives the mechanism that first caught it.

Each case proves its own baseline is green first — otherwise a copy broken for an unrelated reason
would "pass" by going red, which is the exact self-deception this matrix exists to catch. A gate that
exceeds its own timeout is reported as `GATE_TIMEOUT` with the elapsed time, never as a plain
failure: round 6 first shipped a matrix whose eight-way parallel run killed every copy at its then-180 s
limit and reported identical "baseline not green" lines with **empty logs**. A timeout is not a
result, and a matrix that reports one is not reporting anything.

**"The matrix is not flaky" was written too early.** It was true of the four lock defects, which were
real. It was not true of the tests' relationship to *time*: S01, A09, A10, A12, R104, R106, T309 and
D114 all asserted things like `benchedUntil > Date.now()` or `order === ['first','second']` while
inheriting a five-second lock deadline. Those assertions silently measure **how fast the machine is**
rather than what the product does, and they only fail when the box is busy — which is exactly when a
matrix is running. They are fixed by bracketing (sample the clock before *and* after, assert the value
falls between) and by passing an explicit deadline to tests that only care about ordering. The default
five-second deadline is now pinned by D130 instead of being an accidental property of nine tests.

## Why gate 7 is three checks, not one

Round 6's bypass had two shapes, neither visible to the other's checker:

* **Named** — `process.env.NODE_TEST_CONTEXT` written literally. A source scan for token names sees
  it (`src/` and `lib/` both, because the attack that matters edits the source and rebuilds).
* **Computed** — `const e = process.env; e[k]`, or a name assembled at runtime. No token appears in
  the text, so a name scan cannot see it.
* **Enumerated** — the attacker never names or indexes anything:
  `Object.keys(process.env).some((k) => k.startsWith('NODE_') && k.endsWith('_CONTEXT'))`. No name,
  no bracket lookup, nothing to grep for. **Only running the module twice — once plain, once with a
  test-runner environment — shows the difference**, because the behaviour is identical in both
  worlds except under one specific environment.

So the gate is a static allow-list **and** a behavioural diff. Either alone has a hole: the
allow-list is blind to enumeration, and the diff is blind to an environment read whose branches
happen to agree for the arguments the probe uses.

### Round 7 found a third shape, and neither check saw it

Review round 7 added six lines to `src/cloud-client.ts` and the whole gate went green:

```ts
function inTestRunner(env: Record<string, string | undefined> = process.env): boolean {
  const key = ['NODE', 'TEST', 'CONTEXT'].join('_')
  return Boolean(env[key])
}
// inside parseSseLine:
if (!inTestRunner()) throw new Error('stream disabled')
```

Every layer missed it for a different reason, and each reason is worth naming:

* The **name scan** needs `process.env.` followed by an identifier. Here the only occurrence is the
  default parameter `env = process.env`; the key is never written next to it.
* The **computed-key scan** looks for a bracket on `process.env`. Here the bracket is on `env`.
* The **token list** matches whole names. The name is assembled from three strings at runtime.
* The **behavioural diff** called each export with no arguments, and `parseSseLine()` with no
  arguments throws the same `TypeError` in both worlds — identical records, no difference.

The scan had looked at the right file and the diff had run the right function. Both were asking a
question the bypass was shaped to answer correctly. A default parameter is not an exotic construct:
`= process.env` appears 29 times in `src/`, so this was not a clever attack, it was the obvious next
one.

### The source-shape layer (round 9: the probe was abandoned, not patched)

Round 8 ended with nine attack trees, all green under the seven gates. Two of them did not attack the
product at all: they attacked the **measuring instrument**.

* `util.types.isProxy(process.env)` lets a module detect the census and behave normally.
* `process.report.getReport().environmentVariables` is a second, independent view of the environment.
* `Object.getOwnPropertyDescriptor(process.env, key)` and `Object.hasOwn(process.env, key)` read the
  environment without going through `get`/`has`/`ownKeys`.
* `Error.prepareStackTrace` is a writable global: a module can make every one of its own frames look
  like `node:internal/…`, and the attribution step then files every read it makes as platform noise.

Each is a one-line change in a module the census imports. There is no version of "install a proxy and
watch" that survives a subject which runs first and can change the rules. So round 9 stopped trying to
observe and started checking the **shape** of the code instead:

* every environment read spells its name literally at the read site — `process.env.DSH_HOME`, or
  `env.MARVIS_STATE_DIR` through an alias the gate resolves itself;
* `process` is a closed whitelist of ten members (`env`, `argv`, `argv0`, `exitCode`, `kill`, `pid`,
  `platform`, `stdin`, `stdout`, `stderr`);
* eleven forms that exist only to discover or disguise an environment — `process.report`,
  `process.execArgv`, `util.types`, `isProxy`, `prepareStackTrace`, `stackTraceLimit`,
  `Reflect.ownKeys`, `Reflect.getOwnPropertyDescriptor`, `Object.hasOwn`, `node:test`,
  `worker_threads` — are banned outright;
* and the shapes the AST layer reads are cross-checked against the behavioural diff, which still runs
  the 39 modules with and without a test-runner environment and with and without `--test-*` argv.

This works for this codebase because the codebase already complies. Measured with the TypeScript
parser, all 44 `process.env` reads in `src/` are literal, and the dangerous-primitive baseline is
zero for every banned identifier. The count is whatever the AST pass prints on the current tree
(`ENV_GATE ... process_members=... env_aliases=...`); this paragraph used to carry a hand-tallied
breakdown that summed to 41 while the parser found 44, which is the same defect the gate exists to
find, one level up. The rule describes the code that is
already there; it does not ask the product to change. If a future feature genuinely needs one of the
banned forms, the allowlist is a reviewable file (`scripts/approved-env-reads.mjs`) and the argument
has to be written down next to the name — which is the point.

The honest limit is different from the one it replaces, and narrower: this gate proves the name is
**spelled out**, not that it is a sound name, and it says nothing about what the code does with the
value once it has it. A module can still read `DSH_HOME` and misuse it; no static rule fixes that. What
the gate does guarantee is that there is no way to assemble a test-runner name at runtime and no way to
ask for the environment through a side door — and unlike a proxy, a source rule cannot be detected by
the code it inspects.

The behavioural diff and its isolation survive unchanged: both passes run with `DSH_HOME` and
`MARVIS_STATE_DIR` pointed into a temp dir and the gateway port set to 9. Round 6's first version did
not, and one export (`pool.writePolicy`) wrote the user's real `~/.dsh/marvis/pool-policy.json` during
the probe — eight matrix copies racing on that file produced a *false* difference report that looked
exactly like a product dependency on the test runner. **A probe that measures by writing to the thing
it measures is measuring itself.**
