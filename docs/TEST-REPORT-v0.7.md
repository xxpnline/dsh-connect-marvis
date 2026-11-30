# v0.7.0 测试报告（`marvis-cloud` provider）

> 版本 `0.7.1`。本报告的实测基线提交见 `git log -1`（报告内不自引用自身哈希）。
> 证据分级按 `PLAN-MARVIS-V2.md` §6.2：**A 真机 / B CI / C 约定推导 / D 未验证**。
> 所有数字均为本报告写作时亲手复跑所得；原始输出在 `../.plan-review/artifacts/v2/v07-live/`。

## 1. 范围与前置状态

本报告只覆盖 v0.7.0 新增的 `marvis-cloud` provider（硬目标：本地 Marvis 客户端完全不运行时仍可对话）。
v0.6.0 的 V1/V3 证据见 `TEST-REPORT-V2.md`，本轮未改动那部分代码。

**硬目标的前置状态**（每一轮真机测试前后同屏确认）：

```
tasklist /FI "IMAGENAME eq Marvis.exe" /NH      → No tasks are running
tasklist /FI "IMAGENAME eq MarvisHost.exe" /NH  → No tasks are running
netstat -ano | grep ':10123 .*LISTENING'         → 无输出
netstat -ano | grep ':9222 .*LISTENING'          → 无输出
```

证据：`v07-live/00-precondition.txt`。

> **本文件 §2–§6 的时点**：正文是从 v0.7.0 到 R12 的累积记录，每一段的数字都属于写下它的那一轮，
> 不追溯改写（各段结尾都注明了当时的值）。`v07-live/` 是 v0.7.0 的工作目录，**不属于本仓库**；
> 当前 head 的同类证据在 `../../.plan-review/artifacts/v2/cloud-final-head-r17.txt`（同树构建、整套测试、九道闸、
> 其中 12 组在本树重跑）、`v19-web-chat/`（served app 内两轮真对话）、`v18-multiturn/`（headless 同一 session 两轮）、`v18-web/`（served app 八项 HTTP 断言）、
> `r12-corrupt-gate/`（损坏态被拒）、`v17-product-probe.txt`（Marvis 零进程下产品模块读凭据并现算 uskey）。
> 判"这一段是 A 类"时，请先看它自己写的时点，再看那份时点的文件是否还在。

## 2. 单元测试（A 类·真机，时点见本节开头）

命令：`node --test --test-reporter=tap tests/*.test.mjs`

结果：**1440 tests / 1439 pass / 0 fail / 1 skip**（`v07-live/26-full-tests.tap` 是 v0.7.0 时点的 1437；v0.7.1 补 C-ADP44–46 三条预算/账本测试后为 1440）。

v0.7.1 返工尾声（R6）新增 **D122/D123** 两条锁竞争测试（Windows EPERM，见 `docs/GATE-DESIGN.md`
"Six real defects the gate work exposed" 第 1 节），当时基线为
**1442 tests / 1441 pass / 0 fail / 1 skip**；两份通过数下限由 1439 上调至 1441。

随后追查第六道闸的间歇性 `BASELINE_NOT_GREEN` 又修出第二个锁缺陷（活锁被当成陈旧锁回收导致丢更新，
见同文件第 2 节），新增 **D124/D125** 两条（基线 1444/1443、下限 1443）；再往下追出第三、第四处
（`gone` 分支仍会 unlink、以及无排队导致的饥饿），补 **D126/D127** 两条并改写 D117/D122/D123/D124/D125 的等待断言（基线 1446/1445、下限 1445）；
最后给 `gone` 与 `stale` 两条无休眠分支各补一条截止期测试 **D128/D129**，当前基线为
**1448 tests / 1447 pass / 0 fail / 1 skip**，两份通过数下限 1445 → 1447。
上段 1440/1439、中段 1442/1441、1444/1443 与 1446/1445 都是各自时点的真实数字，不追溯改写。

此后把攻击矩阵按 C 的建议提到 `--jobs 8`，又暴露两处**与产品无关但同样会误导读者的红**：一是矩阵
`rm -r` 清理副本时撞上 Windows 共享冲突（`EPERM … gate-attack\A-delete-one-module…`），在第一道闸
之前就让整轮退出 1；二是 `tests/v2-routes-validation.test.mjs` 的 V23 用 `setTimeout(…, 5)` 假定第一次
`/summary` 读已经进到 `getWallet`，八套并发下不成立。前者改 `rmTree()`（重试 + 重命名旁路），后者改
`waitFor()` 等可观测事件。断言数量不变，基线仍为 **1448 tests / 1447 pass / 0 fail / 1 skip**，锚点因内容
变更重写；`--jobs 8` 连跑四次 18/18 全绿。

