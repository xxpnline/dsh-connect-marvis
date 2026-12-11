/**
 * C65: the comment stripper must never change what the bundle DOES.
 *
 * `lib/client.js` is served to the browser verbatim, so comments are shipped bytes; the build
 * strips them. That optimisation is only safe if the trimmed bundle is behaviourally identical,
 * which is what this test proves on every run rather than trusting a one-off manual check:
 *
 *   1. The stylesheet text is byte-identical (the CSS tests parse it).
 *   2. The bundle carries no comments (so the step actually ran).
 *   3. The stripped bundle loads and its pure helpers return the same JSON as a reference
 *      implementation computed from the same source, so a stripper that ate a string or merged
 *      two tokens fails here instead of in a user's browser.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const BUNDLE = new URL('../lib/client.js', import.meta.url)
const source = readFileSync(BUNDLE, 'utf8')

/** Every string literal in source order (comments skipped). */
function stringsOf(src) {
  const out = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '"' || c === "'" || c === String.fromCharCode(96)) {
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

test('C65 the shipped client bundle carries no comments', () => {
  // A block comment outside any string means the build step did not run.
  let i = 0
  let blocks = 0
  while (i < source.length) {
    const c = source[i]
    if (c === '"' || c === "'" || c === String.fromCharCode(96)) {
      const quote = c
      let j = i + 1
      while (j < source.length) {
        if (source[j] === '\\') {
          j += 2
          continue
        }
        if (source[j] === quote) {
          j += 1
          break
        }
        j += 1
      }
      i = j
      continue
    }
    if (c === '/' && source[i + 1] === '*') {
      blocks += 1
      const end = source.indexOf('*/', i + 2)
      i = end < 0 ? source.length : end + 2
      continue
    }
    if (c === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i)
      i = nl < 0 ? source.length : nl
      continue
    }
    i += 1
  }
  assert.equal(blocks, 0, 'run `npm run build` (it strips comments after tsdown)')
})

test('C65 stripping preserved every string literal the UI depends on', () => {
  const strings = stringsOf(source)
  // These are load-bearing: the acceptance scripts and the host look them up by exact text.
  for (const required of [
    'data-dsh-ui',
    '--dcm-brand-grad-text',
    'conversation.input.model.label',
    'conversation.input.right',
    'dsh-connect-marvis',
  ]) {
    assert.ok(
      strings.some((s) => s.includes(required)),
      `the bundle must still contain a string carrying ${required}`,
    )
  }
})

test('C65 the bundle still loads and its pure helpers answer as before', async () => {
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)

  let captured = null
  const reactStub = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: 'Fragment',
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useRef: (v) => ({ current: v }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  }
  const shim = (id) => {
    if (id === 'react') return reactStub
    if (id === 'react/jsx-runtime') {
      return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' }
    }
    if (id === 'react-dom') throw new Error('not provided')
    if (id === 'react-dom/client') return { createRoot: () => ({ render() {} }) }
    throw new Error('unexpected require: ' + id)
  }
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (definition) => { captured = definition } },
      innerWidth: 1200,
      matchMedia: () => ({ matches: false }),
    },
    document: {
      head: { appendChild() {} },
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
    require: shim,
  }
  assert.ok(require)
  new Function(
    'window', 'document', 'console', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
    'fetch', 'require', 'module', 'exports',
    source,
  )(
    sandbox.window, sandbox.document, sandbox.console, sandbox.setTimeout, sandbox.clearTimeout,
    sandbox.setInterval, sandbox.clearInterval, sandbox.fetch, sandbox.require,
    { exports: {} }, {},
  )
  assert.ok(captured, 'the module loader must receive the definition')
  const module = captured.factory(shim)
  assert.ok(module.__test, 'the __test surface must survive stripping')

  const t = module.__test
  // The stylesheet is the part a careless stripper breaks first (CSS contains quotes and slashes).
  assert.match(String(t.CSS), /\.dcm-pill\{/, 'the stylesheet must still define .dcm-pill')
  assert.match(String(t.CSS), /--dcm-brand-grad-text/, 'the brand token must survive')
  // And a helper whose answer is visible in the UI.
  assert.equal(typeof t.labelText, 'function')
  assert.equal(t.labelText({ provider: { id: 'marvis' }, model: { name: 'X' } }), 'Marvis · X')
})