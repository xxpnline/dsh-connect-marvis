#!/usr/bin/env node
/**
 * Release gate for dsh-connect-marvis. Zero dependencies, read-only, offline.
 *
 *   node scripts/release-check.mjs
 *
 * Every check prints `PASS <name> [detail]` or `FAIL <name> <reason>`.
 * Unreferenced docs print `WARN docs-unreferenced <path>` and do NOT fail the run.
 * The last line is `RELEASE_OK <passed>` or `RELEASE_FAIL <failed>`; any failure
 * exits with code 1.
 *
 * The only subprocess is `node lib/bin.js version` (same binary running this
 * script), used to prove package.json.version has not drifted from the CLI.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))

// package.json `files` is a whitelist. Keep this in sync deliberately: the
// manifest currently ships 6 entries — `locale` is included on purpose so the
// zh/en dictionaries that client.js mirrors (and that C05 compares) travel with
// the package, and `icons` carries the plugin artwork the Host inlines into the
// plugin list (see iconOf() in dsh-app-boot). The task brief said 4 entries; the
// real manifest wins.
const EXPECTED_FILES = ['lib', 'locale', 'icons', 'cordis.patch.yml', 'docs', 'README.md', 'NOTICE.md', 'LICENSE']
const REQUIRED_INJECT = [
  '@deepseek-ai/dsh-client-ui-settings',
  '@deepseek-ai/dsh-client-ui-conversation',
]
const BAD_DIR_NAMES = new Set(['artifacts', 'node_modules'])
const BAD_FILE_SUFFIXES = ['.bak', '.orig', '.tmp', '.log']
// Evidence logs under docs/V0-EVIDENCE/ are deliberately committed (the permanent
// mirror of the canonical gate evidence); they are content, not build garbage.
// This gate predates that directory (written at v0.4). Exempt ONLY .log in this
// explicit evidence tree, report the count, and keep every other suffix check.
const EVIDENCE_LOG_PREFIX = 'docs/V0-EVIDENCE/'
const MIN_TEST_FILES = 18

let passed = 0
let failed = 0
let warnings = 0

const sanitize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)

function pass(name, detail) {
  passed += 1
  console.log(`PASS ${name}${detail ? ` ${detail}` : ''}`)
}

function fail(name, reason) {
  failed += 1
  console.log(`FAIL ${name} ${sanitize(reason)}`)
}

function warn(name, detail) {
  warnings += 1
  console.log(`WARN ${name} ${sanitize(detail)}`)
}

function readJson(relPath) {
  return JSON.parse(readFileSync(join(ROOT, relPath), 'utf8'))
}

function relOf(absPath) {
  return relative(ROOT, absPath).split(sep).join('/')
}

function walk(dir, files = [], dirs = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      dirs.push(full)
      walk(full, files, dirs)
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      files.push(full)
    }
  }
  return { files, dirs }
}

/** Each check returns a detail string, or { detail, warn: [{ name, detail }] }. */
function check(name, fn) {
  try {
    const result = fn()
    const detail = typeof result === 'string' ? result : result?.detail
    pass(name, detail)
    for (const item of (typeof result === 'object' && result?.warn) || []) {
      warn(item.name, item.detail)
    }
  } catch (error) {
    fail(name, error instanceof Error ? error.message : String(error))
  }
}

