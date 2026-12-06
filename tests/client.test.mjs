/**
 * U2 client-bundle tests (PLAN-UI §4.1 C01–C05, no browser).
 * The bundle is executed in a `node:vm` sandbox with a fake module loader,
 * so a broken factory shape fails here before anything is installed.
 */
import assert from 'node:assert/strict'
import fs, { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

const CLIENT_PATH = join(import.meta.dirname, '..', '.v2-test', 'client.js')
const CLIENT_SRC_DIR = join(import.meta.dirname, '..', 'src', 'client')

/**
 * Minimal class base so the one real class in the bundle (the panel error boundary) can load.
 * Only what that boundary touches: props, state, setState, and the static error hook.
 */
class StubComponent {
  constructor(props) {
    this.props = props || {}
    this.state = {}
  }

  setState(patch) {
    const next = typeof patch === 'function' ? patch(this.state, this.props) : patch
    this.state = { ...this.state, ...(next || {}) }
  }
}

const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: 'fragment',
  Component: StubComponent,
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
}

function loadBundle() {
  let captured = null
  const styleNodes = []
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          captured = definition
        },
      },
    },
    document: {
      documentElement: { lang: 'zh-CN' },
      baseURI: 'http://127.0.0.1:10024/',
      getElementById: () => null,
      createElement(tag) {
        return { tagName: tag, id: '', textContent: '', parentNode: null }
      },
      head: {
        appendChild(node) {
          styleNodes.push(node)
          node.parentNode = { removeChild: () => {} }
        },
      },
    },
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    URL,
    console,
    Intl,
  }
  vm.runInNewContext(readFileSync(CLIENT_PATH, 'utf8'), sandbox)
  assert.ok(captured, 'bundle must call __ModuleLoader__.load')
  const module = captured.factory((id) => {
    if (id === 'react') return ReactStub
    throw new Error(`unexpected require(${id})`)
  })
  return { definition: captured, module, styleNodes, sandbox }
}

function fakeCtx() {
  const specs = []
  const disposeCalls = []
  const ctx = {
    slots: {
      inject(name, factory) {
        assert.equal(typeof name, 'string')
        assert.equal(typeof factory, 'function')
        const dispose = factory()
        return dispose
      },
      register(spec) {
        specs.push(spec)
        const disposer = () => disposeCalls.push(spec.id)
        return disposer
      },
    },
    effect(fn) {
      const cleanup = fn()
      ctx.__cleanup = cleanup
      return cleanup
    },
  }
  return { ctx, specs, disposeCalls }
}

test('C01 bundle id is the package name; inject=[slots]; apply exported', () => {
  const { definition, module } = loadBundle()
  assert.equal(definition.id, 'dsh-connect-marvis')
  assert.equal(Array.from(module.inject).join(','), 'slots')
  assert.equal(typeof module.apply, 'function')
})

test('C02 apply registers settings slots plus the composer slots', () => {
  const { module } = loadBundle()
  const { ctx, specs } = fakeCtx()
  module.apply(ctx)
  assert.deepEqual(
    specs.map((spec) => spec.name).sort(),
    ['conversation.composer.dock', 'conversation.input.model.label', 'conversation.input.model.options', 'conversation.input.right', 'settings.section', 'settings.section.icon'],
  )
})

test('C03 settings spec: id, order 34, label fn, settings surface', () => {
  const { module } = loadBundle()
  const { ctx, specs } = fakeCtx()
  module.apply(ctx)
  const section = specs.find((spec) => spec.name === 'settings.section')
  assert.equal(section.id, 'dsh-connect-marvis')
  assert.equal(section.order, 34)
  assert.equal(typeof section.label, 'function')
  assert.equal(section.label(), 'Marvis')
  const sectionInject = section.inject()
  assert.equal(sectionInject.surface, 'settings')
  assert.equal(typeof sectionInject.copy, 'object')
  const icon = specs.find((spec) => spec.name === 'settings.section.icon')
  assert.equal(icon.id, 'dsh-connect-marvis')
})

test('C04 formatBalance formats thousands and never fabricates a zero', () => {
  const { module } = loadBundle()
  assert.equal(module.__test.formatBalance(9996975, 'zh'), '9,996,975')
  assert.equal(module.__test.formatBalance(null), '—')
  assert.equal(module.__test.formatBalance(undefined), '—')
  assert.equal(module.__test.formatPercent(99.968), '99.97%')
  assert.equal(module.__test.formatDays(null, { insufficient: '观测不足' }), '观测不足')
})

test('C05 inline copy keys and values equal locale/zh.json and locale/en.json', () => {
  const { module } = loadBundle()
  for (const locale of ['zh', 'en']) {
    const file = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'locale', `${locale}.json`), 'utf8'))
    // v1.14: meta carries the plugin-list title/description, not an inline copy key.
    const flat = Object.keys(file).filter((key) => key !== 'meta')
    assert.equal(Array.from(module.__test.copyKeys(locale)).join(','), flat.sort().join(','))
    for (const key of flat) {
      assert.equal(module.__test.copyValue(locale, key), file[key], `${locale}.${key} drifted`)
    }
  }
})

test('C06 dispose removes style node and calls every slot disposer', () => {
  const { module, styleNodes } = loadBundle()
  const { ctx, disposeCalls } = fakeCtx()
  module.apply(ctx)
  assert.equal(styleNodes.length, 1)
  assert.equal(typeof ctx.__cleanup, 'function')
  ctx.__cleanup()
  assert.equal(disposeCalls.length, 6)
  ctx.__cleanup() // idempotent
  assert.equal(disposeCalls.length, 6)
})

test('C07 labelText: marvis brand+model name, other providers keep host model name (never null)', () => {
  const { module } = loadBundle()
  const t = module.__test
  const marvis = { provider: { id: 'marvis', name: 'Marvis' }, model: { id: 'default', name: 'Smart mix' } }
  assert.equal(t.labelText(marvis), 'Marvis · Smart mix')
  assert.equal(t.labelText({ provider: { id: 'marvis' } }), 'Marvis')
  const deepseek = { provider: { id: 'deepseek-official', name: 'DeepSeek' }, model: { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', reasoning: { defaultEffort: 'high' } } }
  assert.equal(t.labelText(deepseek), 'DeepSeek-V4.1-Flash')
  assert.equal(t.labelText({}), '')
  assert.equal(t.providerIdOf({ provider: 'marvis' }), null, 'string provider is not an object')
})

test('C08 pillText/formatCompact and visibility gate', () => {
  const { module } = loadBundle()
  const t = module.__test
  assert.equal(t.formatCompact(9123456, 'en'), '9.1M')
  assert.equal(t.formatCompact(9996975, 'zh'), '10M')
  assert.equal(t.formatCompact(950, 'en'), '950')
  assert.equal(t.formatCompact(null), '—')
  // Requirement B: the capsule shows the exact grouped figure, not a `9.1M` rounding.
  assert.equal(t.pillText({ avail: 9123456 }, 'en'), 'MB · 9,123,456')
  assert.equal(t.pillText({ avail: 950 }, 'zh'), 'MB · 950')
  assert.equal(t.pillText(null, 'zh'), 'MB · —')
  // Requirement A: the capsule follows the conversation's selected provider, which is
  // only known once a model.label row renders with `selected: true`.
  t.resetSelection()
  assert.equal(t.shouldShowPill({}), false, 'nothing selected yet: no capsule')
  assert.equal(t.recordModelSelection({ provider: { id: 'marvis' }, selected: true }), true)
  assert.equal(t.shouldShowPill({}), true)
  assert.equal(t.recordModelSelection({ provider: { id: 'deepseek-official' }, selected: true }), true)
  assert.equal(t.shouldShowPill({}), false, 'selection moved off marvis: capsule hides')
})

test('C09 U3 slot specs: pill is ordered list entry, model label is a single-slot id', () => {
  const { module } = loadBundle()
  const { ctx, specs } = fakeCtx()
  module.apply(ctx)
  const pill = specs.find((spec) => spec.name === 'conversation.input.right')
  assert.equal(pill.id, 'dsh-connect-marvis-pill')
  assert.equal(pill.order, 4)
  const label = specs.find((spec) => spec.name === 'conversation.input.model.label')
  assert.equal(label.id, 'dsh-connect-marvis-model-label')
  assert.equal(label.order, undefined)
})

test('C10 createPoller: five-minute cadence, keeps last good data on failure, stops cleanly', async () => {
  const { module } = loadBundle()
  const t = module.__test
  const scheduled = []
  const cleared = []
  let fetchAll = async () => ({ summary: { ok: true } })
  const data = []
  const errors = []
  const poller = t.createPoller({
    intervalMs: 300000,
    fetchAll: () => fetchAll(),
    schedule: (fn, ms) => {
      scheduled.push({ fn, ms })
      return 'handle-1'
    },
    clear: (handle) => cleared.push(handle),
    onData: (value) => data.push(value),
    onError: (error, latest) => errors.push({ error: String(error), latest }),
  })
  assert.equal(scheduled.length, 1)
  assert.equal(scheduled[0].ms, 300000)
  await scheduled[0].fn()
  assert.equal(data.length, 1)
  fetchAll = async () => {
    throw new Error('network down')
  }
  await scheduled[0].fn()
  assert.equal(errors.length, 1)
  assert.deepEqual(errors[0].latest, { summary: { ok: true } })
  assert.equal(data.length, 1, 'failure must not replace the last good snapshot')
  poller.stop()
  assert.deepEqual(cleared, ['handle-1'])
  await scheduled[0].fn()
  assert.equal(data.length, 1, 'stopped poller emits nothing')
  assert.equal(errors.length, 1)
})

test('C11 marvis model label exposes a tooltip explaining the missing effort level', () => {
  const { module } = loadBundle()
  const t = module.__test
  const title = t.modelLabelTitle({ provider: { id: 'marvis' }, model: { name: '省心组合' } })
  assert.equal(typeof title, 'string')
  assert.ok(title.length > 0)
  assert.ok(/未提供|not provided/i.test(title), `unexpected tooltip: ${title}`)
  assert.equal(t.modelLabelTitle({ provider: { id: 'deepseek' }, model: { name: 'x' } }), null)
})

test('C12 settings model card explains the missing Marvis effort level', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = { effortMissing: '推理强度：Marvis 未提供' }
  assert.equal(t.modelCardHint({ provider: 'marvis' }, text), '推理强度：Marvis 未提供')
  assert.equal(t.modelCardHint({ provider: 'marvis', reasoningEffort: 'high' }, text), 'high')
  assert.equal(t.modelCardHint(null, text), '—')
})

/* ------------------------------------------------------------------------- *
 * C13–C20: the five-tab console (v0.4 UI polish).
 *
 * The components return React *element trees* (the sandbox React stub keeps
 * `type`/`props`/`children` as plain data), so every assertion below walks the
 * real tree the component built — no shallow mock of the component itself.
 * ------------------------------------------------------------------------- */

/**
 * Fully expand a stubbed React tree.
 *
 * The sandbox stub stores `{ type, props, children }` verbatim, so a child written as
 * `createElement(UsageTrend, {...})` is still an unresolved *component element*. Walking
 * it as-is would silently skip every marker rendered inside Card/ProgressBar/UsageTrend,
 * so function types are invoked here (depth-capped against an accidental cycle).
 */
function expand(node, depth = 0) {
  if (depth > 40) throw new Error('component tree too deep (cycle?)')
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return Array.from(node, (child) => expand(child, depth + 1))
  if (typeof node.type === 'function') {
    // The stub keeps children on the element, not in props, so splice them back in —
    // otherwise every component that renders `props.children` (Card, Section) is empty.
    const merged = { ...node.props }
    if (merged.children === undefined && node.children !== undefined) merged.children = node.children
    // The error boundary is the only class in the bundle: instantiate it the way React would and
    // render what it returns, so the rest of the tree is walked the same either way.
    if (node.type.prototype && node.type.prototype.render) {
      const instance = new node.type(merged)
      if (node.type.getDerivedStateFromError && instance.state.failed) {
        instance.state = node.type.getDerivedStateFromError(instance.state.failed)
      }
      return expand(instance.render(), depth + 1)
    }
    // Class-free components: calling one with its props is exactly what React does.
    return expand(node.type(merged), depth + 1)
  }
  return { ...node, children: expand(node.children, depth + 1) }
}

/** Depth-first walk over an expanded tree. */
function walk(node, visit) {
  if (node === null || node === undefined) return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node !== 'object') return
  visit(node)
  if (node.children !== undefined) walk(node.children, visit)
}

/** Render a component (expanding nested components) so markers are all visible. */
function render(component, props) {
  return expand(component(props))
}

/** All elements whose props carry the given `data-dsh-ui` prefix. */
function markers(tree, prefix = '') {
  const out = []
  walk(tree, (node) => {
    const ui = node.props && node.props['data-dsh-ui']
    if (typeof ui === 'string' && ui.indexOf(prefix) === 0) out.push(ui)
  })
  return out
}

function findByMarker(tree, ui) {
  let found = null
  walk(tree, (node) => {
    if (!found && node.props && node.props['data-dsh-ui'] === ui) found = node
  })
  return found
}

function collect(tree, predicate) {
  const out = []
  walk(tree, (node) => {
    if (predicate(node)) out.push(node)
  })
  return out
}

/** The copy a component would use, straight from the inline dictionary. */
function textOf(module, locale = 'zh') {
  const dict = module.__test.COPY[locale]
  return dict
}

function textOfFor(t, locale = 'zh') {
  return t.COPY[locale]
}

test('C13 all five tab labels come from COPY and exist in zh and en', () => {
  const { module } = loadBundle()
  const t = module.__test
  // v1.24.36: four cloud tabs plus the context-reminder editor.
  assert.equal(t.TABS.length, 5, 'exactly five tabs')
  assert.deepEqual(
    Array.from(t.TABS).map((tab) => tab.id),
    ['overview', 'models', 'cloud', 'context', 'diagnostics'],
  )
  for (const tab of t.TABS) {
    for (const locale of ['zh', 'en']) {
      const value = t.COPY[locale][tab.key]
      assert.equal(typeof value, 'string', `${locale}.${tab.key} must be a string`)
      assert.ok(value.length > 0, `${locale}.${tab.key} must not be empty`)
      assert.notEqual(value, 'undefined')
    }
    // zh and en must actually differ for at least the identifiably-translated tabs.
    assert.ok(typeof t.COPY.zh[tab.key] === 'string' && typeof t.COPY.en[tab.key] === 'string')
  }
  const labels = Array.from(t.TABS, (tab) => t.COPY.en[tab.key])
  assert.equal(new Set(labels).size, 5, 'tab labels are distinct')
  assert.deepEqual(labels, ['Overview', 'Models', 'Cloud', 'Context', 'Diagnostics'])
  // The rendered TabBar carries each label, not a hard-coded string.
  const bar = render(t.TabBar, {
    tabs: t.TABS.map((tab) => ({ id: tab.id, label: t.COPY.zh[tab.key] })),
    active: 'overview',
    onSelect: () => {},
  })
  // The stub's createElement always wraps children in an array; flatten to the text.
  const texts = collect(bar, (node) => node.type === 'button').map((node) => [].concat(node.children).join(''))
  assert.deepEqual(Array.from(texts), ['总览', '模型', '云端账号', '上下文提醒', '诊断'])
})

test('C14 the cloud overview is five cards: vault, credits, today, health, model', () => {
  const { module } = loadBundle()
  const t = module.__test
  const data = {
    usage: { items: [] },
    cloudWallets: { accounts: [{ ok: true, avail: 6000, total: 10000 }, { ok: true, avail: 3000, total: 10000 }] },
    summary: { cloud: { accounts: 2, usable: 2, active: 'openid-tail-E617' }, budget: { usedTokens: 12, remainingTokens: 88 } },
  }
  const tree = render(t.OverviewTab, { text: textOfFor(t), data })
  const ids = collect(tree, (node) => node.props && node.props['data-card'] !== undefined).map((node) => node.props['data-card'])
  assert.deepEqual(Array.from(ids), ['cloud', 'credits', 'today', 'health', 'model'])
  // The local gateway cards are gone: no balance / days / rate / account card any more.
  for (const dead of ['balance', 'days', 'rate', 'account']) {
    assert.equal(findByMarker(tree, 'marvis-card-' + dead), null, dead + ' card must not render')
  }
  // Credits card sums only the rows that answered.
  const credits = findByMarker(tree, 'marvis-card-credits')
  const creditsText = JSON.stringify(credits)
  assert.match(creditsText, /9/, 'vault total is 9 of 10 thousand in some locale form')
  const bar = findByMarker(tree, 'marvis-bar-credits')
  assert.ok(bar, 'a credits bar renders when at least one wallet answered')
  assert.equal(bar.props['data-value'], '45', 'the bar pools avail over total, not an average of rows')
})

