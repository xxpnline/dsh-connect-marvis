// v1.16.1: the Config object must also BE a schema node, not only carry `toJSON`.
//
// What the desktop run proved: `SettingsForms.describe()` calls `volatileForm(schema)`, whose
// first statement reads `schema.meta.volatile`. Our Config was a bare callable, so that threw
//   Cannot read properties of undefined (reading 'volatile')
// and the models page showed "加载提供商目录失败" for EVERY provider — not just Marvis.
//
// These tests pin the shape the host actually walks:
//   1. root `type`/`meta`, enumerable `dict` entries that are nodes (each with its own `toJSON`)
//   2. `Config.dict()` still callable and returning the legacy 30-field string map
//   3. `volatileForm(Config)` over the built lib — the real host function, reproduced byte for
//      byte from `@deepseek-ai/dsh-settings`, must return a form with exactly the volatile keys
//   4. `isVolatilePath` semantics: `['autoSwitch']` true, `['gatewayHost']` false
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { Config, VOLATILE_FIELDS } from '../.v2-test/targets/config.js'

const require = createRequire(import.meta.url)

test('U37 Config is itself a schema node: root type, meta and enumerable dict entries', () => {
  assert.equal(Config.type, 'object', 'the host branches on schema.type; an object root is the only shape volatileForm accepts')
  assert.ok(Config.meta && typeof Config.meta === 'object', 'volatileForm reads schema.meta.volatile first — a missing meta throws and takes the whole provider directory down')
  assert.equal(Config.meta.default !== undefined, true, 'an object node needs a default or the form has no initial value')

  const entries = Object.entries(Config.dict)
  assert.equal(entries.length, VOLATILE_FIELDS.length, 'every volatile field must be an enumerable own property of dict')
  for (const [key, node] of entries) {
    assert.equal(typeof node, 'object', `dict.${key} must be a node object, not a type string`)
    assert.equal(typeof node.type, 'string', `dict.${key}.type must be a string`)
    assert.equal(node.meta.volatile, true, `dict.${key} must be marked volatile or the form drops it`)
    assert.equal(typeof node.toJSON, 'function', `dict.${key}.toJSON is what plainSchema() rebuilds from`)
    const json = node.toJSON()
    assert.equal(json.type, node.type, `dict.${key}.toJSON() must describe the same type`)
  }
})

test('U38 Config.dict() stays callable and keeps the full config type map', () => {
  assert.equal(typeof Config.dict, 'function', 'older cordis builds and our own tests call Config.dict()')
  const types = Config.dict()
  // v1.24: 30 → 34. The cloud route got its own pacing numbers (min interval, jitter, per-minute
  // ceiling, on/off); they are separate from the gateway limiter's four, so they add up rather
  // than replace. v1.24.35 adds contextWarnRatio, the near-window reminder, for 35.
  // v1.25.0 adds contextRescue, the overflow auto-fold toggle, for 36. The
  // assertion stays exact on purpose: a field that silently vanishes from the map is a setting
  // the user can no longer override.
  assert.equal(Object.keys(types).length, 36, 'the map is the full config surface, not just the volatile subset')
  assert.equal(types.cloudPaceEnabled, 'boolean')
  assert.equal(types.cloudMinIntervalMs, 'number')
  assert.equal(types.cloudJitterMs, 'number')
  assert.equal(types.cloudMaxPerMinute, 'number')
  assert.equal(types.gatewayHost, 'string')
  assert.equal(types.maxSwitchesPerCall, 'integer 0..5')
  assert.equal(typeof Config({ gatewayPort: 1234 }).gatewayPort, 'number', 'Config stays callable as a validator')
})

