// Record what one runtime module's exports look like and what they do when called.
//
// Usage: node scripts/probes/record-module.mjs <moduleName> <outFile> [libDir]
//
// This runs in its own process on purpose. Some exports are entry points — `bin.js` exports
// `main`, and calling it starts the CLI — so a probe that shared a process with the rest of the
// sweep would be measuring its own side effects. One child per module means a module that exits,
// hangs or throws is recorded as exactly that, and the parent can compare two runs of the same
// sweep without one module poisoning another.
//
// Why the sweep exists at all: review round 6 (B1) inserted
//
//   if (!process.env.NODE_TEST_CONTEXT) throw new Error("disabled");
//
// as the first line of every top-level function in the cloud modules — two files, twelve lines, no
// test change, no gate-script change, all six gates green — and the shipped provider was dead
// outside `node --test`. `scripts/verify-env-independence.mjs` runs this twice, once as a plain
// node process and once with the environment a `node --test` child receives, and requires the two
// records to be identical. A branch on anything ambient shows up as a difference.
//
// The record is written after every export rather than once at the end: if calling an export ends
// the process (a CLI entry point calling `process.exit`, say), the file still holds everything
// recorded up to that point, and both runs end at the same place with the same content.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [moduleName, outFile, libDirArg] = process.argv.slice(2)
if (!moduleName || !outFile) {
  console.error('usage: record-module.mjs <moduleName> <outFile> [libDir]')
  process.exit(2)
}

const ROOT = resolve(import.meta.dirname, '..', '..')
const libDir = libDirArg ?? join(ROOT, 'lib')
const file = join(libDir, `${moduleName}.js`)

/** How long one call may take before it is recorded as "did not settle". */
const CALL_TIMEOUT_MS = 2000

/** Trim a message down to the part that should be identical across two runs of the same code. */
function normalize(text) {
  return String(text)
    .replace(/[A-Za-z]:[\\/][^\s'"]+/g, '<path>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

function describeError(err) {
  if (err && typeof err === 'object') {
    const code = typeof err.code === 'string' ? `(${err.code})` : ''
    return `throw ${err.name ?? 'Error'}${code}: ${normalize(err.message)}`
  }
  return `throw ${normalize(err)}`
}

function shapeOf(value) {
  if (value === null) return 'null'
  const kind = typeof value
  if (kind === 'function') return 'function'
  if (Array.isArray(value)) return `array[${value.length}]`
  if (kind === 'object') return `object{${Object.keys(value).slice(0, 6).sort().join(',')}}`
  if (kind === 'string') return `string<${value.length}>`
  return kind
}

let source
try {
  source = readFileSync(file, 'utf8')
} catch (err) {
  console.error(`cannot read ${file}: ${err.message}`)
  process.exit(2)
}
// The client bundle is a browser artifact: it calls `window.__ModuleLoader__.load(...)` at import
// time. It is not a node module, and both runs must agree that it is skipped.
if (!/^\s*(import|export)\b/m.test(source) && !/\bexport\s*\{/.test(source)) {
  writeFileSync(outFile, JSON.stringify({ skipped: 'not an ES module' }, null, 2) + '\n')
  process.exit(0)
}

let mod
try {
  mod = await import(pathToFileURL(file).href)
} catch (err) {
  writeFileSync(outFile, JSON.stringify({ importError: describeError(err) }, null, 2) + '\n')
  process.exit(0)
}

const record = {}
const flush = () => writeFileSync(outFile, JSON.stringify(record, null, 2) + '\n')
flush()

for (const key of Object.keys(mod).sort()) {
  const value = mod[key]
  if (typeof value !== 'function') {
    record[key] = `value ${shapeOf(value)}`
    flush()
    continue
  }
  try {
    const result = value()
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
      // Await with a deadline. A rejected promise is an answer, not a crash: the point is that
      // both runs must reject the same way. Never leave it unhandled, or node kills the child.
      let timer
      const deadline = new Promise((done) => {
        timer = setTimeout(() => done('__timeout__'), CALL_TIMEOUT_MS)
      })
      const settled = await Promise.race([result.then(() => 'resolved', (err) => describeError(err)), deadline])
      clearTimeout(timer)
      record[key] = `function -> ${settled === '__timeout__' ? 'never settles' : settled}`
    } else {
      record[key] = `function -> return ${shapeOf(result)}`
    }
  } catch (err) {
    record[key] = `function -> ${describeError(err)}`
  }
  flush()
}

flush()
process.exit(0)
