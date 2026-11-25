import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODES, MarvisError } from '../.v2-test/targets/errors.js';
import { normalizeConfig } from '../.v2-test/targets/config.js';
function tmpDir(prefix) { return mkdtempSync(join(tmpdir(), prefix)); }
const NOW = Date.parse('2026-11-24T04:00:00.000Z');
const FUTURE_SEC = Math.floor(NOW / 1000) + 3600;
const PAST_SEC = Math.floor(NOW / 1000) - 60;

const { VERSION, doctorReport, exitCodeFor, loadConfig, main, parseArgs } = await import('../.v2-test/targets/bin.js');

test('B200 VERSION from package', async () => {
assert.ok(/^\d+\.\d+\.\d+/.test(VERSION));
});
test('B201 parseArgs no args', async () => {
const p = parseArgs([]); assert.equal(p.command, undefined); assert.deepEqual(p.flags, { json: false, lang: undefined, help: false, fresh: false, force: false, label: undefined, host: undefined, port: undefined, tokenStdin: false, days: undefined, out: undefined, includeTokens: false });
});
test('B202 parseArgs command and subcommand', async () => {
const p = parseArgs(['accounts', 'list', '--json']); assert.equal(p.command, 'accounts'); assert.equal(p.subcommand, 'list'); assert.deepEqual(p.args, ['accounts', 'list']); assert.equal(p.flags.json, true);
});
test('B203 parseArgs boolean flags', async () => {
const p = parseArgs(['--fresh', '--force', '--token-stdin', '--help']); assert.equal(p.flags.fresh, true); assert.equal(p.flags.force, true); assert.equal(p.flags.tokenStdin, true); assert.equal(p.flags.help, true);
});
test('B204 parseArgs -h alias', async () => {
assert.equal(parseArgs(['-h']).flags.help, true);
});
test('B205 parseArgs value flags', async () => {
const p = parseArgs(['--label', 'L', '--host', '127.0.0.1', '--port', '10123']); assert.equal(p.flags.label, 'L'); assert.equal(p.flags.host, '127.0.0.1'); assert.equal(p.flags.port, '10123');
});
test('B206 parseArgs days numeric', async () => {
assert.equal(parseArgs(['--days', '14']).flags.days, 14); assert.equal(parseArgs(['--days', '2.9']).flags.days, 2);
});
test('B207 parseArgs days invalid', async () => {
assert.throws(() => parseArgs(['--days', '0']), (e) => e.code === CODES.CONFIG); assert.throws(() => parseArgs(['--days', 'abc']), (e) => e.code === CODES.CONFIG); assert.throws(() => parseArgs(['--days', '-1']), (e) => e.code === CODES.CONFIG);
});
test('B208 parseArgs lang valid', async () => {
assert.equal(parseArgs(['--lang', 'zh']).flags.lang, 'zh'); assert.equal(parseArgs(['--lang', 'en']).flags.lang, 'en');
});
test('B209 parseArgs lang invalid', async () => {
assert.throws(() => parseArgs(['--lang', 'fr']), (e) => e.code === CODES.CONFIG); assert.throws(() => parseArgs(['--lang']), (e) => e.code === CODES.CONFIG);
});
test('B210 parseArgs token flag rejected', async () => {
assert.throws(() => parseArgs(['--token', 'secret']), (e) => e.code === CODES.CONFIG && /token-stdin/.test(e.detail));
});
test('B211 parseArgs unknown flag', async () => {
assert.throws(() => parseArgs(['--wat']), (e) => e.code === CODES.CONFIG && /unknown flag/.test(e.detail));
});
test('B212 loadConfig defaults', async () => {
const { config, home } = loadConfig({}); assert.ok(home.endsWith('.dsh')); assert.equal(config.gatewayHost, '127.0.0.1'); assert.equal(config.gatewayPort, 10123);
});
test('B213 loadConfig DSH_HOME', async () => {
assert.equal(loadConfig({ DSH_HOME: '/tmp/h' }).home, '/tmp/h');
});
test('B214 loadConfig env overrides', async () => {
const { config } = loadConfig({ MARVIS_GATEWAY_HOST: 'example', MARVIS_GATEWAY_PORT: '9999', MARVIS_CDP_PORT: '9333', MARVIS_GATEWAY_TOKEN: 'tok', MARVIS_LOCALE: 'zh' }); assert.equal(config.gatewayHost, 'example'); assert.equal(config.gatewayPort, 9999); assert.equal(config.cdpPort, 9333); assert.equal(config.gatewayToken, 'tok'); assert.equal(config.locale, 'auto'); // normalizeConfig only accepts zh-CN|en
});
test('B215 exitCodeFor rate limit', async () => {
assert.equal(exitCodeFor(new MarvisError(CODES.RATE_LIMITED)), 3); assert.equal(exitCodeFor(new MarvisError(CODES.COOLDOWN)), 3);
});
test('B216 exitCodeFor budget', async () => {
assert.equal(exitCodeFor(new MarvisError(CODES.BUDGET_EXCEEDED)), 4);
});
test('B217 exitCodeFor account', async () => {
assert.equal(exitCodeFor(new MarvisError(CODES.NO_ACCOUNT)), 5);
});
test('B218 exitCodeFor state', async () => {
assert.equal(exitCodeFor(new MarvisError(CODES.STATE_LOCK_TIMEOUT)), 6); assert.equal(exitCodeFor(new MarvisError(CODES.STATE_CORRUPT)), 6);
});
test('B219 exitCodeFor config and default', async () => {
assert.equal(exitCodeFor(new MarvisError(CODES.CONFIG)), 2); assert.equal(exitCodeFor(new Error('x')), 1); assert.equal(exitCodeFor(null), 1);
});
test('B220 main version', async () => {
let out = ''; assert.equal(await main(['version'], { stdout: (s) => { out += s; }, env: {} }), 0); assert.match(out, /dsh-connect-marvis/);
});
test('B221 main version json', async () => {
let out = ''; assert.equal(await main(['version', '--json'], { stdout: (s) => { out += s; }, env: {} }), 0); assert.equal(JSON.parse(out).version, VERSION);
});
test('B222 main help', async () => {
let out = ''; assert.equal(await main(['--help'], { stdout: (s) => { out += s; }, env: {} }), 0); assert.ok(out.length > 0);
});
test('B223 main no command usage hint', async () => {
let err = ''; assert.equal(await main([], { stderr: (s) => { err += s; }, env: {} }), 2); assert.ok(err.length > 0);
});
test('B224 main unknown command', async () => {
let err = ''; assert.equal(await main(['nonsense'], { stderr: (s) => { err += s; }, env: {} }), 1); assert.ok(err.length > 0);
});
test('B225 main bad flag exit 2', async () => {
let err = ''; assert.equal(await main(['--token', 'x'], { stderr: (s) => { err += s; }, env: {} }), 2); assert.ok(JSON.parse(err).code);
});
test('B226 main models', async () => {
let out = ''; assert.equal(await main(['models'], { stdout: (s) => { out += s; }, env: {} }), 0); assert.match(out, /default/);
});
test('B227 main models json', async () => {
let out = ''; assert.equal(await main(['models', '--json'], { stdout: (s) => { out += s; }, env: {} }), 0); const j = JSON.parse(out); assert.equal(j.default, 'default'); assert.ok(j.models.length >= 1);
});
test('B228 main identity json unavailable', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [] }); let out = ''; try { assert.equal(await main(['identity', '--json'], { stdout: (s) => { out += s; }, env: { DSH_HOME: tmpDir('binid-') } }), 0); const j = JSON.parse(out); assert.equal(j.available, false); assert.equal(j.reason, 'no_page'); } finally { globalThis.fetch = original; }
});
test('B229 main whoami alias json', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [] }); let out = ''; try { assert.equal(await main(['whoami', '--json'], { stdout: (s) => { out += s; }, env: { DSH_HOME: tmpDir('binwho-') } }), 0); assert.equal(JSON.parse(out).available, false); } finally { globalThis.fetch = original; }
});
test('B230 doctorReport structure', async () => {
const report = await doctorReport({ config: normalizeConfig({}), home: tmpDir('doc-'), locale: 'en' }); assert.equal(report.provider, 'marvis'); assert.equal(report.locale, 'en'); assert.ok(Array.isArray(report.models)); assert.ok(report.stateDir); assert.equal(report.limiter.stateFile, join(report.stateDir, 'limiter.json')); assert.equal(report.budget.stateFile, join(report.stateDir, 'usage.json'));
});
test('B231 main doctor json', async () => {
let out = ''; const code = await main(['doctor', '--json'], { stdout: (s) => { out += s; }, env: { DSH_HOME: tmpDir('bindoc-') } }); const j = JSON.parse(out); assert.ok(code === 0 || code === 1); assert.equal(j.provider, 'marvis'); assert.equal(j.version, VERSION);
});

