import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LOCALES, localeFromIntl, localeFromSettings, resolveLocale, t } from '../.v2-test/targets/i18n.js'

test('U22 dictionaries cover both locales and unknown keys fail closed', () => {
  assert.deepEqual(LOCALES, ['zh-CN', 'en'])
  assert.match(t('zh-CN', 'providerName'), /Marvis/)
  assert.match(t('en', 'providerName'), /Marvis/)
  assert.equal(t('fr', 'providerName'), t('en', 'providerName'))
  assert.equal(t('en', 'nope'), 'nope')
  assert.equal(t('en', 'modelsOk', { count: 3 }), 'Model directory read (3 entries)')
})

test('U23 localeFromIntl maps zh-* to zh-CN and everything else to en', () => {
  assert.equal(localeFromIntl('zh-CN'), 'zh-CN')
  assert.equal(localeFromIntl('zh-Hans'), 'zh-CN')
  assert.equal(localeFromIntl('en-US'), 'en')
  assert.equal(localeFromIntl('ja-JP'), 'en')
  assert.equal(localeFromIntl(''), 'en')
})

test('U24 DSH settings locale.preference is honoured, broken files fall through', () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-i18n-'))
  try {
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'zh' } }))
    assert.equal(localeFromSettings(home), 'zh-CN')
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'en' } }))
    assert.equal(localeFromSettings(home), 'en')
    writeFileSync(join(home, 'settings.json'), '{not json')
    assert.equal(localeFromSettings(home), undefined)
    assert.equal(localeFromSettings(home + '_missing'), undefined)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('U24b precedence is --lang > config > settings > Intl', () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-i18n-'))
  try {
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'en' } }))
    assert.equal(resolveLocale({ lang: 'zh', configLocale: 'en', home, intlLocale: 'en-US' }), 'zh-CN')
    assert.equal(resolveLocale({ lang: 'en', configLocale: 'zh-CN', home, intlLocale: 'zh-CN' }), 'en')
    assert.equal(resolveLocale({ configLocale: 'zh', home, intlLocale: 'en-US' }), 'zh-CN')
    assert.equal(resolveLocale({ configLocale: 'auto', home, intlLocale: 'en-US' }), 'en')
    assert.equal(resolveLocale({ configLocale: 'auto', intlLocale: 'zh-CN' }), 'zh-CN')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
