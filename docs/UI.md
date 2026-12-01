# UI：设置页「Marvis」面板

本文件记录 v0.3 客户端插件的槽位、数据来源、降级规则与 U4 验收证据。U2 交付设置页
（六卡骨架 + SVG 趋势），U3 交付输入框胶囊与模型标签（含 off/paint 实验与真实浏览器
证据），U4 补齐三条数据路由的真实 HTTP 验收、`ui-route-server`/`ui-verify`/`ui-browser`
三个独立脚本与设置页浏览器截图。

## 1. 加载方式

`package.json` 声明：

```json
"exports": { ".": "./lib/index.js", "./client": "./lib/client.js", "./package.json": "./package.json" },
"dsh.client": {
  "platform": "web",
  "inject": ["@deepseek-ai/dsh-client-ui-settings", "@deepseek-ai/dsh-client-ui-conversation"]
}
```

注意 `exports` 必须同时保留 `"."`（服务端入口），否则 web 实例 import 插件会报
`ERR_PACKAGE_PATH_NOT_EXPORTED`，插件整体不加载、boot 图里也不会出现本包。

`lib/client.js` 以 `window.__ModuleLoader__.load({ id: "dsh-connect-marvis", factory(require) })`
注册；`id` 必须与包名完全一致。工厂内无副作用，只 `require('react')`，不引第三方库。

### 1.1 文案来源（不要改 json 指望界面变化）

浏览器端不可能读文件，所以**界面文案以 `lib/client.js` 内的 `COPY` 为准**；
`locale/{zh,en}.json` 是随包发出的**同键同值副本**（C05 会逐键比对键集与值，漂移即红），
服务端 i18n（`lib/i18n.js`）与文档使用后者。要改界面文案，必须同时改 `COPY` 与两个 json。

## 2. 槽位

| 槽位（`name`） | `id` | 说明 |
| --- | --- | --- |
| `settings.section` | `dsh-connect-marvis` | 设置页左侧「Marvis」导航项，`order: 34` |
| `settings.section.icon` | `dsh-connect-marvis` | 与上面同 id 配对的小图标，使用内联 SVG |
| `conversation.input.right` | `dsh-connect-marvis-pill` | 输入框右侧额度胶囊（`order: 4`），点开为锚定面板 |
| `conversation.input.model.label` | `dsh-connect-marvis-model-label` | **替换槽**：宿主那格「模型名 + 推理强度」由本插件渲染。注意宿主会为 `trigger`/`menu`/`option` 三个位置各渲染一次（v1.19 修过），只有 `placement === 'trigger'` 才追加账号尾号 |
| `conversation.composer.dock` | `dsh-connect-marvis-dock` | 输入框下方常驻一行（`order: 12`）：账号健康摘要 |
| `conversation.input.model.options` | `dsh-connect-marvis-model-options` | 模型菜单末尾的账号入口（`order: 20`）：就地切号、触发体检 |

`ctx.slots.register` 的 `name` 必须是槽位键本身，`id` 才是本插件的贡献身份；写错
`name` 只会在浏览器 console 报 `slot "<...>" is not declared`，不会中断加载，因此每个
注册都包 try/catch，并在浏览器验收中要求 `Runtime.exceptionThrown === 0`。

所有注册、定时器与样式注入都在 `apply(ctx)` 中通过 `ctx.effect` 回收。

## 2.1 替换槽规则（`conversation.input.model.label`）

这个槽每次渲染会被按 provider/model 调用多次，注册后宿主那格完全由本插件渲染：

- 属主判断用 **对象**：`props.provider.id === 'marvis'`（不是字符串比较）。
- marvis 行输出 `Marvis · <model.name>`（如 `Marvis · 省心组合` / `Marvis · Smart mix`）。
  Marvis 协议与客户端**没有推理强度档位**（gateway 动作表、`feature.get`、`persona.get`、
  `agent.run` payload、app.asar 字符串均无 effort/深度思考字段，见
  `artifacts/ui-v0.3/u3/recon/MARVIS-EFFORT.md`），所以不声明 `reasoning`、不显示伪造的 `high`。
- **非 marvis 行绝不返回 null**（会让用户的模型名整个消失），必须渲染宿主等效的
  `model.name`，DOM 文本与未注册时逐项全等。
- `__DCM_MODEL_LABEL_OFF__ === true`（仅测试）会跳过注册，用于 off/paint 对照。

## 3. 数据来源

设置页只读以下三条 exact GET 路由（前缀 `/marvis`，由服务端 `lib/web-routes.js` 提供）：

| 路由 | 用途 |
| --- | --- |
| `/marvis/summary` | 额度、预算、账号池、限流、模型与连接状态 |
| `/marvis/snapshots?days=7` | 每日额度快照（**非签到**）折线图 |
| `/marvis/usage-days?days=7` | 近 N 日 token 用量 |

客户端用 `Promise.allSettled` 并行取数；单个失败不清空其它卡片。端点只读本地状态与
Marvis gateway，不会触发 `agent.run`，也不消耗额度。

## 4. 五张卡（v1.15 起；原文为 PLAN §2.5 的六张）

| 卡 | `data-dsh-ui` | 内容 |
| --- | --- | --- |
| 云端账号 | `marvis-card-cloud` | 可用 / 总数（`8 / 8`），点开诊断 |
| 积分 | `marvis-card-credits` | 剩余合计（只累加真读到余额的账号）+ 绿色进度条与总额 |
| 今日已用 | `marvis-card-today` | 计费口径的 token（新增输入 + 输出）；hint 里另给「上限：跟随账号积分」或 `每日上限: …`，以及缓存读取（不收费） |
| 体检 | `marvis-card-health` | 正常 / 提醒 / 异常三个计数，全绿时写「全部正常」 |
| 模型 | `marvis-card-model` | 云端 catalogue 的默认模型名 + 「推理强度：Marvis 未提供」（不是 `—`） |

旧的六张（剩余额度 / 今日已用 / 可用天数 / 账号池 / 限流冷却 / 模型）在 v1.15 里
前四张合并进上面五张，本机 gateway 专属的「限流冷却」整张下线（只有 gateway 模式才有意义）。

数值未知一律显示 `—`，不用 0 冒充；用量趋势用纯 SVG（`polyline` + `circle`），
不引图表库。

## 5. 刷新与降级

- 面板挂载后立即取数，之后每 5 分钟刷新一次；定时器在 dispose 时清除。
- 刷新失败保留上次成功数据，并在状态条提示；首次失败显示 `—`，不清零、不展示错误页。
- 文案走 `locale/zh.json`、`locale/en.json`（键数见 `release-check` 的 `locale-parity`），locale 由宿主 locale service
  决定，取不到时回退 `navigator.language` / `<html lang>`。
- 连接未就绪时仍渲染六卡（额度显示 `—`），设置页不阻塞。

## 5.1 刷新实现

`createPoller()` 是纯函数（注入 `fetchAll`/`schedule`/`clear`），挂载后立即取一次数，
之后每 300000ms 一次；失败回调带 `latest`，组件保留上次成功数据；dispose 时 `stop()`
清除定时器且不再 emit。单测 C10 用假定时器覆盖了这三条。

## 6. 验收边界

U2 只验证「bundle 能投递、能加载、工厂无异常」：

- `--dump-config` 中本插件条目数 `0 -> 1`（真实 dump 每插件三行：注释、`id:`、`name:`，
  条目数按 `^# == dsh-connect-marvis$` 计）。
- boot 图 `entries` 出现 `{ id: "dsh-connect-marvis", url: "plugins/??dsh-connect-marvis/client.js&rev=…" }`。
- 该 combo URL 返回 200 且 body 含 `dsh-connect-marvis`；单包
  `/plugins/dsh-connect-marvis/client.js` 恒 404 属正常。

## 6.1 U3 浏览器证据（headless Chrome + CDP）

- 胶囊：`PILL_TEXT=MB · 9M`、`PILL_LEFT_OF_EFFORT=1`、`PILL_OK=1`、`RUNTIME_EXCEPTIONS=0`。
- 模型标签：`LABEL_TEXT=Marvis · 省心组合`、`LABEL_TITLE=Marvis 未提供推理强度（该服务没有 effort 档位）`、
  `LABEL_OK=1`、`LABEL_TITLE_OK=1`。Marvis 没有 effort 档位，所以这一格显示品牌 + 真实模型名，
  并用 `title` 说明为什么没有强度；也没有按 effort 分支渲染的备选路径。
- off/paint：`OFF_TEXT=["DeepSeek-V4.1-Flash","High"]`、`PAINT_TEXT` 相同、
  `OFF_PAINT_EQUAL=1`、`RUNTIME_EXCEPTIONS=0`。

## 6.2 行数与拆分结论

`factory(require)` 的 `require` 只解析 seed/静态表/已注册包工厂：实测
`require('./sibling.js')` 抛 `client-modules: require("./sibling.js") missed the module table ...`，
所以**不能**按相对路径拆分客户端代码。当前 `lib/client.js` 为 **739 行**（U4 收尾：空态 2 行 + 单槽优先级 2 行），超过
PLAN `:84` 早先的 500 行上限；该上限已不适用于“单入口 + 四槽 + 六卡 + 面板”的形态，
建议 PLAN 上限 750 行（已由 lead 更新）。750 是技术债上限：**U4 完成后应做一次“构建期拆分”评估**
（运行时 `require(./sibling.js)` 已被实验否决，但构建期打包拆分未评估；零依赖约束下需要引入打包工具，
不在 v0.3 范围）。

## 7. U4 验收：三条路由与浏览器

固定环境：`marvis-ui` profile、17801、headless Chrome；全程不动 desktop。

### 7.1 三个独立脚本

| 脚本 | 行数 | 作用 | 输出 |
| --- | --- | --- | --- |
| `scripts/ui-route-server.mjs` | 110 | 真实 `createWebRoutes` + 真实本机数据、临时端口；8 项 | `UI_ROUTE_SERVER_PASS 8/8` + `ui-route-server.json` |
| `scripts/ui-verify.mjs` | 94 | 对运行中的 web profile 做 token→cookie→boot→单包 404→combo 200→三路由→405→403→无 token | `UI_VERIFY_PASS 8/8` + `ui-verify.json` |
| `scripts/ui-browser.mjs` | 156 | CDP 打开真实页面：胶囊、品牌模型标签（title）、设置页六卡、异常 0、off/paint 全等、截图 + 三 bbox | `UI_BROWSER_PASS 7/7` + `ui-browser.json` |

`ui-route-server.mjs` 是中间证据，**不能替代**真实 web profile 集成；`ui-verify.mjs` 的
单包 404 是 client-modules 的预期形状（只有 combo URL 才返回 bundle）。

### 7.2 实测结果（2026-11-23，v0.3.0）

```text
# ui-route-server.mjs
UI_ROUTE_SERVER_PASS 8/8

# ui-verify.mjs（marvis-ui / 17801）
OK boot-entry / single-package-404 / combo-200 / routes-json-200 /
   post-405 / origin-403 / no-token-401 / no-secret-in-routes
UI_VERIFY_PASS 8/8

# ui-browser.mjs
OK pill-capsule / model-label-brand / settings-opened /
   settings-six-cards / no-runtime-exceptions / off-paint-equal / artifacts
UI_BROWSER_PASS 7/7
```

截图：`pill-state.png`、`settings-state.png`；bbox：胶囊 / 模型标签 / 设置面板三处
（见 `ui-browser.json` 的 `boundingBoxes`）。设置页文案实测含「剩余 token 额度 / 今日已用 /
预估可用天数 / 账号池 / 限流状态 / 模型」六类；入口是真实鼠标事件（见 7.3）。

### 7.3 一个真实契约 + 一次错误归因的更正

- 宿主单槽 `conversation.input.model.label` 自带 priority 0 的默认渲染；插件必须用
  **priority -1** 才能 shadow（`lowest renders`）。不写 priority 会抛
  `single slot "..." already has a registration at priority 0`，标签静默回退为宿主文本。
  `lib/client.js` 的注册处已带 `priority: -1` 与注释。
  契约原文见 `packages/client/ui-slots/src/index.ts:795-800`
  （"Cell occupancy clashes only at the exact priority: a different priority shadows"，
  报错文案写 "lowest renders"），`single` 分支在 `:801-804`。

- **更正（2026-11-23 17:04，lead 对照实验）**：本文档早前写"账号菜单/设置导航由 pointer
  事件驱动，`element.click()` 不会展开菜单，必须 `Input.dispatchMouseEvent`"——**这个结论是错的**。
  实测把三个导航步骤（账号菜单、菜单项、设置面板里的 `Marvis`）**全部**换成
  `element.click()` 后仍得 `UI_BROWSER_PASS 7/7`。当时的失败并非事件类型，而是
  **token 被脚本截断**（`grep -o "token=[a-zA-Z0-9]*"` 在 `_` 处截到 7 个字符，真实 43 字符），
  页面因此 401、什么都渲染不出来，被误读成"click 不生效"。
  `ui-browser.mjs` 保留真实鼠标事件无妨（更接近用户操作），但**它不是必要条件**，
  不要把这条当成宿主契约。

