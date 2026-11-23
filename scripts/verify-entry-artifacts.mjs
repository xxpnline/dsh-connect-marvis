#!/usr/bin/env node
// V0 build-artifact gate: 3 entries + 3 pilot modules + client wrapper + no static host imports.
// Client wrapper assertions use whitespace normalization (rolldown reorders banner/intro/footer).
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'

// Keep the default in sync with tsdown.config.ts so `pnpm verify:entries`
// passes standalone (V0 output lives in .v0-out, not the legacy lib/ tree).
const OUT = resolve(process.env.MARVIS_BUILD_OUT || '.v0-out')
const norm = (s) => s.replace(/\s+/g, '')

const problems = []

for (const name of ['index.js', 'bin.js', 'client.js']) {
  const p = join(OUT, name)
  if (!existsSync(p)) { problems.push(`missing ${name}`); continue }
  if (readFileSync(p).byteLength <= 0) problems.push(`empty ${name}`)
}

// client wrapper (whitespace-normalized)
const clientPath = join(OUT, 'client.js')
if (existsSync(clientPath)) {
  const c = norm(readFileSync(clientPath, 'utf8'))
  const needles = [
    ['wrapper.load', 'window.__ModuleLoader__.load({id:"dsh-connect-marvis",factory:(require)=>{'],
    // rolldown may tree-shake the unused `var exports = module.exports;` binding; the
    // load-bearing contract is that `module.exports` is created and returned.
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

// static host imports in Node artifacts (ignore client.js)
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

// pilot modules
const pilots = ['errors.js', 'protocol.js', 'config.js']
let pilotCount = 0
for (const p of pilots) {
  if (existsSync(join(OUT, p))) pilotCount++
  else problems.push(`missing pilot ${p}`)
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