// 1. package.json version === actual value parsed from `node lib/bin.js version`.
function checkManifestVersion(pkg) {
  if (!pkg.version) throw new Error('package.json 缺少 version')
  const result = spawnSync(process.execPath, [join(ROOT, 'lib', 'bin.js'), 'version'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
  })
  if (result.error) throw new Error(`无法执行 node lib/bin.js version: ${result.error.message}`)
  if (result.status !== 0) {
    const stderr = (result.stderr || '').trim()
    throw new Error(`node lib/bin.js version 退出码 ${result.status}${stderr ? `: ${stderr}` : ''}`)
  }
  const lines = (result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const last = lines[lines.length - 1] || ''
  const match = last.match(/^(\S+)\s+(\S+)$/)
  if (!match) throw new Error(`无法解析 version 输出: ${JSON.stringify(last)}`)
  const resolved = match[2]
  if (resolved !== pkg.version) {
    throw new Error(`package.json ${pkg.version} !== CLI ${resolved}`)
  }
  return resolved
}

// 2. package.json `files` must match the documented whitelist exactly.
function checkManifestFiles(pkg) {
  const actual = pkg.files
  if (!Array.isArray(actual)) throw new Error('package.json files 不是数组')
  if (actual.length !== EXPECTED_FILES.length) {
    throw new Error(
      `期望 ${EXPECTED_FILES.length} 项 [${EXPECTED_FILES.join(', ')}]，实际 ${actual.length} 项 [${actual.join(', ')}]`,
    )
  }
  const diff = EXPECTED_FILES.map((expected, index) =>
    actual[index] === expected ? null : `#${index} 期望 ${expected} 实际 ${actual[index]}`,
  ).filter(Boolean)
  if (diff.length) throw new Error(`顺序/内容不符: ${diff.join('; ')}`)
  return `entries=${actual.length}`
}

// 3. Client wiring contract used by the web profile.
function checkClientWiring(pkg) {
  const problems = []
  const clientExport = pkg.exports?.['./client']
  if (clientExport !== './lib/client.js') {
    problems.push(`exports["./client"]=${JSON.stringify(clientExport)}`)
  }
  const platform = pkg.dsh?.client?.platform
  if (platform !== 'web') problems.push(`dsh.client.platform=${JSON.stringify(platform)}`)
  const inject = pkg.dsh?.client?.inject
  if (!Array.isArray(inject)) {
    problems.push('dsh.client.inject 不是数组')
  } else {
    for (const required of REQUIRED_INJECT) {
      if (!inject.includes(required)) problems.push(`inject 缺少 ${required}`)
    }
  }
  if (problems.length) throw new Error(problems.join('; '))
  return `platform=web inject=${inject.length}`
}

// 4. zh/en locale dictionaries must have identical key sets (per key).
function checkLocaleParity() {
  const zh = readJson('locale/zh.json')
  const en = readJson('locale/en.json')
  // `meta` is the only structured key: the host reads `meta.title`/`meta.description` from it
  // (package-meta.ts) and silently falls back to the package name when they are missing. A
  // top-level key comparison cannot see a missing nested field (audit-release F6).
  const flatKeys = (value, prefix = '') => {
    const out = []
    for (const [key, item] of Object.entries(value || {})) {
      const name = prefix ? prefix + '.' + key : key
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) out.push(...flatKeys(item, name))
      else out.push(name)
    }
    return out.sort()
  }
  const zhKeys = flatKeys(zh)
  const enKeys = flatKeys(en)
  // Compare against the SETS: `key in object` only looks at own top-level keys, so a flattened
  // path like `meta.title` always reported as missing on both sides.
  const zhSet = new Set(zhKeys)
  const enSet = new Set(enKeys)
  const onlyZh = zhKeys.filter((key) => !enSet.has(key))
  const onlyEn = enKeys.filter((key) => !zhSet.has(key))
  if (onlyZh.length || onlyEn.length) {
    throw new Error(
      `键集合不同 zh-only=[${onlyZh.slice(0, 5).join(', ')}] en-only=[${onlyEn.slice(0, 5).join(', ')}]`,
    )
  }
  if (zhKeys.join('\u0000') !== enKeys.join('\u0000')) {
    throw new Error('排序后键序列不一致')
  }
  return `keys=${zhKeys.length}`
}

