#!/usr/bin/env node
// Stage the still-pending runtime modules into the wave output dir.
//
// Why this exists (docs/V1-HYBRID-BUILD.md): a wave dir must hold exactly ONE
// copy of every runtime module. If pending modules were left in lib/ and only
// ported ones lived in the wave dir, `import './errors.js'` inside a pending
// file would resolve to lib/errors.js while the test resolved the ported
// .v2-out/errors.js — two class objects, `instanceof` silently false, and 14
// tests fail for reasons that have nothing to do with the port.
//
// Copying the pending sources verbatim keeps their own relative specifiers
// valid: `./x.js` now resolves inside the wave dir, so every import in the
// directory graph points at the same single file per module.
import { copyFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'

const map = JSON.parse(readFileSync(resolve(process.cwd(), 'docs/MIGRATION-MAP.json'), 'utf8'))
const out = process.env.MARVIS_BUILD_OUT
if (!out) {
  console.error('STAGE_LEGACY_FAIL MARVIS_BUILD_OUT is required')
  process.exit(1)
}

const outDir = resolve(process.cwd(), out)
if (!existsSync(outDir)) {
  console.error(`STAGE_LEGACY_FAIL out dir does not exist: ${out}`)
  process.exit(1)
}

const problems = []
let staged = 0
for (const entry of map.entries) {
  if (entry.to.includes('*')) continue // client is a browser entry, handled by the shadow
  if (entry.status === 'ported') continue // already compiled by tsdown
  const name = entry.to.split('/').pop().replace(/\.tsx?$/, '')
  const src = resolve(process.cwd(), entry.from)
  if (!existsSync(src)) {
    problems.push(`pending source missing: ${entry.from}`)
    continue
  }
  const dest = join(outDir, `${name}.js`)
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(src, dest)
  staged++
}

if (problems.length > 0) {
  for (const p of problems) console.error(`  - ${p}`)
  console.error(`STAGE_LEGACY_FAIL ${problems.length} problem(s)`)
  process.exit(1)
}

console.log(`STAGED_LEGACY ${staged}`)

// lib/bin.js does `require('../package.json').version`. At depth-2
// (.v2-out/<wave>/bin.js) that resolves to .v2-out/package.json, which must
// exist. Stage a minimal copy from the repo root so the wave layout mirrors
// lib/'s own directory depth and relative specifiers stay valid.
const waveParent = resolve(outDir, '..')
const pkgDest = join(waveParent, 'package.json')
const pkgSrc = resolve(process.cwd(), 'package.json')
if (existsSync(pkgSrc)) {
  copyFileSync(pkgSrc, pkgDest)
  console.log(`STAGED_PACKAGE_JSON ${pkgDest}`)
}
