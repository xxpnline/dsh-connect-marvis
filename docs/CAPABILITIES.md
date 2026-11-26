# 能力目录与真实性说明（G3）

> 时点：2026-11-24（V2-REWORK 2 修复轮）。本文件是 G3「目录与倍率随刷新即刻落盘、
> 不进草稿」以及图片输入链路的**真验证索引**；每条给出命令、实际输出与证据文件。
> 证据采集时 HEAD=`defafaa6e8b0f2df77a010cfe3f9f2f8b135de27`（C 的 V2-REVIEW 提交），
> 采集后对 `src/models.ts` 做了一处安全修正（AK 由硬编码改为注入，见下），
> 该修正已包含在 catalog-persist 证据中；C 复验请以复验时 HEAD 为准。

证据根目录：`H:/DeepSeek Harness/.plan-review/artifacts/v2/v4-g3/`（A 类真机证据，
不随 npm 包发布；`docs/TEST-REPORT-V2.md` 亦引用本文件）。

## 1. REST 模型目录（真验证，A 类）

- 命令：`cd <A>/v4-g3 && node rest-catalog.mjs`
- 输出：`v4-g3/rest-catalog.out`
- 结果：真实 `POST https://yybadaccess.3g.qq.com/v3/marvis_list_custom_llm_provider`，
  `HTTP_STATUS=200 / CODE=0 / PROVIDER_COUNT=7 / TOTAL_MODELS=46`
  （腾讯云 12 / DeepSeek 2 / 阿里云 18 / MiniMax 4 / Kimi 2 / 智谱 5 / 小米 3），
  `SAMPLE_MODEL=hy3`。
- 凭据：cookie 由 CDP 9222 页面 `document.cookie` 内存读取，md5 签名
  `body+ts+AK+nonce`；输出不含 token/cookie/AK 明文。

## 2. 图片输入 E2E（真验证，A 类，附上游能力边界说明）

- 命令：`cd <A>/v4-g3 && node image-e2e.mjs`
- 输出：`v4-g3/image-e2e.out`
- 结果：1×1 PNG base64 作为 `agent.run` 的
  `attachments:[{type:'image',mime_type:'image/png',data}]`，
  `ACK_OK=true / HAS_RUN_FINISHED=1 / HAS_TEXT_MESSAGE_CONTENT=1 / TEXT_LEN=63`。
- 诚实边界：附件**提交→事件流→正文→RUN_FINISHED**链路真实打通；当前「省心组合」
  模型未启用视觉能力，返回文本说明无法直接描述图片内容。这是上游模型能力限制，
  不是附件传输失败；故本项验证的是「图片输入链路」而非「模型能读图」。

## 3. 目录即刻落盘 + 能力表可刷新（真验证，A 类）

- 仓库内可复跑的证据（**这一条取代了旧的 `cd <A>/v4-g3 && node catalog-persist.mjs`**：
  那份证据来自仓库外的构建副本，其 HEAD 为 `defafaa6`，早于 `refreshModelCatalog` 进入代码库，
  所以它不可能是在测这个函数。保留旧命令会让读者以为它可复验，实际不可）
- 测试：`tests/v2-core-models.test.mjs` Y114（注入 `cookieReader`+`fetchImpl`，断言
  `ok/count`、`Ual-Access-Signature` 头，**并在同一进程内 `listModels({}, 'en', {home})` 立刻看到新模型**）、
  Y115（作用域决定读哪个 state 目录）、Y116（失败刷新不破坏已有目录）；
  `tests/v2-core-bin.test.mjs` B232/B233/B234（CLI 入口与失败面）。
- 真机：`$A/cloud-final-v15-live.txt`（tarball 安装，Marvis 全关，云 provider 两轮）。
- 已知限制：上面的成功路径用**注入的 fetch**，不是真实网络；真实刷新仍需 `MARVIS_ACCESS_KEY`
  与可用的 CDP/cookie。这一点在 `CAPABILITIES-v0.7.md` 的 G5 行里同样写明。
- 落盘：`stateDir()/models.json`，单次原子写（tmp+fsync+rename），无草稿、无 apply。
  新进程/新读取无需重新发现即可命中。
- **安全说明**：`refreshModelCatalog()` 只接受 `options.accessKey` 或 `MARVIS_ACCESS_KEY`
  环境变量，未设则返回 `{ok:false,reason:'no_access_key'}`（不触网、不写盘）。
  另有一个**协议签名常量** `REFRESH_ACCESS_KEY` 硬编码在 `src/cloud-refresh.ts:35`（详见该行
  上方 provenance 注释：出自 MIT 许可的 `yy158358/Marvis-proxy-public`，是客户端身份常量，
  不是用户秘密，且可被 `MARVIS_REFRESH_ACCESS_KEY` 覆盖）。证据脚本在运行时从历史
  probe 文件把 AK 读入内存，不打印、不写入落盘目录；断言落盘 JSON 不含
  accesstoken / AK / openid。

## 4. 能力表（Gateway actions）

`src/capabilities.ts` 冻结 33 个 action（31 个 verified + 2 个 observed；数字取自模块导出的
`VERIFIED_ACTIONS` / `OBSERVED_ACTIONS` 实读，不是文档抄写），
`docs/CAPABILITY-MATRIX.md` 给出与 workbuddy 的逐项对照。
经 G3 实测，`capabilitiesPayload()` 返回 `totalActions=33 / lanes=7` 且刷新稳定。

## 5. 未验证/主动不做（不写成「已实现」）

- 429/402/502 真实换号：仅 mock/单测覆盖（G2），Marvis 真实路径未制造，`docs/TEST-REPORT-V2.md` 记为 C/D 类。
- 签到/积分：Marvis 无 signin/checkin 接口，`docs/CHECKIN-REALITY.md` 有 31 个 action 的否定证据；
  产品文案统一为「每日额度快照（非签到）」。
- 倍率数值：REST 响应无显式积分倍率字段，落盘 `multiplier` 保存脱敏的原始 plan 元数据
  （name/id/sort/provider/base_url 等）作为载体，不是可直接换算人民币的倍率。
