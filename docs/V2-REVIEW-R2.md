V2-APPROVED

# V2-REWORK 2 修复轮独立复验 · 改签报告（审核端 C）

- 复验基准 HEAD：`b03b1207ca8a17bccd110dfcbb0d4932c8865af7`（父 `defafaa`，祖父 `db1b320`）。
- 分支 `v2-develop`；`git status --porcelain` 空；`node lib/bin.js version` → `dsh-connect-marvis 0.6.0`。
- 判据来源：`H:/DeepSeek Harness/PLAN-MARVIS-V2.md` §6.1/§6.2/§6.3（:212–230）、G1–G7（:47–53）、V5 行（:160）、证据文化行（:20）。
- 门槛：折算百分制总分 ≥85 且无单维 <80；80–84 单维必须附整改项并经 C 签核；总分 <85 直接 REWORK；3 轮打回出阻塞报告。
- 本轮范围：按首轮 `docs/V2-REVIEW.md`（V2-REWORK 2）同一口径，独立复跑 R1、R2 并改签。**所有数字均为 C 亲手实测，未复用 lead 数字。**
- 证据目录：`H:/DeepSeek Harness/.plan-review/artifacts/v2/v2-final-review-evidence-r2/`（`R1-line-ratio.txt`、`R2-G3.txt`、`R2-G5.txt`、`g5-negctl/fixture.txt`）。

---

## 一、门槛计算

| 维度 | 权重(满分) | 本轮原始分 | 折算百分制 | 证据等级 | 主要依据（本轮实测） |
| --- | --- | --- | --- | --- | --- |
| 功能覆盖 | 25 | 23 | 92 | A（G3 转 A） | G1–G7 全落地；G3 三项由挂起转真验证；图片上游无视觉属已披露限制 |
| 真实可用 | 20 | 18 | 90 | A | 1236/1235/0/1 全量、CDP+REST 真验证、构建/发布门禁真机取证 |
| 健壮性 | 15 | 14 | 93 | A | 单副本 instanceof、四道防假绿闸、失败注入仿真；429/402/502 真机故障未制造 |
| 安全合规 | 10 | 10 | 100 | A | 泄漏扫描产品树 HITS=0 + 负控有牙；AK 改注入无明文；Windows 权限 best-effort |
| 性能 | 10 | 9 | 90 | A/C | 单场景 <30s、headless <120s、poll 增量；未做大规模压测 |
| 可维护性 | 10 | 9 | 90 | A | 30 node 模块 + client 19 文件全 TS；accounts.tsx 超 2 行已报备 |
| 可复现 | 10 | 10 | 100 | A | 行数比达标、构建幂等、release-check 8/8、v0.5.1 tag 与回退命令在（desktop 基线漂移见观察项 O1） |

- **合计 93/100**（23+18+14+10+9+9+10）；折算百分制最低维 = 90，**无单维 <80**。
- 结论：满足 PLAN §6.3 放行门槛（总分 ≥85、无单维 <80），且达到 lead 约定的"预计 ≥92 可签"口径（93 ≥ 92）→ **改签 V2-APPROVED**。

---

## 二、R1 复验裁定（G6/V5 硬门槛：测试:源码行数比 ≥1:1）

判据出处：PLAN :20 原文口径为**行数**（`find tests -name '*.ts*' -exec cat {} + | wc -l`），V5 行（:160）要求 `测试:源码 ≥1:1`。

**命令与实测输出（证据 `R1-line-ratio.txt`）：**

```
$ find tests -name '*.mjs' -exec cat {} + | wc -l      → 12327
$ find src  -name '*.ts*'  -exec cat {} + | wc -l      → 11577
$ 12327 / 11577                                        = 1.06478  ≥ 1.0
$ node --test --test-reporter=tap tests/*.test.mjs
  1..1236 / # pass 1235 / # fail 0 / # skipped 1 (T03 ground-truth not present) / # todo 0 / exit 0
```

