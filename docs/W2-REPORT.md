# W2 集成报告（8 个 L1/L2 模块 TS 迁移）

> 状态：`W2_READY`，待 C 独立验收。分支 `v2-develop`。三席产出于 HEAD `1ff18de` 之后落地，由 lead 统一集成提交。

## 1. 范围与分工（8 文件，1718 行）

| 席位 | 文件 | 行数 | 导出 | 自检对拍 |
|---|---|---|---|---|
| w2a-foundation | `src/state-store.ts` | 283 | 6 | STATE_STORE 17/17 |
| w2a-foundation | `src/cdp.ts` | 217 | 4 | CDP 12/12 |
| w2a-foundation | `src/web-routes-util.ts` | 193 | 12 | WEB_UTIL 43/43 |
| w2b-pool | `src/pool.ts` | 199 | 9 | POOL 9/9（P01–P09） |
| w2b-pool | `src/activity.ts` | 165 | 8 | ACTIVITY 9/9（A01–A09） |
| w2b-pool | `src/stream-map.ts` | 234 | 1 | STREAM_MAP 8/8（U34–U41） |
| w2c-identity-gateway | `src/identity.ts` | 192 | 8 | IDENTITY 7/7（26 取样点） |
| w2c-identity-gateway | `src/gateway.ts` | 235 | 2 | GATEWAY 4/4（U66–U69） |

席位自检合计：A 72/72、B 26/26、C 11 组 + readIdentity/requireIdentity 8 组逐字一致。

## 2. 关键不变量（冻结语义，逐字迁移）

- **state-store**：原子写顺序 `open(wx,0600)→write→fsync→close→rename→chmod`；EEXIST 陈旧锁回收；`STATE_CORRUPT` 抛错不重置文件；Windows `modeBestEffort=true`（按 AMENDMENT-1，未编造 mode=666）。
- **cdp**：全局 `fetch`/`WebSocket`（项目 tsconfig ES2024+types:node 下可用，lead 实测探针 exit 0，未加 DOM lib）；`pickPageTarget` 优选/回退；`evaluate` 伪造 WS 全分支。
- **web-routes-util**：`failure()` 非枚举 toString/valueOf 保 String/JSON 形状；`parseDays` 严格 `/^\d+$/`（拒 `0x10`/`1e2`/`' 3 '`）；`safeMessage` UUID+token/openid 脱敏截 200；`isLoopback` 11 组边界。
- **pool**：扁平路径 `src/pool.ts`（W2-PATH-ADJUDICATION lead 签字）；`switchableOn` 仅 AUTH/QUOTA/RATE_LIMITED/COOLDOWN 且尊重 autoSwitch，502/GATEWAY_ERROR 不可切换；8 字段 clamp；`describeCandidates` 无 token。
- **activity**：DENIED_KEYS + allow-list；trim 在 close 文件之后（Windows rename/truncate）；torn line 容忍；limit 1..200。
- **stream-map**：snake_case→camelCase，`inputTokens=26481−2368=24113`、`10−4=6` 减法保住（v0.2 记账 bug 教训）；`TEXT_MESSAGE_END` 不关闭文本；`RUN_ERROR` 抛 `CODES.RUN_ERROR` 后停；空文本 `EMPTY_RESPONSE`。
- **identity**：`loginType` 联合不放宽；readIdentity/requireIdentity 4 模式×2 逐字一致。
- **gateway**：`webSocketImpl` 构造子注入 + 结构接口 `WebSocketLike`（`globalThis.WebSocket as WebSocketCtor` 仅别名非 any）；close `1005=AUTH`、其余含 `1006=TRANSPORT` 冻结。

## 3. 跨席冲突修复（lead 巡检）

- B 席 `pool.ts:29`/`activity.ts:22` 原从 `state-store.js` import 不存在的 `PolicyOptions`（lib 原生只 6 导出，A 席正确拒绝新增）→ B 席改各文件本地 options 接口（只含 home/env）。
- B 席 `stream-map.ts:158` `token_usage` 类型错误 → 用 `tokenUsageOf()` 守卫收窄修复。

## 4. lead 集成实测（全绿）

- MAP：ported 6→14 / pending 27→16 / deferred 1。
- `MARVIS_BUILD_OUT=.v2-out/w2 MARVIS_WAVE=w2 pnpm build:wave` exit 0：
  `STAGED_LEGACY 16` / `WAVE w2 ENTRIES 30` / `NODE_MODULES_OK 30/30` / `RUNTIME_TOTAL 31/31` / `ENTRIES_OK 3/3` / `PILOT_MODULES 3/3` / `CLIENT_WRAPPER_OK` / `NO_STATIC_HOST_IMPORTS`。
- 产物：`JS=31 SUBDIRS=0 ERRORS_JS=1`（单副本，无 lib 子目录）。
- `pnpm test`：**222 tests / 221 pass / 0 fail / 1 skipped**，exit 0。
- `check-test-targets --wave w2`：`TARGETS wave=w2 migrated=14 legacy=17 total=31`，exit 0。
- `pnpm typecheck`：exit 0（node + client 全过）。
- 负向对照：`check-test-targets --self-test` → `NEGATIVE_CONTROL_FAIL_OK expected=1 got=1`，exit 0。
- lib 字节：`sha256sum -c lib-before-b0.sha256` 全 OK（迁移期 lib 只读）。
- 单副本类身份：`SAME_CTOR true / ERR_INSTANCEOF true / ERR_INSTANCEOF_OK`。

## 5. 证据与边界

- 过程证据：`$A/w2-evidence.txt`（21 行，`HEAD_BEFORE_COMMIT` 为提交前哈希，**不作最终 HEAD 的 canonical evidence**；C 需在最终提交上重跑并写明 gitClean）。
- 未验证项：cdp 无独立仓库测试（仅 transpile 对拍）；identity 无直接测试（注入探针）；web-routes-util 仅 HTTP 间接覆盖——均沿用 w2-prep 已标注的真实边界，不冒充端到端。
- 零 `any` / `as any` / `@ts-ignore` / `@ts-expect-error`：8 文件 grep 0 命中。

W2_READY
