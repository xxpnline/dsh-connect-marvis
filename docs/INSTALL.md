# 安装与升级（v0.7）

本插件是 DSH bundle：一个 `package.json` + `cordis.patch.yml` + `lib/`，没有运行时依赖。
v0.8 的客户端是六个 tab（总览 / 账号池 / 模型 / 能力 / 云端账号 / 诊断），host 侧注册**两个** provider：
`marvis`（走本机 gateway，客户端必须运行）与 `marvis-cloud`（走云端，客户端可以全关）。

`plugin add` 的正确参数顺序是 `dsh plugin --profile <name> add <dir|tarball>`——`plugin` 必须在
`--profile` 之前。写成 `dsh --profile <name> plugin add ...` 时，`plugin`/`add`/包名会被当成
**任务文本**，dsh 静默跑一轮对话并 exit 0，看起来装成功了其实什么都没装。

## 先选安装路径

| 目标 | 安装方式 | 关键点 |
| --- | --- | --- |
| 自建 CLI profile（headless / 测试 profile） | `dsh plugin --profile <name> add <dir>` | 需要 PATH 上有 `pnpm`；profile 要有 `@deepseek-ai/dsh-headless` |
| Web 控制台 profile（`dsh web`） | 同上 | profile 要有 `@deepseek-ai/dsh-web-app`，六个 tab 才会加载 |
| DSH Desktop（GUI 10024） | `plugin_manager install_bundle` | `desktop` profile 由 Electron 独占，CLI 改不了 |

`desktop` 不是普通 profile。CLI 读写它会直接失败（下面是 `--dump-config` 的报错）：

```text
error: profile "desktop" is managed exclusively by the Electron application
```

## 前提

| 项 | 要求 |
| --- | --- |
| DSH | 0.2.2-rc.5（本机实测 `H:/deepseek/DeepSeek Harness.exe` + `resources/app.asar/dsh`） |
| Node | 22+（`package.json` 的 `engines.node` 为 `>=22`） |
| Marvis | 桌面端已登录，gateway 监听 `127.0.0.1:10123`，CDP 监听 `127.0.0.1:9222` |
| pnpm | 命令行安装需要 PATH 上有 `pnpm`；只装公共 CLI 时用下面的 shim |
| 权限 | 普通用户即可，不需要管理员 / UAC，不读 cookie，不写注册表 |

## 命令行安装（headless / web / 自建 profile）

### 1) 让 pnpm 可见

`dsh plugin` 会把剩余参数转发给 **profile 目录里的 pnpm**；桌面版会注入内置 pnpm，裸 `bin.js` 不会。
PATH 上没有 pnpm 时，安装会报 `execa pnpm ENOENT`。先做一个 shim（路径换成你机器上的 Node 22+ 与 pnpm.cjs）：

```bash
SHIM="$HOME/.dsh/marvis-pnpm-shim"
mkdir -p "$SHIM"
printf '@echo off\r\n"H:\\NodeJS\\node.exe" "C:\\Users\\NORMAN\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\pnpm\\bin\\pnpm.cjs" %%*\r\n' > "$SHIM/pnpm.cmd"
export PATH="$SHIM:$PATH"
pnpm --version        # 期望打印版本号（本机为 11.28.5），不是 ENOENT
```

`printf` 里的 `\r\n` 会写成 CRLF，`%%*` 会写成批处理需要的 `%*`。本机没有 pnpm 但有
`pnpm.cjs` 时，这个 shim 足够跑通 `plugin add`。

### 2) 装到目标 profile

```bash
DSH="H:/deepseek/DeepSeek Harness.exe"
BIN="H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"
P="H:/DeepSeek Harness/plugins/dsh-connect-marvis"
timeout 300 "$DSH" "$BIN" plugin --profile <profile> add "$P"
```

`--profile` 放在 `plugin` 后面，是 `dsh plugin --help` 给出的形式：

```text
Usage: dsh plugin [options] [args...]
```

`timeout` 是 MSYS 自带的命令；没有的话去掉前缀直接执行。

