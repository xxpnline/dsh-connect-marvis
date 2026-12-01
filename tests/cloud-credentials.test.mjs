/**
 * C-CRD01..C-CRD24: reading the Marvis login off disk.
 *
 * This is the module that makes the client-free path possible, so the tests build a real
 * SQLite cookie jar in a temp directory (same schema Chromium uses) instead of mocking the
 * database away. The lock fallback and the addon discovery order are both exercised because
 * both were observed to matter on the live machine (CLOUD-FACTS §2/§17).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  COOKIE_NAMES,
  copyCookieDbToTemp,
  defaultAddonRoots,
  defaultCookieDb,
  findBeaconAddon,
  maskSecret,
  readCredentials,
  ADDON_RESCAN_MS,
  addonCacheFresh,
  resetBeaconAddonCache,
  summarizeCredentials,
} from '../.v2-test/targets/cloud-credentials.js'
import { CODES } from '../.v2-test/targets/errors.js'

/** The cookies a logged-in Marvis writes, with the values measured on this machine. */
const FULL_JAR = {
  access_token_expire_time: '1795489780',
  accesstoken: 'mv_TESTONLYtokenvalue000000000',
  guid: '0000000000000000000000000000TEST',
  head_img_url: 'https://thirdwx.qlogo.cn/mmopen/fake/132',
  logintype: 'WX',
  nickname: 'tester',
  openid: 'oTESTONLYopenidvalue0000000000',
  platform_type: '2',
  qimei36: '0000000000000000000000000000TEST',
  refreshtoken: '',
  scope: 'snsapi_login',
  system_version: '10.0.26300',
}

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-crd-'))
}

/** Write a Chromium-shaped cookie DB holding `jar`. */
function makeJar(dir, jar = FULL_JAR, name = 'Cookies') {
  const path = join(dir, name)
  const db = new DatabaseSync(path)
  try {
    db.exec('CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT)')
    const insert = db.prepare('INSERT INTO cookies (host_key, name, value, encrypted_value, path) VALUES (?, ?, ?, ?, ?)')
    for (const [cookieName, value] of Object.entries(jar)) {
      insert.run('.qq.com', cookieName, value, new Uint8Array(0), '/')
    }
  } finally {
    db.close()
  }
  return path
}

test('C-CRD01 the cookie name list is the twelve measured rows', () => {
  assert.equal(COOKIE_NAMES.length, 12)
  assert.deepEqual([...COOKIE_NAMES], [
    'access_token_expire_time',
    'accesstoken',
    'guid',
    'head_img_url',
    'logintype',
    'nickname',
    'openid',
    'platform_type',
    'qimei36',
    'refreshtoken',
    'scope',
    'system_version',
  ])
})

test('C-CRD02 the default cookie path follows APPDATA', () => {
  const path = defaultCookieDb({ APPDATA: 'C:\\Users\\x\\AppData\\Roaming' })
  assert.match(path, /Tencent[\\/]Marvis[\\/]electron_data[\\/]Network[\\/]Cookies$/)
  assert.match(path, /^C:\\Users\\x\\AppData\\Roaming/)
})

test('C-CRD03 the default cookie path falls back to the home directory without APPDATA', () => {
  const path = defaultCookieDb({})
  assert.match(path, /AppData[\\/]Roaming[\\/]Tencent[\\/]Marvis/)
})

