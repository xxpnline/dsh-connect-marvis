/**
 * Direct tests for `src/volatile.ts` — the Cordis "volatile config" protocol, hand-implemented.
 *
 * Why this module exists: the settings form may only edit fields marked volatile, and it writes
 * them through a ref object carrying `Symbol.for('cosmokit.volatile.write')`. This module
 * implements that protocol with no dependency, so `config.ts` can expose a schema without
 * importing `@deepseek-ai/schemastery` (which the artifact gate forbids as a static host import).
 *
 * Three separate promises are pinned here: the ref shape itself (`createVolatile`, the shared
 * symbol, `isVolatile`, `unwrapVolatile`), a normalised config that keeps volatile fields live
 * (`liveConfig`), and the plain snapshot the rest of the plugin consumes (`unwrapConfig`). The
 * cheap paths matter as much as the live ones — `liveConfig` returning a copy when nothing is
 * volatile, or `unwrapConfig` allocating on a null, would be invisible to a functional test but
 * is exactly the kind of quiet waste this module was factored out to avoid.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  VOLATILE_WRITE,
  createVolatile,
  isVolatile,
  liveConfig,
  unwrapConfig,
  unwrapVolatile,
} from '../.v2-test/targets/volatile.js'

test('V01 createVolatile carries the initial value', () => {
  assert.equal(createVolatile('secret').get(), 'secret', 'a ref built around a string must read back that string — the settings service hands this object to the form')
  assert.equal(createVolatile(0).get(), 0, 'a falsy value such as 0 is a legitimate setting and must not be dropped or substituted')
  assert.equal(createVolatile(false).get(), false, 'a boolean false is a legitimate setting and must read back unchanged')
  const object = { nested: true }
  assert.equal(createVolatile(object).get(), object, 'objects pass through by identity; the protocol does not clone what it is given')
})

test('V02 the write method replaces the value the ref reports', () => {
  const ref = createVolatile(1)
  ref[VOLATILE_WRITE](2)
  assert.equal(ref.get(), 2, 'the Loader applies a settings write through the shared symbol, so the ref must report the new value afterwards')
  ref[VOLATILE_WRITE](3)
  assert.equal(ref.get(), 3, 'a second write must win too — the ref holds mutable state, not a one-shot cache')
})

test('V03 the write key is the shared `cosmokit.volatile.write` symbol', () => {
  assert.equal(
    VOLATILE_WRITE,
    Symbol.for('cosmokit.volatile.write'),
    'the host finds the write method by this exact registry symbol; any other key would make every settings write a silent no-op across module copies',
  )
  assert.equal(
    Symbol.keyFor(VOLATILE_WRITE),
    'cosmokit.volatile.write',
    'the key must be registry-registered (not a fresh Symbol) so a separate copy of cosmokit in the same process resolves the same method',
  )
})

test('V04 isVolatile recognises refs structurally and rejects plain values', () => {
  assert.equal(isVolatile(createVolatile('x')), true, 'a ref produced by createVolatile is the canonical positive case')
  assert.equal(isVolatile({}), false, 'a plain object without the symbol is an ordinary config value, not a ref')
  assert.equal(isVolatile(null), false, 'null is not an object with a protocol method and must not crash the guard')
  assert.equal(isVolatile(undefined), false, 'undefined is not a ref; isVolatile is called on arbitrary config values')
  assert.equal(isVolatile(42), false, 'a number can never be a ref; the guard is used on scalars during a sweep')
  assert.equal(isVolatile('ref'), false, 'a string can never be a ref, even if it looks like one')
  // Honest behaviour of the source: the guard is symbol membership only — it does not also probe
  // for `get`. That is deliberate, because cosmokit's own `isVolatile` is the same structural
  // test across module copies; a deeper probe would disagree with the host on a partially built
  // ref. Such a malformed value would only fail later, inside `unwrapVolatile`.
  assert.equal(
    isVolatile({ [VOLATILE_WRITE]: () => {} }),
    true,
    'the check is structural by design: the shared symbol is the marker, so a ref written by another copy of cosmokit counts without sharing a prototype',
  )
})

test('V05 unwrapVolatile peels exactly one level', () => {
  assert.equal(unwrapVolatile(createVolatile('live')), 'live', 'a ref must yield its current value; callers use this to read a volatile field as a plain one')
  assert.equal(unwrapVolatile('plain'), 'plain', 'a non-ref passes through unchanged, so the helper can be applied unconditionally')
  assert.equal(unwrapVolatile(undefined), undefined, 'undefined is a legal non-ref value and must survive the call')
  const nested = createVolatile(createVolatile(7))
  assert.equal(
    unwrapVolatile(nested),
    nested.get(),
    'only ONE level is peeled — the protocol never nests refs, and pretending otherwise would hide a malformed config',
  )
  // Consequence of the shallow symbol-only `isVolatile` above: a value carrying the write symbol
  // but no `get()` is accepted by the guard and only fails here, when the protocol is actually
  // used. Pinned so the failure mode is a TypeError at the boundary, not a silently wrong value.
  assert.throws(
    () => unwrapVolatile({ [VOLATILE_WRITE]: () => {} }),
    TypeError,
    'a symbol-only malformed ref must fail loudly at unwrap time rather than be passed through as if it were a plain value',
  )
})

test('V06 liveConfig keeps the volatile field live, including later writes', () => {
  const base = { showReasoning: false, gatewayPort: 10123 }
  const ref = createVolatile(true)
  const live = liveConfig(base, { showReasoning: ref, gatewayPort: 9999 })

  assert.equal(live.showReasoning, true, 'the snapshot says false but the host handed over a live ref, and the live value must win on every read')
  assert.equal(live.gatewayPort, 10123, 'a non-volatile field comes from the normalised snapshot, not from the raw input')
  assert.equal(live === base, false, 'a live config is a distinct view, so the base snapshot itself stays untouched for callers that kept it')

  ref[VOLATILE_WRITE](false)
  assert.equal(live.showReasoning, false, 'the same object must reflect the new value after a write: the getter re-reads the ref, so no rebuild and no plugin restart is needed')
  ref[VOLATILE_WRITE](true)
  assert.equal(live.showReasoning, true, 'the getter stays live across repeated writes, not just the first one')
  assert.equal(base.showReasoning, false, 'the base snapshot is never mutated by a write; only the view changes')
})

test('V07 liveConfig without a volatile key returns the base object itself', () => {
  const base = { showReasoning: false, gatewayPort: 10123 }
  assert.equal(
    liveConfig(base, { gatewayPort: 9999 }),
    base,
    'with nothing volatile there is nothing to keep live, so the cheap path must hand back the same object instead of allocating a copy',
  )
  assert.equal(
    liveConfig(base, { gatewayPort: createVolatile(9999) }) === base,
    false,
    'the guard is per value, not per key name: a volatile `gatewayPort` would still build a view, proving the cheap path is not taken blindly',
  )
})

test('V08 liveConfig prefers the normalised base for non-volatile raw keys', () => {
  const base = { maxSwitchesPerCall: 2, gatewayToken: 'from-base' }
  const live = liveConfig(base, { maxSwitchesPerCall: 5, gatewayToken: 'raw-junk' })
  assert.equal(
    live.maxSwitchesPerCall,
    2,
    '`apply()` has already merged and normalised raw values into `base`; a raw non-volatile value is pre-normalisation input and must not leak through',
  )
  assert.equal(live.gatewayToken, 'from-base', 'the same rule applies to every non-volatile key, regardless of type')
})

test('V09 liveConfig tolerates missing or non-object raw input', () => {
  const base = { showReasoning: false }
  assert.equal(liveConfig(base, undefined), base, 'a plugin mounted without a settings write hands over undefined and must still get a usable config')
  assert.equal(liveConfig(base, null), base, 'null raw input is the same harness case and must not throw')
  assert.equal(liveConfig(base, 'nope'), base, 'a string is not a record of config keys, so the guard must fall back to the base instead of throwing')
  assert.equal(liveConfig(base, 42), base, 'a number is not a record of config keys and must be ignored the same way')
  assert.equal(liveConfig(base, []), base, 'an empty array has no volatile keys, so it takes the cheap path rather than being treated as an object of settings')
})

test('V10 liveConfig keeps keys enumerable and in the base order', () => {
  const base = { first: 1, showReasoning: false, last: 3 }
  const ref = createVolatile(true)
  const live = liveConfig(base, { showReasoning: ref })

  assert.equal(Object.keys(live).join(','), 'first,showReasoning,last', 'a settings form iterates `Object.keys()`, so the live view must expose exactly the same keys in the same order as the snapshot')
  assert.equal(Object.keys(live).includes('showReasoning'), true, 'the volatile field itself must stay visible; dropping it would hide the control from the form')
  const descriptor = Object.getOwnPropertyDescriptor(live, 'showReasoning')
  assert.equal(descriptor.enumerable, true, 'the descriptor must stay enumerable, otherwise `Object.keys`/`for…in` skip the live field')
  assert.equal(descriptor.configurable, true, 'the descriptor must stay configurable like the normalised config it mirrors, or a later re-wrap would throw')
  assert.equal(typeof descriptor.get, 'function', 'the live field is a getter; a data property would freeze the value at view-build time')
  assert.equal('value' in descriptor, false, 'a getter descriptor must not also carry a stale data value')
  assert.equal(
    Object.getPrototypeOf(live),
    Object.getPrototypeOf(base),
    'the view shares the prototype of the snapshot it wraps, so helper methods on a normalised config still resolve',
  )
})

test('V11 unwrapConfig resolves a top-level volatile key', () => {
  const out = unwrapConfig({ showReasoning: createVolatile(true), gatewayPort: 10123 })
  assert.equal(out.showReasoning, true, 'the snapshot handed to runtime code must carry plain values, never a ref the caller has to know about')
  assert.equal(out.gatewayPort, 10123, 'non-volatile keys are copied through unchanged')
})

test('V12 unwrapConfig resolves volatile values nested one level deep', () => {
  const input = { quotaGuard: { enabled: true, minAvail: createVolatile(5000) }, gatewayPort: 10123 }
  const out = unwrapConfig(input)
  assert.equal(out.quotaGuard.minAvail, 5000, 'a ref inside a nested record must be resolved too, otherwise the plain-value promise only holds at the top level')
  assert.equal(out.quotaGuard.enabled, true, 'the sibling non-volatile keys of the nested record are carried over unchanged')
  assert.equal(out.gatewayPort, 10123, 'top-level scalars keep their value while the nested sweep runs')
  assert.equal(out.quotaGuard === input.quotaGuard, false, 'the nested record is rebuilt because one of its values was a ref; reusing it would leave the ref reachable')
})

test('V13 unwrapConfig resolves volatile elements of an array', () => {
  const out = unwrapConfig({ cooldownStepsMs: [createVolatile(1000), 0, 'plain'] })
  assert.equal(Array.isArray(out.cooldownStepsMs), true, 'an array must stay an array; a settings value of that shape is a list, not a record')
  assert.equal(out.cooldownStepsMs.length, 3, 'the sweep must preserve every element, including falsy ones')
  assert.equal(out.cooldownStepsMs[0], 1000, 'a ref element must be resolved to its current value')
  assert.equal(out.cooldownStepsMs[1], 0, 'a plain falsy element passes through untouched')
  assert.equal(out.cooldownStepsMs[2], 'plain', 'a plain truthy element passes through untouched')
})

test('V14 unwrapConfig turns absent input into an empty object and passes values through', () => {
  assert.equal(Object.keys(unwrapConfig(undefined)).length, 0, 'undefined means "no config to unwrap" and must yield an empty record, not throw')
  assert.equal(Object.keys(unwrapConfig(null)).length, 0, 'null is the same harness case and must yield an empty record')
  assert.equal(Object.keys(unwrapConfig('nope')).length, 0, 'a non-object has no keys to unwrap; treating it as empty keeps the caller total')
  assert.equal(Object.keys(unwrapConfig(42)).length, 0, 'a number has no keys to unwrap and must not be iterated as if it did')
  const value = { plain: 'kept' }
  assert.equal(unwrapConfig({ value }).value, value, 'an object with no refs is passed through by identity, so callers do not pay for a copy')
})
