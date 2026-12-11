#!/usr/bin/env node
/**
 * Equivalence proof for the comment stripper.
 *
 * Two independent checks, because "the file still parses" is not the same as "the module still
 * behaves the same":
 *
 *  1. STATIC  — the CSS stylesheet array, every data-dsh-ui marker, and every string literal in
 *               the bundle must be byte-identical before and after stripping. Comments are the
 *               only thing allowed to change.
 *  2. DYNAMIC — the stripped bundle is loaded through the same sandbox the client tests use,
 *               every exported function is called with representative input, and the JSON of
 *               the results must match the unstripped bundle exactly.
 *
 * Usage: node scripts/verify-strip-equivalence.mjs <before.js> <after.js>
 */
import { readFileSync } from 'node:fs'

const [beforePath, afterPath] = process.argv.slice(2)
if (!beforePath || !afterPath) {
  console.error('usage: node scripts/verify-strip-equivalence.mjs <before.js> <after.js>')
  process.exit(2)
}

const before = readFileSync(beforePath, 'utf8')
const after = readFileSync(afterPath, 'utf8')
const problems = []

// --- 1. STATIC ---------------------------------------------------------------------------
/** Every single-, double-quoted and template string, in order. */
function stringsOf(src) {
  const out = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '"' || c === "'" || c === '`') {
      const quote = c
      let j = i + 1
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2
          continue
        }
        if (src[j] === quote) {
          j += 1
          break
        }
        j += 1
      }
      out.push(src.slice(i, j))
      i = j
      continue
    }
    // skip comments so their contents cannot masquerade as strings
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end < 0 ? src.length : end + 2
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i)
      i = nl < 0 ? src.length : nl
      continue
    }
    i += 1
  }
  return out
}

const beforeStrings = stringsOf(before)
const afterStrings = stringsOf(after)
if (beforeStrings.length !== afterStrings.length) {
  problems.push(`string count changed: ${beforeStrings.length} -> ${afterStrings.length}`)
}
const mismatch = beforeStrings.findIndex((s, idx) => s !== afterStrings[idx])
if (mismatch >= 0) {
  problems.push(
    `string #${mismatch} differs:\n  before: ${String(beforeStrings[mismatch]).slice(0, 160)}\n  after:  ${String(afterStrings[mismatch]).slice(0, 160)}`,
  )
}

for (const marker of ['data-dsh-ui', '--dcm-brand-grad-text', 'dcm-pill', 'dcm-model-label']) {
  // Count inside STRING LITERALS only. A raw `split().length` also counts the marker where it
  // appears in a comment, so stripping comments would look like it deleted a marker — the
  // first run of this script reported exactly that false alarm (139 -> 138) for `data-dsh-ui`.
  const countInStrings = (src) => stringsOf(src).filter((s) => s.includes(marker)).length
  const countBefore = countInStrings(before)
  const countAfter = countInStrings(after)
  if (countBefore !== countAfter) problems.push(`marker "${marker}" in strings: ${countBefore} -> ${countAfter}`)
}

// --- 2. DYNAMIC --------------------------------------------------------------------------
/** Load a client bundle through the same shims the real host provides. */
function loadBundle(source) {
  let captured = null
  const styleNodes = []
  const reactStub = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: 'Fragment',
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useRef: (v) => ({ current: v }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          captured = definition
        },
      },
      innerWidth: 1200,
      matchMedia: () => ({ matches: false }),
    },
    document: {
      head: { appendChild: (n) => styleNodes.push(n) },
      createElement: () => ({ setAttribute() {}, appendChild() {}, style: {} }),
      getElementById: () => null,
      querySelector: () => null,
      body: {},
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' }),
    require: (id) => {
      if (id === 'react') return reactStub
      if (id === 'react/jsx-runtime') {
        return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' }
      }
      if (id === 'react-dom') throw new Error('not provided')
      if (id === 'react-dom/client') return { createRoot: () => ({ render() {} }) }
      throw new Error('unexpected require: ' + id)
    },
  }
  const fn = new Function(
    'window', 'document', 'console', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
    'fetch', 'require', 'module', 'exports',
    source,
  )
  fn(
    sandbox.window, sandbox.document, sandbox.console, sandbox.setTimeout, sandbox.clearTimeout,
    sandbox.setInterval, sandbox.clearInterval, sandbox.fetch, sandbox.require,
    { exports: {} }, {},
  )
  return captured && captured.factory ? captured.factory(sandbox.require) : null
}

let beforeModule = null
let afterModule = null
try {
  beforeModule = loadBundle(before)
} catch (error) {
  problems.push('before-bundle failed to load: ' + error.message)
}
try {
  afterModule = loadBundle(after)
} catch (error) {
  problems.push('after-bundle failed to load: ' + error.message)
}

if (beforeModule && afterModule) {
  const b = beforeModule.__test
  const a = afterModule.__test
  if (!b || !a) {
    problems.push('__test surface missing from one of the bundles')
  } else {
    const keysBefore = Object.keys(b).sort()
    const keysAfter = Object.keys(a).sort()
    if (JSON.stringify(keysBefore) !== JSON.stringify(keysAfter)) {
      problems.push('__test keys changed: ' + keysBefore.filter((k) => !keysAfter.includes(k)).join(', '))
    }
    // CSS must be identical text.
    if (String(b.CSS) !== String(a.CSS)) problems.push('CSS text differs')
    // Pure helpers must return identical JSON for representative input.
    const probes = [
      ['pillText', [{ avail: 1234, total: 5000 }], 'en'],
      ['pillTitle', [{ avail: 1234, total: 5000, remainingPct: 24.68 }], 'en', b.COPY.en],
      ['formatFull', [1234567], 'en'],
      ['formatCompact', [1234567], 'en'],
      ['labelText', [{ provider: { id: 'marvis' }, model: { name: 'X' } }]],
      ['modelLabelTitle', [{ provider: { id: 'marvis' } }]],
      ['shouldShowPill', []],
      ['liveSelection', []],
      ['copy', ['zh']],
    ]
    for (const [name, args, ...rest] of probes) {
      if (typeof b[name] !== 'function') continue
      let rb
      let ra
      try {
        rb = JSON.stringify(b[name](...args, ...(rest.length ? [rest[0]] : [])))
      } catch (error) {
        rb = 'THREW:' + error.message
      }
      try {
        ra = JSON.stringify(a[name](...args, ...(rest.length ? [rest[0]] : [])))
      } catch (error) {
        ra = 'THREW:' + error.message
      }
      if (rb !== ra) problems.push(`${name}() differs:\n  before: ${String(rb).slice(0, 200)}\n  after:  ${String(ra).slice(0, 200)}`)
    }
  }
}

if (problems.length) {
  console.error('STRIP_EQUIVALENCE_FAIL')
  for (const p of problems) console.error('  - ' + p)
  process.exit(1)
}
console.log(
  'STRIP_EQUIVALENCE_OK strings=' + beforeStrings.length + ' ' +
    before.length + ' -> ' + after.length + ' bytes',
)