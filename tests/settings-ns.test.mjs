/**
 * Direct tests for `src/settings-ns.ts` — which settings namespace this plugin may publish.
 *
 * Why this module exists: the DSH settings service publishes one namespace per **Loader entry**,
 * and it is always `entry.options.id`. The model settings page then looks the plugin up with an
 * exact `namespaces.get(entry.settingsNs)`. A plugin that hard-codes its own namespace is
 * therefore invisible on that page — no error, no log, the row simply does not exist.
 * `settingsNamespaceOf(ctx)` reads the real id off `ctx.fiber.entry.options.id` and falls back to
 * a constant only for hosts that mount the plugin without a Loader entry (a bare test harness,
 * `ctx.plugin()` called directly). These tests pin both halves: a real id wins verbatim, and every
 * shape that cannot supply one lands on the fallback instead of the string `'undefined'`.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { FALLBACK_SETTINGS_NAMESPACE, settingsNamespaceOf } from '../.v2-test/targets/settings-ns.js'

test('S01 the fallback namespace is the historical `marvis`', () => {
  assert.equal(
    FALLBACK_SETTINGS_NAMESPACE,
    'marvis',
    'the fallback is the namespace hosts without a Loader entry have always served, so a bare harness still reaches the settings row',
  )
})

test('S02 a Loader entry id wins over the fallback', () => {
  const ctx = { fiber: { entry: { options: { id: 'dsh-connect-marvis' } } } }
  assert.equal(
    settingsNamespaceOf(ctx),
    'dsh-connect-marvis',
    'the real desktop entry id must be returned verbatim: any other value names a namespace the host never publishes, and the provider is filtered out of the settings page',
  )
})

test('S03 absent contexts fall back instead of throwing', () => {
  assert.equal(
    settingsNamespaceOf({}),
    'marvis',
    'a bare ctx (a `ctx.plugin()` mount) carries no Loader entry, so the fallback is the only namespace available',
  )
  assert.equal(
    settingsNamespaceOf(undefined),
    'marvis',
    'an undefined context must be tolerated: callers may invoke the helper before a ctx exists',
  )
  assert.equal(
    settingsNamespaceOf(null),
    'marvis',
    'a null context must be tolerated for the same reason — throwing here would kill `apply()` before the provider registers',
  )
})

test('S04 partial Loader shapes fall back, never the string `undefined`', () => {
  assert.equal(
    settingsNamespaceOf({ fiber: {} }),
    'marvis',
    'a fiber without an entry is a harness shape, not a namespace source, and must not leak `undefined` into `settingsNs`',
  )
  assert.equal(
    settingsNamespaceOf({ fiber: { entry: {} } }),
    'marvis',
    'an entry without options is a harness shape, not a namespace source, and must not leak `undefined` into `settingsNs`',
  )
  assert.equal(
    settingsNamespaceOf({ fiber: { entry: { options: {} } } }),
    'marvis',
    'options without an id must fall back: `undefined` is not a namespace and would hide the provider silently',
  )
})

test('S05 an empty id is not a namespace', () => {
  assert.equal(
    settingsNamespaceOf({ fiber: { entry: { options: { id: '' } } } }),
    'marvis',
    'the empty string is no entry id at all, so it must not be published as a namespace that can never match',
  )
})

test('S06 a non-string id falls back instead of being coerced', () => {
  assert.equal(
    settingsNamespaceOf({ fiber: { entry: { options: { id: 42 } } } }),
    'marvis',
    'a numeric id is a malformed Loader entry, and coercing it to `"42"` would name a namespace the host never publishes',
  )
})

test('S07 an explicit fallback argument overrides the constant, but not a real id', () => {
  assert.equal(
    settingsNamespaceOf(undefined, 'marvis-cloud'),
    'marvis-cloud',
    'the second parameter is the caller-chosen fallback for hosts without a Loader entry, so it must replace the constant',
  )
  assert.equal(
    settingsNamespaceOf({}, 'marvis-cloud'),
    'marvis-cloud',
    'the explicit fallback applies whenever no usable id is present',
  )
  assert.equal(
    settingsNamespaceOf({ fiber: { entry: { options: { id: 'dsh-connect-marvis' } } } }, 'marvis-cloud'),
    'dsh-connect-marvis',
    'the fallback is only a fallback: a real Loader id must still win when both are available',
  )
})

test('S08 an id with surrounding spaces is returned untrimmed', () => {
  // Honest behaviour of the source: the guard is `typeof id === 'string' && id !== ''`, so any
  // non-empty string is returned exactly as given. A Loader id is a package name and never
  // contains spaces, so no trimming is done on purpose: silently rewriting an id would turn a
  // host bug into a namespace that still does not exist, hiding the problem further.
  assert.equal(
    settingsNamespaceOf({ fiber: { entry: { options: { id: ' marvis ' } } } }),
    ' marvis ',
    'the id is accepted verbatim and must not be trimmed, because a Loader id never carries spaces and a rewrite would mask a host defect',
  )
})
