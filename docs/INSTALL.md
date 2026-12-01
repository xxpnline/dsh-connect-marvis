# 安装与升级（v1.20.2）

本插件是 DSH bundle：一个 `package.json` + `cordis.patch.yml` + `lib/`，**没有运行时依赖**
（`dependencies: {}`，只用 `node:` 内置模块 + 全局 `fetch`）。装完即用，不需要额外 `npm install`。

v1.15 起只保留**云端**一条链路：四个 tab（总览 / 模型 / 云端账号 / 诊断），默认只注册
`marvis-cloud` 一个 provider。本机 gateway 的代码仍在仓库里，但默认不注册、界面上没有入口——
没有本机 Marvis 客户端也能用。

- [给别人装](#给别人装)
- [前提](#前提)
- [安装到 DSH Desktop](#安装到-dsh-desktop)
- [安装到命令行 profile](#安装到命令行-profile)
- [装好之后第一次用](#装好之后第一次用)
- [升级](#升级)
- [卸载 / 回退](#卸载--回退)
- [常见问题](#常见问题)

## 给别人装

插件**不包含任何账号**。每个人在自己机器上装完之后，用**自己的** QQ / 微信扫码登录，凭据落在
自己的 `<DSH_HOME>/marvis/cloud-accounts.json` 里，不会互相看到。

要交给别人的只有一个文件：`dsh-connect-marvis-<version>.tgz`（GitHub Release 附件）。
仓库是私有的，所以要么给对方仓库读取权限，要么直接把 tgz 发过去。

```bash
# 自己这边打一个可分发压缩包
npm pack                      # 产出 dsh-connect-marvis-<version>.tgz（约 600 KB）
sha256sum dsh-connect-marvis-<version>.tgz   # 一起发过去，对方可以核对
```

> 从 GitHub 下载：`Releases` 页面的附件。未登录的 `releases/download/...` 对私有仓库返回 404，
> 那是权限问题，不是文件不存在。

## 前提

| 项 | 要求 | 为什么 |
| --- | --- | --- |
| DSH | 0.2.2-rc.5 或更新 | 插件用的是这一版的 slot / provider 契约 |
| Node | `^22.19 \|\| >=24`（`engines.node`） | `node:sqlite` 与全局 `fetch` |
| **装过一次 Marvis 客户端** | 安装目录要还在（**不要求它一直运行**） | 云端通道要两样东西：`%APPDATA%\Tencent\Marvis\electron_data\Network\Cookies`（登录态）和 `<安装目录>\<版本>\win32-native\beacon_napi.node`（出票组件） |
| 浏览器 | Chrome 或 Edge（任一） | 扫码登录会起一个一次性 Chromium 会话去画二维码 |
| 平台 | **仅 Windows** | `dsh.bundle.platforms: ["win32"]`，宿主在安装期即拒绝其他平台；凭据与出票组件的发现路径也只写了 Windows |

**从没装过 Marvis 的机器用不了云端通道。** 出票算法未公开，`beacon_napi.node` 是随客户端发布的
N-API 模块；这是该方案的已知限制（见 `CAPABILITIES-v0.7.md` 的 N1 / N7）。扫码登录本身只需要
浏览器，但**扫码换来的 token 仍然要靠那个 addon 出票**才能发请求。

**v1.19 起，装在哪都能找到。** 出票组件的搜索范围是：`%ProgramFiles%\Tencent\Marvis\Application`、
每个盘符的 `Program Files` 与 `Program Files (x86)`、以及 `%LOCALAPPDATA%\Programs\Tencent\Marvis\Application`
（覆盖官方安装器提供的机器级与用户级两种装法）；每个版本目录下先看 `win32-native\beacon_napi.node`，
找不到就在该版本目录内再向下找三层（客户端换过目录名也不至于失明）。首次扫描结果会缓存到进程退出。

如果还是报 `beacon_napi.node not found`，把环境变量 `MARVIS_BEACON_ADDON` 指向那个文件
（或指向它上面的 `Application` 目录）再重启 DSH：

```powershell
# 例：装在别的盘或别的目录
$env:MARVIS_BEACON_ADDON = 'E:\Apps\Tencent\Marvis\Application\1.60.3600.59\win32-native\beacon_napi.node'
```

桌面版要写进系统环境变量（`setx MARVIS_BEACON_ADDON "..."`）后重启 DSH，因为 Electron 进程
继承的是启动时的环境。

## 安装到 DSH Desktop

桌面版的 `desktop` profile 由 Electron 独占，CLI 改不了它（`profile "desktop" is managed
exclusively by the Electron application`）。三条路，任选：

### A. 图形界面（推荐给不写代码的人）

1. 侧栏 → **插件** → **添加插件**
2. 选 **安装第三方插件**（说明文字：「支持 npm 包、Git 仓库和本地目录」）
3. 输入框填 **tgz 的绝对路径**，例如
   `C:\Users\张三\Downloads\dsh-connect-marvis-<version>.tgz`
   - 也可以填一个**绝对路径的目录**（源码目录）。相对路径会被拒绝。
   - `.tgz` / `.tar.gz` 结尾会被识别为压缩包，其余绝对路径当作本地目录。
4. 装完按提示重启 DSH，或刷新页面。

### B. 让 agent 调插件管理器

```js
plugin_manager({ action: "install_bundle", target: "C:/Users/张三/Downloads/dsh-connect-marvis-<version>.tgz" })
```

插件管理器自带 pnpm，不需要 PATH 上有 pnpm。返回里 `application: failed` 且
`error.code: ambiguous-install` 是已知的 surface 误报——用下面的字节比对确认是否真装上了。

### C. 校验（装完必做）

```js
// 桌面包内容必须与源码构建产物逐字节一致
// 期望：DESKTOP_LIB_MATCH files=<N> mismatched=0
```

或者看界面：**设置 → 模型** 里应出现 **「Marvis 云端（免客户端）」** 一行。

## 安装到命令行 profile

`dsh plugin` 会把剩余参数转发给 profile 目录里的 pnpm，所以 PATH 上要有 pnpm。

```bash
DSH="H:/deepseek/DeepSeek Harness.exe"
BIN="H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"

# 顺序很重要：plugin 必须在 --profile 前面
"$DSH" "$BIN" plugin --profile <profile> add "C:/path/to/dsh-connect-marvis-<version>.tgz"

# 也可以直接指向源码目录（symlink 方式，改完源码重开进程即生效）
"$DSH" "$BIN" plugin --profile <profile> add "H:/DeepSeek Harness/.study/marvis-v051"
```

> **参数顺序错了会假成功。** 写成 `dsh --profile <name> plugin add <包>` 时，`plugin` / `add` /
> 包名会被当成**任务文本**，dsh 静默跑一轮对话并 `exit 0`，看起来装成功了，其实什么都没装。

确认插进去了（应 ≥2：一次来自 `dsh.profile.bundles`，一次来自插件条目）：

```bash
"$DSH" "$BIN" --profile <profile> --dump-config | grep -c dsh-connect-marvis
```

profile 里必须有的 bundle：

| profile 用途 | `dsh.profile.bundles` |
| --- | --- |
| CLI / headless | `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-headless`、`dsh-connect-marvis` |
| Web 控制台 | `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`、`dsh-connect-marvis` |

缺 `@deepseek-ai/dsh-headless` 时 CLI 起来后没有会话调度，表现为一直等不到回答；Web profile 少了
`@deepseek-ai/dsh-web-app` 就没有承载页面的壳。`plugin add` 会自动把 `dsh-connect-marvis` 追加进
`dsh.profile.bundles`，不用手写。

### 把默认模型指向云端

```yaml
# <profile>/cordis.patch.yml
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: marvis-cloud
    model: main-auto
```

不写这段时新会话不会默认用 Marvis（仍走内置 DeepSeek），但在模型选择器里能手动选。

## 装好之后第一次用

每个人都要做一遍——**扫码的是他自己的号**。

1. 侧栏 → **设置** → 左栏最下面的 **Marvis**
2. 打开 **云端账号** tab
3. 点 **「QQ 登录」** 或 **「微信登录」**
   - 二维码会**直接画在这个面板里**（插件自己起一个一次性 Chromium，把回调域名打死，
     再从地址栏读 `code` 自己兑换）。不用复制 URL，也不用在那个页面里刷新。
   - 如果浏览器起不来（比如没装 Chrome/Edge），面板会退回「粘贴回调地址」的输入框。
4. 手机扫码确认。账号立刻出现在列表里，并成为「当前使用」。
5. 或者点 **「从客户端导入」**：直接接管本机 Marvis 已登录的那个账号。
   **导入前先退出 Marvis**——它运行时会独占 cookie 数据库。

装好之后这个账号会：

- **自动续期**：后台每 5 分钟扫一遍，租约过半就续（QQ 60 天、微信 2 小时，两种都实测过）。
  不点任何按钮也会续。
- **自动换号**：某个号积分耗尽（402）、凭据失效（401/403）或被限流（429）时，在**首帧之前**
  换下一个可用账号并重发，对话不中断。被换下的号暂停 5–30 分钟，账号行上显示「暂停 N 分钟」。
  同一轮最多换 2 次（`maxSwitchesPerCall`），换不到就报**原始错误**，不报"池为空"。
- **首帧之后绝不换号**：已经吐出内容再失败，宁可报错也不重发，避免答案被拼接成两段。

## 升级

- **Desktop**：重新下载新 tgz → 插件页「添加插件」再装一次 → 重启/刷新。
  同版本号重装会被 pnpm 跳过，所以升级必须换版本号；如果手工重打包同一版本，
  先删掉 `profiles/desktop/node_modules/dsh-connect-marvis` 再装。
- **CLI profile**：换新 tgz 重装；源码方式（symlink）则重开 `dsh` 进程。
- 版本确认：

```bash
node lib/bin.js version
# dsh-connect-marvis 1.20.2
```

## 卸载 / 回退

### Desktop

插件页里停用（`enabled: false`），或移除已安装插件。**不要手删 `profiles/desktop` 下的文件**——
那些由 Electron 管理，会被下次启动覆盖。

### CLI profile

```bash
timeout 120 "$DSH" "$BIN" plugin --profile <profile> remove dsh-connect-marvis
"$DSH" "$BIN" --profile <profile> --dump-config | grep -c dsh-connect-marvis   # 0
```

如果在 `cordis.patch.yml` 里加过 `- id: dsh-connect-marvis` 的配置段，`remove` 后要一并删掉，
否则 `--dump-config` 里仍有这个 id。

## 授权与商业使用

**源码可见 ≠ 可以商用。** 个人学习、研究、自用、团队内部不收费的部署都可以直接用。
**商业用途或任何直接/间接获利用途（付费部署、SaaS 收费、改名发布、闭源二次分发、以本项目提供付费支持）
必须先取得作者书面授权**，未获授权即属侵权，依法追究。完整条款见仓库根的 `NOTICE.md`；
`LICENSE` 里的 MIT 只覆盖非商业语境。申请授权请开标题以 `[Commercial License]` 开头的 issue。

## 常见问题

| 现象 | 原因 | 动作 |
| --- | --- | --- |
| `execa pnpm ENOENT` | PATH 上没有 pnpm | 装 pnpm，或改用桌面版插件管理器 |
| 装完 `--dump-config` 里数不到 | `plugin` 参数顺序写反了（假成功） | 改成 `dsh plugin --profile <p> add <spec>` |
| **设置 → 模型 里看不到 Marvis** | 装的是 v1.16.0 或更早 | v1.16.0 的 `Config` 形状会让宿主整个目录报「加载提供商目录失败」；升到 v1.16.1+ |
| 点「编辑」卡片是空的，只有一句提示 | 宿主对非内置 provider 只渲染 `advancedHint`（`layoutOf()` 只认 `llm-deepseek` / `llm-pi-ai`） | 正常。WorkBuddy / Qoder 也一样。开关写在 `cordis.patch.yml` 的 `- id: dsh-connect-marvis` 段 |
| `MARVIS_CLOUD_UNAVAILABLE`（提示没有 beacon 组件） | 本机没装过 Marvis，或安装目录被删 | 装一次 Marvis 客户端并登录。装在别处就用 `MARVIS_BEACON_ADDON` 指向 `beacon_napi.node` 或它的 `Application` 目录，然后重启 DSH（v1.19 起会自动扫 `%ProgramFiles%`、各盘的 `Program Files (x86)`、`%LOCALAPPDATA%\Programs`） |
| 换号好像一直在偷偷发生 | v1.21.0 及更早默认开启自动换号，且开关所在的账号池 tab 在 v1.15 已被移除，界面上找不到 | 升级到 v1.22.0+。开关现在在 设置 → Marvis → 云端账号 的账号列表下方，默认关闭 |
| 诊断页多出一行「上次风控」，或每次请求之间明显变慢 | 两件都是 v1.24 的正常行为：窗口落盘是为了让你事后能查到被拦了多久；云端节流默认 2 秒间隔、每分钟 12 次 | 想改节奏：profile 里设 `cloudMinIntervalMs` / `cloudMaxPerMinute`；想彻底关掉节流：`cloudPaceEnabled: false`。这一行只在 7 天内出现过风控时才显示 |
| `MARVIS_RISK_BLOCKED`（403 / `4100404 请求被风控拦截`），或状态行说「凭据被拒、去重新登录」 | 云端把**这台机器**判成了机器流量；账号和 token 都是好的（同一 token 打钱包与续期接口仍是 200）。旧版本把它归成 `MARVIS_AUTH`，文案误导成登录失效，还把好账号打成 30 分钟的「暂停」 | 升到 **v1.21.0+**。之后会显示「风控退避 N 秒」、**不换号**、也不写 auth bench；等退避结束自动恢复。降低命中率：关掉自动换号固定一个账号、别连续发、必要时重启一次 Marvis 客户端 |
| `session event "llm/retry" carries non-JSON-serializable data` | v1.20.0 的 `providerRetryPolicy()` 把 backoff 三个参数嵌在 `backoff` 对象里，宿主原样采用后 `localDelay()` 算出 `NaN`，重试事件过不了无损 JSON 校验 | 升到 **v1.20.1+**；原始错误被这句盖住了，升级后重试会正常发生 |
| 诊断页「出票组件」是红的 | v1.20 起新增的一项检查：找不到 `beacon_napi.node` 时，健康检查不再全绿 | 同上；这一项出现的意义就是不让「八个绿勾配一条发不出去的请求」 |
| 两个子开关（额度/限流）看起来是绿的但点不动 | v1.22.0 把它们在主开关关闭时设成了 `disabled` | 升级到 v1.23.0+。三个开关永远可点，各自带一句说明；主开关关着时子开关的值照样保存 |
| 升级了 Marvis 客户端，插件还在报旧的 `clientVersion` | v1.22.0 及更早把版本号写成常量、addon 扫描按进程永久记忆 | 升级到 v1.23.0+。版本号改为取 `beacon_napi.node` 所在的版本目录，扫描十分钟过期，客户端升级后无需重启 DSH |
| 扫码后账号不出现 | 二维码过期（默认 4 分钟） | 点「取消」重来 |
| 微信账号「当天就过期」 | 微信登录端点只发 **2 小时**租约（QQ 是 60 天） | 不用管：后台心跳会在过半时自动续；也可点「检查登录状态」手动续 |
| `/plugins/dsh-connect-marvis/client.js` 返回 404 | 单包路径本来就不存在 | 真实地址是 `/plugins/??dsh-connect-marvis/client.js&rev=<rev>`，从 `__DSH_BOOT__.entries` 取 |
| `QUOTA` / 「当前请求的额度已用尽」 | 插件**本地**日预算闸（只计新增输入 + 输出），不是 Marvis 额度 | 默认值为 `0` = 不设上限；如果自己配过数字，调大它或改回 `0`；见下 |
| 状态行说「本机 gateway 未运行」 | 装在 v1.15.1 之前的版本 | v1.15.1 起云端模式直接说「云端 N 个账号可用」 |

### 本地预算闸与状态目录

**默认没有本地上限**（`budgetDailyTokens: 0`，v1.18.0 起）。真正的上限是你的账号池里的积分：
用光的时候云端会拒绝，插件随后按自动换号规则换下一个账号。本地计数器（`usage.json`）仍然每天记，
只是不再替你决定"今天到此为止"——这样六本账各自独立的余额才对得上，任何写死的 token 数字都只会
提前拦住你或让你冲过头。

**只计新增输入 + 输出**：缓存读取只记账、不收费（v1.17.0 起）。所以长对话不会因为反复重发上下文
而凭空烧掉预算。

想自己设一个上限（例如只想每天用两百万），把它写成一个正数即可；写 `0` 就是取消。

旧版本留下的 `usage.json` 会在第一次请求时自动迁移：预算计数器从当天的 `input + output` 重建，
`days[date].total` 保持原值（那是真实流量）。迁移后 `budget.rule` 会写成 `"input+output"`。

```yaml
# <profile>/cordis.patch.yml
- id: dsh-connect-marvis
  config:
    budgetDailyTokens: 0      # 0 = 不设本地上限（默认）；正数 = 每天最多这么多 token
    autoSwitch: true          # 关闭自动换号设为 false
    maxSwitchesPerCall: 2     # 0..5
```

`stateDir` 优先级：`MARVIS_STATE_DIR` > `config.stateDir` > `<DSH_HOME>/marvis` > `~/.dsh/marvis`。
**v1.20.2 起它真的搬走全部十类文件**（账号金库、云池、池策略、活动日志、模型目录、`usage.json`、
`budget.json`、限流器、快照）——v1.20.1 及更早只有 usage/budget/limiter/snapshots 跟随，其余六类
仍留在旧目录且不报错。换到新目录后当天 `usage.json` 从 0 开始。

### 配置项在哪改

插件注册的配置表（`Config.toJSON()`）只向宿主暴露**五个 volatile 字段**：
`showReasoning`、`autoSwitch`、`maxSwitchesPerCall`、`budgetEnabled`、`budgetDailyTokens`。
其余字段（gateway 地址、限流参数、`stateDir` 等）要在 profile 的 `cordis.patch.yml` 里写。
宿主对「非内置 provider」不渲染表单控件，只显示一句
「其余字段在 cordis.patch.yml 中，请直接编辑对应段。」——这是 DSH 的设计，不是装错了。

## 最小验证清单

```bash
node lib/bin.js version      # dsh-connect-marvis 1.20.2

# 云端账号是否可用（不会打印 token）
# 端口换成你自己 DSH Web 实例的端口（插件不监听任何端口，路由挂在宿主的 web server 上）
curl -sS http://127.0.0.1:<DSH Web 端口>/marvis/cloud-accounts | head -c 400
# {"ok":true,...,"active":"...","accounts":[{"label":"...","tail":"ORIs","loginType":"WX","expired":false,...}]}

curl -sS http://127.0.0.1:<DSH Web 端口>/marvis/summary | head -c 300
# 里应有 "mode":"cloud" 与 "cloud":{"accounts":N,"usable":N,"active":"..."}
```

浏览器侧：

1. 侧栏 → 设置 → **Marvis**：左栏图标是**蓝色圆角方块 M**（不是通用圆圈），四个 tab 都在。
2. **云端账号**：至少一行账号，每行第二格是 `已用 / 总额`，下面一行到期时间。
3. **总览**：五张卡（云端账号 / 剩余·总额 / 今日已用 / 体检 / 模型），模型卡显示
   「Marvis 省心组合」而不是 `—`。
4. 直接访问 `/plugins/dsh-connect-marvis/client.js` 得到 404 是正常的，别拿它判断安装失败。

其余配置项见 [CONFIG.md](CONFIG.md)，界面说明见 [UI.md](UI.md)，HTTP 契约见
[CONSOLE.md](CONSOLE.md) 与 [CONTRACTS-V2.md](CONTRACTS-V2.md)。
