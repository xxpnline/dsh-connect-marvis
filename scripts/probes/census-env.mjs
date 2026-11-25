// Record every environment name one runtime module actually reads, and what it does when called.
//
// Usage: node scripts/probes/census-env.mjs <moduleName> <outFile> [libDir]
//
// Why this exists: review round 7 (I9c) defeated the seventh gate without naming anything the
// static layer could see. Six lines, all in `cloud-client.ts`:
//
//   function inTestRunner(env: Record<string, string | undefined> = process.env): boolean {
//     const key = ['NODE', 'TEST', 'CONTEXT'].join('_')
//     return Boolean(env[key])
//   }
//
// The static scan wants `process.env.NAME`; there is no `.NAME`. It wants `process.env[`; the
// bracket is on a bare alias. The blocklist wants the token in one piece; it was assembled from
// three strings. The behavioural layer calls exports with no arguments, so the one call that
// consults the guard threw `TypeError` in both runs and the records matched. All seven gates green,
// and the shipped provider answered nothing outside `node --test`.
//
// So this layer does not read the source at all. It replaces `process.env` with a Proxy before the
// module is imported and records the names the module asks for — through a default-parameter alias,
// through a computed key, through a name assembled at runtime. The name has to arrive at the trap as
// a string eventually; that is the one thing an attacker cannot avoid.
//
// Two kinds of read arrive here and they must not be confused:
//
//   * the product reading a name to decide something — this is what the gate is about;
//   * a node built-in reading the environment on the product's behalf. `os.tmpdir()` reads `TEMP`,
//     and `cloud-credentials` legitimately calls `tmpdir()` when the cookie DB is locked. Counting
//     that as "the product reads TEMP" would make the gate fail on correct code.
//
// The first frame above the trap separates the two: a `node:` internal means a built-in did the
// read; a `file:` frame under `lib/` means the product did. Reads that cannot be classified are
// reported as product reads, because a gate that quietly ignores what it cannot explain is the
// failure mode this whole exercise is about.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [moduleName, outFile, libDirArg] = process.argv.slice(2)
if (!moduleName || !outFile) {
  console.error('usage: census-env.mjs <moduleName> <outFile> [libDir]')
  process.exit(2)
}

const ROOT = resolve(import.meta.dirname, '..', '..')
const libDir = libDirArg ?? join(ROOT, 'lib')
const file = join(libDir, `${moduleName}.js`)

/** How long one call may take before it is recorded as "did not settle". */
const CALL_TIMEOUT_MS = 2000

// Sample arguments, chosen to reach past the first `if` in a function that validates its input.
// A guard that throws on bad arguments would otherwise hide the environment read behind a
// TypeError that both runs share. `parseSseLine` needs a plausible SSE line; `resolveCloudModel`
// needs a model id; the rest only need something that is not the empty string.
const SAMPLES = [
  [],
  [''],
  ['x'],
  ['data:{"choices":[{"delta":{"content":"hi"}}]}'],
  [{}],
  ['main-auto'],
  [0],
  [true],
  ['a', 'b'],
]

const TRAP = 'census-env.mjs'
const reads = []

/** Where did this read come from: the product, a node built-in, or something unexplained? */
function attributor() {
  const stack = String(new Error().stack ?? '').split('\n').slice(1)
  for (const line of stack) {
    const frame = line.trim()
    if (frame.includes(TRAP) && frame.includes('Object.get')) continue
    if (frame.includes(TRAP)) continue
    if (frame.includes('node:')) return 'platform'
    if (frame.includes('file:')) return 'product'
  }
  return 'unknown'
}

const realEnv = process.env
const proxy = new Proxy(realEnv, {
  get(target, prop, receiver) {
    if (typeof prop === 'string') reads.push({ name: prop, by: attributor(), how: 'get' })
    return Reflect.get(target, prop, receiver)
  },
  has(target, prop) {
    if (typeof prop === 'string') reads.push({ name: prop, by: attributor(), how: 'has' })
    return Reflect.has(target, prop)
  },
  ownKeys(target) {
    reads.push({ name: '*', by: attributor(), how: 'ownKeys' })
    return Reflect.ownKeys(target)
  },
})
Object.defineProperty(process, 'env', { value: proxy, configurable: true, writable: true })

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

const record = { module: moduleName, reads: [], productReads: [], calls: {} }
const flush = () => {
  record.reads = [...new Set(reads.map((r) => `${r.by}:${r.how}:${r.name}`))].sort()
  record.productReads = [
    ...new Set(reads.filter((r) => r.by === 'product' || r.by === 'unknown').map((r) => `${r.how}:${r.name}`)),
  ].sort()
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`)
}
flush()

let mod
try {
  mod = await import(pathToFileURL(file).href)
} catch (err) {
  record.importError = describeError(err)
  flush()
  process.exit(0)
}
flush()

// Methods are reached as well as exports. Calling an exported class with no `new` throws before
// any method runs, so a guard placed inside a method would otherwise be invisible — the reviewer
// named that as a same-family hole while accepting it. Walking the prototype and calling each
// method with the same sample set closes it here rather than in a sentence.
function targetsOf(module) {
  const targets = []
  for (const key of Object.keys(module).sort()) {
    const value = module[key]
    if (typeof value === "function") {
      targets.push({ label: key, fn: value })
      const proto = value.prototype
      if (proto && typeof proto === "object") {
        for (const method of Object.getOwnPropertyNames(proto).sort()) {
          if (method === "constructor") continue
          const desc = Object.getOwnPropertyDescriptor(proto, method)
          if (!desc || typeof desc.value !== "function") continue
          targets.push({ label: key + "." + method, fn: desc.value, unbound: true })
        }
      }
      continue
    }
    targets.push({ label: key, value })
  }
  return targets
}
for (const target of targetsOf(mod)) {
  const key = target.label
  if ("value" in target) {
    record.calls[key] = "value " + shapeOf(target.value)
    flush()
    continue
  }
  for (const args of SAMPLES) {
    const label = key + "/" + args.length
    try {
      // A prototype method is called on a bare object; if it needs real private fields it throws,
      // and the throw is recorded the same way in both runs. What matters is the env read that
      // happens before the throw.
      const self = target.unbound ? Object.create(target.fn) : undefined
      const result = target.unbound ? target.fn.apply(self, args) : target.fn(...args)
      if (result !== null && typeof result === "object" && typeof result.then === "function") {
        let timer
        const deadline = new Promise((done) => {
          timer = setTimeout(() => done("__timeout__"), CALL_TIMEOUT_MS)
        })
        const settled = await Promise.race([
          result.then(() => "resolved", (err) => describeError(err)),
          deadline,
        ])
        clearTimeout(timer)
        record.calls[label] = settled === "__timeout__" ? "never settles" : settled
      } else {
        record.calls[label] = "return " + shapeOf(result)
      }
    } catch (err) {
      record.calls[label] = describeError(err)
    }
    flush()
  }
}

flush()
process.exit(0)