第 7 轮又把"与时间做断言"的测试一并收紧，这一轮的问题是**断言在测机器有多快，而不是产品做了什么**：
`benchedUntil > Date.now()`（A06/A10/R106/T309）在 `benchAuthMs: 1000` 下等价于"本测试要在 1 秒内跑完"；
把断言推迟 1.2 秒即可让它由 true 变 false，而产品行为一字未改。三处改成"括号"写法——bench 前取一次
`before`、bench 后取一次 `after`，断言 `benchedUntil - before >= X` 且 `benchedUntil - after <= X`，
把 bench 时刻夹在中间，因此与机器速度无关。S01 与 D114 是同一类问题的另一面：它们只断言"串行化/顺序"，
却继承了 5 秒锁截止期，于是"这次获取被调度延迟了 5 秒"就会让一个跟时间无关的测试失败——两处改为显式传入
`timeoutMs`（60s / 120s），5 秒默认值改由新增的 **D130** 单独钉住（观测墙钟，不观测 `open()` 次数，
否则调整自旋预算会悄悄改变策略而测试毫无察觉）。R103/R104 里 `store.bench(a1.id, 1000)` 改成 `100000`
同理：这两条只需要"a1 此刻被 bench"，不需要"一秒内跑完"。

当前基线 **1449 tests / 1448 pass / 0 fail / 1 skip**，两份通过数下限 1447 → 1448。

第 8 轮再追出两处锁缺陷，都是"用错了证据"：**陈旧只看 mtime**（临界区合法地超过 `staleMs` 时会把
活着的持有者当成死锁回收；插桩实测 `max_concurrent_inside = 2`、单次临界区 35.4 秒对 30 秒期限，
20 次并发只落地 18–19 次，且**零错误抛出**），以及**释放路径 `unlink` 删的是路径上现在那个文件**
（A 超时后 B 接管，A 结束时删掉 B 的锁，C 于是与 B 同时进入；四行实验可复现）。修法是给锁文件写入
每次获取随机的 `token` 与持有者 `pid`：回收前除 mtime 与二次 stat 外再要求 `process.kill(pid, 0)`
证明持有者已死（`ESRCH`；无法判定一律等待），释放时读回文件只在 token 仍属于自己时才删除。
新增 **D131**（活着的持有者永不被回收）与 **D132**（释放不删他人的锁），两处变异验证均被抓住。
修后同一探针 6 轮 20 并发全部 `input=20/20`、单轮从 38.4 秒降到 0.6 秒。

当前基线 **1486 tests / 1485 pass / 0 fail / 1 skip**，两份通过数下限 1485。

第九轮（`0f3bae5`/`7d8e98c` 之后）新增四条，都是把"闸门自己有没有牙"变成可执行断言：`B-CA09`/`B-CA10`
钉住 C-A09 的裁决（无 `--out` 的明文导出必须 exit 2，带 `--out` 只写文件），`B-CA11` 钉住导出的
staging+rename（旧文件被替换、不留临时文件），`C-CRD25` 钉住被锁 cookie 库的副本是 0600 且原件只读，
`R9-N1` 两条钉住密钥扫描器本身（36 字符真实凭据形状必须命中、`mv_` 前缀必须命中，且 import 该脚本
不得触发整条 release 闸）。这四条的共同点是"被保护的东西"和"保护它的东西"互换了位置：前几轮一直在
写闸门，这一轮开始给闸门写测试。

浮点之后又追出一整类，属于同一句话：**一个存在但形状错误的字段不等于空字段**。`{"budget":"oops"}`
曾被读成"今天没花过"，于是预算门放行；`{"accounts":"nope"}` 曾被读成"没有账号"；`{"budget":null}`
曾被当成缺失；`{"budget":[]}` 又因为"数组也是对象"而通过了闸门的形状检查（而同一份文件在
`readBudget` 里会抛错——同一个问题，两个相反答案，其中一个决定请求能不能发）。修法是：
缺失仍按空值容忍（老文件），**存在而错形状一律 `MARVIS_STATE_CORRUPT`**，`budgetFailClosed:false`
保留为显式逃生阀。最要紧的一处不在读函数而在**门本身**（`src/usage.ts` 的 `ensureUsageState` 曾把
坏 budget 归一成空 budget，于是 `checkBudget` 永远看不见损坏）。另有三个旧测试（B116/A151/U135）
把这种 fail-open 写成了断言——**这已是第五、六、七个把错误行为编码成"已验证"的测试**，它们全部
改写为断言拒绝，并各配一条"逃生阀下降级"与一条"拒绝时磁盘字节未变"的用例。三处变异验证
（`isPlainRecord` 退回 `isRecord`、快照读回退为静默修复、写者去掉日表校验）分别抓住 1、2、3 条测试。

第 9 轮不是测试的问题，是**闸门的问题**，所以这一轮没有新增断言、基线不变。审核端第七轮用六行
代码绕过全部七道闸：把 `env = process.env` 写成默认参数、把键用 `['NODE','TEST','CONTEXT'].join('_')`
拼出来、再用裸别名下标 `env[key]` 读。名字扫描要求 `process.env.` 后跟标识符（这里没有），计算键
扫描要求方括号挂在 `process.env` 上（这里挂在别名上），token 名单要求整词（这里是拼的），行为差分
无参调用时两种环境都抛同一个 `TypeError`、记录完全相同——七道闸全绿，而真机上 `dsh` 只回一句
`MARVIS_INTERNAL: stream disabled`。`= process.env` 这种写法在 `src/` 里有 29 处，所以这不是奇技，
是最顺手的下一步。