### 3) 确认 bundle 被插入

```bash
"$DSH" "$BIN" --profile <profile> --dump-config | grep -c dsh-connect-marvis   # ≥2
```

至少 2 次：一次来自 `dsh.profile.bundles`，一次来自插件条目。

### profile 里必须有的 bundle

| profile 用途 | `dsh.profile.bundles` |
| --- | --- |
| CLI / headless | `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-headless`、`dsh-connect-marvis` |
| Web 控制台 | `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`、`dsh-connect-marvis` |

缺 `@deepseek-ai/dsh-headless` 时 CLI 起来后没有会话调度，表现为一直等不到回答（超时）；
Web 控制台 profile 则要用 `@deepseek-ai/dsh-web-app`，否则没有承载六个 tab 的页面。

```json
// <profile>/package.json
{
  "name": "dsh-profile-my-marvis",
  "private": true,
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-headless",
        "dsh-connect-marvis"
      ]
    }
  }
}
```

Web profile 把 `@deepseek-ai/dsh-headless` 换成 `@deepseek-ai/dsh-web-app`。

### 把默认模型指向 marvis

```yaml
# <profile>/cordis.patch.yml
- id: llm-deepseek
  disabled: true
- id: llm-deepseek-account
  disabled: true
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: marvis
    model: default
```

想用「Marvis 客户端不用开」的云端通道，把 `provider` 换成 `marvis-cloud`、`model` 换成
`main-auto`（或 `hy3` / `HY-Vision-2.0-instruct` 等，见 `CAPABILITIES-v0.7.md` §2.1）：

```yaml
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: marvis-cloud
    model: main-auto
```

两个 provider 独立注册，装一次插件两者都有；选哪个由 `agent-default-model` 或会话里的模型选择器决定。
`marvis-cloud` 不需要客户端运行，但要求**本机曾登录过** Marvis（凭据来自客户端落盘的 Cookies）。

缺这段时新会话不会默认用 Marvis（可能仍走内置 DeepSeek）；如果显式选了 `marvis` 而插件没加载，
才会报 `NO_ADAPTER`。

推荐直接从 headless 模板复制，避免漏 bundle：

```bash
H="C:/Users/NORMAN/.dsh"
cp -r "$H/profiles/headless" "$H/profiles/my-marvis"
# 把 package.json 的 name 改成 dsh-profile-my-marvis，再写入上面的 patch
```

`plugin add` 会把 `dsh-connect-marvis` 追加进 `dsh.profile.bundles`，不需要手写 `insert`。

## 安装（DSH Desktop）

桌面版由 Electron 管理 `desktop` profile，**只能用插件管理器**。在 agent 侧调用：

```js
plugin_manager({
  action: "install_bundle",
  target: "H:/DeepSeek Harness/plugins/dsh-connect-marvis"
})
```

插件管理器自带 pnpm，不需要 shim。装好后：

- 「设置 → 插件」出现 Marvis；
- 「设置 → 模型」出现 provider `marvis` 与模型 `default`（省心组合 / Smart mix）。

> 桌面版 `profiles/desktop` 下的 `package.json`、`cordis.patch.yml` 由 Electron 管理，**不在手工编辑范围内**。
> 手工改可能被应用覆盖，也不会触发热重载；安装、停用、回退一律走 `plugin_manager`。

## 改完代码后怎么生效（Desktop）

源码目录是通过 symlink 挂进 `desktop` profile 的。改完 `lib/` 或 `client/` 后分两步。

### 1) host 侧：toggle 插件，触发重载

```js
plugin_manager({ action: "set_plugin", target: "dsh-connect-marvis", enabled: false })
plugin_manager({ action: "set_plugin", target: "dsh-connect-marvis", enabled: true })
```

两次都返回 `applied: true` 就是新 host 模块已加载，**不必退出或重启桌面版**。
只替换 symlink 不够：Electron 已经 import 过的 host 模块仍驻留在内存里；必须 toggle 才会重新加载。
早期验收里只换 link 时 12 条路由只有 3 条返回 200，toggle 之后才全绿。

