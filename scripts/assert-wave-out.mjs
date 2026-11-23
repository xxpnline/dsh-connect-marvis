#!/usr/bin/env node
// B0 wave guard (V1-EXEC-MECHANICS.md §1.2 / §1.4, amended by V1-HYBRID-BUILD.md).
// Runs first in `build:wave`: refuses any outDir that is not the per-wave
// .v2-out/<wave>, and in particular refuses lib/ before cutover.
import { resolve } from 'node:path'

const WAVES = ['b0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'v2', 'v3', 'cutover']

const wave = process.env.MARVIS_WAVE
const out = process.env.MARVIS_BUILD_OUT

if (!wave || !WAVES.includes(wave)) {
  console.error('BUILD_OUT_REQUIRED')
  process.exit(1)
}
if (!out) {
  console.error('BUILD_OUT_REQUIRED')
  process.exit(1)
}

const root = process.cwd()
const expected = resolve(root, `.v2-out/${wave}`)
const resolved = resolve(root, out)
const lib = resolve(root, 'lib')

// lib/ is forbidden for every B0..V3 wave (all WAVES listed here are pre-promotion).
if (resolved === lib) {
  console.error('REFUSE_LIB_BEFORE_CUTOVER')
  process.exit(1)
}
if (resolved !== expected) {
  console.error('BUILD_OUT_REQUIRED')
  process.exit(1)
}

console.log(`BUILD_OUT ${out}`)
