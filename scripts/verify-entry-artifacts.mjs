#!/usr/bin/env node
// V0 build-artifact gate: 3 entries + 3 pilot modules + client wrapper + no static host imports.
// Client wrapper assertions use whitespace normalization (rolldown reorders banner/intro/footer).
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'

const args = process.argv.slice(2)
const WAVE_MODE = args.includes('--wave')
const norm = (s) => s.replace(/\s+/g, '')

// In --wave mode OUT comes from MARVIS_BUILD_OUT (already validated by
// assert-wave-out.mjs). Without --wave, post-cutover default target is real lib/.
const wave = WAVE_MODE ? (args[args.indexOf('--wave') + 1] ?? process.env.MARVIS_WAVE ?? '') : null
const OUT = resolve(process.env.MARVIS_BUILD_OUT || 'lib')
const problems = []

for (const name of ['index.js', 'bin.js', 'client.js']) {
  const p = join(OUT, name)
  if (!existsSync(p)) { problems.push(`missing ${name}`); continue }
  if (readFileSync(p).byteLength <= 0) problems.push(`empty ${name}`)
}

const clientPath = join(OUT, 'client.js')
if (existsSync(clientPath)) {
  const c = norm(readFileSync(clientPath, 'utf8'))
  const needles = [
    ['wrapper.load', 'window.__ModuleLoader__.load({id:"dsh-connect-marvis",factory:(require)=>{'],
    ['wrapper.intro', 'varmodule={exports:{}};'],
    ['wrapper.footer', 'returnmodule.exports;}});'],
    ['external.react', 'require("react")'],
    ['external.react-dom', 'require("react-dom")'],
  ]
  for (const [label, needle] of needles) {
    if (!c.includes(needle)) problems.push(`client missing ${label}`)
  }
  if (c.includes('process.env.NODE_ENV')) problems.push('client contains process.env.NODE_ENV (react-dom bundled?)')
}

const HOST_PREFIXES = ['@deepseek-ai/', 'cordis', '@earendil-works/']
const staticImport = /^\s*import\s[^;]*?\sfrom\s*['"]([^'"]+)['"]/gm
let scanned = 0
if (existsSync(OUT)) {
  for (const name of readdirSync(OUT)) {
    if (!name.endsWith('.js') || name === 'client.js') continue
    scanned++
    const src = readFileSync(join(OUT, name), 'utf8')
    let m
    while ((m = staticImport.exec(src)) !== null) {
      const spec = m[1]
      if (HOST_PREFIXES.some((p) => spec.startsWith(p))) problems.push(`static host import in ${name}: ${spec}`)
    }
  }
}

// pilot modules (V0 gate; also valid for wave mode where pilots are the base 3).
const pilots = ['errors.js', 'protocol.js', 'config.js']
let pilotCount = 0
for (const p of pilots) {
  if (existsSync(join(OUT, p))) pilotCount++
  else problems.push(`missing pilot ${p}`)
}

if (WAVE_MODE) {
  // Hybrid wave build (docs/V1-HYBRID-BUILD.md): every wave emits ALL 31 runtime
  // modules into one dir — ported from src/, pending from the frozen lib/.
  // Entry names therefore come from the migration map, not from a literal list.
  const map = JSON.parse(readFileSync(resolve(process.cwd(), 'docs/MIGRATION-MAP.json'), 'utf8'))
  const nodeNames = map.entries
    .filter((e) => !e.to.includes('*'))
    .map((e) => e.to.split('/').pop().replace(/\.tsx?$/, ''))

  const portedNames = map.entries
    .filter((e) => e.status === 'ported' && !e.to.includes('*'))
    .map((e) => e.to.split('/').pop().replace(/\.tsx?$/, ''))
  for (const name of portedNames) {
    if (!nodeNames.includes(name)) problems.push(`ported module absent from entry list: ${name}`)
  }

  let moduleCount = 0
  for (const name of nodeNames) {
    if (existsSync(join(OUT, `${name}.js`))) moduleCount++
    else problems.push(`missing wave module ${name}`)
  }
  const clientPresent = existsSync(clientPath)

  console.log(`WAVE ${wave} ENTRIES ${nodeNames.length}`)
  console.log(`NODE_MODULES_OK ${moduleCount}/${nodeNames.length}`)
  const runtimeTotal = nodeNames.length + (clientPresent ? 1 : 0)
  const expectedTotal = map.runtimeTotal
  if (runtimeTotal !== expectedTotal) problems.push(`runtime total ${runtimeTotal} != map ${expectedTotal}`)
  console.log(`RUNTIME_TOTAL ${runtimeTotal}/${expectedTotal}`)
}

console.log(`ENTRIES_OK ${['index.js', 'bin.js', 'client.js'].filter((n) => existsSync(join(OUT, n))).length}/3`)
console.log(`PILOT_MODULES ${pilotCount}/3`)
if (!problems.some((p) => p.startsWith('client '))) console.log('CLIENT_WRAPPER_OK')
if (!problems.some((p) => p.includes('static host import'))) console.log('NO_STATIC_HOST_IMPORTS')
console.log(`SCANNED_NODE_FILES ${scanned}`)

if (problems.length) {
  console.error('ARTIFACT_FAIL\n - ' + problems.join('\n - '))
  process.exit(1)
}