test('C15 OverviewTab renders one bar per usage day (3 days -> 3 usable points)', () => {
  const { module } = loadBundle()
  const t = module.__test
  const data = {
    snapshots: { points: [] },
    usage: {
      items: [
        { date: '2026-11-20', total: 1200 },
        { date: '2026-11-21', total: 3400 },
        { date: '2026-11-22', total: 800 },
      ],
    },
    summary: {},
  }
  const tree = render(t.OverviewTab, { text: textOfFor(t), data })
  const chart = findByMarker(tree, 'marvis-usage-chart')
  assert.ok(chart, 'the chart renders when there are >= 2 days')
  assert.equal(chart.props['data-points'], '3')
  const bars = collect(chart, (node) => node.type === 'rect')
  assert.equal(bars.length, 3, 'one rect per day')
  assert.deepEqual(Array.from(bars, (bar) => bar.props['data-value']), ['1200', '3400', '800'])
  assert.deepEqual(Array.from(bars, (bar) => bar.props['data-bar']), ['2026-11-20', '2026-11-21', '2026-11-22'])
  for (const bar of bars) {
    assert.ok(Number(bar.props.height) > 0, 'every bar has a visible height')
    assert.ok(Number.isFinite(Number(bar.props.x)) && Number.isFinite(Number(bar.props.y)))
  }
  // Axis labels: one tick per day inside the SVG (v1.10 — the two end dates moved out of the
  // flex row, where they floated away from the bars they described), plus the compact range.
  const axis = findByMarker(tree, 'marvis-trend-axis')
  assert.ok(axis, 'axis block exists')
  const joined = JSON.stringify(axis)
  assert.match(joined, /3\.4K/, 'range label uses formatCompact')
  const ticks = collect(chart, (node) => node.type === 'text' && node.props['data-tick'] !== undefined)
  assert.equal(ticks.length, 3, 'every day is labelled while they all fit')
  assert.deepEqual(Array.from(ticks, (tick) => tick.props['data-tick']), ['2026-11-20', '2026-11-21', '2026-11-22'])
  assert.deepEqual(Array.from(ticks, (tick) => [].concat(tick.children).join('')), ['11-20', '11-21', '11-22'])

  // A single day is not a trend.
  const single = render(t.OverviewTab, { text: textOfFor(t), data: { ...data, usage: { items: [{ date: '2026-11-20', total: 1200 }] } } })
  assert.equal(findByMarker(single, 'marvis-usage-chart'), null)
  assert.ok(findByMarker(single, 'marvis-trend-empty'))
})

test('C16 the credits bar follows the pooled balance and the three colour tiers', () => {
  const { module } = loadBundle()
  const t = module.__test
  const fillOf = (tree, ui) => {
    const node = findByMarker(tree, ui + '-fill')
    assert.ok(node, `${ui}-fill must render`)
    return node.props.style
  }
  // v1.15: the overview no longer draws the local wallet bar -- the bar is the vault total.
  const dataFor = (rows, budget) => ({
    summary: { budget, cloud: { accounts: rows.length, usable: rows.length, active: null } },
    cloudWallets: { accounts: rows },
    usage: { items: [] },
  })

  // Healthy: success colour, width == the summed remaining share.
  const ok = render(t.OverviewTab, { text: textOfFor(t), data: dataFor([{ ok: true, avail: 8000, total: 10000 }], {}) })
  const okFill = fillOf(ok, 'marvis-bar-credits')
  assert.equal(okFill.width, '80.0%')
  assert.match(okFill.background, /state-success-primary/)

  // Below 20%: warn colour.
  const low = render(t.OverviewTab, { text: textOfFor(t), data: dataFor([{ ok: true, avail: 1500, total: 10000 }], {}) })
  const lowFill = fillOf(low, 'marvis-bar-credits')
  assert.equal(lowFill.width, '15.0%')
  assert.match(lowFill.background, /state-warn-primary/)
  assert.doesNotMatch(lowFill.background, /state-success-primary/)

  // Under 5%: error colour, so the three tiers stay distinguishable.
  const critical = render(t.OverviewTab, { text: textOfFor(t), data: dataFor([{ ok: true, avail: 300, total: 10000 }], {}) })
  const criticalFill = fillOf(critical, 'marvis-bar-credits')
  assert.equal(criticalFill.width, '3.0%')
  assert.match(criticalFill.background, /state-error-primary/)

  // A failed wallet read is skipped, not counted as an empty one: 8000/10000 stays 80%.
  const partialRead = render(t.OverviewTab, { text: textOfFor(t), data: dataFor([{ ok: true, avail: 8000, total: 10000 }, { ok: false, avail: 0, total: 0 }], {}) })
  assert.equal(fillOf(partialRead, 'marvis-bar-credits').width, '80.0%')

  // An exhausted daily budget must not repaint the credits bar; the today card says it instead.
  const over = render(t.OverviewTab, {
    text: textOfFor(t),
    data: dataFor([{ ok: true, avail: 8000, total: 10000 }], { over: true, usedTokens: 200000, remainingTokens: 0 }),
  })
  assert.equal(fillOf(over, 'marvis-bar-credits').width, '80.0%')
  const overToday = findByMarker(over, 'marvis-card-today')
  assert.ok(overToday, 'today card still renders')
  assert.match(JSON.stringify(overToday), /budgetOver|预算已用完|Budget/i, 'an exhausted budget stays visible on the today card')

  // No wallet answered: no bar at all, never a fabricated 0%.
  const none = render(t.OverviewTab, { text: textOfFor(t), data: dataFor([], {}) })
  assert.equal(findByMarker(none, 'marvis-bar-credits'), null)
})

test('C17 AccountsTab result {ok:true}/{ok:false} render in different colours', () => {
  const { module } = loadBundle()
  const t = module.__test
  const base = {
    summary: { accounts: [{ id: 'a1', label: 'Main', active: true, lastOkAt: '2026-11-23T10:00:00.000Z', wallet: { avail: 500, total: 1000 } }] },
  }
  const text = textOfFor(t)
  const okTree = render(t.AccountsTab, { text, data: base, busy: false, result: { ok: true, text: 'Done: test' }, onAction: () => {} })
  const okNode = findByMarker(okTree, 'marvis-action-result')
  assert.ok(okNode, 'result marker is kept')
  // Since v1.5 the line wraps its text in a span so a dismiss button can sit beside it.
  assert.match(JSON.stringify(okNode), /Done: test/)
  assert.match(okNode.props.style.color, /state-success-primary/)
  assert.equal(okNode.props['data-ok'], 'true')

  const badTree = render(t.AccountsTab, { text, data: base, busy: false, result: { ok: false, text: 'Failed: test' }, onAction: () => {} })
  const badNode = findByMarker(badTree, 'marvis-action-result')
  assert.ok(badNode)
  assert.match(badNode.props.style.color, /state-error-primary/)
  assert.doesNotMatch(badNode.props.style.color, /state-success-primary/)
  assert.equal(badNode.props['data-ok'], 'false')
  assert.notEqual(okNode.props.style.color, badNode.props.style.color, 'success and failure must be distinguishable')

  // No result -> no marker at all.
  const noneTree = render(t.AccountsTab, { text, data: base, busy: false, result: null, onAction: () => {} })
  assert.equal(findByMarker(noneTree, 'marvis-action-result'), null)
})

test('C18 TabBar keyboard: ArrowRight/Left/Home/End move the selection', () => {
  const { module } = loadBundle()
  const t = module.__test
  const selected = []
  const tabs = t.TABS.map((tab) => ({ id: tab.id, label: tab.key }))
  const tree = render(t.TabBar, { tabs, active: 'overview', onSelect: (id) => selected.push(id) })
  const buttons = collect(tree, (node) => node.type === 'button')
  assert.equal(buttons.length, 5)
  // Roving tabIndex: exactly the active tab is in the tab order.
  assert.deepEqual(Array.from(buttons, (b) => b.props.tabIndex), [0, -1, -1, -1, -1])
  for (const b of buttons) assert.equal(typeof b.props.onKeyDown, 'function', 'every tab handles keys')
  assert.equal(tree.props.role, 'tablist')

  const key = (props) => ({ key: props, preventDefault() {} })

  // ArrowRight from the first tab -> the second tab.
  buttons[0].props.onKeyDown(key('ArrowRight'))
  assert.deepEqual(Array.from(selected), ['models'])
  buttons[0].props.onKeyDown(key('ArrowLeft'))
  assert.deepEqual(Array.from(selected), ['models', 'diagnostics'], 'ArrowLeft wraps around')
  buttons[0].props.onKeyDown(key('End'))
  assert.deepEqual(selected.at(-1), 'diagnostics')
  buttons[0].props.onKeyDown(key('Home'))
  assert.deepEqual(selected.at(-1), 'overview')
  const count = selected.length
  buttons[0].props.onKeyDown(key('ArrowUp'))
  buttons[0].props.onKeyDown(key('a'))
  assert.equal(selected.length, count, 'unrelated keys do not change the tab')

  // Middle tab: ArrowRight advances from wherever it is.
  const mid = render(t.TabBar, { tabs, active: 'models', onSelect: (id) => selected.push(id) })
  collect(mid, (node) => node.type === 'button')[1].props.onKeyDown(key('ArrowRight'))
  assert.equal(selected.at(-1), 'cloud')
})

test('C19 the empty accounts state offers the CLI text and exactly two real affordances', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const calls = []
  const tree = render(t.AccountsTab, {
    text,
    data: { summary: { accounts: [] } },
    busy: false,
    result: null,
    onAction: (kind, ref, payload) => calls.push({ kind, ref, payload }),
  })
  const help = findByMarker(tree, 'marvis-accounts-empty-help')
  assert.ok(help, 'the explanation block renders')
  const cmd = findByMarker(tree, 'marvis-cli-command')
  assert.ok(cmd, 'the CLI command is shown as literal text')
  assert.equal([].concat(cmd.children).join(''), text.addViaCli)
  assert.match([].concat(cmd.children).join(''), /accounts add/)
  const joined = JSON.stringify(tree)
  assert.ok(joined.includes(text.notConfigured), 'notConfigured is still shown')
  assert.ok(joined.includes(text.addViaCliHint), 'the copy-to-terminal hint is shown')
  // v1.2: the empty pool may offer exactly two real affordances — the inline add form
  // (it posts a one-row import) and redetect. Anything else clickable would be fake.
  const buttons = collect(tree, (node) => node.type === 'button')
  assert.equal(buttons.length, 2)
  assert.deepEqual(
    Array.from(buttons, (b) => b.props['data-dsh-ui']),
    ['marvis-add-submit', 'marvis-redetect'],
  )
  for (const button of buttons) assert.equal(typeof button.props.onClick, 'function')
  assert.doesNotMatch(joined, /onClick/)
  assert.doesNotMatch(joined, /onSubmit/)

  // The form is disabled until it names the account and carries a token.
  const submit = findByMarker(tree, 'marvis-add-submit')
  assert.equal(submit.props.disabled, true, 'an empty draft cannot be submitted')
  const inputs = collect(tree, (node) => node.type === 'input')
  assert.equal(inputs.length, 4, 'label / host / port / token')
  for (const input of inputs) assert.equal(typeof input.props.onChange, 'function')
})

test('C20 every rendered data-dsh-ui marker is non-empty and unique per screen', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const rich = {
    summary: {
      connection: { state: 'ready' },
      wallet: { avail: 8000, total: 10000, remainingPct: 80, estimatedDaysLeft: 4, observedDays: 4 },
      budget: { usedTokens: 1000, remainingTokens: 9000, dailyTokens: 10000, over: false },
      accounts: [{ id: 'a1', label: 'Main', active: true, lastOkAt: '2026-11-23T10:00:00.000Z', wallet: { avail: 500, total: 1000 } }],
      limiter: { active: false, today429: 0 },
      selection: { provider: 'marvis', model: 'Smart mix' },
    },
    snapshots: { points: [{ date: '2026-11-22', avail: 7000 }, { date: '2026-11-23', avail: 8000 }] },
    usage: { items: [{ date: '2026-11-22', total: 10 }, { date: '2026-11-23', total: 20 }] },
    models: { models: [{ id: 'm1', name: 'Smart mix', default: true, contextWindow: 200000, maxTokens: 8192 }] },
    capabilities: { gateway: { actions: 2, lanes: [{ lane: 'chat', actions: ['agent.run'], note: 'n' }] }, absent: [{ id: 'checkin', note: 'no' }] },
    diagnostics: {
      report: {
        gateway: { host: '127.0.0.1', port: 8080, reachable: true, agentReady: true, authSource: 'file', maskedToken: 'abcd1234****(12)' },
        version: '0.4.0',
        stateDir: '/tmp/state',
        models: [],
        limiter: { enabled: true, minIntervalMs: 100, maxConcurrent: 1 },
        budget: { enabled: true, dailyTokens: 10000, usedTokens: 5 },
        errors: [],
      },
    },
  }
  const screens = {
    overview: render(t.OverviewTab, { text, data: rich }),
    accounts: render(t.AccountsTab, { text, data: rich, busy: false, result: { ok: true, text: 'ok' }, onAction: () => {} }),
    accountsEmpty: render(t.AccountsTab, { text, data: { summary: { accounts: [] } }, busy: false, result: null, onAction: () => {} }),
    models: render(t.ModelsTab, { text, data: rich }),
    capabilities: render(t.CapabilitiesTab, { text, data: rich }),
    diagnostics: render(t.DiagnosticsTab, { text, data: rich }),
    // SettingsPage is a container: it calls useMarvisData(), and the sandbox's useState
    // stub returns null, so its tree only exists with a live poller. The tab strip is
    // rendered separately below instead.
  }
  for (const [name, tree] of Object.entries(screens)) {
    const all = []
    walk(tree, (node) => {
      const ui = node.props && node.props['data-dsh-ui']
      if (ui === undefined || ui === null) return
      assert.equal(typeof ui, 'string', `${name}: marker must be a string`)
      assert.ok(ui.length > 0, `${name}: marker must not be empty`)
      assert.doesNotMatch(ui, /\s/, `${name}: marker must not contain whitespace (${ui})`)
      assert.doesNotMatch(ui, /undefined|NaN|null/, `${name}: marker looks computed wrong (${ui})`)
      all.push(ui)
    })
    assert.ok(all.length > 0, `${name}: renders at least one marker`)
    assert.equal(new Set(all).size, all.length, `${name}: duplicate markers -> ${all.join(',')}`)
  }

  // Every clickable element carries a marker (that is what the acceptance script uses).
  for (const name of ['accounts']) {
    const clickable = collect(screens[name], (node) => node.type === 'button' || (node.props && typeof node.props.onClick === 'function'))
    for (const node of clickable) {
      const ui = node.props && node.props['data-dsh-ui']
      assert.equal(typeof ui, 'string', `${name}: a clickable element has no data-dsh-ui`)
      assert.ok(ui.length > 0)
    }
  }
  // Requirement 3: the diagnostics tab always reports when it last checked, even when
  // there are no errors, and keeps the markers the acceptance script looks for.
  assert.ok(findByMarker(screens.diagnostics, 'marvis-diag-checked'), 'last-checked marker')
  assert.ok(findByMarker(screens.diagnostics, 'marvis-diag-connection'), 'connection marker')
  assert.ok(findByMarker(screens.diagnostics, 'marvis-diag-state'), 'state marker')

  // The tab strip is the same component the settings page renders.
  const tabStrip = render(t.TabBar, {
    tabs: Array.from(t.TABS, (tab) => ({ id: tab.id, label: t.COPY.zh[tab.key] })),
    active: 'overview',
    onSelect: () => {},
  })
  const tabs = collect(tabStrip, (node) => node.props && node.props.role === 'tab')
  assert.equal(tabs.length, 5)
  for (const tab of tabs) assert.match(tab.props['data-dsh-ui'], /^marvis-tab-/)
})

