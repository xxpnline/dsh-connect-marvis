#!/usr/bin/env node
// B0 shadow-target generator (V1-EXEC-MECHANICS.md §2.2 / §2.3).
// Reads docs/MIGRATION-MAP.json and generates <repo-root>/.v2-test/ for the current
// wave: manifest.json, one forwarding shim per runtime module, and a byte copy
// of the target client bundle. Generated files are NOT committed (.gitignore).
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { HISTORICAL_FLOOR, mapFloorProblems } from './map-floor.mjs'

const ROOT = process.cwd()
const MAP_PATH = join(ROOT, 'docs', 'MIGRATION-MAP.json')
const SHADOW = join(ROOT, '.v2-test')
const TARGETS = join(SHADOW, 'targets')
const VALID_WAVES = ['b0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'v2', 'v3', 'cutover', 'lib']
// V3 and cutover build the real client; earlier waves keep the legacy client.
// `lib` is the post-promotion wave (§5.4.4): targets ARE the real lib/ files.
const NEW_CLIENT_WAVES = new Set(['v3', 'cutover', 'lib'])

function fail(msg) {
  console.error(msg)
  process.exit(1)
}

// ---- wave selection -------------------------------------------------------
let wave = null
let fromEnv = false
const args = process.argv.slice(2)
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--wave') {
    wave = args[++i]
  } else if (args[i] === '--from-env') {
    fromEnv = true
    wave = process.env.MARVIS_WAVE
  }
}
// Post-cutover: `--from-env` with no explicit MARVIS_WAVE defaults to 'lib', the
// single source of truth. This does NOT weaken the anti-false-green gate: lib is
// the final promoted code, never a stale wave dir. An explicitly illegal wave is
// still refused, and a bare invocation without --from-env/--wave still fails.
if (fromEnv && !wave) wave = 'lib'
if (!wave || !VALID_WAVES.includes(wave)) fail('BUILD_OUT_REQUIRED')
// Post-promotion `lib` wave targets the real lib/ dir directly; every other
// wave targets its disposable .v2-out/<wave> dir.
const out = wave === 'lib' ? 'lib' : `.v2-out/${wave}`

// ---- migration map --------------------------------------------------------
let map
try {
  map = JSON.parse(readFileSync(MAP_PATH, 'utf8'))
} catch {
  fail('MAP_UNREADABLE')
}
if (mapFloorProblems(map).length > 0) fail('MANIFEST_INCOMPLETE ' + mapFloorProblems(map).join('; '))
if (!Array.isArray(map.entries) || map.entries.length !== map.runtimeTotal) fail('MANIFEST_INCOMPLETE')

// Module name from the `to` field (basename, strip .ts/.tsx). Wildcard client
// targets (src/client/*.tsx) fall back to the `from` basename.
function moduleName(entry) {
  const to = basename(entry.to || '')
  if (/^[^*]+\.tsx?$/.test(to)) return to.replace(/\.tsx?$/, '')
  return basename(entry.from, '.js')
}

const entries = map.entries.map((e) => ({ ...e, name: moduleName(e) }))
const names = entries.map((e) => e.name)
if (new Set(names).size !== map.runtimeTotal || names.includes('client') === false) fail('MANIFEST_INCOMPLETE')

// Post-cutover, nothing may still be deferred: `deferred` meant "not migrated yet", and every
// module is ported once the real `lib/` is the built output. Accepting it silently let a module
// drop out of the shadow manifest without any gate complaining (review round 2, N4). `pending`
// stays legal because pre-cutover waves still stage legacy modules from `lib/`.
const stillDeferred = entries.filter((e) => e.status === 'deferred').map((e) => e.name)
if (stillDeferred.length > 0) {
  fail(`MANIFEST_DEFERRED ${stillDeferred.join(',')} (post-cutover every runtime module must be ported)`)
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

// Path from the shim directory to a repo-relative target, with POSIX separators.
function shimSpec(target) {
  const rel = relative(TARGETS, resolve(ROOT, target))
  const posix = rel.split(sep).join('/')
  return posix.startsWith('.') ? posix : `./${posix}`
}

// ---- build manifest -------------------------------------------------------
const modules = {}
for (const e of entries) {
  const ported = e.status === 'ported'
  // Hybrid build: EVERY module is emitted into the wave dir (ported from src,
  // pending compiled from lib), so every shim targets the wave dir. Target==lib
  // would reintroduce the dual-class hazard documented in docs/V1-HYBRID-BUILD.md.
  const target = `${out}/${e.name}.js`
  const abs = resolve(ROOT, target)
  if (!existsSync(abs)) fail(ported ? `TARGET_STALE ${e.name}` : `MANIFEST_INCOMPLETE ${e.name}`)
  modules[e.name] = {
    status: ported ? 'ported' : 'pending',
    target,
    sha256: sha256(abs),
  }
}
if (Object.keys(modules).length !== map.runtimeTotal) fail('MANIFEST_INCOMPLETE')

// The client entry stays the V0 scaffold until V3 migrates the real bundle, so
// only V3/cutover may treat the built client.js as the runtime client.
const clientPorted = NEW_CLIENT_WAVES.has(wave)
const clientTarget = clientPorted ? `${out}/client.js` : 'lib/client.js'
const clientAbs = resolve(ROOT, clientTarget)
if (!existsSync(clientAbs)) fail('MANIFEST_INCOMPLETE client')
const manifest = {
  version: 1,
  wave,
  out,
  generatedAt: new Date().toISOString(),
  modules,
  client: {
    status: clientPorted ? 'ported' : 'legacy',
    target: clientTarget,
    sha256: sha256(clientAbs),
  },
}

mkdirSync(SHADOW, { recursive: true })
mkdirSync(TARGETS, { recursive: true })
writeFileSync(join(SHADOW, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')

// ---- forwarding shims -----------------------------------------------------
// Only accounts.js has a default export (lib/accounts.js:330 export default AccountStore).
const DEFAULT_EXPORT_MODULES = new Set(['accounts'])
for (const [name, info] of Object.entries(modules)) {
  const spec = shimSpec(info.target)
  let body = `export * from '${spec}';\n`
  if (DEFAULT_EXPORT_MODULES.has(name)) body += `export { default } from '${spec}';\n`
  writeFileSync(join(TARGETS, `${name}.js`), body)
}

// ---- client byte copy -----------------------------------------------------
copyFileSync(clientAbs, join(SHADOW, 'client.js'))

console.log(`SHADOW_READY wave=${wave} modules=${Object.keys(modules).length} client=${manifest.client.status}`)