## 8. v0.4 五 tab 控制台（2026-11-23；v0.8 起为六 tab）

设置页从「六张卡的单页」升级为 **六个 tab**（v0.8 加「云端账号」）：`总览 / 账号池 / 模型 / 能力 / 云端账号 / 诊断`，
并且第一次有了写能力。

- **读写路由**：`createWebRoutes()` 返回 12 条（11 exact + 1 个 `/marvis` 前缀 404 兜底）。
  只读：`summary / snapshots / usage-days / models / capabilities / diagnostics / routes`；
  动作：`account-use / account-remove / account-test / account-refresh`（仅 POST）。
- **动作守卫顺序**（不可调换）：`isLoopback` → 方法必须 POST → 读体（256 KiB 上限）。
  非回环请求直接 403 且 **store 零调用**；坏 JSON 400；domain 失败（无账号/401/未就绪）返
  **200** 交给界面渲染，只有非 `MarvisError` 才是 500。
- **主题 token**：只允许 `--dsw-alias-*` 里真实存在的 138 个别名。早前用的
  `bg-secondary` / `border-secondary` / `bg-elevated` / `state-info-primary` **不存在**，
  卡片背景透明后成了白底；现在用 `settings-card-fill` / `settings-card-stroke` /
  `bg-layer-2` / `border-l2` / `state-*-primary`。像素级对照见 §9。
- **数字**：一律完整千分位（`9,012,291`），`9M` 只留给图表轴；`avail` 缺失显示 `—`。
- **等待/刷新**：`readAll()` 是六路 `Promise.allSettled`，任一路失败只降级该 tab，不整页报错。

## 9. v0.4 的浏览器验收（本机实跑）

设置面板入口（**必须先展开侧边栏**，否则账号按钮在屏幕外、点击落空）：

1. `[aria-label="打开侧边栏"]`
2. `[aria-label="账号菜单"]`
3. `[role="menuitem"]` 中 `textContent` 以「设置」开头的项
4. `[role="dialog"]` 里文本等于 `Marvis` 的按钮

断言（实测 7/7 通过，产物 `ui-identity-out/settings.png`）：六个 tab 名称、`data-dsh-ui`
以 `marvis-card-` 开头的卡片含 `account`、页面文本含真实昵称与 `oAN1****(28)`、
`Runtime.exceptionThrown` 为 0。

像素级白底取证另用 `visual-proof.mjs`：暗色下面板卡片取到 `rgb(44,44,46)`、
`nearWhite 0.45%`；同一页面注入白 token 的对照组卡片为 `rgb(255,255,255)`、`nearWhite 97.6%`
（对照组证明测量有区分力）。**两个坑**：复用同一 CDP target 时
`Page.addScriptToEvaluateOnNewDocument` 会累积，必须每次 `PUT /json/new` 开新 target；
白 token 的 `<style>` 必须在面板挂载后 append 到 `head` 末尾，前置注入会被主题同优先级规则反超。

## 10. v0.5 账号池控制台

「账号池」tab 从只读列表升级为可操作面板，能力与 workbuddy 的账号 tab 对齐（除签到/积分，见 §5 的不可行清单）：

| 能力 | UI 标记 | 后端 |
| --- | --- | --- |
| 勾选 / 全选 / 全不选 | `marvis-pick-<id>` / `marvis-select-all` / `marvis-select-none` | 纯前端选择态 |
| 批量测试勾选的账号 | `marvis-batch-test` | `POST /marvis/accounts-test-batch` |
| 重新检测本机登录 | `marvis-redetect` | `POST /marvis/accounts-redetect`（读 cookie → 池里有就复用，没有就新增，幂等） |
| 导出（仅掩码） | `marvis-export` | `POST /marvis/accounts-export`，返回 JSON 并由浏览器直接下载（含 token 的导出已按 C-A09 改为 CLI-only） |
| 导入（merge / replace） | `marvis-import-mode` / `marvis-import-file` | `POST /marvis/accounts-import` |
| 活动记录 | `marvis-activity` | `GET /marvis/activity?limit=20`，来源 `<stateDir>/activity.jsonl` |

活动日志三条硬规则：追加式 JSONL；超过 256 KiB 保留后半；**只允许原始类型字段**，`env`/`token`/`deps` 等键
一律丢弃（A09 用例），字符串再经 `scrubText` 抹 UUID 与凭据形状——这正是 v0.2 R12「安全工具自己成了泄漏源」
的同类风险，所以由写入端而不是读取端兜底。

浏览器验收：`node scripts/ui-tabs-check.mjs <token> --port 17801` 会在六个 tab 之后回到「账号池」，
断言 9 个标记齐全且活动区存在（有记录或明确的空态），最后一行 `UI_TABS_PASS 6`（v0.8 起按 `TABS.length` 动态打印）。

## 11. 自动换号策略（v0.5.1）

账号池不再只有"auth 失败换一次"的硬编码规则，而是一份可编辑策略，存在 `<stateDir>/pool-policy.json`：

| 字段 | 默认 | 含义 |
|---|---|---|
| `autoSwitch` | `true` | 总开关，关掉后任何错误都不换号 |
| `switchOnAuth` | `true` | 401/登录失效时换（默认 bench 30 分钟） |
| `switchOnQuota` | `true` | 额度用尽时换（bench 30 分钟） |
| `switchOnRateLimit` | `true` | 429/冷却时换（bench 5 分钟） |
| `maxSwitchesPerCall` | `2` | 单次请求最多换几次（clamp 0–5），防连环换号 |
| `benchAuthMs` / `benchQuotaMs` / `benchRateLimitMs` | 见上 | 该账号被冷却多久 |

三条硬规则：

1. **只在预检阶段换号**：健康检查、`agent_ready`、钱包与额度断言全部成功才发请求；一旦收到第一帧正文，
   后续任何错误都只记失败、绝不换号（否则会把半个回答接到另一个账号上）。
2. **策略文件坏了不能挡住调用**：`readPolicy()` 遇到 `STATE_CORRUPT` 回退默认值；config 里的
   `failoverOn*` 只能收窄策略，不能放大。
3. **每次切换都留痕**：`activity.jsonl` 追加 `{"kind":"switch","from":"bad","to":"good","reason":"MARVIS_AUTH"}`，
   只写账号标签与错误码，不写 token（`appendActivity` 的白名单只收原始类型）。

控制台里对应「自动换号策略」一段：`marvis-auto-switch` 主开关、`marvis-switch-quota` /
`marvis-switch-ratelimit` 两个分因开关（主开关关闭时置灰）、`marvis-pool-stats` 显示可用/冷却中数量。
接口：`GET /marvis/pool` 返回策略与候选账号（`benched` / `benchedUntil` / `benchedReason`，token 一律掩码）；
`POST /marvis/pool-policy` 接收同名字段，未知字段被丢弃、越界值被 clamp。

端到端验证（隔离状态目录）：池里放一个坏 token 账号并设为活动 → 真跑 headless → 健康检查 401 →
自动切到好账号 → 正常回答，坏账号 `benchedUntil = now + 30 分钟`、`lastError.code = MARVIS_AUTH`，
活动记录出现上面那行 `switch`。

## 12. v1.2 面板升级：把服务端已经算好的东西显示出来

v1.1 之前有三块数据服务端一直在算、客户端一直没渲染。v1.2 把它们接上，并且**没有新增任何路由**
（v1.2 时仍然 29 条、18 个写动作；v1.3 的 `capability-lane` 是后来加的第 30 条）——「手动加账号」走的也是现成的 `POST /marvis/accounts-import`，
一行 `accounts` 数组就是一条新账号。

| 面板 | 之前 | 现在 | UI 标记 |
| --- | --- | --- | --- |
| 诊断 | 只显示 `report` 的五个分节，`checks`/`summary` 整块丢弃 | 顶部「体检结果」：`N 正常 · N 提醒 · N 异常` 徽标 + 每项一行（圆点按 level 着色、右侧 detail） | `marvis-diag-checks` / `marvis-checks` / `marvis-checks-summary` / `marvis-check-<id>`（`data-level=ok\|warn\|fail`） |
| 能力 | 只有每组一串 action chip，`rows[].summary`/`risk` 未用 | 每组一张 action 表（等级 / 风险 / 一句话用途）；组里没有 `rows` 时退回 chip 串，不重复两遍 | `marvis-actions-<lane>` / `marvis-action-<action>` |
| 账号池 | `ul` 列表，字段按行堆叠 | 五列表格（选择 / 账号 / 状态 / 接入点（含钱包条）/ 操作），失败账号单独一行红字 | `marvis-account-table` / `marvis-account-error-<id>` |
| 加账号 | 只能复制 CLI 命令自己去终端跑 | 池内联表单（名称 / 主机 / 端口 / token），提交即 merge 导入一行 | `marvis-add-form` / `marvis-add-label\|host\|port\|token` / `marvis-add-submit` |

四条实现约束，都是踩过的坑：

1. **`checks` 必须能在缺失时降级**。旧 gateway 的 payload 只有 `report`，`checks` 不在就整块不渲染，
   `marvis-diag-connection` 等五个老分节一个字都不许少（C20 的 rich fixture 就是这种老形状）。
2. **marker 由 `id` 派生，必须过清洗**。`checkMarker()` 把 `[^A-Za-z0-9._:-]` 换成 `-`，
   否则 `gw:reachable` 这类 id 会带出空白，违反「每屏 `data-dsh-ui` 无空白」的断言。
3. **表单不能让空态变成"只有假按钮"**。C19 原本断言空池屏只有一个按钮；现在空态有
   `marvis-add-submit`（空草稿时 `disabled`）与 `marvis-redetect` 两个，断言改成「恰好两个、顺序固定、
   都有 `onClick` 函数、渲染树里不出现 `onClick`/`onSubmit` 字面」。
4. **vm 里跨 realm**。`tests/client.test.mjs` 在 `node:vm` 沙箱里跑客户端 bundle，沙箱创建的对象
   原型不同，`assert.deepEqual` 会报「结构相同但不是同一引用」——比较对象一律走
   `JSON.stringify`。

表格样式是新增的通用类（`.dcm-table` / `.dcm-td-*` / `.dcm-caption` / `.dcm-sr` / `.dcm-badge-on`），
风险色是 `.dcm-risk-read|write|control`，体检圆点是 `.dcm-check-ok|warn|fail`，表单是
`.dcm-add` / `.dcm-add-grid` / `.dcm-field`。全部走 `--dsw-alias-*` 主题变量，暗色/白底都不用另写一套。

## 13. v1.2 真机复核后的四处修补

v1.2 装到桌面后逐屏截图复核，又抓出四个「测试没覆盖到、但用户一眼能看到」的问题，都在这一版修掉：

| 现象 | 根因 | 修法 |
| --- | --- | --- |
| 账号表「状态」列是个**空的绿方块** | 面板读 `text.active`，但 `active` 这个键从 v1.1 起就没进过文案表（`copy-zh/en.ts` 与 `locale/*.json` 都没有），于是 `.dcm-badge-on` 有底色没字 | 补 `active: "使用中" / "in use"`；`copyKeys()` 与 locale 的逐键比对本来就能抓，只是当时没人渲染到这一格 |
| 概览「用量趋势」x 轴**从新到旧** | `/marvis/usage-days` 返回的是 newest-first（服务端 `src/usage.ts` 明确倒序），`usageDays()` 原样透传 | `format.ts` 的 `usageDays()` 出口按日期升序排一次，图表、测试、以后别的面板都一致；不动服务端排序 |
| 能力表「等级」徽标在窄列里折成「仅观\n测」 | `.dcm-badge` 没有 `white-space` | 给 `.dcm-badge` 加 `white-space:nowrap` |
| 账号表「操作」四个按钮挤成两行、「最近成功: null」 | `.dcm-td-ops .dcm-actions` 会换行；`relativeTime()` 无有效时间戳时返回 `null`，被字符串拼进文案 | 操作列 `flex-wrap:nowrap` + 账号列 `min-width`，`relativeTime(...) || '—'` |

回归测试是 **C41**：断言 `text.active` 是非空字符串且真的出现在账号行里、`usageDays()` 对倒序输入返回升序。
教训写在这里——**「服务端算了但没人渲染」和「渲染了但键不存在」是同一类缺口**：前者靠对照 payload 键名
发现，后者靠逐屏截图发现，两者都要有。

## 14. v1.3 三处「能就地整理」：折叠、同一套表格、一眼体检

v1.2 把服务端算好的结论搬上屏之后，剩下的是三处「看得见但动不了 / 长得不一样」的落差。

| 面板 | v1.2 | v1.3 | UI 标记 |
| --- | --- | --- | --- |
| 能力 | 七组表全展开，页很长；`view` 没有 | 每组标题右边一个折叠按钮，折起的组只留一行说明；页顶出现「已折叠 N 组 · 全部展开」 | `marvis-lane-toggle-<lane>` / `marvis-lane-folded-<lane>` / `marvis-foldbar` / `marvis-fold-count` / `marvis-fold-show-all` |
| 云端账号 | 复用 composer 的 `dcm-mail-table`（`.dcm-mail-switch` 之类），和账号池两套长相 | 换成与账号池同一套 `.dcm-table`：账号 / 状态 / 到期 / 操作；死号条件渲染「重新登录」 | `marvis-cloud-table` / `marvis-cloud-row-<key>` / `marvis-cloud-pick-<key>` / `marvis-cloud-state-<key>` / `marvis-cloud-expiry-<key>` / `marvis-cloud-current-<key>` |
| 概览 | 七张卡，`diagnostics` 一个字没用 | 第 8 张卡「体检」：三个数字 + 最严重那一项的原话 | `marvis-card-health` / `marvis-health-summary` |