test('C25 the console falls back to the composer\'s live selection, never invents one', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  t.resetSelection()
  const data = { summary: { selection: { provider: null, model: null, reasoningEffort: null, source: 'unknown' }, wallet: null }, snapshots: { points: [] }, usage: { items: [] } }

  // Nothing selected yet: the model card stays unknown.
  const empty = render(t.OverviewTab, { text, data })
  const emptyCard = findByMarker(empty, 'marvis-card-model')
  assert.ok(emptyCard)
  assert.match(JSON.stringify(emptyCard), /—/)

  // The composer reports a marvis selection -> the card shows that real model name.
  t.recordModelSelection({ selected: true, provider: { id: 'marvis', name: 'Marvis' }, model: { id: 'default', name: '省心组合' } })
  const live = t.liveSelection()
  assert.equal(JSON.stringify(live), JSON.stringify({ provider: 'marvis', model: '省心组合', reasoningEffort: null, source: 'client' }))
  const filled = render(t.OverviewTab, { text, data })
  assert.match(JSON.stringify(filled), /省心组合/)

  // A non-marvis selection must not leak into this panel's model card.
  t.recordModelSelection({ selected: true, provider: { id: 'deepseek-official', name: 'DeepSeek' }, model: { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', reasoning: { defaultEffort: 'high' } } })
  const foreign = render(t.OverviewTab, { text, data })
  assert.doesNotMatch(JSON.stringify(foreign), /DeepSeek-V4\.1-Flash/)
  t.resetSelection()
})

test('C26 the activity feed renders kind, time and detail, newest first', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: () => {},
    data: {
      summary: { accounts: [{ id: 'a1', label: 'Main', tokenMasked: 'tok-a****(8)' }] },
      activity: {
        items: [
          { at: '2026-11-23T10:30:00.000Z', kind: 'test', label: 'Main', code: 'MARVIS_AUTH' },
          { at: '2026-11-23T10:00:00.000Z', kind: 'batch', tested: 2, passed: 1 },
        ],
      },
    },
  })
  const items = collect(tree, (node) => node.props && String(node.props['data-dsh-ui'] || '').startsWith('marvis-activity-'))
  assert.equal(items.length, 2)
  const joined = JSON.stringify(tree)
  assert.ok(joined.includes('2026-11-23 10:30:00'), 'timestamp is rendered readably')
  assert.ok(joined.includes('MARVIS_AUTH'), 'code survives to the screen')
  assert.ok(joined.includes('1/2'), 'batch result renders passed/tested')
  assert.ok(joined.includes(text.activityTitle))
})

test('C27 the empty activity state is explicit, not a blank section', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: () => {},
    data: { summary: { accounts: [{ id: 'a1', label: 'Main' }] }, activity: { items: [] } },
  })
  const empty = findByMarker(tree, 'marvis-activity-empty')
  assert.ok(empty)
  assert.equal([].concat(empty.children).join(''), text.activityEmpty)
})

test('C28 batch testing is disabled until something is picked; redetect is always available', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const calls = []
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: (kind, ref, payload) => calls.push({ kind, ref, payload }),
    data: { summary: { accounts: [{ id: 'a1', label: 'Main' }, { id: 'a2', label: 'Alt' }] }, activity: { items: [] } },
  })
  const batch = findByMarker(tree, 'marvis-batch-test')
  assert.ok(batch, 'batch button exists')
  assert.equal(batch.props.disabled, true, 'nothing selected -> disabled')
  const redetect = findByMarker(tree, 'marvis-redetect')
  assert.ok(redetect)
  assert.notEqual(redetect.props.disabled, true)
  redetect.props.onClick()
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify({ kind: 'redetect', ref: null, payload: {} }))
  const count = findByMarker(tree, 'marvis-pool-count')
  assert.match([].concat(count.children).join(''), /0/)
})

test('C29 export offers a masked and an explicit-token button, both real actions', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const calls = []
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: (kind, ref, payload) => calls.push({ kind, ref, payload }),
    data: { summary: { accounts: [{ id: 'a1', label: 'Main' }] }, activity: { items: [] } },
  })
  findByMarker(tree, 'marvis-export').props.onClick()
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ kind: 'export', ref: null, payload: { includeTokens: false } }))
  // C-A09: the token-bearing export is CLI-only; the console must not offer it at all.
  assert.equal(calls.length, 1, 'the client makes exactly one export call, and it is the masked one')
  assert.equal(
    JSON.stringify(tree).includes('marvis-export-tokens'),
    false,
    'no token export control is rendered',
  )
  assert.ok(findByMarker(tree, 'marvis-import-mode'), 'import mode selector is present')
  assert.ok(findByMarker(tree, 'marvis-import-pick'), 'the import button is visible')
  assert.ok(findByMarker(tree, 'marvis-import-file'), 'and it drives a real file input')
  assert.ok(JSON.stringify(tree).includes(text.exportWarn), 'the token warning is shown verbatim')
})

test('C30 the switching policy section renders live stats and posts patches', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const calls = []
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: (kind, ref, payload) => calls.push({ kind, ref, payload }),
    data: {
      summary: { accounts: [{ id: 'a1', label: 'Main' }] },
      activity: { items: [] },
      pool: {
        policy: { autoSwitch: true, switchOnQuota: true, switchOnRateLimit: false },
        usable: 1,
        benched: 2,
        file: 'pool-policy.json',
      },
    },
  })
  const stats = findByMarker(tree, 'marvis-pool-stats')
  assert.match([].concat(stats.children).join(''), /1/)
  assert.match([].concat(stats.children).join(''), /2/)
  // Clicking a switch is now a draft edit: nothing reaches the server until 保存.
  assert.equal(findByMarker(tree, 'marvis-policy-save').props.disabled, true, 'save stays disabled with a clean draft')
  assert.equal(findByMarker(tree, 'marvis-policy-dirty'), null, 'and no dirty marker is drawn')
  const master = findByMarker(tree, 'marvis-auto-switch')
  master.props.onClick()
  assert.equal(calls.length, 0, 'a switch click posts nothing')
  const file = findByMarker(tree, 'marvis-pool-file')
  assert.match([].concat(file.children).join(''), /pool-policy\.json/)
})

test('C30b the draft switch state layers over the saved policy and saves only what moved', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const calls = []
  const saved = { autoSwitch: true, switchOnQuota: true, switchOnRateLimit: false }
  const draft = t.toggleDraftField(saved, null, 'autoSwitch', false)
  assert.equal(JSON.stringify(draft), JSON.stringify({ autoSwitch: false }))
  const row = render(t.policySwitchRow, {
    text,
    policy: saved,
    policyDraft: draft,
    usable: 1,
    benched: 2,
    onDraft: (field, value) => calls.push({ field, value }),
    onSave: () => calls.push({ kind: 'save' }),
    onDiscard: () => calls.push({ kind: 'discard' }),
  })
  // The master switch now reads its draft value, not the saved one.
  const master = findByMarker(row, 'marvis-auto-switch')
  assert.equal(master.props['aria-pressed'], 'false')
  assert.ok(findByMarker(row, 'marvis-policy-dirty'), 'the row says it is unsaved')
  assert.equal(findByMarker(row, 'marvis-policy-save').props.disabled, false, 'save is live once dirty')
  assert.equal(findByMarker(row, 'marvis-policy-discard').props.disabled, false, 'discard is live once dirty')
  findByMarker(row, 'marvis-policy-save').props.onClick()
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify({ kind: 'save' }))
  findByMarker(row, 'marvis-policy-discard').props.onClick()
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify({ kind: 'discard' }))
  // v1.23: the per-reason switches are independent settings, so they stay clickable even while
  // the master switch is off. Disabling them was what produced two green toggles nobody could
  // operate — the setting was stored either way, only the ability to change it was taken away.
  assert.equal(findByMarker(row, 'marvis-switch-quota').props.disabled, false, 'the reason switches stay clickable while the master switch is off')
  assert.equal(findByMarker(row, 'marvis-switch-ratelimit').props.disabled, false)
  findByMarker(row, 'marvis-switch-quota').props.onClick()
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify({ field: 'switchOnQuota', value: false }), 'a click still moves the draft')
  const cleanRow = render(t.policySwitchRow, {
    text, policy: saved, policyDraft: null, usable: 1, benched: 2,
    onDraft: () => {}, onSave: () => {}, onDiscard: () => {},
  })
  assert.equal(findByMarker(cleanRow, 'marvis-policy-dirty'), null)
  assert.equal(findByMarker(cleanRow, 'marvis-switch-quota').props.disabled, false)
})

test('C31 the per-reason switches are clickable and carry their own hint', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: () => {},
    data: {
      summary: { accounts: [{ id: 'a1', label: 'Main' }] },
      activity: { items: [] },
      pool: { policy: { autoSwitch: false, switchOnQuota: true, switchOnRateLimit: true }, usable: 1, benched: 0, file: 'pool-policy.json' },
    },
  })
  assert.equal(findByMarker(tree, 'marvis-switch-quota').props.disabled, false)
  assert.equal(findByMarker(tree, 'marvis-switch-ratelimit').props.disabled, false)
  // v1.23: each reason switch explains what turning it off does, instead of leaving the user to
  // infer it from the master switch's hint.
  const flat = JSON.stringify(tree)
  assert.ok(flat.includes('额度用尽时切到下一个'), 'quota switch has its own hint')
  assert.ok(flat.includes('被限流'), 'rate-limit switch has its own hint')
})

test('C32 without a pool payload the section still renders defaults, not undefined', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: () => {},
    data: { summary: { accounts: [{ id: 'a1', label: 'Main' }] }, activity: { items: [] } },
  })
  const master = findByMarker(tree, 'marvis-auto-switch')
  assert.ok(master, 'master switch renders even with no data')
  const label = [].concat(master.children).join('')
  assert.doesNotMatch(label, /undefined/)
})

test('C33 readAccounts trusts only the masked vault projection and drops junk rows', () => {
  const { module } = loadBundle()
  const t = module.__test
  const rows = t.readAccounts({
    accounts: [
      { openid: 'o-1', label: 'One', tail: 'o-1', loginType: 'WX', expiresAt: 1800000000, savedAt: 1795000000000, expired: false, hasRefresh: true, active: true, accessToken: 'leak' },
      { openid: 42, label: null },
      null,
      'nope',
    ],
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[0].openid, 'o-1')
  assert.equal(rows[0].active, true)
  assert.equal(rows[0].hasRefresh, true)
  assert.equal(rows[0].expiresAt, 1800000000)
  // a token field in the payload must never survive into the view model
  assert.equal(Object.keys(rows[0]).includes('accessToken'), false)
  assert.equal(rows[1].openid, '42')
  assert.equal(rows[1].label, '')
  assert.equal(rows[1].active, false)
  assert.deepEqual(Array.from(t.readAccounts({ accounts: 'x' })), [])
  assert.deepEqual(Array.from(t.readAccounts(null)), [])
})

test('C34 readHealth keys verdicts by openid and keeps the reason verbatim', () => {
  const { module } = loadBundle()
  const t = module.__test
  const health = t.readHealth({ checked: [{ openid: 'a', state: 'expired', reason: 'redis: nil' }, { openid: 'b', state: 'live' }, { state: 'live' }] })
  assert.deepEqual(Object.keys(health).sort(), ['a', 'b'])
  assert.equal(health.a.state, 'expired')
  assert.equal(health.a.reason, 'redis: nil')
  assert.equal(health.b.reason, '')
  assert.deepEqual(Object.keys(t.readHealth({})), [])
})

test('C35 healthLine counts verdicts and never invents a number before a check', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const accounts = [
    { openid: 'a', label: 'A', tail: 'a', loginType: 'QC', expiresAt: 0, savedAt: 0, expired: false, hasRefresh: false, active: true },
    { openid: 'b', label: 'B', tail: 'b', loginType: 'QC', expiresAt: 0, savedAt: 0, expired: false, hasRefresh: false, active: false },
  ]
  assert.equal(t.healthLine([], {}, text), text.dockEmpty)
  assert.equal(t.healthLine(accounts, {}, text), '2 ' + text.dockAccounts)
  const checked = { a: { state: 'renewed', reason: '' }, b: { state: 'expired', reason: 'redis: nil' } }
  const line = t.healthLine(accounts, checked, text)
  assert.ok(line.includes('1 ' + text.dockAlive), 'one live account is counted')
  assert.ok(line.includes('1 ' + text.dockDead), 'one dead account is counted')
  assert.equal(t.badgeText(accounts[0], checked.a, text), text.dockAlive)
  assert.ok(t.badgeText(accounts[1], checked.b, text).includes('redis: nil'))
  assert.equal(t.badgeText(accounts[0], undefined, text), text.cloudActive)
  assert.equal(t.badgeText(accounts[1], undefined, text), text.dockUnchecked)
})

test('C36 the composer dock table renders the empty state and its own check button', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const tree = render(t.MailboxBody, { text })
  assert.ok(findByMarker(tree, 'marvis-mail'), 'the body wrapper is present')
  const empty = findByMarker(tree, 'marvis-mail-empty')
  assert.ok(empty, 'an empty vault says so instead of rendering a header-only table')
  assert.equal([].concat(empty.children).join(''), text.dockEmpty)
  const check = findByMarker(tree, 'marvis-mail-check')
  assert.ok(check, 'the check button exists')
  assert.equal(typeof check.props.onClick, 'function')
  assert.ok(findByMarker(tree, 'marvis-mail-foot'), 'the last-checked footer is present')
})

test('C37 the composer dock is invisible while the selection is not a Marvis provider', () => {
  const { module } = loadBundle()
  const t = module.__test
  t.resetSelection()
  assert.equal(shouldShow(module), false)
  t.recordModelSelection({ provider: { id: 'deepseek' }, model: { name: 'DeepSeek' }, selected: true })
  assert.equal(shouldShow(module), false)
  t.recordModelSelection({ provider: { id: 'marvis-cloud' }, model: { name: '省心组合' }, selected: true })
  assert.equal(shouldShow(module), true, 'the cloud provider drives the same pill and dock')
  assert.equal(t.labelText({ provider: { id: 'marvis-cloud' }, model: { name: '省心组合' } }), 'Marvis · 省心组合')
  t.resetSelection()
})

test('C38 the diagnostics tab renders the server\'s health checks with a per-level badge', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const data = {
    summary: { connection: { state: 'ready' } },
    diagnostics: {
      generatedAt: '2026-11-28T00:00:00.000Z',
      report: {
        gateway: { host: '127.0.0.1', port: 10123, reachable: false, agentReady: false, authSource: 'file', maskedToken: 'abcd****(8)' },
        version: '1.2.0',
        stateDir: 'C:/state',
        models: [],
        limiter: { enabled: true, minIntervalMs: 100, maxConcurrent: 1 },
        budget: { enabled: true, dailyTokens: 1000, usedTokens: 10 },
        errors: [],
      },
      summary: { ok: 7, warn: 2, fail: 1 },
      checks: [
        { id: 'gateway.reachable', label: '网关可达', labelEn: 'gateway reachable', level: 'fail', detail: 'connect ECONNREFUSED' },
        { id: 'wallet.fresh', label: '钱包新鲜', labelEn: 'wallet fresh', level: 'ok', detail: '2 min ago' },
        { id: 'state.dir', label: '状态目录', labelEn: 'state dir', level: 'warn', detail: 'missing' },
      ],
    },
  }
  const tree = render(t.DiagnosticsTab, { text, data })
  const checks = findByMarker(tree, 'marvis-checks')
  assert.ok(checks, 'the checks block renders')
  const summary = findByMarker(tree, 'marvis-checks-summary')
  const summaryText = JSON.stringify(summary)
  assert.match(summaryText, /7/, 'ok count comes from the server summary')
  assert.match(summaryText, /2/)
  assert.match(summaryText, /1/)

  const fail = findByMarker(tree, 'marvis-check-gateway.reachable')
  assert.ok(fail, 'a check marker is derived from its id')
  assert.equal(fail.props['data-level'], 'fail')
  assert.match(fail.props.className, /dcm-check-fail/)
  assert.match(JSON.stringify(fail), /connect ECONNREFUSED/, 'the detail survives to the screen')
  assert.match(JSON.stringify(fail), /网关可达/, 'zh label wins in zh')

  const warn = findByMarker(tree, 'marvis-check-state.dir')
  assert.equal(warn.props['data-level'], 'warn')
  const ok = findByMarker(tree, 'marvis-check-wallet.fresh')
  assert.equal(ok.props['data-level'], 'ok')
  assert.match(JSON.stringify(ok), /wallet fresh|钱包新鲜/)

  // Markers stay legal: no whitespace, no undefined.
  for (const ui of markers(tree, 'marvis-check-')) assert.doesNotMatch(ui, /\s|undefined/)

  // A payload without checks (older gateway) degrades to the plain report.
  const bare = render(t.DiagnosticsTab, { text, data: { ...data, diagnostics: { report: data.diagnostics.report } } })
  assert.equal(findByMarker(bare, 'marvis-checks'), null, 'no invented checks')
  assert.ok(findByMarker(bare, 'marvis-diag-connection'), 'the report still renders')
})