test('B-CA09 a accounts export refuses --include-tokens without --out', async () => {
  const dir = tmpDir('marvis-ca09-');
  const lines = [];
  const code = await main(['accounts', 'export', '--include-tokens'], {
    env: { DSH_HOME: dir },
    stdout: (t) => lines.push(t),
    stderr: (t) => lines.push(t),
    readStdin: () => '',
  });
  assert.equal(code, 2);
  assert.equal(lines.join('').toLowerCase().includes('--out'), true, 'the message names the missing flag');
  rmSync(dir, { recursive: true, force: true });
});

test('B-CA11 accounts export --out replaces an existing file and never widens its mode', async () => {
  // R9-N3: writing straight at the destination means a pre-existing 0644 file keeps 0644
  // while it is being filled, and a symlink at that path is followed to somewhere else.
  // The export writes a sibling staging file at 0600 and renames it over the target, so the
  // final path is never anything but a complete 0600 file. The symlink half cannot be
  // exercised on this platform (symlinkSync is EPERM for unprivileged accounts) and says so
  // instead of pretending to cover it.
  const dir = tmpDir('marvis-ca11-')
  const file = join(dir, 'existing.json')
  writeFileSync(file, 'PREVIOUS CONTENT THAT MUST NOT SURVIVE\n')
  try {
    const code = await main(['accounts', 'export', '--out', file], {
      env: { DSH_HOME: dir },
      stdout: () => {},
      stderr: () => {},
      readStdin: () => '',
    })
    assert.equal(code, 0)
    const text = readFileSync(file, 'utf8')
    assert.equal(text.includes('PREVIOUS CONTENT'), false, 'the export replaced the file')
    assert.equal(JSON.parse(text).format, 'dsh-connect-marvis/accounts')
    const leftovers = readdirSync(dir).filter((name) => name.includes('.tmp-'))
    assert.deepEqual(leftovers, [], 'no staging file is left behind')
    if (process.platform !== 'win32') {
      assert.equal(statSync(file).mode & 0o777, 0o600, 'the final file is owner-only')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('B-CA10 accounts export --out writes the file instead of stdout', async () => {
  const dir = tmpDir('marvis-ca10-');
  const file = join(dir, 'pool.json');
  const lines = [];
  const code = await main(['accounts', 'export', '--out', file], {
    env: { DSH_HOME: dir },
    stdout: (t) => lines.push(t),
    stderr: () => {},
    readStdin: () => '',
  });
  assert.equal(code, 0);
  const printed = lines.join('');
  assert.equal(printed.includes('EXPORTED'), true);
  const written = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(written.format, 'dsh-connect-marvis/accounts');
  assert.equal(Array.isArray(written.accounts), true);
  rmSync(dir, { recursive: true, force: true });
});
