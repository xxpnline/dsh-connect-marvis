# 发布检查（Release）

`dsh-connect-marvis` 的本地发布门禁、发布产物说明，以及 `scripts/` 有意不进 npm 包的取舍。
本文只覆盖“仓库 → tarball”这一段；registry 发布、签名、changelog 不在脚本范围内。

当前版本 `0.4.0`，零运行时依赖（只用 `node:` 内置模块 + 全局 `fetch`/`WebSocket`）。

## 1. 发布前必须跑的三步

### 1.1 门禁：`node scripts/release-check.mjs`

```bash
cd plugins/dsh-connect-marvis
node scripts/release-check.mjs; echo "EXIT=$?"
```

- **零依赖 ESM**，只读文件 + 一次 `spawnSync(node lib/bin.js version)`，**不联网、不写文件、不启动服务**。
- 路径全部由 `new URL('../', import.meta.url)` 解析，在任何工作目录下执行都可以。
- 每条检查打印 `PASS <name> [细节]` 或 `FAIL <name> <原因>`；文档未被引用打印 `WARN`，**只警告不失败**。
- 末行是 `RELEASE_OK <通过数>` 或 `RELEASE_FAIL <失败数>`；有任一 `FAIL` 时退出码为 `1`，`WARN` 不影响退出码。
- 输出形状（2026-11-23 实测；`…` 处随并行新增文件/文档变化，`WARN` 行只在存在未引用文档时出现）：

```
PASS manifest-version 0.4.0
PASS manifest-files entries=5
PASS client-wiring platform=web inject=2
PASS locale-parity keys=104
PASS tree-hygiene clean (… entries scanned)
PASS docs-reference-coverage docs=… unreferenced=…
WARN docs-unreferenced docs/<尚未进 README 索引的新文档>
PASS test-file-count … >= 18
PASS entrypoints-exist 6 targets
SUMMARY checks=8 passed=8 failed=0 warnings=…
RELEASE_OK 8
```

八条检查分别是什么：

| # | name | 断言 | 失败意味着 |
|---|------|------|-----------|
| 1 | `manifest-version` | `package.json.version` === `node lib/bin.js version` 输出里的版本 | 有人只改了一处版本号；`bin.js` 用 `createRequire` 读 manifest，正常不会漂移，此项防的是打包/替换后的错位 |
| 2 | `manifest-files` | `files` 恰为 `["lib","locale","cordis.patch.yml","docs","README.md"]`（顺序也比） | 白名单被误改，或该进包的文件被漏掉 |
| 3 | `client-wiring` | `exports["./client"] === "./lib/client.js"`、`dsh.client.platform === "web"`、`inject` 同时含两个宿主 UI 插件 | web profile 加载不到客户端或设置页不出现 |
| 4 | `locale-parity` | `locale/zh.json` 与 `locale/en.json` 键集合逐键一致（当前 265 个内联键 + `meta`，即 `keys=266`） | 加文案只加了一边；`client.js` 内联字典由 C05 与这两个文件比对 |
| 5 | `tree-hygiene` | 插件树内没有 `artifacts/`、`node_modules/`、`*.bak`、`*.orig`、`*.tmp`、`*.log` | 调试产物/备份会混进 `npm pack` |
| 6 | `docs-reference-coverage` | `docs/*.md` 每个文件都被 `README.md` 或其它 docs 引用 | 只 `WARN` 并列出文件名，不当失败；README 的文档索引由文档任务维护 |
| 7 | `test-file-count` | `lib/*.test.mjs` 数量 ≥ 18，并打印实际值（写本文时 22） | 测试面在重构中被静默删掉 |
| 8 | `entrypoints-exist` | `main`、`bin`、`exports` 三个目标、`dsh.bundle.patch` 都真实存在 | manifest 指向了不存在的文件，安装后才炸 |

`docs-reference-coverage` 的 `WARN` 是刻意的：新增文档在 README 索引更新之前会先出现一条
`WARN docs-unreferenced docs/<name>`，此时仍然 `RELEASE_OK`。当前 `docs/RELEASE.md` 本身在
README 的「文档」列表补链接前就会命中这个 `WARN`。

### 1.2 全量单测：`node --test lib/*.test.mjs`

```bash
node --test lib/*.test.mjs
```

- Git Bash / MSYS 会展开 glob；PowerShell 下用 `node --test lib`。
- 2026-11-23 的基线是 `# tests 181` / `# pass 181` / `# fail 0`（记录于
  `../../../.dsh-tmp/v04-context2.md`）。并行任务仍在追加用例，发布前请自己重跑并贴真实输出，
  本文不代替这次运行。
- 门禁**故意不跑**全量单测：`release-check` 是秒级静态门禁，跑全量单测会让它退化成
  一轮 CI，失去“改完随手跑一下”的用途。
- 注意 C05 会读 `locale/zh.json`、`locale/en.json` 与 `lib/client.js` 的内联字典比对；这也是
  第 2 条检查把 `locale` 留在 `files` 里的原因。

### 1.3 浏览器验收：`node scripts/ui-browser.mjs`

这一步要求本机条件，不属于纯离线门禁：headless Chrome（默认
`C:/Program Files/Google/Chrome/Application/chrome.exe`，CDP 端口 9334）、一个跑在 17801 的
`marvis-ui` web profile、以及有效 token。

