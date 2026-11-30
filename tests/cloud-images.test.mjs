/**
 * Direct tests for `cloud-images.ts`, the bridge between DSH's durable attachment store and the
 * base64 a chat-completions body needs.
 *
 * Why this module exists at all: DSH never hands an adapter pixels. An image block is
 * `{ type: 'image', attachment: { attachmentId, mediaType, width, height, bytes } }` and the
 * bytes stay in the host's store, reachable only through `ctx.get('attachments')`. Before
 * v1.20 the cloud adapter looked for inline `data`/`source.data`/`image` and found nothing, so
 * every real screenshot was dropped without a word.
 *
 * The four behaviours worth pinning:
 *   - the projection arithmetic must match the host's to the pixel (its cache key is derived
 *     from the target, so a different rounding re-encodes the image on every turn);
 *   - a reference without measured dimensions cannot be projected and falls back to a verbatim
 *     read rather than failing;
 *   - every failure path returns `null` — a broken store must never abort a turn, because the
 *     adapter turns a missing image into an explicit, visible degradation;
 *   - the resolver forwards the *whole* reference, not just the id: the store needs width and
 *     height to pick the projection.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_MAX_REQUEST_BYTES,
  DEFAULT_MAX_REQUEST_PIXELS,
  attachmentStoreOf,
  createImageResolver,
  encodeImageBytes,
  imageTargetFor,
  requestImageDimensions,
} from '../.v2-test/targets/cloud-images.js'

// ---------------------------------------------------------------------------
// requestImageDimensions — a byte-for-byte reimplementation of the host's projection
// ---------------------------------------------------------------------------

test('IMG01 a source already inside the budget is returned untouched', () => {
  assert.deepEqual(requestImageDimensions(800, 600, 4_194_304), { width: 800, height: 600 })
  // Exactly at the ceiling: 2048 * 2048 === 4_194_304, so there is nothing to shrink.
  assert.deepEqual(requestImageDimensions(2048, 2048, 4_194_304), { width: 2048, height: 2048 })
})

test('IMG02 a landscape image shrinks by area and keeps its aspect ratio', () => {
  // 4000x3000 = 12M pixels; the 4:3 shape must survive the projection.
  const out = requestImageDimensions(4000, 3000, 4_194_304)
  assert.ok(out.width * out.height <= 4_194_304, `projected area stays inside the budget: ${out.width}x${out.height}`)
  assert.ok(out.width >= 2300 && out.width <= 2400, `width should stay near sqrt(budget/0.75), got ${out.width}`)
  const ratio = out.width / out.height
  assert.ok(Math.abs(ratio - 4000 / 3000) < 0.01, `aspect ratio preserved, got ${ratio.toFixed(3)}`)
})

test('IMG03 a portrait image takes the mirrored branch and still fits', () => {
  const out = requestImageDimensions(3000, 4000, 4_194_304)
  assert.ok(out.width * out.height <= 4_194_304, `projected area stays inside the budget: ${out.width}x${out.height}`)
  assert.ok(out.height > out.width, 'the portrait shape is preserved')
  const ratio = out.height / out.width
  assert.ok(Math.abs(ratio - 4000 / 3000) < 0.01, `aspect ratio preserved, got ${ratio.toFixed(3)}`)
})

test('IMG04 a square image projects to a square', () => {
  const out = requestImageDimensions(4000, 4000, 4_194_304)
  assert.equal(out.width, out.height, 'a square must not gain a stray pixel')
  assert.ok(out.width * out.height <= 4_194_304)
})

test('IMG05 projection never upscales, however generous the budget', () => {
  assert.deepEqual(requestImageDimensions(10, 10, 100_000_000), { width: 10, height: 10 })
})

test('IMG06 a tiny budget still yields at least one pixel per side', () => {
  const out = requestImageDimensions(4000, 3000, 100)
  assert.ok(out.width >= 1 && out.height >= 1, `got ${out.width}x${out.height}`)
})

// ---------------------------------------------------------------------------
// imageTargetFor — the store rejects anything but three positive safe integers
// ---------------------------------------------------------------------------

test('IMG07 a measured reference produces a full target', () => {
  const target = imageTargetFor({ attachmentId: 'sha256:aa', width: 4000, height: 3000, bytes: 900_000 })
  assert.ok(target)
  assert.equal(target.maxBytes, DEFAULT_MAX_REQUEST_BYTES)
  assert.ok(target.width * target.height <= DEFAULT_MAX_REQUEST_PIXELS)
})

test('IMG08 an unmeasured reference cannot be projected', () => {
  // The host's validateTarget requires width and height; a reference without them must fall
  // back to a verbatim read, which is the resolver's job, not an error here.
  assert.equal(imageTargetFor({ attachmentId: 'sha256:aa' }), null)
  assert.equal(imageTargetFor({ width: 100 }), null, 'both dimensions are required')
  assert.equal(imageTargetFor({ height: 100 }), null)
  assert.equal(imageTargetFor(null), null)
  assert.equal(imageTargetFor(undefined), null)
})

test('IMG09 non-positive or fractional dimensions are not projections', () => {
  assert.equal(imageTargetFor({ width: 0, height: 100 }), null)
  assert.equal(imageTargetFor({ width: 100, height: -1 }), null)
  assert.equal(imageTargetFor({ width: 100.5, height: 100 }), null)
  assert.equal(imageTargetFor({ width: Number.NaN, height: 100 }), null)
  // A numeric string is tolerated on purpose: history that round-tripped through JSON can hand
  // one back, and the value that reaches the store is still a real integer, which is what its
  // `validateTarget` checks.
  assert.deepEqual(imageTargetFor({ width: '100', height: 100 }), { width: 100, height: 100, maxBytes: DEFAULT_MAX_REQUEST_BYTES })
})

test('IMG10 the byte cap and the pixel budget are both overridable', () => {
  const target = imageTargetFor({ width: 1000, height: 1000 }, 2048, 250_000)
  assert.ok(target)
  assert.equal(target.maxBytes, 2048)
  assert.ok(target.width * target.height <= 250_000)
})

// ---------------------------------------------------------------------------
// encodeImageBytes — everything the stores can hand back, and nothing invented
// ---------------------------------------------------------------------------

test('IMG11 a Uint8Array becomes canonical base64 with its media type', () => {
  const out = encodeImageBytes(new Uint8Array([65, 66, 67]), 'image/jpeg')
  assert.deepEqual(out, { data: 'QUJD', mediaType: 'image/jpeg' })
})

test('IMG12 an ArrayBuffer and a plain byte array encode identically', () => {
  const fromBuffer = encodeImageBytes(new Uint8Array([1, 2, 3]).buffer, 'image/png')
  const fromArray = encodeImageBytes([1, 2, 3], 'image/png')
  assert.deepEqual(fromBuffer, fromArray)
  assert.deepEqual(fromBuffer, { data: 'AQID', mediaType: 'image/png' })
})

test('IMG13 a string payload is passed through as base64', () => {
  assert.deepEqual(encodeImageBytes('QUJD', 'image/webp'), { data: 'QUJD', mediaType: 'image/webp' })
})

test('IMG14 an empty payload is a failed read, not an empty image', () => {
  assert.equal(encodeImageBytes('', 'image/png'), null)
  assert.equal(encodeImageBytes(new Uint8Array(0), 'image/png'), null)
  assert.equal(encodeImageBytes(new Uint8Array(0).buffer, 'image/png'), null)
  assert.equal(encodeImageBytes([], 'image/png'), null)
})

test('IMG15 an unknown media type defaults to png and a missing one is not fatal', () => {
  assert.deepEqual(encodeImageBytes(new Uint8Array([65]), ''), { data: 'QQ==', mediaType: 'image/png' })
  assert.deepEqual(encodeImageBytes(new Uint8Array([65]), undefined), { data: 'QQ==', mediaType: 'image/png' })
})

test('IMG16 anything that is not bytes is refused rather than coerced', () => {
  assert.equal(encodeImageBytes(undefined, 'image/png'), null)
  assert.equal(encodeImageBytes(null, 'image/png'), null)
  assert.equal(encodeImageBytes({ data: 'QUJD' }, 'image/png'), null)
  assert.equal(encodeImageBytes([1, 2, 999], 'image/png'), null, 'a byte outside 0..255 is not data')
  assert.equal(encodeImageBytes([1, 2, 1.5], 'image/png'), null)
})

// ---------------------------------------------------------------------------
// attachmentStoreOf — the service may not be mounted yet, and `get` may throw
// ---------------------------------------------------------------------------

test('IMG17 the store is read per call, so a later mount is picked up', () => {
  let mounted = null
  const ctx = { get: (name) => (name === 'attachments' ? mounted : undefined) }
  assert.equal(attachmentStoreOf(ctx), null, 'nothing mounted yet')
  mounted = { readImageRequest: async () => ({}) }
  assert.ok(attachmentStoreOf(ctx), 'the same context now yields the store')
})

test('IMG18 a context without `get`, a throwing `get`, and junk results all degrade to null', () => {
  assert.equal(attachmentStoreOf(null), null)
  assert.equal(attachmentStoreOf(undefined), null)
  assert.equal(attachmentStoreOf({}), null)
  assert.equal(attachmentStoreOf({ get: () => { throw new Error('not injected') } }), null)
  assert.equal(attachmentStoreOf({ get: () => 'a string' }), null, 'only an object qualifies')
  assert.equal(attachmentStoreOf({ get: () => 42 }), null)
})

// ---------------------------------------------------------------------------
// createImageResolver — the adapter's one entry point
// ---------------------------------------------------------------------------

test('IMG19 a measurable reference goes through readImageRequest with the projected target', async () => {
  const seen = []
  const store = {
    readImageRequest: async (ref, target, signal) => {
      seen.push({ ref, target, signal })
      return { data: new Uint8Array([65, 66, 67]), mediaType: 'image/png' }
    },
  }
  const resolve = createImageResolver(() => store)
  const controller = new AbortController()
  const out = await resolve({ attachmentId: 'sha256:aa', width: 4000, height: 3000, bytes: 500 }, controller.signal)
  assert.deepEqual(out, { data: 'QUJD', mediaType: 'image/png' })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].ref.attachmentId, 'sha256:aa')
  assert.equal(seen[0].ref.width, 4000, 'the whole reference is forwarded, not just the id')
  assert.equal(seen[0].ref.height, 3000)
  assert.ok(seen[0].target.width * seen[0].target.height <= DEFAULT_MAX_REQUEST_PIXELS)
  assert.equal(seen[0].signal, controller.signal, 'the caller signal reaches the store')
})

test('IMG20 an unmeasured reference falls back to a verbatim read', async () => {
  const calls = []
  const store = {
    readImageRequest: async () => {
      calls.push('request')
      return { data: new Uint8Array([1]) }
    },
    readImage: async (ref) => {
      calls.push('verbatim')
      return { data: new Uint8Array([65]), mediaType: 'image/gif' }
    },
  }
  const out = await createImageResolver(() => store)({ attachmentId: 'sha256:bb' })
  assert.deepEqual(out, { data: 'QQ==', mediaType: 'image/gif' })
  assert.deepEqual(calls, ['verbatim'], 'the projection path is skipped when there is no target')
})

test('IMG21 a store with only readImage is still usable', async () => {
  const store = { readImage: async () => ({ data: new Uint8Array([66]), mediaType: 'image/png' }) }
  const out = await createImageResolver(() => store)({ attachmentId: 'sha256:cc', width: 10, height: 10 })
  assert.deepEqual(out, { data: 'Qg==', mediaType: 'image/png' })
})

test('IMG22 every failure path returns null instead of throwing', async () => {
  const boom = () => {
    throw new Error('store exploded')
  }
  assert.equal(await createImageResolver(() => null)({ attachmentId: 'sha256:dd' }), null, 'no store mounted')
  assert.equal(await createImageResolver(() => undefined)({ attachmentId: 'sha256:dd' }), null)
  assert.equal(await createImageResolver(() => ({ readImageRequest: async () => { throw new Error('io') } }))({ attachmentId: 'sha256:dd', width: 4, height: 4 }), null, 'a read failure is a dropped image')
  assert.equal(await createImageResolver(() => ({ readImage: boom }))({ attachmentId: 'sha256:dd' }), null, 'a synchronous throw is caught too')
  assert.equal(await createImageResolver(() => ({}))({ attachmentId: 'sha256:dd', width: 4, height: 4 }), null, 'a store with neither reader yields nothing')
})

test('IMG23 a reference without an id is never resolved', async () => {
  let called = 0
  const store = { readImageRequest: async () => { called += 1; return { data: new Uint8Array([1]) } } }
  const resolve = createImageResolver(() => store)
  assert.equal(await resolve({ width: 10, height: 10 }), null)
  assert.equal(await resolve({ attachmentId: '' }), null)
  assert.equal(await resolve({ attachmentId: 42 }), null)
  assert.equal(called, 0, 'the store is not asked about a reference it cannot identify')
})

test('IMG24 an unreadable payload is reported as a dropped image, not an empty one', async () => {
  const store = { readImageRequest: async () => ({ data: new Uint8Array(0), mediaType: 'image/png' }) }
  assert.equal(await createImageResolver(() => store)({ attachmentId: 'sha256:ee', width: 8, height: 8 }), null)
  const noPayload = { readImageRequest: async () => ({ mediaType: 'image/png' }) }
  assert.equal(await createImageResolver(() => noPayload)({ attachmentId: 'sha256:ff', width: 8, height: 8 }), null)
})

test('IMG25 the resolver honours its own byte and pixel budgets', async () => {
  const seen = []
  const store = {
    readImageRequest: async (ref, target) => {
      seen.push(target)
      return { data: new Uint8Array([1]), mediaType: 'image/png' }
    },
  }
  const resolve = createImageResolver(() => store, { maxBytes: 4096, maxPixels: 10_000 })
  await resolve({ attachmentId: 'sha256:gg', width: 500, height: 500 })
  assert.equal(seen[0].maxBytes, 4096)
  assert.ok(seen[0].width * seen[0].height <= 10_000, `got ${seen[0].width}x${seen[0].height}`)
})