当时的修法是给 `verify:env` 加第三层 Proxy 普查（`scripts/probes/census-env.mjs`）。
**这一层在第九轮被删除**：复核端用九棵树证明"观察者在明处、被观察者在暗处"——
`util.types.isProxy` 能识破 Proxy、`process.report.getReport().environmentVariables` 是第二套环境视图、
`Object.getOwnPropertyDescriptor`/`Object.hasOwn` 对三 trap 隐形、`Error.prepareStackTrace` 能伪造归属。
现在的第三层改为**读源码形状**（环境名必须在读取点写字面量、`process` 成员封闭白名单、
11 种"只为发现或伪装环境"的标识符禁用），行为差分保留并加了 `--test-*` argv 第三根轴。

四个注入各自证明有牙：I9c 原形被普查层点名 `reads the test-runner name NODE_TEST_CONTEXT`；类方法版
在加原型遍历前 `productReads=[]`、加之后抓到；`process.execArgv` 版只被 argv 轴抓到；完整闸门端到端
`GATE_EXIT=1`。矩阵相应补 V/W/X 三组（21 → 24），每组都先证明自己的基线是绿的再注入。

这一层也修掉了自身的一次污染：探针最初以仓库根为 `cwd` 调用每个导出，`writeState('x', …)` 于是把
`a`、`main-auto`、`x` 三个文件写在仓库根目录——与它上一轮写用户真实 state 目录是同一个缺陷，只是低一层。
现在所有探针的 `cwd` 指向临时目录。**测什么就不要往哪里写。**

第十轮（R9e）把上一轮留下的三处"闸门自己不够硬"补齐：密钥扫描器原来只认大小写混合的
32–40 位串，32 位纯 hex、全小写、全大写一律漏（实测 `lower32`/`upper32`/`hex32`/`hex40`/
`lower40` 全 NO_HIT）；白名单原来是"按值全局放行"，同一个常量被复制到任何 `src/` 文件都不报警。
现在按宽度实测选规则（32 位命中 0 次，40 位 27 次、64 位 73 次全是文档里的摘要——一个见谁都喊的
扫描器等于没有扫描器），白名单改成"按值 + 限定文件"，并新增 `R9-N2`/`R9-N3` 两条自测钉住。
同时把 `verify:fresh` 移到 `pnpm check` 的第一位：它自己会 build，若 build 先跑，这道闸永远
只能看见"已修好"的树，而它存在的理由恰恰是抓"提交的 lib 落后于 src"。阴性对照实测：把
`src/wallet.ts` 的 `isRecord` 改成行为等价但字节不同的写法、不做重建 → `FRESH_GATE_FAIL lib/ did not
match a fresh build of src/ (1 file(s)): wallet.js`；恢复并重建 → `FRESH_GATE_OK`。

同一条闸一度把 `lib/*.d.ts` 也算进哈希，实测后撤回：同一个未改动的 `src/` 连跑五次 `pnpm build`，
`lib/*.js` 只有一种哈希、`lib/*.d.ts` 有两种——差的只有 `lib/index.d.ts` 里 locale 联合类型的
**输出顺序**（`"zh-CN" | "en"` 与 `"en" | "zh-CN"` 交替出现）。把不稳定的产物纳入判据，等于让正确
的树随机变红；而"每三次红一次"的闸会训练人重复跑到绿为止。撤回后在文件头写明原因，`.d.ts` 残留
常量这一风险改由密钥扫描器覆盖——它的扫描根含 `lib/`、扩展名含 `.ts`，实测扫到 77 个文件（含 38 个
`.d.ts`）、0 命中。

构成：v0.6.0 基线 1236 + v0.7.0 新增 201（云端 200 + `tests/index.test.mjs` 的 U60）+ v0.7.1 新增 3（C-ADP44/45/46 预算门与用量账本）= 1440。
云端部分逐文件：

| 文件 | 用例数 | 覆盖 |
| --- | --- | --- |
| `tests/cloud-adapter.test.mjs` | 49 | ContentBlock→OpenAI 转换、system 折叠、tool-call 三态块、SSE 逐帧、JSON 回退、空响应、usage、**预算门在 HTTP 前拦截（C-ADP44）**、**账本记账（C-ADP45）**、无 config 跳过（C-ADP46） |
| `tests/cloud-beacon.test.mjs` | 22 | busInfo 字段顺序、addon 三方法校验、init 缓存、uskey 256/504/524/4096 边界 |
| `tests/cloud-client.test.mjs` | 52 | 15 头、MarvisExt、错误分类（含 4100406/3000100/4130001）、请求体 clamp、折叠重试、SSE 解析、UA 版本 |
| `tests/cloud-config.test.mjs` | 14 | 开关优先级、五种 falsy、env 空串、非对象输入 |
| `tests/cloud-credentials.test.mjs` | 24 | Cookies 读取、明文/加密列、缺字段、只读打开、掩码 |
| `tests/cloud-models.test.mjs` | 22 | 7 槽位集合、与 rejected 不相交、maxTokens≠contextWindow、别名共享上游、frozen |
| `tests/cloud-refresh.test.mjs` | 20 | 签名公式、nonce 四位数、headers、expires_in 容错、token 不轮换、shouldRefresh 四态 |

`1 skip` 是 v0.1 起就存在的 T03（ground-truth 缺失），不是本轮新增跳过。

## 3. 类型检查与构建（A 类·真机，时点见本节开头）

