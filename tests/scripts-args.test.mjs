import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const ARTIFACTS_DIR = join(PLUGIN_DIR, 'artifacts')

// R9-N1: the secret scanner's rules only matter if they fire on this project's own
// credential shape. maskToken() prints `fb18396d****(36)`, so 36 alphanumerics is a
// real token width; before the alnum-36 rule existed the scanner reported CLEAN on a
// tree that contained a 36-character token. These two tests are the scanner's own test.
function withSecretFixtures(files, run) {
  const dir = mkdtempSync(join(tmpdir(), 'marvis-secret-fixtures-'))
  try {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
    return run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// X01/X02: the simulation scripts must refuse to run without `--out` rather than
// defaulting into process.cwd(). Running from the plugin directory used to create
// plugins/dsh-connect-marvis/artifacts, which is evidence pollution. Mutation check:
// restore the `join(process.cwd(), 'artifacts', ...)` default and these tests fail.
function runWithoutOut(script) {
  return spawnSync(process.execPath, [join(PLUGIN_DIR, 'scripts', script)], {
    cwd: PLUGIN_DIR,
    encoding: 'utf8',
    timeout: 30000,
  })
}

test('X01 simulation.mjs without --out exits 2 and writes nothing into the plugin', () => {
  const result = runWithoutOut('simulation.mjs')
  assert.equal(result.status, 2)
  assert.match(result.stderr, /usage: --out <dir> is required/)
  assert.equal(existsSync(ARTIFACTS_DIR), false, 'no artifacts/ directory may be created')
})

test('X02 sim-scenario.mjs without --out exits 2 and writes nothing into the plugin', () => {
  const result = runWithoutOut('sim-scenario.mjs')
  assert.equal(result.status, 2)
  assert.match(result.stderr, /usage: --out <dir> is required/)
  assert.equal(existsSync(ARTIFACTS_DIR), false, 'no artifacts/ directory may be created')
})

test('R9-N1 the secret scanner fires on a 36-character token and on mv_ tokens', async () => {
  const { secretHitsIn } = await import('../scripts/release-check.mjs')
  withSecretFixtures(
    {
      'token.md': 'token=fb18396dqqqqqqqqqqqqqqqqqqqqqqqqqqqq\n',
      'prefixed.md': 'token=mv_ABCDEFGHijklmnopqrstuvwxyz0123\n',
      'clean.md': 'hello world, nothing to see here\n',
    },
    (dir) => {
      const { hits, scanned } = secretHitsIn([dir])
      assert.equal(scanned, 3)
      const names = hits.map((hit) => hit.file.replace(/\\/g, '/').split('/').pop() + ':' + hit.rule).sort()
      assert.deepEqual(names, ['prefixed.md:mv-token', 'token.md:alnum-36'])
    },
  )
})

test('R9-N2 the secret scanner catches the shapes the mixed-case rule cannot see', async () => {
  const { secretHitsIn } = await import('../scripts/release-check.mjs')
  // Measured before the rules were widened: all three of these were NO_HIT on the real scanner.
  withSecretFixtures(
    {
      'hex.ts': 'const k = "9f2c4a7b1e6d8c3a5b0f9e2d4c7a1b8e"\n',
      'lower.ts': 'const k = "abcdefghijklmnopqrstuvwx12345678"\n',
      'upper.ts': 'const k = "ABCDEFGHIJKLMNOPQRSTUVWX12345678"\n',
    },
    (dir) => {
      const { hits } = secretHitsIn([dir])
      const rules = new Set(hits.map((hit) => hit.rule))
      assert.equal(rules.has('hex-32'), true, 'a 32-char hex credential must be reported')
      assert.equal(rules.has('alnum-32-single-case'), true, 'single-case 32-char tokens must be reported')
    },
  )
})

test('R9-N3 an allow-listed constant is allowed only in the files that name it', async () => {
  const { secretHitsIn } = await import('../scripts/release-check.mjs')
  // The old allowance was a value -> reason Map, so this same constant passed anywhere.
  withSecretFixtures(
    { 'copied.ts': 'const k = "fpzkeTlcGLVP37qiOWd29MyaOqaJYxMi"\n' },
    (dir) => {
      const { hits } = secretHitsIn([dir])
      assert.equal(hits.length > 0, true, 'the signing constant outside its own file must be reported')
      assert.equal(hits.every((hit) => hit.file.endsWith('copied.ts')), true)
    },
  )
})
test('R9-N1 importing release-check does not run the gate', () => {
  // A module that runs its checks on import cannot be tested, and a gate nobody can
  // test is the failure this project keeps writing about. Prove the main guard holds.
  const out = spawnSync(
    process.execPath,
    ['-e', "import('./scripts/release-check.mjs').then(() => console.log('IMPORTED'))"],
    { cwd: PLUGIN_DIR, encoding: 'utf8', timeout: 60000 },
  )
  assert.equal(out.status, 0, out.stderr)
  assert.equal(out.stdout.includes('IMPORTED'), true)
  assert.equal(out.stdout.includes('RELEASE_OK'), false, 'the gate must not run on import')
  assert.equal(out.stdout.includes('SUMMARY checks='), false)
})
