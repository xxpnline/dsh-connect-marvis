/**
 * v2 core deep-dive regression suite: state store, wallet, flatten, identity,
 * models, i18n and the cross-process / daily / snapshot helpers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { blocksToText, flatten, truncate } from '../.v2-test/targets/flatten.js'

test('F100 blocksToText passes a string through unchanged', () => {
  assert.equal(blocksToText('hello'), 'hello')
})
test('F101 blocksToText turns null into an empty string', () => {
  assert.equal(blocksToText(null), '')
  assert.equal(blocksToText(undefined), '')
})
test('F102 blocksToText joins text blocks', () => {
  assert.equal(blocksToText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]), 'ab')
})
test('F103 blocksToText skips non-object entries', () => {
  assert.equal(blocksToText(['x', null, 3, { type: 'text', text: 'ok' }]), 'ok')
})
test('F104 blocksToText marks images according to locale and imageInput', () => {
  const block = [{ type: 'image', data: 'base64' }]
  assert.equal(blocksToText(block), '[图片]')
  assert.equal(blocksToText(block, { imageInput: true }), '[图片](image input on)')
  assert.equal(blocksToText(block, { imageInput: true, locale: 'zh-CN' }), '[图片](图片输入开启)')
})
test('F105 blocksToText degrades tool calls to text', () => {
  assert.equal(blocksToText([{ type: 'tool-call', name: 'search', arguments: { q: 'x' } }]), '[调用工具 search] {"q":"x"}')
  assert.equal(blocksToText([{ type: 'tool_call', toolName: 't', args: [1] }]), '[调用工具 t] [1]')
})
test('F106 blocksToText degrades tool results to text', () => {
  assert.equal(blocksToText([{ type: 'tool-result', content: 'done' }]), '[工具结果] done')
  assert.equal(blocksToText([{ type: 'tool_result', result: 42 }]), '[工具结果] 42')
})
test('F107 blocksToText drops reasoning blocks', () => {
  assert.equal(blocksToText([{ type: 'reasoning', text: 'secret' }, { type: 'text', text: 'visible' }]), 'visible')
})
test('F108 blocksToText passes through unknown block types with text', () => {
  assert.equal(blocksToText([{ type: 'custom', text: 'hi' }, { type: 'mystery' }]), 'hi')
})
test('F109 flatten returns a bare user turn without role headers', () => {
  assert.equal(flatten({ messages: [{ role: 'user', content: 'hello' }] }), 'hello')
})
test('F110 flatten adds role headers when a system prompt is present', () => {
  const out = flatten({ system: 'be brief', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(out, '## system\nbe brief\n\n## user\nhi')
})
test('F111 flatten includes assistant and tool turns in order', () => {
  const out = flatten({ messages: [
    { role: 'user', content: 'q' },
    { role: 'assistant', content: [{ type: 'text', text: 'a' }] },
    { role: 'tool', content: [{ type: 'tool-result', content: 'r' }] },
  ] })
  assert.equal(out, '## user\nq\n\n## assistant\na\n\n## tool\n[工具结果] r')
})
test('F112 flatten skips turns with empty bodies', () => {
  const out = flatten({ system: 's', messages: [{ role: 'user', content: '' }, { role: 'assistant', content: 'ok' }] })
  assert.equal(out, '## system\ns\n\n## assistant\nok')
})
test('F113 flatten defaults a missing role to user', () => {
  assert.equal(flatten({ messages: [{ content: 'x' }, { role: 'user', content: 'y' }] }), '## user\nx\n\n## user\ny')
})
test('F114 flatten tolerates a non-array messages value', () => {
  assert.equal(flatten({ messages: 'nope' }), '')
})
test('F115 truncate passes short text through', () => {
  assert.equal(truncate('hello', 100), 'hello')
})
test('F116 truncate keeps the newest tail and marks it', () => {
  const out = truncate('abcdefghijklmnopqrstuvwxyz', 25)
  assert.equal(out, '[历史已截断]\ntuvwxyz')
  assert.ok(Buffer.byteLength(out, 'utf8') <= 25)
})
test('F117 truncate does not split a surrogate pair', () => {
  const out = truncate('a😀b😀c', 10)
  assert.ok(out.startsWith('[历史已截断]\n'))
  assert.equal(out.includes('\uFFFD'), false)
})
test('F118 truncate handles non-string input', () => {
  assert.equal(truncate(null), '')
  assert.equal(truncate(42), '')
})
test('F119 truncate with zero budget returns only the marker', () => {
  assert.equal(truncate('abc', 0), '[历史已截断]\n')
})
test('F120 flatten respects a small maxBytes', () => {
  const out = flatten({ messages: [{ role: 'user', content: '012345678901234567890123456789' }], maxBytes: 26 })
  assert.ok(out.startsWith('[历史已截断]\n'))
  assert.equal(out, '[历史已截断]\n23456789')
  assert.ok(Buffer.byteLength(out, 'utf8') <= 26)
})
test('F121 flatten counts UTF-8 bytes rather than characters', () => {
  const out = truncate('中'.repeat(100), 30)
  assert.ok(Buffer.byteLength(out, 'utf8') <= 30)
})

// ---- end of generated suite ----
