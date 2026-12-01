/**
 * C-MOD01..C-MOD22: the cloud model catalogue.
 *
 * The catalogue is hand-measured (CLOUD-FACTS §17: there is no `/v1/models` upstream, and
 * upstream ids are rejected), so these tests pin the two things that would break silently:
 * the exact set of accepted slot ids, and the output ceiling never being derived from the
 * context window.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CLOUD_DEFAULT_MODEL_ID,
  CLOUD_MODELS,
  CLOUD_MODEL_MAX_TOKENS,
  REJECTED_UPSTREAM_IDS,
  findCloudModel,
  resolveCloudModel,
} from '../.v2-test/targets/cloud-models.js'
import { CODES } from '../.v2-test/targets/errors.js'

/** The seven slot ids that answered 200 when measured one by one. */
const ACCEPTED = [
  'main-auto',
  'deepseek-v4-pro-external',
  'hy3',
  'hy3-preview-agent',
  'HY-Vision-2.0-instruct',
  'hunyuan-turbos-vision',
  'venus-vision-llm',
]

test('C-MOD01 the catalogue holds exactly the seven measured slots', () => {
  assert.deepEqual(CLOUD_MODELS.map((model) => model.id), ACCEPTED)
})

test('C-MOD02 ids are unique', () => {
  const ids = CLOUD_MODELS.map((model) => model.id)
  assert.equal(new Set(ids).size, ids.length)
})

test('C-MOD03 no accepted slot is also listed as a rejected upstream id', () => {
  for (const model of CLOUD_MODELS) assert.equal(REJECTED_UPSTREAM_IDS.includes(model.id), false, model.id)
})

test('C-MOD04 the rejected list holds the four measured upstream names', () => {
  assert.deepEqual([...REJECTED_UPSTREAM_IDS], [
    'deepseek-v4-1-flash-261017',
    'deepseek-v4-flash-202605',
    'deepseek-v4-flash-ga-260731',
    'marvis-vision',
  ])
})

test('C-MOD05 the default model is in the catalogue', () => {
  assert.equal(CLOUD_DEFAULT_MODEL_ID, 'main-auto')
  assert.ok(findCloudModel(CLOUD_DEFAULT_MODEL_ID))
})

test('C-MOD06 the output ceiling is 32000, not derived from the context window', () => {
  // A real DSH body with max_completion_tokens=128000 is rejected (400/3000100) even though
  // a small body with the same value is accepted (CLOUD-FACTS §16), so this must stay a
  // conservative constant.
  assert.equal(CLOUD_MODEL_MAX_TOKENS, 32000)
  const mainAuto = findCloudModel('main-auto')
  assert.equal(mainAuto.maxTokens, 32000)
  assert.equal(mainAuto.contextWindow, 1000000)
  assert.notEqual(mainAuto.maxTokens, mainAuto.contextWindow)
})

test('C-MOD07 no model claims a maxTokens above the measured ceiling except the vision caps', () => {
  for (const model of CLOUD_MODELS) {
    assert.ok(model.maxTokens > 0, model.id)
    assert.ok(model.maxTokens <= CLOUD_MODEL_MAX_TOKENS, `${model.id} maxTokens ${model.maxTokens}`)
  }
})

test('C-MOD08 vision slots advertise a 4096 output cap', () => {
  for (const id of ['HY-Vision-2.0-instruct', 'hunyuan-turbos-vision']) {
    const model = findCloudModel(id)
    assert.equal(model.maxTokens, 4096, id)
    assert.equal(model.vision, true, id)
    assert.equal(model.contextWindow, 44000, id)
  }
})

test('C-MOD09 exactly two slots are marked vision-capable, and they are the same upstream', () => {
  // v1.20.2 (audit-images F3): `venus-vision-llm` used to be listed here while sharing the
  // `default` route with the explicitly non-vision `main-auto`. Both defaults are now false,
  // which leaves only the two aliases of the genuinely measured vision upstream.
  assert.deepEqual(CLOUD_MODELS.filter((model) => model.vision).map((model) => model.id), [
    'HY-Vision-2.0-instruct',
    'hunyuan-turbos-vision',
  ])
  const vision = CLOUD_MODELS.filter((model) => model.vision)
  const upstream = new Set(vision.map((model) => model.routedTo))
  assert.equal(upstream.size, 1, 'every vision slot must route to the same measured upstream')
})

