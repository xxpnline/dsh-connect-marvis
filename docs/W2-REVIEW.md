# W2 独立验收报告（Reviewer 复跑）

W2-APPROVED

- 仓库：`H:/DeepSeek Harness/.study/marvis-v051`，分支 `v2-develop`
- **实际 HEAD（复跑时）**：`7c46e65777eead156ffd47ba5fd9704ae5c1dc4d`（本报告提交前的最终 HEAD；所有判据均在该 HEAD 上复跑）
- **gitClean**：`true`（`git status --porcelain` 输出为空；复跑前后均为空）
- 复跑时间：2026-11-23T15:52:07Z
- 证据目录 A：`H:/DeepSeek Harness/.plan-review/artifacts/v2`
- PATH shim：`export PATH="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim:$PATH"`
- 说明：全部 10 条判据由 Reviewer 独立跑命令取得真实输出，未复用 `docs/W2-REPORT.md` 中的任何数字；`W2-REPORT §5` 的 `HEAD_BEFORE_COMMIT` 未被当作 canonical evidence。

---

## 判据 1 — 前置状态（git / HEAD / MAP）

命令与真实输出：

```
$ pwd
/h/DeepSeek Harness/.study/marvis-v051
$ git status --porcelain
(空)
$ git rev-parse HEAD
7c46e65777eead156ffd47ba5fd9704ae5c1dc4d
$ git rev-parse --abbrev-ref HEAD
v2-develop
$ node -e "const m=require('./docs/MIGRATION-MAP.json');const c={};for(const e of m.entries)c[e.status]=(c[e.status]||0)+1;console.log('entries='+m.entries.length,'runtimeTotal='+(m.runtimeTotal??'n/a'),JSON.stringify(c))"
entries=31 runtimeTotal=31 {"ported":14,"pending":16,"deferred":1}
```

退出码：全部 0。

结论：**PASS** — git clean、HEAD 等于 `7c46e65`、MAP `ported=14/pending=16/deferred=1`。

## 判据 2 — 构建 `pnpm build:wave`

命令（真实执行，输出留存 `A/w2-review-build.log`）：

```
$ rm -rf .v2-out/w2
$ MARVIS_BUILD_OUT=.v2-out/w2 MARVIS_WAVE=w2 pnpm build:wave > A/w2-review-build.log 2>&1
exit 0
```

关键真实输出（grep 自日志）：

```
BUILD_OUT .v2-out/w2
STAGED_LEGACY 16
STAGED_PACKAGE_JSON H:\DeepSeek Harness\.study\marvis-v051\.v2-out\package.json
WAVE w2 ENTRIES 30
NODE_MODULES_OK 30/30
RUNTIME_TOTAL 31/31
ENTRIES_OK 3/3
PILOT_MODULES 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
SCANNED_NODE_FILES 30
```

（tsdown v0.22.2 编译 14 个 ported ESM 入口 + client CJS wrapper。）

退出码：0。

结论：**PASS** — 要求的 9 项关键标记全部出现。

## 判据 3 — 产物单副本形态

命令与真实输出：

```
$ find .v2-out/w2 -maxdepth 1 -type f -name '*.js' | wc -l
31
$ find .v2-out/w2 -mindepth 1 -maxdepth 1 -type d | wc -l
0
$ find .v2-out/w2 -name 'errors.js' -type f | wc -l
1
$ test -d .v2-out/w2/lib && echo present || echo absent
absent
$ test -f .v2-out/package.json && echo present || echo absent
present
```

`.v2-out/package.json`：`"type": "module"`，`"main": "./lib/index.js"`，脚本含 `build:wave`/`typecheck`/`test`。

退出码：0。

结论：**PASS** — 31 个 .js、0 子目录、`errors.js` 仅 1 份、无 `.v2-out/w2/lib/`、`.v2-out/package.json` 存在。

## 判据 4 — 全量测试 `pnpm test`

命令（输出留存 `A/w2-review-test.tap`）：

```
$ MARVIS_WAVE=w2 MARVIS_BUILD_OUT=.v2-out/w2 pnpm test > A/w2-review-test.tap 2>&1
exit 0
```

关键真实输出：

```
# tests 222
# pass 221
# fail 0
# skipped 1
# todo 0
# duration_ms 15182.9235
```

退出码：0。

结论：**PASS** — `# tests 222 / # pass 221 / # fail 0 / # skipped 1`。

## 判据 5 — targets 与自测负向对照

命令与真实输出：

```
$ node scripts/check-test-targets.mjs --wave w2
TARGETS wave=w2 migrated=14 legacy=17 total=31
exit 0

$ node scripts/check-test-targets.mjs --self-test
NEGATIVE_CONTROL_FAIL_OK expected=1 got=1
exit 0
```

结论：**PASS**（两条命令退出码均 0，输出逐字匹配判据）。

## 判据 6 — typecheck

命令与真实输出：

```
$ pnpm typecheck
> dsh-connect-marvis@0.6.0 typecheck H:\DeepSeek Harness\.study\marvis-v051
> tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.client.json --noEmit
exit 0
```

结论：**PASS** — node 与 client 两个 tsconfig 均通过。

## 判据 7 — lib 只读（sha256）

命令与真实输出：

```
$ sha256sum -c A/lib-before-b0.sha256 > A/w2-review-libcheck.out 2>&1
exit 0
$ grep -c ': OK$' A/w2-review-libcheck.out
31
```

