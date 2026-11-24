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

## 环境变量（CLI 与插件共用）

| 变量 | 作用 |
| --- | --- |
| `MARVIS_GATEWAY_TOKEN` | token（优先级低于显式 config） |
| `MARVIS_GATEWAY_HOST` / `MARVIS_GATEWAY_PORT` | 覆盖 gateway 地址 |
| `MARVIS_CDP_PORT` | 覆盖 CDP 端口 |
| `MARVIS_CLOUD_ENABLED` | `0`/`false`/`off`/`no`/`disabled` 关闭 `marvis-cloud` provider（默认开启） |
| `MARVIS_LOCALE` | CLI 默认语言 |
| `DSH_HOME` | 用户目录（默认 `~/.dsh`），缓存文件放这里 |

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

`cloudEnabled` 刻意**不在** `Config.dict()` 的 21 个字段表里——那张表是 v0.1 起的冻结契约，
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
