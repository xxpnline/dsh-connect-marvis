#!/usr/bin/env node
// Cutover promotion (§5.4). The ONLY script allowed to write lib/.
// B0: written but NOT run. Guards: all entries ported + runtimeTotal===31;
// MARVIS_PROMOTE_CONFIRM=1 required to actually copy (otherwise dry-run).
import { readFileSync, existsSync } from 'node:fs'
import { copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = process.cwd()
const MAP_PATH = join(ROOT, 'docs', 'MIGRATION-MAP.json')
const SRC = resolve(ROOT, process.argv[2] === '--from' ? process.argv[3] : '.v2-out/cutover')
const DEST = join(ROOT, 'lib')

const map = JSON.parse(readFileSync(MAP_PATH, 'utf8'))
if (map.runtimeTotal !== 31) {
  console.error('REFUSE_PROMOTE_PARTIAL')
  process.exit(1)
}
const allPorted = map.entries.every((e) => e.status === 'ported')
if (!allPorted) {
  console.error('REFUSE_PROMOTE_PARTIAL')
  process.exit(1)
}

// Resolve the 31 target file names from the migration map's `from` field.
const names = map.entries.map((e) => {
  const from = e.from.split('/').pop()
  return /^[^*]+\.js$/.test(from) ? from : `${from.replace(/\.js$/, '')}.js`
})
if (names.length !== 31 || new Set(names).size !== 31) {
  console.error('REFUSE_PROMOTE_PARTIAL')
  process.exit(1)
}

const missing = names.filter((n) => !existsSync(join(SRC, n)))
if (missing.length) {
  console.error(`PROMOTE_SRC_INCOMPLETE ${missing.join(',')}`)
  process.exit(1)
}

console.log('PROMOTE_PLAN')
for (const n of names) console.log(`  ${n}`)
console.log(`PROMOTE_FILES ${names.length}/31`)

if (process.env.MARVIS_PROMOTE_CONFIRM !== '1') {
  console.log('PROMOTE_DRY_RUN')
  process.exit(0)
}

for (const n of names) copyFileSync(join(SRC, n), join(DEST, n))
const after = names.filter((n) => existsSync(join(DEST, n)))
if (after.length !== 31) {
  console.error(`REFUSE_PROMOTE_PARTIAL after=${after.length}/31`)
  process.exit(1)
}
console.log(`LIB_PROMOTED ${after.length}/31`)
