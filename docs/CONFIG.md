# 配置项

插件 `Config` 由 DSH 通过 Standard Schema（`Config['~standard'].validate`）同步校验；
非法值回落到默认值，**半写的配置（例如还没有 token）不会让插件加载失败**。

## 完整字段

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `gatewayHost` | `127.0.0.1` | Marvis gateway 主机 |
| `gatewayPort` | `10123` | Marvis gateway 端口 |
| `gatewayToken` | `''` | 显式 token（优先级最高，勿写进日志/仓库） |
| `cdpPort` | `9222` | Marvis 的 Chrome DevTools 端口，用于 `getServicePorts()` 自动发现 |
| `autoDiscover` | `true` | 无显式 token 时是否允许走 CDP 发现 |
| `reuseConversation` | `true` | 同一 DSH session 是否复用 Marvis conversation |
| `requestTimeoutMs` | `180000` | 单轮总超时 |
| `idleTimeoutMs` | `60000` | 无任何事件的最大空闲 |
| `connectTimeoutMs` | `10000` | WS 建连/health 超时 |
| `ackTimeoutMs` | `15000` | `agent.run` ack 超时（鉴权失败的主要判据之一） |
| `showReasoning` | `false` | 是否把 `REASONING_CONTENT` 作为独立 reasoning 块输出（默认不进正文） |
| `imageInput` | `false` | 图片开关；关闭时图片只以 `[图片]` 占位进 prompt |
| `locale` | `'auto'` | `auto` / `zh-CN` / `en`；auto 依次读 `--lang` → DSH settings `locale.preference` → `Intl` |
| `quotaGuard.enabled` | `true` | 请求前做额度护栏 |
| `quotaGuard.minAvail` | `1000` | 可用额度低于此值直接 `QUOTA`，不建 socket |
| `quotaGuard.ttlMs` | `60000` | 钱包缓存窗口（内存 + 磁盘，跨进程共享） |
| `maxRetries` | `1` | 仅传输层错误可重试；`RUN_ERROR` 永不重试 |
| `customModels` | `[]` | `{ id, name?, imageInput? }[]`，用于暴露 `custom:<id>`；`imageInput` 按模型覆盖全局开关 |

### 其余字段（同样在 `Config.dict()` 里，只是少改）

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `limiterEnabled` | `true` | 本机 gateway 路径的并发/速率限制 |
| `maxConcurrent` | `2` | 同时进行的 gateway 请求数 |
| `minIntervalMs` | `200` | 两次 gateway 请求的最小间隔 |
| `jitterMs` | `120` | 间隔上的随机抖动（避免同频重试） |
| `maxRequestsPerMinute` | `20` | 每分钟上限 |
| `backoffBaseMs` | `800` | 触发限流后的退避基数 |
| `backoffMaxMs` | `30000` | 退避上限 |
| `rateLimitCircuitThreshold` | `4` | 连续几次限流后熔断 |
| `cooldownStepsMs` | `15000` | 熔断冷却时长 |
| `budgetEnabled` | `true` | **设置页可改**。本地日预算闸开关 |
| `budgetDailyTokens` | `0` | **设置页可改**。`0` = 不设上限（跟随账号池积分）；正数才按「新增输入 + 输出」计数 |
| `budgetFailClosed` | `false` | 读不到 usage 文件时是否拒绝请求 |
| `stateDir` | `''` | 状态目录（优先级见上） |
| `failoverOnAuth` | `true` | 本机账号池：鉴权失败换号 |
| `failoverOnQuota` | `true` | 本机账号池：额度耗尽换号 |
| `failoverOnRateLimit` | `true` | 本机账号池：限流换号 |
| `autoSwitch` | `true` | **设置页可改**。云端路径的总开关（关掉则任何错误都不换号） |
| `maxSwitchesPerCall` | `2` | **设置页可改**。单次请求最多换几个号（0..5） |
| `usageRefreshMs` | `300000` | 云端积分缓存窗口（v1.20.2 起真生效） |
| `quotaLowPct` | `25` | 剩余比例低于此值时面板标黄 |

