#!/usr/bin/env node
/**
 * Product freshness gate.
 *
 * `lib/` is committed build output: it is what ships, and it is what every other gate consumes.
 * Until now nothing checked that it still corresponds to `src/`: `promote-lib.mjs` compares the
 * *set* of module names, and every gate runs against the `lib/` that happens to be on disk. So a
 * change to `src/` that is never rebuilt leaves a tree where all seven gates are green and the
 * shipped bytes are old. Review round 8 found this; this gate closes it.
 *
 *   node scripts/verify-product-freshness.mjs [--quiet]
 *
 * Method: hash the current `lib/*.js` (the committed product), run the same build the release uses,
 * hash again, compare. `pnpm check` runs this gate **before** any other build for the same
 * reason: a check that starts by repairing what it measures can only ever pass.
 * A mismatch means `lib/` was stale relative to `src/` at the moment this gate ran. The build has
 * already replaced it by then, so the tree is repaired on the way out — the gate fails the run so
 * the staleness cannot pass unnoticed, and the next run is clean because the bytes now match.
 *
 * What it does not prove: that the emitted bytes are *correct*, or that `src/` was not edited
 * after the build in a way that changes nothing. It proves the two trees correspond.
 *
 * Why `lib/*.d.ts` is deliberately out of scope: measured over five builds from one unchanged
 * `src/`, `lib/*.js` produced one hash set while `lib/*.d.ts` produced two — `lib/index.d.ts`
 * flips the emitted union order of the locale type (`"zh-CN" | "en"` vs `"en" | "zh-CN"`).
 * Hashing it would fail a correct tree at random. The .d.ts risk it was meant to cover (build
 * residue carrying constants) is handled by the secret scanner, which scans `lib/` including
 * type declarations.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const quiet = process.argv.includes('--quiet')
const LIB = join(ROOT, 'lib')

function hashesOfLib() {
  const out = new Map()
  for (const name of readdirSync(LIB)) {
    if (!name.endsWith('.js')) continue
    out.set(name, createHash('sha256').update(readFileSync(join(LIB, name))).digest('hex'))
  }
  return out
}

function build() {
  execFileSync('pnpm', ['build'], {
    cwd: ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
    shell: true,
    env: { ...process.env, CI: '1' },
  })
}

const before = hashesOfLib()
if (before.size === 0) {
  console.log('FRESH_GATE_FAIL lib/ has no .js files')
  process.exit(1)
}

try {
  build()
} catch (error) {
  console.log(`FRESH_GATE_FAIL the build failed, so freshness cannot be judged: ${error?.message ?? error}`)
  process.exit(1)
}

const after = hashesOfLib()
const changed = []
// Compare what was already there: a committed file must come out of a build byte-identical.
for (const [name, hash] of before) {
  const fresh = after.get(name)
  if (fresh === undefined) changed.push(`${name} (vanished)`)
  else if (fresh !== hash) changed.push(name)
}
// A file that appeared is staleness: src grew a module and the committed lib/ lags behind.
for (const name of after.keys()) {
  if (!before.has(name)) changed.push(`${name} (new)`)
}

if (changed.length > 0) {
  console.log(
    `FRESH_GATE_FAIL lib/ did not match a fresh build of src/ (${changed.length} file(s)): ${changed.slice(0, 6).join(', ')}${
      changed.length > 6 ? ', …' : ''
    }`,
  )
  console.log('the tree has been rebuilt, so a second run will pass — but this run must not')
  process.exit(1)
}

if (!quiet) console.log(`FRESH_GATE lib matches a fresh build of src (${after.size} modules)`)
console.log('FRESH_GATE_OK')