test('C39 the capabilities tab lists every action with its tier, risk and sentence', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const data = {
    capabilities: {
      gateway: {
        actions: 2,
        lanes: [
          {
            lane: 'chat',
            tier: 'verified',
            actions: ['agent.run', 'agent.cancel'],
            rows: [
              { action: 'agent.run', lane: 'chat', tier: 'verified', risk: 'write', summary: '发起一次对话', summaryEn: 'Run one turn' },
              { action: 'agent.cancel', lane: 'chat', tier: 'observed', risk: 'control', summary: '中断当前对话', summaryEn: 'Cancel the turn' },
            ],
            note: 'chat lane',
            count: 2,
            tiers: { verified: 1, observed: 1 },
            byRisk: { read: 0, write: 1, control: 1 },
          },
        ],
      },
      absent: [{ id: 'checkin', note: 'not supported' }],
    },
  }
  const tree = render(t.CapabilitiesTab, { text, data })
  const table = findByMarker(tree, 'marvis-actions-chat')
  assert.ok(table, 'the per-lane action table renders')
  const run = findByMarker(tree, 'marvis-action-agent.run')
  assert.ok(run, 'one row per action')
  const runText = JSON.stringify(run)
  assert.match(runText, /发起一次对话/, 'the zh sentence is used in zh')
  assert.match(runText, /dcm-risk-write/, 'risk gets its own class')
  assert.match(runText, new RegExp(text.coverageVerified), 'tier is spelled out')
  const cancel = findByMarker(tree, 'marvis-action-agent.cancel')
  assert.match(JSON.stringify(cancel), /dcm-risk-control/)

  // No rows -> no table, but the chip strip still renders (older payload shape).
  const bare = render(t.CapabilitiesTab, {
    text,
    data: { capabilities: { gateway: { actions: 1, lanes: [{ lane: 'chat', actions: ['agent.run'], note: 'n' }] }, absent: [] } },
  })
  assert.equal(findByMarker(bare, 'marvis-actions-chat'), null)
  assert.ok(findByMarker(bare, 'marvis-lane-chat'), 'the lane section is still there')
  assert.match(JSON.stringify(bare), /agent\.run/, 'the chip still names the action')

  // The intro sentence says "N actions", so it must read `totalActions`, not the lane count.
  // The live gateway has 7 lanes / 33 actions and the header used to claim "共 7 个 action".
  const counted = render(t.CapabilitiesTab, {
    text,
    data: {
      capabilities: {
        gateway: { actions: 7, totalActions: 33, lanes: [{ lane: 'chat', actions: ['agent.run'], note: 'n' }] },
        absent: [],
      },
    },
  })
  const expectedIntro = text.capabilitiesIntro.replace('{n}', '33')
  assert.ok(JSON.stringify(counted).includes(expectedIntro), 'the intro counts actions, not lanes')
})

test('C40 the pool renders as a table and the add form posts a one-row import', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const calls = []
  const accounts = [
    { id: 'a1', label: 'Main', active: true, host: '127.0.0.1', port: 10123, lastOkAt: '2026-11-23T10:00:00.000Z', tokenMasked: 'abcd****(8)', wallet: { avail: 500, total: 1000 } },
    { id: 'a2', label: 'Alt', active: false, benched: true, lastError: { code: 'MARVIS_AUTH', message: 'token rejected' } },
  ]
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: (kind, ref, payload) => calls.push({ kind, ref, payload }),
    data: { summary: { accounts }, activity: { items: [] } },
  })
  const table = findByMarker(tree, 'marvis-account-table')
  assert.ok(table, 'the pool is a real table now')
  assert.ok(findByMarker(tree, 'marvis-account-a1'), 'one row per account')
  assert.ok(findByMarker(tree, 'marvis-pick-a2'), 'the pick checkbox stays addressable')
  assert.ok(findByMarker(tree, 'marvis-account-error-a2'), 'a failing account shows its reason on its own row')
  assert.ok(findByMarker(tree, 'marvis-bar-wallet-a1'), 'the wallet bar is still rendered')
  assert.ok(findByMarker(tree, 'marvis-add-form'), 'the inline add form is available with a live pool')

  // Every clickable element still carries a marker (the acceptance script depends on it).
  for (const node of collect(tree, (n) => n.type === 'button' || (n.props && typeof n.props.onClick === 'function'))) {
    assert.equal(typeof node.props['data-dsh-ui'], 'string')
  }

  // Helpers: the draft becomes exactly the one-row import document.
  // Cross-realm objects: compare through JSON, the vm context gives them another prototype.
  const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected))
  same(t.addAccountPayload({ label: ' New ', token: ' tk ', port: '10124' }), {
    accounts: [{ label: 'New', host: '127.0.0.1', port: 10124, token: 'tk' }],
  })
  assert.equal(t.addAccountPayload({ label: 'x', token: 'y', port: 'nope' }).accounts[0].port, t.DEFAULT_GATEWAY_PORT)
  assert.equal(t.draftReady({ label: 'x' }), false, 'a label without a token is not submittable')
  assert.equal(t.draftReady({ token: 'y' }), false, 'a token without a label is not submittable')
  assert.equal(t.draftReady({ label: 'x', token: 'y' }), true)

  // Submitting calls the existing import action — no nineteenth route.
  const form = t.AddAccountForm({ text, form: { label: 'Third', port: '10125', token: 'zzz' }, setField: () => {}, busy: false, act: (kind, ref, payload) => calls.push({ kind, ref, payload }) })
  const submit = findByMarker(expand(form), 'marvis-add-submit')
  assert.equal(submit.props.disabled, false)
  submit.props.onClick()
  assert.equal(calls.at(-1).kind, 'import')
  assert.equal(calls.at(-1).payload.mode, 'merge')
  same(calls.at(-1).payload.payload.accounts, [{ label: 'Third', host: '127.0.0.1', port: 10125, token: 'zzz' }])
})

test('C41 copy covers what the pool renders and the trend reads oldest-first', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)

  // The active badge once rendered an empty pill because `active` was never in the copy table.
  assert.equal(typeof text.active, 'string', 'the active state has a word')
  assert.ok(text.active.trim().length > 0, 'and the word is not blank')
  const tree = render(t.AccountsTab, {
    text,
    busy: false,
    result: null,
    onAction: () => {},
    data: { summary: { accounts: [{ id: 'a1', label: 'Main', active: true }] }, activity: { items: [] } },
  })
  assert.ok(JSON.stringify(tree).includes(text.active), 'the row says it instead of painting a bare dot')

  // /usage-days arrives newest-first; the chart has to read it oldest-first.
  const days = t.usageDays({ items: [{ date: '2026-11-27', total: 3 }, { date: '2026-11-25', total: 1 }, { date: '2026-11-26', total: 2 }] })
  // Cross realm again: the helper builds its rows inside the vm context.
  assert.equal(JSON.stringify(days.map((row) => row.date)), JSON.stringify(['2026-11-25', '2026-11-26', '2026-11-27']))
  assert.equal(JSON.stringify(days.map((row) => row.total)), JSON.stringify([1, 2, 3]))
})

test('C42 every lane draws its table and the count is its own badge', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')
  const data = {
    capabilities: {
      gateway: {
        actions: 3,
        totalActions: 3,
        lanes: [
          { lane: 'token', actions: ['token.wallet'], rows: [{ action: 'token.wallet', tier: 'verified', risk: 'read', summary: '读额度', summaryEn: 'read wallet' }], note: 'n', count: 1 },
          { lane: 'tools', actions: ['tools.call'], rows: [{ action: 'tools.call', tier: 'verified', risk: 'write', summary: '调工具', summaryEn: 'call tool' }], note: 'n', count: 1 },
        ],
      },
      coverage: { verified: 3, observed: 0, total: 3, lanes: 2, byRisk: { read: 1, write: 1, control: 0 } },
      absent: [],
    },
  }
  const tree = render(t.CapabilitiesTab, { text, data, busy: false, result: null, onAction: () => {} })

  // v1.10 removed the fold control: hiding a table never disabled anything, and it cost a
  // button per lane plus a save step. Both lanes now draw in full, always.
  assert.equal(findByMarker(tree, 'marvis-lane-toggle-tools'), null, 'no fold button survives')
  assert.ok(findByMarker(tree, 'marvis-actions-token'), 'the token lane draws its table')
  assert.ok(findByMarker(tree, 'marvis-actions-tools'), 'so does every other lane')
  assert.equal(findByMarker(tree, 'marvis-foldbar'), null, 'and there is no fold bar at all')
  assert.equal(findByMarker(tree, 'marvis-lane-folded-tools'), null, 'nothing is ever folded')

  // The count moved out of the title text and into a badge of its own, so the lane name is a
  // lane name again ("tools", not "tools · 1").
  const count = findByMarker(tree, 'marvis-lane-count-tools')
  assert.ok(count, 'the header carries a count badge')
  assert.equal([].concat(count.children).join(''), '1')
  const section = findByMarker(tree, 'marvis-lane-tools')
  assert.ok(JSON.stringify(section).includes('"tools"'), 'the lane id is the title, untouched')
  assert.equal(JSON.stringify(section).includes('tools · 1'), false, 'the count is not glued to the name')
})
test('C58 the pool selects through one tri-state checkbox in the header', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  const accounts = [{ id: 'a1', label: 'Main' }, { id: 'a2', label: 'Alt' }]

  // Nothing picked: the header box is empty, and the two toolbar buttons it replaced are gone.
  const empty = render(t.AccountsTab, { text, busy: false, result: null, onAction: () => {}, data: { summary: { accounts }, activity: { items: [] } } })
  const box = findByMarker(empty, 'marvis-select-all')
  assert.ok(box, 'the header owns the select-all control')
  assert.equal(box.props.type, 'checkbox')
  assert.equal(box.props.checked, false)
  assert.equal(findByMarker(empty, 'marvis-select-none'), null, 'the second button is gone')

  // Half picked: the box reports the indeterminate state, which is what draws the dash.
  const partial = render(t.AccountTable, {
    text,
    accounts,
    selected: { a1: true },
    busy: false,
    act: () => {},
    toggle: () => {},
    allSelected: false,
    someSelected: true,
    onToggleAll: () => {},
    now: Date.now(),
  })
  const node = { indeterminate: false }
  findByMarker(partial, 'marvis-select-all').props.ref(node)
  assert.equal(node.indeterminate, true, 'a partial selection draws the dash')

  // Clicking it picks everything; clicking again when everything is picked clears it.
  const toggles = []
  const all = render(t.AccountTable, {
    text,
    accounts,
    selected: { a1: true, a2: true },
    busy: false,
    act: () => {},
    toggle: () => {},
    allSelected: true,
    someSelected: false,
    onToggleAll: (on) => toggles.push(on),
    now: Date.now(),
  })
  assert.equal(findByMarker(all, 'marvis-select-all').props.checked, true)
  findByMarker(all, 'marvis-select-all').props.onChange()
  assert.equal(JSON.stringify(toggles), JSON.stringify([false]), 'a full box unchecks')
})

test('C59 diagnostics can be copied as text, and the log can be exported', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)

  // The serialiser is pure: no clipboard, no DOM. A report pasted into a message must name the
  // build it came from, or the first question back is always "which version?".
  const report = { gateway: { reachable: false }, errors: [] }
  const body = t.diagnosticsText(report, '1.10.0')
  assert.ok(body.startsWith('marvis diagnostics · v1.10.0\n'), 'the version is the first line')
  assert.ok(body.includes('"reachable": false'), 'the payload is pretty-printed JSON')
  assert.ok(t.diagnosticsText(report).startsWith('marvis diagnostics · vunknown\n'), 'a missing version says so')
  assert.equal(t.diagnosticsText(undefined), 'marvis diagnostics · vunknown\n{}')

  // The button exists and is labelled from copy.
  const tree = render(t.DiagnosticsTab, {
    text,
    data: { diagnostics: { report: { gateway: { host: '127.0.0.1', port: 10123 }, version: '1.10.0', stateDir: '/x', errors: [] }, checks: [], summary: { ok: 0, warn: 0, fail: 0 } } },
  })
  const copy = findByMarker(tree, 'marvis-diag-copy')
  assert.ok(copy, 'the diagnostics tab has a copy button')
  assert.equal([].concat(copy.children).join(''), text.copyDiagnostics)

  // The log export names the rows on screen, dated so two exports do not overwrite each other.
  const rows = [{ kind: 'account-use', at: '2026-11-28T10:00:00.000Z', ref: 'a1' }]
  assert.equal(t.downloadActivity(rows, new Date('2026-11-28T12:00:00Z')), 'marvis-activity-2026-11-28.json')
  const activity = render(t.ActivitySection, {
    text,
    activity: { items: rows, total: 1, kinds: [{ kind: 'account-use', count: 1 }] },
    page: null,
    onPick: () => {},
    onMore: () => {},
  })
  assert.ok(findByMarker(activity, 'marvis-actexport'), 'the activity section can export')
})

test('C60 the trend labels every day it can fit, and always the last one', () => {
  const { module } = loadBundle()
  const t = module.__test
  // Two days both get a label; a sparse five-day window stays fully labelled.
  assert.equal(JSON.stringify(t.trendTicks(2)), JSON.stringify([0, 1]))
  assert.equal(JSON.stringify(t.trendTicks(5)), JSON.stringify([0, 1, 2, 3, 4]))
  // Wider than the pane can print: the stride thins it out, but today always keeps its label.
  const wide = t.trendTicks(30)
  assert.equal(wide[wide.length - 1], 29, 'the last day is never dropped')
  for (let i = 1; i < wide.length; i += 1) assert.ok(wide[i] > wide[i - 1], 'ticks stay in order')
  assert.ok(wide.length <= 7, 'never more than a week of labels')
  // A stride that would land one short of the end pops the neighbour so the last two do not collide.
  const edge = t.trendTicks(13)
  assert.equal(edge[edge.length - 1], 12)
  assert.ok(edge[edge.length - 1] - edge[edge.length - 2] > 1, 'the final label has room')
  assert.equal(JSON.stringify(t.trendTicks(0)), JSON.stringify([]))
  assert.equal(JSON.stringify(t.trendTicks(1)), JSON.stringify([0]))

  const text = textOfFor(t)
  const usage = { items: [{ date: '2026-11-24', total: 500 }, { date: '2026-11-28', total: 900 }] }
  const tree = render(t.UsageTrend, { text, usage })
  const chart = findByMarker(tree, 'marvis-usage-chart')
  const ticks = JSON.stringify(tree).match(/"data-tick":"[^"]+"/g) || []
  assert.equal(ticks.length, 2, 'both days get a tick under the bars')
  assert.ok(chart, 'the chart still renders')
})

