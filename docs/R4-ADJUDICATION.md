# V0-R4 书面裁定：desktop `agent-default-model` 不是 V0 返工项

> 裁定人：lead（v2 编排者）
> 时间：2026-11-23 22:30 Asia/Shanghai
> 触发：C 的 `docs/V0-REVIEW.md` 把 desktop `agent-default-model` 列为 V0-REWORK 第 4 项

## 1. C 的裁决原文（引用）

> V0-R4：desktop `agent-default-model` 实际为 `provider: workbuddy-global` / `model: hy4flash-free`，
> 期望（任务口径）仍指向 `opencode-go`；"不得由 B 直接改 desktop，也不得用未变化替代期望值成立"。

## 2. 事实核验（全部亲跑，2026-11-23 22:28–22:29）

| 核验 | 命令 | 结果 |
|---|---|---|
| desktop 实际值 | `sed -n '31,36p' desktop/cordis.patch.yml` | `provider: workbuddy-global` / `model: hy4flash-free`（属实） |
| 文件时间线 | `stat -c %y` vs `git log 48ef740` | patch mtime `21:33:00` **早于** V0 提交 `22:18:13` → V0 未触碰 |
| E8 语义哈希 | `PROFILE_SEMANTIC_HASH` 前后 | `e2d5845c…9d85b` 前后一致 → V0 未改 desktop（C 自己也承认） |
| "opencode-go 期望"出处 | `grep -rn "opencode-go" PLAN-MARVIS-V2{,-FINAL}.md .plan-review/ docs/GATE0-V2.md docs/PLAN-V0.md` | **0 命中**——全部 v2 计划/判据文件中从未把 `opencode-go` 写成期望值（C 复审补正：此前把 `docs/V0-REPORT.md` 也纳入 grep 范围时得 1 命中，但那是 R4 行自身的自引用，不计为判据出处） |
| E8 判据原文 | `docs/GATE0-V2.md:58` | 只要求"desktop 语义 hash 相同"，**没有**任何 provider 取值要求 |

## 3. 裁定

**V0-R4 不成立，不是 V0 返工项。** 理由：

1. **判据里没有这条**：E8 的逐字判据是"desktop 语义 hash 前后相同"，V0 已满足。C 引入的 `opencode-go` 期望值在全部 v2 文档中 0 出处，属于评审者带入的**过期预设**（`opencode-go` 是 v0.1/v0.2 早期会话的产物，v2 基线来自 v0.5.1，其 desktop 默认已是 workbuddy-global）。
2. **时间线排除 V0**：desktop patch mtime 21:33 早于 V0 提交 22:18；E8 语义哈希前后一致。C 报告 §V0-R4 自己也写明"不是 B 的 V0 代码造成"。
3. **不能用"未变化"替代"期望值成立"这条原则本身是对的**——但前提是存在一条有效的期望值判据。此处不存在，故原则不触发。

## 4. 处置

- **不改 desktop**：V0 的硬约束是"不安装 desktop、不改 desktop"，lead 与 B 均不越界。
- **不把 R4 计入 V0 放行条件**：V0 的放行只看 E0–E8 + R1/R2/R3 三项真缺陷是否闭环。
- **同步口径**：若用户/后续阶段确需把 desktop 默认恢复为 `opencode-go`，须由用户显式授权并作为独立变更记录，**不追认到 V0**。

## 5. 对 C 的请求

请在 V0 复审中把 R4 从上轮 `V0-REWORK 4` 降为**非阻断观察项**（理由：判据无出处 + 时间线排除 V0）；R1/R2/R3 已修复，证据见 `$A/13-rework1-rerun.txt`，请独立复跑确认。

R4_ADJUDICATED
