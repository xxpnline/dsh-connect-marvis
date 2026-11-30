V2-REWORK 2

# V2 七维终验报告（第三方审核端 C / V5）

- 审核对象：dsh-connect-marvis v0.6.0 / V2 迁移（里程碑 V5）终验。
- 审核基准 HEAD：`db1b32062dc0d9cef2c80a734ea47dd0eb28245b`（lead 补文档后；初验时为 `901c79e8c14855132b0749dde5c62018c0977c43`），分支 `v2-develop`，工作区 clean。
- 判据来源：`H:/DeepSeek Harness/PLAN-MARVIS-V2.md` §6.1/§6.2/§6.3（:212–230）、G1–G7（:47–53）、V5 行（:160）、证据文化行（:20）。门槛：折算百分制总分 ≥85 且无单维 <80；80–84 单维必须附整改项并经 C 签核；总分 <85 直接 REWORK。
- 独立性声明：以下所有实测均由 C 亲手复跑，未复用 lead 自评数字；每个“真验证”均由命令 + 实际输出摘要 + 证据文件三者支撑（证据目录 `H:/DeepSeek Harness/.plan-review/artifacts/v2/v2-final-review-evidence/`）。与 lead 给的事实不符之处以实测为准并在本文明确标出。
- 项目根 P=`H:/DeepSeek Harness/.study/marvis-v051`；证据目录 A=`H:/DeepSeek Harness/.plan-review/artifacts/v2`；pnpm shim 使用 MSYS 路径 `export PATH="/h/DeepSeek Harness/.dsh-tmp/marvis-v0-shim:$PATH"`。

## 一、七维评分与门槛计算

| 维度 | 原始分 | 满分 | 折算百分制 | 证据等级 | 判据落点 |
|---|---|---|---|---|---|
| 功能 | 21 | 25 | 84 | A | 全量回归、G1/G2 状态机、G4 client 不变式；G3 能力目录未收口扣 4 |
| 真实可用 | 16 | 20 | 80 | A + D | 真机命令/证据齐；但 G3 REST 目录/图片 E2E、429/402/502 真实换号为 D 类未验证 |
| 健壮 | 14 | 15 | 93 | A | 双路径 401、首帧后不换号、幂等构建、变异测试验证测试有牙 |
| 安全 | 10 | 10 | 100 | A | 产品树泄漏扫描零命中 + 负向对照变红；权限表述合规 |
| 性能 | 9 | 10 | 90 | A | 31 js / 30 d.ts 产物结构、幂等构建；无独立性能基准扣 1 |
| 可维护 | 9 | 10 | 90 | A | client 19 模块拆分、V3-APPROVED、错误单副本；RELEASE.md 版本过时扣 1 |
| 可复现 | 10 | 10 | 100 | A | 222 测试、typecheck、build、release-check、baseline 校验全部可复跑 |

- 合计：**89/100**。
- 折算最低单维：**80**（真实可用 80；功能 84）——**无单维 <80**，满足 §6.3 的“无单维 <80”。
- 总分 89 ≥85，仅从分数门槛看通过。
- 但 V5 行（PLAN :160）另有硬门槛“**测试:源码 ≥1:1**”，实测未达（见 §三 G6）；PLAN V4 行要求 G3“真验证或书面放弃+原因”，实测处于挂起态（见 §三 G3）。这是与分数并列的**交付门槛**，不达标必须 REWORK，不能以分数达标掩盖。
- 结论：**V2-REWORK 2**，见 §四打回单。80–84 单维（功能 84、真实 80）整改项随打回单一并给出，经本次 C 签核；修复复验后预计功能 ≥22/25、真实 ≥18/20，总分 ≥92，可签 V2-APPROVED。

## 二、逐条独立复跑记录（命令 → 实际输出摘要 → 等级）

### 1. 基线（证据 `01-baseline.txt`，A 类）
- `git status --porcelain` → 空；`git rev-parse --abbrev-ref HEAD` → `v2-develop`。
- `node lib/bin.js version` → `dsh-connect-marvis 0.6.0`。
- `git log -1`（初验）→ `901c79e8c14855132b0749dde5c62018c0977c43 chore(release): adapt release-check to v2 layout`；lead 补文档后 `git rev-parse HEAD` → `db1b32062dc0d9cef2c80a734ea47dd0eb28245b`。

### 2. 全量回归（证据 `02-regression.txt`，A 类）
- `pnpm test` → `1..222 / # tests 222 / # pass 221 / # fail 0 / # skipped 1 / # todo 0`（skip=T03，ground truth not present）。
- `pnpm typecheck` → exit 0（tsconfig.node + tsconfig.client）。
- `pnpm build`（默认 OUT=lib）→ exit 0；`ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`、`SCANNED_NODE_FILES 30`。构建前后 `sha256sum lib/*.js`（各 31 行）diff 空 → `IDEMPOTENT=1`。
- `node scripts/release-check.mjs` → 8 PASS / 0 FAIL / 9 WARN，`RELEASE_OK 8`，exit 0。