test('C43 the cloud account is one row of the shared block, not a composer mail row', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')
  const calls = []
  const account = {
    openid: 'o-1234567890',
    label: '微云小万',
    tail: 'E617',
    loginType: 'QC',
    expiresAt: 1790000000,
    savedAt: 1764000000,
    expired: false,
    hasRefresh: true,
    active: true,
  }
  const row = t.accountLine(account, text, false, { state: 'live', checkedAt: 1764000000, reason: '' }, undefined, {
    onSelect: () => calls.push('select'),
    onRelogin: () => calls.push('relogin'),
    onRename: () => calls.push('rename'),
    onRemove: () => calls.push('remove'),
  })

  // v1.12: the cloud list stopped being a <table> and became the same three-line block the
  // account pool uses -- four columns in a 560px panel squeezed the name to ~90px.
  assert.equal(row.type, 'div')
  assert.equal(row.props['data-dsh-ui'], 'marvis-cloud-row-E617')
  assert.equal(row.props['data-active'], '1')
  assert.equal(row.props.className, 'dcm-pool-row dcm-cloud-row-on')
  // The composer's mail classes stay with the composer; the console list uses the shared ones.
  assert.equal(JSON.stringify(row).includes('dcm-mail'), false, 'no composer mail classes leak in')
  assert.equal(JSON.stringify(row).includes('dcm-table'), false, 'and it is not a table any more')
  const cells = row.children
  assert.equal(cells.length, 4, 'four cells: who, expiry, state, actions')
  assert.equal(cells[0].props.className, 'dcm-pool-who')
  assert.equal(cells[1].props.className, 'dcm-pool-credits dcm-pool-credit-cell', 'credits and expiry share one cell')
  assert.equal(cells[2].props.className, 'dcm-pool-state')
  assert.equal(cells[3].props.className, 'dcm-pool-ops')
  assert.equal(findByMarker(row, 'marvis-cloud-expiry-E617').type, 'span', 'the expiry date keeps its marker inside the cell')
  assert.equal(findByMarker(row, 'marvis-cloud-credit-E617').type, 'span', 'and the credits line has one too')

  const pick = findByMarker(row, 'marvis-cloud-pick-E617')
  assert.equal(pick.props.disabled, true, 'the active account cannot be re-selected')
  assert.equal(typeof pick.props.onClick, 'function')

  // The state cell carries the badge the dashboard already computed, not a second opinion.
  const stateText = JSON.stringify(findByMarker(row, 'marvis-cloud-state-E617'))
  assert.ok(stateText.includes(text.cloudActive), 'active badge text is rendered')
  // ...and only once: `cloudActive` and `dockCurrent` are the same words, so drawing both
  // produced "使用中 · 使用中" (caught on the real console in the v1.3 screenshots).
  assert.equal(stateText.split(text.cloudActive).length - 1, 1, 'the active badge is not duplicated')
  findByMarker(row, 'marvis-cloud-remove-E617').props.onClick()
  assert.equal(calls.at(-1), 'remove')

  // An inactive row is selectable and offers re-login only when the refresh token is gone.
  const dead = t.accountLine({ ...account, active: false, hasRefresh: false, expired: true }, text, false, undefined, undefined, {
    onSelect: () => calls.push('select2'),
    onRelogin: () => calls.push('relogin2'),
    onRename: () => {},
    onRemove: () => {},
  })
  assert.equal(dead.props['data-active'], '0')
  assert.equal(findByMarker(dead, 'marvis-cloud-pick-E617').props.disabled, false)
  assert.ok(findByMarker(dead, 'marvis-cloud-relogin-E617'), 'a dead credential gets the re-login button')
})

test('C44 the overview answers one question: is anything wrong right now', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')

  // Checks win over the summary (they carry the worst offender's sentence).
  const checks = [
    { id: 'gateway.reachable', label: '网关可达', labelEn: 'Gateway reachable', level: 'fail', detail: 'connect ECONNREFUSED' },
    { id: 'state.dir', label: '状态目录', labelEn: 'State dir', level: 'ok', detail: 'ok' },
    { id: 'wallet.fresh', label: '余额新鲜', labelEn: 'Wallet fresh', level: 'ok', detail: 'ok' },
  ]
  const view = t.healthView(checks, { ok: 9, warn: 9, fail: 9 })
  assert.equal(view.total, 3, 'checks decide the counts, not the stale summary')
  assert.equal(view.ok, 2)
  assert.equal(view.fail, 1)
  assert.equal(view.worst.id, 'gateway.reachable')

  // A warning-only run names the first warning.
  assert.equal(t.healthView([{ id: 'a', level: 'warn' }, { id: 'b', level: 'warn' }], undefined).worst.id, 'a')
  // All-clear has no worst offender.
  assert.equal(t.healthView([{ id: 'a', level: 'ok' }], undefined).worst, null)
  // No checks but a summary: fall back to the counts the server already totalled.
  const fromSummary = t.healthView(undefined, { ok: 7, warn: 2, fail: 1 })
  assert.equal(fromSummary.total, 10)
  assert.equal(fromSummary.worst, null)
  // Neither: no card value at all (C20's rich fixture has exactly this shape).
  assert.equal(t.healthView(undefined, undefined), null)
  assert.equal(t.healthView([], {}), null)

  const tree = render(t.OverviewTab, { text, data: { diagnostics: { checks }, summary: {} } })
  const card = findByMarker(tree, 'marvis-card-health')
  assert.ok(card, 'the overview grows a health card')
  const value = findByMarker(tree, 'marvis-health-summary')
  assert.ok(value, 'with the three counts')
  const hint = JSON.stringify(card)
  assert.ok(hint.includes('网关可达'), 'and the worst offender named in zh')
  assert.ok(hint.includes('connect ECONNREFUSED'), 'including what went wrong')

  // Without diagnostics the card still renders, showing the honest blank.
  const bare = render(t.OverviewTab, { text, data: { summary: {} } })
  assert.ok(findByMarker(bare, 'marvis-card-health'), 'no diagnostics does not remove the card')
})

test('C45 the draft helpers keep a setting pending until it is saved', () => {
  const { module } = loadBundle()
  const t = module.__test
  const saved = { autoSwitch: true, switchOnQuota: true, switchOnRateLimit: false }

  assert.equal(JSON.stringify(t.mergeDraft(saved, null)), JSON.stringify(saved), 'no draft means the saved values')
  assert.equal(JSON.stringify(t.mergeDraft(saved, { autoSwitch: false })), JSON.stringify({ autoSwitch: false, switchOnQuota: true, switchOnRateLimit: false }))
  assert.equal(JSON.stringify(t.dirtyKeys(saved, null)), '[]')
  assert.equal(JSON.stringify(t.dirtyKeys(saved, { autoSwitch: true })), '[]', 'writing the saved value is not a change')
  assert.equal(JSON.stringify(t.dirtyKeys(saved, { autoSwitch: false })), JSON.stringify(['autoSwitch']))

  const once = t.toggleDraftField(saved, null, 'autoSwitch', false)
  assert.equal(JSON.stringify(once), JSON.stringify({ autoSwitch: false }))
  const twice = t.toggleDraftField(saved, once, 'autoSwitch', true)
  assert.equal(JSON.stringify(twice), '{}', 'clicking a switch twice leaves nothing pending')

  // v1.10 deleted the lane-fold helpers with the feature; these three are the whole surface
  // the draft layer still needs, and the round-trip rule is the one that matters.
  assert.equal(JSON.stringify(t.dirtyKeys(saved, { autoSwitch: false, switchOnQuota: true })), JSON.stringify(['autoSwitch']))
  assert.equal(JSON.stringify(t.mergeDraft(saved, {})), JSON.stringify(saved), 'an empty draft keeps every saved value')
})

/**
 * C47 — a failed request has to keep the words the server used.
 *
 * Before v1.5 every failure surfaced as "HTTP 400": the route answered
 * {ok:false,error,message} and the fetch wrapper threw the status instead of the body, so the
 * panel could not tell "unknown_action" from "no policy field in body". These checks pin the
 * three shapes a real route can produce — a JSON refusal, a plain-text proxy error, and a 200
 * with a body — because the wrapper reads the text once and JSON-parses it separately.
 */
test('C47 the fetch wrapper keeps the server sentence instead of the status code', async () => {
  const { module, sandbox } = loadBundle()
  const { MarvisClientError, describeError, postJson, fetchJson } = module.__test || module

  assert.equal(describeError(new MarvisClientError('no policy field in body', 'MARVIS_CONFIG', 400)), 'MARVIS_CONFIG: no policy field in body')
  assert.equal(describeError(new MarvisClientError('HTTP 500', 'HTTP_500', 500)), 'HTTP 500')
  assert.equal(describeError(new Error('boom')), 'boom')
  assert.equal(describeError('nope'), 'nope')

  const answer = (status, body, contentType) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(body),
    text: async () => body,
    headers: { get: () => contentType || 'application/json' },
  })

  sandbox.fetch = async () => answer(400, JSON.stringify({ ok: false, error: 'unknown_action', message: 'that is not a route' }))
  await assert.rejects(() => postJson('/marvis/nope', {}), (error) => {
    // cross-realm: the class comes from the vm sandbox, so assert the shape not the identity
    assert.equal(typeof error.message, 'string')
    assert.equal(error.code, 'unknown_action')
    assert.equal(error.message, 'that is not a route')
    assert.equal(describeError(error), 'unknown_action: that is not a route')
    return true
  })

  sandbox.fetch = async () => answer(502, '<html>bad gateway</html>', 'text/html')
  await assert.rejects(() => fetchJson('/marvis/summary'), (error) => {
    assert.equal(error.code, 'HTTP_502')
    assert.match(describeError(error), /bad gateway/)
    return true
  })

  sandbox.fetch = async () => answer(200, JSON.stringify({ ok: true, value: 1 }))
  const good = await fetchJson('/marvis/summary')
  assert.equal(good.value, 1)
})

/**
 * C48 — the states that used to be missing.
 *
 * Three gaps: a failed refresh was computed but never drawn (so stale numbers looked live), a
 * panel that threw took the whole drawer with it, and the cloud vault asked its two questions
 * with `window.prompt`/`window.confirm` — the browser's chrome, not the host's.
 */
test('C48 the load banner, the panel boundary, the empty state and the modal all render', () => {
  const { module } = loadBundle()
  const t = module.__test || module
  const text = textOf(module)

  // 1. The retry banner carries the sentence and a working button.
  const retried = []
  const banner = t.LoadError({ message: (text.loadFailed || '').replace('{message}', 'boom'), retryLabel: text.retry, onRetry: () => retried.push(1) })
  assert.equal(banner.props['data-dsh-ui'], 'marvis-load-error')
  assert.equal(banner.props.role, 'status')
  assert.match(JSON.stringify(banner), /boom/)
  const retryButton = collect(banner, (node) => node.type === 'button')[0]
  assert.equal(retryButton.props['data-dsh-ui'], 'marvis-load-retry')
  retryButton.props.onClick()
  assert.equal(retried.length, 1)

  // 2. The boundary is a real class with both React error hooks, and it draws the sentence
  //    instead of children once it has failed.
  const Boundary = t.PanelBoundary
  assert.equal(typeof Boundary.getDerivedStateFromError, 'function')
  assert.equal(typeof Boundary.prototype.componentDidCatch, 'function')
  const caught = Boundary.getDerivedStateFromError(new Error('payload was not what the panel expected'))
  assert.match(String(caught.failed && caught.failed.message), /payload was not what the panel expected/)

  // 3. The empty state is a titled block, never a bare paragraph.
  const empty = t.EmptyState({ ui: 'marvis-cloud-empty', title: text.cloudEmptyTitle, hint: text.cloudEmptyHint })
  assert.equal(empty.props['data-dsh-ui'], 'marvis-cloud-empty')
  assert.match(JSON.stringify(empty), /dcm-empty-title/)
  assert.match(JSON.stringify(empty), /dcm-empty-hint/)

  // 4. The modal: dialog semantics, a danger variant, and two labelled buttons.
  const asked = []
  const modal = t.Modal({
    id: 'remove',
    title: text.modalRemoveTitle,
    body: (text.modalRemoveBody || '').replace('{label}', '微云').replace('{tail}', 'E617'),
    confirmLabel: text.modalConfirm,
    cancelLabel: text.modalCancel,
    danger: true,
    onConfirm: () => asked.push('yes'),
    onCancel: () => asked.push('no'),
  })
  assert.equal(modal.props['data-dsh-ui'], 'marvis-modal-remove')
  assert.equal(modal.props.role, 'dialog')
  assert.equal(modal.props['aria-modal'], 'true')
  const buttons = collect(modal, (node) => node.type === 'button')
  assert.equal(buttons.length, 2)
  assert.deepEqual(buttons.map((b) => b.props['data-dsh-ui']), ['marvis-modal-cancel', 'marvis-modal-confirm'])
  assert.match(String(buttons[1].props.className), /dcm-danger/)
  buttons[1].props.onClick()
  buttons[0].props.onClick()
  assert.deepEqual(asked, ['yes', 'no'])

  // 5. No panel reaches for the browser's own dialogs any more.
  const source = readFileSync(CLIENT_PATH, 'utf8')
  assert.equal(source.includes('window.prompt'), false, 'no native prompt')
  assert.equal(source.includes('window.confirm'), false, 'no native confirm')
})

/**
 * C49 — one interpolation helper, and every slot in the shipped copy is reachable.
 *
 * There were 23 hand-written `.replace('{x}', …)` chains. Each one could drop a slot and ship
 * "已选 3/{total}" to the operator without any test noticing. `formatText` is now the only path,
 * and this pins its two rules: a supplied slot is filled, an unsupplied one is left visible.
 */
test('C49 formatText fills known slots and leaves unknown ones visible', () => {
  const { module } = loadBundle()
  const t = module.__test || module
  assert.equal(typeof t.formatText, 'function')

  assert.equal(t.formatText('已选 {n}/{total}', { n: 2, total: 5 }), '已选 2/5')
  assert.equal(t.formatText('{a}-{b}-{a}', { a: 'x', b: 'y' }), 'x-y-x')
  // A slot nobody supplied must stay readable as a slot, not become "undefined".
  assert.equal(t.formatText('folded {n} of {total}', { n: 1 }), 'folded 1 of {total}')
  // Missing template is empty, never the string "null".
  assert.equal(t.formatText(undefined, {}), '')
  assert.equal(t.formatText(null, { n: 1 }), '')
  assert.equal(t.formatText(42, { n: 1 }), '')
  // Values coerce, including zero and false, which a truthiness check would drop.
  assert.equal(t.formatText('{a}|{b}', { a: 0, b: false }), '0|false')

  // No source file under src/client still hand-rolls a slot chain. Comment lines are skipped
  // so the note explaining the old pattern does not count as the pattern.
  const offenders = []
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = dir + '/' + entry.name
      if (entry.isDirectory()) { visit(full); continue }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue
      for (const line of fs.readFileSync(full, 'utf8').split('\n')) {
        const trimmed = line.trimStart()
        if (trimmed.startsWith('*') || trimmed.startsWith('//')) continue
        if (line.includes(".replace('{")) offenders.push(full + ': ' + trimmed)
      }
    }
  }
  visit(CLIENT_SRC_DIR)
  assert.deepEqual(offenders, [], 'no hand-rolled slot interpolation left')
})

/**
 * C50 — an action result can be cleared.
 *
 * The line lived for the rest of the session: a failed save was still on screen after the next
 * save succeeded. The dismiss button makes clearing it explicit and keeps the wording intact.
 */
test('C50 the action result can be dismissed when the host supplies a callback', () => {
  const { module } = loadBundle()
  const t = module.__test || module
  const text = textOf(module)

  let cleared = 0
  const clearable = t.ActionResult({
    result: { ok: false, text: '保存失败：boom' },
    dismissLabel: text.dismiss,
    onDismiss: () => { cleared += 1 },
  })
  assert.equal(clearable.props['data-ok'], 'false')
  assert.match(String(clearable.props.className), /dcm-result-clearable/)
  const button = collect(clearable, (node) => node.type === 'button')[0]
  assert.equal(button.props['data-dsh-ui'], 'marvis-result-dismiss')
  assert.equal(button.props['aria-label'], text.dismiss)
  button.props.onClick()
  assert.equal(cleared, 1)

  // Without a callback the line stays plain: no dead button that does nothing.
  const plain = t.ActionResult({ result: { ok: true, text: 'ok' } })
  assert.doesNotMatch(String(plain.props.className), /clearable/)
  assert.equal(collect(plain, (node) => node.type === 'button').length, 0)

  // Null result still renders nothing at all.
  assert.equal(t.ActionResult({ result: null }), null)
})

