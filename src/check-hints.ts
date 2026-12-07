/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * What the operator can do about a health check.
 *
 * The detail sentence in `buildChecks()` says what was observed; this table says what to try.
 * Keyed by check id so the console never has to own a second copy of the id vocabulary, and a
 * missing row degrades to an empty hint (which the console does not draw) instead of a wrong
 * instruction.
 *
 * Split out of `web-routes-console.ts` in v1.6.0 to keep that module under the 500-line gate;
 * the content is unchanged.
 */
export interface CheckHint {
  zh: string
  en: string
}

/**
 * The "what now" half of every verdict.
 *
 * Kept as a table rather than a parameter because the id already identifies the check: the detail
 * sentence says what was observed, this one says what the operator should try. A row missing here
 * degrades to an empty hint, which the console simply does not draw — never to a wrong instruction.
 */
export const CHECK_HINTS: Record<string, CheckHint> = {
  'gateway.reachable': {
    zh: '启动 Marvis 桌面客户端，等它完成登录后点刷新；端口不是 10123 时改 gatewayPort。',
    en: 'Start the Marvis desktop client, wait for it to sign in, then refresh; set gatewayPort if it does not use 10123.',
  },
  'gateway.agentReady': {
    zh: '在客户端里打开一次对话，让助手完成初始化后再试。',
    en: 'Open one conversation in the client so the agent finishes initialising, then retry.',
  },
  'auth.source': {
    zh: '跑 dsh-marvis login 重新抓一次凭据；确认本机 Marvis 已登录。',
    en: 'Run dsh-marvis login to capture a fresh credential; make sure the desktop app is signed in.',
  },
  'cloud.risk': {
    zh: '风控是按机器算的：把自动换号关掉、只用一个账号，等退避结束后再发；连续失败会拉长退避到最多 5 分钟。',
    en: 'The block is per machine: turn automatic switching off, use one account, and retry after the cooldown; repeated blocks stretch it to five minutes.',
  },
  'cloud.riskHistory': {
    zh: '这条只是历史：窗口结束、请求已经恢复，不需要处理。下次遇到时不要连着重试——每一次重试都在给同一台机器的计数添一笔，只会把窗口拖长。',
    en: 'This is history: the window has ended and requests work again, so there is nothing to fix. Next time, do not retry in a loop — every attempt adds to the same machine counter and stretches the window.',
  },
  'cloud.addon': {
    zh: '云端通道真正干活的是一个随 Marvis 客户端安装的原生组件。没找到它时，账号再健康也发不出请求；装一次客户端，或用 MARVIS_BEACON_ADDON 指向那个文件。',
    en: 'The cloud channel is signed by a native addon that ships with the Marvis client. Without it, healthy accounts still cannot send a request; install the client once, or point MARVIS_BEACON_ADDON at the file.',
  },
  'cloud.vault': {
    zh: '打开「云端账号」页，用 QQ 登录、微信登录，或从本机客户端导入一个账号。',
    en: 'Open the Cloud tab and sign in with QQ or WeChat, or import the account from the desktop client.',
  },
  'cloud.usable': {
    zh: '在「云端账号」页对任意一个过期账号点「重新登录」；登录后它会重新变成可用。',
    en: 'Pick any expired account on the Cloud tab and sign in again; it becomes usable immediately.',
  },
  'cloud.renewal': {
    zh: '带 refresh token 的账号会在后台自动续期；没有 refresh token 的只能到期前重新登录一次。',
    en: 'Accounts with a refresh token renew in the background; the others need a fresh sign-in before they expire.',
  },
  'cloud.credits': {
    zh: '积分来自云端钱包接口，打开「云端账号」页会顺带刷新；不需要本机客户端。',
    en: 'Credits come from the cloud wallet endpoint and refresh with the Cloud tab; no desktop client needed.',
  },
  'cloud.active': {
    zh: '在「云端账号」页点任意一行即可把那个账号设为当前使用；下次请求会立刻走它。',
    en: 'Click any row on the Cloud tab to make that account the active one; the next request uses it immediately.',
  },
  'wallet.fresh': {
    zh: '打开概览页并点刷新（带 fresh=1）强制重新读一次余额。',
    en: 'Open the overview tab and refresh (fresh=1) to force a new balance read.',
  },
  'budget.over': {
    zh: '这是插件自己的日预算，不是 Marvis 额度。只有新增输入与输出计入，缓存读取只记账不收费；调大 budgetDailyTokens、设成 0 取消本地上限（由账号积分决定何时停），设 budgetEnabled: false，或等明日重置。',
    en: 'This is the plugin\'s own daily cap, not a Marvis quota. Only fresh input and output are charged — cache reads are recorded but not counted. Raise budgetDailyTokens, set it to 0 to follow the pool credits instead, set budgetEnabled: false, or wait for the daily reset.',
  },
  'limiter.consecutiveRateLimits': {
    zh: '降低 maxConcurrent 或调大 minIntervalMs，等冷却结束再继续。',
    en: 'Lower maxConcurrent or raise minIntervalMs, then wait out the cooldown.',
  },
  'state.dir': {
    zh: '检查目录权限，或在配置里换一个可写的 stateDir。',
    en: 'Check the directory permissions, or point stateDir at a writable location.',
  },
  'models.count': {
    zh: '确认客户端已登录且模型目录加载完成，然后刷新。',
    en: 'Make sure the client is signed in and its model catalogue loaded, then refresh.',
  },
  'snapshots.age': {
    zh: '打开一次概览页即可写入今日快照；长期不写说明每日快照没在跑。',
    en: 'Open the overview tab once to record today; a long gap means the daily job is not running.',
  },
  'accounts.empty': {
    zh: '点账号池页的「本机登录」按钮自动探测，或在下面手动添加一个账号。',
    en: 'Use the detect entry on the account-pool tab, or add an account by hand below it.',
  },
  'check.error': {
    zh: '这一项的数据读不出来；刷新一次，若仍然失败请把诊断页内容一起反馈。',
    en: 'This check could not read its input; refresh once, and include the diagnostics page if it persists.',
  },
  // v1.27.3: the auto-fold capability. Two distinct situations, one hint each would be nicer,
  // but the check reports a single id — so the hint covers the actionable case: when the host
  // compaction service is out of reach, the LOCAL fold is what runs, and it needs nothing.
  'rescue.services': {
    zh: '这一项只说明超窗时用哪条折叠路径：宿主压缩服务可用就用它，不可用（dsh-web-app 把 compaction 放在 preset 隔离域内，宿主平面读不到）就改用插件自带的本地折叠——两条都不需要你设置。想关掉整体自动折叠，去「上下文」tab。',
    en: 'This only reports which folding path a context overflow will use: the host compaction service when reachable, otherwise the plugin own local fold (dsh-web-app keeps compaction inside the Agent preset isolation scope, so a host-plane plugin cannot see it). Neither needs any setup from you. To disable folding entirely, use the Context tab.',
  },
}

/** The hint for one check id; an unknown id yields empty strings, never a guess. */
export function checkHintFor(id: string): CheckHint {
  return CHECK_HINTS[id] ?? { zh: '', en: '' }
}
