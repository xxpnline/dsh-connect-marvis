# v0.6.0 / V2 测试报告

> 版本 0.6.0；HEAD 基准 `901c79e8c14855132b0749dde5c62018c0977c43`（提交本报告时为准）。
> 本报告覆盖 V1（node 侧 W1–W6 TS 迁移 + cutover）与 V3（client 物理拆分 19 文件）的实测证据。
> 证据分级按 PLAN-MARVIS-V2.md §6.2：A 真机 / B CI / C 约定推导 / D 未验证。

## 1. 版本与范围
- 版本：`node lib/bin.js version` → `dsh-connect-marvis 0.6.0`。
- 迁移：V1 = W1–W6（30 个 node 模块 TS 迁移，逐波 C 签）；V3 = client 拆分（19 文件 / 2620 行，C 签）。
- cutover 已完成：lib/ 已是 TS 编译产物（§5.4 promotion + §5.6 默认 OUT=lib），v0.5.1 tag 保留回退。

## 2. 单元测试（A 类·真机，`node --test`）
命令：`cd P && pnpm test`（pretest 自动 `build-test-shadow --from-env` → manifest wave=lib）。
结果：**222 tests / 221 pass / 0 fail / 1 skip**。

逐文件测试数（合计 222，与 TAP 一致）：
| 文件 | 数 | 文件 | 数 |
| --- | --- | --- | --- |
| accounts | 12 | activity | 9 |
| adapter | 10 | bin | 5 |
| capabilities | 12 | client | 28 |
| config | 5 | errors | 5 |
| flatten | 8 | gateway | 4 |
| i18n | 4 | identity | 14 |
| index | 4 | limiter | 10 |
| pool | 9 | protocol | 9 |
| scripts-args | 2 | state-store | 6 |
| stream-map | 8 | tokens | 4 |
| usage | 7 | wallet | 4 |
| web-routes | 43 | | |

关键不变量测试：U46 chunk 序列、U47 quota 0 socket、U48 AUTH、U49 finish 精确对象、
U34=24113/U39=6（stream-map 减法）、A05 lastOkAt 保留、STATE_CORRUPT、1005→AUTH/1006→TRANSPORT、
502 不可切换、parseDays 拒 0x10、model.label 非 marvis 返 model.name 禁 null、C-C19 无「签到/积分」。

## 3. 类型与构建（A 类）
- `pnpm typecheck`（tsconfig.node + tsconfig.client 双通道）→ exit 0。
- 默认 `pnpm build`（OUT=lib，clean+rebuild）→ exit 0；lib 31 js 字节幂等（build 前后 sha256 diff 空，两次复跑一致）。
- 产物结构：lib/ 31 js / 30 d.ts / 0 子目录 / errors.js 仅 1 份（单副本 instanceof 成立）。
- client.js sha256=`66dcb71635b62a7ec8e8a10eda17f3154e1674bf671261ffafb94b8937371d81`（V3 新产物）；
  wrapper 五针（load/intro/footer/external.react/external.react-dom）齐、无 `process.env.NODE_ENV`。
- 四道防假绿闸：manifest / import / 负向对照（`--self-test` 改回旧 target 必红）/ cutover 双跑，逐波均验证。

## 4. 发布门禁（A 类）
`node scripts/release-check.mjs` → **RELEASE_OK 8**（8/8 passes；9 WARN 为各波 REVIEW 报告 unreferenced，脚本设计如此）。
含 manifest-version=0.6.0 / manifest-files=5 / client-wiring / locale-parity=136 /
tree-hygiene(publish set) / docs-reference-coverage / test-file-count=23 / entrypoints-exist=6。
该脚本已按 v2 布局适配（测试迁 tests/、exports 条件对象、证据日志豁免），commit `901c79e`。

## 5. 安全与泄漏（A 类 + 负控）
- 泄漏扫描（Marvis CDP 9222 本次不可用，用离线 sentinel 走指纹路径）：
  `node audit/spikes/leak-scan.mjs '__OFFLINE_SENTINEL__' lib docs locale cordis.patch.yml README.md package.json`
  → FILES_SCANNED=135 / TOKEN_VALUE_HITS=0 / IDENTITY_VALUES=0 / LEAK_SCAN_CLEAN=1 / exit 0。
- 负向对照：注入 UUID 形状串并以其 sha256 作 `LEAK_SCAN_EXTRA_SHA256` → TOKEN_VALUE_HITS=1 /
  TOKEN_OFFENDER=revoked-token-fingerprint / LEAK_SCAN_CLEAN=0 / exit 1（证明扫描器非摆设）。
- Windows 权限表述：文档明确 modeBestEffort，不写「已 0600」/ACL 隔离（见 docs/ACCOUNTS.md）。

## 6. 回退验证（A 类）
- v0.5.1 tag=`e69ec9d33e94363f606d70be2b31b42dac76a997`；独立 worktree `node --test lib/*.test.mjs`
  → 222/221/0/1 exit 0（证据 `$A/cutover-rollback-test.tap`）。
- desktop profile 两文件 `sha256sum -c $A/desktop-baseline-v2.txt` 全 OK
  （package.json=3e9a48cd…、cordis.patch.yml=3a4b11f0…），全程未碰桌面实例。

## 7. 证据分级（PLAN §6.2）
- **A 类（真机）**：全量测试、构建幂等、release-check、泄漏扫描+负控、回退 worktree、desktop baseline。
- **B 类**：无（本机未接 CI）。
- **C 类（约定/历史推导）**：逐波等价对拍（W1 417 叶子字符串、W2 87 deep-equal、W3 29、W5 10、
  W6 bin/exitCodeFor/router、V3 296 字符串 + __test 54 键），按约定写出 + 单测钉住。
- **D 类（未验证，不写入行为说明）**：
  1. G3 REST `marvis_list_custom_llm_provider` 模型目录自动读取（v0.2 起的能力缺口，未真验证）；
  2. 图片输入 E2E；
  3. 429/402/502 真实换号（仅 mock/单测覆盖，Marvis 真实路径未验证）；
  4. CDP 实时 token 路径（本次扫描时 9222 不可用，用离线 sentinel）。

## 8. 已知限制
1. 模型目录自动读取与图片输入 E2E 未真验证（D 类）——按 §6.2 不写成「已实现」。
2. 换号默认字节的正当性部分来自 C 类推导；若 C 判定不足，须转默认关闭开关（记 REWORK）。
3. docs/RELEASE.md:6 仍写「当前版本 0.4.0」（过时，非阻断，列观察项）。
4. accounts.tsx 222 行超 ≤220 契约上限 2 行（V3 C 已判非阻断，纯排版）。
5. V3 的 fresh=0 + 双 5 分钟 poller 与 C-C16 契约偏差，为 v0.5.1 既存行为，机械迁移保行为并已记账。

## 9. 测试:源码口径（供 C 裁定 PLAN §5「≥1:1」）
测试文件 23 个；TS 源 50 个（src 下 .ts/.tsx）；runtime 产物 31 个（30 node + 1 client）；断言 222 条。
按文件数 23<31；按断言数 222≫31。PLAN §5 原文未明确定义口径，交 C 终验裁定；本报告不预设结论。