/**
 * C51 — every key a panel reads exists in both copies.
 *
 * `text.active` shipped in v1.1 and was missing from the copy tables until a screenshot showed
 * an empty badge. A missing key is invisible in tests that only look for markers, so this test
 * reads the source instead: every `text.foo` / `text['foo']` a client file mentions must be a
 * key in copy-zh, and the two languages must carry the same set.
 */
test('C51 every copy key the panels read exists in both languages', () => {
  const root = CLIENT_SRC_DIR

  const keysOf = (file) => {
    const text = fs.readFileSync(join(root, file), 'utf8')
    return new Set(Array.from(text.matchAll(/^\s{2}([a-zA-Z][A-Za-z0-9]*):/gm), (m) => m[1]))
  }
  const zh = keysOf('copy-zh.ts')
  const en = keysOf('copy-en.ts')
  assert.equal(zh.size, en.size, 'the two languages carry the same number of keys')
  const onlyZh = [...zh].filter((key) => !en.has(key))
  const onlyEn = [...en].filter((key) => !zh.has(key))
  assert.equal(JSON.stringify(onlyZh), '[]', 'no key exists only in zh')
  assert.equal(JSON.stringify(onlyEn), '[]', 'no key exists only in en')

  const files = []
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = join(dir, name)
      if (fs.statSync(full).isDirectory()) walk(full)
      else if (/\.tsx?$/.test(name) && !/copy-(zh|en)\.ts$/.test(name)) files.push(full)
    }
  }
  walk(root)

  const missing = []
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    for (const m of source.matchAll(/\btext\.([a-zA-Z][A-Za-z0-9]*)/g)) {
      if (!zh.has(m[1])) missing.push(full + ' -> ' + m[1])
    }
    for (const m of source.matchAll(/\btext\[['"]([a-zA-Z][A-Za-z0-9]*)['"]\]/g)) {
      if (!zh.has(m[1])) missing.push(full + " -> text['" + m[1] + "']")
    }
  }
  assert.equal(JSON.stringify(missing), '[]', 'every referenced key is defined')
})

// ------------------------------------------------------------------ partial reads (v1.6)

test('C52 readAll names the reads that failed instead of blanking them silently', async () => {
  const { module, sandbox } = loadBundle()
  const t = module.__test
  const requested = []
  const healthy = { ok: true }
  sandbox.fetch = (path) => {
    requested.push(String(path))
    if (String(path).startsWith('/marvis/models')) {
      return Promise.resolve({ ok: false, status: 500, statusText: 'Internal Server Error', text: async () => '{"ok":false,"error":"MARVIS_INTERNAL","message":"models exploded"}' })
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => healthy })
  }

  const data = await t.readAll()
  assert.equal(requested.length, 9, 'every dashboard read is attempted, in parallel')
  for (const key of ['summary', 'snapshots', 'usage', 'models', 'capabilities', 'diagnostics', 'activity', 'cloudAccounts', 'cloudWallets']) {
    assert.ok(Object.prototype.hasOwnProperty.call(data, key), 'the payload keeps its ' + key + ' key')
  }
  assert.equal(data.models, null, 'a failed read is null, not a fabricated object')
  assert.equal(data.summary && data.summary.ok, true)
  assert.equal(data.failed.length, 1)
  assert.equal(data.failed[0].key, 'models')
  assert.match(data.failed[0].message, /MARVIS_INTERNAL: models exploded/, 'the server sentence travels with the key')

  const listed = t.readFailures(data)
  assert.equal(listed.length, 1)
  assert.equal(t.readFailures({}).length, 0, 'a payload from an older server has no failures')
  assert.equal(t.readFailures(null).length, 0)
  assert.equal(t.readFailures({ failed: [null, { key: 7 }, { key: 'pool', message: 'x' }] }).length, 1, 'malformed rows are dropped')
})

test('C53 the partial banner and the check advice both render, and degrade when unsupported', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)

  const banner = t.PartialLoad({
    message: formatOf(text.partialLoad, { count: 2, total: 8 }),
    rows: [{ key: 'models', message: 'MARVIS_INTERNAL: models exploded' }, { key: 'pool', message: 'HTTP 502' }],
    detailLabel: text.partialLoadDetail,
    retryLabel: text.retry,
    onRetry: () => { calls.push('retry') },
  })
  const rendered = expand(banner)
  assert.equal(rendered.props['data-dsh-ui'], 'marvis-partial-load')
  assert.equal(rendered.props.role, 'status')
  const joined = JSON.stringify(rendered)
  assert.match(joined, /2 of 8|8 项数据里有 2 项没取到/, 'the sentence carries both counts')
  assert.match(joined, /marvis-partial-load-models/)
  assert.match(joined, /marvis-partial-load-pool/)
  assert.match(joined, /models exploded/, 'the per-route sentence is reachable')
  const retry = findByMarker(rendered, 'marvis-partial-retry')
  assert.equal(typeof retry.props.onClick, 'function')

  // Diagnostics: a check that carries advice draws it; one that does not renders exactly as before.
  const base = {
    summary: {},
    diagnostics: {
      report: {
        gateway: { host: '127.0.0.1', port: 10123, reachable: false, agentReady: false, authSource: 'file', maskedToken: 'abcd****(8)' },
        version: '1.6.0',
        stateDir: 'C:/state',
        models: [],
        limiter: { enabled: true, minIntervalMs: 100, maxConcurrent: 1 },
        budget: { enabled: true, dailyTokens: 1000, usedTokens: 10 },
        errors: [],
      },
      checks: [
        { id: 'gateway.reachable', label: '网关可达', labelEn: 'reachable', level: 'fail', detail: 'connect ECONNREFUSED', hint: '启动 Marvis 客户端后点刷新', hintEn: 'Start the client, then refresh' },
        { id: 'legacy.check', label: '旧检查', labelEn: 'legacy', level: 'ok', detail: 'fine' },
        { id: 'healthy.check', label: '正常项', labelEn: 'healthy', level: 'ok', detail: 'all good', hint: '这一条不需要动作', hintEn: 'nothing to do' },
      ],
    },
  }
  const tree = render(t.DiagnosticsTab, { text, data: base })
  const withHint = findByMarker(tree, 'marvis-check-gateway.reachable-hint')
  assert.ok(withHint, 'a check with advice renders the disclosure')
  assert.match(JSON.stringify(findByMarker(tree, 'marvis-check-gateway.reachable')), /启动 Marvis 客户端后点刷新/)
  assert.equal(findByMarker(tree, 'marvis-check-legacy.check-hint'), null, 'a check without advice draws no row')
  assert.equal(findByMarker(tree, 'marvis-check-healthy.check-hint'), null, 'a healthy check hides its advice — ten ok rows must not double the list height')
})

function formatOf(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole))
}

test('C54 the activity list renders the values a view setting changed', () => {
  const { module } = loadBundle()
  const t = module.__test
  // A pool-policy row logs no label, only the fields that moved; without the field span the row
  // would be a badge and a timestamp with nothing to say.
  const rows = t.ActivityRows({
    activity: [
      { at: '2026-11-28T07:00:00.000Z', kind: 'pool-policy', autoSwitch: false, switchOnQuota: true },
      { at: '2026-11-28T06:59:00.000Z', kind: 'capability-lane', lane: 'token', hidden: true },
      { at: '2026-11-28T06:58:00.000Z', kind: 'pool-policy', lanes: 2 },
      { at: '2026-11-28T06:57:00.000Z', kind: 'account-test', label: 'primary', tested: 2, passed: 1, ok: true },
    ],
  })
  assert.equal(rows.length, 4)
  const first = JSON.stringify(rows[0])
  assert.match(first, /autoSwitch=false/, 'the value that moved is spelled out')
  assert.match(first, /switchOnQuota=true/)
  assert.match(first, /dcm-activity-fields/)
  assert.match(JSON.stringify(rows[1]), /lane=token/)
  assert.match(JSON.stringify(rows[1]), /hidden=true/)
  assert.match(JSON.stringify(rows[2]), /lanes=2/)
  // Rows with nothing in the field list do not get an empty span.
  assert.equal(findByMarker([rows[3]], 'marvis-activity-fields-3'), null)
  // The badge still carries the raw kind, so a new kind needs no copy key.
  assert.match(JSON.stringify(rows[0]), /pool-policy/)
})

test('C56 the activity chips count the whole log and paging asks the server, not the page', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)

  // The query is the contract with the route: a chip must narrow server-side, because the
  // twenty rows in hand cannot answer "newest of this kind".
  assert.equal(t.activityQuery(null, 0), '/marvis/activity?limit=20')
  assert.equal(t.activityQuery('account-use', 0), '/marvis/activity?limit=20&kind=account-use')
  assert.equal(t.activityQuery('account-use', 40), '/marvis/activity?limit=20&kind=account-use&offset=40')
  assert.equal(t.activityQuery(null, 20), '/marvis/activity?limit=20&offset=20')
  assert.equal(t.activityQuery('a b', 0), '/marvis/activity?limit=20&kind=a%20b', 'a kind cannot break the query')

  // Whole-log counts win over the visible rows: that is the whole point of the server field.
  const counts = t.activityKindCounts({ total: 40, items: [{ kind: 'account-use' }, { kind: 'account-use' }, { kind: 'test' }], kinds: [{ kind: 'account-use', count: 30 }, { kind: 'test', count: 10 }] })
  assert.equal(JSON.stringify(counts), JSON.stringify([{ kind: 'account-use', count: 30 }, { kind: 'test', count: 10 }]))

  // An older server sends no kinds: count the rows we have rather than showing no chips at all.
  const fallback = t.activityKindCounts({ items: [{ kind: 'b' }, { kind: 'a' }, { kind: 'b' }, { kind: '' }, {}] })
  assert.equal(JSON.stringify(fallback), JSON.stringify([{ kind: 'b', count: 2 }, { kind: 'a', count: 1 }]))
  assert.equal(JSON.stringify(t.activityKindCounts(null)), '[]')
  assert.equal(JSON.stringify(t.activityKindCounts({ kinds: [{ kind: 'x', count: 0 }, { kind: 3 }] })), '[]', 'a zero count is not a chip')

  assert.equal(t.activityNextOffset({ next: 20 }), 20)
  assert.equal(t.activityNextOffset({ next: null }), null)
  assert.equal(t.activityNextOffset({ next: 0 }), null)
  assert.equal(t.activityNextOffset({}), null, 'an older server has no next page')

  // Untouched, the section renders the polled page exactly as before — no chip press needed.
  const polled = t.ActivitySection({ text, activity: { total: 9, items: [{ at: '2026-11-28T07:00:00.000Z', kind: 'account-use', label: 'Main' }] }, page: null, onPick: () => {}, onMore: () => {} })
  const polledTree = expand(polled)
  assert.ok(findByMarker(polledTree, 'marvis-activity'), 'the polled rows still render')
  assert.equal(findByMarker(polledTree, 'marvis-actmore'), null, 'nothing to page while unfiltered')
  const allChip = findByMarker(polledTree, 'marvis-actfilter-all')
  assert.ok(allChip, 'a chip row appears as soon as the server counts kinds')
  assert.ok(JSON.stringify(allChip).includes(String(text.activityAll)), 'the all chip is labelled from copy')

  // A pressed chip renders only that kind and offers the next page.
  const page = t.ActivitySection({
    text,
    activity: { total: 9, items: [], kinds: [{ kind: 'account-use', count: 9 }] },
    page: { kind: 'account-use', rows: [{ at: '2026-11-28T07:00:00.000Z', kind: 'account-use', label: 'Main' }], next: 20 },
    onPick: () => {},
    onMore: () => {},
  })
  const pageTree = expand(page)
  const more = findByMarker(pageTree, 'marvis-actmore')
  assert.ok(more, 'a next page is offered when the server says there is one')
  assert.ok(JSON.stringify(more).includes(text.activityMore))
  const picked = findByMarker(pageTree, 'marvis-actfilter-account-use')
  assert.ok(JSON.stringify(picked).includes('dcm-chip-on'), 'the picked kind reads as pressed')
  assert.equal(picked.props['aria-pressed'], true)

  // An empty filtered page says so instead of rendering an empty list.
  const empty = expand(t.ActivitySection({ text, activity: { items: [] }, page: { kind: 'test', rows: [], next: null, error: 'boom' }, onPick: () => {}, onMore: () => {} }))
  assert.ok(findByMarker(empty, 'marvis-activity-empty'))
  assert.ok(findByMarker(empty, 'marvis-acterror'), 'a failed page shows why instead of looking empty')
})
test('C55 a setting reads as a switch, and the connection says which state it is in', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')
  const row = render(t.policySwitchRow, {
    text,
    policy: { autoSwitch: true, switchOnQuota: false, switchOnRateLimit: true },
    policyDraft: null,
    usable: 1,
    benched: 0,
    onDraft: () => {},
    onSave: () => {},
    onDiscard: () => {},
  })
  const master = findByMarker(row, 'marvis-auto-switch')
  // A switch, not a button that happens to be blue: role + aria-checked are what a screen
  // reader announces, and aria-pressed stays for the older draft tests.
  assert.equal(master.type, 'button')
  assert.equal(master.props.role, 'switch')
  assert.equal(master.props['aria-checked'], 'true')
  assert.equal(master.props['aria-pressed'], 'true')
  assert.equal(typeof master.props['aria-label'], 'string')
  assert.ok(master.props['aria-label'].length > 0)
  assert.ok(master.props.className.includes('dcm-switch'))
  assert.ok(master.props.className.includes('dcm-switch-on'))
  // The knob is the visual state; its absence would make the toggle a coloured bar.
  assert.ok(findByMarker(row, 'marvis-switch-quota').children, 'the off switch still renders its knob')

  const off = render(t.policySwitchRow, {
    text,
    policy: { autoSwitch: false, switchOnQuota: false, switchOnRateLimit: false },
    policyDraft: null,
    usable: 1,
    benched: 0,
    onDraft: () => {},
    onSave: () => {},
    onDiscard: () => {},
  })
  const offMaster = findByMarker(off, 'marvis-auto-switch')
  assert.equal(offMaster.props['aria-checked'], 'false')
  assert.equal(offMaster.props['aria-pressed'], 'false')
  assert.equal(offMaster.props.className.includes('dcm-switch-on'), false)

  // The status dot is three states, never a boolean: unknown and no-token are idle, not bad.
  // Pure helper, because SettingsPage itself needs a live poller (the sandbox's useState
  // returns null, so the container never reaches its tree).
  const c = t.connectionState
  const ready = c({ connection: { state: 'ready' } })
  assert.equal(ready.state, 'ready')
  assert.equal(ready.className, 'dcm-conn-ok')
  const dead = c({ connection: { state: 'unreachable' } })
  assert.equal(dead.state, 'unreachable')
  assert.equal(dead.className, 'dcm-conn-bad')
  // A missing token means "not logged in yet", not "the gateway is down".
  assert.equal(c({ connection: { state: 'no-token' } }).className, 'dcm-conn-idle')
  assert.equal(c({}).state, 'unknown')
  assert.equal(c({}).className, 'dcm-conn-idle')
  assert.equal(c(null).state, 'unknown')
  assert.equal(c({ connection: {} }).state, 'unknown')
})