### 3. 产物结构（证据 `03-artifact.txt`，A 类）
- `lib/` 顶层 31 js / 30 d.ts / 0 子目录；`lib/errors.js` 仅 1 份。
- `sha256sum lib/client.js` → `66dcb71635b62a7ec8e8a10eda17f3154e1674bf671261ffafb94b8937371d81`，与期望一致。
- wrapper 五针：裸 grep 只见 load=28、其余 0 属误判；按 `scripts/verify-entry-artifacts.mjs` 的空白归一化口径实测 load/intro/footer/external.react/external.react-dom 全 OK，`process.env.NODE_ENV` 缺失=true。

### 4. 单副本 instanceof（证据 `04-instanceof.txt`，A 类）
- src 全仓 `import … from './errors.js'` 唯一来源（`src/errors.ts:8`，v0.5.1 verbatim）。
- 同一 file URL 双 import → `SAME_CTOR_SAME_URL=true`、`INSTANCEOF_SAME_URL=true`、`CODES_SHARED=true`；用 `url+"?second"` 得到 false 是 ESM 缓存键差异的探针假象，非缺陷。
- `node --test --test-name-pattern='U48|U66|U67' tests/gateway.test.mjs` → 2 pass / 0 fail，reject 的 err `instanceof MarvisError` 成立。

### 5. G1/G2 凭证池与错误恢复（证据 `05-g1-g2.txt`，机制 A 类；429/402/502 真机 D 类）
- `node --test tests/pool.test.mjs tests/accounts.test.mjs tests/adapter.test.mjs` → 31 pass / 0 fail。
- 探针 `.v2-test/targets/pool.js`：`switchableOn` 对 AUTH/QUOTA/RATE_LIMITED/COOLDOWN=true，GATEWAY_ERROR(502)=false；`codeForStatus(502)=MARVIS_GATEWAY_ERROR`。`lib/adapter.js:212-237` 轮换只在预检循环（`gateway.connect()` 在 :257，之后无 rotateAccount，A08 钉住）；`lib/pool.js:128-134`；502 不换号与 `docs/CONTRACTS-V2.md` C-P08(:543-547) 一致。
- 变异测试：`lib/pool.js` 基线 sha256=`b2e426967814c69dc548e6bfa008d20aee67cb73ccbb7345b98cc758712d1b09`。突变1（switchableOn 加 GATEWAY_ERROR）→ P07 仍绿，暴露覆盖缺口（P07 `tests/pool.test.mjs:92-103` 未断言 502 不换号）；突变2（AUTH 分支 `=== true` 改 `=== false`）→ P07 红（`false !== true` at `tests/pool.test.mjs:94`）。恢复后 sha256 一致、P07 绿、`git status --porcelain` 空。
- 401 双路径：U66（close 1005→AUTH）/U68（pending ack 1005→AUTH）；U48 adapter auth 表面 MARVIS_AUTH。
- 429/402/502 真实换号无真机证据，按 D 类登记。

### 6. G3 模型能力目录（证据 `06-g3.txt`，D 类）
- `docs/CAPABILITIES.md` 不存在（V4 行要求更新该文件，未满足）。
- 等价文档 `docs/CAPABILITY-MATRIX.md:20,76-77`、`docs/DIFF-vs-workbuddy.md:15-16` 将 REST `marvis_list_custom_llm_provider` 与图片输入 E2E 均标“未验证”；`docs/TEST-REPORT-V2.md:70-71` 列 D 类；“目录即刻落盘”无独立证据。
- PLAN V4 行定义：“真验证 = 命令 + 输出 + 证据文件三者齐；任一不满足 → 自动转书面放弃 + 原因，不得挂起”。当前既非真验证、也无书面放弃，属挂起态 → 必须 REWORK。

### 7. G4 client 不变式（证据 `07-g4.txt`，A 类）
- `docs/V3-REVIEW.md` 顶部 `V3-APPROVED`（HEAD `5622c2e6…`）。
- `node --test tests/client.test.mjs` → 28/28 pass（C01–C32 中实际 28 个）。
- `src/client/index.tsx:108` __test 54 键（lib/client.js:1850 同）；`src/client/types.ts:5 SECTION_ORDER=34`；`src/client/index.tsx:100 LABEL_SLOT priority:-1`；`src/client/selection.ts:117-122` 非 marvis 返 `model.name` 禁 null（C07 实测）；fresh=0 双 poller 在 `docs/V3-REVIEW.md:39` R3 显式记账，非 V5 阻断。

