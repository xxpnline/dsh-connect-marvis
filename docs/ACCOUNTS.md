# Accounts (multi-account rotation)

`dsh-connect-marvis` can keep more than one local Marvis gateway credential and rotate between
them when a login stops working. Accounts are **local endpoints only** (`127.0.0.1` / `localhost`);
the plugin never proxies a token off-box.

本文件的"账号"指 **gateway** 凭据。v0.7 起的 `marvis-cloud` provider 是另一条路径：它只读
客户端 cookie 库（`DatabaseSync{readOnly:true}`；被独占锁挡住时复制到临时目录、读完即删），
从中取 accessToken/openid/guid 去直连上游。两条路径互不 fallback，见
`docs/CAPABILITIES-v0.7.md`。

## Where the data lives

`<DSH_HOME>/marvis/accounts.json` (or `$MARVIS_STATE_DIR/accounts.json`), written through the
same atomic path as the limiter state (`tmp` + `fsync` + `rename`, cross-process lock).

Permission wording (AMENDMENT-1): the code requests mode `0600`, but on Windows POSIX mode
cannot be enforced or proven. `writeState()` returns `modeBestEffort: true` for that reason, but
the store file itself carries no permission metadata and the scanner reports
`modeBestEffort=absent` for it. If a report shows `ACCOUNT_STORE_MODE_OK=1`, that only means the
platform exemption applies; it is **not** proof of an ACL or of the write path. The write-path
guarantee comes from code review, not from a machine-checked permission bit. Do not describe this
file as "restricted to 0600" or "ACL-isolated" on Windows.

```json
{
  "version": 1,
  "updatedAt": "2026-11-23T03:28:37.348Z",
  "activeId": "acc_f0c2d00c7e5e",
  "accounts": [
    {
      "id": "acc_f0c2d00c7e5e",
      "label": "a1",
      "host": "127.0.0.1",
      "port": 10123,
      "token": "<36-char gateway token>",
      "tokenSource": "manual",
      "createdAt": "2026-11-23T03:28:37.348Z",
      "lastOkAt": null,
      "lastError": null,
      "wallet": null,
      "benchedUntil": 0
    }
  ]
}
```

The token is the only secret. `accounts list`, `--json` output, and `lastError.message` are
always masked (`mock-tok****(24)`, `fb18396d****(36)`); `markError` never touches `lastOkAt`.

## CLI

```bash
dsh-connect-marvis accounts list [--json]
dsh-connect-marvis accounts add --label a1 --host 127.0.0.1 --port 10123 --token-stdin
dsh-connect-marvis accounts use a1
dsh-connect-marvis accounts test [a1] [--json]
dsh-connect-marvis accounts refresh [a1] [--json]
dsh-connect-marvis accounts remove a1 [--force]
```

- `add` accepts the token **only on stdin** (`--token-stdin`); `--token` is rejected so it cannot
  leak into shell history or process listings. `host` must be `127.0.0.1` or `localhost`.
- `list` masks every token; `--json` returns `{ok, action, activeId, accounts}`.
- `test` runs `GET /health` then `token.wallet`; success prints `ACCOUNTS_TEST_OK <label>` and
  records `lastOkAt` + the wallet snapshot. A failure prints `ACCOUNTS_TEST_FAIL <label> <code>`
  and records only `lastError` (a fake token against the real gateway is a 401 — that is a
  correct failure, not a successful test).
- `refresh` re-reads the wallet (`force: true`) and records it.
- `remove` refuses the active account unless `--force`; forcing it clears `activeId`.

Exit codes (`PLAN-v0.2` §2.6): `0` ok, `1` runtime/auth/unreachable, `2` usage,
`3` rate-limited/cooldown, `4` budget, `5` no usable account, `6` state lock/corruption.

## Rotation policy

Credentials resolve in this order: **active account → config token → `MARVIS_GATEWAY_TOKEN` →
`~/.dsh/marvis-token.json` → CDP 9222**. An empty account store is therefore a valid v0.1 setup.

When a turn fails while talking to an account:

| failure | rotate? | why |
| --- | --- | --- |
| `MARVIS_AUTH` (401/403, 1005) | **once**, before any frame is consumed | a broken login is an account problem; the bad account is benched for 30 min and marked with `lastError` |
| `MARVIS_QUOTA` | no (default) | the daily allowance belongs to the user, not to the login |
| `MARVIS_RATE_LIMITED` | no (configurable) | `failoverOnRateLimit` defaults to `true` (`src/config.ts:96`) and `normalizeConfig` keeps whatever the operator set (`:175` is `raw.failoverOnRateLimit !== false`); switching away from a rate-limited account therefore happens by default, and `false` turns it off |

The rotating decision happens in `lib/adapter.js` (`failoverAuth`) and is limited to the
pre-flight (health/quota) stage: once text or reasoning deltas reached DSH, the turn is never
re-run on another account.

## Tests

`lib/accounts.test.mjs` covers A01–A08 from `PLAN-v0.2` §4.1:

- A01 validation (label/host/port/token) leaves the store untouched on rejection
- A02 masking, A03 `use` by id and label, A04 forced removal of the active account
- A05 failed probe writes `lastError` but not `lastOkAt`
- A06 AUTH rotates exactly once, benches 30 min, answers
- A07 QUOTA does not rotate, A08 RATE_LIMITED never rotates

```bash
node --test --test-reporter=tap lib/accounts.test.mjs
# # tests 8 / # pass 8 / # fail 0
```

## Following the machine's own login (`identity`)

The plugin does not need a pasted token to know **who** is logged in: it reads Marvis' own
renderer cookie over CDP (same channel it already uses to fetch the gateway token) and summarises
it. The raw values never leave memory.

```bash
node lib/bin.js identity        # 账号 / 登录方式 / openid 掩码 / token 到期
node lib/bin.js whoami --json   # same command, JSON: {ok,available,reason,identity}
```

Fields: `loginType` (`qq` | `wechat` | `unknown`), `nickname`, `openidMasked` (first 4 chars +
length, e.g. `oAN1****(28)`), `guidMasked`, `hasAvatar`, `tokenExpiresAt`,
`tokenExpiresInSec`, `tokenExpired`, `scope`, `platformType`, `systemVersion`. The same object is
returned under `account` by `GET /marvis/summary` and shown as the first card of the console.

**Account-switch detection.** After a successful discovery the plugin stores
`<DSH_HOME>/marvis-identity.json` with `{fingerprint, nickname, loginType, seenAt}`, where
`fingerprint = sha256(openid).slice(0,16)`. On the next start, a *cached* token is used only after
comparing the live fingerprint:

| situation | behaviour |
| --- | --- |
| same account | keep using the cached token, no extra CDP discovery |
| different account | re-read the gateway token from CDP and rewrite the cache |
| Marvis not running (CDP unreachable) | keep the cached token; the plugin must not die because the app is closed |

Note: `/marvis_client/marvis_check_login` and `marvis_refresh_token` are **not usable** — both
return `-109 missing required param` for every body/query/header shape tried (details in the audit
bundle). Identity therefore comes from the renderer cookie only; there is no server-side
"is this token still valid" call we can trust, which is why expiry is derived from
`access_token_expire_time`.
