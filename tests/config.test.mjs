import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, DEFAULTS, VOLATILE_FIELDS, normalizeConfig } from '../.v2-test/targets/config.js'

test('U25 defaults are valid and match the frozen Gate 0 numbers', () => {
  const config = normalizeConfig()
  assert.equal(config.gatewayHost, '127.0.0.1')
  assert.equal(config.gatewayPort, 10123)
  assert.equal(config.cdpPort, 9222)
  assert.equal(config.autoDiscover, true)
  assert.equal(config.reuseConversation, true)
  assert.equal(config.requestTimeoutMs, 180000)
  assert.equal(config.idleTimeoutMs, 60000)
  assert.equal(config.showReasoning, false)
  assert.equal(config.imageInput, false)
  assert.equal(config.locale, 'auto')
  assert.equal(config.quotaGuardEnabled, true)
  assert.equal(config.quotaMinAvail, 1000)
  assert.equal(config.quotaTtlMs, 60000)
})

test('U26 a config without a token or with junk never throws', () => {
  for (const input of [undefined, null, {}, { gatewayPort: 'abc' }, { gatewayPort: -5 }, 'nope', 42]) {
    const config = normalizeConfig(input)
    assert.equal(config.gatewayPort, DEFAULTS.gatewayPort)
    assert.equal(config.gatewayToken, '')
  }
  assert.equal(normalizeConfig({ gatewayPort: '20202' }).gatewayPort, 20202)
  assert.equal(normalizeConfig({ locale: 'fr' }).locale, 'auto')
})

test('U27 nested quotaGuard merges over flat legacy keys', () => {
  assert.deepEqual(
    (({ quotaGuardEnabled, quotaMinAvail, quotaTtlMs }) => ({ quotaGuardEnabled, quotaMinAvail, quotaTtlMs }))(
      normalizeConfig({ quotaGuard: { enabled: false, minAvail: 5000, ttlMs: 1000 } }),
    ),
    { quotaGuardEnabled: false, quotaMinAvail: 5000, quotaTtlMs: 1000 },
  )
  assert.equal(normalizeConfig({ quotaGuard: { minAvail: 7 } }).quotaMinAvail, 7)
  assert.equal(normalizeConfig({ quotaGuard: { enabled: false } }).quotaGuardEnabled, false)
})

test('U27b Config is callable (cordis schema resolution) and descriptive', () => {
  assert.equal(typeof Config, 'function')
  assert.equal(Config({ gatewayPort: 1234 }).gatewayPort, 1234)
  assert.match(Config.toString(), /MarvisProviderConfig/)
  assert.equal(typeof Config.dict(), 'object')
})

test('U28 custom models are filtered and coerced', () => {
  const config = normalizeConfig({ customModels: [{ id: 'glm', name: 'GLM' }, { id: '' }, null, { name: 'no id' }] })
  assert.deepEqual(config.customModels, [{ id: 'glm', name: 'GLM' }])
})

// ---------------------------------------------------------------------------
// Config.toJSON() — the schema the DSH settings service rebuilds with
// `new z(json)`. This is load-bearing UI, not decoration:
// the settings service publishes a form for a plugin ONLY IF
// `entry.fiber.runtime.Config` has a `toJSON` AND at least one field is marked
// `meta.volatile === true`. Without both, the plugin is silently absent from
// the model settings page — no error appears anywhere to explain it. So the
// shape must stay exactly what schemastery-3 can rebuild:
//   { type: 'object', meta: { default: {} },
//     dict: { <field>: { type, meta: { default, description, volatile: true } } } }
// ---------------------------------------------------------------------------

test('U29 Config.toJSON() is a schemastery-shaped object node', () => {
  const json = Config.toJSON()
  assert.equal(json.type, 'object', 'schemastery rebuilds a form only from an object-rooted schema tree')
  assert.deepEqual(json.meta.default, {}, 'an object node must default to an empty object or the form has no initial value to show')
  assert.equal(typeof json.dict, 'object', 'schemastery reads per-field nodes from dict; a missing dict yields an empty form')
  assert.ok(json.dict !== null && !Array.isArray(json.dict), 'dict must be a plain keyed object, not null or an array')
  assert.equal(Object.getPrototypeOf(json.dict), Object.prototype, 'dict must be a plain object so schemastery can enumerate fields')
})