三条约束：

1. **折叠是视图偏好，不能假装是能力开关**。插件只调 4 个网关 action（`conversations.create` / `agent.run` /
   `token.wallet` / `token.usage_logs`），`mcp`/`tools`/`browser`/`account`/`misc` 这些组本来就不在调用链上，
   「关掉」它们没有任何东西可关。所以开关只写 `<stateDir>/capability-policy.json`，
   `capabilitiesPayload()` 把它作为 `view.hidden` 回传，**没有任何运行时模块读这个文件**——这一点写进了
   `src/capability-policy.ts` 的文件头，也写进了 `docs/CONSOLE.md` 的 `capability-lane` 一行。
2. **`lane:'*'` 一次写全清**。「全部展开」如果发 N 个 POST，会在同一个 read-modify-write 上互相覆盖，
   最后一个请求赢、其余被吞。所以 `updateLaneVisibility` 接受通配 lane，一次落盘。
3. **概览卡在数据缺失时也必须渲染**。C20 的 rich fixture 里 `diagnostics` 只有 `report`（没有 `checks`/`summary`），
   所以 `healthView()` 返回 `null` 时卡片显示「还没有体检数据」，不能因为少一个字段整张卡消失，
   也不能把 `undefined` 当成 0 画出一个"全部正常"。

服务端只多了一条写路由 `POST /marvis/capability-lane`（第 30 条、第 19 个写动作），
新模块 `src/capability-policy.ts` 的存储纪律照抄 `src/pool.ts`（`readState`/`writeState` 原子写、
未知 lane 丢弃、文件坏了退回「全部展开」而不是让整个 tab 报错）。
样式新增 `.dcm-lane-head` / `.dcm-lane-name` / `.dcm-foldbar` / `.dcm-cloud-switch` / `.dcm-cloud-kind` /
`.dcm-health-ok|warn|fail`；体检卡的三色徽标故意不复用 `.dcm-check-ok|warn|fail`
（那三个类在诊断列表里是**文字颜色**，复用会把字和底一起染）。

> **v1.10 已把这一节的折叠删掉。** 上面第 1、2 条约束是对的，但结论反了：既然没有任何运行时模块读
> `capability-policy.json`，那它连「视图偏好」都算不上值钱——它带来 7 个折叠按钮、一条保存条、两种写入形态、
> 一个模块和一套独立测试，唯一收益是在 559px 里少滚两屏。v1.10 删掉 `POST /marvis/capability-lane`（路由回到 29 条、
> 写动作 18 个）、整个 `src/capability-policy.ts`、`draft.ts` 的三个 lane 函数，七组能力表恒展开，
> 计数改成标题右侧一个独立的灰色 badge（`marvis-lane-count-<lane>`）。详见 §21。

## 15. v1.4 设置要能保存：开关先改草稿，落盘只发生在「保存」

v1.3 的折叠按钮与账号池的三个开关都是点一下立刻 POST。那读起来就是「没有保存按钮」，
而且一次误点就已经改掉了下一轮对话的行为，页面里没有撤销的地方。

v1.4 把**设置**和**动作**分开：账号的测试 / 删除 / 导入仍然点了就发——它们有结论要回来；
而写进文件的设置（换号策略三项、能力分组折叠集合）先在组件里留一份草稿，按「保存」才落盘，
「放弃修改」把草稿丢掉。

| 区域 | 编辑 | 保存 | UI 标记 |
| --- | --- | --- | --- |
| 账号池策略 | 三个开关只改草稿，主开关的草稿值同时决定两个子开关是否可点；开关一行、提交一行（挤成一行时「保存」会被折到第二行，看起来像附注） | 「保存」只提交**真正变了**的字段；「放弃修改」回到磁盘值 | `marvis-auto-switch` / `marvis-switch-quota` / `marvis-switch-ratelimit` / `marvis-policy-dirty` / `marvis-policy-save` / `marvis-policy-discard` |
| 能力分组 | 每个折叠按钮只改草稿；页顶的条同时显示「草稿里有几组折着」 | 保存发**整个集合**（`{lanes: [...]}`），不是逐组 diff | `marvis-lane-toggle-<lane>` / `marvis-foldbar` / `marvis-lane-dirty` / `marvis-lane-save` / `marvis-lane-discard` / `marvis-fold-show-all` |

三条约束：

1. **保存发的是"现在应该是什么"，不是"改了什么"**。折叠保存 `{lanes: [...]}` 整集，服务端整文件重写；
   换号策略仍走原本的 patch 语义，但客户端只把 `dirtyKeys()` 命中的字段放进去。
   两种写法各自对应一个真实约束：折叠若逐组发，N 个 POST 会在同一个 read-modify-write 上互相覆盖；
   策略若整集发，会把并发改过的别的字段一起盖掉。
2. **草稿为 `null` 才代表"没动过"**。React stub 里 `useState` 永远返回 `null`，正好是"没有草稿"，
   所以 `mergeDraft` / `dirtyKeys` / `toggleLaneDraft` / `lanesDirty` 全是纯函数，测试不依赖状态。
   点两下回到原值必须让草稿变空、保存按钮变灰——否则「未保存」会永远挂着。
3. **保存失败要说保存失败**。`pool` / `lane` 两类写入失败时结果行用 `saveFailed`（`保存失败：{message}`），
   不再复用 `actionFailed`（那是「动作失败」，口径不同）。

新增 `src/client/draft.ts`（纯函数）与 `src/client/panels/policy-row.tsx`（策略三联开关 + 保存行），
`capabilities.tsx` 的折叠条抽成 `foldBarRow()`，两个面板都只保留状态机。
服务端只多了一个入口形态：`POST /marvis/capability-lane` 现在也接受 `{lanes: string[]}` 整集写入
（`writeLanePolicy`），路由总数与写动作数都没变（仍 30 条 / 19 个）。

样式新增 `.dcm-dirty`（未保存标记）与 `.dcm-button.dcm-primary`（保存是主操作，不是又一个开关）。

## 16. v1.5 错误、空态与代码质量：让「出错了」也是一句话

这一版没有新功能，补的是「点了之后看不出来发生了什么」的那几处。四处都能用手验。

| 缺口 | 以前 | 现在 |
| --- | --- | --- |
| 失败原因 | `throw new Error('HTTP ' + status)`，页面上只有 HTTP 400 | 解析服务端 `{ok:false,error,message}`，`describeError()` 给 `unknown_action: that is not a route`；非 JSON 的 5xx 截成 160 字原文 |
| 数据加载失败 | `view.error` 从来没被渲染 | 设置页顶部一条 `dcm-banner` + 重试按钮；面板保留上一次好数据 |
| 面板崩溃 | 整页白屏 | `PanelBoundary` 只换掉当前 tab，其余五个照常 |
| 云端改名/删除 | `window.prompt` / `window.confirm` | 自绘 `Modal`（`role=dialog`、`aria-modal`、危险按钮 `dcm-danger`） |

四条约束，改这几处时别绕过去：

1. **错误文本要保真**。`postJson` 只在 `response.ok` 时信 `json()`；失败体先 `text()` 再尝试 `JSON.parse`，
   解析不出来就把原文截断当 message——否则网关返回 502 HTML 时会变成 `Unexpected token <`。
2. **空态要能被区分**。「还没加载」（`dcm-loading` + 转圈）和「真的空」（`EmptyState`）是两种状态，
   云端账号页以前两者都画空表格。
3. **文案插值只剩一个入口**。`formatText(template, vars)` 未知 slot 保留原文、非字符串模板返回空串；
   `src/client` 里任何非注释行都不许再出现 `.replace('{`（`C49` 会扫源码断言）。
4. **文案键必须存在**。`C51` 扫每个面板里的 `text.foo` 并和 `copy-zh.ts` 的键集合比对，同时要求两种语言键集合一致。
   `text.active` 那种「渲染了但键不存在」的缺口在 v1.1–v1.2 之间一直存在，靠截图才看见。

新增原语：`LoadError`（`marvis-load-error` + `marvis-load-retry`）、`Modal`（`marvis-modal-<id>`）、
`EmptyState`（`dcm-empty`）、`PanelBoundary`（`marvis-panel-error`）；`ActionResult` 在宿主传 `onDismiss` 时才渲染
`marvis-result-dismiss`，没传就保持纯文本（不画死按钮）。

样式新增 `.dcm-banner` / `.dcm-loading` / `.dcm-spinner` / `.dcm-empty` / `.dcm-scrim` / `.dcm-modal*`，转圈在
`prefers-reduced-motion` 下停掉；另外补了 520px / 600px 两档响应式（卡片单列、表格行转块、操作列左对齐）。

代码质量：`isRecord` 的 16 份副本合并成 1 份（服务端 `src/util.ts`、客户端 `types.ts`，统一拒绝数组）——
合并时发现只有 `cloud-accounts.ts` 那一份拒绝数组，其余 15 份不拒绝，所以这是修掉一个潜在的形状误判而不是纯搬迁。

## 17. v1.6 部分失败与建议

v1.5 把「整页失败」说清楚了（错误保真 + 失败条 + 错误边界）。这一版补的是**部分失败**：
十路数据里挂了两路，以前看见的是空表，现在看见的是一条点名到路由的黄色提示。同一版顺手把
两个顶到 500 行结构闸的文件拆开，并给体检项补上「该怎么做」。

### 一、逐路失败：数据层不再吞掉一半的成功

| 缺口 | 以前 | 现在 |
|---|---|---|
| `readAll()` | 八个位置索引从 `Promise.allSettled` 里挑，失败项直接变 `null` | 一张 `DASHBOARD_READS` 表（键 + 路径成对）驱动，失败项进 `data.failed`，含 `key` 与服务器原话 |
| 设置页 | 只有整页错误条 | 另有黄色 `PartialLoad` 条：「8 项数据里有 2 项没取到」，展开逐条点名，右侧「重试」 |
| 老服务器 | — | `readFailures()` 对缺失字段返回 `[]`，坏行（`key` 不是字符串）被丢弃 |

marker：`marvis-partial-load`（`role=status`）、`marvis-partial-load-detail`（`<summary>`）、
`marvis-partial-load-<key>`（每条）、`marvis-partial-retry`。

**为什么用原生 `<details>` 而不是状态**：测试沙箱把 `useState` 恒定为 `null`，用状态写的展开态既测不到，
在 shim 下也不会自己打开。原生元素在没有任何 JS 的情况下就能展开，省掉一层状态。

### 二、体检建议：从「是什么」到「该做什么」

`buildChecks()` 的每一项多两个字段：`hint` / `hintEn`。措辞收在 `src/check-hints.ts`：

- `CHECK_HINTS` 是有序表，键就是 check id；`checkHintFor(id)` 对未知 id 返回 `{zh:'', en:''}`，**不猜**。
- 面板把建议折进每行末尾的 `<details class="dcm-check-hint">`，`<summary>` 是「建议」两个字；
  有建议才画，没有就与旧版逐字节一致（`marvis-check-<id>-hint` 为 `null`）。
- 服务端多出的字段对旧客户端是纯增益：它们忽略 `hint`，数组形状没变。

### 三、结构：把顶到闸的两处拆开

| 文件 | 拆分前 | 拆分后 | 做法 |
|---|---|---|---|
| `src/web-routes-actions.ts` | 490 行（limit 500） | 405 行 | `detectMachineAccount` + 六个接口搬到 `src/account-detect.ts`，原文件保留 `export { detectMachineAccount }` 与 `export type { … }` 再导出，既有 import 路径与测试全部照旧 |
| `src/web-routes-console.ts` | 516 行（已红） | 466 行 | 11 条建议文案搬到 `src/check-hints.ts` |

再次导出是刻意的：`tests/v2-routes-validation.test.mjs`、`tests/web-routes.test.mjs`、`tests/v2-routes-order.test.mjs`
都从 `.v2-test/targets/web-routes-actions.js` 取 `detectMachineAccount`。**移动实现而不是移动接口**，
让结构闸松下来而测试面不动。

### 四、新增测试

- `C52` 逐路失败：八路都请求、失败项为 `null`、`failed[0].key === 'models'`、message 保留服务器原话、`readFailures` 对
  `{}` / `null` / 坏行健壮。
- `C53` 黄色条与建议：`PartialLoad` 的句子、逐条 key、重试回调；诊断页有建议的 warn/fail 项画 `<details>`、
  没有建议的完全不画，**ok 项即使带了建议也不画**——真机上十行「建议」把列表撑成两倍高，正常状态不该占这个位置。
- `D01`–`D04` 本机账号检测：昵称优先、同 token 二次检测不重复、无 token、身份探针失败仍能建档。
- `H01`–`H03` 建议表：双语非空且不含 UUID/token、未知 id 返回空、与 `buildChecks()` 双向对齐
  （`check.error` 是抛错兜底，正常输入拿不到，测试里显式跳过）。

