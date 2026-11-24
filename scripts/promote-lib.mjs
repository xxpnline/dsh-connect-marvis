#!/usr/bin/env node
// Cutover promotion (V1-EXEC-MECHANICS.md §5.4) — UPGRADED DRAFT.
// This file lives in $A only. It is NOT active in P; lead copies it into
// scripts/promote-lib.mjs AFTER reviewer-v3 signs V3.
//
// Differences vs the B0 script (f7d576ce...):
//   1. backs up the whole lib/ tree to a tar BEFORE touching anything
//   2. clears lib/ exactly once, then copies exactly the 31 mapped files
//   3. restores from the backup and exits non-zero on ANY failure mid-promotion
//   4. parses --expect <n> (and --backup <path>) instead of ignoring it
//   5. asserts the source dir contains exactly the mapped set (no stray lib/ subdir)
//   6. dry-run remains the default; MARVIS_PROMOTE_CONFIRM=1 enables the write
import { readFileSync, existsSync, mkdirSync, rmSync, copyFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve, dirname } from 'node:path'
import { HISTORICAL_FLOOR, mapFloorProblems } from './map-floor.mjs'

const ROOT = process.cwd()
const MAP_PATH = join(ROOT, 'docs', 'MIGRATION-MAP.json')
const LIB = join(ROOT, 'lib')

// ---- argument parsing (order-independent) --------------------------------
let from = '.v2-out/cutover'
let expect = null // defaults to the migration map's runtimeTotal (see below)
let backup = process.env.MARVIS_BACKUP_TAR || resolve(ROOT, '..', 'lib-v051-before-cutover.tar')
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--from') from = argv[++i]
  else if (a === '--expect') expect = Number(argv[++i])
  else if (a === '--backup') backup = argv[++i]
  else { console.error(`UNKNOWN_ARG ${a}`); process.exit(1) }
}
const SRC = resolve(ROOT, from)
const backupAbs = resolve(backup)

// NOTE: the `expect` guard must run AFTER the map is read, because the default value comes
// from `map.runtimeTotal`. Validating first made the documented default invocation fail with
// INVALID_EXPECT (caught by GATE0-CLOUD-REVIEW R6).

// ---- map guards -----------------------------------------------------------
const map = JSON.parse(readFileSync(MAP_PATH, 'utf8'))
// The shared floor checks run here too: promotion is the one step that overwrites the real
// lib/, so it must refuse an unsigned map or a map whose entries no longer match src/.
// (Gate0 R2 attack H slipped through because this call was imported but never made.)
const floorProblems = mapFloorProblems(map, { root: ROOT })
if (floorProblems.length > 0) {
  console.error(`REFUSE_PROMOTE_PARTIAL ${floorProblems.join('; ')}`)
  process.exit(1)
}
if (expect === null) expect = map.runtimeTotal
if (!Number.isSafeInteger(expect) || expect < HISTORICAL_FLOOR) {
  console.error(`REFUSE_PROMOTE_PARTIAL invalid expect=${expect}`)
  process.exit(1)
}
if (map.runtimeTotal !== expect || !Array.isArray(map.entries) || map.entries.length !== expect) {
  console.error(`REFUSE_PROMOTE_PARTIAL runtimeTotal=${map.runtimeTotal} entries=${map.entries?.length} expect=${expect}`)
  process.exit(1)
}
if (!map.entries.every((e) => e.status === 'ported')) {
  console.error('REFUSE_PROMOTE_PARTIAL not all ported')
  process.exit(1)
}

const names = map.entries.map((e) => basenameFromFrom(e.from))
function basenameFromFrom(from) {
  const parts = String(from).split(/[\\/]/)
  const last = parts[parts.length - 1]
  // TS sources must map onto their emitted `.js` name: without stripping the extension the
  // cloud modules became `cloud-credentials.ts.js` and promotion failed (GATE0-CLOUD-REVIEW
  // R6). The client glob keeps its wildcard so the caller can special-case it.
  return last.replace(/\.tsx?$/, '.js')
}
if (names.length !== expect || new Set(names).size !== expect) {
  console.error(`REFUSE_PROMOTE_PARTIAL names=${names.length} unique=${new Set(names).size}`)
  process.exit(1)
}
if (!names.includes('client.js') || !names.includes('index.js') || !names.includes('bin.js')) {
  console.error('REFUSE_PROMOTE_PARTIAL missing required entry')
  process.exit(1)
}

// ---- source guards: exactly the mapped set, no stray lib/ subdir ----------
if (!existsSync(SRC) || !existsSync(LIB)) {
  console.error('PROMOTE_SRC_OR_DEST_MISSING')
  process.exit(1)
}
const srcJs = readdirSync(SRC, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.js')).map((d) => d.name)
const stray = srcJs.filter((n) => !names.includes(n))
const missing = names.filter((n) => !srcJs.includes(n))
if (missing.length || stray.length || readdirSync(SRC, { withFileTypes: true }).some((d) => d.isDirectory())) {
  console.error(`PROMOTE_SRC_INVALID missing=${missing.join(',')} stray=${stray.join(',')}`)
  process.exit(1)
}

console.log('PROMOTE_PLAN')
for (const n of names) console.log(`  ${n}`)
console.log(`PROMOTE_FILES ${names.length}/${expect}`)
console.log(`PROMOTE_BACKUP ${backupAbs}`)

if (process.env.MARVIS_PROMOTE_CONFIRM !== '1') {
  console.log('PROMOTE_DRY_RUN')
  process.exit(0)
}

// ---- real promotion: backup -> clear once -> copy -> verify ---------------
let backedUp = false
try {
  mkdirSync(dirname(backupAbs), { recursive: true })
  execFileSync('tar', ['-cf', backupAbs, '-C', ROOT, 'lib'], { stdio: 'pipe' })
  backedUp = true
  console.log(`LIB_BACKUP ${backupAbs}`)

  rmSync(LIB, { recursive: true, force: true })   // exactly one clear
  mkdirSync(LIB, { recursive: true })
  for (const n of names) copyFileSync(join(SRC, n), join(LIB, n))

  const after = readdirSync(LIB, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.js')).map((d) => d.name)
  if (after.length !== expect || names.some((n) => !after.includes(n))) {
    throw new Error(`PROMOTE_VERIFY_FAIL after=${after.length}/${expect}`)
  }
  console.log(`LIB_PROMOTED ${after.length}/${expect}`)
} catch (err) {
  if (backedUp) {
    try {
      rmSync(LIB, { recursive: true, force: true })
      execFileSync('tar', ['-xf', backupAbs, '-C', ROOT], { stdio: 'pipe' })
      console.error('LIB_RESTORED_FROM_BACKUP')
    } catch (restoreErr) {
      console.error(`LIB_RESTORE_FAILED ${restoreErr.message}`)
    }
  }
  console.error(`PROMOTE_FAILED ${err.message}`)
  process.exit(1)
}