**断言质量核验（防灌水）：** 新增 `v2-core-*.test.mjs` 26 个 + `v2-routes-*.test.mjs` 3 个 = 29 文件。启发式扫描：29 文件 / 1047 个 `test()` / 2122 个 `assert.*` / 2.03 asserts-per-test / **0** 空断言文件 / **0** 重复标题。精读抽样 5 个文件：`tests/v2-core-pool.test.mjs`（O100–O119 桥接 `.v2-test/targets/pool.js` 的 `normalizePolicy`/`switchableOn`/`benchMsFor`，含 tmpdir 落盘往返）、`tests/v2-routes-security.test.mjs`（S01–S03 failure envelope 不可枚举 code / safeMessage 截断 / loopback 三路校验）、`tests/v2-core-portable-deep.test.mjs`（M500–M518 models 真模块行为）、`tests/v2-core-usage.test.mjs`（U100–U110 dayKey/usagePath 落盘往返）、`tests/v2-routes-order.test.mjs`（O03–O08 18 路由顺序 + loopback 优先于 method）。

**裁定：R1 达标（A）。** 行数比 1.06478 ≥ 1.0，净增真实行为断言非灌水，全量 1236 测试全绿（skip 为原有 T03）。上轮 0.419 的硬门槛已闭环。

---

## 三、R2 复验裁定

### 3.1 R2-G3 三项真验证（证据 `R2-G3.txt`）

判据出处：PLAN G3（:49）"REST `marvis_list_custom_llm_provider` 真验证或明确放弃；目录与倍率随刷新即刻落盘，不进草稿；图片输入 E2E 真验证或明确降级；能力表可刷新"；V4 行（:159）要求命令+输出+证据三件齐。CDP 9222 本次可用（`curl .../json/version` → Chrome/152、Marvis/1.60.3200.327；`/json/list` → page `https://marvis-client.yyb.qq.com/`）。证据目录 `$A/v4-g3/`（README.md + `rest-catalog.mjs/.out`、`image-e2e.mjs/.out`、`catalog-persist.mjs/.out`），`docs/CAPABILITIES.md` 为索引。

| 项 | 复跑命令 | C 实测输出摘要 | 裁定 |
| --- | --- | --- | --- |
| ① REST 目录 | `cd $A/v4-g3 && node rest-catalog.mjs` | `HTTP_STATUS=200 BODY_LEN=8899` / `CODE=0 MSG=success` / `PROVIDER_COUNT=7` / `TOTAL_MODELS=46` / `SAMPLE_MODEL=hy3`；真实 POST `https://yybadaccess.3g.qq.com/v3/marvis_list_custom_llm_provider`，凭据 CDP `document.cookie` 内存读 + md5(body+ts+AK+nonce) 签名，输出无明文 | 真验证（A） |
| ② 图片 E2E | `cd $A/v4-g3 && node image-e2e.mjs` | `ACK_OK=true` / `HAS_RUN_FINISHED=1` / `HAS_TEXT_MESSAGE_CONTENT=1` / `UNIQUE_FRAME_TYPES` 含 `RUN_STARTED..TEXT_MESSAGE_CONTENT..RUN_FINISHED` / `TEXT_LEN=69`；1x1 PNG base64 经 `agent.run attachments` 真实提交 | 真验证（A，限链路） |
| ③ 目录即刻落盘 + 能力表 | `cd $A/v4-g3 && node catalog-persist.mjs` | `REFRESH_RESULT ok=true count=28` / PASS file exists immediately / PASS no draft/temp file left / PASS new-process-style read sees catalog models=28 / PASS multiplier carrier present / PASS discoveredAt present / PASS listModels sees discovered catalog / PASS no accesstoken\|AK\|openid in file / PASS capabilities ok `totalActions=33 lanes=7` / PASS capabilities refreshable / `CATALOG_PERSIST_DONE` | 真验证（A） |

C 加测（超出交付证据）：把脚本中 probe dist 换成 **SHIPPED `lib/models.js`** 实测 `SHIPPED_REFRESH ok=true count=28` / `FILE_EXISTS=true` / `NO_DRAFT=true` / `FRESH_MODELS=28` / `LISTMODELS_CUSTOM=true` / `CAPS totalActions=33`，证明产品产物亦具备该行为，非仅 probe。`no_access_key` 路径：无 key 调 `refreshModelCatalog()` → `{ok:false,reason:'no_access_key'}`，stateDir 空（不触网不写盘）。安全：`src/models.ts:235`、`lib/models.js:155` 改为 `options.accessKey ?? env.MARVIS_ACCESS_KEY` 注入，`grep` AK 值于 `src lib docs` = 0 命中。

**诚实边界：** 图片项验证的是**附件传输链路**（提交→事件流→正文→`RUN_FINISHED`），上游「省心组合」模型无视觉能力，文档已如实声明，**不宣称模型可读图内容**（`docs/CAPABILITIES.md` §2）。

