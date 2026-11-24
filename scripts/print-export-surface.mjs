// Regenerate scripts/approved-exports.mjs from the CURRENT built lib/ output.
//
// This is a deliberate, reviewable act: the generated file is committed, so any change to the
// approved export surface shows up as a diff. Run it only when a module's public API legitimately
// changes, and commit the result together with the code change that caused it.
//
// Usage: node scripts/print-export-surface.mjs [--write]
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '..')
const MAP = JSON.parse(readFileSync(resolve(ROOT, 'docs/MIGRATION-MAP.json'), 'utf8'))

const runtimeNames = MAP.entries
  .filter((e) => e && typeof e.to === 'string' && !e.to.includes('*'))
  .map((e) => e.to.replace(/^src\//, '').replace(/\.tsx?$/, ''))

const surface = {}
for (const name of runtimeNames) {
  const mod = await import(pathToFileURL(resolve(ROOT, 'lib', `${name}.js`)).href)
  surface[name] = Object.keys(mod).sort()
}

const header = `// The approved export surface — the second anchor that a writable file cannot move.
//
// ATTACK W (review round 3) emptied a module body in place: same path, same count, same status.
// The name list in \`approved-modules.mjs\` cannot see that, because the module is still there and
// still called \`cloud-refresh\`. This table pins WHAT each approved module must export, so
// hollowing one out is a mismatch rather than a silent success.
//
// ATTACK M2 (swap a module for an equal-count filler) and ATTACK Y (delete the feature and lower
// the high-water mark) both change this table's answer too: a filler exports different names, and
// a deleted module exports nothing at all.
//
// Regenerating this table is a source change and therefore a reviewable diff. That friction is
// deliberate: it is the only thing standing between "the gates are green" and "the gates mean
// something". Use \`node scripts/print-export-surface.mjs\` to print the current surface when a
// legitimate change needs it.
//
// \`Object.freeze\` is applied per array so a gate cannot mutate it in place.

/**
 * Exported binding names per approved runtime module, sorted. Generated from the built \`lib/\`
 * output at v0.7.0 and verified against it by \`scripts/verify-export-surface.mjs\`.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const APPROVED_EXPORT_SURFACE = Object.freeze({
`

const body = Object.keys(surface)
  .sort()
  .map((name) => `  ${JSON.stringify(name)}: Object.freeze([${surface[name].map((n) => JSON.stringify(n)).join(', ')}]),`)
  .join('\n')

const text = `${header}${body}\n})\n`

if (process.argv.includes('--write')) {
  writeFileSync(resolve(ROOT, 'scripts/approved-exports.mjs'), text)
  console.log(`EXPORT_SURFACE_WRITTEN modules=${runtimeNames.length} bytes=${Buffer.byteLength(text)}`)
} else {
  process.stdout.write(text)
}
