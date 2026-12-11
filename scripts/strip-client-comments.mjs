#!/usr/bin/env node
/**
 * Strip comments from the built browser bundle.
 *
 * Why this is worth doing at all: lib/client.js is shipped to the user's browser verbatim
 * (DSH serves the plugin bundle directly; nothing minifies it). Its comments are 14.2% of the
 * file - 32.8 KB of engineering notes that every page load pays for and no user reads. The
 * SOURCE keeps every comment; only the artefact is trimmed.
 *
 * Why a hand-written stripper instead of turning on minify:
 *   1. The client bundle carries a deliberately readable shape (the wrapper, the data-dsh-ui
 *      markers, the CSS strings). Full minification would rename and reflow all of it, which
 *      makes real defects unreviewable in the very file an operator debugs in DevTools.
 *   2. A minifier rewrites the CSS stored in the stylesheet array; the contrast/CSS tests parse
 *      that text and would then be asserting on minifier output rather than on intent.
 *
 * Correctness: this is a tokeniser, not a regex. It tracks string, template and regex-literal
 * state so that a double slash inside a CSS colour, a URL, or a block-comment terminator buried
 * in text cannot corrupt the output.
 *
 * Usage: node scripts/strip-client-comments.mjs [--check]
 *   (default) rewrite lib/client.js in place and print the saving
 *   --check   report only; exit 1 if any comment remains (used by the build gate)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const FILE = resolve(process.env.MARVIS_BUILD_OUT || 'lib', 'client.js')

/** Backtick, spelled without a literal one. */
const BACKTICK = String.fromCharCode(96)

/**
 * Remove comments from JavaScript source, leaving every string/regex body untouched.
 * @param {string} src
 * @returns {{ code: string, removedBlocks: number, removedLines: number }}
 */
export function stripComments(src) {
  let out = ''
  let i = 0
  let removedBlocks = 0
  let removedLines = 0
  // Last significant character decides whether a slash starts a regex or is a division.
  let prev = ''

  while (i < src.length) {
    const c = src[i]
    const next = src[i + 1]

    // --- string literals ---------------------------------------------------
    if (c === '"' || c === "'" || c === BACKTICK) {
      const quote = c
      let j = i + 1
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2
          continue
        }
        if (src[j] === quote) {
          j += 1
          break
        }
        j += 1
      }
      out += src.slice(i, j)
      prev = quote
      i = j
      continue
    }

    // --- comments ----------------------------------------------------------
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2)
      if (end < 0) {
        out += src.slice(i)
        break
      }
      removedBlocks += 1
      i = end + 2
      // Keep one space so two adjacent identifiers cannot merge when a comment sat between them.
      out += ' '
      continue
    }
    if (c === '/' && next === '/') {
      let j = src.indexOf('\n', i)
      if (j < 0) j = src.length
      removedLines += 1
      i = j // keep the newline itself
      continue
    }

    // --- regex literals ----------------------------------------------------
    if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]$|^$/.test(prev)) {
      let j = i + 1
      let inClass = false
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2
          continue
        }
        if (src[j] === '[') inClass = true
        else if (src[j] === ']') inClass = false
        else if (src[j] === '/' && !inClass) {
          j += 1
          break
        }
        j += 1
      }
      while (j < src.length && /[a-z]/.test(src[j])) j += 1 // flags
      out += src.slice(i, j)
      prev = '/'
      i = j
      continue
    }

    out += c
    if (!/\s/.test(c)) prev = c
    i += 1
  }

  return { code: out, removedBlocks, removedLines }
}

const isCheck = process.argv.includes('--check')
const original = readFileSync(FILE, 'utf8')
const { code, removedBlocks, removedLines } = stripComments(original)

if (isCheck) {
  if (removedBlocks === 0 && removedLines === 0) {
    console.log('CLIENT_COMMENTS_CLEAN ' + FILE)
    process.exit(0)
  }
  console.error(
    'CLIENT_COMMENTS_PRESENT ' + removedBlocks + ' block / ' + removedLines + ' line comments (' +
      (Buffer.byteLength(original) - Buffer.byteLength(code)) + ' bytes) in ' + FILE,
  )
  process.exit(1)
}

writeFileSync(FILE, code)
const before = Buffer.byteLength(original)
const after = Buffer.byteLength(code)
console.log(
  'CLIENT_COMMENTS_STRIPPED blocks=' + removedBlocks + ' lines=' + removedLines + ' ' +
    before + ' -> ' + after + ' bytes (' + (((before - after) / before) * 100).toFixed(1) + '% smaller)',
)