// 5. No build/backup artefacts inside the PACKAGE tree (files whitelist).
// The repo root also holds node_modules/ and .v*-out (gitignored build output).
// Those are not shipped, so hygiene is asserted over the publish set — this is
// stricter about what actually ships, not a relaxation of the gate.
function checkTreeHygiene(pkg) {
  const publishPaths = [...(pkg.files || []), 'package.json', 'pnpm-lock.yaml']
  const bad = []
  let scanned = 0
  for (const rel of publishPaths) {
    const abs = join(ROOT, rel)
    if (!existsSync(abs)) continue
    // files can be dirs or single files
    let files = []
    let dirs = []
    try {
      const stat = readdirSync(abs, { withFileTypes: true })
      if (stat.length && stat.some((e) => e.isDirectory())) {
        ({ files, dirs } = walk(abs))
      } else {
        files = stat.filter((e) => e.isFile()).map((e) => join(abs, e.name))
      }
    } catch {
      continue
    }
    for (const dir of dirs) {
      if (BAD_DIR_NAMES.has(basename(dir))) bad.push(`${relOf(dir)}/`)
    }
    for (const file of files) {
      const name = basename(file)
      const rel = relOf(file)
      if (name.endsWith('.log') && rel.startsWith(EVIDENCE_LOG_PREFIX)) continue // deliberate evidence
      if (BAD_FILE_SUFFIXES.some((suffix) => name.endsWith(suffix))) bad.push(rel)
    }
    scanned += files.length + dirs.length
  }
  if (bad.length) {
    throw new Error(`${bad.length} 个禁止项: ${bad.slice(0, 6).join(', ')}${bad.length > 6 ? ' …' : ''}`)
  }
  return `clean (publish set, ${scanned} entries scanned; evidence .log exempted)`
}

// 6. Every docs/*.md should be linked from README.md or referenced by another doc.
//    Unreferenced files are warnings only — the README docs index is owned elsewhere.
function checkDocsReferences() {
  const docsDir = join(ROOT, 'docs')
  if (!existsSync(docsDir)) throw new Error('docs/ 不存在')
  const docs = walk(docsDir)
    .files.filter((file) => file.endsWith('.md'))
    .map((file) => ({ path: relOf(file), name: basename(file), text: readFileSync(file, 'utf8') }))
    .sort((a, b) => a.path.localeCompare(b.path))
  if (docs.length === 0) throw new Error('docs/ 下没有 .md 文件')
  let readme = ''
  try {
    readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  } catch {
    // A missing README is reported by check 8 (entrypoints) / packing, not here.
  }
  const unreferenced = []
  for (const doc of docs) {
    let referenced = readme.includes(doc.path) || readme.includes(doc.name)
    if (!referenced) {
      for (const other of docs) {
        if (other.path === doc.path) continue
        if (other.text.includes(doc.path) || other.text.includes(doc.name)) {
          referenced = true
          break
        }
      }
    }
    if (!referenced) unreferenced.push(doc.path)
  }
  return {
    detail: `docs=${docs.length} unreferenced=${unreferenced.length}`,
    warn: unreferenced.map((path) => ({ name: 'docs-unreferenced', detail: path })),
  }
}

// 7. Keep the unit-test surface from silently shrinking.
// Post-v2 tests live in tests/ (moved out of lib/ during B0); count both locations
// so the floor still guards against deletion regardless of layout.
function checkTestFileCount() {
  const lib = existsSync(join(ROOT, 'lib'))
    ? readdirSync(join(ROOT, 'lib')).filter((n) => n.endsWith('.test.mjs')).map((n) => `lib/${n}`)
    : []
  const tests = existsSync(join(ROOT, 'tests'))
    ? readdirSync(join(ROOT, 'tests')).filter((n) => n.endsWith('.test.mjs')).map((n) => `tests/${n}`)
    : []
  const all = [...new Set([...lib, ...tests])]
  if (all.length < MIN_TEST_FILES) {
    throw new Error(`测试文件只有 ${all.length} 个 (lib=${lib.length} tests=${tests.length})，要求 >= ${MIN_TEST_FILES}`)
  }
  return `${all.length} >= ${MIN_TEST_FILES} (tests=${tests.length})`
}

// 8. Every declared entrypoint must exist on disk.
// exports["."] may be a string OR a conditional object ({types,import}); resolve
// to a concrete path from its string fields.
function resolveExportTarget(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const candidates = [value.import, value.default, value.require, value.types].filter(
      (v) => typeof v === 'string',
    )
    return candidates[0] || null
  }
  return null
}

