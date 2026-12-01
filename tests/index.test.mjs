/**
 * U57–U61: plugin registration is released when the plugin fiber disposes (M6 R1), and the
 * settings namespace follows the Loader entry id (v1.16).
 *
 * DSH's `registerAdapter` / `registerConfigurableProviders` / `registerModelDiscovery` all
 * attach their cleanup to the LlmRuntime service fiber. `apply()` therefore tracks every
 * returned handle and releases them from its own `ctx.effect` disposer.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, name, inject } from '../.v2-test/targets/index.js'

/** A cordis-like stub: `effect(cb)` runs cb now and records the returned disposer. */
function makeCtx({ withEffect = true } = {}) {
  const disposed = []
  const effects = []
  const disposers = []
  const events = []
  const registered = []
  const ctx = {
    logger: { debug() {} },
    llm: {
      registerAdapter(providers, adapter) {
        registered.push({ kind: 'adapter', providers, adapter })
        const handle = () => disposed.push('adapter')
        handle.replace = () => {}
        return handle
      },
      registerConfigurableProviders(entries) {
        registered.push({ kind: 'configurable', entries })
        return Object.assign(() => disposed.push('configurable'), { replace: () => {} })
      },
      registerModelDiscovery(ns, discover) {
        registered.push({ kind: 'discovery', ns, discover })
        return () => disposed.push('discovery')
      },
    },
  }
  if (withEffect) {
    ctx.effect = (cb) => {
      effects.push(cb)
      const disposer = cb()
      disposers.push(disposer)
      return disposer
    }
  } else {
    ctx.on = (event, cb) => {
      events.push({ event, cb })
    }
  }
  return { ctx, disposed, effects, disposers, events, registered }
}

test('U57 apply releases all five registrations through ctx.effect', () => {
  // v1.16: two adapters (gateway + cloud) and two configurable entries, but only ONE discovery
  // registration — both providers live in the single namespace the host assigns to this Loader
  // entry, and `registerModelDiscovery` rejects a second registration on that namespace.
  // v1.15: the default is cloud-only, so a test that wants both providers asks for gateway mode.
  const { ctx, disposed, disposers, registered } = makeCtx()
  apply(ctx, { cloudOnly: false })
  assert.equal(registered.length, 5, 'gateway mode registers both providers plus one shared discovery')
  assert.deepEqual(disposed, [], 'nothing disposed while the plugin is active')
  assert.equal(typeof ctx.effect, 'function')

  // The disposer captured by ctx.effect is what cordis runs on fiber teardown.
  const disposer = disposers[0]
  assert.equal(typeof disposer, 'function')
  disposer()
  assert.deepEqual(
    disposed.sort(),
    ['adapter', 'adapter', 'configurable', 'configurable', 'discovery'],
    'every tracked handle must be released on teardown, or a plugin reload leaks LLM registrations',
  )
  disposer()
  assert.equal(disposed.length, 5, 'releasing twice is a no-op')
})

test('U58 apply falls back to ctx.on("dispose") when ctx.effect is unavailable', () => {
  const { ctx, disposed, events } = makeCtx({ withEffect: false })
  apply(ctx, { cloudOnly: false })
  assert.equal(events.length, 1, 'a harness without ctx.effect still gets exactly one dispose hook')
  assert.equal(events[0].event, 'dispose')
  events[0].cb()
  assert.deepEqual(
    disposed.sort(),
    ['adapter', 'adapter', 'configurable', 'configurable', 'discovery'],
    'the ctx.on("dispose") fallback must release the same five handles as ctx.effect',
  )
})

test('U59 a failing later registration releases the earlier ones and rethrows', () => {
  const { ctx, disposed } = makeCtx()
  // v1.16 registration order is adapter(marvis) -> configurable(marvis) -> adapter(marvis-cloud)
  // -> configurable(marvis-cloud) -> discovery. The gateway's configurable call is the first
  // registration that can fail in the OUTER try, so only the gateway adapter was tracked then.
  ctx.llm.registerConfigurableProviders = () => {
    throw new Error('boom')
  }
  assert.throws(
    () => apply(ctx, { cloudOnly: false }),
    /boom/,
    'a broken configurable registration must surface to the host instead of being swallowed',
  )
  assert.deepEqual(
    disposed.sort(),
    ['adapter'],
    'the one handle tracked before the throwing registration is released before the error escapes',
  )
})

test('U57b the default is cloud-only: one provider, three registrations', () => {
  // What a fresh install actually gets in v1.15 -- the gateway provider is not registered,
  // so the model picker never offers an entry whose calls cannot succeed.
  const { ctx, registered } = makeCtx()
  apply(ctx, {})
  assert.equal(registered.length, 3, 'the default registers one provider')
  assert.deepEqual(
    registered.map((entry) => entry.kind),
    ['adapter', 'configurable', 'discovery'],
    'the cloud adapter/configurable pair is followed by the single shared discovery call',
  )
  assert.deepEqual(registered[0].providers, ['marvis-cloud'], 'cloudOnly defaults to true, so only the cloud adapter registers')
  assert.equal(
    registered[2].ns,
    registered[1].entries[0].settingsNs,
    'discovery must name the same namespace as the configurable entry: a second namespace on one Loader entry is exactly what the host rejects with DUPLICATE_DISCOVERY',
  )

  // And the flag brings the pair back.
  const gateway = makeCtx()
  apply(gateway.ctx, { cloudOnly: false })
  assert.deepEqual(
    gateway.registered.filter((entry) => entry.kind === 'adapter').map((entry) => entry.providers),
    [['marvis'], ['marvis-cloud']],
    'cloudOnly:false restores both adapters, gateway first',
  )
})