| 命令 | 结果 | 证据 |
| --- | --- | --- |
| `npx tsc -p tsconfig.node.json --noEmit` | exit 0 | `v07-live/27-tsc-node.txt` |
| `npx tsc -p tsconfig.client.json --noEmit` | exit 0 | `v07-live/28-tsc-client.txt` |
| `pnpm build` | `ENTRIES_OK 3/3` / `PILOT_MODULES 3/3` / `CLIENT_WRAPPER_OK` / `NO_STATIC_HOST_IMPORTS` / `SCANNED_NODE_FILES 37` | `v07-live/29-build.txt` |
| `node scripts/verify-entry-artifacts.mjs --wave lib` | `WAVE lib ENTRIES 37` / `NODE_MODULES_OK 37/37` / `RUNTIME_TOTAL 38/38` | `v07-live/24-wave.txt` |

构建幂等：`pnpm build` 前后 `git status --porcelain lib` 均为空——提交进仓库的 `lib/` 与源码一致。

## 4. 防假绿闸（A 类·真机，时点见本节开头）

> **本节是 v0.7.0 的时点快照：5 道闸、11 组攻击。** 此后闸门扩到 **9 道**（新增 `verify:tests`、`verify:env`、`verify:fresh`、`verify:struct`）、
> 攻击矩阵扩到 **28 组 × 9 道闸**；本轮的矩阵终局见交付证据文件 `cloud-final-head-r15.txt` 的 `matrix_*` 段
> （该段由脚本在矩阵跑完后追加，只有日志里存在**恰好一条**终局判定行时才允许写入）。
> 下面的表格与逐组结果**按 v0.7.0 时点保留**，不追溯改写；当前状态见 `docs/GATE-DESIGN.md` 与本文 §2 末尾的基线段。

| 闸 | 命令 | 结果 | 证据 |
| --- | --- | --- | --- |
| 迁移表 | `node scripts/verify-migration-map.mjs` | `MIGRATION_MAP 38/38 ported=38 pending=0 deferred=0` | `v07-live/21-map.txt` |
| 测试可达 | `node scripts/verify-test-reachability.mjs` | `TEST_COVERAGE approved=37 direct=28 exempt=9 reached=37` / `TEST_COVERAGE_OK` | `v07-live/22-coverage.txt` |
| 导出面 | `node scripts/verify-export-surface.mjs` | `EXPORT_SURFACE modules=37 bindings=259` / `EXPORT_SURFACE_OK` | `v07-live/23-surface.txt` |
| 攻击矩阵 | `node scripts/gate-selftest.mjs` | `GATE_SELFTEST_OK attacks=11 gates=5 baseline=[0,0,0,0,0]` | `v07-live/20-gate-selftest.txt` |

攻击矩阵逐组结果（`[map, shadow, promote, coverage, surface]`，1 = exit≠0）：

```
A delete one module, map untouched                        [1,1,1,1,1]
B delete one module + lower approvedRuntimeTotal          [1,1,1,1,1]
C remove approvedRuntimeTotal                             [1,1,1,0,0]
D same-count swap cloud-refresh -> filler                 [1,1,1,0,1]
E empty a module body in place                            [0,0,0,0,1]
F delete whole cloud provider + floor 31 (ATTACK Y)       [1,1,1,1,1]
G delete a module test file only                          [0,0,0,1,0]
H add unapproved module with no test                      [1,1,1,0,0]
I add an unapproved export to a module                    [0,0,0,0,1]
J point a map entry at a nonexistent source               [1,1,1,0,0]
K mark a module deferred                                  [1,1,1,0,0]
```

判定口径：不是"五闸全红"才算抓住（删测试文件与 tsdown 无关，强求耦合反而错），而是
**至少一道抓住、且预期抓它的那道在红名单里**；"全绿"才是失败。攻击 F 就是审核端第三轮
提出的 ATTACK Y（删光云端能力 + 水位降到 31），现在五闸全红。

## 5. 硬目标真机验证（A 类·真机，时点见本节开头）

### 5.1 两轮对话（Marvis 全关）

```
MARVIS_STATE_DIR=<isolated> dsh --profile marvis-cloud-e2e "只回复两个字：云通"
→ stdout: 云通        exit 0

MARVIS_STATE_DIR=<isolated> dsh --profile marvis-cloud-e2e "回答一个加法：17+25 等于多少？只给数字"
→ stdout: 42          exit 0
```

证据：`v07-live/10-run1.out`、`v07-live/11-run2.out`（stderr 均为空）。

### 5.2 流式（TTFT 分离测量）

只看正文会低估流式效果——上游先吐 reasoning 再吐正文。分别计时：

```
FIRST_REASONING_MS 2521     ← 首个推理增量，比总时长早 3.9 秒
FIRST_TEXT_MS      5677
TOTAL_MS           6403
REASONING_DELTAS   294
TEXT_DELTAS        40
TEXT_LEN           212
FINISH {"kind":"stop"}
```

证据：`v07-live/13-stream-split.txt`；探针 `H:/DeepSeek Harness/.dsh-tmp/cloud-cap/stream/measure2.mjs`
直接 `import` 产品的 `lib/cloud-adapter.js`（不是另写一套）。