## 18. v1.7 结构：一个 405 行的 switch 折成一张表，以及它暴露的静默丢日志

### 一、拆分：按职责，不按 endpoint

`runAction` 原来是一个十五分支的 `switch`，每支二十来行，加上路径表正好 490 行——`verify-struct` 的上限是 500，
也就是说**下一个 action 无法再加入**。v1.7 把它按职责拆开，而不是按 endpoint 拆成十五个文件：

| 文件 | 职责 | 行数 |
|---|---|---|
| `src/web-routes-actions.ts` | HTTP shell：loopback 门、方法门、256KB 体上限、`status policy`、`ACTION_PATHS`、未知 action 的 404 | 405 → **154** |
| `src/account-actions.ts` | 每个动作做什么：十个 `xAction(env)` + `ACTION_HANDLERS` 调度表 | **342** |

拆分的分界线是「错误怎么变成状态码」：域失败是 200、请求形状是 400、其它是 500——这条规则**只在 route 模块里存在一处**。
如果每个 handler 自己写响应，就总会有人把一个「账号不存在」回成 500。所以 handler 只返回 JSON payload，状态码由
`runAction` 统一决定。

加一个 action 的成本从「改 switch」变成「加一行表 + 一条路径」：

```ts
export const ACTION_HANDLERS = Object.freeze({
  'pool-policy': poolPolicyAction,
  'capability-lane': capabilityLaneAction,
  …
} as Record<string, (env: ActionEnv) => Promise<ActionPayload>>)
```

`ActionEnv` 由 `runAction` 构建一次（`{ action, o, body, store, probeHealth, probeWallet }`），handler 不再各自
`new AccountStore(...)`。`maskAccount()` 逐字保留原实现搬进新模块——它是**唯一**允许渲染的账号投影，
`tokenMasked: token ? \`${token.slice(0, 8)}****(${token.length})\` : null`。

### 二、顺带发现的真缺陷：两类操作从来没进过活动流

`appendActivity` 的第一行是白名单闸：

```ts
if (!(ACTIVITY_KINDS as readonly string[]).includes(kind)) return false
```

而 `ACTIVITY_KINDS` 只有 9 项，**`pool-policy` 与 `capability-lane` 都不在里面**。也就是说 v1.3 加的「折叠分组」与
v0.5 加的「换号策略」从上线起就没写过一行日志，而且不报错、返回 `false` 也没人看。实测：

```
KINDS account-add,account-use,account-remove,account-test,switch,account-import,account-export,redetect,snapshot
append pool-policy -> false   capability-lane -> false
```

修法是把两项补进白名单（9 → 11），并且让活动行**把变动的值写出来**。原来 `ActivityRows` 只画 kind 徽标、时间戳
和 `label/tested/added/code/reason` 五个字段——而视图设置恰恰没有 `label`，于是这一行除了徽标什么都没有。
现在按一张有序字段表渲染 `key=value`（`autoSwitch=false`、`lane=token hidden=true`、`lanes=2`），
``data-dsh-ui="marvis-activity-fields-<index>"`` 可断言；没有可显示字段时**不画空 span**。

活动列表本身也搬到了 `src/client/panels/activity.tsx`：它只负责格式化日志行，和账号表格/策略不是一回事。
`ActivityItem` 因此只有一份定义（`accounts.tsx` 改成从 `accounts-parts.tsx` 再导出导入）。

### 三、新增测试

| 测试 | 钉住什么 |
|---|---|
| `A01` | `maskAccount` 只给形状不给 token；无 token 的记录是 `null` 而不是空串 |
| `A02` | 失败信封保留码表原话，**不回显** `detail` 里可能带账号名的原文 |
| `A03` | 策略空 patch 被拒；真改动落盘**并且进活动流**（这条就是上面那个缺陷的回归网） |
| `A04` | 分组折叠的单条形态与整集形态；整集按词汇表顺序落盘；每次保存都记日志 |
| `A05` | `account-use`/`account-remove` 的 ref 校验与返回的池永远掩码 |
| `A06` | 导出拒绝 `includeTokens`；导入报 `added`/`mode` |
| `A07` | 调度表与池动作集合一一对应，五个 cloud 动词不在里面（它们由 `web-routes-cloud` 服务） |
| `C54` | 活动行把变动的值写出来；`pool-policy` 行不再是空行；无可显示字段时不画空 span |

### 四、真机复核后的一处样式调整

诊断行的「建议」原来用 `margin-left:auto` 贴到右边缘，和右侧的 detail 句挤在同一行末端，
窄面板里还会折行。改成跟在 detail 后面的小胶囊：`<summary>` 带 `border` + `border-radius:var(--dsw-radius-xs)`
+ `background:var(--dsw-alias-bg-layer-2)`，展开时（`[open]`）才 `flex:1 0 100%` 占满一行。
折叠状态下十个 check 仍是十行，展开某一条只推开那一条。

路由仍 **30** 条、写动作仍 **19** 个、存储格式没变——v1.7 没有一个新对外接口，动的全是代码结构。


## 19. v1.8 视觉系统：把「一堆 class」换成一套变量

这一版没有新接口、没有新路由、没有新文案键，只动外观与手感。目标是让设置页看起来像一台设备的系统设置，
而不是一张网页表单：**层级靠留白和 hairline 说话，颜色只在表达状态时出现**。

### 一、变量声明在七个根节点上

样式表的前 12 条是设计变量，但**不能只写在 `.dcm-settings` 上**：设置树之外的 slot（输入框胶囊、模型标签、
composer dock、结果行、二维码面板）读不到祖先变量，圆角与阴影会静默变成 `unset`。所以同一组变量在
`.dcm-settings`、`.dcm-panel`、`.dcm-mail`、`.dcm-opt`、`.dcm-pill-wrap`、`.dcm-dock`、`.dcm-result`、`.dcm-qr`
上各声明一次（同一份文本，改一处要改八处——这是这一版唯一"必须同步"的地方）。

| 变量 | 值 | 用在哪 |
| --- | --- | --- |
| `--dcm-font` | `-apple-system, BlinkMacSystemFont, "SF Pro Text", …, "PingFang SC", …` | 所有文本；等宽单独一条 `--dcm-mono` |
| `--dcm-r-sm/md/lg` | `6px / 10px / 14px` | 按钮与输入框 / 条目与分组 / 卡片 |
| `--dcm-shadow-1/2/3` | 三层由浅到深 | 卡片平时 / 卡片 hover / 弹窗 |
| `--dcm-ease` | `cubic-bezier(.32,.72,0,1)` | 所有 180–240ms 过渡 |
| `--dcm-hairline` | `var(--dsw-alias-border-l1)` | 表格、条目、分组的 1px 边框 |

### 二、四处形状变化

1. **Tab strip → 分段控件**：三层结构（容器 border + radius 9px + 3px padding；按钮 26px 高、radius 7px；
   选中态 `settings-card-fill` + `shadow-1` 当滑块）。`role=tab`、roving tabIndex、Arrow/Home/End 一字未改。
2. **三个策略开关 → Toggle 行**：`div.dcm-switch-rows` 里每行左边标签（+ 可选 hint、右边 38×22 轨道）。
   `role="switch"` + `aria-checked`，`aria-pressed` 保留给旧测试；关闭**不再加 `dcm-danger`**——
   这是个语义修正：关闭自动换号不会丢东西，红色应该只属于删除。
3. **连接状态点三态**：`connectionState(summary)` 是纯函数（`shell.tsx` 导出、`__test` 暴露给 C55），
   `ready` → 绿、`no-token`/未知 → 黄、其它 → 红。以前只有「绿/红」两色，全新安装看起来像故障。
4. **卡片按状态染边框**：`Card` 多了 `tone?: 'ok'|'warn'|'fail'|null`，渲染成 `data-tone`，
   CSS 用 `color-mix(in srgb, <state> 45%/55%/60%, var(--dcm-hairline))` 只染边框。总览体检卡是第一个用户。

### 三、三条实现约束（都会在真机上翻车）

- **`useState` 在测试沙箱里恒为 `null`**：视觉组件不能用状态表达"展开/折叠"。诊断页「建议」用原生 `<details>`，
  靠 CSS `[open]` 改布局；`foldBarRow`/`policySwitchRow` 全部从 props 推导。
- **`prefers-reduced-motion` 必须真的关掉动效**：末尾那条媒体查询把 `transition-duration`/`animation-duration`
  归零，并取消卡片 hover 的 `translateY`。动效是装饰，不该在用户要求减少时还动。
- **不要给「关闭」染红**：`.dcm-danger` 现在只改文字色 + 40% 混合边框，整块红底留给真正不可逆的按钮；
  Toggle 关闭态是中性轨道，不是警告。

### 四、新增/修正的样式钩子

`.dcm-switch-rows`、`.dcm-switch-row`、`.dcm-switch-text`、`.dcm-switch-label`、`.dcm-switch-hint`、
`.dcm-switch`、`.dcm-switch-on`、`.dcm-switch-knob`、`.dcm-conn-ok`、`.dcm-conn-bad`、`.dcm-conn-idle`、
`.dcm-card[data-tone]`、`.dcm-check-hint`（胶囊 + chevron）、`.dcm-action-table td.dcm-caption`（12px）。
另外补齐了此前「用了但没定义」的 `.dcm-result-clearable`、`.dcm-cloud-state`、`.dcm-cloud-expiry`、
`.dcm-cloud-row-on`、`.dcm-tab-body`、`.dcm-axis-x`——它们一直是靠浏览器默认值在跑。

### 五、验收

`C55` 覆盖三件事：开关的 `role`/`aria-checked`/`aria-pressed` 三者一致、关闭态不带 `dcm-switch-on`、
`connectionState` 的三种映射与 `null`/缺字段兜底。真机六屏（1572×999）+ 520px 窄屏各看一遍：
分段控件滑块、Toggle 绿钮、体检卡红边框、「建议」胶囊独占一行、趋势柱不再成砖。
测试 1580 → **1581**；路由 30 条、写动作 19 个、运行时模块 47 个、文案 255 键**全都没变**。

## §20 v1.9 活动记录：筛选与翻页是服务端的事

活动记录（`activity.jsonl`）从 v0.7 起就有，但直到 v1.8 它都只能「看最近二十条」：
`GET /marvis/activity?limit=20` 返回轮询页，面板直出。v1.9 给它加了按类型筛选与翻页，
这一节记的是**为什么这些逻辑在服务端**，以及三条向后兼容规则。

### 20.1 先过滤，再切页

`readActivity()` 的返回形状：

| 字段 | 含义 |
|---|---|
| `total` | 整本日志的行数 |
| `matched` | **按类型过滤之后**剩多少行；`offset` 在这个池子里走 |
| `offset` / `limit` | 本次取页的起点与页大小（`limit` 夹在 1..200） |
| `next` | 下一页该传的 `offset`，最后一页是 `null` |
| `kinds` | 整本日志里每种类型各多少行（多的在前，同数按名字排） |

顺序是这套设计里唯一容易写错的地方：`filtered = newestFirst.filter(...)` 必须在
`slice(offset, offset + limit)` **之前**。反过来做（先切二十条再看有没有这个类型）会把
「最近二十条里没有切号」答成「没有切号」，而整本日志里可能有几百条——只看轮询页就会产生这种错觉。

`offset` 与 `limit` 都在服务端夹住（负数/非数字回落 0 与 50），客户端不需要重复校验；
`kinds` 统计的是**未过滤**的全量，所以选中某个类型时「全部」那个 chip 的数字不会跟着变小。

### 20.2 三条兼容规则

1. **没碰过 chip 时，渲染的就是轮询页本身。** `ActivitySection` 的 `page` 是 `null`，
   `activity` 是 `data.activity` 原样对象。旧服务端不返回 `kinds`/`next`，看起来和以前一样。
2. **没有 `kinds` 时退化为本地计数。** `activityKindCounts()` 先读服务端的 `kinds`，
   缺失时才数手上的 `items`。此时 chip 的计数只描述可见窗口——但它仍然出现，下次轮询自然修正。
3. **`next === null` 时不画「加载更多」。** 一个画出来却点不出东西的按钮比没有更糟。

### 20.3 chip 用原始 kind，不用文案键

chip 的标签是日志里的 `kind` 字符串（`account-use`、`pool-policy`……），不是 `text.*` 的键。
新增一种活动类型因此**不需要翻译**就能筛，和行上的徽标是同一条规矩。
只有「全部」「加载更多」「按类型筛选」这三句进文案表（`activityAll` / `activityMore` / `activityKinds`，共 258 键）。

### 20.4 样式钩子

`.dcm-chip` 本来是给 `<code>` 用的内联胶囊（18px、mono、`bg-layer-3`）。把它当 `<button>` 用会带上
浏览器默认边框与字体，所以补了 `button.dcm-chip{ border:1px solid transparent; cursor:pointer;
font:inherit; height:20px; padding:0 8px }` 与选中态 `.dcm-chip-on{ background:brand; color:layer-2 }`。
`.dcm-activity-filter` 给 chip 行单独的上边距，`.dcm-need-space` 是页级错误行的间距。
测试要注意：任何 `data-dsh-ui` 以 `marvis-activity` 开头的元素都会被 C26 当成活动行数——
chip 与「加载更多」因此用 `marvis-actfilter*` / `marvis-actmore` / `marvis-acterror` 前缀，避开这条老断言。