如果返回 `applied: false` 且带 `nextStep`，按 `nextStep` 处理，不要靠重启应用硬绕。

### 2) 客户端：刷新页面，重取 bundle

页面里的 `client.js` 只在 boot 时取一次，host 重载不会推给已经打开的页面。普通刷新（F5）；
如果 rev 还是旧的，再强刷（Ctrl+F5）。

刷新后 `__DSH_BOOT__` 的 `rev` 会变，entry 的 URL 带新 rev：

```js
window.__DSH_BOOT__.rev
// 例如 "a43b98c29fc8"（每次重载可能不同）

window.__DSH_BOOT__.entries.find(e => e.id === "dsh-connect-marvis")
// { id: "dsh-connect-marvis",
//   url: "plugins/??dsh-connect-marvis/client.js&rev=b350a86e53c0" }
```

`rev` 没变说明页面还在用旧的 boot（缓存或没连到当前实例），不是 `client.js` 404。

### 3) 判断是否真的生效

| 检查点 | 期望 |
| --- | --- |
| 设置 → 插件 → Marvis | 六个 tab：总览 / 账号池 / 模型 / 能力 / 云端账号 / 诊断 |
| 输入框的模型选到 Marvis | 出现 `MB · <千分位>` 胶囊，例如 `MB · 9,012,291` |
| 同一位置选其他 provider | 胶囊不出现（只有选中 `marvis` 才显示） |
| `GET /marvis/models` | 200，`marvis` 下 1 个模型 `default` |

胶囊的数字是 Marvis 账户的可用额度（`wallet.avail`），不是本地日预算，按千分位格式化；不要把它当成固定值。

## 升级

- **Desktop**：源码已 link 时，改完按上一节 toggle + 刷新即可。换了目录或发布包版本，重新
  `plugin_manager install_bundle`。
- **CLI profile**：`plugin add` 对同一路径是幂等的（symlink 方式安装）；改完源码要重开 `dsh` 进程。
  发布包则重装新版本。
- 版本确认：

```bash
node lib/bin.js version
# dsh-connect-marvis 0.4.0
```

## 卸载 / 回退

### Desktop

```js
plugin_manager({ action: "set_plugin", target: "dsh-connect-marvis", enabled: false })
```

这只从运行配置里停用，源码和 link 都保留；需要时再 `enabled: true` 恢复。
不要靠删 `profiles/desktop` 里的文件来“卸载”，原因同上：文件由 Electron 管理。

### CLI profile

```bash
timeout 120 "$DSH" "$BIN" plugin --profile <profile> remove dsh-connect-marvis
"$DSH" "$BIN" --profile <profile> --dump-config | grep -c dsh-connect-marvis   # 0
```

插件卸载时三个注册（adapter / provider 目录 / 模型发现）由 `ctx.effect` 统一释放，见
`lib/index.js` 与 `lib/index.test.mjs`（U57–U59）。

如果按后文 QUOTA 段在 `cordis.patch.yml` 里加过 `- id: dsh-connect-marvis` 配置，`remove`
后要一并删掉那段；否则 `--dump-config` 里仍会出现这个 id，卸载检查的计数不会是 0。

## 常见问题

| 现象 | 原因 | 动作 |
| --- | --- | --- |
| `execa pnpm ENOENT` | PATH 上没有 pnpm，`dsh plugin` 无法转发 | 做上面的 shim，或改用桌面版插件管理器 |
| `NO_ADAPTER: no adapter registered for provider "marvis"` | 插件没装进当前 profile，或桌面版还没重载 host | CLI profile 用 `--dump-config` 确认计数；桌面版先看插件列表，再执行一次 `set_plugin` toggle |
| `QUOTA: 本地每日 token 预算已用完` | 当天用量触达 `budgetDailyTokens`，请求在到 Marvis 前被拒 | 调大 `budgetDailyTokens`，或换 `stateDir`；见下 |
| `/plugins/dsh-connect-marvis/client.js` 返回 404 | 单包路径本来就不存在，不是故障 | 看 `__DSH_BOOT__.entries`；真实地址是 `/plugins/??dsh-connect-marvis/client.js&rev=<rev>` |
| `MARVIS_AUTH` | token 失效 / Marvis 未登录 | 打开 Marvis 窗口，或跑 `node lib/bin.js login` |
| `MARVIS_UNREACHABLE` | gateway 未起（Marvis 没运行） | 启动 Marvis；`doctor` 会打印 host/port 与失败原因 |
| `MARVIS_AGENT_NOT_READY` | gateway 在，agent 未就绪 | 等 Marvis 初始化完成后重试；`doctor --json` 看 `agentReady` |