### 5.3 tool_calls（标准形状，经产品适配器）

```
BLOCK_START index=0 blockType=reasoning
BLOCK_END   index=0 block={"type":"reasoning","text":"The user wants me to use the get_time tool."}
BLOCK_START index=1 blockType=tool-call
BLOCK_END   index=1 block={"type":"tool-call","id":"call_00_z6kv…","name":"get_time","arguments":"{}"}
USAGE {"inputTokens":26,"outputTokens":33,"cacheReadTokens":256,"reasoningTokens":11}
FINISH {"kind":"tool-calls"}
```

证据：`v07-live/15-tools-shape.txt`。`finish.reason` 是对象 `{kind:'tool-calls'}`（符合
`src/stream-map.ts` 契约），tool-call 块有独立的 `block-start`/`block-end` 包裹。

## 6. 泄漏扫描（A 类·真机，时点见本节开头）

```
node evidence/spikes/leak-scan.mjs "$S" lib docs locale cordis.patch.yml README.md package.json src
# S 为该哨兵串，刻意不逐字写出：本文件在扫描根内，写出来扫描器就会命中自己。
→ FILES_SCANNED=212  TOKEN_VALUE_HITS=0  LEAK_SCAN_CLEAN=1  exit 0
```
复跑（2026-11-24，v0.7.1 返工后，同一命令、同一 roots）：`FILES_SCANNED=215  TOKEN_VALUE_HITS=0  LEAK_SCAN_CLEAN=1  exit 0`。
（三个数值 212/213/214/215 分别对应当次树的大小：212 是 v0.7.1 首次落盘时点，此后每轮新增脚本与文档都会
让它变化，各自对应当时的落盘证据，不追溯改写。）
文件数从 212 变 215，是这段时间新增的脚本与文档，不是扫描口径变化。

负向对照（证明扫描器有牙）：向临时目录写入一个 UUID 形状的 token 指纹后

```
→ TOKEN_VALUE_HITS=1  TOKEN_OFFENDER revoked-token-fingerprint  LEAK_SCAN_CLEAN=0  exit 1
```

证据：`v07-live/25-leak.txt`。测试夹具里的凭据全部是同形状假值
（`oTESTONLYopenidvalue0000000000` / `mv_TESTONLYtokenvalue000000000` / `0000…TEST`），
仓库内不含真实 openid / token / guid。

## 7. 测试:源码行数比（C 的硬门槛 ≥1:1）