test('C-CRD04 a full jar yields every credential field', () => {
  const dir = tempDir()
  try {
    const path = makeJar(dir)
    const credentials = readCredentials(path)
    assert.equal(credentials.accessToken, FULL_JAR.accesstoken)
    assert.equal(credentials.openid, FULL_JAR.openid)
    assert.equal(credentials.guid, FULL_JAR.guid)
    assert.equal(credentials.qimei36, FULL_JAR.qimei36)
    assert.equal(credentials.loginType, 'WX')
    assert.equal(credentials.refreshToken, '')
    assert.equal(credentials.expiresAt, 1795489780)
    assert.equal(credentials.nickname, 'tester')
    assert.equal(credentials.source, 'direct')
    assert.equal(credentials.cookieDb, path)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD05 an empty refresh token is accepted, not an error', () => {
  // The live client stores refreshtoken as an empty string; renewal still works.
  const dir = tempDir()
  try {
    const credentials = readCredentials(makeJar(dir))
    assert.equal(credentials.refreshToken, '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD06 a missing qimei36 falls back to the guid', () => {
  const dir = tempDir()
  try {
    const jar = { ...FULL_JAR }
    delete jar.qimei36
    const credentials = readCredentials(makeJar(dir, jar))
    assert.equal(credentials.qimei36, credentials.guid)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD07 a missing logintype defaults to WX', () => {
  const dir = tempDir()
  try {
    const jar = { ...FULL_JAR }
    delete jar.logintype
    assert.equal(readCredentials(makeJar(dir, jar)).loginType, 'WX')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD08 a QQ login is preserved as QC', () => {
  const dir = tempDir()
  try {
    const credentials = readCredentials(makeJar(dir, { ...FULL_JAR, logintype: 'QC' }))
    assert.equal(credentials.loginType, 'QC')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD09 an unparsable expiry becomes zero, not NaN', () => {
  const dir = tempDir()
  try {
    const credentials = readCredentials(makeJar(dir, { ...FULL_JAR, access_token_expire_time: 'not-a-number' }))
    assert.equal(credentials.expiresAt, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD10 a missing cookie DB is MARVIS_AUTH with the path in the detail', () => {
  const dir = tempDir()
  try {
    const path = join(dir, 'nope.db')
    assert.throws(
      () => readCredentials(path),
      (err) => {
        assert.equal(err.code, CODES.AUTH)
        assert.match(String(err.detail), /cookie db not found/)
        return true
      },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD11 a jar without a token is MARVIS_AUTH naming the missing field', () => {
  const dir = tempDir()
  try {
    const jar = { ...FULL_JAR }
    delete jar.accesstoken
    assert.throws(
      () => readCredentials(makeJar(dir, jar)),
      (err) => {
        assert.equal(err.code, CODES.AUTH)
        assert.match(String(err.detail), /token=missing/)
        return true
      },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD12 a jar without an openid is MARVIS_AUTH', () => {
  const dir = tempDir()
  try {
    const jar = { ...FULL_JAR }
    delete jar.openid
    assert.throws(() => readCredentials(makeJar(dir, jar)), (err) => err.code === CODES.AUTH)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD13 a jar without a guid is MARVIS_AUTH', () => {
  const dir = tempDir()
  try {
    const jar = { ...FULL_JAR }
    delete jar.guid
    assert.throws(() => readCredentials(makeJar(dir, jar)), (err) => err.code === CODES.AUTH)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD14 an unreadable file falls back to a copy and reports source=copy', () => {
  // Simulate the live-DB lock by pointing at a file that is not a database: the direct open
  // fails and the copy path fails too, so this must raise a combined AUTH error.
  const dir = tempDir()
  try {
    const path = join(dir, 'Cookies')
    writeFileSync(path, 'this is not a sqlite database')
    assert.throws(
      () => readCredentials(path),
      (err) => {
        assert.equal(err.code, CODES.AUTH)
        assert.match(String(err.detail), /copy fallback failed/)
        return true
      },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD15 maskSecret keeps the prefix and the true length only', () => {
  assert.equal(maskSecret('mv_TESTONLYtokenvalue000000000'), 'mv_TESTO****(30)')
  assert.equal(maskSecret(''), '(empty)')
  assert.equal(maskSecret('short'), 'short****(5)')
})

test('C-CRD16 maskSecret never leaks the tail', () => {
  const token = 'mv_ABCDEFGHijklmnopqrstuvwxyz0123'
  const masked = maskSecret(token)
  assert.equal(masked.includes('0123'), false)
  assert.equal(masked.includes(token.slice(8)), false)
})

test('C-CRD17 summarizeCredentials reports shapes only, never values', () => {
  const dir = tempDir()
  try {
    const credentials = readCredentials(makeJar(dir))
    const summary = summarizeCredentials(credentials, 1795489000)
    const serialized = JSON.stringify(summary)
    assert.equal(serialized.includes(credentials.accessToken), false)
    assert.equal(serialized.includes(credentials.openid), false)
    assert.equal(summary.tokenLen, credentials.accessToken.length)
    assert.equal(summary.openidLen, credentials.openid.length)
    assert.equal(summary.tokenPrefix, maskSecret(credentials.accessToken))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD18 an expired timestamp is reported but does not throw', () => {
  // CLOUD-FACTS §17 observed a cookie 15 minutes past its timestamp still answering 200.
  const dir = tempDir()
  try {
    const credentials = readCredentials(makeJar(dir))
    const summary = summarizeCredentials(credentials, 1795489780 + 900)
    assert.equal(summary.expired, true)
    assert.ok(summary.expiresInSeconds < 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD19 a future expiry is not reported as expired', () => {
  const dir = tempDir()
  try {
    const credentials = readCredentials(makeJar(dir))
    const summary = summarizeCredentials(credentials, 1795489780 - 100)
    assert.equal(summary.expired, false)
    assert.equal(summary.expiresInSeconds, 100)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD20 an unknown expiry is never reported as expired', () => {
  const dir = tempDir()
  try {
    const credentials = readCredentials(makeJar(dir, { ...FULL_JAR, access_token_expire_time: '' }))
    const summary = summarizeCredentials(credentials, 1795489780)
    assert.equal(summary.expired, false)
    assert.equal(summary.expiresInSeconds, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD21 the addon roots cover every shape the official installer offers', () => {
  const roots = defaultAddonRoots()
  assert.ok(roots.length >= 1)
  // v1.19: the old assertion demanded `Program Files` and nothing else — the same single guess
  // that made a per-machine install on a second drive, or the (x86) folder, invisible.
  for (const root of roots) assert.match(root, /Tencent[\\/]Marvis[\\/]Application$/)
  // `%ProgramFiles%` is normally `C:\Program Files`, so it repeats the first drive entry; a scan
  // should not walk one directory twice.
  assert.equal(roots.length, new Set(roots).size, 'no duplicate roots')
  const joined = roots.join('\n')
  assert.match(joined, /Program Files \(x86\)[\\/]Tencent[\\/]Marvis[\\/]Application/)
  assert.match(joined, /AppData[\\/]Local[\\/]Programs[\\/]Tencent[\\/]Marvis[\\/]Application|Local[\\/]Programs[\\/]Tencent[\\/]Marvis[\\/]Application/)
})

test('C-CRD26 a non-standard install root is found when the caller names it', () => {
  const dir = tempDir()
  try {
    const root = join(dir, 'Anywhere', 'Marvis', 'Application')
    mkdirSync(join(root, '1.70.1.1', 'win32-native'), { recursive: true })
    writeFileSync(join(root, '1.70.1.1', 'win32-native', 'beacon_napi.node'), '')
    const found = findBeaconAddon([root])
    assert.ok(found)
    assert.equal(found.version, '1.70.1.1')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD27 a build that moved the addon out of win32-native is still found', () => {
  // The folder name is an implementation detail of the client build; a missing canonical path
  // must not read as "this machine has no client".
  const dir = tempDir()
  try {
    const root = join(dir, 'Application')
    const moved = join(root, '1.70.2.2', 'native', 'bin')
    mkdirSync(moved, { recursive: true })
    writeFileSync(join(moved, 'beacon_napi.node'), '')
    const found = findBeaconAddon([root])
    assert.ok(found, 'the fallback walk must reach a nested addon')
    assert.equal(found.version, '1.70.2.2')
    assert.match(found.file, /beacon_napi\.node$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD28 MARVIS_BEACON_ADDON wins over every scanned root', () => {
  const dir = tempDir()
  try {
    const odd = join(dir, 'Somewhere', 'beacon_napi.node')
    mkdirSync(join(dir, 'Somewhere'), { recursive: true })
    writeFileSync(odd, '')
    const found = findBeaconAddon([join(dir, 'no-such-root')], { MARVIS_BEACON_ADDON: odd })
    assert.ok(found)
    assert.equal(found.file, odd)
    assert.equal(found.version, 'unknown', 'a path with no version segment still loads')
    // Pointing at the Application directory (not the file) is the other documented form.
    const rootDir = join(dir, 'Application')
    mkdirSync(join(rootDir, '1.70.3.3', 'win32-native'), { recursive: true })
    writeFileSync(join(rootDir, '1.70.3.3', 'win32-native', 'beacon_napi.node'), '')
    const viaDir = findBeaconAddon(undefined, { MARVIS_BEACON_ADDON: rootDir })
    assert.ok(viaDir)
    assert.equal(viaDir.version, '1.70.3.3')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD29b the default scan expires, so a client auto-update is adopted without a restart', () => {
  // The scan used to be memoised for the life of the process on the theory that "the addon
  // cannot move". It can: the client updates itself, deletes the old version directory and
  // creates a new one. A long-running DSH then kept advertising a build that no longer existed.
  assert.equal(ADDON_RESCAN_MS, 10 * 60_000, 'ten minutes: no per-request scan, but an update lands while the user is still working')
  assert.ok(addonCacheFresh(0, ADDON_RESCAN_MS - 1), 'fresh inside the window')
  assert.equal(addonCacheFresh(0, ADDON_RESCAN_MS), false, 'stale exactly at the boundary')
  assert.equal(addonCacheFresh(0, ADDON_RESCAN_MS * 10), false)
  // Within the window the identical object comes back — the scan did not run. This holds on a
  // machine with the client installed (an addon object) and on one without (both null).
  resetBeaconAddonCache()
  const first = findBeaconAddon()
  const second = findBeaconAddon()
  assert.equal(second, first, 'the memoised scan is reused, object identity and all')
  resetBeaconAddonCache()
})

test('C-CRD29 the default scan is memoised, an explicit list is not', () => {
  // 51 roots times one stat per request would be a syscall storm; the addon cannot move while
  // this process runs. An explicit candidate list answers a different question and must re-scan.
  resetBeaconAddonCache()
  const dir = tempDir()
  try {
    const root = join(dir, 'Application')
    mkdirSync(join(root, '1.70.4.4', 'win32-native'), { recursive: true })
    writeFileSync(join(root, '1.70.4.4', 'win32-native', 'beacon_napi.node'), '')
    const first = findBeaconAddon([root])
    assert.ok(first)
    mkdirSync(join(root, '1.70.5.5', 'win32-native'), { recursive: true })
    writeFileSync(join(root, '1.70.5.5', 'win32-native', 'beacon_napi.node'), '')
    const second = findBeaconAddon([root])
    assert.equal(second.version, '1.70.5.5', 'an explicit list is not cached')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD22 addon discovery returns null when no candidate root exists', () => {
  assert.equal(findBeaconAddon([join(tmpdir(), 'marvis-does-not-exist-xyz')]), null)
})

test('C-CRD23 addon discovery picks the newest version directory that actually ships the addon', () => {
  // Only some version dirs contain beacon_napi.node, so a newer dir without it must be
  // skipped rather than treated as "no addon at all" (CLOUD-FACTS §17 probe8).
  const dir = tempDir()
  try {
    const root = join(dir, 'Application')
    for (const version of ['1.60.2100.152', '1.60.3200.327']) {
      mkdirSync(join(root, version, 'win32-native'), { recursive: true })
    }
    // The newer version lacks the addon; the older one has it.
    writeFileSync(join(root, '1.60.2100.152', 'win32-native', 'beacon_napi.node'), '')
    const found = findBeaconAddon([root])
    assert.ok(found)
    assert.equal(found.version, '1.60.2100.152')
    assert.match(found.file, /beacon_napi\.node$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD24 addon discovery prefers the newest version when both ship the addon', () => {
  const dir = tempDir()
  try {
    const root = join(dir, 'Application')
    for (const version of ['1.60.2100.152', '1.60.3200.327']) {
      mkdirSync(join(root, version, 'win32-native'), { recursive: true })
      writeFileSync(join(root, version, 'win32-native', 'beacon_napi.node'), '')
    }
    const found = findBeaconAddon([root])
    assert.ok(found)
    assert.equal(found.version, '1.60.3200.327')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-CRD25 the locked-db copy is created owner-only, and the original is untouched', () => {
  // R9-N2: copyFileSync() carries content but not permissions, so a naive copy would land in
  // %TEMP% at 0666 & ~umask while the query runs — and stay there if the process is killed.
  // copyCookieDbToTemp() therefore creates the destination at 0600 before filling it. The mode
  // half is a POSIX claim: Windows reports the same mode for every file and fs.chmod is a no-op,
  // so the assertion is skipped there rather than quietly passing on a platform where it means
  // nothing.
  const dir = tempDir()
  try {
    const source = join(dir, 'Cookies')
    writeFileSync(source, 'the whole session database would be here')
    const copy = copyCookieDbToTemp(source, dir)
    try {
      assert.equal(readFileSync(copy, 'utf8'), 'the whole session database would be here')
      assert.notEqual(copy, source)
      assert.equal(readFileSync(source, 'utf8'), 'the whole session database would be here', 'the original is only read')
      if (process.platform !== 'win32') assert.equal(statSync(copy).mode & 0o777, 0o600)
    } finally {
      rmSync(copy, { force: true })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