**裁定：R2-G3 三项真验证全部达标（A）；上轮挂起态解除。**

### 3.2 R2-G5 泄漏扫描自指假阳性（证据 `R2-G5.txt`）

命令：sentinel 由 shell 拼接 `S="__OFFLINE_""SENTINEL__"`，完整字面量不出现在命令行/被测文件。`grep -rnF` 上述拼接所得字面量于 `docs` → 仅命中 `docs/V2-REVIEW.md:70`（C 上轮报告复述判据，属自指）；`docs/TEST-REPORT-V2.md:52` 已改拼接写法，不再命中。

| 口径 | 命令 | C 实测输出摘要 | 退出 |
| --- | --- | --- | --- |
| 产品树（含三份新文档） | `node evidence/spikes/leak-scan.mjs "$S" lib locale cordis.patch.yml README.md package.json docs/CAPABILITIES.md docs/TEST-REPORT-V2.md docs/VERDICT-V2.md` | `FILES_SCANNED=69` / `REVOKED_FINGERPRINTS=2` / `TOKEN_VALUE_HITS=0` / `IDENTITY_VALUES=0` / `ACCOUNT_STORE_MODE_OK=1` / `LEAK_SCAN_CLEAN=1` | 0 |
| 最小产品树 | `node evidence/spikes/leak-scan.mjs "$S" lib locale cordis.patch.yml README.md package.json` | `FILES_SCANNED=66` / `TOKEN_VALUE_HITS=0` / `LEAK_SCAN_CLEAN=1` | 0 |
| 全 docs（自指口径） | `node evidence/spikes/leak-scan.mjs "$S" lib docs locale cordis.patch.yml README.md package.json` | `FILES_SCANNED=139` / `TOKEN_VALUE_HITS=1` / `TOKEN_OFFENDER=live-token-value docs\V2-REVIEW.md` / `LEAK_SCAN_CLEAN=0` | 1 |
| 负向对照 | `LEAK_SCAN_EXTRA_SHA256=<uuid-hash> node evidence/spikes/leak-scan.mjs "$S" <negctl> lib locale ...` | UUID `c0ffee00-1234-4abc-8def-0123456789ab`，`sha256=041f1cb8113c30d336605e538493cfc3ed960ce97686eac25d97e95591045848`；`REVOKED_FINGERPRINTS=3` / `TOKEN_VALUE_HITS=1` / `TOKEN_OFFENDER=revoked-token-fingerprint .../g5-negctl/fixture.txt` / `LEAK_SCAN_CLEAN=0` | 1 |

全 docs 口径唯一 offender 是 C 自己的上轮报告（复述判据时逐字引用命令），属**自指假阳性，非产品缺陷**；修复目标（`TEST-REPORT-V2.md:52` 命中）已消除。负控注入 revoked 指纹后变红，证明扫描器有牙。

**裁定：R2-G5 达标（A）；上轮自指假阳性已消除，负向对照有效。**

### 3.3 其它回归（独立复跑）

```
$ pnpm typecheck                       → exit 0（tsconfig.node + tsconfig.client）
$ node scripts/release-check.mjs       → SUMMARY checks=8 passed=8 failed=0 warnings=7
                                         PASS test-file-count 52 >= 18; RELEASE_OK 8; exit 0
$ pnpm build（默认 OUT=lib）            → exit 0；ENTRIES_OK 3/3；PILOT_MODULES 3/3；
                                         CLIENT_WRAPPER_OK；NO_STATIC_HOST_IMPORTS；SCANNED_NODE_FILES 30
  lib/*.js 31 文件，build 前后 sha256sum diff 空 → IDEMPOTENT=1
$ sha256sum lib/client.js              → 66dcb71635b62a7ec8e8a10eda17f3154e1674bf671261ffafb94b8937371d81（与期望一致）
$ git rev-parse v0.5.1                 → e69ec9d33e94363f606d70be2b31b42dac76a997（与期望一致）
$ git status --porcelain               → 空（所有探针后仍 clean）
```

`docs/CUTOVER-REPORT.md:39-41` 回退命令 `git worktree add --detach rollback-v051 v0.5.1` + `node --test --test-reporter=tap lib/*.test.mjs` 存在且可执行（真机执行记录见首轮证据 `10-g7.txt`，1236 测试口径本轮已由 R1 全量覆盖）。

---