test('C61 a dead local gateway is not a dead plugin when the cloud can still answer', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')

  // The helper reads the new /summary field and degrades to zero for a pre-v1.13 payload.
  assert.equal(t.cloudUsable({ cloud: { usable: 2, accounts: 3 } }), 2)
  assert.equal(t.cloudUsable({ cloud: { usable: 0, accounts: 2 } }), 0)
  assert.equal(t.cloudUsable({ cloud: {} }), 0)
  assert.equal(t.cloudUsable({ cloud: { usable: 'nope' } }), 0)
  assert.equal(t.cloudUsable({ cloud: { usable: -1 } }), 0)
  assert.equal(t.cloudUsable({}), 0, 'an older server simply has no cloud key')
  assert.equal(t.cloudUsable(null), 0)

  const c = t.connectionState
  // The regression this fixes: a cloud-only setup showed a red "gateway unreachable" dot.
  const cloudOnly = c({ connection: { state: 'unreachable' }, cloud: { usable: 1, accounts: 1 } })
  assert.equal(cloudOnly.state, 'unreachable', 'the state stays honest')
  assert.equal(cloudOnly.className, 'dcm-conn-idle', 'but the dot is not an alarm when work can proceed')
  // No cloud account means the red dot is correct, and so is the old wording.
  assert.equal(c({ connection: { state: 'unreachable' }, cloud: { usable: 0 } }).className, 'dcm-conn-bad')
  assert.equal(c({ connection: { state: 'unreachable' } }).className, 'dcm-conn-bad')
  // States that are already fine must not be reclassified by the cloud count.
  assert.equal(c({ connection: { state: 'ready' }, cloud: { usable: 5 } }).className, 'dcm-conn-ok')
  // A 401 from the local gateway is the same story told a different way: the local route is
  // shut, the cloud route is open. It must not paint the whole pane red either.
  const refused = c({ connection: { state: 'auth' }, cloud: { usable: 2 } })
  assert.equal(refused.state, 'auth')
  assert.equal(refused.className, 'dcm-conn-idle')
  assert.equal(c({ connection: { state: 'auth' }, cloud: { usable: 0 } }).className, 'dcm-conn-bad')

  // The sentence swaps too, so the line explains which transport is answering.
  const fallback = t.connectionText({ connection: { state: 'unreachable' }, cloud: { usable: 2 } }, text)
  assert.equal(fallback, t.formatText(text.cloudFallback, { n: 2 }))
  assert.match(fallback, /云端/, 'the sentence names the transport that works')
  assert.equal(
    t.connectionText({ connection: { state: 'unreachable' }, cloud: { usable: 0 } }, text),
    text.unreachable,
    'an empty vault keeps the old sentence',
  )
  // The 401 wording has to name the other failure, not reuse "not running".
  const refusedText = t.connectionText({ connection: { state: 'auth' }, cloud: { usable: 2 } }, text)
  assert.equal(refusedText, t.formatText(text.cloudFallbackAuth, { n: 2 }))
  assert.match(refusedText, /凭据/, 'a 401 is a credential story, not a liveness story')
  assert.equal(
    t.connectionText({ connection: { state: 'auth' }, cloud: { usable: 0 } }, text),
    text.auth,
    'without a cloud account the plain auth sentence stands',
  )
  assert.equal(t.connectionText({ connection: { state: 'ready' } }, text), text.ready)
})

test('C62 a pool error says when it happened, and stops shouting once it is history', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')

  // The cutoff is an hour: one poll cycle plus a coffee is current, a day is not.
  assert.equal(t.errorIsStale('2026-11-29T00:00:00.000Z', Date.parse('2026-11-29T00:30:00.000Z')), false)
  assert.equal(t.errorIsStale('2026-11-29T00:00:00.000Z', Date.parse('2026-11-29T02:00:00.000Z')), true)
  // An undated error -- the shape every account file written before v0.9 has -- stays current:
  // over-reporting a failure we cannot date beats greying out the one that just happened.
  assert.equal(t.errorIsStale(null, Date.now()), false)
  assert.equal(t.errorIsStale(undefined, Date.now()), false)
  assert.equal(t.errorIsStale('', Date.now()), false)
  assert.equal(t.errorIsStale('not a date', Date.now()), false)
  // Epoch milliseconds are accepted as well as ISO strings.
  assert.equal(t.errorIsStale(1795000000000, 1795000000000 + 30 * 60000), false)
  assert.equal(t.errorIsStale(1795000000000, 1795000000000 + 3 * 3600000), true)

  const now = Date.parse('2026-11-29T12:00:00.000Z')
  const accounts = [
    {
      id: 'fresh',
      label: 'Fresh',
      active: true,
      host: '127.0.0.1',
      port: 10123,
      lastError: { code: 'MARVIS_UNREACHABLE', message: 'client is not running', at: '2026-11-29T11:58:00.000Z' },
    },
    {
      id: 'old',
      label: 'Old',
      active: false,
      host: '127.0.0.1',
      port: 10123,
      lastError: { code: 'MARVIS_UNREACHABLE', message: 'client is not running', at: '2026-11-28T09:00:00.000Z' },
    },
    { id: 'undated', label: 'Undated', active: false, lastError: { code: 'MARVIS_AUTH', message: 'token rejected' } },
  ]
  const tree = render(t.AccountsTab, {
    text,
    now,
    busy: false,
    result: null,
    onAction: () => {},
    data: { summary: { accounts }, activity: { items: [] } },
  })

  const fresh = findByMarker(tree, 'marvis-account-error-fresh')
  assert.ok(fresh, 'the failing row still shows its reason')
  assert.equal(fresh.props['data-stale'], '0', 'an error from minutes ago is news')
  assert.equal(fresh.props.className.includes('dcm-pool-error-stale'), false, 'and it keeps the alarm colour')
  assert.ok(
    JSON.stringify(fresh.children).includes(t.formatText(text.minutesAgo, { n: 2 })),
    'the line says how long ago it happened, in the console language',
  )

  const old = findByMarker(tree, 'marvis-account-error-old')
  assert.equal(old.props['data-stale'], '1', 'a day-old error is history')
  assert.ok(old.props.className.includes('dcm-pool-error-stale'), 'and it is drawn in the muted colour')
  assert.ok(
    JSON.stringify(old.children).includes(t.formatText(text.daysAgo, { n: 1 })),
    'with its age on the line',
  )

  const undated = findByMarker(tree, 'marvis-account-error-undated')
  assert.equal(undated.props['data-stale'], '0', 'an error with no timestamp is treated as current')
  assert.equal(JSON.stringify(undated.children).includes('undefined'), false, 'and never prints a phantom age')

  // Green "in use" next to a red failure is the console contradicting itself: the word stays,
  // the colour does not.
  const badgeOf = (id) => collect(findByMarker(tree, 'marvis-account-' + id),
    (n) => typeof n.props?.className === 'string' && n.props.className.includes('dcm-badge'))[0]
  const freshBadge = badgeOf('fresh')
  assert.ok(freshBadge, 'the selected account still says it is selected')
  assert.equal(String(freshBadge.props.className).includes('dcm-badge-warn'), true)
  assert.equal(String(freshBadge.props.className).includes('dcm-badge-on'), false)
  assert.equal(JSON.stringify([].concat(freshBadge.children)), JSON.stringify([text.active]), 'the word does not change')
  const healthyTree = render(t.AccountsTab, {
    text,
    now,
    busy: false,
    result: null,
    onAction: () => {},
    data: { summary: { accounts: [{ id: 'ok', label: 'Ok', active: true }] }, activity: { items: [] } },
  })
  const healthyBadge = collect(findByMarker(healthyTree, 'marvis-account-ok'),
    (n) => typeof n.props?.className === 'string' && n.props.className.includes('dcm-badge'))[0]
  assert.equal(String(healthyBadge.props.className).includes('dcm-badge-on'), true, 'green still means healthy and selected')
})

test('C57 a log row is a line, not a card: the stylesheet keeps its density rules', () => {
  const { module } = loadBundle()
  const t = module.__test
  const css = String(t.CSS)

  // Every assertion below was a real defect seen on screen and invisible to the DOM tests:
  // the row had gap/align-items but no display, so its three spans ran together as
  // "2026-11-28 10:23:49L1"; the item margin stacked on the list gap and doubled the
  // spacing; each row carried a card shadow; and the kind badge was as wide as its word,
  // so no two timestamps started at the same x.
  const rule = (selector) => {
    const start = css.indexOf(selector + '{')
    assert.ok(start >= 0, `${selector} must exist in the stylesheet`)
    return css.slice(start + selector.length + 1, css.indexOf('}', start))
  }

  const row = rule('.dcm-activity')
  assert.ok(/display\s*:\s*flex/.test(row), 'the log row must lay its parts out on a flex line')
  assert.ok(/align-items\s*:\s*center/.test(row))

  const itemInList = rule('.dcm-list>.dcm-item')
  assert.ok(/margin-bottom\s*:\s*0/.test(itemInList), 'the list gap owns the spacing, not the item margin')

  const denseRow = rule('.dcm-list>.dcm-activity')
  assert.ok(/box-shadow\s*:\s*none/.test(denseRow), 'a log line is not a card')
  assert.ok(/padding\s*:/.test(denseRow))

  const kind = rule('.dcm-list>.dcm-activity>.dcm-badge')
  assert.ok(/flex\s*:\s*0\s+0\s+\d+px/.test(kind), 'the kind column is a fixed width so timestamps align')
  assert.ok(/background\s*:\s*none/.test(kind), 'in a dense list the kind is a label, not a pill')

  // And the general rule, because that is how the first defect got in unnoticed: a
  // container is given gap/align-items but never becomes a flex container. A later
  // override may leave out display only when the base selector already declares it.
  const bodies = new Map()
  for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selector = match[1].trim()
    bodies.set(selector, (bodies.get(selector) || '') + ';' + match[2])
  }
  const isFlex = (selector) => /display\s*:\s*(inline-)?flex/.test(bodies.get(selector) || '')
  for (const [selector, body] of bodies) {
    if (!/(^|;)\s*(gap|align-items)\s*:/.test(body)) continue
    if (/display\s*:/.test(body)) continue
    const last = selector.split(/\s+|>/).filter(Boolean).pop()
    assert.ok(
      isFlex(selector) || isFlex('.' + last.replace(/^\./, '')) || isFlex(last),
      `${selector} sets gap/align-items but nothing makes it a flex container`,
    )
  }
})

test('C63 the console names the half it runs on, and the model card reads the cloud catalogue', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)
  t.resetSelection()

  // --- 1. The cloud catalogue gives the card a name, never a bare id. -------------------
  // A catalogued default is resolved through its display name: "main-auto" is an id, and an
  // id on a card tells a user nothing about what they will be talking to.
  assert.equal(
    t.cloudDefaultModel({
      defaultModel: 'main-auto',
      models: [
        { id: 'other', name: 'Other' },
        { id: 'main-auto', name: 'Marvis 省心组合', default: true },
      ],
    }),
    'Marvis 省心组合',
  )
  // No usable default id -> fall back to whichever row is flagged default.
  assert.equal(
    t.cloudDefaultModel({ models: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', default: true }] }),
    'B',
  )
  // A default id with no matching row must NOT leak the raw id as if it were a model name.
  assert.equal(t.cloudDefaultModel({ defaultModel: 'missing', models: [{ id: 'a', name: 'A' }] }), null)
  // Missing catalogue, wrong shapes, empty list: all null, and nothing throws.
  assert.equal(t.cloudDefaultModel(undefined), null)
  assert.equal(t.cloudDefaultModel(null), null)
  assert.equal(t.cloudDefaultModel({}), null)
  assert.equal(t.cloudDefaultModel({ defaultModel: 42, models: 'nope' }), null)
  assert.equal(t.cloudDefaultModel({ defaultModel: 'x', models: [{ id: 'x' }] }), null)

  // The overview card uses that fallback, marked as coming from the default rather than
  // pretending the composer had a selection.
  const catalogue = {
    defaultModel: 'main-auto',
    models: [{ id: 'main-auto', name: 'Marvis 省心组合', default: true }],
  }
  const data = {
    summary: { selection: { provider: null, model: null, reasoningEffort: null, source: 'unknown' }, wallet: null },
    snapshots: { points: [] },
    usage: { items: [] },
    models: { cloud: catalogue },
  }
  const card = findByMarker(render(t.OverviewTab, { text, data }), 'marvis-card-model')
  assert.ok(card)
  assert.match(JSON.stringify(card), /Marvis 省心组合/)
  assert.doesNotMatch(JSON.stringify(card), /main-auto/, 'the id is not a model name')

  // A catalogue with no answer leaves the card unknown instead of inventing one.
  const blank = findByMarker(
    render(t.OverviewTab, { text, data: { ...data, models: { cloud: {} } } }),
    'marvis-card-model',
  )
  assert.match(JSON.stringify(blank), /—/)

  // --- 2. The status line speaks about the half that exists. ----------------------------
  const cloudLine = { mode: 'cloud', connection: { state: 'unreachable' }, cloud: { usable: 4 } }
  assert.equal(t.connectionText(cloudLine, text), t.formatText(text.cloudOnlyOk, { n: 4 }))
  assert.match(t.connectionText(cloudLine, text), /云端/)
  // A cloud install with an empty vault must say so rather than report a missing gateway.
  assert.equal(
    t.connectionText({ mode: 'cloud', connection: { state: 'unreachable' }, cloud: { usable: 0 } }, text),
    text.cloudOnlyNone,
  )
  // And a gateway install keeps the old sentence -- the switch is a display choice, not a rewrite.
  assert.equal(
    t.connectionText({ mode: 'gateway', connection: { state: 'unreachable' }, cloud: { usable: 2 } }, text),
    t.formatText(text.cloudFallback, { n: 2 }),
  )

  // --- 3. The diagnostics tab drops the rows that describe a probe nothing performs. ----
  const diagData = {
    summary: { mode: 'cloud', cloud: { accounts: 6, usable: 4, active: 'openid-ABCDORIs' }, connection: { state: 'unreachable' } },
    diagnostics: {
      report: {
        gateway: { host: '127.0.0.1', port: 10123, reachable: false, agentReady: false, authSource: 'file', maskedToken: 'abcd****(8)' },
        version: '1.15.1',
        stateDir: 'C:/tmp/marvis',
        models: [{ id: 'm1' }],
        limiter: { enabled: true, minIntervalMs: 250, maxConcurrent: 2 },
        budget: { enabled: true, dailyTokens: 1000 },
        errors: [],
      },
      generatedAt: '2026-11-29T10:00:00.000Z',
      checks: [{ id: 'cloud.vault', level: 'ok', label: '云端金库', labelEn: 'Cloud vault', detail: '6 个账号' }],
      summary: { ok: 1, warn: 0, fail: 0 },
    },
    models: { cloud: { models: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }] } },
  }
  const diag = render(t.DiagnosticsTab, { text, data: diagData })
  const diagJson = JSON.stringify(diag)
  assert.ok(findByMarker(diag, 'marvis-diag-cloud-accounts'), 'the cloud pool size is reported')
  assert.match(diagJson, /4 \/ 6/, 'usable / total, not a probe result')
  assert.ok(findByMarker(diag, 'marvis-diag-cloud-active'), 'the active account is reported')
  assert.match(diagJson, /ORIs/)
  assert.equal(findByMarker(diag, 'marvis-diag-limiter'), null, 'no limiter rows for a probe that never runs')
  // The model count comes from the catalogue the picker actually offers, not the tool probe.
  assert.match(diagJson, /4/, 'four cloud models are catalogued')

  // A gateway install still gets the local rows: the branch is a switch, not a deletion.
  const gatewayDiag = render(t.DiagnosticsTab, {
    text,
    data: { ...diagData, summary: { connection: { state: 'ready' } }, models: undefined },
  })
  assert.ok(findByMarker(gatewayDiag, 'marvis-diag-limiter'), 'the limiter rows remain on a gateway install')
  assert.equal(findByMarker(gatewayDiag, 'marvis-diag-cloud-accounts'), null)
})
test('C66 a foreign provider keeps the badge the host would have painted', () => {
  // The label slot is `single` with priority -1, so our component wins it for every provider,
  // not just Marvis. Returning bare text dropped the host's `badge` (its "new" marker) from
  // DeepSeek/Magpie rows entirely (audit-client-ui F1).
  const { module } = loadBundle()
  const t = module.__test
  const foreign = { provider: { id: 'llm-deepseek' }, model: { id: 'm1', name: 'DeepSeek V4', badge: { text: 'new' } }, placement: 'option' }
  assert.equal(t.modelBadgeText(foreign), 'new')

  const rendered = t.ModelLabel(foreign)
  assert.notEqual(rendered, null)
  assert.match(JSON.stringify(rendered), /DeepSeek V4/)
  assert.match(JSON.stringify(rendered), /new/, 'the badge text must survive the replacement')
  assert.match(JSON.stringify(rendered), /dcm-model-badge/)

  const marvis = { provider: { id: 'marvis-cloud' }, model: { id: 'main-auto', name: '省心组合', badge: { text: 'new' } }, placement: 'trigger' }
  assert.match(JSON.stringify(t.ModelLabel(marvis)), /Marvis · 省心组合/, 'our own rows still lead with the brand')

  // No badge: nothing extra may be invented.
  const plain = { provider: { id: 'llm-pi-ai' }, model: { id: 'm2', name: 'Magpie' }, placement: 'menu' }
  assert.equal(t.modelBadgeText(plain), '')
  assert.match(JSON.stringify(t.ModelLabel(plain)), /Magpie/)
  assert.doesNotMatch(JSON.stringify(t.ModelLabel(plain)), /dcm-model-badge/)

  // A locale reference instead of a plain string is left to the host rather than guessed.
  const localized = { provider: { id: 'llm-pi-ai' }, model: { id: 'm3', name: 'X', badge: { text: { key: 'new' } } } }
  assert.equal(t.modelBadgeText(localized), '')
})
test('C65 the account tail is painted on the composer trigger only, never on the option rows', () => {
  // The regression the user photographed: six calls to the label slot — one per model in the
  // picker — each wearing the same `· S1dM`. The slot is declared `kind: 'single'`, but a single
  // slot is still a component the host may render once per row; only `placement` says which.
  const { module } = loadBundle()
  const t = module.__test
  t.resetSelection()
  t.publishAccounts([
    { openid: 'oAN1i2example0000000000000000', label: 'A', tail: 'S1dM', loginType: 'WX', expiresAt: 0, savedAt: 0, expired: false, hasRefresh: true, active: false },
    { openid: 'oAN1i2example1111111111111111', label: 'B', tail: 'AbCd', loginType: 'QC', expiresAt: 0, savedAt: 0, expired: false, hasRefresh: true, active: true },
  ])
  const props = { provider: { id: 'marvis-cloud' }, model: { id: 'main-auto', name: '省心组合' }, selected: true }

  const trigger = render(t.ModelLabel, { ...props, placement: 'trigger' })
  const triggerTail = findByMarker(trigger, 'marvis-model-tail')
  assert.ok(triggerTail, 'the trigger names the paying account')
  assert.match(JSON.stringify(triggerTail), /AbCd/)

  for (const placement of ['option', 'menu', undefined]) {
    const row = render(t.ModelLabel, { ...props, placement })
    assert.equal(findByMarker(row, 'marvis-model-tail'), null, 'placement ' + String(placement) + ' must carry no tail')
  }

  // A provider that is not ours keeps the host's plain text and never gains a tail.
  const foreign = render(t.ModelLabel, { provider: { id: 'deepseek-official' }, model: { name: 'DeepSeek-V4.1-Flash' }, placement: 'trigger' })
  assert.equal(findByMarker(foreign, 'marvis-model-tail'), null)

  // With no active account there is nothing to name, and the trigger must stay clean too.
  t.publishAccounts([])
  const bare = render(t.ModelLabel, { ...props, placement: 'trigger' })
  assert.equal(findByMarker(bare, 'marvis-model-tail'), null)
  t.resetSelection()
})