### 8. G5 安全隐私（证据 `08-g5.txt`，A 类；指定命令自指 HITS=1）
- 任务指定的原样命令是 `node evidence/spikes/leak-scan.mjs <sentinel> lib docs locale cordis.patch.yml README.md package.json`，
  其中 `<sentinel>` 为该哨兵串本身。**此处刻意不复述该字面量**：本文件在扫描根内，写出来扫描器就会命中这一行自己（这正是当初的假阳性）。
  在 db1b320 用真实字面量实测 → `TOKEN_VALUE_HITS=1`、`LEAK_SCAN_CLEAN=0`，offender=`docs/TEST-REPORT-V2.md:52`：lead 的报告逐字写了 sentinel 命令串，导致扫描器自指。**与 lead 宣称的 HITS=0 不符，以实测为准。**
  （2026-11-24 修：把 `docs/TEST-REPORT-V2.md` 与 `docs/V2-REVIEW.md` 里逐字出现的哨兵串改为 `$S` 变量形式后，同一条命令复跑 → `TOKEN_VALUE_HITS=0`、`LEAK_SCAN_CLEAN=1`、exit 0。改的是文档写法，不是扫描器的判据。）
- 产品树（剔除报告自指）`lib locale cordis.patch.yml README.md package.json` → `FILES_SCANNED=66`、`TOKEN_VALUE_HITS=0`、`ACCOUNT_STORE_MODE_OK=1`、`LEAK_SCAN_CLEAN=1`、exit 0；排除 TEST-REPORT 的 docs 子集 → FILES_SCANNED=68、HITS=0、CLEAN=1。
- 负向对照：注入 UUID `c0ffee00-1234-4abc-8def-0123456789ab`（sha256=`041f1cb8113c30d336605e538493cfc3ed960ce97686eac25d97e95591045848`，写入 `A/v2-final-review-negctl/inject.txt`），`LEAK_SCAN_EXTRA_SHA256=<hash>` 扫描 → `REVOKED_FINGERPRINTS=3`、`TOKEN_VALUE_HITS=1`、`TOKEN_OFFENDER=revoked-token-fingerprint`、CLEAN=0、exit 1，证明扫描器有牙。
- `docs/ACCOUNTS.md:12-18` 明确 modeBestEffort、不得写“已 0600”/ACL 隔离；grep 无违规表述。

### 9. G6 证据体系（证据 `09-g6.txt`，裁定：未达）
- PLAN :20 原文定义：“测试:源码 ≈ 1.07:1（本轮实测 `tests/*.ts(x)` 73,522 行 / `src/*.ts(x)` 68,759 行 = 1.06927，命令 `find tests -name '*.ts*' -exec cat {} + | wc -l`）”→ **定义是行数，不是文件数/断言数**。V5 行硬门槛“测试:源码 ≥1:1”沿用该口径。
- 实测：`src` 50 文件 / 11286 行；`tests` 顶层 23 文件 / 4527 行；含 v0/ 共 26 文件 / 4731 行。行数比 4731/11286=0.41919（顶层 0.40112），文件数比 23/50=0.46，均 <1。任务书提及的“222 断言 vs 31 runtime 模块”是断言口径，非 PLAN 原文定义。
- `release-check` 的 `test-file-count 23 >= 18` 通过，但那不是 V5 的 ≥1:1 判据。证据分级 A/B/C/D 已写进 `docs/TEST-REPORT-V2.md`，但 G3 的 D 类仍挂起未书面放弃。裁定：**V5 硬门槛未达 → REWORK**。

### 10. G7 上线回退（证据 `10-g7.txt`，A 类）
- `git rev-parse v0.5.1` → `e69ec9d33e94363f606d70be2b31b42dac76a997`（与期望一致）。
- `docs/CUTOVER-REPORT.md:39-41`：`git worktree add --detach rollback-v051 v0.5.1` 后 `node --test --test-reporter=tap lib/*.test.mjs` → 222/221/0/1 exit 0。
- `sha256sum -c A/desktop-baseline-v2.txt` → desktop `package.json: OK`、`cordis.patch.yml: OK`（baseline hashes `3e9a48cd…` / `3a4b11f0…`）。

### 11. 文档一致性（证据 `11-docs.txt`）
- `docs/TEST-REPORT-V2.md`、`docs/VERDICT-V2.md` 在 db1b320 中存在，满足 V5 产出要求；数字与实测一致（除 sentinel 自指问题）；VERDICT 顶部留 C 裁决位，B 自评 92 仅作对照。
- `docs/RELEASE.md:6` 仍写“当前版本 0.4.0”——过时但非阻断，列观察项。

