/**
 * v2 core deep-dive regression suite: i18n, capability matrix, model directory,
 * account pool policy and the cross-process daily/snapshot/activity helpers.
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

import { LOCALES, localeFromIntl, localeFromSettings, resolveLocale, t as tr } from '../.v2-test/targets/i18n.js'

test('I100 LOCALES contains only the two supported locales', () => {
  assert.deepEqual([...LOCALES], ['zh-CN', 'en'])
  assert.equal(Object.isFrozen(LOCALES), true)
})
test('I101 t interpolates multiple variables', () => {
  assert.equal(tr('en', 'quotaDescription', { avail: 5, total: 10, used: 5 }), 'Balance 5/10 credits (used 5)')
  assert.equal(tr('zh-CN', 'quotaDescription', { avail: 5, total: 10, used: 5 }), '余额 5/10 credits（已用 5）')
})
test('I102 t leaves unknown placeholders intact', () => {
  assert.equal(tr('en', 'unknownCommand', {}), 'Unknown command: {cmd}')
})
test('I103 t falls back to the key for an unknown message', () => {
  assert.equal(tr('en', 'no.such.key'), 'no.such.key')
  assert.equal(tr('zh-CN', 'no.such.key'), 'no.such.key')
})
test('I104 t falls back to English for an unsupported locale', () => {
  assert.equal(tr('fr-FR', 'doctorOk'), 'Marvis provider is healthy')
})
test('I105 t stringifies non-string variable values', () => {
  assert.equal(tr('en', 'modelsOk', { count: 3 }), 'Model directory read (3 entries)')
})
test('I106 localeFromSettings reads locale.preference=zh', () => {
  const home = tmpDir()
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'zh' } }))
  assert.equal(localeFromSettings(home), 'zh-CN')
})
test('I107 localeFromSettings reads locale.preference=en', () => {
  const home = tmpDir()
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'en' } }))
  assert.equal(localeFromSettings(home), 'en')
})
test('I108 localeFromSettings reads the flattened locale.preference key', () => {
  const home = tmpDir()
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ 'locale.preference': 'zh' }))
  assert.equal(localeFromSettings(home), 'zh-CN')
})
test('I109 localeFromSettings returns undefined for unknown preferences', () => {
  const home = tmpDir()
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'fr' } }))
  assert.equal(localeFromSettings(home), undefined)
})
test('I110 localeFromSettings tolerates missing/corrupt files', () => {
  assert.equal(localeFromSettings(tmpDir()), undefined)
  const home = tmpDir()
  writeFileSync(join(home, 'settings.json'), '{bad')
  assert.equal(localeFromSettings(home), undefined)
})
test('I111 localeFromSettings requires a home', () => {
  assert.equal(localeFromSettings(''), undefined)
})
test('I112 localeFromIntl maps zh and zh-CN to zh-CN', () => {
  assert.equal(localeFromIntl('zh'), 'zh-CN')
  assert.equal(localeFromIntl('zh-CN'), 'zh-CN')
  assert.equal(localeFromIntl('zh_Hans'), 'zh-CN')
})
test('I113 localeFromIntl maps other locales to en', () => {
  assert.equal(localeFromIntl('en-US'), 'en')
  assert.equal(localeFromIntl('fr-FR'), 'en')
  assert.equal(localeFromIntl(''), 'en')
})
test('I114 resolveLocale honours explicit lang=zh', () => {
  const home = tmpDir()
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'en' } }))
  assert.equal(resolveLocale({ lang: 'zh', configLocale: 'en', home, intlLocale: 'en-US' }), 'zh-CN')
})
test('I115 resolveLocale honours explicit lang=en', () => {
  assert.equal(resolveLocale({ lang: 'en', configLocale: 'zh-CN', intlLocale: 'zh-CN' }), 'en')
})
test('I116 resolveLocale honours configLocale', () => {
  assert.equal(resolveLocale({ configLocale: 'zh', intlLocale: 'en-US' }), 'zh-CN')
  assert.equal(resolveLocale({ configLocale: 'en', intlLocale: 'zh-CN' }), 'en')
})
test('I117 resolveLocale falls back to settings before Intl', () => {
  const home = tmpDir()
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'zh' } }))
  assert.equal(resolveLocale({ home, intlLocale: 'en-US' }), 'zh-CN')
})
test('I118 resolveLocale falls back to Intl', () => {
  assert.equal(resolveLocale({ intlLocale: 'zh-TW' }), 'zh-CN')
  assert.equal(resolveLocale({ intlLocale: 'de-DE' }), 'en')
})

// ---- end of generated suite ----