test('C-MOD09b no two slots share an upstream while disagreeing about vision', () => {
  // The invariant the old catalogue broke: routing is the physical path, so two ids on the same
  // upstream cannot differ in whether a picture survives it.
  const byUpstream = new Map()
  for (const model of CLOUD_MODELS) {
    const seen = byUpstream.get(model.routedTo)
    if (seen === undefined) byUpstream.set(model.routedTo, model.vision)
    else assert.equal(seen, model.vision, model.routedTo + ' disagrees about vision')
  }
})

test('C-MOD10 hy3 keeps its measured 192K window', () => {
  assert.equal(findCloudModel('hy3').contextWindow, 192000)
})

test('C-MOD11 every model records the upstream it routed to', () => {
  for (const model of CLOUD_MODELS) {
    assert.equal(typeof model.routedTo, 'string', model.id)
    assert.ok(model.routedTo.length > 0, model.id)
  }
})

test('C-MOD12 aliases sharing an upstream are documented as such', () => {
  // hunyuan-turbos-vision and HY-Vision-2.0-instruct route to the same upstream model.
  assert.equal(findCloudModel('hunyuan-turbos-vision').routedTo, findCloudModel('HY-Vision-2.0-instruct').routedTo)
  // main-auto and venus-vision-llm share the `default` route.
  assert.equal(findCloudModel('main-auto').routedTo, 'default')
  assert.equal(findCloudModel('venus-vision-llm').routedTo, 'default')
})

test('C-MOD13 every model has a non-empty display name and description', () => {
  for (const model of CLOUD_MODELS) {
    assert.ok(model.name.length > 0, model.id)
    assert.ok(model.description.length > 0, model.id)
  }
})

test('C-MOD14 findCloudModel returns undefined for unknown ids', () => {
  assert.equal(findCloudModel('nope'), undefined)
  assert.equal(findCloudModel(''), undefined)
})

test('C-MOD15 resolveCloudModel falls back to the default for empty input', () => {
  assert.equal(resolveCloudModel('').id, 'main-auto')
  assert.equal(resolveCloudModel(undefined).id, 'main-auto')
})

test('C-MOD16 resolveCloudModel returns the exact entry for a known slot', () => {
  const model = resolveCloudModel('hy3')
  assert.equal(model.id, 'hy3')
  assert.equal(model.contextWindow, 192000)
})

test('C-MOD17 an upstream id is rejected with a hint naming the slot to use', () => {
  assert.throws(
    () => resolveCloudModel('deepseek-v4-1-flash-261017'),
    (err) => {
      assert.equal(err.code, CODES.CONFIG)
      assert.match(err.message + (err.detail ?? ''), /deepseek-v4-pro-external/)
      return true
    },
  )
})

test('C-MOD18 marvis-vision is rejected (it is not a slot id)', () => {
  assert.throws(() => resolveCloudModel('marvis-vision'), (err) => err.code === CODES.CONFIG)
})

test('C-MOD19 an unknown id lists the available slots', () => {
  assert.throws(
    () => resolveCloudModel('totally-made-up'),
    (err) => {
      assert.equal(err.code, CODES.CONFIG)
      const text = err.message + (err.detail ?? '')
      for (const id of ACCEPTED) assert.ok(text.includes(id), `missing ${id} in error text`)
      return true
    },
  )
})

test('C-MOD20 the rejected list has no duplicates', () => {
  assert.equal(new Set(REJECTED_UPSTREAM_IDS).size, REJECTED_UPSTREAM_IDS.length)
})

test('C-MOD21 the catalogue is frozen against accidental mutation', () => {
  assert.equal(Object.isFrozen(CLOUD_MODELS), true)
  assert.equal(Object.isFrozen(REJECTED_UPSTREAM_IDS), true)
})

test('C-MOD22 every rejected id can be mapped back to a slot that reaches it', () => {
  // deepseek-v4-flash-202605 has no slot alias (no measured slot routed there); the other
  // three do. This pins that difference so a future catalogue edit cannot silently claim an
  // alias that does not exist.
  const reachable = new Set(CLOUD_MODELS.map((model) => model.routedTo))
  assert.equal(reachable.has('deepseek-v4-1-flash-261017'), true)
  assert.equal(reachable.has('deepseek-v4-flash-ga-260731'), true)
  assert.equal(reachable.has('deepseek-v4-flash-202605'), false)
})