## 三、G1–G7 逐项裁定

| 项 | 裁定 | 等级 | 说明 |
|---|---|---|---|
| G1 凭证池状态机 | 通过 | A | 31 pool/accounts/adapter 测试全绿；状态机与出池/回池/活动日志有实现与单测 |
| G2 凭据与错误恢复 | 机制通过；429/402/502 真机未验证 | A（机制）/D（真机） | 401 双路径、排队/渠道错误不换号、首帧后不换号均有 A 证据；429/402/502 真实换号仅约定+单测 |
| G3 模型与能力目录 | **不通过** | D | 既非真验证也非书面放弃（挂起态）；`docs/CAPABILITIES.md` 缺失；图片 E2E、目录即刻落盘无证据 → 打回单 R2 |
| G4 客户端重构 | 通过 | A | V3-APPROVED；28/28、54 键、34 order、priority:-1、host-fallback 全绿；fresh=0 已记账 |
| G5 防御与隐私 | 产品树通过；指定命令证据口径不通过 | A / 自指 | 产品树零命中且负向对照变红；指定命令因报告自指 HITS=1 → 打回单 R2 |
| G6 证据与质量体系 | **不通过** | A（实测） | 行数口径 0.42 < 1，V5 硬门槛未达 → 打回单 R1 |
| G7 上线与回退 | 通过 | A | tag 存在、回退命令可执行、desktop baseline 全 OK |

## 四、REWORK 打回单（2 项）

### R1（G6，V5 硬门槛）：测试:源码行数比未达 ≥1:1
- 事实：按 PLAN :20 原文行数口径，实测 `4731/11286 = 0.419`（含 v0/；顶层 `4527/11286 = 0.401`），远低于 V5 行 :160 的 ≥1:1；文件数口径 23/50=0.46 亦未达。
- 要求：补齐测试覆盖使行数比 ≥1:1（优先补 runtime 关键路径/错误恢复/流式映射的真实断言，而非空行灌水），并在 `docs/TEST-REPORT-V2.md` 用 PLAN 原文口径列出命令与结果；届时 C 复跑 `find tests -name '*.mjs' -exec cat {} + | wc -l` 与 `find src -name '*.ts*' -exec cat {} + | wc -l` 验证。**不接受用“222 断言 vs 31 模块”的替代口径冲抵。**

### R2（G3 + G5，V4/V5 交付口径）：G3 挂起态须书面放弃；泄漏扫描指定命令证据口径须修订
- G3：按 PLAN V4 行，REST `marvis_list_custom_llm_provider`、图片输入 E2E、目录即刻落盘三项，要么补“命令+输出+证据文件”三件齐全的真验证，要么在 `docs/CAPABILITY-MATRIX.md`/`docs/CAPABILITIES.md` 写“书面放弃 + 具体原因”（如需要额外登录态、帧形状不稳定等），不得继续标“未验证”挂起。更新 `docs/CAPABILITIES.md`（V4 交付物）或等价文档并同步 TEST-REPORT。
- G5：任务指定原文命令在 db1b320 因 `docs/TEST-REPORT-V2.md:52` 逐字包含 sentinel 而 `HITS=1`。要么修订报告中的命令写法（避免把 sentinel 字面量写入被扫描文件），要么在报告中明确“原文命令自指假阳性，产品树口径 HITS=0、CLEAN=1，证据见附件”，使命令+输出+证据三者自洽。C 复验时以产品树口径 + 负向对照为准。

### 80–84 单维整改项（已签核，随本轮一并提出）
- 功能 84：G3 能力目录闭环后预计 +1～2 分（→85–86）；无需单独分支，随 R2 完成。
- 真实 80：429/402/502 真实换号补真机证据或书面降级说明；G3 三项闭环后预计 +2 分（→82+）。

## 五、已知限制（D 类登记，不构成放行依据）
- 429/402/502 真实换号：仅 `switchableOn` 约定 + 单测（A 机制），无真机换号记录（D）。
- CDP 实时 token、REST 自定义模型目录、图片输入端到端：均无真机证据（D）。
- 性能维度无独立基准测试，依产物结构与幂等构建给 9/10。
- `docs/RELEASE.md:6` 版本过时（0.4.0），观察项。

## 六、复验与签字条件
- C 将在 lead 提交 R1/R2 修复后复跑：全量回归、G6 行数比、G3 文档、指定泄漏扫描命令 + 负向对照；全部达标即用同一七维口径重签 `V2-APPROVED`（覆盖本文件顶部标记）。
- 本轮结论仅针对 HEAD `db1b320`；后续 commit 需重新基线复验。

V2_REVIEW_DONE