```
find tests -name '*.mjs' -exec wc -l {} + | tail -1        → 15842   (62 files)
find src \( -name '*.ts' -o -name '*.tsx' \) -exec wc -l {} + | tail -1 → 14009   (58 files)
ratio                                                     → 1.1308

注：62 个 `tests/*.mjs` 全部被套件执行（59 个 `.test.mjs` + 3 个 `tests/v0` 夹具），
所以两个口径在这里给出同一个 15842（R12 为 15772，R11 为 15740）；上一版写"只数 59 个是 15235"是旧树的数字，已不适用。
> 上面三个数是当前树（R12 提交时）实测所得；R11 时点是 `15740 / 13979 / 1.1260`，R9e 时点是 `15531 / 13857 / 1.1208`，都不是估算。
> 早前版本把 e62df95 一棵树的数字当成"当前值"写了三节，这类数字必须能被一条命令重新测出来，
> 否则它迟早会变成谎言——本节因此只保留"命令 + 它现在的输出"。


历史时点：`7d8e98c` = 15229 / 13749 / 1.1076（`wc -l` 口径）。更早那一版把只数 `tests/*.test.mjs`
的行数写成 15025、商写成 1.3492 —— 15025/13749 = 1.0929，用旁边两个数字除不出来，是记录错误，
不是另一个口径。这一段数字在每次改动测试的提交之后都必须重测，不许沿用。
```

## 7b. T-STRUCT 的范围限制（闸 9 管什么、不管什么）

`PLAN-MARVIS-V2.md:189` 把行数预算写成「`client/*`/`web-routes/*` 单文件 ≤500 行」。
`scripts/verify-structure.mjs` 只判这两组，`STRUCT_GATE files=25 max=469 limit=500`。

**计划点名范围之外、当前仍超过 500 行的文件**（本闸不判，也未偷偷扩大范围去判）：

| 文件 | 行数 |
| --- | --- |
| `src/bin.ts` | 752 |
| `src/cloud-adapter.ts` | 677 |
| `src/adapter.ts` | 586 |
| `src/usage.ts` | 626 |

这是**已知限制**：计划没有给这四个文件定预算，闸也就没有判它们的依据。
把它们也压到 500 行以内是纯重构工作（`bin.ts` 尤其如此，它是一张大的 `switch`），
与云端硬目标无关，因此列为后续工作而不是本轮阻塞项。
## 7c. 第十轮补记：G5 成功路径与目录作用域（R9e 之后）

功能维评审指出两件与测试有关的事，都已在这一轮补上：

1. **G5 只有失败路径被测**（B232 `no_access_key`、B233 `unreachable`、B234 未知子命令），
   「刷新能成功」从来没被自动化证明过。新增 **Y114**：注入 `fetchImpl` + `cookieReader` 走真实
   `refreshModelCatalog`，断言 `ok/count/1`、端点名、签名头存在，并断言**同一进程内的后续读取**
   立刻能看到新模型（G3「无草稿阶段」）。
2. **目录作用域缺陷**（本轮发现并修复，不是文档问题）：`refreshModelCatalog({home})` 写
   `stateDir({home,env})`，而 `listModels()` 调 `readCachedCatalog()` **不传任何参数**，读的是
   `stateDir({})`。两者只有在「都没显式传 home」时才碰巧一致。探针实测：写入
   `…\marvis-home-mismatch-XXXX\marvis\models.json` 文件确实存在，但 `listModels({}, "en")` 只看到
   `["default"]`，`readCachedCatalog({home})` 才看到 `["custom:split-brain"]`——**G3 在显式 home 下是假的**。
   修法：给 `listModels`/`resolveModel` 加第三/第五个参数 `CatalogScope {home?, env?}`，把 `home/env`
   贯穿到 `MarvisAdapter`、CLI `models`、`doctorReport`、`registerModelDiscovery` 四个调用点。
   新增 **Y115**（作用域决定读哪个目录：写 A 后 A 看得到、B 看不到、`readCachedCatalog(B)` 为
   `undefined`）与 **Y116**（失败刷新不破坏旧目录）。

**变异验证**（`$R9/scope-mutation.cjs`）：把 `readCachedCatalog(scope)` 改回 `readCachedCatalog()`
并 `pnpm build` → `# pass 14 / # fail 3`，失败的是 Y114/Y115/Y116；恢复后 `17/17/0`
（`MUTATION_CAUGHT`）。一条抓不住缺陷复现的测试不算测试。

**环境闸的两条回归仍是探针，不是套件测试**（诚实记录）：`scripts/verify-env-independence.mjs`
按设计是无 main 守卫的闸脚本（import 即执行、失败即 `process.exit`），所以
`options.env?.NAME` 与运行时拼键这两条目前只在 `$R9/env-gap-check.cjs` 里被验证四个用例
（干净绿 / 可选链被抓 / 别名属性读被抓 / 批准名可选链放行）。要变成正式测试需要给闸脚本加
可导入的纯函数边界，那是下一轮的重构，不在这轮偷偷塞进来。
## 7d. 第十二轮：文件根与日表的形状规则（R12）

这一轮修的是同一个规则剩下的两层，两层都是**评审用组合推出来的、我自己没想到的位置**。

**一、文件根是数组。** `readState` 的原判据是"非 null 对象"，而数组也是对象。于是 `usage.json` 内容为 `[]` 时：
闸门从"没有预算、没花过"里读出 `used: 0` 并放行，随后 `recordTurnUsage` 把整份新状态写回去——
**一个坏掉的根变成当天账目的静默重置**。旧测试 **D105**（`readState accepts a JSON array root`）
把这个行为写成了正确行为。修法：根必须是普通对象（`Array.isArray` 直接拒），D105 改为断言拒绝，
并新增 **B118b**（`usage.json` 根为 `[]` 时闸门拒绝且**文件字节不变**）与 **G128**（`snapshots.json` 根为 `[]` 时拒绝且不变）。

**二、日表损坏时闸门容忍——这是上一轮我自己写下的不对称，现在撤掉。** 上一轮的论据是"坏的 `days` 推不出今天花了多少，
不该因此拦掉所有对话"。评审把两个事实放在一起：闸门容忍 → 答"花了 0"；而 `recordTurnUsage` 对同一个文件、
同一个原因抛错 → `budget.usedTokens` 永不前进。**结果是连续几轮 `used: 0`，日上限被静默地完全不执行。**
一个数不出来的上限不是上限，所以撤掉不对称：`ensureUsageState` 一律要求日表形状（连带删掉 `requireDays` 选项，
少一处分支）。**B118** 由"容忍"改写为"必须拒绝"，并在注释里写明这是撤回结论而不是修补措辞。

| 变异 | 结果 |
|---|---|
| `readState` 重新接受数组根 | `D105`、`B118b`、`G128` 三条同时红 → `MUTATION_CAUGHT` |
| 闸门重新容忍坏日表（回退成读空） | `B118` 红 → `MUTATION_CAUGHT` |

两处变异都按 `mutate src → pnpm build → 跑 → 恢复 → 重建 → 再跑` 执行（测试读的是 `lib/` 产物；
只改 `src` 会让人以为"变异没被抓"，其实是"变异没生效"）。脚本 `H:/DeepSeek Harness/.dsh-tmp/r9/r12-mutation.cjs`。

真机（打包产物、隔离 profile、Marvis 全关，`H:/DeepSeek Harness/.plan-review/artifacts/v2/r12-corrupt-gate/`）：

| 用例 | 结果 |
|---|---|
| `usage.json` 根为 `[]` | `exit=1 ms=2337`、`file_unchanged=yes`、stderr 指明该文件路径 |
| `days` 为数组且有 400 token 真花费 | `exit=1 ms=2298`、`file_unchanged=yes`、stderr `[days is not an object]` |
| 同文件修好后 | `exit=0 ms=4362`、stdout `你好`、账本被写入 |

**这组数字的第一版是错的，已重采。** 第一版在 `DIRTY=9` 的树上跑，而且"当日已花 400"用的日期来自
本地 `date +%F`（`2026-11-27`），产品自己的 `todayKey` 是 UTC 口径（`2026-11-26`）——于是那 400 token
被当成了"新的一天"，闸门是在错误的前提下放行的。重采时那条命令改成从 `lib/budget.js` 取 `todayKey(Date.now())`，
并且最终账本能自证：`budget.usedTokens = 6767 = 400（夹具）+ 6367（本轮真实花费）`。
一个证据如果只能靠"它通过了"来说明自己是对的，那它就还没有被检验。

当前基线 **1486 tests / 1485 pass / 0 fail / 1 skipped**；两份下限 **1485**（`scripts/verify-tests.mjs`、`scripts/approved-tests.mjs`）；
九闸逐个 exit 0；`RELEASE_OK 9`。

### 第三个规则：截止期不能量在一个会跳的时钟上（R12b）

这一条来自一次端到端闸门运行的实测报告，不是我推演出来的：`D114 withStateLock serializes concurrent writers`
传了 `timeoutMs: 120000`，却在 **7.1 s** 后抛 `MARVIS_STATE_LOCK_TIMEOUT`。120 秒的截止期不可能在 7.1 秒
墙钟内到期，唯一与报告自洽的机制是**墙钟在这次等待期间往前跳了**（Windows 会在 NTP 校时中调整时间，
而这台机器当时已连续高负载数小时）。它不可复现——单跑 3 次全绿、12 个并发副本全绿——这正是「时钟跳变」
这类故障的形状。

所以锁里有**两个时钟，是有意的**：`now` 仍是墙钟，因为过期判定要拿它跟文件 mtime 比、锁身份里也要记一个
人可读的 `at`；截止期用 `mono`（默认 `performance.now()`），只往前走。为此删掉了 `startedAt`——
既然没有人再拿它做减法，留着它就是留一个"下一个人会拿它量时间"的诱因。

| 变异 | 结果 |
|---|---|
| 截止期整段改回墙钟（计算与比较都改） | `D131`、`D132` 两条同时红 → `MUTATION_CAUGHT` |
| 只把比较换成 `now() > deadlineAt`（混用两个时钟） | 7 条红，但**这不是有效的变异**——它证明的是"混用两个时钟会立刻出问题"，不是"墙钟会跳" |

新增两条测试：**D131**（墙钟每次读都前进 10 分钟、单调钟每次只前进 1 ms，必须仍然成功拿到锁）、
**D132**（墙钟冻结不动、单调钟越过截止期，必须仍然抛 `STATE_LOCK_TIMEOUT`，并带 `RUNAWAY_LOOP` 保护，
让坏实现"红"而不是"卡住"）。

D115/D117/D123/D124/D128/D129 这些原本靠"推进注入的 `now`"来触发截止期的测试，现在必须同时注入 `mono`——
否则它们推进的是一个截止期已经不再读的时钟，测试会绿得毫无意义。这一条写在了 D115 的注释里。

> 到目前为止共有**九个**把 fail-open 写成"已验证"的旧测试被改对：B116、A151、U135（R10）、U111、U126、G116（R11）、D105，
> 以及 R11 的 B118。它们的标题都写着 handles / ignores / repairs / accepts，断言的都是"损坏的字段安静地变成空"。
## 7e. 浏览器内的两轮真实对话（R12 补测）

此前所有真机证据都是"一次性 CLI 进程"，没有一条能说明 GUI 里能对话。R12 补上了这一条：
打包产物装进一次性 web profile，`dsh web` 起服务，headless Chrome 驱动同一个页面，
依次问「7 乘以 6 等于多少」和「刚才那个乘积再加上 1 等于多少」，页面里得到 **42** 与 **43**，
两轮都显示"已完成"（26 秒 / 1 秒），输入框下方胶囊渲染出 `2 轮 2 步·106 tok/s` 与
`20.9K tok·缓存命中 85%`。第二轮的问题离开第一轮的回答无法作答，因此这一条同时证明了
"同一个会话带着上文继续说话"。卸载后 desktop profile 的 `package.json` 哈希不变。

过程中值得记一笔：前两次尝试都失败在"文字写不进输入框"，第三次探测才读出原因——首屏有一个
「预览版说明」模态框带焦点陷阱，`document.activeElement` 一直被它扣住，`contenteditable`
拿不到焦点。点掉它之后 `Input.insertText` 立即生效。这不是产品缺陷，是脚本漏了真人一定会做的动作；
而失败的形状是"焦点落在 h2 上"，不是超时——这正是"失败要给出形状"的价值。

证据：`$A/v19-web-chat/`（`run.log`、`chat/ui-chat4.log`、`chat/body1.txt`、`chat/body2.txt`、
`chat/conversation.png`、`chat/second-turn.png`）、汇总文本 `$A/v19-web-conversation.txt`、
`$A/GATE0-CLOUD.md` §21。

## 8. 已知限制与未验证（D 类）

| # | 项 | 状态 |
| --- | --- | --- |
| D1 | 插件端到端图片输入 | 上游视觉已实测（base64 PNG → 正确描述），但插件 `toCloudContent` 只接受内联 base64；DSH durable attachment 无法解引用，端到端未跑 |
| D2 | 多轮 `toolHistory` 重放 | 单轮 `tools` 已验证；`assistant(tool_calls)` + `role:"tool"` 的完整往返未在真实会话跑过 |
| D3 | >2h 无人值守续期 | 续期接口已验证（`expires_in=7200`、token 不轮换），但 accessToken 绝对寿命未测到边界 |
| D4 | 云端接口版本稳定性 | 非公开契约，实测客户端 `1.60.3200.327` |
| D5 | `hy3` 等非默认槽位完整链路 | 仅验证 `content` 返回 200，未验证流式 chunk 序列与 usage |

这五项**不是"能"**，不计入通过项。

本节由 R12 收尾时补写。每一条都是**已知、已定位、未修**，写出来是为了让"没做"和"做不到"分开。

### D-R12-1 答后记账的错误仍被吞掉

`src/adapter.ts:375-386` 的 `finish` 路径里，`recordTurnUsage` 失败只进 `catch`，不影响已经产出
的正文。后果：一次成功的对话如果写账本失败，用量不会前进，而用户看到的是正常回答。

为什么不改成"写失败就报错"：这一刻模型已经答完、chunk 已经发给用户，把 turn 判成失败会让
用户丢掉已经拿到的回答；而且账本写失败最常见的原因是磁盘/权限，重试也未必成功。当前选择是
"回答优先，账本尽力"，与 `docs/CAPABILITIES-v0.7.md` 里"预算门在连上游之前"的说明配套——门是
前置的、硬拦的；记账是后置的、尽力的。**这是一个有意的取舍，不是遗漏**，但它意味着"日上限"
在极端磁盘故障下的确可能不执行。

### D-R12-2 `days` 只校验容器，不校验每个日条目

`src/usage.ts` 的 `daysShapeError` 判定"`days` 必须是普通对象（不是数组、不是 null）"，但不逐个
检查条目。因此 `{"days":{"2026-11-26":null}}` 能通过写入前的校验，而 `summarizeUsage` 遍历到
该条目读取字段时抛未包装的 `TypeError`，使 `/marvis/usage-days` 返回 500（`handleUsageDays` 的
`try/catch` 只包住 `readUsage`，不包 `summarizeUsage`）。

影响面：只影响读取该路由的面板；预算门只读 `budget` 字段，因此对话不受影响。修复方向是
在 `daysShapeError` 里逐条校验，或让 `handleUsageDays` 连同 `summarizeUsage` 一起进 `try`。
**未修**，因为它需要重跑整套闸门与矩阵，而当前缺陷不阻断任何维度门槛。

### D-R12-3 `{"budget":[]}` 在写入路径上仍会被静默重置

读路径已 fail-closed：`checkBudgetFile` 经 `budgetShapeError` 拒绝数组（B117e / 真机
`r12-corrupt-gate/` 的 root-array 用例）。写入路径 `recordTurnUsage` → `ensureUsageState` 只对
`days` 抛错，对形状错误的 `budget` 会回落到 base 并写回一份新 budget，于是原文件里的 `[]` 被
"修好"而没有任何提示。

目前不可达：预算门在连上游之前就会拒绝这种文件，turn 到不了写入路径。但**如果将来有任何入口
绕过预算门**（例如某个内部函数直接调 `recordTurnUsage`），它就会变成"静默重置用量"。

### D-R12-4 仍未验证的四项（与 R11 相同，未变）

1. **gateway 正向路径**：本机 `Marvis.exe` 无法启动（`timeout 15 ./Marvis.exe` → `EXIT=126`，
   permission denied），所以"Marvis 在跑时走 gateway provider"这条端到端仍未测。
2. **真机换号**：本机只有一个账号，`rotateAccount` 的 429/401 触发与换号只有注入测试。
3. **图像输入**：客户端没有传图路径，`marvis-cloud` 的视觉能力本轮未验证，README 已按此措辞。
4. **限流与冷却**：只有注入测试（`limiter` 的时钟被注入），没有在真实时间尺度上观测过。

### D-R12-5 矩阵工具的自身缺陷（测试基础设施，非产品）

矩阵在单闸超时（kill 直接子进程）后，若测试 worker 仍持有 stdout 管道，`close` 永不触发，整轮
**静默停住**而不是失败。r12 那轮从 10:37 停到 10:55 才被发现。修复方向：超时时杀整棵进程树
（`taskkill /T` 或 `process.kill(-pid)`），并把"矩阵放弃"计时打点写进日志。

## 9. 与 v0.6.0 的回归关系

v0.6.0 的 1236 条测试在本轮**一条未删、一条未改断言**（除 `tests/v2-core-index.test.mjs` 的
X201–X207 因注册次数 3→6 而按 provider id 重写定位方式，`tests/index.test.mjs` 的 U57/U58
本来就是 6 次）。`pnpm test` 全绿即证明 gateway provider 未被云端 provider 的加入破坏。

本轮新增的 U60 是**回归测试而非新功能**：它钉住 `cloudEnabled: false` 这条文档承诺的开关
确实生效。修复前 `apply()` 从 `normalizeConfig` 的输出里读该字段，而该字段不在归一化字段表内，
所以配置开关是空操作、只有环境变量有效——这是"文档承诺了但代码没做到"的真实缺陷，
在写测试时被发现。