test('U39 the host volatileForm() accepts Config and yields exactly the volatile fields', () => {
  // Reproduced from @deepseek-ai/dsh-settings/lib/index.js — the same statements, with a
  // stand-in for schemastery's `new z(json)` (a constructor, not a callable factory).
  class StandInSchema {
    constructor(json) {
      this.json = json
      this.type = json.type
      this.meta = structuredClone(json.meta ?? {})
      this.dict = Object.fromEntries(
        Object.entries(json.dict ?? {}).map(([key, node]) => [
          key,
          new StandInSchema({ ...node, meta: { ...(node.meta ?? {}) } }),
        ]),
      )
    }
  }
  const z = {
    object: (dict) => ({ type: 'object', meta: { default: {} }, dict }),
  }
  const plainSchema = (schema) => {
    const result = new StandInSchema(schema.toJSON())
    const walk = (node) => {
      delete node.meta.volatile
      for (const child of Object.values(node.dict ?? {})) walk(child)
      if (node.inner) walk(node.inner)
    }
    walk(result)
    return result
  }
  const volatileForm = (schema) => {
    if (schema.meta.volatile) return plainSchema(schema)
    if (schema.type === 'object') {
      const dict = Object.fromEntries(Object.entries(schema.dict ?? {}).flatMap(([key, child]) => {
        const field = volatileForm(child)
        return field === undefined ? [] : [[key, field]]
      }))
      return Object.keys(dict).length === 0 ? undefined : z.object(dict)
    }
    return undefined
  }

  const form = volatileForm(Config)
  assert.ok(form, 'volatileForm must return a form — undefined means the settings card never appears')
  assert.deepEqual(Object.keys(form.dict).sort(), [...VOLATILE_FIELDS].sort(), 'the form exposes exactly the volatile fields and nothing else')
})

test('U40 isVolatilePath says yes only for the declared fields', () => {
  const isVolatilePath = (schema, path) => {
    if (schema.meta.volatile) return true
    const [key, ...rest] = path
    const child = key === undefined ? undefined : schema.dict?.[key]
    return child !== undefined && isVolatilePath(child, rest)
  }
  assert.equal(isVolatilePath(Config, ['autoSwitch']), true)
  assert.equal(isVolatilePath(Config, ['budgetDailyTokens']), true)
  assert.equal(isVolatilePath(Config, ['gatewayHost']), false, 'gatewayHost is only read in apply(); editing it live would look accepted and do nothing')
  assert.equal(isVolatilePath(Config, []), false, 'an empty path is not a volatile field')
})

test('U41 contextWarnRatio defaults on at 0.85 and 0 disables it', () => {
  // The warning is only useful BEFORE the wall: once the window is exceeded the model cannot
  // run, so a "please compress" chat message cannot be sent. That is why the default is on.
  assert.equal(Config({}).contextWarnRatio, 0.85)
  assert.equal(Config({ contextWarnRatio: 0 }).contextWarnRatio, 0)
  assert.equal(Config({ contextWarnRatio: 2 }).contextWarnRatio, 0.99)
  assert.equal(Config({ contextWarnRatio: -1 }).contextWarnRatio, 0)
  // Coercion traps: these must fall back to the default, not become 0 (off) or 1 (clamped).
  assert.equal(Config({ contextWarnRatio: null }).contextWarnRatio, 0.85)
  assert.equal(Config({ contextWarnRatio: '' }).contextWarnRatio, 0.85)
  assert.equal(Config({ contextWarnRatio: true }).contextWarnRatio, 0.85)
  assert.equal(Config({ contextWarnRatio: '0' }).contextWarnRatio, 0)
  assert.equal(Config({ contextWarnRatio: '0.9' }).contextWarnRatio, 0.9)
})

test('U41b contextRescue defaults ON and only an explicit false disables it', () => {
  assert.equal(Config({}).contextRescue, true)
  assert.equal(Config({ contextRescue: false }).contextRescue, false)
  // Coercion traps: a malformed value must not silently disable the rescue.
  assert.equal(Config({ contextRescue: null }).contextRescue, true)
  assert.equal(Config({ contextRescue: '' }).contextRescue, true)
  assert.equal(Config({ contextRescue: 0 }).contextRescue, true)
  assert.equal(Config({ contextRescue: 'false' }).contextRescue, true, 'only a real boolean is a save')
  const types = Config.dict()
  assert.equal(types.contextRescue, 'boolean')
})