### QUOTA 的预算与状态目录

默认预算是每天 `20,000,000` token（`lib/config.js:46`；v1.11 从 2,000,000 上调）。触顶后请求在本地
就被拒绝，不会打到 Marvis。

> **缓存读取也计入预算。** 长对话每一轮都要重发整个上下文，其中绝大部分命中缓存（`cached`），
> 而 `recordTurnUsage` 按 `input + cached + output` 记账 —— 所以 2M 大约只够四个大 context 的 turn。
> 这也是旧默认值会让人以为"Marvis 额度用尽"的原因：真实钱包往往还剩九成以上。
> v1.11 起这类拒绝的 DSH 码不再是 `QUOTA`（DSH 会把该码的文案覆盖成"当前请求的额度已用尽"），
> 而是 `INVALID_CONFIG`，于是面板上能看到下面这句真正的解释。

- 调大 `budgetDailyTokens`：在加载本插件的 profile 配置里改这个字段。自建 profile 的写法：

  ```yaml
  # <profile>/cordis.patch.yml
  - id: dsh-connect-marvis
    config:
      budgetDailyTokens: 50000000
  ```

  改完重开对应的 `dsh` 进程。这个字段只影响本地闸门，不改 Marvis 侧的真实额度。
- 换 `stateDir`：`MARVIS_STATE_DIR` 环境变量优先级最高，其次 `<DSH_HOME>/marvis`，最后
  `~/.dsh/marvis`。换到新目录后，当天 `usage.json` 从 0 开始。
- `usage.json` 就在当前 `stateDir` 下，默认 `~/.dsh/marvis/usage.json`。
- `node lib/bin.js doctor --json` 会打印当前 `stateDir`、`budget.usedTokens`、`budget.remaining`，先看这个再改。

> 桌面版不要手改 `profiles/desktop` 下的配置来调预算；需要换状态目录时，用 `MARVIS_STATE_DIR`
> 启动桌面版（下次启动生效）。命令行 profile 才直接改自己的 `cordis.patch.yml`。

## 最小验证清单

```bash
cd "H:/DeepSeek Harness/plugins/dsh-connect-marvis"

node lib/bin.js version
# dsh-connect-marvis 0.4.0

node lib/bin.js doctor
# Marvis provider 正常
# Marvis（本机管家）: marvis (1 models)
# 额度读取成功: {"host":"127.0.0.1","port":10123,"reachable":true,"agentReady":true,...}

node lib/bin.js identity
# 四行：账号 / 登录方式 / openid 掩码 / token 到期；exit 0
# 不打印明文 token

curl -sS -o /dev/null -w 'HTTP %{http_code}\n' http://127.0.0.1:10024/marvis/summary
# HTTP 200
```

浏览器侧：

1. 设置 → 插件 → Marvis：六个 tab 都在。
2. 输入框模型选 Marvis：出现 `MB · 9,012,291` 这类胶囊。
3. 控制台 `window.__DSH_BOOT__.entries.find(e => e.id === "dsh-connect-marvis")`：`url` 带
   `plugins/??dsh-connect-marvis/client.js&rev=<rev>`。
4. 直接访问 `/plugins/dsh-connect-marvis/client.js` 得到 404 是正常的；不要拿它判断安装失败。

其余配置项见 [CONFIG.md](CONFIG.md)，用法见 [USAGE.md](USAGE.md)。