输出末三行：

```
lib/models.js: OK
lib/index.js: OK
lib/identity.js: OK
```

结论：**PASS** — 31 行全部 `: OK`，0 失败，迁移期 `lib/*.js` 字节未变。

## 判据 8 — 单副本类身份（instanceof）

`A/check-instanceof-b0.mjs` 写死 `.v2-out/b0`，复制并按判据改读 w2 产物（`sed 's#\.v2-out/b0#.v2-out/w2#'`，临时脚本 `A/w2-review-instanceof.mjs`，验后已删除，仓库工作区无残留）。

命令与真实输出：

```
$ node A/w2-review-instanceof.mjs
SAME_CTOR true
ERR_INSTANCEOF true
CODES_AUTH MARVIS_AUTH
ERR_INSTANCEOF_OK
exit 0
```

结论：**PASS** — 单份 `errors.js` 被 import 为同一模块实例，`instanceof` 成立。

## 判据 9 — 零禁用模式

命令与真实输出：

```
$ grep -nE '\bany\b|as any|@ts-ignore|@ts-expect-error' \
    src/state-store.ts src/cdp.ts src/web-routes-util.ts src/pool.ts \
    src/activity.ts src/stream-map.ts src/identity.ts src/gateway.ts
(无输出)
exit 1   # grep 无匹配：0 命中
```

8 个新文件行数：state-store 283、cdp 217、web-routes-util 193、pool 199、activity 165、stream-map 234、identity 192、gateway 235，共 1718 行。

结论：**PASS** — 0 命中。

## 判据 10 — 运行时等价（TypeScript API transpile 对拍）

方法：用 TypeScript API（`typescript@5.9.3`，`ts.transpileModule`，`target=ES2022/module=ESNext/verbatimModuleSyntax=true`）把 8 个 `src/*.ts` 及其依赖 `errors.ts`/`protocol.ts` 转译到 A/ 下临时目录（`A/w2-review-transpile-*`，含 `package.json type=module`），分别与对应 `lib/*.js` 原版以动态 import 载入，对归一化值做 `assert.deepStrictEqual`。对拍脚本 `A/w2-review-equivalence.mjs`，输出留存 `A/w2-review-equivalence.out`，临时目录在 `finally` 中删除（运行后确认无残留、仓库工作区无临时文件）。

命令与真实输出：

```
$ node A/w2-review-equivalence.mjs
{
  "checks": 87,
  "fails": 0,
  "sampleFails": []
}
exit 0
$ ls -d A/w2-review-transpile-* 2>/dev/null || echo "(none)"
(none)
```

覆盖点（87 项断言全部 deep-equal，含判据明确要求的样本）：

- **state-store**：原子写顺序（`open wx/0600 → write → fsync → close → rename → chmod`）、`STATE_CORRUPT`（读坏 JSON 抛 `MARVIS_STATE_CORRUPT`）、缺失文件回退克隆、`withStateLock` 锁超时（`MARVIS_STATE_LOCK_TIMEOUT`，递增时钟避免死循环）。
- **gateway**：`close 1005 → MARVIS_AUTH`、`close 1006 → MARVIS_TRANSPORT`（连接未 open 与 pending ack 两条路径）、`checkHealth` 401→AUTH / 200→body。
- **stream-map**：U34（26481−2368=24113）、U39（10−4=6）、`RUN_ERROR` 抛错并停止、`EMPTY_RESPONSE`、`TEXT_MESSAGE_END` 不关闭文本流。
- **pool**：`switchableOn` 对 `AUTH/QUOTA/RATE_LIMITED/COOLDOWN/GATEWAY_ERROR/502/MARVIS_502/OTHER`（默认策略与 `autoSwitch:false`）均一致——**`502` 不可切**；`normalizePolicy` 钳制、`POLICY_SCHEMA`。
- **web-routes-util**：`parseDays` 严格拒绝 `0x10`、`1e2`、`" 3 "`、`0`、`abc`、`91`，接受 `7/30/1/90`，缺省回退；`failure` 形状（非枚举 `toString`）、`safeMessage`、`isLoopback`。
- **identity**：`maskValue`、`parseCookie`、`loginTypeName`、`decodeNickname`、`summarizeIdentity`、`tokenTtlSec`。
- **cdp**：`pickPageTarget` + `evaluate`（注入 `globalThis.WebSocket`，返回值与异常两路）。
- **activity**：`scrubText`、`DENIED_KEYS`、`appendActivity`/`readActivity` 对敏感键的过滤。

结论：**PASS** — 87/87 deep-equal，0 失败。

---

## 汇总

| # | 判据 | 结论 | 退出码 |
|---|------|------|--------|
| 1 | 前置 git/HEAD/MAP | PASS | 0 |
| 2 | 构建 `build:wave` | PASS | 0 |
| 3 | 产物单副本形态 | PASS | 0 |
| 4 | 全量测试（221/222） | PASS | 0 |
| 5 | targets + 自测负控 | PASS | 0/0 |
| 6 | typecheck | PASS | 0 |
| 7 | lib sha256 只读 | PASS | 0 |
| 8 | 单副本 instanceof | PASS | 0 |
| 9 | 零禁用模式 | PASS | 1（grep 无匹配） |
| 10 | 运行时等价对拍 87/87 | PASS | 0 |

10/10 通过，无硬失败，无 R 项。Reviewer 独立签字同意 W2 验收。

W2_REVIEW_DONE