```bash
A="../../.dsh-tmp/marvis-plan/artifacts/ui-v04"
TOK=$(grep -o 'token=[A-Za-z0-9_-]*' ../../.dsh-tmp/ui-web11.log | head -1 | cut -d= -f2)

node scripts/ui-browser.mjs --url "http://127.0.0.1:17801/?token=$TOK" --out "$A"
```

- `--out` 必填；也可以用 `--base http://127.0.0.1:17801 --token "$TOK"` 代替 `--url`。
- 通过时最后一行是 `UI_BROWSER_PASS 13/13`（v0.4 的 `checks` 数组有 13 条断言），并写出
  `<out>/ui-browser.json` 与 7 张截图。
- README 的旧验收段落还写着 `UI_BROWSER_PASS 7/7`（v0.3 的六卡断言），以脚本里的
  `checks.length` 为准；`docs/UI.md` §7 记录了完整调用方式。

## 2. 发布产物

`npm pack --dry-run` 的产物由 `package.json` 的 `files` 白名单决定。2026-11-23 实测
（node v26.3.0 / npm 11.16.0）：

```
77 个 entry，顶层结构：
  package.json        （npm 自动包含，无需写进 files）
  README.md
  cordis.patch.yml
  lib/                52 个文件（含 22 个 *.test.mjs）
  locale/             2 个（zh.json / en.json）
  docs/               20 篇（含本文件）
```

即 **5 个顶层白名单项 + 自动包含的 `package.json`**。`lib`/`docs` 的行数会随并行提交变化，
结构不变；以 `npm pack` 的实际输出为准。tarball 里不会出现 `scripts/`、
`node_modules/`、`artifacts/`、`.dsh-tmp/` 或任何 `*.log`。

复现：

```bash
npm pack --dry-run --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s)[0].entryCount))"
```

### 2.1 关于任务书里的“4 项”

任务书写的是 `files` 恰为 4 项、`npm pack` 只含 4 项；**实际 manifest 是 5 项，多一个
`locale`**。本文和 `release-check.mjs` 都以实际清单为准：

- `lib/client.js` 的内联文案必须与 `locale/*.json` 逐键一致（C05 测试直接读这两个文件），
  所以 `locale/` 是包内对照物，不该被排除；
- 排除 `locale` 会让“装好的包里跑 C05”直接失败；
- 如果将来把 locale 完全内联进 `client.js` 并决定删掉 `locale/`，必须同时改
  `release-check.mjs` 的 `EXPECTED_FILES`、本文的清单和第 2 条说明——这是一次有意的
  契约变更，不是顺手改。

另外，这里的“项”指 `files` 白名单条目，不是 tarball 文件数：tarball 里是几十个文件。

## 3. 为什么 `scripts/` 不进 npm 包

`scripts/` 全是开发/验收工具：`m1-gate.sh`…`m6-verify.sh`、`e2e.mjs`、`integration.mjs`、
`simulation.mjs`、`ui-route-server.mjs`、`ui-verify.mjs`、`ui-browser.mjs`、`ui-tabs-check.mjs`。
把它们排除是**有意取舍**：

- 它们依赖仓库外的东西：`.dsh-tmp/marvis-plan/artifacts/`、本机 Chrome、17801 的
  `marvis-ui` profile、CDP 端口和真实 token。对 npm 用户不可执行，进包只会制造“装了就能跑”
  的错误预期。
- 它们包含本机绝对路径（`H:/…`）与本机验收约定，属于私有发布流程，不是插件 API。
- 进包会膨胀产物，并把这些脚本的接口暗示成需要长期兼容的公共契约。

代价：**安装包的用户无法自助跑浏览器验收**，只能跑 `lib/*.test.mjs`（它们随包发布）。
发布者必须在仓库里执行 §1 的三步；`scripts/` 的可用性靠 git 保证，不靠 npm。如果哪天需要
让用户自验，正确做法是另发一个 `*-verify` 包，而不是把 `scripts/` 塞进主包。

## 4. 版本号怎么改

只改 `package.json` 的 `version`。`lib/bin.js` 的 `VERSION` 由
`createRequire(import.meta.url)('../package.json').version` 派生，CLI 的 `version`/`--json`
输出、适配器上报的版本都取自它。改完立刻跑门禁：`manifest-version` 通过就说明 CLI 与
manifest 一致，不需要手改第二处。

顺序建议：改版本号 → `node scripts/release-check.mjs` → `node --test lib/*.test.mjs` →
`node scripts/ui-browser.mjs` → `npm pack --dry-run` 核对产物 → 发布。

## 5. 边界与已知限制

- `release-check` 不查 git 状态、不跑单测、不联网、不读 token、不写文件，也不验证浏览器 UI。
- `tree-hygiene` 只扫插件目录，不扫 `.dsh-tmp/`；`.dsh-tmp/` 里的验收产物不会也不需要进包。
- `docs-reference-coverage` 只认字面文件名（如 `UI.md`），不解析 Markdown 链接，也不跟锚点。
- `manifest-files` 是精确断言：新增/删除白名单条目必须同步改脚本与本文，否则门禁会红，这是
  故意的。
- 发布到 npm registry 不在本仓库自动化范围内；本文不提供 `npm publish` 步骤。
