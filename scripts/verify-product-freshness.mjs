#!/usr/bin/env node
/**
 * Product freshness gate — non-destructive.
 *
 * `lib/` is committed build output: it is what ships and what every other gate consumes.
 * The previous version of this script hashed `lib/`, ran the real build **into `lib/`**, then
 * hashed again. That answered "does the build succeed" but destroyed the evidence it was
 * supposed to measure: the first run failed, rewrote `lib/`, and every later run was green.
 * A gate that repairs what it measures can only ever pass (audit-release F2).
 *
 * This version compiles into a temporary directory and **never writes `lib/`**, so running it
 * twice in a row produces the same verdict. It is also what `prepack` calls, which is the only
 * thing standing between "I forgot to build" and "the published tarball contains yesterday's
 * code" (audit-release F1).
 *
 *   node scripts/verify-product-freshness.mjs [--quiet]
 *
 * Scope: `lib/*.js` and `lib/*.d.ts`. Type declarations are compared after normalising the one
 * known instability (`"zh-CN" | "en"` union order — measured flipping between identical builds),
 * so a stale `.d.ts` is still caught without failing at random on a correct tree.
 *
 * What it does not prove: that the emitted bytes are *correct*. It proves `lib/` corresponds to
 * `src/`.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripComments } from './strip-client-comments.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const quiet = process.argv.includes('--quiet')
const LIB = join(ROOT, 'lib')

/**
 * Apply the same post-processing the real build applies, so this gate compares the product to
 * a product instead of to a half-built artefact.
 *
 * `npm run build` strips comments from `client.js` after tsdown (they are 14.6% of the bytes
 * served to the browser). The freshness gate compiles to a scratch dir and compares bytes, so
 * without this step it reported `client.js` as stale on every correct build — a false RED that
 * would train people to ignore the gate.
 */
function postProcess(file, text) {
  if (file === 'client.js') return stripComments(text).code
  return text
}

/** The one emitted text that is not stable across identical builds; compared order-insensitively. */
function normalise(file, text) {
  if (!file.endsWith('.d.ts')) return text
  return text.replace(/"[a-zA-Z-]+"\s*\|\s*"[a-zA-Z-]+"/g, (match) => {
    const parts = match.split('|').map((part) => part.trim())
    parts.sort()
    return parts.join(' | ')
  })
}

function productOf(dir) {
  const out = new Map()
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.js') && !name.endsWith('.d.ts')) continue
    const raw = postProcess(name, readFileSync(join(dir, name), 'utf8'))
    out.set(name, createHash('sha256').update(normalise(name, raw)).digest('hex'))
  }
  return out
}

const before = productOf(LIB)
if (before.size === 0) {
  console.log('FRESH_GATE_FAIL lib/ has no build output')
  process.exit(1)
}

const scratch = mkdtempSync(join(tmpdir(), 'marvis-fresh-'))
let failed = false
try {
  // Compile fresh, into scratch, WITHOUT touching lib/. `tsdown` is invoked directly so the
  // out dir comes from MARVIS_BUILD_OUT and the entry-artifact check (which reads lib/) is not
  // involved: this gate is about correspondence, not about regenerating the product.
  execFileSync(process.execPath, [join(ROOT, 'node_modules', 'tsdown', 'dist', 'run.mjs')], {
    cwd: ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
    env: { ...process.env, CI: '1', MARVIS_BUILD_OUT: scratch },
  })
} catch (error) {
  console.log(`FRESH_GATE_FAIL the build failed, so freshness cannot be judged: ${error?.message ?? error}`)
  rmSync(scratch, { recursive: true, force: true })
  process.exit(1)
}

try {
  const after = productOf(scratch)
  const changed = []
  for (const [name, hash] of before) {
    const fresh = after.get(name)
    if (fresh === undefined) changed.push(`${name} (vanished)`)
    else if (fresh !== hash) changed.push(name)
  }
  for (const name of after.keys()) {
    if (!before.has(name)) changed.push(`${name} (new)`)
  }

  if (changed.length > 0) {
    console.log(
      `FRESH_GATE_FAIL lib/ does not match a fresh build of src/ (${changed.length} file(s)): ${changed
        .slice(0, 6)
        .join(', ')}${changed.length > 6 ? ', …' : ''}`,
    )
    console.log('lib/ was NOT modified: run `pnpm build` and commit the result before packaging')
    failed = true
  } else if (!quiet) {
    console.log(`FRESH_GATE lib matches a fresh build of src (${after.size} files)`)
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

if (!failed) console.log('FRESH_GATE_OK')
process.exit(failed ? 1 : 0)