## 示例（profile 的 `cordis.patch.yml`）

```yaml
- id: dsh-connect-marvis
  config:
    gatewayPort: 10123
    reuseConversation: true
    imageInput: true
    showReasoning: false
    locale: zh-CN
    quotaGuard:
      enabled: true
      minAvail: 5000
    customModels:
      - id: 31
        name: 自定义 provider 31
        imageInput: true
```

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `MARVIS_GATEWAY_TOKEN` | token（优先级低于显式 config） |
| `MARVIS_GATEWAY_HOST` / `MARVIS_GATEWAY_PORT` | 覆盖 gateway 地址 |
| `MARVIS_CDP_PORT` | 覆盖 CDP 端口（**仅 CLI**；插件运行时请改 `config.cdpPort`） |
| `MARVIS_CLOUD_ENABLED` | `0`/`false`/`off`/`no`/`disabled` 关闭 `marvis-cloud` provider（默认开启） |
| `MARVIS_LOCALE` | CLI 默认语言（**仅 CLI**；插件运行时请改 `config.locale`） |
| `MARVIS_CLOUD_ONLY` | 只注册云端 provider，不注册本机 gateway（默认开启） |
| `MARVIS_BEACON_ADDON` | 指向 `beacon_napi.node` 或它的 `Application` 目录（客户端装到了非常规位置时用） |
| `MARVIS_STATE_DIR` | 状态目录，**优先级最高** |
| `DSH_HOME` | 用户目录（默认 `~/.dsh`），状态文件放这里 |

> `MARVIS_CDP_PORT` / `MARVIS_LOCALE` 只对 `node lib/bin.js doctor|identity` 这类命令生效；
> 插件运行时读的是 `config.cdpPort` 与 `config.locale`，改环境变量不会有效果。

### `stateDir` 的优先级（v1.20.2 修正）

`MARVIS_STATE_DIR` > `config.stateDir` > `<DSH_HOME>/marvis` > `~/.dsh/marvis`。

v1.20.1 及更早只有 usage/budget/限流/快照跟随 `stateDir`，账号金库、云池、池策略、
活动日志、模型目录这六类仍写在旧目录且不报错；v1.20.2 起它们全部跟随。

## 云端 provider 的开关（v0.7）

`marvis-cloud` 默认注册，无需任何配置。关闭它有两种等价写法，**显式 config 优先于环境变量**：

```yaml
# profile 的 cordis.patch.yml
- id: dsh-connect-marvis
  config:
    cloudEnabled: false
```

```bash
MARVIS_CLOUD_ENABLED=0
```

`cloudEnabled` 刻意**不在** `Config.dict()` 的 30 个字段表里——那张表是 v0.1 起的冻结契约，
加字段会改动它和一批无关测试。开关由 `src/cloud-config.ts` 自己读取，因此它不进
`normalizeConfig` 的输出；`apply()` 从合并后的原始输入（env 默认值 + 用户 config）里读，
而不是从归一化结果里读（v0.7.0 修过这个空操作 bug，`tests/index.test.mjs` U60 钉住）。

## 凭据优先级

```
config.gatewayToken  >  MARVIS_GATEWAY_TOKEN  >  <DSH_HOME>/marvis-token.json  >  CDP 自动发现
```

- CDP 发现：`http://127.0.0.1:<cdpPort>/json/list` → 选 `marvis-client.yyb.qq.com` 页面 →
  `Runtime.evaluate("window.marvis.getServicePorts()")` → 取 `gateway.token`。
- 缓存文件 0600，内容只有 `host / port / savedAt / source / token`，不含 openid。
- 任何日志、CLI JSON、错误信息只出现 8 位前缀掩码（`fb18396d****(36)`）。

## 缓存文件

| 文件 | 内容 |
| --- | --- |
| `<DSH_HOME>/marvis-token.json` | gateway token 缓存（0600） |
| `<DSH_HOME>/marvis-wallet-cache.json` | 钱包节流缓存（60s，跨进程） |

两个文件都可随时删除；下次调用会自动重建。
