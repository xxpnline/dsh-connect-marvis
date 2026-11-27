# Cutover 执行报告（V1-EXEC-MECHANICS.md §5.2–§5.6）

## 结论标记
CUTOVER_COMPLETE

## 执行环境
- P=`H:/DeepSeek Harness/.study/marvis-v051`，分支 v2-develop。
- promotion 前 HEAD=`45ebe69d2185f12538e113401079702ba41024ed`（V3-APPROVED 已提交），worktree clean。
- A=`H:/DeepSeek Harness/.plan-review/artifacts/v2`。

## §5.2 cutover 构建测试（lead 亲手复跑）
- 31 行 lib 基线哈希留档 `$A/lib-before-cutover.sha256`。
- `MARVIS_BUILD_OUT=.v2-out/cutover MARVIS_WAVE=cutover pnpm build:wave`：STAGED_LEGACY 0 / WAVE cutover ENTRIES 30 / NODE_MODULES_OK 30/30 / RUNTIME_TOTAL 31/31 / ENTRIES_OK 3/3 / CLIENT_WRAPPER_OK / NO_STATIC_HOST_IMPORTS。
- `pnpm test`：222 tests / 221 pass / 0 fail / 1 skip。
- `check-test-targets --wave cutover`：migrated=31 legacy=0 total=31。
- `pnpm typecheck` exit 0；lib 31 行 sha 全 OK；产物 31 JS / 0 子目录 / errors.js=1；client=`66dcb716…d81` 与 V3 字节一致。
- 日志：`$A/cutover-{build.log,test.tap,typecheck.log}`。

## §5.3 C 独立复跑
- reviewer-cutover 在仓库外 worktree `H:/DeepSeek Harness/.study/c-rerun-v1`，自有依赖、`pnpm install --offline --frozen-lockfile` exit 0。
- 结论 `C_RERUN_OK cutover 31/31 222/221/1/0`（报告 `$A/cutover-c-rerun.md`，末行 C_RERUN_DONE）。

## §5.4 promotion（唯一写 lib 的步骤）
- 升级版 `scripts/promote-lib.mjs`（`$A/promote-lib-v2.draft.mjs` 激活）：补齐 ① lib/ 整树 tar 备份 ② 清空 lib 恰好一次 ③ 失败从备份恢复并退出非零 ④ `--expect 31` / `--backup <path>` 参数；草稿已在隔离 fixture 验证四能力（含负控缺 errors.js 时 exit 1、tar 恢复路径验证）。
- dry-run：`PROMOTE_PLAN 31/31` + `PROMOTE_DRY_RUN`，未写 lib、未创建备份。
- 实跑：`MARVIS_PROMOTE_CONFIRM=1 node scripts/promote-lib.mjs --from .v2-out/cutover --expect 31 --backup $A/lib-v051-before-cutover.tar` → `LIB_BACKUP` + `LIB_PROMOTED 31/31` exit 0；备份 tar 392192B 落档。
- promotion 后：lib 31 个 .js 与 `.v2-out/cutover` 逐字节一致（PROMOTED_MATCH 31/31）；`lib-after-cutover.sha256` 留档，31 行全变（预期）。

## promotion 后验证
- `MARVIS_WAVE=lib pnpm test`（wave=lib 配置缺口修复后，见下）：222/221/0/1；shadow manifest `wave=lib, client.target=lib/client.js, index.target=lib/index.js`。
- `import('./lib/index.js')` → `INDEX_LOAD_OK true`，7 导出 `Config/PROVIDER_ID/SETTINGS_NAMESPACE/apply/describe/inject/name`。
- `node lib/bin.js version` → `dsh-connect-marvis 0.6.0` exit 0。

## 本轮发现的真实配置缺口（已修）
- 文档 §5.4.4 命令 `MARVIS_WAVE="lib" pnpm test` 原先失败：`scripts/build-test-shadow.mjs` 的 `VALID_WAVES` 不含 `lib` → BUILD_OUT_REQUIRED。修法：`VALID_WAVES` 加 `lib`、`NEW_CLIENT_WAVES` 加 `lib`、`out = wave==='lib' ? 'lib' : '.v2-out/'+wave`（promotion 后 shadow 应指向真实 lib，不再指向一次性产物目录）。纯脚本配置，不改产品代码/测试断言；修后验证如上全绿。

## §5.5 回滚收尾
- `v0.5.1` tag = `e69ec9d33e94363f606d70be2b31b42dac76a997`。
- `git worktree add --detach rollback-v051 v0.5.1` 后独立 `node --test --test-reporter=tap lib/*.test.mjs` → 222/221/0/1 exit 0（`../../.plan-review/artifacts/v2/cutover-rollback-test.tap`；本轮核对时该文件已不在，`C:` 前缀是当时记错了盘符，见 D 类）。
- desktop profile 两文件 `sha256sum -c $A/desktop-baseline-v2.txt` 全 OK（`package.json`=`3e9a48cd…`、`cordis.patch.yml`=`3a4b11f0…`）——cutover 全程未碰用户桌面实例。
- worktree 已 remove，剩余仅主 worktree；`.v2-out/`、`.v2-test/` 未入库（`git ls-files` 确认 0 命中）。

## §5.6 切默认 OUT=lib（promotion 之后单独 commit）
- `tsdown.config.ts`：默认 `OUT` 从 `.v0-out` 改为 `lib`；守卫口径从错误的「nodeEntries===31」（client 是通配符被排除，实际只有 30）修正为「`runtimeTotal===31` && `nodeCount(30)+clientCount(1)===31` && 全部 entry `status==='ported'`」，否则仍抛 `REFUSE_CLEAN_LIB_PARTIAL_ENTRY`。守卫在 `clean:true` 之前执行。
- `scripts/verify-entry-artifacts.mjs`：无 `--wave` 时默认 OUT 从 `.v0-out` 改为 `lib`。
- `scripts/build-test-shadow.mjs`：post-cutover 下 `--from-env` 未指定 `MARVIS_WAVE` 时默认落 `lib`（与 verify 默认一致）；显式非法 wave 仍 `BUILD_OUT_REQUIRED`，无参数调用仍拒绝——防假绿闸未削弱。
- `.gitignore` 追加 `lib/*.d.ts`（默认 build 生成的声明文件，不入源码库；v0.5.1 历史未跟踪 d.ts）。
- **验证全绿**：默认 `pnpm build`（OUT=lib，clean+rebuild）exit 0，`lib/*.js` 31 文件字节幂等（build 前后 sha256 diff 为空，两次复跑一致），产物 31 JS / 30 d.ts / 0 子目录，client.js=`66dcb716…d81`（V3 产物，非旧 lib）；默认 `pnpm test`（无 wave）222/221/0/1、manifest wave=lib；`pnpm typecheck` 0；`pnpm verify:entries` ENTRIES_OK 3/3；`node lib/bin.js version` → 0.6.0。守卫内存负向对照：partial/missing/runtimeTotal30 三案均拒绝（guardPass=false）。TS 源 31/31 齐全（`src/client/*.tsx` 通配符展开 5 tsx + 14 ts）。
- 日志：`$A/cutover-default-{build.log,test2.log,typecheck.log,verify.log}`、`$A/lib-before-defaultbuild.sha256` / `lib-after-defaultbuild{,2}.sha256`。

## 尚未执行
- C 七维终验 → `V1-APPROVED` → 打 `v0.6.0` tag。