### 20.5 验收

`A10`–`A13`（先过滤后切页、`kinds` 数整本、走到最后一页返回 `null`、日志不存在仍给出分页形状）、
`T52b`（路由层 kind 过滤 + offset 翻页 + 负数回落）、`C56`（`activityQuery` 的四种形态与转义、
整本计数优先、旧服务端退化、零计数不出 chip、选中态与失败页）。

## §21 v1.10 减法：删掉两套「看起来像功能」的东西

v1.9 之前，控制台每一版都在加法：新 tab、新卡片、新表格、新开关。v1.10 是第一次纯减法，
删的全是「点得动但不改变任何东西」或「两个按钮做同一件事」的东西。

### 21.1 删掉能力页的折叠（7 个按钮 + 一条保存条 + 一个模块）

`POST /marvis/capability-lane` 从 v1.3 起就在，写 `<stateDir>/capability-policy.json`。
它的问题不是实现，是**它解决的问题不存在**：

- 网关那 33 个 action 里，插件真正调用的只有 4 个（`conversations.create` / `agent.run` / `token.wallet` /
  `token.usage_logs`），其余 29 个折起来还是展开，对任何行为都没有影响——**`capability-policy.json` 没有任何运行时读者**。
- 七组表在 559px 宽的面板里确实长，但「折叠」把「找一组表」变成了「先想它是不是被折了」。
- 成本是实打实的：7 个 `marvis-lane-toggle-<lane>` 按钮、`foldBarRow()` 五个控件、`draft.ts` 的三个 lane 纯函数、
  一个 125 行的模块、一个 8 条测试的文件、一条路由、一个写动作、两条 `ACTIVITY_KINDS` 白名单项。

删完之后 lane 段仍然是一张 `Section`，只是 `title` 从「按钮」变成了 `laneTitle(lane, count)`：

```tsx
function laneTitle(lane: string, count: number): React.ReactElement {
  return React.createElement('div', { className: 'dcm-lane-head' },
    React.createElement('span', { className: 'dcm-lane-name' }, lane),
    React.createElement('span', {
      className: 'dcm-lane-count',
      'data-dsh-ui': 'marvis-lane-count-' + laneMarker(lane),
    }, String(count)))
}
```

`dcm-lane-head` 是 `display:flex;align-items:baseline;gap:8px`，计数在右侧、颜色是 `label-tertiary`。
**注意 `laneTitle` 返回的是元素而不是字符串**：`Section` 的 `title` 类型是 `React.ReactNode`，
传字符串就只能得到一个纯文本标题，没法把计数单独染灰。

### 21.2 表头复选框替掉「全选 / 全不选」两个按钮

原来表头第一列是 `<th className='dcm-td-pick'><span className='dcm-sr'>选择</span></th>`——一个给读屏用的空壳，
真正的全选在工具栏上，占掉半行。现在表头就是复选框：

```tsx
React.createElement('input', {
  type: 'checkbox',
  'data-dsh-ui': 'marvis-select-all',
  checked: p.allSelected === true,
  ref: function (node) { if (node) node.indeterminate = p.someSelected === true },
  onChange: function () { if (p.onToggleAll) p.onToggleAll() },
  'aria-label': p.text.poolPickAll || 'Select all',
})
```

**`indeterminate` 只能通过 DOM 属性设**，React 没有对应的 prop，所以必须走 `ref` 回调；而且它不在
`checked` 的三态里，测试沙箱的 `ref({...})` 会拿到一个假节点，C58 就是这么断言的
（`ref({indeterminate:false})` 之后 `indeterminate === true`）。

### 21.3 删「刷新额度」，保留路由

`account-refresh` 与 `account-test` 在 UI 上产出几乎一样的结果行，但 `account-test` 是它的**超集**：
多返回 `agentReady`、并且 `markOk` 会写回 wallet。所以只删客户端的 `marvis-refresh-account-<id>` 按钮。

**服务端 `POST /marvis/account-refresh` 保留**：它在 `docs/CONTRACTS-V2.md` 里被标成 FROZEN
（`:40` 的表格与 `:377` 的 `### C-A06`），删了会破坏契约版本号。这是「UI 冗余」不等于「接口冗余」的例子。

### 21.4 三处「没有入口」的功能补上

| 功能 | 之前 | 现在 |
| --- | --- | --- |
| 导入账号 | `<input type=file>` 直接渲染，没有 label，用户点不到 | 「选择文件…」按钮 `click()` 那个 input；input 保留但 `hidden:true`，`marvis-import-file` marker 不变（C29 仍断言它存在） |
| 复制诊断 | 诊断页 0 个按钮，用户报障只能截图 | 「复制诊断信息」：`diagnosticsText()` 生成 `marvis diagnostics · v1.10.0\n{...}`，优先 clipboard API，退化 `textarea + execCommand` |
| 导出日志 | 活动流只能滚，不能带走 | 「导出日志」：`downloadActivity(rows, now)` 产出 `marvis-activity-<YYYY-MM-DD>.json` |

`diagnosticsText()` 放在 `src/client/format.ts` 而不是 `diagnostics.tsx`：它是纯函数（payload → 字符串），
与 `formatText` 同类；测试可以直接调，不需要渲染。**`useState` 必须放在 `DiagnosticsTab` 的所有早返回之前**——
我先写成 `if (!report) return EmptyState()` 之后再 `React.useState`，React 会报 hook 顺序不一致（沙箱里
`useState` 恒 `null`，所以这条在测试里不炸，但真机会炸）。

### 21.5 趋势图补中间刻度

原来 X 轴只有首尾两个日期，两天有数据时中间是一大片空白。新增 `trendTicks(count)`：

```ts
export function trendTicks(count: number): number[] {
  if (count <= 1) return count === 1 ? [0] : []
  if (count <= 2) return [0, 1]
  var stride = Math.ceil(count / 6)
  var ticks: number[] = []
  for (var i = 0; i < count; i += stride) ticks.push(i)
  var last = count - 1
  if (ticks[ticks.length - 1] !== last) {
    if (ticks.length > 1 && last - ticks[ticks.length - 1] < stride / 2) ticks.pop()
    ticks.push(last)
  }
  return ticks
}
```

两条规则值得记住：**末日一定在里面**（否则 30 天的图最后一个刻度可能是第 28 天），
**末两个刻度不能挨着**（否则最后两天会挤成两个重叠的标签）。刻度画在 SVG 里（`<text data-tick>`）而不是
下面的 flex 轴行里——SVG 内部可以用 `x=barCenter` 精确对齐柱子，flex 行只能用 `space-between` 碰运气。

### 21.6 样式新增

- `.dcm-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 8px}` +
  `.dcm-section-head>.dcm-section-title{margin:0}` —— 标题右侧放按钮（活动页的「导出日志」）。
  **这个类是这次唯一的样式 bug**：我先加了 `dcm-section-head` 却忘了写样式，真机截图里「导出日志」掉到了标题下一行。
- `.dcm-lane-count{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;font-size:11px}`。
- `.dcm-axis-tick{fill:var(--dsw-alias-label-tertiary);font-size:9px}`。

### 21.7 验收

`C42`（改成「每组恒画表 + 计数是独立 badge」）、`C58`（三态复选框的 `indeterminate`）、
`C59`（`diagnosticsText` 的四种输入 + `downloadActivity` 的文件名 + 两个按钮存在）、
`C60`（`trendTicks` 的六种输入 + 两天数据的 `data-tick` 数量）。

## §22 v1.12：把 workbuddy 的「行」搬过来

这一节记的是 13 张实拍图 + 反解出来的 129808 字节 CSS 里真正可复用的部分。原图在
`H:/AI-Work/dsh-home/attachments/v1/objects/<sha 前两位>/<sha256>`（m11647–m11671 十三个 ref），
反解出的样式表在 `H:/DeepSeek Harness/.dsh-tmp/r34/workbuddy.css`。

### 22.1 一句话结论

workbuddy 的控制台**没有表格**。所有列表都是一条 `1px` 边框的块，行与行之间只有一条 `border-top`
发丝线；页头是一个图标 + 标题 + 一行 12px 灰字；tab 是六张能按的卡片，不是一条分段控件。
v1.12 把这四件事照搬了过来。

### 22.2 四条必须照抄的硬规则

1. **`minmax(0,1fr)` 不是可选项**。裸 `1fr` 的「最小内容宽度」会把整行撑宽，`text-overflow:ellipsis`
   永远不触发。workbuddy 的注释逐字写了这一点，我是先在 marvis 上踩过才信的。
2. **同一行的右侧轨必须给固定 px**。行和表头是**两个** grid 容器，`auto` 会各算一次固有宽度；
   workbuddy 实测在 820px 宽时错位 76px。
3. **选中态只换颜色，不加粗不抬升**。`LIGHTNESS carries the state, not thickness`。边框永远是 1px。
4. **不要给列表用自己的卡片样式**。一张表 = 一个边框块；二十个带阴影的卡片连在一起读起来像噪声。

### 22.3 页头栅格的坑

```
.dcm-head{grid-template-columns:auto minmax(0,1fr) auto}
.dcm-head-mark{grid-column:1;grid-row:1 / span 2}
.dcm-head-text{grid-column:2}
.dcm-head-refresh{grid-column:3;grid-row:1 / span 2}
```

三处 `grid-column` **必须全写**。第一版只写了 `grid-row`，Grid 的自动放置算法先安置跨两行的元素，
于是刷新按钮占了第 2 列、标题被挤到第 3 列，截图里是「M 方块 → 刷新 → 标题」。
探针 `probe-head.mjs` 打印 `cols: "30px 454px 43px"` 与每个子元素的 `gc`，一眼能看出来。

### 22.4 tab 卡片的列数

`repeat(auto-fit,minmax(116px,1fr))` 在 552px 宽里排成 4+2，两行宽度不齐。
写成 `repeat(3,minmax(0,1fr))` 才是 3×2 的整齐网格。**六个 tab 是固定的**，所以写死三列没有代价；
如果以后 tab 数会变，要改成按 `ceil(n/2)` 算列数。

### 22.5 列表合并成一个块

```css
.dcm-list{display:flex;flex-direction:column;gap:0;border:1px solid var(--dcm-hairline);
          border-radius:var(--dcm-r-md);background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.dcm-list>.dcm-item{margin-bottom:0;border:0;border-radius:0;background:transparent;box-shadow:none}
.dcm-list>.dcm-item+.dcm-item{border-top:1px solid var(--dcm-hairline)}
```

`gap:0` 是故意的：分隔线由 `border-top` 提供，`gap` 会和它叠出一条空隙。
行高从 41px（`padding:8px 12px` + 卡片）收到 32px（`padding:6px 12px`），一屏多出三条。

### 22.6 颜色语义

- `dcm-badge-on` 是**绿色实心**，等于「正在用」。云端页的 `已过期` 原来也用了它，截图里是绿油油的，
  已改成 `dcm-badge-warn`。
- `dcm-danger` 是红字 + 40% 红边框，只给「删除」这种不可逆动作。
- 风险等级用 `dcm-risk-read/write/control`，跟徽标分开：徽标说「这是哪一档」，文字说「能干什么」。

### 22.7 验收

- `node --test tests/client.test.mjs` → 56/56（C43 已改成断言行列表结构）。
- 九闸 `ALL_GATES_OK 23:44:34`。
- 真机：`H:/DeepSeek Harness/.dsh-tmp/r35/shots/` 下的 `tabs2-crop.png`（3×2 卡片）、
  `acc2-crop.png`（三行账号）、`cloud-rows3.png`（云端两行 + 琥珀色过期徽标）、
  `activity6.png`（整块日志）、`diag2-crop.png`（标题行右对齐的复制按钮）、`models-crop.png`。

## 23. v1.13：状态行说真话，说完整的话

### 23.1 一个字段，两种失败

状态行原来只有本机探针一个信息源。本机 gateway 不可达就染红，写「gateway 不可达」——
可用户可能正在用云端通道（`marvis-cloud`），此时那句红字是**误导**：它描述的是另一条路。

改法是给 `/marvis/summary` 加一个顶层 `cloud` 字段：

```json
"cloud": { "accounts": 2, "usable": 1, "active": "374083…E617" }
```

`usable` 是**未过期**的数量。控制台据此把 `unreachable` 分成两种情况：

| 本机探针 | 云端可用 | 文本 | 圆点 |
|---|---|---|---|
| `ready` | — | 已连接 | 绿 |
| `unreachable` | `usable > 0` | 本机 gateway 未运行 · 云端 N 个账号可用 | **黄** |
| `unreachable` | `usable === 0` | gateway 不可达 | 红 |
| `auth` | `usable > 0` | 本机凭据被拒 · 云端 N 个账号可用 | **黄** |
| `auth` | `usable === 0` | 鉴权失败 | 红 |
| `no-token` / `unknown` | — | 未找到凭据 / 未知状态 | 黄 |

