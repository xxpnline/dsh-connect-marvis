# 关于 `audit/` 目录

本目录是 `dsh-connect-marvis` 从设计到交付的**完整审计链**，原样归档自开发过程
（原位置为开发机的 `.dsh-tmp/marvis-plan/`）。保留它是因为本项目的一条硬规则：

> 任何"通过"结论都必须能由第三方用文档里的命令独立复现；证据不能只存在于开发者的记忆里。

## 内容

| 文件/目录 | 是什么 |
| --- | --- |
| `FACTS.md` | 全部实测事实：Marvis gateway 协议、CDP 取 token、事件流层级、DSH 适配器契约 |
| `SPEC.md` | v0.1 的需求规格（12 条 MUST / 6 条 SHOULD / 主动不做 4 项） |
| `PLAN.md`、`PLAN-v0.2.md` | 计划者（A）产出的里程碑计划与接口契约 |
| `GATE0.md`、`GATE0-v0.2.md` | **执行前的四方共识**（执行标准/真实性/可行性/预期成功率），经审核者多轮打回后批准的基线 |
| `GATE0-REVIEW-v0.2*.md`、`MILESTONE-P*.md`、`M6-REVIEW.md` | 审核者（C）的逐轮裁决与打回单 |
| `P0.5-SPIKES.md` | 编排者在 P0 阶段独立补跑的三项技术预演 |
| `AGENT-PROTOCOL.md` | 三分工（计划/执行/审核）的协作规则 |
| `STATUS.md` | 逐里程碑的实况记录 |
| `artifacts/` | 所有命令的原始输出：单测 TAP、仿真 JSON、泄漏扫描日志、profile 快照 |
| `spikes/` | 探针与校验脚本（泄漏扫描器、mock WS、P4a 适配器仿真等） |

## 已做的脱敏

归档前对以下内容做了处理，避免把开发机的凭据留在仓库里：

- **Marvis gateway token**：只保留 SHA-256 指纹用于历史检出，**不存明文**；文档里出现的旧 token 前缀已替换为 `<revoked-token-prefix>`。
- **Marvis REST 签名密钥（accessKey）**：文档中不记值；`probe/rest.mjs` 改为从环境变量 `MARVIS_ACCESS_KEY` 读取。
- **登录态标识**：`openid`、`guid`、`accessToken`、昵称均已遮蔽为 `****(redacted)`。
- **`node_modules/`**：归档的 profile 快照里原本含有本插件自身的副本（与仓库根重复），已剥离并附 `ARCHIVE-NOTE.md` 说明。

## 注意

- 目录内大量文件含开发机的**绝对路径**（`H:/DeepSeek Harness/...`、`C:/Users/...`）。这是证据可复现性的一部分（命令原文），但意味着这些命令**不能原样**在别的机器上跑，需替换路径前缀。
- `artifacts/` 里的 `*.json`/`*.log` 是**当时的真实输出**，不是重新生成的。若你重跑发现数字不同（端口、时间戳、token 余额都会变），那是正常的——只有结论应一致。
- 这些文档保留了开发过程中的**错误与自我否认**（例如某轮我自己写的泄漏扫描器把明文 token 硬编码进源码、被审核者判为阻断并打回）。**未做美化**，因为这是该方法论的价值所在。