test('U65 plugin metadata stays stable', () => {
  assert.equal(name, 'dsh-connect-marvis')
  assert.deepEqual(inject, ['llm'])
})

test('U60 the documented cloudEnabled config switch actually disables the cloud provider', () => {
  // normalizeConfig drops fields outside its frozen 21-field table, so `cloudEnabled` never
  // reaches the normalised object. Reading the switch from `config` therefore made
  // `cloudEnabled: false` a no-op and left only the env var working — the docs promised both.
  const on = makeCtx()
  apply(on.ctx, { cloudOnly: false })
  assert.equal(on.registered.length, 5, 'cloud provider registers by default')
  assert.deepEqual(
    on.registered.filter((entry) => entry.kind === 'adapter').map((entry) => entry.providers),
    [['marvis'], ['marvis-cloud']],
    'the baseline count corresponds to two real adapters, not a changed discovery call',
  )

  const off = makeCtx()
  apply(off.ctx, { cloudOnly: false, cloudEnabled: false })
  assert.equal(off.registered.length, 3, 'only the gateway provider registers when switched off')
  assert.deepEqual(
    off.registered.map((entry) => entry.kind),
    ['adapter', 'configurable', 'discovery'],
  )
  assert.deepEqual(off.registered[0].providers, ['marvis'], 'the surviving adapter is the gateway one, not the cloud one')

  const neither = makeCtx()
  apply(neither.ctx, { cloudEnabled: false, cloudOnly: true })
  assert.equal(
    neither.registered.length,
    0,
    'cloudEnabled:false in the default cloud-only mode leaves nothing registered — the gateway stays hidden',
  )

  // The env var must keep working too, and the explicit field must beat it.
  const envOff = makeCtx()
  const saved = process.env.MARVIS_CLOUD_ENABLED
  process.env.MARVIS_CLOUD_ENABLED = '0'
  try {
    apply(envOff.ctx, { cloudOnly: false })
  } finally {
    if (saved === undefined) delete process.env.MARVIS_CLOUD_ENABLED
    else process.env.MARVIS_CLOUD_ENABLED = saved
  }
  assert.equal(envOff.registered.length, 3, 'MARVIS_CLOUD_ENABLED=0 disables the cloud provider')
  assert.deepEqual(
    envOff.registered.filter((entry) => entry.kind === 'adapter').map((entry) => entry.providers),
    [['marvis']],
    'the env off-switch removes the cloud adapter rather than the gateway one',
  )

  const explicitWins = makeCtx()
  process.env.MARVIS_CLOUD_ENABLED = '0'
  try {
    apply(explicitWins.ctx, { cloudOnly: false, cloudEnabled: true })
  } finally {
    if (saved === undefined) delete process.env.MARVIS_CLOUD_ENABLED
    else process.env.MARVIS_CLOUD_ENABLED = saved
  }
  assert.equal(explicitWins.registered.length, 5, 'explicit true beats the env off-switch')
  assert.deepEqual(
    explicitWins.registered.filter((entry) => entry.kind === 'adapter').map((entry) => entry.providers),
    [['marvis'], ['marvis-cloud']],
    'both adapters come back when the explicit field beats the env var',
  )
})

test('U62 a Loader-validated config still honours cloudOnly, because the raw input lives on the fiber', () => {
  // v1.21 audit F1 (P0): Cordis calls `Config['~standard'].validate` before activation and
  // rebuilds the object from the frozen field table, so `cloudOnly`/`cloudEnabled` never reach
  // `apply()`. The untouched input stays on `fiber.config`, which is where the switches must be
  // read from. Every earlier test passed a raw object straight into `apply()` and so missed it.
  const validated = makeCtx()
  validated.ctx.fiber = { config: { cloudOnly: false, cloudEnabled: false } }
  apply(validated.ctx, {})
  assert.equal(validated.registered.length, 3, 'cloudEnabled:false disables the cloud provider')
  assert.deepEqual(validated.registered[0].providers, ['marvis'], 'the gateway adapter is the survivor')

  const gatewayOnly = makeCtx()
  gatewayOnly.ctx.fiber = { config: { cloudOnly: false } }
  apply(gatewayOnly.ctx, {})
  assert.equal(gatewayOnly.registered.length, 5, 'cloudOnly:false brings the gateway provider back')

  // No fiber at all (bare cordis Context, CLI): fall back to what was passed in.
  const plain = makeCtx()
  apply(plain.ctx, { cloudOnly: false, cloudEnabled: false })
  assert.equal(plain.registered.length, 3, 'the direct argument still works without a fiber')
})
test('U61 a Loader-mounted ctx publishes the entry id as the settings namespace for both providers', () => {
  // v1.16: the host derives the settings namespace from the Loader entry id and the models page
  // filters out every provider whose `settingsNs` is not a published namespace. A fiber-bearing
  // ctx is the mounted shape; both entries must therefore name `dsh-connect-marvis`, or the
  // plugin exists in the model picker but is invisible in Settings → Models.
  const { ctx, disposers, registered } = makeCtx()
  ctx.fiber = { entry: { options: { id: 'dsh-connect-marvis' } } }
  apply(ctx, { cloudOnly: false })
  const configurable = registered.filter((entry) => entry.kind === 'configurable')
  assert.equal(configurable.length, 2, 'gateway mode registers both providers as configurable entries')
  for (const entry of configurable) {
    assert.equal(
      entry.entries[0].settingsNs,
      'dsh-connect-marvis',
      'both providers must publish the namespace the Loader actually serves, or the plugin is invisible in Settings → Models',
    )
  }
  // `cloud && ctx.fiber` also starts the renewal loop here; run the effect disposers so the
  // test leaves no timer (and no interval) behind.
  for (const dispose of disposers) dispose()
})
