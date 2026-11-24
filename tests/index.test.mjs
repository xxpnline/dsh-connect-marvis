/**
 * U57–U59: plugin registration is released when the plugin fiber disposes (M6 R1).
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
        registered.push({ kind: 'providers', entries })
        return Object.assign(() => disposed.push('providers'), { replace: () => {} })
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

test('U57 apply releases all six registrations through ctx.effect', () => {
  // Three registrations for the gateway provider plus three for the cloud provider
  // (PLAN-CLOUD-V2 §1: the cloud path is a second provider, not a fallback inside the first).
  const { ctx, disposed, disposers, registered } = makeCtx()
  apply(ctx, {})
  assert.equal(registered.length, 6)
  assert.deepEqual(disposed, [], 'nothing disposed while the plugin is active')
  assert.equal(typeof ctx.effect, 'function')

  // The disposer captured by ctx.effect is what cordis runs on fiber teardown.
  const disposer = disposers[0]
  assert.equal(typeof disposer, 'function')
  disposer()
  assert.deepEqual(disposed.sort(), [
    'adapter', 'adapter', 'discovery', 'discovery', 'providers', 'providers',
  ])
  disposer()
  assert.equal(disposed.length, 6, 'releasing twice is a no-op')
})

test('U58 apply falls back to ctx.on("dispose") when ctx.effect is unavailable', () => {
  const { ctx, disposed, events } = makeCtx({ withEffect: false })
  apply(ctx, {})
  assert.equal(events.length, 1)
  assert.equal(events[0].event, 'dispose')
  events[0].cb()
  assert.deepEqual(disposed.sort(), [
    'adapter', 'adapter', 'discovery', 'discovery', 'providers', 'providers',
  ])
})

test('U59 a failing later registration releases the earlier ones and rethrows', () => {
  const { ctx, disposed } = makeCtx()
  ctx.llm.registerModelDiscovery = () => {
    throw new Error('boom')
  }
  assert.throws(() => apply(ctx, {}), /boom/)
  assert.deepEqual(disposed.sort(), ['adapter', 'providers'])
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
  apply(on.ctx, {})
  assert.equal(on.registered.length, 6, 'cloud provider registers by default')

  const off = makeCtx()
  apply(off.ctx, { cloudEnabled: false })
  assert.equal(off.registered.length, 3, 'only the gateway provider registers when switched off')
  assert.deepEqual(
    off.registered.map((entry) => entry.kind),
    ['adapter', 'providers', 'discovery'],
  )
  assert.deepEqual(off.registered[0].providers, ['marvis'])

  // The env var must keep working too, and the explicit field must beat it.
  const envOff = makeCtx()
  const saved = process.env.MARVIS_CLOUD_ENABLED
  process.env.MARVIS_CLOUD_ENABLED = '0'
  try {
    apply(envOff.ctx, {})
  } finally {
    if (saved === undefined) delete process.env.MARVIS_CLOUD_ENABLED
    else process.env.MARVIS_CLOUD_ENABLED = saved
  }
  assert.equal(envOff.registered.length, 3, 'MARVIS_CLOUD_ENABLED=0 disables the cloud provider')

  const explicitWins = makeCtx()
  process.env.MARVIS_CLOUD_ENABLED = '0'
  try {
    apply(explicitWins.ctx, { cloudEnabled: true })
  } finally {
    if (saved === undefined) delete process.env.MARVIS_CLOUD_ENABLED
    else process.env.MARVIS_CLOUD_ENABLED = saved
  }
  assert.equal(explicitWins.registered.length, 6, 'explicit true beats the env off-switch')
})
