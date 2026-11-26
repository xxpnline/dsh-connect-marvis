// T-STRUCT: the plan caps a single file in `src/client/**` and `src/web-routes*.ts` at 500 lines.
//
// This gate exists because the cap was written in the plan and never implemented: `grep -rn
// T-STRUCT` over the code returned nothing, so a 629-line `web-routes.ts` shipped through nine
// review rounds with every gate green. A rule that nothing checks is a wish.
//
// Scope note, stated plainly rather than hidden: the plan names these two groups, so they are
// what this gate judges. Other files exceed 500 lines today (`bin.ts`, `cloud-adapter.ts`,
// `adapter.ts`, `usage.ts`). That is recorded in the test report as a known limit, not fixed by
// quietly widening the scope, and not excused by narrowing it either.
//
// Usage: node scripts/verify-structure.mjs [--quiet]
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const LIMIT = 500

/** Directories and file patterns the plan names. */
const SCOPES = [
  { dir: 'src/client', match: /\.(ts|tsx)$/ },
  { dir: 'src', match: /^web-routes[^/\\]*\.ts$/ },
]

function walk(dir, match) {
  const out = []
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(abs, match))
    else if (match.test(entry.name)) out.push(abs)
  }
  return out
}

const files = []
for (const scope of SCOPES) {
  const abs = resolve(ROOT, scope.dir)
  for (const file of walk(abs, scope.match)) files.push(file)
}
files.sort()

function lineCount(file) {
  const text = readFileSync(file, 'utf8')
  if (text === '') return 0
  // `wc -l` counts newline characters; a final line without one still counts as a line here,
  // which can only make the gate stricter, never looser.
  const newlines = (text.match(/\n/g) || []).length
  return text.endsWith('\n') ? newlines : newlines + 1
}

const measured = files.map((file) => ({ file, rel: relative(ROOT, file).replace(/\\/g, '/'), lines: lineCount(file) }))
const worst = measured.reduce((max, item) => (item.lines > max.lines ? item : max), { rel: '-', lines: 0 })
const over = measured.filter((item) => item.lines > LIMIT)

const quiet = process.argv.includes('--quiet')
if (!quiet) {
  for (const item of measured.slice().sort((a, b) => b.lines - a.lines).slice(0, 5)) {
    console.log(`STRUCT_SIZE ${item.rel} ${item.lines}`)
  }
}

if (over.length > 0) {
  for (const item of over) console.error(`STRUCT_GATE_FAIL ${item.rel} has ${item.lines} lines (limit ${LIMIT})`)
  process.exit(1)
}

console.log(`STRUCT_GATE files=${measured.length} max=${worst.lines} limit=${LIMIT}`)
console.log('STRUCT_GATE_OK')