test('U30 every key in toJSON().dict exists in Config.dict() (anti-rot)', () => {
  const schemaKeys = Object.keys(Config.toJSON().dict)
  const legacyKeys = Object.keys(Config.dict())
  assert.ok(schemaKeys.length > 0, 'an empty schema tree means no field is editable and the settings form never appears')
  for (const key of schemaKeys) {
    assert.ok(legacyKeys.includes(key), `schema field "${key}" is absent from Config.dict() — the config grew a field the settings form cannot see`)
  }
})

test('U31 every field node carries a type, an own default, and volatile:true', () => {
  const dict = Config.toJSON().dict
  const keys = Object.keys(dict)
  assert.ok(keys.length > 0, 'at least one volatile field is required or the settings service skips this plugin entirely')
  for (const key of keys) {
    const node = dict[key]
    assert.equal(typeof node.type, 'string', `field "${key}" needs a type string for schemastery to build an editor widget`)
    assert.equal(typeof node.meta, 'object', `field "${key}" needs meta or it cannot be marked editable`)
    assert.ok(node.meta !== null, `field "${key}" meta must be an object, not null`)
    assert.ok(Object.prototype.hasOwnProperty.call(node.meta, 'default'), `field "${key}" needs an own default property so the form starts from the configured value`)
    // A field without volatile:true is not editable from the settings form at all.
    assert.equal(node.meta.volatile, true, `field "${key}" must be marked volatile:true, otherwise it is not editable from the settings form at all`)
  }
})

test('U32 VOLATILE_FIELDS is frozen, valid, and matches the volatile-marked keys', () => {
  assert.ok(Array.isArray(VOLATILE_FIELDS), 'VOLATILE_FIELDS must be an array so its contents can be enumerated and compared')
  assert.ok(Object.isFrozen(VOLATILE_FIELDS), 'VOLATILE_FIELDS must be frozen so a consumer cannot mutate the published field list')
  for (const entry of VOLATILE_FIELDS) {
    assert.equal(typeof entry, 'string', 'every VOLATILE_FIELDS entry must be a string key so it can index the config map')
  }
  const legacyKeys = Object.keys(Config.dict())
  for (const entry of VOLATILE_FIELDS) {
    assert.ok(legacyKeys.includes(entry), `VOLATILE_FIELDS names "${entry}" but Config.dict() has no such field — the list has drifted from the config`)
  }
  const marked = Object.keys(Config.toJSON().dict).filter(key => Config.toJSON().dict[key].meta.volatile === true).sort()
  const declared = [...VOLATILE_FIELDS].sort()
  assert.deepEqual(marked, declared, 'the set of volatile-marked schema fields must equal VOLATILE_FIELDS exactly, or the form exposes a different surface than the config declares')
})

test('U33 toJSON() builds a fresh tree on every call', () => {
  const first = Config.toJSON()
  const second = Config.toJSON()
  assert.deepEqual(first, second, 'two calls must describe the same schema or the form changes between renders')
  assert.ok(first !== second, 'the root object must be a new instance — a shared mutable schema handed to the host could be edited by it')
  assert.ok(first.dict !== second.dict, 'the dict must be a new instance so host-side edits cannot leak into the next call')
  for (const key of Object.keys(first.dict)) {
    assert.ok(first.dict[key] !== second.dict[key], `field node "${key}" must be rebuilt per call, not reused, or host mutation corrupts later schemas`)
    assert.ok(first.dict[key].meta !== second.dict[key].meta, `field meta "${key}" must be rebuilt per call so volatile/default markers are never shared`)
  }
})

