# V1 影子目录路径裁决（B0 阻塞解除）

日期：2026-11-23
触发：B0 工具 agent 严格执行"工作区不干净/规格矛盾即停下"纪律，报 `BLOCKED:<影子目录物理位置自相矛盾>`。

## 矛盾

`V1-EXEC-MECHANICS.md` 内部对影子目录的物理位置存在两处冲突：

- **(A) §2.1(:93) / §2.6(:211) / 我的任务书 §7**：测试 import `../.v2-test/targets/x.js`，`client.test.mjs` 用 `join(import.meta.dirname, '..', '.v2-test', 'client.js')`。从 `tests/*.test.mjs` 出发 `..` = 仓库根 → 影子目录在**仓库根 `<P>/.v2-test/`**。
- **(B) §2.2(:101/:119)/(:122)**：manifest 写 `tests/.v2-test/manifest.json`，shim 写 `tests/.v2-test/targets/`，shim 正文 `../../../.v2-out/...`（3 层上溯，从 `tests/.v2-test/targets/` 回到仓库根）。

`../.v2-test`（A）与 `tests/.v2-test`（B）是两个不同物理目录，无法用一个目录同时满足。

## 裁决：以 (A) 为准 —— 影子目录统一到仓库根 `<P>/.v2-test/`

理由（决定性）：
1. §2.6 给出的**可执行代码** `join(import.meta.dirname, '..', '.v2-test', 'client.js')` 是全文档最具体的意图表达，`..` 明确指向仓库根。
2. §2.1 通用 import `../.v2-test/targets/<module>.js` 同样指向仓库根。
3. 我实测 grep 闸正则 `from ['"]\./[^'"]+\.js['"]`：
   - 方案 1 的 `../.v2-test/targets/x.js`（两个点）**不匹配**（grep exit 1）→ 防假绿的 import 闸零改动。
   - 方案 2 的 `./.v2-test/targets/x.js`（一个点）**会误报**（grep exit 0）→ 必须改守卫，风险更高。
   方案 1 让四道闸完全不改，最安全。
4. §2.2 的 `tests/.v2-test` 与 3 层上溯是笔误，予以修正。

## 已执行的修正

- 修正 `V1-EXEC-MECHANICS.md`：§2.1/§2.2/§2.4/§3.1/§4.1/§7 中所有影子路径统一为仓库根 `<P>/.v2-test/`；shim 相对路径由 3 层 `../../../` 改为 2 层 `../../`；在 §2.1 显式写明"影子目录位于仓库根，不是 tests/.v2-test/"以防再次误读。
- 重算末行标记：`V1_MECHANICS_OK 25417`（与文件字节数自洽）。
- B0 agent 收到书面裁决指令：生成器/审计脚本读写路径、`.gitignore`、验收命令中的 manifest 路径全部改用仓库根 `.v2-test/`；误生成到 `tests/.v2-test/` 的目录删除；测试文件 `../.v2-test/...` import 与 grep 闸保持不变。

## 证据边界

此裁决仅修正文档笔误与路径口径，**不改变任何迁移规则、守卫语义或验收阈值**：222 测试、四道防假绿闸、cutover 七条件、NODE_MODULES_OK/RUNTIME_TOTAL 标记全部不变。

V1_PATH_ADJUDICATED
