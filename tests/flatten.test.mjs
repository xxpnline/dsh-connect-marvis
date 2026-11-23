import test from 'node:test'
import assert from 'node:assert/strict'
import { blocksToText, flatten, truncate } from '../.v2-test/targets/flatten.js'

test('U15 a single user turn without system prompt stays verbatim', () => {
  assert.equal(flatten({ messages: [{ role: 'user', content: [{ type: 'text', text: '只回答两个字：你好' }] }] }), '只回答两个字：你好')
  assert.equal(flatten({ messages: [{ role: 'user', content: 'plain' }] }), 'plain')
})

test('U16 multi-turn conversations gain role headers and keep system first', () => {
  const prompt = flatten({
    system: '你是助手',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Q1' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'A1' }] },
      { role: 'user', content: [{ type: 'text', text: 'Q2' }] },
    ],
  })
  assert.equal(prompt, '## system\n你是助手\n\n## user\nQ1\n\n## assistant\nA1\n\n## user\nQ2')
})

test('U17 tool calls and results degrade to tagged text', () => {
  const text = blocksToText([
    { type: 'text', text: 'let me check ' },
    { type: 'tool-call', name: 'read', arguments: { path: 'a.txt' } },
    { type: 'tool-result', content: 'file body' },
  ])
  assert.match(text, /let me check/)
  assert.match(text, /\[调用工具 read\] \{"path":"a.txt"\}/)
  assert.match(text, /\[工具结果\] file body/)
})

test('U18 reasoning blocks never become prompt material', () => {
  assert.equal(blocksToText([{ type: 'reasoning', text: 'secret chain' }, { type: 'text', text: 'answer' }]), 'answer')
})

test('U19 images become placeholders in both wording modes', () => {
  assert.equal(blocksToText([{ type: 'image' }]), '[图片]')
  assert.match(blocksToText([{ type: 'image' }], { imageInput: true, locale: 'zh-CN' }), /图片输入开启/)
  assert.match(blocksToText([{ type: 'image' }], { imageInput: true, locale: 'en' }), /image input on/)
})

test('U20 truncation keeps the newest tail and marks the cut', () => {
  const long = 'a'.repeat(100) + 'TAIL'
  const out = truncate(long, 40)
  assert.ok(Buffer.byteLength(out, 'utf8') <= 40)
  assert.ok(out.startsWith('[历史已截断]\n'))
  assert.ok(out.endsWith('TAIL'))
})

test('U20b truncation never splits a surrogate pair', () => {
  const text = '😀'.repeat(30)
  const out = truncate(text, 30)
  assert.ok(Buffer.byteLength(out, 'utf8') <= 30)
  assert.ok(!/[\uD800-\uDBFF]$/.test(out))
  assert.ok(out.includes('😀'))
})

test('U21 flatten enforces maxBytes end to end', () => {
  const prompt = flatten({
    messages: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(200) }] }],
    maxBytes: 50,
  })
  assert.ok(Buffer.byteLength(prompt, 'utf8') <= 50)
  assert.ok(prompt.startsWith('[历史已截断]\n'))
})
