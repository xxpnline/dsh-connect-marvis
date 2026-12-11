/**
 * C64: every brand tile that carries a white letter must clear WCAG AA contrast.
 *
 * The defect this pins: v1.28.1 gave the settings header, the balance popover and the primary
 * button the icon's blue→cyan gradient (`#1D4ED8` → `#0EA5E9`) with `color:#FFFFFF`. The cyan
 * end measures 2.77:1 against white — under AA's 4.5:1 for small text, so the "M" tile was
 * visibly washed out in both themes. The fix is a second gradient token that ends at a dark
 * enough cyan; this test makes a future "make the brand brighter" edit fail instead of ship.
 *
 * The check reads the SHIPPED stylesheet (through the client bundle), not the source constant,
 * and recomputes the ratio rather than trusting a number in a comment.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const BUNDLE = new URL('../lib/client.js', import.meta.url)

/** CSS hex → relative luminance (WCAG 2.1 §relative luminance). */
function luminance(hex) {
  const n = parseInt(hex.replace('#', ''), 16)
  const channel = (raw) => {
    const c = raw / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

function contrast(a, b) {
  const [hi, lo] = luminance(a) > luminance(b) ? [luminance(a), luminance(b)] : [luminance(b), luminance(a)]
  return (hi + 0.05) / (lo + 0.05)
}

const css = readFileSync(BUNDLE, 'utf8')

/** Resolve `var(--token)` references to their declared hex values. */
function resolveStops(gradientText) {
  const found = []
  for (const token of gradientText.matchAll(/var\((--dcm-brand-\d)\)/g)) {
    const decl = new RegExp(token[1].replace(/-/g, '\\-') + ':(#[0-9A-Fa-f]{6})').exec(css)
    assert.ok(decl, `${token[1]} must be declared with a literal hex value`)
    found.push(decl[1])
  }
  for (const hex of gradientText.matchAll(/#[0-9A-Fa-f]{6}/g)) found.push(hex[0])
  return found
}

test('C64 brand tiles with white text clear WCAG AA 4.5:1', () => {
  // Pull the text-safe brand gradient out of the emitted stylesheet.
  const gradText = /--dcm-brand-grad-text:linear-gradient\([^;]*\)/.exec(css)
  assert.ok(gradText, 'the text-safe brand gradient token must exist')

  // Every stop in that gradient is a possible background behind the white letter, so all of
  // them must clear the floor — checking only the last one would miss a bright first stop.
  const stops = resolveStops(gradText[0])
  assert.ok(stops.length >= 2, `a gradient has at least two stops (got ${stops.join(', ')})`)

  for (const stop of stops) {
    const ratio = contrast('#FFFFFF', stop)
    assert.ok(
      ratio >= 4.5,
      `white text on ${stop} measures ${ratio.toFixed(2)}:1, below WCAG AA 4.5:1`,
    )
  }
})

test('C64 the text-bearing brand surfaces use the accessible token, not the raw gradient', () => {
  // `.dcm-head-mark`, `.dcm-panel-mark` and the primary button all render a white glyph or label.
  for (const selector of ['.dcm-head-mark', '.dcm-panel-mark', '.dcm-button.dcm-primary']) {
    const start = css.indexOf(selector + '{')
    assert.ok(start >= 0, `${selector} must exist in the stylesheet`)
    const body = css.slice(start + selector.length + 1, css.indexOf('}', start))
    assert.ok(
      /background:var\(--dcm-brand-grad-text\)/.test(body),
      `${selector} carries white text, so it must use --dcm-brand-grad-text`,
    )
  }
})
test('C64b the selected filter chip and the primary hover clear AA too', () => {
  // Review V5/V6: `.dcm-chip-on` used the host's "accent fill + surface-coloured label" idiom,
  // which measures 2.33:1 (light) / 3.29:1 (dark) on the values this host ships; and the primary
  // button's hover used `opacity:.9`, which fades the white label to 3.92:1. Both are small
  // text, both were under AA. These assertions pin the fixes.
  const start = css.indexOf('.dcm-chip-on{')
  assert.ok(start >= 0, '.dcm-chip-on must exist')
  const chip = css.slice(start + '.dcm-chip-on{'.length, css.indexOf('}', start))
  assert.ok(
    /background:var\(--dcm-brand-grad-text\)/.test(chip),
    'the selected chip must use the text-safe brand gradient',
  )

  // A hover state may darken the fill; it must never fade the text. `opacity` on the button
  // composites the white label toward the page, which is exactly the regression to prevent.
  const hoverStart = css.indexOf('.dcm-button.dcm-primary:not(:disabled):hover{')
  assert.ok(hoverStart >= 0, 'the primary hover rule must exist')
  const hover = css.slice(hoverStart + '.dcm-button.dcm-primary:not(:disabled):hover{'.length, css.indexOf('}', hoverStart))
  assert.ok(!/opacity\s*:/.test(hover), 'hover must not use opacity: it fades the white label below AA')
})