**为什么 `auth` 也算**：真机复核时本机 gateway 返回的是 401 而不是拒绝连接，状态行写着「鉴权失败」——同一个谎的另一种拼法。
两种本机失败都只说明这条通道不能走，但**必须用两句话**：「未运行」与「凭据被拒」是不同的事实，共用一个词就是新的误导。

**关键设计：`state` 不变，只降 `className`。** `connectionState()` 仍然如实返回 `unreachable`
（那是本机探针的事实），颜色才是「这一屏整体健康度」的表达。把 state 改成 `ready` 才是撒谎。

### 23.2 错误也要有年龄

账号池的错误行原来写「最近错误: MARVIS_UNREACHABLE · …」，没有时间。用户昨天的失败
今天看着像刚刚发生——这是**另一种撒谎**，只是方向相反。

规则：

- `errorIsStale(at, now)`：`at` 缺失/不可解析 → `false`（不猜）；`now - at > 1h` → `true`。
- 陈旧的行加 `.dcm-pool-error-stale`（`label-tertiary` 灰）与 `data-stale="1"`；
- 文案尾部拼 `relativeTime(at, text, now)` 已有的相对时间（`1 天前`）；
- **没有 `at` 的老记录一律当新错处理**（红字、无时间）——降级一个不知道年龄的错误是不诚实的。

选中的账号如果带着错误，徽标从绿转琥珀：绿表示「池里选中」，不表示「通道可用」。

### 23.3 测试为什么盯这些

`C61`/`C62` 断言的全是**组合态**（state × cloud × at），因为这三处 bug 都不是单值错误：

- `C61` 断言 `connectionState` 在 `{state:'unreachable', cloud:{usable:1}}` 下 **state 仍为 unreachable**
  但 class 是 `dcm-conn-idle` —— 防止下一个人「顺手」把 state 也改了。
- `C62` 渲染三行（2 分钟前 / 1 天前 / 无 `at`），断言 `data-stale` 与相对时间文案，
  并且断言无 `at` 的行**不含** `'undefined'`。

`T03b` 的四个坑见 `docs/CONSOLE.md` 的 v1.13 摘要，其中最后一条最值得记：
**`createWebRoutes` 不传 `home` 时会去读开发机真实的 `~/.dsh/marvis`** —— 测试看似在测夹具，
其实在测本机的金库。

## §24 v1.14 插件图标：由 Host 内联，不是运行时请求

设置 → 插件列表里那一行原来只有文字，因为 `package.json` 既没有顶层 `icon`，也没有 `exports["./icon"]`。
补上之后整条链路是：

1. **清单声明**：顶层 `"icon": "icons/dsh-connect-marvis.svg"`（相对清单目录）。
2. **Host 校验**（`dsh-app-boot` 的 `iconOf()`）：必须相对路径；`realpath` 必须留在包目录里；
   必须普通文件；**上限 256 KiB**；扩展名必须在 `.svg / .png / .jpg / .jpeg / .webp` 之内。
   任何一条不满足都不报错崩掉，而是回退默认图 —— 这类失败在界面上是沉默的，改完必须肉眼确认。
3. **内联**：Host 读成字节，拼成 `data:<mediaType>;base64,…` 交给前端，前端直接 `<img src>`。
   所以**没有运行时请求、没有相对路径解析**，图标随包走。
4. **列表标题**：`dictionariesOf()` 读同级 `locale/*.json` 的 `meta.title` / `meta.description`
   （必须是非空字符串），没有就回退 `package.json.name`。

### 画的时候守的几条

- **128×128 viewBox**，圆角方块 28px 半径、四周留 4px。邻居 minimaxcode 是 48×48 的 `./icon.svg`，
  trae / workbuddy 是 `icons/*-128.png` —— 两种做法 Host 都吃，这里选 SVG（矢量、体积 600 字节）。
- **字母用 `<path>` 画，不用 `<text>`**，避免字体替换。`M` 用 `stroke-linecap/linejoin: round`
  的折线，20px 下仍能认出。
- **颜色跟邻居对齐**：`#1D4ED8 → #0EA5E9` 对角渐变，和 minimaxcode / workbuddy 那排高饱和蓝紫同调。
  没采用 Marvis 官方的黑底 + 红围巾剪影：缩到 20px 会糊，红黑在邻居里也突兀。
- **不做 glow / 投影 / 高光 / emoji**；渐变 id 用 `marvis-tile` 避免和别人撞。

### 配套的两处易漏点

- `scripts/release-check.mjs:26` 的 `EXPECTED_FILES` **逐项比对顺序和长度**，加 `icons` 必须同时改它，
  否则 `manifest-files` 直接红。
- `C05` 断言 `copyKeys(locale)` 与 `Object.keys(locale文件)` 完全相等。`meta` 不是内联字典的键，
  所以 C05 要过滤它；同理 `dump-copy.cjs --write` 重写文件时必须把 `meta` 合并回去，否则下次同步就抹掉。

### 验收

- `node scripts/release-check.mjs` → `PASS manifest-files entries=6`、`PASS locale-parity keys=257`、`RELEASE_OK 9`。
- 装到桌面后刷新设置：插件列表里 Marvis 一行出现蓝渐变 `M`；点开详情页卡片也是同一张图。
- 缩到行内尺寸（约 20px）时 `M` 仍可辨；亮/暗两个主题下都不糊。

## §25 v1.15：只剩云端，账号页看得见"现在用谁、还剩多少"

这一版把面板从「六个 tab 的混合体」改成「四个 tab 的云端正脸」。用户的三句话：

> 1加个模型，并在云端账户那边显示当前在用哪个账号，每个账号还有多少积分。2接受。3行

第 2 条是接受上一轮提的方案，第 3 条说的是布局要「行」而不是表。所以这一版不是加功能，
是**把产品面收窄到它真正在做的事上**：这个插件的存在理由是「不用装 Marvis 客户端也能用云端账号」，
本机 gateway 那一半在默认安装里从来没有被用过。

### 为什么敢删 tab

判断依据是「有没有人可能用得着」，而不是「代码还能不能跑」：

- **账号池**：它管的是本机 gateway 的 token 缓存。`cloudOnly` 下 gateway provider 根本不注册，
  这些账号永远不会被用到。删。
- **能力**：它列的是本机 gateway 的 31 个 action。同理。删。
- **代码全留着**：`AccountsTab`、`CapabilitiesTab`、`src/adapter.ts`、`src/pool.ts` 一个文件没删。
  `cloudOnly:false`（config 或 `MARVIS_CLOUD_ONLY=0`）就整套回来，包括那三个 tab。
  删的是**入口**，不是能力——一个装了用不上的 tab 比没有这个 tab 更糟，因为它承诺了一件做不到的事。

### 五个卡片，只有两处是新东西

| # | id | 主数字 | 变了什么 |
| --- | --- | --- | --- |
| 1 | `cloud` | `可用 / 总数` | 新。hint 说当前用哪个尾号 |
| 2 | `credits` | 合计剩余积分 | 新。进度条 `marvis-bar-credits`，hint 报「总额 · 读到 N/M 个」 |
| 3 | `today` | 今日已用 | 不变（本地日闸，不是 Marvis 额度） |
| 4 | `health` | 体检结论 | 不变 |
| 5 | `model` | 当前模型 | 不变 |

`walletTotal()` 的取舍：**只累加 `ok === true` 的行**。一个读失败的钱包若按 0 计，总数会变小
而百分比看起来还正常——那是最坏的一种错，因为它静默地把"没读到"说成"用掉了"。所以分母只算
真正回答了的账号，hint 里明写 `answered / total`；一个都没读到时 `percent` 是 null，
进度条整个不画（`ProgressBar` 对 null 不出条）。

被删的四张卡：`balance`（本机钱包）、`days`（预估可用天数）、`rate`（限流）、`account`（本机登录账号）。
它们的数字在云端模式下永远是空的或 `—`，摆在那里只会让人以为插件坏了。每日额度快照折线也删了，
理由一样：`/snapshots` 读的是本机 gateway 的 `snapshots.json`。

### 账号行：第二格从一格变两行

```
[●] 昵称 / openid 尾号          12,345 / 50,000        [在线]  [当前]      [重新登录] [改名] [删除]
                                2026-12-27 到期
```

- 第一格还是那个可以点的圆点 + 名字（`marvis-cloud-pick-<key>`），点一下切号。
- 第二格 `dcm-pool-credit-cell` 是 **flex column、右对齐、gap 2px**：上面 `marvis-cloud-credit-<key>`
  是「剩余 / 总额」，下面 `marvis-cloud-expiry-<key>` 是到期日期。原来这里只有日期，加一格
  不需要动栅格——`dcm-pool-row` 的三条轨道宽度不变。
- 读数失败时上面那行是 `—`，不是 `0 / 0`。
- 列表上方一行 `marvis-cloud-now`：「当前使用 <尾号>」；一个都没选中时说「还没有选中账号」。
  这行用 `display:flex; align-items:baseline; gap:6px`——**不写 flex 就会像 v1.9 那次
  活动行一样挤成一串**，C57 的通用规则（设了 gap 必须有 flex 容器）会抓。

### 活动记录搬到云端页

账号操作本来就在云端页发生，活动记录跟着过来比留在「账号池」合理。复用的是 `ActivitySection`
（v1.9 写的，带种类筛选、翻页、导出），一行没改。

### 诊断：两条路径、一张表

`buildChecks()` 现在按 `cloudOnly` 分叉，但**共享的三项只有一份实现**（`sharedChecks()`）：

| 来源 | 云端模式 | 本机模式 |
| --- | --- | --- |
| 云端（`cloud-checks.ts`） | `cloud.vault` `cloud.usable` `cloud.renewal` `cloud.credits` `cloud.active` | — |
| 共享 | `budget.over` `state.dir` `models.count` | 同左 |
| 本机 | — | `gateway.reachable` `gateway.agentReady` `auth.source` `wallet.fresh` `limiter.consecutiveRateLimits` `snapshots.age` `accounts.empty` |

`cloudVerdicts(facts)` 的第一行是 `const cloud = facts ?? null`：`BuildFacts` 缺席等同于读失败，
绝不等于"金库看起来没问题"。手写 facts 的测试最容易漏这个字段，漏了就会得到一句假的"一切正常"。

### 测试怎么钉住"只留云端"

- `T08b`：`cloudOnly:true` 时 id 集合**严格等于**那 8 项，且一个 `gateway.*` 都没有。
- `U57b`：默认 `apply(ctx, {})` 只注册 **3** 处，provider 是 `marvis-cloud`；`cloudOnly:false` 时
  adapter 的 providers 是两个。
- **坑**：`normalizeConfig` 是 21+ 字段白名单，**不透传 `cloudOnly`**。所以测试里
  `makeContext` 必须在 `normalizeConfig` 之后手动盖章，否则 `cloudOnly()` 永远落到 env 分支
  （测试 env 是 `{}`）→ 默认 true → T08/T12 会莫名其妙找不到 gateway 检查项。

### 接口与数字

- 路由 29 → **30**（`GET /marvis/cloud-wallets`），写动作仍 18 个。
- 运行时模块 47 → **49**（`cloud-wallet`、`cloud-checks`），导出面 46/332 → **48/341**。
- 文案 256 → **261** 键（`cloudNowUsing` `cloudNowNone` `cloudCredits` `cloudUsableLabel` `modelsCloudTitle2`）。
- 测试 1613 → **1595**（1594 pass / 0 fail / 1 skip），测试文件仍 67。
- 存储格式没动：`cloud-accounts.json` 一个字段都没加；积分是每次读端点算出来的，不落盘。

### 验收时要肉眼看的三处

1. 账号行第二格是不是两行且右对齐（`dcm-pool-credit-cell` 忘了 `flex-direction:column` 就会变成
   「12,345 / 50,0002026-12-27」挤成一行）。
2. `当前使用 <尾号>` 那行有没有被 `dcm-caption` 的 margin 顶开。
3. 一个账号都没选中时，`cloud` 卡的第一格是不是写 `0 / 6` 而不是 `—`（`usable` 为 0 但总数不为 0）。

## §26 v1.15.1：三处测试看不见的真机缺陷

三处都是"代码仍按旧世界写"——v1.15.0 的测试（1594 条全绿）一条都抓不到，只有截图能抓。

### 1. tab 条换行

`.dcm-tabs` 的 `grid-template-columns:repeat(3,minmax(0,1fr))` 是六 tab 时代写死的。四个 tab 里第
四个掉到第二行，真机 `TAB_RECTS` 是 `[["总览",604,264,180],["模型",790,264,180],["云端账号",976,264,180],["诊断",604,307,180]]`
——前三个 y=264，第四个 y=307。

改成 `repeat(4,minmax(0,1fr))`。**没有用 `auto-fit`**：`grid-template-columns:repeat(auto-fit,minmax(0,1fr))`
配零最小值会把所有 tab 塞进一行（零宽也能放下），要到第六七个才换行，等于把"加 tab 时忘记改列数"
这件事推迟到某天莫名其妙挤成一坨。固定四轨的代价是加 tab 时必须改这一行——那正是应该被提醒的时刻。
测试侧无人钉死 `repeat(3`；C57 的通用扫描器见 `display:` 就跳过整条规则，所以也不会误报。

