/**
 * C-CFG01..C-CFG14: the cloud provider's on/off switch and namespace.
 *
 * These assert the *decision order* (explicit config > env > default ON), because the
 * provider is additive: an accidental default-off would silently remove the only path that
 * works with the local client closed, and an accidental default-on when someone asked for
 * it off would be just as wrong.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { CLOUD_PROVIDER, CLOUD_SETTINGS_NAMESPACE, cloudEnabled } from '../.v2-test/targets/cloud-config.js'

test('C-CFG01 the settings namespace is not the gateway namespace', () => {
  // DSH throws DUPLICATE_DISCOVERY when two registrations share a namespace.
  assert.equal(CLOUD_SETTINGS_NAMESPACE, 'marvis-cloud')
  assert.notEqual(CLOUD_SETTINGS_NAMESPACE, 'marvis')
})

test('C-CFG02 the provider id is not the gateway provider id', () => {
  assert.equal(CLOUD_PROVIDER, 'marvis-cloud')
  assert.notEqual(CLOUD_PROVIDER, 'marvis')
})

test('C-CFG03 defaults to enabled with no config and no env', () => {
  assert.equal(cloudEnabled(undefined, {}), true)
  assert.equal(cloudEnabled({}, {}), true)
  assert.equal(cloudEnabled(null, {}), true)
})

test('C-CFG04 explicit false disables', () => {
  assert.equal(cloudEnabled({ cloudEnabled: false }, {}), false)
})

test('C-CFG05 explicit true enables even when the env says off', () => {
  // Explicit config must win: an operator who set the field should not be overridden by a
  // stale environment variable.
  assert.equal(cloudEnabled({ cloudEnabled: true }, { MARVIS_CLOUD_ENABLED: '0' }), true)
})

test('C-CFG06 every documented falsy string disables via config', () => {
  for (const value of ['0', 'false', 'off', 'no', 'disabled']) {
    assert.equal(cloudEnabled({ cloudEnabled: value }, {}), false, `config ${value}`)
  }
})

test('C-CFG07 falsy strings are case- and whitespace-insensitive', () => {
  for (const value of ['OFF', ' off ', 'False', 'NO', 'DISABLED']) {
    assert.equal(cloudEnabled({ cloudEnabled: value }, {}), false, `config ${JSON.stringify(value)}`)
  }
})

test('C-CFG08 any other string enables', () => {
  for (const value of ['1', 'true', 'on', 'yes', 'enabled', 'anything']) {
    assert.equal(cloudEnabled({ cloudEnabled: value }, {}), true, `config ${value}`)
  }
})

test('C-CFG09 numeric zero disables, other numbers enable', () => {
  assert.equal(cloudEnabled({ cloudEnabled: 0 }, {}), false)
  assert.equal(cloudEnabled({ cloudEnabled: 1 }, {}), true)
  assert.equal(cloudEnabled({ cloudEnabled: 42 }, {}), true)
})

test('C-CFG10 env disables when config is silent', () => {
  assert.equal(cloudEnabled({}, { MARVIS_CLOUD_ENABLED: '0' }), false)
  assert.equal(cloudEnabled(undefined, { MARVIS_CLOUD_ENABLED: 'off' }), false)
})

test('C-CFG11 env enables when config is silent', () => {
  assert.equal(cloudEnabled({}, { MARVIS_CLOUD_ENABLED: '1' }), true)
  assert.equal(cloudEnabled({}, { MARVIS_CLOUD_ENABLED: 'yes' }), true)
})

test('C-CFG12 an empty env var counts as unset, not as false', () => {
  // `MARVIS_CLOUD_ENABLED=` in a shell script must not silently disable the provider.
  assert.equal(cloudEnabled({}, { MARVIS_CLOUD_ENABLED: '' }), true)
})

test('C-CFG13 null config fields fall through to env instead of counting as explicit', () => {
  assert.equal(cloudEnabled({ cloudEnabled: null }, { MARVIS_CLOUD_ENABLED: '0' }), false)
  assert.equal(cloudEnabled({ cloudEnabled: null }, {}), true)
  assert.equal(cloudEnabled({ cloudEnabled: undefined }, { MARVIS_CLOUD_ENABLED: 'off' }), false)
})

test('C-CFG14 unrelated config keys are ignored', () => {
  assert.equal(cloudEnabled({ gatewayPort: 10123, locale: 'zh-CN' }, {}), true)
  assert.equal(cloudEnabled('not-an-object', {}), true)
  assert.equal(cloudEnabled(42, {}), true)
})