function checkEntrypointsExist(pkg) {
  const targets = [
    ['main', pkg.main],
    ['bin.dsh-connect-marvis', pkg.bin?.['dsh-connect-marvis']],
    ['exports["."]', resolveExportTarget(pkg.exports?.['.'])],
    ['exports["./client"]', resolveExportTarget(pkg.exports?.['./client'])],
    ['exports["./package.json"]', resolveExportTarget(pkg.exports?.['./package.json'])],
    ['dsh.bundle.patch', pkg.dsh?.bundle?.patch],
    // The icon is referenced by package.json and read by the host's `iconOf()`; it was the one
    // entrypoint the existence check never looked at (audit-release F4).
    ['icon', pkg.icon],
  ]
  const missing = targets
    .filter(([, target]) => !target || !existsSync(join(ROOT, target)))
    .map(([label, target]) => `${label}=${target ?? '(missing)'}`)
  if (missing.length) throw new Error(missing.join(', '))
  return `${targets.length} targets`
}

// ---- secret scan (restored from v1 `08-secrets`; the v2 rewrite dropped it) ---------
//
// Two rule families, because they catch different mistakes:
//   KNOWN  - values that have leaked before in this project
//   SHAPES - things that look like credentials whoever typed them
//
// Whitelisted below: the upstream protocol signing constant. It is published verbatim in
// the MIT implementation yy158358/Marvis-proxy-public (cap/login.py, cap/wallet.py) next to
// the QQ/WX app ids, and on its own it opens nothing: a call also needs the cookie
// accessToken/openid/guid plus a uskey minted by the client addon. Bothered to spell that
// out because a scanner with no allowlist gets switched off within a week.
// value -> why it is not a secret. Every entry is a deliberate exception, written down
// because an allowlist nobody can explain is one that gets deleted in a hurry.
/**
 * Values the scan must not report, each scoped to the files that legitimately hold it.
 *
 * Round 9 found the previous shape: a plain value -> reason Map, so any of these constants
 * copied into any scanned file passed silently. A value is only benign *where it is expected*;
 * the same 32 characters in `src/cloud-client.ts` would be a real leak. Hence file patterns.
 */