### 2. 模型卡恒 `—`

卡片 `value` 只认 `summary.selection`（服务端从 URL 参数回显）或 composer 的实时选择。云端模式下
两者都空，于是永远 `—`。**不是 v1.15 的回归**（v1.14 同样），但用户要"加个模型"，一个空卡片等于没加。

新增纯函数 `cloudDefaultModel(catalogue)`（`src/client/panels/overview.tsx`）：

- `catalogue.defaultModel` 是字符串 → 在 `models[]` 里按 `id === wanted` 找，返回它的 **`name`**；
- 找不到 / 没有 defaultModel → 回退第一个 `default === true` 的行的 `name`；
- 都没有 → `null`（卡片保持 `—`）。

**绝不回退到 `id`**：`main-auto` 是发给模型的标识，不是给人看的名字。写这条测试时先按"id 兜底"
实现，C63 立刻报 `'x' !== null` —— 一个没有 `name` 的行会把裸 id 顶到卡面上。修法是 `name` 为空
直接 `continue`。

数据源是 `data.models.cloud`（`GET /marvis/models` 的云端段，`defaultModel` 真机是 `main-auto`，
对应 `Marvis 省心组合`）。**容忍 `cloud` 缺失**：C20 的 `rich` fixture 只有本机 `models` 段，
C25 第一段的 `data` 连 `models` 键都没有，两者都必须继续渲染 `—`。回填出来的 selection 带
`source: 'default'`，和 composer 的 `'client'` 区分开。

### 3. 状态行与诊断页在说本机 gateway

`connectionText()` 只会形容本机 gateway（`ready`/`no-token`/`unreachable`/`auth`/
`agent-not-ready`）。云端模式下调用的探针本机根本不跑，所以"本机 gateway 未运行 · 云端 4 个账号可用"
里前半句是噪音。诊断页更明显：限流段、gateway 地址、可达性、agent 就绪、凭据来源、掩码 token
六行在描述一个插件从不调用的东西。

**做法是让服务端报事实、客户端据此改口**，而不是客户端自己猜模式：

- `src/web-routes-summary.ts` 的 `base` 加 `mode: cloudOnly(o.config, o.env) ? 'cloud' : 'gateway'`。
  客户端没有第二个可信来源，猜出来的模式会在"config 与 env 打架"时与服务端不一致。
- `connectionText()` 最前面加云端优先分支：`summary.mode === 'cloud'` 时，`usable > 0` 返回
  `cloudOnlyOk`（「云端 {n} 个账号可用」），否则 `cloudOnlyNone`（「云端没有可用账号，去
  「云端账号」页扫码或导入」）。**`cloudFallback` / `cloudFallbackAuth` 原文未动**——C61 拿它们
  本身做期望值，改值会连带改语义。
- `DiagnosticsTab` 按 `summary.mode === 'cloud'` 分叉：连接段改报 `marvis-diag-cloud-accounts`
  （`usable / accounts`）与 `marvis-diag-cloud-active`（当前账号尾号，没选中时说"还没有选中账号"）；
  限流段整段不画；模型数改取 `CLOUD_MODELS.length`（`data.models.cloud.models.length`），
  不是 `report.models.length`——后者是本机 gateway 的工具列表，云端恒 1。
  没有 `summary.cloud` 的旧 fixture（C38、C53 后段）继续走本机分支。

### 顺便修掉的一个真缺陷

`normalizeConfig` 是固定字段白名单，`cloudOnly` / `cloudEnabled` 这两个**显示开关**不在里面
（这是故意的：它们不是 adapter 设置）。后果是 `src/web-routes.ts` 的 `context()` 归一化之后
这两个键消失了，`cloudOnly(o.config, o.env)` 只能落到 env 分支——而 `src/index.ts` 的 `apply()`
读的是合并后的**原始**输入，两处一直不同源。也就是说 README 承诺的"把 `cloudOnly` 设成 false
就全回来"在路由层只有环境变量管用。

修法：`context()` 归一化后把原始 `cloudOnly`/`cloudEnabled` 盖章回去（非 `undefined`/`null`
才盖）。T02c 同时钉两种模式：显式 `cloudOnly: false` → `'gateway'`，默认 → `'cloud'`。

### 接口与数字（v1.15.1）

- 路由仍 30 条、写动作 18 个、运行时模块 49、导出面 **48 模块 × 341**（客户端导出不进批准表）。
- 文案 261 → **263** 键（`cloudOnlyOk` / `cloudOnlyNone`）。
- 测试 1595 → **1629**（1628 pass / 0 fail / 1 skip），测试文件仍 69；地板两处 1626 → **1628**。
- `/summary` 新增一个 `mode` 字段，其余字段一个没动。


## §27 v1.16：设置页里的 Marvis、自己续期的账号、以及换号时的那枚徽标

v1.15.1 之后用户在设置页翻了三张截图问：为什么 WorkBuddy 下面有一张卡片写着「其余字段在
cordis.patch.yml 中」，而 Marvis 连一行都没有？

### 模型设置页为什么整行消失

宿主发布表单的条件写死在 `@deepseek-ai/dsh-settings` 的 `describe()` 里，三条缺一不可：

1. `entry.fiber.runtime.Config` 有 `toJSON`（`"toJSON" in schema` 才算）；
2. 该 schema 里至少一个字段带 `meta.volatile === true`（否则 `volatileForm` 返回 undefined，
   整条 entry 被丢弃）；
3. 模型页用 `namespaces.get(entry.settingsNs)` **精确匹配**，而 namespace 恒等于 Loader 条目的
   `options.id`。

本插件三条全不满足：`Config` 是手写的可调用校验函数（只有 `~standard`），没有 `toJSON`；
没有 volatile 字段；宣告的是 `'marvis'` / `'marvis-cloud'`，而 Loader 条目 id 是
`dsh-connect-marvis`。三条都 miss 的结果不是报错，是**那行不存在**——所以它沉默了三个版本。

修法不是去猜一个名字，而是让宿主自己告诉我们：`settingsNamespaceOf(ctx)` 读
`ctx.fiber.entry.options.id`，只有裸 harness（没有 Loader 条目）才回落到常量。
workbuddy 的 `lib/index.js` 里有一段同样结论的中文注释，这次是照着它的结论做的。

### 为什么表单能改、又为什么不用重载

写在设置页里的值不是改文件再 reload，而是走 cosmokit 的 volatile 引用：Loader 在
`_commitVolatile()` 里找带 `Symbol.for('cosmokit.volatile.write')` 的对象，把它写进 ref，
然后 emit `loader/volatile-update`。所以插件拿到的 config 必须能"读到当前值"，而不是构造时的快照。

`src/volatile.ts` 用 `Object.create(Object.getPrototypeOf(base))` + getter 做这件事，
零依赖（结构闸禁止 `lib/*.js` 静态 import `@deepseek-ai/*`）。只有五个字段是 volatile 的：
`showReasoning` / `autoSwitch` / `maxSwitchesPerCall` / `budgetEnabled` / `budgetDailyTokens`
——它们都是**适配器每次调用时读**的标量。只被 `apply()` 读一次的字段（host、port、locale…）
不能列进来，否则表单会给出一个"保存了但这次运行不生效"的开关，那比不显示更糟。

### 续期与换号在界面上留下的痕迹

- `src/cloud-renewer.ts` 是后台心跳（15 秒后首扫，之后每 5 分钟）。它不改变任何界面，
  但会把账本里 `expiresAt` 往后推——这正是"我不是点了刷新才续期吗"的答案：以前确实只有按钮和对话前的预检。
- `/marvis/cloud-pool`（第 31 条路由）把 bench 表曝给控制台。账号行第二格之外的第三格会在
  被打入冷宫时多一枚 `dcm-badge-warn`：**「暂停 12 分钟」**。读的是轮询里已有的
  `cloudPool` 字段，缺字段就当作"没有 bench"，行渲染与 v1.15 完全一致——这也是为什么
  `readBench()` 允许 `payload.benched` 缺失而不抛错。

### 验收要点（真机三条）

1. 设置 → 模型：Marvis 应有一张卡片，展开后只有五个可编辑字段，标题下应有那行
   「其余字段在 cordis.patch.yml 中」——**与 WorkBuddy 同形是正确状态**，不是缺陷。
2. 关掉面板等 20 分钟再看云端账号页的到期时间：没有点过任何按钮，`expiresAt` 也应该前移了。
3. 用一个积分耗尽的号发一句话：对话不应报错，活动记录里应出现 `switch` 行，
   被换下的号在云端页显示「暂停 30 分钟」。

## §28 v1.16.2：左栏那个「没有图标」，其实是画了宿主的兜底图标

v1.14 给 `package.json` 补了 `icon`（§24），插件**列表**里那行立刻有了蓝色方块 M。但**设置左栏**那行
一直还是圆圈打勾——用户连着两次问「怎么还是没有图标」。两者走的是两条完全不同的通路：

| 位置 | 谁画的 | 数据来源 |
| --- | --- | --- |
| 插件列表行、插件详情卡 | Host 的 `iconOf()` → `<img src="data:…">` | `package.json` 的 `icon` 字段 |
| **设置左栏每一行** | 插件自己注册 `settings.section.icon` 槽位 | 我们写的 `SectionIcon` 组件 |

所以 §24 补清单只会点亮列表，对左栏一点作用都没有。

### 为什么画了还像没画

原来 `src/client/capsule.tsx` 的 `SectionIcon` 是：

```tsx
svg viewBox="0 0 16 16" width=16 height=16
  circle cx=8 cy=8 r=6  fill=none stroke=currentColor strokeWidth=1.5
  path   d="M5 8.5l2 2 4-5"  fill=none stroke=currentColor strokeWidth=1.5
```

也就是说：**一条 16 单位描边圆圈加一个勾，颜色跟随文字**。而宿主自己的兜底图标
（`dsh-client-ui-settings-general` 的 `navIcon(id)`，未命中
`account/models/agent-presets/plugins/archived-sessions` 时返回 `IconSettingsOutlineMedium`）
恰好也是同一种线条单色风格。于是这行在视觉上和"没配图标"无法区分。
邻居 Trae / Qoder / WorkBuddy 都是**彩色实心方块**，对比之下更明显。

### 宿主对这个槽位的契约

```js
renderSlot('settings.section.icon', { size: 16, active: row.id === active }, { only: row.id, fallback: navIcon(row.id) })
```

槽位声明是 `{ kind: 'list', scope: 'root', inline: true }`；`only: row.id` 意味着**每个设置行只会拿到自己 id 的那一个**。
组件收到 `{ size, active }` 两个 prop。Trae 的写法可以直接照抄形状：

```js
const edge = typeof props.size === 'number' && props.size > 0 ? props.size : 16
style: { opacity: props.active === false ? 0.75 : 1 }
```

### 现在的画法

用包内品牌图标（`icons/dsh-connect-marvis.svg`）的同一套形状，只是搬进组件：

- `viewBox="0 0 128 128"`，`width/height` 取 `size`（默认 16），`flexShrink: 0`。
- `linearGradient id="dcm-marvis-tile"`，`#1D4ED8 → #0EA5E9`，对角。
- `rect width=128 height=128 rx=30 fill="url(#dcm-marvis-tile)"`。
- `path d="M38 94V56c0-8 10-12 16-5l10 10 10-10c6-7 16-3 16 5v38"`，`stroke="#FFFFFF"` `strokeWidth="14"`、
  圆头圆角。
- `active === false` → `opacity: 0.75`（变暗而不是消失）。

### 两个坑

1. **渐变 id 必须带前缀。** §24 里清单图标用的是 `marvis-tile`，那是**另一张独立的 SVG 文件**，不会撞；
   但左栏组件是**内联进页面**的，同一个 id 在一个文档里出现两次时，`url(#marvis-tile)` 会解析到
   先出现的那个元素——两个设置面板、或开发期旧节点尚未摘除时就会发生。所以这里用 `dcm-marvis-tile`。
2. **不能回到 `currentColor`。** C64 直接断言渲染树里没有 `currentColor`：这正是"看起来像没图标"
   的形态，是这一版要修掉的东西，必须让它以后改不回去。

### 验收

- 设置左栏「Marvis」那行：**蓝色渐变圆角方块 + 白色 M**，和 Trae / Qoder / WorkBuddy 同列可辨。
- 缩到 16px 仍能看出是 M，不是一团糊；暗色主题下白 M 清楚。
- 点进 Marvis 页面，左栏这行变成高亮态，图标**不变暗也不消失**（`active: true → opacity 1`）。
- C64 绿；`node --test tests/client.test.mjs` 60/60。

## §29 v1.20：一次真实会话拆出来的十七个缺陷

### 一、这一版没有新界面，但界面会看见的四处变化

