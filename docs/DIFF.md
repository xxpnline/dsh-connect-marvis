# 与 PLAN / GATE0 的偏差（DIFF）

只记录**冻结契约**之外的变化；每条都给出原因与影响，不放宽任何 MUST。

| # | 原计划 | 实际 | 原因 / 影响 |
| --- | --- | --- | --- |
| D1 | E2E 用 `marvistest` | 用 `marvis-e2e`（脚本从 `profiles/headless` 幂等重建） | `marvistest` 不存在；`marvis-test` 是安装/手工验证 profile。E2E 每轮自建自删，互不污染 |
| D2 | `--dump-config \| grep -c` 恰好 3 | 断言 `≥2` | PLAN:14 写的是 ≥2；不同 bundle 层可能多/少一行注释，≥2 才稳定（C 已批准 D5） |
| D3 | Config 用 schemastery | 自带 Standard Schema 对象（`Config['~standard']`） | cordis 4.1 只认 Standard Schema；且 asar 内 schemastery 在 CLI/纯 node 下不可 import。零依赖等价实现 |
| D4 | peer import `@deepseek-ai/dsh-llm` 的 `LlmAdapter` | 结构实现，不 import | profile 侧 `dsh-llm` 解析到旧版 0.1.0-rc.8；运行时不校验原型链，结构实现更稳 |
| D5 | MUST 10 依赖 `DSH_LOCALE` | 插件自有 `--lang` + config `locale`，默认 settings `locale.preference` → `Intl` | DSH 不存在 `DSH_LOCALE`；settings 才是真实语言来源 |
| D6 | 掩码示例 4/8 位混用 | 统一 8 位前缀 + `****(36)`（如 `fb18396d****(36)`） | token 是 36 字符 UUID；4 位不足以定位、8 位与 GATE0 冻结一致 |
| D7 | S0 预演作为 Gate 0 可选项 | 真跑三例（base/neg1/neg2）并落 `S0.json`，哈希与 mtime 由脚本二次计算 | C 要求真实负控；也已证明 `prepareCall`/`context:{contextWindow}` 是硬契约 |
| D8 | 直接继承 `LlmAdapter` | 普通对象 adapter，显式实现 `prepareCall` | 子类默认实现存在，但零依赖下无法继承；显式实现两者等价 |
| D9 | M2 一次完成 | 拆成 M2a（适配器+单测）/M2b（真实问答） | 适配器问题（prepareCall/context/config 校验）只能靠真实 DSH 暴露，分步更快定位 |
| D10 | E2E 单脚本 | 拆 E2E-a（安装/移除/桌面完整性）+ E2E-b（profile 重建 + 问答） | 失败时可区分是安装面还是问答面 |
| D11 | 多账号池 + 自动换号 | **主动不做**：token 优先级链（config > env > cache > CDP） | Marvis 桌面端单登录态：`getServicePorts()` 只返回当前会话一个 gateway token，wallet 只带一个 openid，协议无列举/切换账号接口；切换只能驱动 Marvis 登录 UI 或读凭据/cookie，触碰 MUST 11。详见 `docs/DIFF-vs-workbuddy.md` |
| D12 | 逐模型图片开关 | `customModels[].imageInput` 覆盖全局 `imageInput` | 无需改 DSH 设置页；每模型可独立开关，默认 false |
| D13 | 心跳 | 以 `doctor`/`/health` 探测 + 每次请求前 health 检查承担“心跳”语义 | 未向 gateway 发送自定义 ping（协议未验证）；避免未知帧干扰 |
| D14 | REST 自定义模型目录 | 静态 `customModels` 为正式能力；REST 旁路标为**未验证** | 旁路需要登录态与额外域名，失败时不能影响 `default` |
| D15 | E2E 只跑一次 | E2E 幂等，可重复执行（本轮 M4 中实际跑了 3 次，均 6/6） | 便于回归；删除/重建都在 `marvis-e2e` 内 |

## 未改变的部分

- 12 条 MUST 的判定口径、Gate 0 冻结的适配器契约、token 掩码规则、零裸 import、
  `inputTokens = input_tokens − cached_tokens`、`FinishReason` 对象、鉴权以 401/建连失败/ack 超时为准（关闭码仅 1005 → AUTH 兜底）。
- desktop profile 未被修改（E05 前后 sha256 一致）。