test('U34 toJSON() survives a JSON round-trip without loss', () => {
  const json = Config.toJSON()
  const roundTripped = JSON.parse(JSON.stringify(json))
  assert.deepEqual(roundTripped, json, 'the host serialises the schema across a process boundary, so everything must survive JSON.stringify/parse')
  const keys = Object.keys(json.dict)
  assert.ok(keys.length > 0, 'a schema with no fields would round-trip trivially yet publish no editable surface')
  for (const key of keys) {
    assert.equal(roundTripped.dict[key].meta.volatile, true, `field "${key}" must still be volatile after serialisation or the form drops the editor`)
    assert.ok(Object.prototype.hasOwnProperty.call(roundTripped.dict[key].meta, 'default'), `field "${key}" must keep its default across the boundary or the form starts blank`)
  }
})

test('U35 schema field types agree with Config.dict() for volatile fields', () => {
  // Config.dict() expresses types as strings and, for constrained numbers, as
  // richer constraints such as 'integer 0..5'. schemastery only accepts the
  // primitive names, so the schema tree maps those constraints down to 'number'.
  const toSchemasteryType = declared => {
    if (declared.startsWith('number') || declared.startsWith('integer')) return 'number'
    return declared
  }
  const legacy = Config.dict()
  const dict = Config.toJSON().dict
  for (const [key, node] of Object.entries(dict)) {
    const declared = legacy[key]
    assert.ok(declared !== undefined, `field "${key}" exists in the schema but not in Config.dict(); types cannot be compared`)
    // Every type appearing in Config.dict() must be a string for this mapping to hold.
    if (typeof declared === 'string') {
      assert.equal(
        node.type,
        toSchemasteryType(declared),
        `field "${key}" declares ${JSON.stringify(declared)} in Config.dict() but ${JSON.stringify(node.type)} in the schema — the two tables have drifted`
      )
    }
  }
  // Pin the concrete boolean/number agreement too, so the mapping above can
  // never quietly absorb a real change.
  assert.equal(dict.showReasoning.type, 'boolean', 'showReasoning is a boolean toggle and the form must render a switch')
  assert.equal(dict.autoSwitch.type, 'boolean', 'autoSwitch is a boolean toggle and the form must render a switch')
  assert.equal(dict.budgetEnabled.type, 'boolean', 'budgetEnabled is a boolean toggle and the form must render a switch')
  assert.equal(legacy.showReasoning, 'boolean', 'Config.dict() must keep showReasoning a boolean string')
  assert.equal(legacy.autoSwitch, 'boolean', 'Config.dict() must keep autoSwitch a boolean string')
  assert.equal(legacy.budgetEnabled, 'boolean', 'Config.dict() must keep budgetEnabled a boolean string')
  assert.equal(dict.budgetDailyTokens.type, 'number', 'budgetDailyTokens is numeric and the form must render a number input')
  assert.equal(legacy.budgetDailyTokens, 'number', 'Config.dict() must keep budgetDailyTokens a number string')
  // Documented known divergence: maxSwitchesPerCall is 'integer 0..5' in
  // Config.dict() (a constrained integer) but the schema publishes 'number'.
  assert.equal(legacy.maxSwitchesPerCall, 'integer 0..5', 'Config.dict() still carries the constrained integer for maxSwitchesPerCall')
  assert.equal(dict.maxSwitchesPerCall.type, 'number', 'the schema flattens the integer constraint to number for schemastery')
  assert.equal(toSchemasteryType(legacy.maxSwitchesPerCall), 'number', 'the constraint-to-schemastery mapping must keep maxSwitchesPerCall numeric')
})

test('U36 Config vendor is not schemastery (deliberate strict-compare path)', () => {
  // The Loader only takes the schemastery fast-path for vendor 'schemastery'.
  // Our hand-written schema intentionally takes the strict compare path, so
  // config edits that change a non-volatile value still cause a real reload.
  assert.ok(Config['~standard'], 'the schema must expose the standard-schema interface for the Loader to inspect')
  assert.equal(typeof Config['~standard'].vendor, 'string', 'vendor must be a string for the Loader to compare against the fast-path key')
  assert.notEqual(Config['~standard'].vendor, 'schemastery', 'vendor must not be schemastery, otherwise the Loader skips the strict compare and non-volatile edits never trigger a reload')
  assert.equal(Config['~standard'].vendor, 'dsh-connect-marvis', 'the vendor must identify this plugin so the strict compare path applies')
})