| 变化 | 从哪来 | 用户会看到什么 |
| --- | --- | --- |
| 图片真的能发出去 | 适配器改从宿主的附件仓库读字节 | 贴图不再得到「模型不支持图片输入」，而是得到一句对图的回答 |
| 图片读不出来会明说 | `droppedImage` → `CODES.CONFIG` | 「这张图没能读到，请重新附加」，不再无声消失、只剩一段没有图的回答 |
| 关掉推理就真的关掉 | 云端路径补上 `showReasoning` | 消息里不再出现那一大段灰字；屏幕上一轮的长度回到肉眼可读 |
| 诊断页多一项「出票组件」 | `cloud.addon` verdict | 客户端没装好时，健康检查第一次会变红，而不是八个绿勾配一条发不出去的请求 |

### 二、为什么「模型不支持图片」这句提示是假的

用户当时看到的错误来自宿主，不是本插件：`read-image.ts` 的判据是
`active.inputModalities === undefined || !includes('image')`——**「未知」和「明确不支持」被同等对待**，
因为工具结果会进持久历史，宁可拒也不猜。而本插件从不声明 `inputModalities`，所以七个模型全是
「未知」。用户照着提示换到 `HY-Vision-2.0-instruct`（它的 `vision: true` 有实测支撑），拿到的仍是
同一句话。

修法有两半，缺一不可：声明 `inputModalities`（宿主才肯放行），以及真的能把附件的字节读出来
（否则放行之后仍然是一张丢掉的图）。第二半又牵出一个更早的问题——图片块在 DSH 里只有
`attachment` 引用，适配器却在找内联的 `data`。这条路径从 v1.0 起就没通过过，只是从来没有人试过
真实截图。

### 三、三处「开关写了但不生效」，和一处「注释在撒谎」

`showReasoning`、`switchOnQuota/switchOnRateLimit/switchOnAuth`、`config.stateDir`——
三组都是设置项存在、schema 里有、文档里承诺，但云端路径没读。前两组这次接通了；`stateDir` 的
修法是给六个身份文件加一个模块级的「当前配置目录」，同时保证**显式传入的 `home` 优先**（测试
与「读取另一个 profile」依赖它，写反会静默读到本机目录——这一条正是被 S25/T03b 抓出来的）。

### 四、界面之外，还有两条只有对账才看得见的

- 会话里 753 步，DSH 的重试事件 **0 条**：插件返回的错误码不在宿主认的五个可重试码里，
  `providerRetryPolicy()` 还返回 `undefined`。
- 750 条工具结果，每条都被当成「用户说的话」重发：`role` 落进兜底、`tool_call_id` 丢失。
  宽容的端点能跑，严格的端点会 400——这属于「换个上游就崩」的那一类。

### 五、验收要看的三处

1. 贴一张 PNG，选 `HY-Vision-2.0-instruct`，得到的是对图片内容的回答（不是「模型不支持图片」）。
2. 把「显示推理」关掉、重启 DSH，发一句话，消息里没有推理块；打开则恢复。
3. 把 `%ProgramFiles%\Tencent\Marvis` 改名（或设一个错的 `MARVIS_BEACON_ADDON`），诊断页
   「出票组件」应转红并给出可执行的下一步。

## §33 v1.24：节流不该只在有界面的那条路上

这一版没有新面板、没有新按钮，界面上只多了一行诊断——但它是这半年来第一处「界面上看不见、
却每天都在影响结果」的修复，值得写下来。

### 三处界面变化

| 位置 | 之前 | 现在 |
| --- | --- | --- |
| 诊断 · 云端段 | 只有「风控退避 N 秒」，进程一重启就消失 | 多一行「上次风控 · 上次被风控持续 5 小时 35 分（12 次拒绝），之后已恢复正常」 |
| 诊断 · 云端段（退避中） | 「风控退避 30 秒」孤立一行 | 下面接「风控中 · 本次已被风控 42 分钟（3 次拒绝），还没有成功过；不要连续重试」 |
| 云端账号页 | 发请求没有任何节奏约束 | 不变（节流不是给用户调的，是给端点让路的） |

### 为什么「上次风控」是正常态而不是异常态

一个已经结束的窗口，对当下没有任何行动价值——它既不是故障也不是警告，只是这台机器的履历。
把它染成红色会让用户以为还要处理什么，而实际上能做的最好的事就是**什么都不做**。
所以闭合窗口用 `ok`，措辞是「之后已恢复正常」；只有窗口**还开着**时才升到 `warn`，
因为那一条真的有行动含义：别连续重试。

### 为什么冷却不落盘、窗口落盘

两者看起来是一件事，其实是两种寿命。冷却决定「接下来 30 秒能不能发」，它必须短、必须随时可清，
落盘只会让一个上次崩溃前留下的 5 分钟冷却在重启后继续挡路——那时风控早就过去了。
窗口记录的是「刚才发生了什么」，它必须活过重启，否则用户第二天问「昨天下午是不是被拦了」，
我们只能回答「不知道」。

### 验收

1. 触发一次 4100404 后，诊断页出现「风控中」，重启 DSH 后仍在。
2. 恢复之后的第一次成功请求，同一行变成「上次风控 · …之后已恢复正常」，颜色是正常态。
3. 一台从未被风控过的机器上，这一行**不存在**（不是显示「正常」）。

## §32 v1.23：两个点不动的开关，和一处「本来就不会变」的假设

两件事都不是 bug 报告里能找到的那种，是「用户看着界面说了一句话」才浮出来的。

### 一、绿色但点不动

v1.22 把两个子开关（额度用尽换号、限流换号）在主开关关闭时设成了 `disabled`。理由听起来成立：主开关
关了，子开关没有意义。用户看到的是一对**绿色的**开关 —— 绿色意味着「开着」，点不动意味着「坏了」，
而界面上没有任何一句话解释这是有意为之。

这一版把所有开关的 `disabled` 去掉（只剩 `busy` 时锁住，防止保存过程中连点），并给两个子开关各配一句
hint，说明关掉之后会发生什么：

| 开关 | 默认 | 关掉之后 |
| --- | --- | --- |
| 自动换号（主） | 关 | 不换号，错误原样抛出 |
| 额度用尽换号 | 开 | 额度用尽直接报错，不再换下一个 |
| 限流换号 | 开 | 被 429 / 冷却中时原地等待，不换号 |

判断标准很简单：**能操作但暂时不生效** 优于 **不能操作**。子开关的值在主开关关闭时照样会被保存，
总开关一打开立刻生效；而一个禁用的控件把「这个设置现在有意义吗」和「你能改这个设置吗」两件事混成了
一件，还只给出一个灰色的视觉提示。

### 二、「addon 不可能在进程运行期间挪走」

`findBeaconAddon()` 的默认扫描原本带一句注释：这个结果按进程记忆，因为 addon 不会动。它会动 ——
Marvis 客户端自动更新时删掉旧版本目录、建立新目录，而一个开了几天的 DSH 仍然指向旧路径。当时还能
工作，只是因为第一次 `require` 已经把模块缓存住了；一旦需要重新加载（换账号走指纹重初始化那条路），
这个路径就指向不存在的东西。

现在扫描十分钟过期。这不是为了一次性的「版本号正确」，而是为了让 `clientVersion` 这个头能**跟着装的那
份走**：值来自 ticket 的 `addonVersion`，ticket 来自扫描，扫描十分钟会重来一次，于是客户端升级之后最
多十分钟，请求头里的版本号就跟着变了 —— 不需要重启 DSH，也不需要插件发版。

`osVersion` 同理，从写死的 `Windows-10-10.0.19045` 改成 `node:os` 的真实内核版本，形状仍是客户端用的
`Windows-<major>-<release>`。

### 三、这两个字段实测都不影响放行

值得写下来免得下一个人白忙：同一枚 token、同一分钟，只改 `clientVersion` 连打三次 ——
旧常量、当时安装版、一个根本不存在的版本号 —— **全部 200**。`osVersion` 换成真实值也是 200。
端点不校验它们。改这两处是为了不再往请求里塞一句我们自己都不信的话（设备画像恰恰最容易被「明显
合成」挑出来），不是因为它能治病。

### 四、验收

1. 打开 设置 → Marvis → 云端账号，主开关关着时，下面两个绿色开关**能点**，点完出现「未保存」。
2. 鼠标停不到 tooltip 也没关系：两个子开关各自带一行灰字说明，不再依赖猜测。
3. 升级 Marvis 客户端（或直接改 `MARVIS_BEACON_ADDON` 指向另一个版本目录）后重启 DSH，
   诊断页与请求头里的 `clientVersion` 是新的那份；十分钟内不重启也会跟过来。

## §31 v1.22：开关要长在它管的东西旁边

v1.22 把一个从 v1.15 起就存在但用户点不到的东西接了回来，顺手把「默认开着」改成「默认关着」。

| 位置 | 变化 |
| --- | --- |
| 设置 → Marvis → 云端账号 | 账号列表下方新增「自动换号策略」三行开关（主开关 + 额度 + 限流），下面一行灰字是策略文件名，再下面一行是保存回执或失败原因 |
| 同一处的保存语义 | 先改草稿（出现「未保存」计数），按保存才写盘；按放弃恢复磁盘值。开关的即时效果与保存分离，避免手滑连点 |
| 默认值 | 关。打开后仍只有额度用尽、限流、登录失效三类会触发换号；风控拦截（4100404）在任何组合下都不换 |

为什么放在云端账号页而不是别处：它管的就是这一页列出的账号。v1.15 把控制台改成云端专属时删掉了
账号池 tab，`policySwitchRow()` 的渲染点随之变成死代码 —— 六个版本里默认开着的换号行为一直在跑，
而用户找不到任何能关它的入口。这是「功能存在但不可达」的典型样本：测试全绿（组件本身测过），
用户全瞎（没有任何一个 tab 挂载它）。结构闸只量行数，量不到「有没有人渲染它」。

一个配套的取舍：策略没有走新路由，而是追加在 `/marvis/cloud-pool` 的响应里。控制台的九项轮询读
被契约钉死了数量，为四个布尔值新增第十项，等于每次加载都多打一个来回；而这一页本来就在拉 bench 表。
代价是 `cloudPoolPayload()` 的返回类型变宽了，读的人得知道 `policy` 是附赠的。

验收：

1. 打开 设置 → Marvis → 云端账号，账号列表正下方能看到「自动换号策略」，主开关是**关**的。
2. 打开主开关 → 出现「未保存」→ 按保存 → 出现「换号策略已更新」，重新打开设置仍是开。
3. 直接改 `~/.dsh/marvis/pool-policy.json` 的 `autoSwitch` 为 `true`，刷新页面 → 开关跟随文件，而不是跟随默认值。

## §30 v1.21：风控被拦的时候，界面要说人话

用户 m23406 截图里那句 `Marvis gateway 拒绝了凭据…请启动 Marvis、确认 CDP 9222 可用，然后运行
dsh-connect-marvis login` 有两层错：说错了原因（403/4100404 是风控采样，不是凭据失效），也指错了动作
（CDP 和 `login` 都是本机 gateway 链路的词，云端路径根本不用）。这一版把这条链路从文案到行为一起改掉。

### 一、四处界面变化

| 位置 | 之前 | v1.21 |
|------|------|-------|
| 对话里的失败提示 | 「凭据被拒，去重新登录」+ CDP/`login` 指引 | 「Marvis 云端用通用风控码拒绝了这次请求（403 / 4100404）。账号本身没问题——续期和积分接口用同一个 token 都能通……」 |
| 冷却中再发消息 | 再打一次 HTTP，可能把风控窗口拉长 | **一个字节都不发**，直接返回并带上「还要退避 N 秒」 |
| 账号行的橙色徽标 | 风控失败被当成 auth 失败，打 30 分钟「暂停」 | 5 分钟（`benchRateLimitMs`）；而且**风控永不换号**，所以不会再连锁 bench 一屏账号 |
| 诊断页 | 只有「出票组件」等九项，风控状态不可见 | 冷却期间多一项 **「风控退避」**（warn，写明剩余秒数）；不在冷却时这一项**不出现** |

### 二、为什么「不出现」而不是显示「正常」

一个只在异常时有意义的状态，如果常态也占一行，读者会开始忽略这一整列——诊断页每一项都应该在它
出现的时候意味着什么。同理，`cloud.risk` 的 hint 只在它亮起来的时候才有用，所以 `check-hints.ts`
里那条建议写的是「关掉自动换号、固定一个账号、等退避结束」，不是在描述一个恒真的事实。

### 三、为什么风控的 bench 是 5 分钟而不是 30 分钟

`benchAuthMs` 的语义是「这个账号的凭据坏了，最慢的一种恢复」。风控是**按机器**算的：八个不同 openid、
两种登录方式在同一毫秒级窗口一起失败，而它们的 token 打钱包接口仍然 200。把这种失败记在账号账上，
既冤枉了账号，也让面板在说谎（六个「暂停 27 分钟」的号其实随时可用）。

### 四、验收要看的三处

1. 让某次请求吃到 4100404（或临时把 `CLOUD_BASE_URL` 指到一个会返回它的端点），对话里应出现
   「风控退避」措辞，**不是**「去重新登录」。
2. 冷却期间再发一句：不应有任何网络请求（抓包或看服务端日志），应立刻得到「还要退避 N 秒」。
3. 诊断页：冷却中能看到「风控退避 N 秒」，等它过期后**这一行消失**，其余九项保持全绿。