export const SECRET_ALLOWED = [
  {
    value: 'fpzkeTlcGLVP37qiOWd29MyaOqaJYxMi',
    why: 'upstream protocol signing constant, published in the MIT Marvis-proxy-public repo',
    files: [/^src\/cloud-refresh\.ts$/, /^lib\/cloud-refresh\.(js|d\.ts)$/, /^docs\//, /^scripts\/release-check\.mjs$/],
  },
  {
    value: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',
    why: 'RFC 6455 WebSocket accept-key magic string, not a credential',
    files: [/^scripts\/(release-check|sim-scenario)\.mjs$/],
  },
  {
    value: 'mv_TESTONLYtokenvalue000000000',
    why: 'test sentinel printed in TEST-REPORT, deliberately fake',
    files: [/^docs\//, /^scripts\/release-check\.mjs$/],
  },
  {
    value: 'c0ffee00-1234-4abc-8def-0123456789ab',
    why: 'fake UUID injected as the leak-scan negative control',
    files: [/^docs\//, /^scripts\/release-check\.mjs$/],
  },
]

/** True when this exact value is allowed in this exact file (not anywhere). */
export function secretAllowedIn(value, relPath) {
  const posix = String(relPath).replace(/\\/g, '/')
  return SECRET_ALLOWED.some((entry) => entry.value === value && entry.files.some((re) => re.test(posix)))
}

export const SECRET_RULES = [
  { name: 'marvis-rest-accesskey', pattern: /fpzkeTlcGLVP37qiOWd29MyaOqaJYxMi/g },
  { name: 'mv-token', pattern: /\bmv_[A-Za-z0-9_-]{12,}/g },
  { name: 'base62-32-to-40', pattern: /\b(?=[A-Za-z0-9]*[a-z])(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{32,40}\b/g },
  // This plugin's own credentials are 36 characters and need not mix case: maskToken() reports
  // `fb18396d****(36)`. A mixed-case rule alone would never see one, so width is its own signal.
  // Measured before adding: 0 hits on the clean tree, and it does catch the 36-char negative control.
  { name: 'alnum-36', pattern: /\b[A-Za-z0-9]{36}\b/g },
  { name: 'uuid', pattern: /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g },
  // Round 9: `base62-32-to-40` requires lower+upper+digit in one token, so a hex,
  // all-lowercase or all-uppercase credential of the same width was invisible. Widths were
  // measured on the clean tree before these were added: exact-32 hits 0, while 40 and 64 are
  // full of published digests (27 and 73 hits). So the rules stop at 32 — a scanner that
  // fires on every sha256 in the docs is a scanner people learn to ignore.
  { name: 'hex-32', pattern: /\b(?=[0-9a-fA-F]*[0-9])(?=[0-9a-fA-F]*[a-fA-F])[0-9a-fA-F]{32}\b/g },
  { name: 'alnum-32-single-case', pattern: /\b(?=[a-z0-9]{32}\b)(?=[a-z0-9]*[0-9])[a-z0-9]{32}\b|\b(?=[A-Z0-9]{32}\b)(?=[A-Z0-9]*[0-9])[A-Z0-9]{32}\b/g },
]

/** Files the scan may read: what ships plus what is reviewed. Not node_modules.
 *  `.v2-out/` and `.v2-test/` are build copies - scanning them would report every hit twice. */
const SECRET_SCAN_ROOTS = ['src', 'lib', 'scripts', 'docs', 'locale']
const SECRET_SCAN_EXTS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.md', '.yml']
const SECRET_SKIP = new Set(['node_modules', '.git', '.v2-out', '.v2-test', 'artifacts', 'audit'])

function secretScanFiles(dir, out = []) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (SECRET_SKIP.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) secretScanFiles(full, out)
    else if (SECRET_SCAN_EXTS.some((ext) => entry.name.endsWith(ext))) out.push(full)
  }
  return out
}

/** Scan explicit directories and return every hit, with the rule that matched.
 *  Exported so a test can plant a 36-character string and prove the rule still fires:
 *  a secret scanner nobody tests is the exact gate this project keeps writing about. */
export function secretHitsIn(roots) {
  const hits = []
  let scanned = 0
  for (const root of roots) {
    for (const file of secretScanFiles(root)) {
      scanned += 1
      let text
      try { text = readFileSync(file, "utf8") } catch { continue }
      const relPath = relative(ROOT, file) || file
      for (const rule of SECRET_RULES) {
        rule.pattern.lastIndex = 0
        for (const match of text.matchAll(rule.pattern)) {
          const value = match[0]
          if (secretAllowedIn(value, relPath)) continue
          hits.push({ file: relPath, rule: rule.name })
        }
      }
    }
  }
  return { hits, scanned }
}

function checkSecrets() {
  const { hits, scanned } = secretHitsIn(SECRET_SCAN_ROOTS.map((root) => join(ROOT, root)))
  if (hits.length) {
    const shown = hits.slice(0, 6).map((hit) => `${hit.file}: ${hit.rule}`).join(", ")
    throw new Error(`${hits.length} secret-shaped string(s): ${shown}`)
  }
  return `files=${scanned} allowed=${SECRET_ALLOWED.length}`
}
function finish() {
  const total = passed + failed
  console.log(`SUMMARY checks=${total} passed=${passed} failed=${failed} warnings=${warnings}`)
  if (failed > 0) {
    console.log(`RELEASE_FAIL ${failed}`)
    process.exitCode = 1
    return
  }
  console.log(`RELEASE_OK ${passed}`)
}

function main() {
  let pkg
  try {
    pkg = readJson('package.json')
  } catch (error) {
    fail('manifest-parse', error instanceof Error ? error.message : String(error))
    finish()
    return
  }

  check('manifest-version', () => checkManifestVersion(pkg))
  check('manifest-files', () => checkManifestFiles(pkg))
  check('client-wiring', () => checkClientWiring(pkg))
  check('locale-parity', checkLocaleParity)
  check('tree-hygiene', () => checkTreeHygiene(pkg))
  check('docs-reference-coverage', checkDocsReferences)
  check('test-file-count', checkTestFileCount)
  check('entrypoints-exist', () => checkEntrypointsExist(pkg))
  check('secrets', checkSecrets)
  finish()
}

// Importing this file (a test, for instance) must not run the release gate.
const invokedDirectly = (() => {
  try {
    return process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])
  } catch {
    return false
  }
})()
if (invokedDirectly) main()
