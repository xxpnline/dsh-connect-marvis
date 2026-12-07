/**
 * C-CAL: the token estimator must never UNDER-count (v1.26.0, measured 2026-12-07).
 *
 * The pre-flight guard is a SAFETY gate: a prompt it believes fits while the endpoint refuses
 * is exactly the failure the gate exists to prevent. Measuring against the live endpoint showed
 * the old constants under-counted the two classes a long session is actually made of —
 * repeated ideographs by 36% (0.64 vs 1.001 tok/char) and compact JSON by 43% (3.0 vs 1.72).
 *
 * The numbers below are the MEASURED densities (real `prompt_tokens` from
 * `deepseek-v4-pro-external`, 2026-12-07). The assertion is the direction that matters:
 * estimate / actual >= 0.95 for every class. Over-estimating costs an early refusal; UNDER-
 * estimating costs a wasted request the endpoint rejects — and, before v1.26.0, a dead session.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { estimateCloudTokens } from '../.v2-test/targets/cloud-client.js'

/** One built message list, as the adapter would send it. */
const one = (text) => [{ role: 'user', content: text }]

/**
 * Measured on the live endpoint: characters -> real prompt_tokens.
 * Sample sizes are the probe's, so the ratio is comparable to what shipped.
 */
const MEASURED = [
  { name: 'repeated ideographs', chars: 30_000, actual: 30_030, make: (n) => '中'.repeat(n) },
  { name: 'natural Chinese prose', chars: 25_200, actual: 14_430, make: (n) => '这是一段自然的中文散文，用于测试分词密度。'.repeat(n / 21) },
  { name: 'ascii letters (no spaces)', chars: 40_000, actual: 12_030, make: (n) => 'abcdefghij'.repeat(n / 10) },
  { name: 'english words', chars: 32_000, actual: 6_431, make: (n) => 'the quick brown fox jumps over lazy dog '.repeat(n / 40) },
  { name: 'digits', chars: 40_000, actual: 13_364, make: (n) => '1234567890'.repeat(n / 10) },
  { name: 'source code', chars: 27_600, actual: 12_030, make: (n) => 'const x = foo(a, b); if (x > 0) { return x; }\n'.repeat(n / 46) },
  { name: 'compact JSON', chars: 18_600, actual: 10_829, make: (n) => JSON.stringify({ a: 1, b: 'hello', c: [1, 2, 3] }).repeat(n / 31) },
]

test('C-CAL01 the estimator never under-counts any measured character class', () => {
  const rows = []
  for (const sample of MEASURED) {
    const text = sample.make(sample.chars)
    const estimate = estimateCloudTokens(one(text), [])
    const ratio = estimate / sample.actual
    rows.push(`${sample.name}: est=${estimate} actual=${sample.actual} ratio=${ratio.toFixed(2)}`)
    assert.ok(
      ratio >= 0.95,
      `${sample.name} under-counted: ${rows.at(-1)} — an under-estimate sends a request the endpoint refuses`,
    )
  }
})

test('C-CAL02 the measured densities are what the constants encode', () => {
  // A repeated ideograph is the densest text this endpoint produces: ~1 token per character.
  // 10k of them must come out near 10k tokens, not near 6.4k.
  const ideographs = estimateCloudTokens(one('中'.repeat(10_000)), [])
  assert.ok(ideographs > 9_500, 'ideographs near 1 token/char: ' + ideographs)
  assert.ok(ideographs < 12_000, 'but not wildly over: ' + ideographs)
  // English words stay cheap: ~5 chars/token.
  const words = estimateCloudTokens(one('the quick brown fox jumps over lazy dog '.repeat(250)), [])
  assert.ok(words < 4_500, 'english words are not charged as dense text: ' + words)
})

test('C-CAL03 tool schemas are priced, so a large tool set cannot slip under the gate', () => {
  const tools = [{
    type: 'function',
    function: {
      name: 'do_something',
      description: 'x'.repeat(2_000),
      parameters: { type: 'object', properties: { a: { type: 'string' } } },
    },
  }]
  const without = estimateCloudTokens(one('hi'), [])
  const withTools = estimateCloudTokens(one('hi'), tools)
  assert.ok(withTools > without + 600, 'the schema weight is counted: ' + (withTools - without))
})