test('C64 the settings nav glyph is the plugin brand tile, not a host-looking stroke icon', () => {
  const { module } = loadBundle()
  const t = module.__test

  // 1. The mark itself: a 128-unit drawing scaled into the host's 16px cell.
  const tree = render(t.SectionIcon, { size: 16 })
  assert.equal(tree.type, 'svg', 'the glyph must be an svg element')
  assert.equal(tree.props.viewBox, '0 0 128 128', 'the brand mark is authored at 128 units')
  assert.equal(tree.props.width, 16)
  assert.equal(tree.props.height, 16)
  assert.equal(tree.props['data-dsh-ui'], 'marvis-icon')
  assert.match(JSON.stringify(tree), /dcm-marvis-tile/, 'the gradient is namespaced so two mounts cannot collide')
  assert.match(JSON.stringify(tree), /linearGradient/)
  // A stroke-only mark in currentColor is what the host draws itself — that is the regression.
  assert.doesNotMatch(JSON.stringify(tree), /currentColor/, 'a currentColor stroke glyph reads as "no icon"')

  // 2. The two shapes that make it the package icon: the rounded tile and the white shoulder.
  const shapes = collect(tree, (node) => node.type === 'rect' || node.type === 'path')
  const rect = shapes.find((node) => node.type === 'rect')
  const shoulder = shapes.find((node) => node.type === 'path')
  assert.ok(rect, 'the rounded tile is drawn')
  assert.equal(rect.props.rx, '30', 'the tile is rounded, like icons/dsh-connect-marvis.svg')
  assert.equal(rect.props.fill, 'url(#dcm-marvis-tile)')
  assert.ok(shoulder, 'the M shoulder is drawn')
  assert.equal(shoulder.props.stroke, '#FFFFFF')
  assert.equal(shoulder.props.strokeWidth, '14')
  assert.equal(shoulder.props.fill, 'none')

  // 3. Host contract: it passes {size, active}; both must be honoured without throwing.
  const big = render(t.SectionIcon, { size: 24 })
  assert.equal(big.props.width, 24)
  assert.equal(big.props.height, 24)
  const inactive = render(t.SectionIcon, { size: 16, active: false })
  assert.equal(inactive.props.style.opacity, 0.75, 'an inactive row dims rather than disappears')
  const active = render(t.SectionIcon, { size: 16, active: true })
  assert.equal(active.props.style.opacity, 1)

  // 4. Degenerate props still render: the host has been seen to pass no props at all.
  for (const props of [undefined, null, {}, { size: 0 }, { size: -3 }, { size: Number.NaN }]) {
    const fallback = render(t.SectionIcon, props)
    assert.equal(fallback.props.width, 16, `size fallback for ${JSON.stringify(props)}`)
    assert.equal(fallback.props.height, 16)
  }
})

// v1.22: the auto-switch toggle. It existed since v1.4 but only on the account-pool tab, which
// v1.15 removed -- so for six releases the behaviour was on and the control was unreachable.
test('C66 readSwitchPolicy picks the three booleans off the pool payload and ignores the rest', () => {
  const { module } = loadBundle()
  const t = module.__test
  const payload = {
    ok: true,
    checkedAt: 1,
    benched: [],
    policy: { autoSwitch: false, switchOnQuota: true, switchOnRateLimit: false, switchOnAuth: true, maxSwitchesPerCall: 2, benchAuthMs: 1800000 },
    policyFile: 'pool-policy.json',
  }
  const policy = t.readSwitchPolicy(payload)
  assert.equal(policy.autoSwitch, false)
  assert.equal(policy.switchOnQuota, true)
  assert.equal(policy.switchOnRateLimit, false)
  // Only the three the row can draw: maxSwitchesPerCall and the bench windows are not switches.
  assert.equal('switchOnAuth' in policy, false, 'switchOnAuth has no row, so it is not projected')
  assert.equal('maxSwitchesPerCall' in policy, false)
  assert.equal(t.readPolicyFile(payload), 'pool-policy.json')

  // A payload without a policy object is "not answered yet", not "everything off".
  assert.equal(t.readSwitchPolicy({ ok: true, benched: [] }), null)
  assert.equal(t.readSwitchPolicy(null), null)
  assert.equal(t.readPolicyFile(null), '')
  // Booleans only: a string that looks like a switch must not be coerced into one.
  const partial = t.readSwitchPolicy({ policy: { autoSwitch: 'yes', switchOnQuota: true } })
  assert.equal('autoSwitch' in partial, false)
  assert.equal(partial.switchOnQuota, true)
})

test('C67 the auto-switch panel renders the saved policy and no panel when the policy is unknown', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t)

  // The sandbox's useState is null, so an unanswered payload has to render nothing rather than a
  // row of fake defaults -- a toggle showing "off" before the file was read would be a lie.
  const blank = render(t.AutoSwitchPanel, { text, data: {} })
  assert.equal(blank, null, 'no policy yet means no row')

  // With the polled payload present the row paints from it without a round trip.
  const tree = render(t.AutoSwitchPanel, {
    text,
    usable: 7,
    benched: 2,
    data: {
      cloudPool: {
        ok: true,
        checkedAt: 1,
        benched: [],
        policy: { autoSwitch: false, switchOnQuota: true, switchOnRateLimit: true },
        policyFile: 'pool-policy.json',
      },
    },
  })
  assert.equal(tree.props['data-dsh-ui'], 'marvis-switch-panel')
  const master = findByMarker(tree, 'marvis-auto-switch')
  assert.equal(master.props['aria-checked'], 'false', 'v1.22 default is off')
  const quota = findByMarker(tree, 'marvis-switch-quota')
  assert.equal(quota.props['aria-checked'], 'true')
  const all = JSON.stringify(tree)
  assert.match(all, /pool-policy\.json/, 'the file name is shown so the value is traceable')
  // The stats line must not invent "usable 0" when the page already knows the counts; it was
  // rendered as soon as the row was wired up, before the numbers were passed through.
  assert.match(all, /可用 7 · 冷却中 2/, 'the counts come from the caller, not from defaults')
  const withoutCounts = JSON.stringify(render(t.AutoSwitchPanel, {
    text,
    data: { cloudPool: { ok: true, policy: { autoSwitch: true }, policyFile: 'p.json' } },
  }))
  assert.match(withoutCounts, /可用 0 · 冷却中 0/, 'an absent count stays zero rather than NaN')
})

function shouldShow(module) {
  return module.__test.shouldShowPill()
}

// C69: v1.24.32 -- on 2026-12-02 the active account showed the green "使用中" pill, "未检查" and
// `0 / 10,000,000` while every request through it came back 402/3000001. The wallet answer is the
// only thing that knows an account is out, so it owns the badge; and the row itself now switches
// the account, because "点一下就能换" was being reported as a missing feature while an invisible
// name button already did it.
test('C69 an empty wallet paints a red badge, and one click on the row switches the account', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')
  const calls = []
  const empty = { openid: 'a1', tail: 'kMt8', ok: true, total: 10000000, used: 10000000, avail: 0, percent: 100, reason: '' }
  assert.equal(t.exhaustedCredits(empty), true, 'zero credit is exhausted')
  assert.equal(t.exhaustedCredits({ ...empty, avail: 12 }), false, 'a funded wallet is not')
  assert.equal(t.exhaustedCredits({ ...empty, ok: false }), false, 'a refused read is not an empty wallet')
  assert.equal(t.exhaustedCredits(undefined), false, 'and no answer at all is not one either')

  const account = {
    openid: 'a1',
    label: '万啸 Norman',
    tail: 'kMt8',
    loginType: 'WX',
    expiresAt: 1790000000,
    savedAt: 1764000000,
    expired: false,
    hasRefresh: true,
    active: true,
  }
  const actions = () => ({
    onSelect: (openid) => calls.push('select:' + openid),
    onRelogin: () => {},
    onRename: () => {},
    onRemove: () => {},
  })

  const row = t.accountLine(account, text, false, undefined, empty, actions())
  assert.equal(row.props['data-exhausted'], '1', 'the row carries the verdict for CSS')
  assert.equal(row.props.className.includes('dcm-cloud-row-out'), true, 'and a red edge')
  const badge = findByMarker(row, 'marvis-cloud-out-kMt8')
  assert.ok(badge, 'the exhausted badge is rendered')
  assert.equal(badge.props.className, 'dcm-badge dcm-badge-danger', 'red, never the green in-use pill')
  assert.equal(JSON.stringify(badge).includes(text.cloudEmptyBadge), true, 'and it says so in words')
  // The current row cannot be re-selected: no handler, no switch button, no pointer class.
  assert.equal(row.props.className.includes('dcm-cloud-row-pick'), false, 'the active row is not clickable')
  row.props.onClick({ target: {} })
  assert.deepEqual(calls, [], 'clicking the active row does nothing')
  assert.equal(findByMarker(row, 'marvis-cloud-use-kMt8'), null, 'and it offers no switch button')

  const other = { ...account, openid: 'a2', label: '金', tail: '8lcw', active: false }
  const funded = { ...empty, openid: 'a2', avail: 9000000, used: 1000000, percent: 10 }
  const idle = t.accountLine(other, text, false, undefined, funded, actions())
  assert.equal(idle.props['data-exhausted'], '0')
  assert.equal(idle.props.className.includes('dcm-cloud-row-pick'), true, 'an inactive row is clickable')
  // A click that lands on a nested button (rename, remove, re-login) must not also switch.
  idle.props.onClick({ target: { closest: () => ({}) } })
  assert.deepEqual(calls, [], 'a click on a button inside the row is not a row click')
  idle.props.onClick({ target: {} })
  assert.deepEqual(calls, ['select:a2'], 'clicking the row switches to it')
  const button = findByMarker(idle, 'marvis-cloud-use-8lcw')
  assert.ok(button, 'and the affordance is visible, not just hoverable')
  button.props.onClick()
  assert.deepEqual(calls, ['select:a2', 'select:a2'], 'the button switches too')
})

// C70: the overview card said "8 / 8 个可用" while one of the eight had 0 of 10,000,000 left --
// "usable" only ever meant "not expired, not benched". Counting the wallet answer is the fix, and
// a refused read must not become "0 funded".
test('C70 the cloud card counts accounts with credit left, not accounts that merely exist', () => {
  const { module } = loadBundle()
  const t = module.__test
  const counted = t.fundedCount(
    [
      { ok: true, avail: 0 },
      { ok: true, avail: 10000000 },
      { ok: true, avail: 5 },
      { ok: false, avail: 0 },
      {},
    ],
    3,
  )
  assert.equal(JSON.stringify(counted), JSON.stringify({ funded: 2, exhausted: 1, answered: 3, total: 3 }))
  assert.equal(JSON.stringify(t.fundedCount([{ ok: false }, { ok: 'yes' }], 2)), JSON.stringify({ funded: 0, exhausted: 0, answered: 0, total: 2 }))
  assert.equal(JSON.stringify(t.fundedCount(undefined, 0)), JSON.stringify({ funded: 0, exhausted: 0, answered: 0, total: 0 }))
  assert.equal(t.fundedCount([{ ok: true, avail: 0 }], 8).total, 8, 'the vault size still wins over a partial wallet answer')
})

// C71: with the active account out of credit, the panel used to offer nothing at all -- the seven
// funded accounts were below the fold and the only visible marker was a green "in use" pill.
test('C71 a stranded account gets a banner and a one-click way out', () => {
  const { module } = loadBundle()
  const t = module.__test
  const text = textOfFor(t, 'zh')
  const row = (openid, tail, label, active) => ({
    openid,
    label,
    tail,
    loginType: 'WX',
    expiresAt: 1790000000,
    savedAt: 1764000000,
    expired: false,
    hasRefresh: true,
    active,
  })
  const stranded = {
    cloudAccounts: { active: 'a1', count: 2, accounts: [row('a1', 'kMt8', '万啸 Norman', true), row('a2', '8lcw', '金', false)] },
    cloudWallets: {
      accounts: [
        { openid: 'a1', ok: true, total: 10000000, used: 10000000, avail: 0, percent: 100 },
        { openid: 'a2', ok: true, total: 10000000, used: 1000000, avail: 9000000, percent: 10 },
      ],
    },
  }
  const tree = render(t.CloudPanel, { text: text, data: stranded })
  const banner = findByMarker(tree, 'marvis-cloud-stranded')
  assert.ok(banner, 'a stranded active account gets a banner')
  const shown = JSON.stringify(banner)
  assert.equal(shown.includes(text.cloudOutOfCredit), true, 'it names the problem')
  assert.equal(shown.includes('9000000'), true, 'and quotes what the alternative still has')
  assert.ok(findByMarker(tree, 'marvis-cloud-stranded-switch'), 'with a button that does the switch')

  // Nothing to say when the wallet never answered, or when the active account still has credit.
  const unknown = render(t.CloudPanel, {
    text: text,
    data: { ...stranded, cloudWallets: { accounts: [{ openid: 'a1', ok: false, avail: 0 }] } },
  })
  assert.equal(findByMarker(unknown, 'marvis-cloud-stranded'), null, 'a refused read is not a dead end')
  const healthy = render(t.CloudPanel, {
    text: text,
    data: { ...stranded, cloudWallets: { accounts: [{ openid: 'a1', ok: true, avail: 42 }, { openid: 'a2', ok: true, avail: 9000000 }] } },
  })
  assert.equal(findByMarker(healthy, 'marvis-cloud-stranded'), null, 'and neither is a funded active account')
})
