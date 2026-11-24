/**
 * C-BCN01..C-BCN20: uskey ticket minting.
 *
 * The real addon is a native module, so these tests point `loadBeaconAddon` at a small JS
 * stand-in with the same three methods. That keeps the assertions on our own logic — bus-info
 * field order, login-type mapping, init caching, and every failure becoming CLOUD_UNAVAILABLE
 * with an actionable detail — without needing the Marvis install.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  BEACON_APP_KEY,
  beaconLoginType,
  buildBusInfo,
  loadBeaconAddon,
  mintTicket,
  newTicketContext,
  resetBeaconState,
} from '../.v2-test/targets/cloud-beacon.js'
import { CODES } from '../.v2-test/targets/errors.js'

const credentials = {
  accessToken: 'mv_test_token_0000000000000001',
  openid: 'oTESTONLYopenidvalue0000000000',
  guid: '0000000000000000000000000000TEST',
  qimei36: '0000000000000000000000000000TEST',
  loginType: 'WX',
  refreshToken: '',
  expiresAt: 0,
  nickname: 'tester',
  source: 'direct',
  cookieDb: 'C:/fake/Cookies',
}

/** Write a JS stand-in for the native addon and return its descriptor. */
function fakeAddon(dir, { uskey = 'u'.repeat(504), failInit = false, failUskey = false, omit = null } = {}) {
  const file = join(dir, `addon-${Math.random().toString(16).slice(2)}.js`)
  const source = `
    let inits = 0
    const params = []
    module.exports = {
      init(key, version) { ${failInit ? "throw new Error('init exploded')" : 'inits += 1'}; },
      setCommonParams(p) { params.push(p); },
      getUskey(business, busInfo) { ${failUskey ? "throw new Error('uskey exploded')" : `return ${JSON.stringify(uskey)}`}; },
      __stats() { return { inits, params, business: 'marvis' }; },
    }
  `
  let body = source
  if (omit) {
    // Replace the named method with a non-function so the shape check can fail.
    body = body.replace(new RegExp(`${omit}\\s*\\([^)]*\\)\\s*\\{[^}]*\\}`), `${omit}: null`)
  }
  writeFileSync(file, body)
  return { file, version: '1.60.3200.327', nativeDir: dir }
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'marvis-bcn-'))
  try {
    return fn(dir)
  } finally {
    resetBeaconState()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('C-BCN01 the beacon app key is the one the client hard-codes', () => {
  assert.equal(BEACON_APP_KEY, '0WIN06Y06DKV1IUQ')
})

test('C-BCN02 login type maps WX to 2 and QC to 1', () => {
  assert.equal(beaconLoginType('WX'), '2')
  assert.equal(beaconLoginType('QC'), '1')
  // The addon's own numeric spelling is accepted too.
  assert.equal(beaconLoginType('1'), '1')
})

test('C-BCN03 an unknown login type falls back to WeChat', () => {
  assert.equal(beaconLoginType(''), '2')
  assert.equal(beaconLoginType('something-else'), '2')
})

test('C-BCN04 the ticket context generates a conversation id, response id and UUID nonce', () => {
  const ticket = newTicketContext('main-auto')
  assert.match(ticket.conversationId, /^conv_[0-9a-f]{32}$/)
  assert.match(ticket.responseId, /^resp_[0-9a-f]{32}$/)
  assert.match(ticket.nonce, /^[0-9a-f-]{36}$/)
  assert.equal(ticket.model, 'main-auto')
})

test('C-BCN05 ticket ids are fresh on every call', () => {
  const a = newTicketContext('main-auto')
  const b = newTicketContext('main-auto')
  assert.notEqual(a.conversationId, b.conversationId)
  assert.notEqual(a.responseId, b.responseId)
  assert.notEqual(a.nonce, b.nonce)
})

test('C-BCN06 the bus info field order is exactly the measured one', () => {
  // The SDK signs the raw string, so order is part of the contract.
  const ticket = {
    conversationId: 'conv_abc',
    responseId: 'resp_def',
    nonce: 'nonce-ghi',
    model: 'main-auto',
  }
  assert.equal(
    buildBusInfo(credentials, ticket),
    `marvisAgentTag=main&marvisConversationID=conv_abc&marvisResponseID=resp_def&marvisScene=agent_chat&model=main-auto&nonce=nonce-ghi&originOpenID=${credentials.openid}`,
  )
})

test('C-BCN07 the bus info carries the model it was built for', () => {
  const busInfo = buildBusInfo(credentials, newTicketContext('hy3'))
  assert.match(busInfo, /&model=hy3&/)
})

test('C-BCN08 loading without a discovered addon is CLOUD_UNAVAILABLE with repair advice', () => {
  assert.throws(
    () => loadBeaconAddon(null),
    (err) => {
      assert.equal(err.code, CODES.CLOUD_UNAVAILABLE)
      assert.match(String(err.detail), /beacon_napi\.node not found/)
      return true
    },
  )
})

test('C-BCN09 loading a file that cannot be required is CLOUD_UNAVAILABLE', () => {
  withTempDir((dir) => {
    const file = join(dir, 'broken.js')
    writeFileSync(file, 'throw new Error("nope")')
    assert.throws(
      () => loadBeaconAddon({ file, version: '1.0.0.0', nativeDir: dir }),
      (err) => {
        assert.equal(err.code, CODES.CLOUD_UNAVAILABLE)
        assert.match(String(err.detail), /failed to load/)
        return true
      },
    )
  })
})

test('C-BCN10 an addon missing a required method is CLOUD_UNAVAILABLE naming it', () => {
  withTempDir((dir) => {
    const addon = fakeAddon(dir, { omit: 'getUskey' })
    assert.throws(
      () => loadBeaconAddon(addon),
      (err) => {
        assert.equal(err.code, CODES.CLOUD_UNAVAILABLE)
        assert.match(String(err.detail), /missing getUskey/)
        return true
      },
    )
  })
})

test('C-BCN11 minting returns the uskey, the addon version and the ticket', () => {
  withTempDir((dir) => {
    const ticket = mintTicket(credentials, 'main-auto', fakeAddon(dir))
    assert.equal(ticket.uskey.length, 504)
    assert.equal(ticket.addonVersion, '1.60.3200.327')
    assert.match(ticket.ticket.conversationId, /^conv_/)
  })
})

test('C-BCN12 minting calls init once and reuses it across requests', () => {
  withTempDir((dir) => {
    const addon = fakeAddon(dir)
    mintTicket(credentials, 'main-auto', addon)
    mintTicket(credentials, 'main-auto', addon)
    mintTicket(credentials, 'hy3', addon)
    const api = loadBeaconAddon(addon).api
    assert.equal(api.__stats().inits, 1)
  })
})

test('C-BCN13 changing the account re-initializes the addon', () => {
  withTempDir((dir) => {
    const addon = fakeAddon(dir)
    mintTicket(credentials, 'main-auto', addon)
    mintTicket({ ...credentials, guid: 'a-different-guid' }, 'main-auto', addon)
    assert.equal(loadBeaconAddon(addon).api.__stats().inits, 2)
  })
})

test('C-BCN14 changing only the model does not re-initialize', () => {
  withTempDir((dir) => {
    const addon = fakeAddon(dir)
    mintTicket(credentials, 'main-auto', addon)
    mintTicket(credentials, 'hy3', addon)
    assert.equal(loadBeaconAddon(addon).api.__stats().inits, 1)
  })
})

test('C-BCN15 the common params carry guid, openid and the numeric login type', () => {
  withTempDir((dir) => {
    const addon = fakeAddon(dir)
    mintTicket(credentials, 'main-auto', addon)
    const params = loadBeaconAddon(addon).api.__stats().params
    assert.deepEqual(params[0], {
      guid: credentials.guid,
      login_openid: credentials.openid,
      login_type: '2',
    })
  })
})

test('C-BCN16 a throwing init becomes CLOUD_UNAVAILABLE', () => {
  withTempDir((dir) => {
    assert.throws(
      () => mintTicket(credentials, 'main-auto', fakeAddon(dir, { failInit: true })),
      (err) => {
        assert.equal(err.code, CODES.CLOUD_UNAVAILABLE)
        assert.match(String(err.detail), /beacon init failed/)
        return true
      },
    )
  })
})

test('C-BCN17 a throwing getUskey becomes CLOUD_UNAVAILABLE', () => {
  withTempDir((dir) => {
    assert.throws(
      () => mintTicket(credentials, 'main-auto', fakeAddon(dir, { failUskey: true })),
      (err) => {
        assert.equal(err.code, CODES.CLOUD_UNAVAILABLE)
        assert.match(String(err.detail), /uskey minting failed/)
        return true
      },
    )
  })
})

test('C-BCN18 a short uskey is rejected rather than sent', () => {
  // A forged/short ticket is rejected by the endpoint with 403/4100404, so catch it here.
  withTempDir((dir) => {
    assert.throws(
      () => mintTicket(credentials, 'main-auto', fakeAddon(dir, { uskey: 'short' })),
      (err) => {
        assert.equal(err.code, CODES.CLOUD_UNAVAILABLE)
        assert.match(String(err.detail), /5 bytes/)
        return true
      },
    )
  })
})

test('C-BCN19 resetBeaconState forces the next mint to re-initialize', () => {
  withTempDir((dir) => {
    const addon = fakeAddon(dir)
    mintTicket(credentials, 'main-auto', addon)
    resetBeaconState()
    mintTicket(credentials, 'main-auto', addon)
    // The stand-in module instance is cached by require, so the counter keeps climbing.
    assert.equal(loadBeaconAddon(addon).api.__stats().inits, 2)
  })
})

test('C-BCN20 a non-string uskey is rejected', () => {
  withTempDir((dir) => {
    const addon = fakeAddon(dir)
    // Patch the module to return a number instead of a string.
    writeFileSync(addon.file, 'module.exports = { init(){}, setCommonParams(){}, getUskey(){ return 12345; } }')
    assert.throws(
      () => mintTicket(credentials, 'main-auto', addon),
      (err) => {
        assert.equal(err.code, CODES.CLOUD_UNAVAILABLE)
        assert.match(String(err.detail), /number/)
        return true
      },
    )
  })
})

// ---- ticket length band (Gate0 R2 R8: the 256/4096 bounds had no test) ------

test('C-BCN21 the accepted length band is 256..4096 inclusive', () => {
  // The real ticket is 504 under plain node and 524 under the DSH runtime, so the guard
  // must be a band. Both bounds and both measured sizes are pinned here so a future
  // "tighten it to one number" edit fails loudly (Gate0 R2 R8).
  withTempDir((dir) => {
    for (const size of [256, 504, 524, 4096]) {
      const ticket = mintTicket(credentials, 'main-auto', fakeAddon(dir, { uskey: 'u'.repeat(size) }))
      assert.equal(ticket.uskey.length, size)
      resetBeaconState()
    }
  })
})

test('C-BCN22 one byte under the band and one over are both rejected', () => {
  withTempDir((dir) => {
    assert.throws(
      () => mintTicket(credentials, 'main-auto', fakeAddon(dir, { uskey: 'u'.repeat(255) })),
      (err) => err.code === CODES.CLOUD_UNAVAILABLE && /255 bytes/.test(String(err.detail)),
    )
    resetBeaconState()
    assert.throws(
      () => mintTicket(credentials, 'main-auto', fakeAddon(dir, { uskey: 'u'.repeat(4097) })),
      (err) => err.code === CODES.CLOUD_UNAVAILABLE && /4097 bytes/.test(String(err.detail)),
    )
  })
})