## 四、G1–G7 逐项裁定（本轮视角）

| 判据 | 裁定 | 等级 | 说明 |
| --- | --- | --- | --- |
| G1 凭证池状态机 | 通过 | A | 首轮已验（401 双路径/闸口/队列）；本轮未改动，沿用 |
| G2 凭据与错误恢复 | 通过 | A/C | 401 真机；429/402/502 换号仅 mock/C 推导，作为已知限制登记（不写进行为说明） |
| G3 模型与能力目录 | **通过** | A | 三项真验证本轮闭环（见 §3.1），挂起态解除 |
| G4 客户端重构不变式 | 通过 | A | V3-REVIEW 已签；28/28 client 测试、54 键、SECTION_ORDER=34 等首轮已抽验，本轮未改动 |
| G5 防御与隐私 | **通过** | A | 自指假阳性修复 + 负控有效（见 §3.2）；AK 注入无明文 |
| G6 证据与质量体系 | **通过** | A | 行数比 1.06478 ≥1:1（见 §2）；证据分级门控已写入 `TEST-REPORT-V2.md`/`CAPABILITIES.md` |
| G7 上线与回退 | 通过 | A | v0.5.1 tag + 回退命令在；desktop 基线漂移见观察项 O1（非 V2 产物、非 R1/R2 回归项） |

---

## 五、观察项与已知限制

**O1 — desktop 基线哈希漂移（实测与 lead 陈述不符，以实测为准）。** 任务 item 10 原要求 `sha256sum -c A/desktop-baseline-v2.txt` 两文件全 OK；本轮复跑：

```
$ sha256sum -c A/desktop-baseline-v2.txt
C:/Users/NORMAN/.dsh/profiles/desktop/package.json:    OK
C:/Users/NORMAN/.dsh/profiles/desktop/cordis.patch.yml: FAILED
$ sha256sum C:/Users/NORMAN/.dsh/profiles/desktop/cordis.patch.yml
c73ed708d0e43b2bef605c6be0e0e717ceaf0db8c6d8d5d7c6a9744682901201  （baseline 期望 3a4b11f09d8caf783d7b42f3e24c84a1d4e4316409c46fb2fd30fc0eb06e7bf7）
```

lead 在修复轮说明中写"desktop baseline 未动"，**与实测不符**。该文件 mtime 为 2026-11-24 08:58（早于 R2 修复轮证据 01:35Z 与本轮复验），位于 `C:/Users/NORMAN/.dsh/profiles/desktop/`（live 运行时用户态，非 P 仓库产物），尾部可见 agent-preset/usage/pool 等 DSH 运行时写入 config。判定：属**desktop profile 运行时状态演进**，非 V2/修复轮引入的产品回归；G7 的核心回退能力（tag + 命令）完好，且该项不在 §6.3 硬门槛内，故**不阻断本次 V2 改签**，但须作为观察项交 lead 处置：若仍需字节级基线一致，应重新采集基线或在文档中说明该漂移为预期运行时写入。首轮报告中"baseline 全 OK"的记录为当时的真实实测（时点不同），本条为其后漂移记录，非对首轮的追认更正。

**O2 — `docs/RELEASE.md:6` 仍写"当前版本 0.4.0"**：过时但非阻断，沿用首轮观察项。

**O3 — 全 docs 泄漏扫描自指**：offender 为 C 自己的首轮报告（复述判据），非产品缺陷；本报告同样以拼接写法引用，不新增自指命中。

**已知限制（D/C 类，不写进行为说明）：** 429/402/502 真实换号、首次 OAuth、CDP 实时 token 路径未真机验证；图片模型视觉能力属上游限制（附件链路已真验证）；签到/积分无接口（明确放弃，有 `docs/CHECKIN-REALITY.md` 否定证据）；倍率数值为脱敏 plan 元数据载体，非可直接换算倍率。

---

## 六、总裁定

R1、R2 全部独立复跑达标，七维折算 93/100、最低维 90、无单维 <80，满足 PLAN §6.3 且达到 ≥92 可签口径。desktop 基线漂移（O1）为 live profile 运行时状态，非 V2 产品回归、非 R1/R2 回归项、非 §6.3 硬门槛，记录为观察项交 lead 处置，不降标亦不夸大。

**改签：V2-APPROVED**（基准 HEAD `b03b1207ca8a17bccd110dfcbb0d4932c8865af7`）。

V2_REVIEW_R2_DONE
