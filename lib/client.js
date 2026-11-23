/**
 * dsh-connect-marvis — client half (U2: settings page).
 *
 * One bundle, one slot family: a "Marvis" page in Settings that reads the three
 * plugin routes (`/marvis/summary|snapshots|usage-days`) and renders six cards.
 * Rules kept from the shipped client plugins:
 *   1. The factory stays side-effect free; every fetch/timer/listener is created
 *      inside a component effect or an `apply()` scope that `ctx.effect` owns.
 *   2. A failed read keeps the last good values (no zeroing, no error page).
 *   3. Slot names are the slot keys; the contribution id is the package name.
 *   4. Only theme tokens for colour, so light/dark both work.
 */
window.__ModuleLoader__.load({
  id: 'dsh-connect-marvis',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;

    var React = require('react')
    var ReactDOM = null
    try {
      ReactDOM = require('react-dom')
    } catch (error) {
      ReactDOM = null
    }

    var PACKAGE_ID = 'dsh-connect-marvis'
    var SECTION_SLOT = 'settings.section'
    var ICON_SLOT = 'settings.section.icon'
    var SECTION_ORDER = 34
    var SUMMARY_PATH = '/marvis/summary'
    var SNAPSHOTS_PATH = '/marvis/snapshots'
    var USAGE_PATH = '/marvis/usage-days'
    var MODELS_PATH = '/marvis/models'
    var CAPABILITIES_PATH = '/marvis/capabilities'
    var DIAGNOSTICS_PATH = '/marvis/diagnostics'
    var ACTION_USE = '/marvis/account-use'
    var ACTION_REMOVE = '/marvis/account-remove'
    var ACTION_TEST = '/marvis/account-test'
    var ACTION_REFRESH = '/marvis/account-refresh'
    var ACTION_BATCH = '/marvis/accounts-test-batch'
    var ACTION_EXPORT = '/marvis/accounts-export'
    var ACTION_IMPORT = '/marvis/accounts-import'
    var ACTION_REDETECT = '/marvis/accounts-redetect'
    var ACTIVITY_PATH = '/marvis/activity'
    var POOL_PATH = '/marvis/pool'
    var ACTION_POOL = '/marvis/pool-policy'
    var STYLE_ID = PACKAGE_ID + '-settings-styles'
    var REFRESH_MS = 5 * 60 * 1000
    var PILL_SLOT = 'conversation.input.right'
    var LABEL_SLOT = 'conversation.input.model.label'
    var PILL_ORDER = 4
    // Test-only switch (Gate 0 three-state experiment): skip the model.label registration entirely.
    var MODEL_LABEL_OFF = typeof globalThis !== 'undefined' && globalThis.__DCM_MODEL_LABEL_OFF__ === true

    var inject = ['slots']

    /** Inline dictionaries; `locale/*.json` ships the same key set (C05). */
    var COPY = {
      zh: {
        poolPolicyTitle: "自动换号策略",
        poolPolicyHint: "当前账号限流、额度用尽或登录失效时，自动切到池里可用的下一个账号。只在发出请求前切换：一旦开始回答就不再换。",
        poolStats: "可用 {usable} · 冷却中 {benched}",
        autoSwitchOn: "自动换号：开",
        autoSwitchOff: "自动换号：关",
        switchQuota: "额度用尽换号",
        switchRateLimit: "限流换号",
        on: "开",
        off: "关",
        poolPolicySaved: "换号策略已更新",
        poolPolicyFile: "策略文件",
        nav: 'Marvis',
        title: '本机 Marvis',
        subtitle: '省心组合 · 本机 gateway',
        balance: '剩余 token 额度',
        today: '今日已用',
        budget: '预算余量',
        days: '预估可用天数',
        accounts: '账号池',
        rateLimit: '限流状态',
        model: '模型 / 推理强度',
        snapshot: '每日额度快照（非签到）',
        refresh: '刷新',
        refreshing: '刷新中…',
        notConfigured: '未配置账号池',
        accountTitle: '当前登录账号',
        accountSignedIn: '已登录',
        accountSignedOut: '未登录',
        accountUnknown: '读不到登录态',
        accountReason: '原因',
        identityNoNickname: '（无昵称）',
        identityType: '登录方式',
        identityExpiresIn: 'token 剩余',
        normal: '正常',
        insufficient: '观测不足',
        observedDays: '基于 {n} 天真实用量',
        noData: '暂无数据',
        stale: '缓存',
        connection: '连接',
        ready: '已连接',
        noToken: '未找到凭据',
        auth: '鉴权失败',
        unreachable: 'gateway 不可达',
        agentNotReady: 'agent 未就绪',
        unknown: '未知状态',
        budgetOver: '预算已用完',
        percent: '占比',
        accountsActive: '活动账号',
        accountsNone: '无',
        pillTitle: 'Marvis 额度',
        pillPercent: '额度占比',
        limiterActive: '冷却中',
        limiterIdle: '正常',
        snapshotEmpty: '暂无快照数据',
        effortUnavailable: 'Marvis 未提供推理强度（该服务没有 effort 档位）',
        effortMissing: '推理强度：Marvis 未提供',
        use: "切换",
        test: "测试",
        refreshOne: "刷新额度",
        remove: "移除",
        lastOkAt: "最近成功",
        never: "从未",
        walletOf: "钱包",
        lastError: "最近错误",
        benched: "已停用",
        modelId: "模型 ID",
        contextWindow: "最大上下文",
        maxTokens: "最大输出",
        contextNote: "（上限是保护值，不是实测窗口）",
        effortLabel: "推理强度",
        modelDefault: "默认",
        capabilitiesIntro: "本机 gateway 共 {n} 个 action，按用途分为以下分组。",
        absentTitle: "本服务不提供的能力",
        diagConnection: "连接",
        gatewayHost: "gateway 地址",
        reachable: "可访问",
        agentReady: "agent 就绪",
        authSource: "凭据来源",
        maskedToken: "凭据（掩码）",
        diagState: "状态与版本",
        version: "版本",
        stateDir: "状态目录",
        modelCount: "模型数",
        diagLimiter: "限流",
        limiterEnabled: "启用",
        minInterval: "最小间隔",
        maxConcurrent: "最大并发",
        diagBudget: "每日预算",
        budgetEnabled: "启用",
        budgetDaily: "每日上限",
        diagErrors: "诊断错误",
        noErrors: "无错误",
        actionOk: "操作成功：{action}",
        actionFailed: "操作失败：{action}",
        tabOverview: "总览",
        tabAccounts: "账号池",
        tabModels: "模型",
        tabCapabilities: "能力",
        tabDiagnostics: "诊断",
        addViaCli: "用 CLI 添加：node lib/bin.js accounts add --label <名称> --token-stdin",
        poolTitle: "账号池",
        poolSelected: "已选 {n}/{total}",
        selectAll: "全选",
        selectNone: "全不选",
        batchTest: "测试勾选的账号",
        redetect: "重新检测账号",
        exportAccounts: "导出账号",
        importAccounts: "导入账号",
        exportWarn: "导出默认不含 token；含 token 的文件等同密码，别外传。",
        importMode: "导入方式",
        importMerge: "合并（同名跳过）",
        importReplace: "替换（先清空）",
        activityTitle: "活动记录",
        activityEmpty: "暂无账号池活动。",
        activityLimit: "最近 {n} 条",
        batchResult: "批量测试：{passed}/{tested} 通过",
        importResult: "导入：新增 {added}，跳过 {skipped}，失败 {failed}",
        exportDone: "已导出 {n} 个账号",
        redetectResult: "检测完成：{reason}",
        copyCommand: "复制命令",
        accountFingerprint: "账号指纹",
        daysLeft: "天",
        limiter: "限流",
        yes: "是",
        no: "否",
        // v0.4 tab polish (W1): relative time, usage trend, CLI hint, diag timestamp.
        minutesAgo: "{n} 分钟前",
        hoursAgo: "{n} 小时前",
        daysAgo: "{n} 天前",
        justNow: "刚刚",
        usageTrend: "每日用量趋势",
        usageEmpty: "数据不足（需 ≥2 天）",
        addViaCliHint: "复制到终端执行（本页不会代跑命令）",
        benchedUntil: "停用到 {at}",
        diagChecked: "最近一次检查",
        walletBar: "钱包占比",
        pillTooltip: "Marvis 额度：{avail} / {total}（{pct}）",
      },
      en: {
        poolPolicyTitle: "Automatic account switching",
        poolPolicyHint: "When the active account is throttled, out of credit or its login is rejected, the pool switches to the next usable account. Switching happens before a request is sent; once an answer starts, it never switches.",
        poolStats: "usable {usable} · cooling down {benched}",
        autoSwitchOn: "Auto-switch: on",
        autoSwitchOff: "Auto-switch: off",
        switchQuota: "Switch when out of credit",
        switchRateLimit: "Switch on rate limit",
        on: "on",
        off: "off",
        poolPolicySaved: "Switching policy updated",
        poolPolicyFile: "Policy file",
        nav: 'Marvis',
        title: 'Local Marvis',
        subtitle: 'Smart mix · local gateway',
        balance: 'Remaining tokens',
        today: 'Used today',
        budget: 'Budget left',
        days: 'Estimated days left',
        accounts: 'Account pool',
        rateLimit: 'Rate limiting',
        model: 'Model / effort',
        snapshot: 'Daily quota snapshot (not check-in)',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        notConfigured: 'No account pool configured',
        accountTitle: 'Signed-in account',
        accountSignedIn: 'Signed in',
        accountSignedOut: 'Not signed in',
        accountUnknown: 'Sign-in state unavailable',
        accountReason: 'reason',
        identityNoNickname: '(no nickname)',
        identityType: 'Sign-in',
        identityExpiresIn: 'Token expires in',
        normal: 'Normal',
        insufficient: 'Not enough data',
        observedDays: 'From {n} days of real usage',
        noData: 'No data yet',
        stale: 'cached',
        connection: 'Connection',
        ready: 'Connected',
        noToken: 'No credential',
        auth: 'Authentication failed',
        unreachable: 'Gateway unreachable',
        agentNotReady: 'Agent not ready',
        unknown: 'Unknown state',
        budgetOver: 'Budget exhausted',
        percent: 'share',
        accountsActive: 'Active account',
        accountsNone: 'None',
        pillTitle: 'Marvis quota',
        pillPercent: 'Quota share',
        limiterActive: 'Cooling down',
        limiterIdle: 'Normal',
        snapshotEmpty: 'No snapshot data yet',
        effortUnavailable: 'Marvis does not expose reasoning effort (the service has no effort levels)',
        effortMissing: 'Reasoning effort: not provided by Marvis',
        use: "Use",
        test: "Test",
        refreshOne: "Refresh balance",
        remove: "Remove",
        lastOkAt: "Last success",
        never: "Never",
        walletOf: "Wallet",
        lastError: "Last error",
        benched: "Benched",
        modelId: "Model id",
        contextWindow: "Max context",
        maxTokens: "Max output",
        contextNote: "(a guard value, not a measured window)",
        effortLabel: "Reasoning effort",
        modelDefault: "Default",
        capabilitiesIntro: "The local gateway exposes {n} actions, grouped by purpose below.",
        absentTitle: "Not provided by this service",
        diagConnection: "Connection",
        gatewayHost: "Gateway",
        reachable: "Reachable",
        agentReady: "Agent ready",
        authSource: "Credential source",
        maskedToken: "Credential (masked)",
        diagState: "State and version",
        version: "Version",
        stateDir: "State dir",
        modelCount: "Models",
        diagLimiter: "Rate limiting",
        limiterEnabled: "Enabled",
        minInterval: "Min interval",
        maxConcurrent: "Max concurrency",
        diagBudget: "Daily budget",
        budgetEnabled: "Enabled",
        budgetDaily: "Daily cap",
        diagErrors: "Diagnostic errors",
        noErrors: "No errors",
        actionOk: "Done: {action}",
        actionFailed: "Failed: {action}",
        tabOverview: "Overview",
        tabAccounts: "Accounts",
        tabModels: "Models",
        tabCapabilities: "Capabilities",
        tabDiagnostics: "Diagnostics",
        addViaCli: "Add with the CLI: node lib/bin.js accounts add --label <name> --token-stdin",
        poolTitle: "Account pool",
        poolSelected: "{n}/{total} selected",
        selectAll: "Select all",
        selectNone: "Select none",
        batchTest: "Test selected",
        redetect: "Re-detect accounts",
        exportAccounts: "Export accounts",
        importAccounts: "Import accounts",
        exportWarn: "Exports omit tokens by default; a file with tokens is a password — keep it private.",
        importMode: "Import mode",
        importMerge: "Merge (skip same label)",
        importReplace: "Replace (clear first)",
        activityTitle: "Activity",
        activityEmpty: "No account-pool activity yet.",
        activityLimit: "Last {n}",
        batchResult: "Batch test: {passed}/{tested} passed",
        importResult: "Imported: {added} added, {skipped} skipped, {failed} failed",
        exportDone: "Exported {n} accounts",
        redetectResult: "Detected: {reason}",
        copyCommand: "Copy command",
        accountFingerprint: "Account fingerprint",
        daysLeft: "days",
        limiter: "Limiter",
        yes: "yes",
        no: "no",
        // v0.4 tab polish (W1): relative time, usage trend, CLI hint, diag timestamp.
        minutesAgo: "{n} min ago",
        hoursAgo: "{n} h ago",
        daysAgo: "{n} d ago",
        justNow: "just now",
        usageTrend: "Daily usage trend",
        usageEmpty: "Not enough data (needs ≥2 days)",
        addViaCliHint: "Copy into a terminal (this page never runs commands)",
        benchedUntil: "Benched until {at}",
        diagChecked: "Last checked",
        walletBar: "Wallet share",
        pillTooltip: "Marvis quota: {avail} / {total} ({pct})",
      },
    }

    var hostLocale = null

    function readLocaleService(ctx) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          var service = ctx.get('locale')
          if (service && typeof service.getLocale === 'function') return service
        }
      } catch (error) {
        /* optional service; absent in tests and in shells without it */
      }
      return null
    }

    function hostLanguage() {
      try {
        if (hostLocale && typeof hostLocale.getLocale === 'function') {
          var snapshot = hostLocale.getLocale()
          if (snapshot && typeof snapshot.active === 'string' && snapshot.active) return snapshot.active
        }
      } catch (error) {
        /* fall through */
      }
      try {
        if (typeof navigator !== 'undefined' && navigator && navigator.language) return String(navigator.language)
        if (typeof document !== 'undefined' && document && document.documentElement && document.documentElement.lang) {
          return String(document.documentElement.lang)
        }
      } catch (error) {
        /* fall through */
      }
      return 'en'
    }

    function localeId() {
      return String(hostLanguage()).toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
    }

    function copy() {
      return COPY[localeId()]
    }

    /** `—` for anything we do not know. Never render a fabricated 0. */
    function dash(value) {
      return value === null || value === undefined || value === '' ? '—' : value
    }

    function formatBalance(value, locale) {
      var number = Number(value)
      if (value === null || value === undefined || !Number.isFinite(number)) return '—'
      try {
        return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US').format(number)
      } catch (error) {
        return String(number)
      }
    }

    function formatPercent(value) {
      var number = Number(value)
      if (value === null || value === undefined || !Number.isFinite(number)) return '—'
      return number.toFixed(2) + '%'
    }

    function formatDays(value, text) {
      var number = Number(value)
      if (value === null || value === undefined || !Number.isFinite(number)) return text.insufficient
      return String(number) + ' d'
    }

    function fetchJson(path) {
      return fetch(path, { cache: 'no-store', credentials: 'omit', headers: { accept: 'application/json' } }).then(function (response) {
        if (!response || !response.ok) throw new Error('HTTP ' + (response ? response.status : '?'))
        return response.json()
      })
    }

    /** POST a JSON body; the routes answer 400/403 for shape/permission errors. */
    function postJson(path, body) {
      return fetch(path, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'omit',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      }).then(function (response) {
        var status = response ? response.status : 0
        if (!response || !response.ok) throw new Error('HTTP ' + status)
        return response.json()
      })
    }

    function readAll() {
      return Promise.allSettled([
        fetchJson(SUMMARY_PATH + '?fresh=0'),
        fetchJson(SNAPSHOTS_PATH + '?days=7'),
        fetchJson(USAGE_PATH + '?days=7'),
        fetchJson(MODELS_PATH),
        fetchJson(CAPABILITIES_PATH),
        fetchJson(DIAGNOSTICS_PATH),
        fetchJson(ACTIVITY_PATH + '?limit=20'),
        fetchJson(POOL_PATH),
      ]).then(function (settled) {
        var pick = function (i) {
          return settled[i].status === 'fulfilled' ? settled[i].value : null
        }
        return {
          summary: pick(0),
          snapshots: pick(1),
          usage: pick(2),
          models: pick(3),
          capabilities: pick(4),
          diagnostics: pick(5),
          activity: pick(6),
          pool: pick(7),
        }
      })
    }



    /** Compact token count for the capsule (`9.1M`, `912K`, `42`); unknown stays `—`. */
    function formatCompact(value, locale) {
      if (typeof value !== 'number' || !isFinite(value)) return '—'
      var abs = Math.abs(value)
      var scaled = value
      var suffix = ''
      if (abs >= 1e9) {
        scaled = value / 1e9
        suffix = 'B'
      } else if (abs >= 1e6) {
        scaled = value / 1e6
        suffix = 'M'
      } else if (abs >= 1e3) {
        scaled = value / 1e3
        suffix = 'K'
      } else {
        return String(Math.round(value))
      }
      var fixed = Math.abs(scaled) >= 100 ? scaled.toFixed(0) : scaled.toFixed(1)
      var normalized = fixed.replace(/\.0$/, '')
      try {
        return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: 1 }).format(Number(normalized)) + suffix
      } catch (error) {
        return normalized + suffix
      }
    }

    /**
     * Which provider the conversation currently has selected.
     *
     * `conversation.input.right` is an ordered list slot rendered with EMPTY props
     * (`renderSlot(slot, {})`), so the capsule cannot read the selection from its own
     * props. The truth lives in the other slot this bundle owns:
     * `conversation.input.model.label` is called once per provider row with
     * `{ provider, model, placement, selected }`, and exactly one row carries
     * `selected: true`. We record that here and notify the capsule.
     */
    var activeProviderId = null
    var activeModelName = null
    var activeEffort = null
    var selectionListeners = []

    function notifySelection() {
      var list = selectionListeners.slice()
      for (var i = 0; i < list.length; i += 1) {
        try {
          list[i](activeProviderId)
        } catch (error) {
          /* a broken listener must not break the label row */
        }
      }
    }

    /** @param {function(string|null): void} listener @returns {function(): void} unsubscribe */
    function subscribeSelection(listener) {
      selectionListeners.push(listener)
      return function () {
        var index = selectionListeners.indexOf(listener)
        if (index >= 0) selectionListeners.splice(index, 1)
      }
    }

    /**
     * Called during ModelLabel render (a render-time side effect on a module variable is
     * safe: no setState happens here, listeners only *schedule* their own work).
     * @returns {boolean} true when the selection actually changed
     */
    function recordModelSelection(props) {
      if (!props || props.selected !== true) return false
      var next = providerIdOf(props)
      var name = modelNameOf(props)
      var effort = modelEffortOf(props)
      if (next === activeProviderId && name === activeModelName && effort === activeEffort) return false
      activeProviderId = next
      activeModelName = name
      activeEffort = effort
      notifySelection()
      return true
    }

    /** Model display name from the label props (`null` when the row has none). */
    function modelNameOf(props) {
      if (!props || !props.model) return null
      var name = props.model.name || props.model.displayName || props.model.id
      return name ? String(name) : null
    }

    /** Effort of the *selected* row, e.g. `high`; `null` when the provider has no levels. */
    function modelEffortOf(props) {
      var reasoning = props && props.model && props.model.reasoning ? props.model.reasoning : null
      if (!reasoning) return null
      var effort = reasoning.defaultEffort || reasoning.effort || null
      return effort ? String(effort) : null
    }

    /**
     * What the composer is actually pointed at. The settings page reads this as a fallback
     * when the URL carried no `?model=` — it is observed, not guessed.
     */
    function liveSelection() {
      if (!activeProviderId) return null
      return { provider: activeProviderId, model: activeModelName, reasoningEffort: activeEffort, source: 'client' }
    }

    function activeSelection() {
      return activeProviderId
    }

    /** Capsule visibility: only when the conversation's selected provider is marvis. */
    function shouldShowPill() {
      return activeProviderId === 'marvis'
    }

    function providerIdOf(props) {
      if (!props) return null
      if (props.provider && typeof props.provider === 'object' && props.provider.id) return String(props.provider.id)
      if (props.session && props.session.provider && props.session.provider.id) return String(props.session.provider.id)
      return null
    }

    /** Full grouped integer (`9,123,456`) for the capsule and panel; unknown stays `—`. */
    function formatFull(value, locale) {
      var number = Number(value)
      if (value === null || value === undefined || value === '' || !Number.isFinite(number)) return '—'
      try {
        return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: 0 }).format(number)
      } catch (error) {
        // Manual grouping so a missing Intl in a stripped shell cannot print `NaN`.
        var negative = number < 0
        var digits = String(Math.round(Math.abs(number)))
        var grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
        return (negative ? '-' : '') + grouped
      }
    }

    /**
     * Capsule label: `MB · 9,123,456`. Full grouped number, not `9.1M` — the user asked
     * for the exact figure here; `formatCompact` stays for space-limited axis/card text.
     */
    function pillText(wallet, locale) {
      var balance = wallet && wallet.avail !== undefined && wallet.avail !== null ? formatFull(wallet.avail, locale) : '—'
      return 'MB · ' + balance
    }

    /** Hover text with balance, total and the one-decimal share. */
    function pillTitle(wallet, locale, text) {
      var template = (text && text.pillTooltip) || 'Marvis quota: {avail} / {total} ({pct})'
      var avail = wallet ? formatFull(wallet.avail, locale) : '—'
      var total = wallet ? formatFull(wallet.total, locale) : '—'
      var pct = wallet && typeof wallet.remainingPct === 'number' && Number.isFinite(wallet.remainingPct) ? wallet.remainingPct.toFixed(1) + '%' : '—'
      return template.replace('{avail}', avail).replace('{total}', total).replace('{pct}', pct)
    }

    /**
     * Model-label text. Owner row renders our brand + effort; any other provider
     * must render the host-equivalent name (never null: that erases the model name).
     */
    function labelText(props) {
      var model = props && props.model ? props.model : null
      if (providerIdOf(props) !== 'marvis') return model && model.name ? String(model.name) : ''
      // Marvis has no reasoning-effort setting (verified against the gateway action list and
      // the app bundle), so the replacement cell shows brand + the real model name instead of
      // a fabricated effort level.
      return model && model.name ? 'Marvis · ' + String(model.name) : 'Marvis'
    }

    /**
     * Shared five-minute poller. Pure (timer + fetch injected) so the refresh
     * cadence and "keep last good value on failure" behaviour are unit-testable.
     */
    function createPoller(options) {
      var stopped = false
      var latest = null
      function tick() {
        return options.fetchAll().then(
          function (data) {
            if (stopped) return
            latest = data
            options.onData(data)
          },
          function (error) {
            if (stopped) return
            options.onError(error, latest)
          },
        )
      }
      var handle = options.schedule(tick, options.intervalMs || REFRESH_MS)
      return {
        tick: tick,
        latest: function () {
          return latest
        },
        stop: function () {
          if (stopped) return
          stopped = true
          options.clear(handle)
        },
      }
    }

    function useMarvisData() {
      var pair = React.useState({ loading: true, data: null, error: null })
      var view = pair[0]
      var setView = pair[1]
      // Bumping this re-runs the effect, which is the only way to force an immediate refetch.
      var bumpPair = React.useState(0)
      var bump = bumpPair[0]
      var setBump = bumpPair[1]
      React.useEffect(function () {
        var stopped = false
        var poller = createPoller({
          intervalMs: REFRESH_MS,
          fetchAll: readAll,
          schedule: function (fn, ms) {
            return setInterval(fn, ms)
          },
          clear: function (handle) {
            clearInterval(handle)
          },
          onData: function (data) {
            var hasAny = data && (data.summary || data.snapshots || data.usage || data.models || data.capabilities || data.diagnostics || data.activity)
            setView(function (previous) {
              return { loading: false, data: hasAny ? data : previous.data, error: null }
            })
          },
          onError: function (error) {
            setView(function (previous) {
              return { loading: false, data: previous.data, error: String(error) }
            })
          },
        })
        poller.tick()
        return function () {
          stopped = true
          poller.stop()
        }
      }, [bump])
      var refresh = React.useCallback(function () {
        setBump(function (n) {
          return n + 1
        })
      }, [])
      return { loading: view.loading, data: view.data, error: view.error, refresh: refresh }
    }

    function connectionText(summary, text) {
      var state = summary && summary.connection ? summary.connection.state : 'unknown'
      if (state === 'ready') return text.ready
      if (state === 'no-token') return text.noToken
      if (state === 'auth') return text.auth
      if (state === 'unreachable') return text.unreachable
      if (state === 'agent-not-ready') return text.agentNotReady
      return text.unknown
    }

    /** `MM-DD` from an ISO date (`2026-11-23` / `2026-11-23T10:00:00Z`); unknown stays `—`. */
    function shortDate(value) {
      if (value === null || value === undefined) return '—'
      var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value))
      return match ? match[2] + '-' + match[3] : '—'
    }

    /** Normalise `/marvis/usage-days` into `[{date, total}]`, dropping unusable rows. */
    function usageDays(usage) {
      var items = usage && usage.byDay ? usage.byDay : usage && usage.items ? usage.items : null
      if (!items || !items.length) return []
      var out = []
      for (var index = 0; index < items.length; index += 1) {
        var row = items[index]
        if (!row) continue
        var total = Number(row.total)
        if (!Number.isFinite(total)) continue
        out.push({ date: row.date ? String(row.date) : '', total: total })
      }
      return out
    }

    /**
     * Daily usage bar chart (pure SVG). Needs at least two *days*; a single column is a
     * block, not a trend, so it falls through to the "not enough data" line instead of
     * pretending. Values are drawn as `rect`s over a baseline plus a `polyline` through
     * the bar tops so the shape reads even when one day dominates.
     */
    function UsageTrend(props) {
      var text = props.text
      var days = usageDays(props.usage)
      if (days.length < 2) {
        return React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-trend-empty' }, props.emptyText || text.usageEmpty || text.snapshotEmpty)
      }
      var width = 320
      var height = 72
      var padTop = 6
      var padBottom = 14
      var plotHeight = height - padTop - padBottom
      var max = 0
      for (var index = 0; index < days.length; index += 1) if (days[index].total > max) max = days[index].total
      if (max <= 0) max = 1
      var slot = width / days.length
      var barWidth = Math.max(2, Math.floor(slot * 0.62))
      var tops = days.map(function (day) {
        return padTop + plotHeight - (day.total / max) * plotHeight
      })
      var centres = days.map(function (day, i) {
        return i * slot + slot / 2
      })
      return React.createElement(
        'div',
        { 'data-dsh-ui': 'marvis-usage-trend' },
        React.createElement(
          'svg',
          {
            className: 'dcm-spark',
            viewBox: '0 0 ' + width + ' ' + height,
            role: 'img',
            'aria-label': text.usageTrend || text.snapshot,
            'data-dsh-ui': 'marvis-usage-chart',
            'data-points': String(days.length),
          },
          React.createElement('polyline', {
            points: centres
              .map(function (cx, i) {
                return cx.toFixed(1) + ',' + tops[i].toFixed(1)
              })
              .join(' '),
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: '1',
            opacity: '0.45',
          }),
          days.map(function (day, i) {
            return React.createElement('rect', {
              key: day.date || i,
              x: (centres[i] - barWidth / 2).toFixed(1),
              y: tops[i].toFixed(1),
              width: String(barWidth),
              height: Math.max(1, height - padBottom - tops[i]).toFixed(1),
              rx: '2',
              fill: 'currentColor',
              'data-bar': day.date || String(i),
              'data-value': String(day.total),
            })
          }),
          React.createElement('line', {
            x1: '0',
            y1: String(height - padBottom),
            x2: String(width),
            y2: String(height - padBottom),
            stroke: 'currentColor',
            strokeWidth: '1',
            opacity: '0.25',
          }),
        ),
        React.createElement(
          'div',
          { className: 'dcm-axis', 'data-dsh-ui': 'marvis-trend-axis' },
          React.createElement('span', { className: 'dcm-axis-x' }, shortDate(days[0].date)),
          React.createElement('span', { className: 'dcm-axis-y', 'data-dsh-ui': 'marvis-trend-range' }, formatCompact(max, localeId())),
          React.createElement('span', { className: 'dcm-axis-x' }, shortDate(days[days.length - 1].date)),
        ),
      )
    }

    /**
     * Relative-value bar (a div, not SVG: it must stretch to the card width).
     * `data-dsh-ui` and the inline width/colour are what the acceptance script asserts.
     */
    function ProgressBar(props) {
      var value = Number(props.value)
      if (props.value === null || props.value === undefined || !Number.isFinite(value)) return null
      var clamped = Math.max(0, Math.min(100, value))
      var colour = 'var(--dsw-alias-state-success-primary)'
      var tone = 'ok'
      if (props.forceError || value < 5) {
        colour = 'var(--dsw-alias-state-error-primary)'
        tone = 'error'
      } else if (value < 20) {
        colour = 'var(--dsw-alias-state-warn-primary)'
        tone = 'warn'
      }
      return React.createElement(
        'div',
        {
          className: 'dcm-bar',
          'data-dsh-ui': props.ui || 'marvis-bar',
          'data-value': String(value),
          'data-tone': tone,
          role: 'img',
          'aria-label': (props.label || props.ui || 'share') + ' ' + clamped.toFixed(1) + '%',
          style: { background: 'var(--dsw-alias-bg-layer-3)' },
        },
        React.createElement('div', {
          className: 'dcm-bar-fill',
          'data-dsh-ui': (props.ui || 'marvis-bar') + '-fill',
          style: { width: clamped.toFixed(1) + '%', background: colour, height: '100%', borderRadius: 'inherit' },
        }),
      )
    }

    function Sparkline(props) {
      var points = props.points || []
      // One point is a dot, not a trend: never draw a flat line that fakes movement.
      if (points.length < 2) {
        return React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-spark-empty' }, props.text.usageEmpty || props.text.snapshotEmpty)
      }
      var width = 260
      var height = 56
      var values = points.map(function (point) {
        return Number(point.avail) || 0
      })
      var max = Math.max.apply(null, values)
      var min = Math.min.apply(null, values)
      var span = max - min || 1
      var step = width / (points.length - 1)
      var coords = values
        .map(function (value, index) {
          return (index * step).toFixed(1) + ',' + (height - ((value - min) / span) * (height - 8) - 4).toFixed(1)
        })
        .join(' ')
      return React.createElement(
        'svg',
        { className: 'dcm-spark', viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': props.text.snapshot, 'data-dsh-ui': 'marvis-sparkline', 'data-points': String(points.length) },
        React.createElement('polyline', { points: coords, fill: 'none', stroke: 'currentColor', strokeWidth: '1.5' }),
        points.map(function (point, index) {
          return React.createElement('circle', {
            key: point.date || index,
            cx: (index * step).toFixed(1),
            cy: (height - ((values[index] - min) / span) * (height - 8) - 4).toFixed(1),
            r: '2',
            fill: 'currentColor',
          })
        }),
      )
    }

    function Card(props) {
      return React.createElement(
        'section',
        { className: 'dcm-card', 'data-card': props.id, 'data-dsh-ui': 'marvis-card-' + props.id },
        React.createElement('h3', { className: 'dcm-card-title' }, props.title),
        React.createElement('div', { className: 'dcm-card-value' }, props.value),
        props.bar ? props.bar : null,
        props.hint ? React.createElement('p', { className: 'dcm-muted' }, props.hint) : null,
      )
    }

    /** Tab strip. Plain buttons so keyboard and pointer both work (no pointer-only path). */
    function TabBar(props) {
      var tabs = props.tabs || []
      var activeIndex = 0
      for (var index = 0; index < tabs.length; index += 1) if (tabs[index].id === props.active) activeIndex = index

      /** Arrow/Home/End move the selection; the roving tabIndex keeps one tab reachable. */
      function move(event, offset) {
        if (!tabs.length) return
        var next = activeIndex
        if (offset === 'home') next = 0
        else if (offset === 'end') next = tabs.length - 1
        else next = activeIndex + offset
        next = (next + tabs.length) % tabs.length
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        props.onSelect(tabs[next].id)
        // Move DOM focus too when this runs in a real browser (a no-op in the test sandbox).
        try {
          var target = event && event.currentTarget && event.currentTarget.parentNode
          if (target && typeof target.children === 'object' && target.children[next] && typeof target.children[next].focus === 'function') {
            target.children[next].focus()
          }
        } catch (error) {
          /* focus is best-effort */
        }
      }

      return React.createElement(
        'div',
        { className: 'dcm-tabs', role: 'tablist', 'data-dsh-ui': 'marvis-tablist' },
        tabs.map(function (tab, tabIndex) {
          var on = props.active === tab.id
          return React.createElement(
            'button',
            {
              key: tab.id,
              type: 'button',
              role: 'tab',
              'aria-selected': on ? 'true' : 'false',
              tabIndex: on ? 0 : -1,
              className: on ? 'dcm-tab dcm-tab-on' : 'dcm-tab',
              onClick: function () {
                props.onSelect(tab.id)
              },
              onKeyDown: function (event) {
                var key = event && event.key
                if (key === 'ArrowRight') return move(event, 1)
                if (key === 'ArrowLeft') return move(event, -1)
                if (key === 'Home') return move(event, 'home')
                if (key === 'End') return move(event, 'end')
              },
              'data-dsh-ui': 'marvis-tab-' + tab.id,
            },
            tab.label,
          )
        }),
      )
    }

    function Row(props) {
      return React.createElement(
        'div',
        { className: 'dcm-row', 'data-dsh-ui': props.ui || null },
        React.createElement('span', { className: 'dcm-row-k' }, props.label),
        React.createElement('span', { className: 'dcm-row-v' }, props.value == null ? '—' : props.value),
      )
    }

    function Section(props) {
      return React.createElement(
        'section',
        { className: 'dcm-section', 'data-dsh-ui': props.ui || null },
        React.createElement('h4', { className: 'dcm-section-title' }, props.title),
        props.children,
      )
    }

    /** Overview: the six cards, exactly the numbers the capsule summarises. */
    function OverviewTab(props) {
      var text = props.text
      var data = props.data
      var summary = data.summary
      var wallet = summary && summary.wallet ? summary.wallet : null
      var budget = summary && summary.budget ? summary.budget : null
      var accounts = summary && summary.accounts ? summary.accounts : []
      var limiter = summary && summary.limiter ? summary.limiter : null
      var account = summary && summary.account ? summary.account : null
      var selection = summary && summary.selection ? summary.selection : null
      // The console renders in the same bundle as the composer, so when the URL carried no
      // model the composer's own selection is the honest answer; only used for marvis rows.
      if ((!selection || !selection.model) && activeProviderId === 'marvis' && activeModelName) {
        selection = { provider: 'marvis', model: activeModelName, reasoningEffort: activeEffort, source: 'client' }
      }
      var snapshots = data.snapshots && data.snapshots.points ? data.snapshots.points : []
      var active = null
      for (var index = 0; index < accounts.length; index += 1) if (accounts[index].active) active = accounts[index]
      return React.createElement(
        'div',
        null,
        React.createElement(
          'div',
          { className: 'dcm-grid' },
          React.createElement(Card, {
            id: 'account',
            title: text.accountTitle,
            value:
              account && account.available
                ? account.loggedIn
                  ? account.nickname || text.identityNoNickname
                  : text.accountSignedOut
                : text.accountUnknown,
            hint:
              account && account.available && account.loggedIn
                ? text.identityType + ': ' + account.loginType + ' · ' + (account.openidMasked || '—')
                : account && account.reason
                  ? text.accountReason + ': ' + account.reason
                  : text.noData,
          }),
          React.createElement(Card, {
            id: 'balance',
            title: text.balance,
            value: wallet ? formatBalance(wallet.avail, localeId()) : '—',
            bar: wallet
              ? React.createElement(ProgressBar, {
                  ui: 'marvis-bar-balance',
                  value: wallet.remainingPct,
                })
              : null,
            hint: wallet
              ? formatPercent(wallet.remainingPct) + ' ' + text.percent + (wallet.stale ? ' · ' + text.stale : '')
              : text.noData,
          }),
          React.createElement(Card, {
            id: 'today',
            title: text.today,
            value: budget ? formatBalance(budget.usedTokens, localeId()) : '—',
            hint: budget
              ? text.budget + ': ' + formatBalance(budget.remainingTokens, localeId()) + (budget.over ? ' · ' + text.budgetOver : '')
              : text.noData,
          }),
          React.createElement(Card, {
            id: 'days',
            title: text.days,
            value: wallet ? formatDays(wallet.estimatedDaysLeft, text) : '—',
            hint:
              wallet && Number(wallet.observedDays) >= 2
                ? text.observedDays.replace('{n}', String(wallet.observedDays))
                : text.insufficient + (wallet ? ' (' + String(wallet.observedDays || 0) + '/' + 2 + ')' : ''),
          }),
          React.createElement(Card, {
            id: 'accounts',
            title: text.accounts,
            value: accounts.length ? String(accounts.length) : '—',
            hint: accounts.length ? text.accountsActive + ': ' + dash(active ? active.label : text.accountsNone) : text.notConfigured,
          }),
          React.createElement(Card, {
            id: 'rate',
            title: text.rateLimit,
            value: limiter && limiter.active ? String(limiter.today429 || 0) : text.normal,
            hint: limiter ? '429: ' + dash(limiter.today429) : text.noData,
          }),
          React.createElement(Card, {
            id: 'model',
            title: text.model,
            value: selection && selection.model ? selection.model : '—',
            hint: modelCardHint(selection, text),
          }),
        ),
        React.createElement('h4', { className: 'dcm-section-title' }, text.usageTrend || text.snapshot),
        React.createElement(UsageTrend, { usage: props.data.usage, text: text }),
        React.createElement('h4', { className: 'dcm-section-title' }, text.snapshot),
        React.createElement(Sparkline, { points: snapshots, text: text }),
      )
    }

    /** `3 分钟前` / `2 天前` from an epoch or ISO timestamp; null when unusable. */
    function relativeTime(value, text, now) {
      if (value === null || value === undefined || value === '') return null
      var stamp = typeof value === 'number' ? value : Date.parse(String(value))
      if (!Number.isFinite(stamp)) return null
      var at = Number(now) || Date.now()
      var diff = at - stamp
      if (diff < 0) diff = 0
      var minutes = Math.floor(diff / 60000)
      if (minutes < 1) return text.justNow || null
      if (minutes < 60) return String(text.minutesAgo || '{n} min ago').replace('{n}', String(minutes))
      var hours = Math.floor(minutes / 60)
      if (hours < 24) return String(text.hoursAgo || '{n} h ago').replace('{n}', String(hours))
      return String(text.daysAgo || '{n} d ago').replace('{n}', String(Math.floor(hours / 24)))
    }

    /** Action-result line: colour carries success/failure, the marker stays stable. */
    function ActionResult(props) {
      var result = props.result
      if (!result) return null
      var ok = result.ok === true
      return React.createElement(
        'p',
        {
          className: ok ? 'dcm-result dcm-result-ok' : 'dcm-result dcm-result-bad',
          'data-dsh-ui': 'marvis-action-result',
          'data-ok': ok ? 'true' : 'false',
          style: { color: ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' },
        },
        result.text,
      )
    }

    /** Accounts: every button here maps to a real POST route. */
    function AccountsTab(props) {
      var text = props.text
      var summary = props.data.summary
      var accounts = summary && summary.accounts ? summary.accounts : []
      var activity = props.data.activity && Array.isArray(props.data.activity.items) ? props.data.activity.items : []
      var poolData = props.data.pool && props.data.pool.policy ? props.data.pool : null
      var policy = poolData ? poolData.policy : { autoSwitch: true, switchOnQuota: true, switchOnRateLimit: true }
      var pool = poolData || { usable: 0, benched: 0 }
      var busy = props.busy
      var result = props.result
      var act = props.onAction
      var now = props.now || Date.now()
      var selectedPair = React.useState({})
      var selected = selectedPair[0] || {}
      var setSelected = selectedPair[1]
      var modePair = React.useState('merge')
      var importMode = modePair[0] || 'merge'
      var setImportMode = modePair[1]
      var fileRef = React.useRef(null)

      var ids = accounts.map(function (account) { return account.id })
      var picked = ids.filter(function (id) { return selected[id] === true })
      var toggle = function (id, on) {
        var next = Object.assign({}, selected)
        if (on) next[id] = true
        else delete next[id]
        setSelected(next)
      }
      var selectAll = function () {
        var next = {}
        ids.forEach(function (id) { next[id] = true })
        setSelected(next)
      }
      var selectNone = function () { setSelected({}) }

      if (!accounts.length) {
        return React.createElement(
          'div',
          { 'data-dsh-ui': 'marvis-accounts' },
          React.createElement(ActionResult, { result: result }),
          React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-accounts-empty' }, text.notConfigured),
          React.createElement(
            'div',
            { className: 'dcm-item', 'data-dsh-ui': 'marvis-accounts-empty-help' },
            React.createElement('p', { className: 'dcm-muted' }, text.addViaCliHint),
            React.createElement('pre', { className: 'dcm-cmd', 'data-dsh-ui': 'marvis-cli-command' }, text.addViaCli),
          ),
          React.createElement(
            'div',
            { className: 'dcm-actions' },
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'dcm-button',
                disabled: busy,
                onClick: function () { act('redetect', null, {}) },
                'data-dsh-ui': 'marvis-redetect',
              },
              text.redetect,
            ),
          ),
        )
      }

      var rows = accounts.map(function (account) {
        var lastOk = relativeTime(account.lastOkAt, text, now)
        var walletBar = account.wallet && Number(account.wallet.total) > 0
          ? React.createElement(ProgressBar, {
              ui: 'marvis-bar-wallet-' + account.id,
              label: text.walletBar,
              value: (Number(account.wallet.avail) / Number(account.wallet.total)) * 100,
              forceError: false,
            })
          : null
        var buttons = []
        if (!account.active) {
          buttons.push(React.createElement('button', {
            key: 'use',
            type: 'button',
            className: 'dcm-button',
            disabled: busy,
            onClick: function () { act('use', account.id) },
            'data-dsh-ui': 'marvis-use-' + account.id,
          }, text.use))
        }
        buttons.push(React.createElement('button', {
          key: 'test',
          type: 'button',
          className: 'dcm-button',
          disabled: busy,
          onClick: function () { act('test', account.id) },
          'data-dsh-ui': 'marvis-test-' + account.id,
        }, text.test))
        buttons.push(React.createElement('button', {
          key: 'refresh',
          type: 'button',
          className: 'dcm-button',
          disabled: busy,
          onClick: function () { act('refresh', account.id) },
          'data-dsh-ui': 'marvis-refresh-account-' + account.id,
        }, text.refreshOne))
        buttons.push(React.createElement('button', {
          key: 'remove',
          type: 'button',
          className: 'dcm-button dcm-danger',
          disabled: busy,
          onClick: function () { act('remove', account.id) },
          'data-dsh-ui': 'marvis-remove-' + account.id,
        }, text.remove))
        return React.createElement(
          'li',
          {
            key: account.id,
            className: 'dcm-item',
            'data-dsh-ui': 'marvis-account-' + account.id,
            'data-active': account.active ? '1' : '0',
            'data-selected': selected[account.id] === true ? '1' : '0',
          },
          React.createElement(
            'div',
            { className: 'dcm-row' },
            React.createElement('input', {
              type: 'checkbox',
              checked: selected[account.id] === true,
              disabled: busy,
              onChange: function (event) { toggle(account.id, event.target.checked) },
              'aria-label': account.label,
              'data-dsh-ui': 'marvis-pick-' + account.id,
            }),
            React.createElement('strong', null, account.label),
            account.active ? React.createElement('span', { className: 'dcm-badge' }, text.active) : null,
            account.benched ? React.createElement('span', { className: 'dcm-badge dcm-danger' }, text.benched) : null,
            React.createElement('span', { className: 'dcm-muted' }, (account.host || '127.0.0.1') + (account.port ? ':' + account.port : '') + ' · ' + text.lastOkAt + ': ' + lastOk),
            React.createElement('span', { className: 'dcm-badge' }, account.tokenMasked || ''),
          ),
          account.lastError
            ? React.createElement('p', { className: 'dcm-muted dcm-danger' }, text.lastError + ': ' + (account.lastError.code || '') + (account.lastError.message ? ' · ' + account.lastError.message : ''))
            : null,
          walletBar,
          React.createElement('div', { className: 'dcm-actions' }, buttons),
        )
      })

      var activityRows = activity.map(function (item, index) {
        var detail = []
        if (item.label) detail.push(item.label)
        if (typeof item.tested === 'number') detail.push(item.passed + '/' + item.tested)
        if (typeof item.added === 'number') detail.push('+' + item.added)
        if (item.code) detail.push(item.code)
        if (item.reason) detail.push(item.reason)
        return React.createElement(
          'li',
          { key: 'act-' + index, className: 'dcm-item dcm-activity', 'data-dsh-ui': 'marvis-activity-' + index },
          React.createElement('span', { className: 'dcm-badge' }, item.kind),
          React.createElement('span', { className: 'dcm-muted' }, String(item.at || '').replace('T', ' ').slice(0, 19)),
          React.createElement('span', null, detail.join(' · ')),
        )
      })

      return React.createElement(
        'div',
        { 'data-dsh-ui': 'marvis-accounts' },
        React.createElement(ActionResult, { result: result }),
        React.createElement(
          'section',
          { className: 'dcm-section' },
          React.createElement('h3', { className: 'dcm-section-title' }, text.poolTitle),
          React.createElement(
            'div',
            { className: 'dcm-actions' },
            React.createElement('span', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-pool-count' },
              text.poolSelected.replace('{n}', String(picked.length)).replace('{total}', String(accounts.length))),
            React.createElement('button', { type: 'button', className: 'dcm-button dcm-small', disabled: busy, onClick: selectAll, 'data-dsh-ui': 'marvis-select-all' }, text.selectAll),
            React.createElement('button', { type: 'button', className: 'dcm-button dcm-small', disabled: busy, onClick: selectNone, 'data-dsh-ui': 'marvis-select-none' }, text.selectNone),
            React.createElement('button', {
              type: 'button',
              className: 'dcm-button',
              disabled: busy || picked.length === 0,
              onClick: function () { act('batch', null, { refs: picked }) },
              'data-dsh-ui': 'marvis-batch-test',
            }, text.batchTest),
            React.createElement('button', {
              type: 'button',
              className: 'dcm-button',
              disabled: busy,
              onClick: function () { act('redetect', null, {}) },
              'data-dsh-ui': 'marvis-redetect',
            }, text.redetect),
          ),
          React.createElement('ul', { className: 'dcm-list' }, rows),
        ),
        React.createElement(
          'section',
          { className: 'dcm-section' },
          React.createElement('h3', { className: 'dcm-section-title' }, text.poolPolicyTitle),
          React.createElement('p', { className: 'dcm-muted' }, text.poolPolicyHint),
          React.createElement(
            'div',
            { className: 'dcm-actions' },
            React.createElement('span', {
              className: 'dcm-muted',
              'data-dsh-ui': 'marvis-pool-stats',
            }, text.poolStats
              .replace('{usable}', String(pool.usable || 0))
              .replace('{benched}', String(pool.benched || 0))),
            React.createElement('button', {
              type: 'button',
              className: policy.autoSwitch ? 'dcm-button' : 'dcm-button dcm-danger',
              disabled: busy,
              onClick: function () { act('pool', null, { autoSwitch: !policy.autoSwitch }) },
              'data-dsh-ui': 'marvis-auto-switch',
            }, policy.autoSwitch ? text.autoSwitchOn : text.autoSwitchOff),
            React.createElement('button', {
              type: 'button',
              className: 'dcm-button dcm-small',
              disabled: busy || !policy.autoSwitch,
              onClick: function () { act('pool', null, { switchOnQuota: !policy.switchOnQuota }) },
              'data-dsh-ui': 'marvis-switch-quota',
            }, text.switchQuota + ': ' + (policy.switchOnQuota ? text.on : text.off)),
            React.createElement('button', {
              type: 'button',
              className: 'dcm-button dcm-small',
              disabled: busy || !policy.autoSwitch,
              onClick: function () { act('pool', null, { switchOnRateLimit: !policy.switchOnRateLimit }) },
              'data-dsh-ui': 'marvis-switch-ratelimit',
            }, text.switchRateLimit + ': ' + (policy.switchOnRateLimit ? text.on : text.off)),
          ),
          React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-pool-file' },
            text.poolPolicyFile + ': ' + String(pool.file || '—')),
        ),
        React.createElement(
          'section',
          { className: 'dcm-section' },
          React.createElement('h3', { className: 'dcm-section-title' }, text.exportAccounts + ' / ' + text.importAccounts),
          React.createElement('p', { className: 'dcm-muted' }, text.exportWarn),
          React.createElement(
            'div',
            { className: 'dcm-actions' },
            React.createElement('button', {
              type: 'button',
              className: 'dcm-button',
              disabled: busy,
              onClick: function () { act('export', null, { includeTokens: false }) },
              'data-dsh-ui': 'marvis-export',
            }, text.exportAccounts),
            React.createElement('button', {
              type: 'button',
              className: 'dcm-button dcm-danger',
              disabled: busy,
              onClick: function () { act('export', null, { includeTokens: true }) },
              'data-dsh-ui': 'marvis-export-tokens',
            }, text.exportAccounts + ' (token)'),
            React.createElement('select', {
              value: importMode,
              disabled: busy,
              onChange: function (event) { setImportMode(event.target.value) },
              'aria-label': text.importMode,
              'data-dsh-ui': 'marvis-import-mode',
            },
              React.createElement('option', { value: 'merge' }, text.importMerge),
              React.createElement('option', { value: 'replace' }, text.importReplace),
            ),
            React.createElement('input', {
              ref: fileRef,
              type: 'file',
              accept: 'application/json,.json',
              disabled: busy,
              'data-dsh-ui': 'marvis-import-file',
              onChange: function (event) {
                var file = event.target.files && event.target.files[0]
                if (!file) return
                var reader = new FileReader()
                reader.onload = function () {
                  try {
                    var parsed = JSON.parse(String(reader.result || '{}'))
                    act('import', null, { payload: parsed, mode: importMode })
                  } catch (error) {
                    act('import', null, { payload: null, mode: importMode })
                  }
                }
                reader.readAsText(file)
                event.target.value = ''
              },
            }),
          ),
        ),
        React.createElement(
          'section',
          { className: 'dcm-section' },
          React.createElement('h3', { className: 'dcm-section-title' }, text.activityTitle),
          activityRows.length
            ? React.createElement('ul', { className: 'dcm-list', 'data-dsh-ui': 'marvis-activity' }, activityRows)
            : React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-activity-empty' }, text.activityEmpty),
        ),
      )
    }

    function ModelsTab(props) {
      var text = props.text
      var payload = props.data.models
      if (!payload || !payload.models) return React.createElement('p', { className: 'dcm-muted' }, text.noData)
      return React.createElement(
        'div',
        null,
        payload.models.map(function (model) {
          return React.createElement(
            'div',
            { key: model.id, className: 'dcm-item', 'data-dsh-ui': 'marvis-model' },
            React.createElement(
              'div',
              { className: 'dcm-item-head' },
              React.createElement('strong', null, model.name),
              model.default ? React.createElement('span', { className: 'dcm-badge' }, text.modelDefault) : null,
            ),
            React.createElement(Row, { label: text.modelId, value: model.id }),
            React.createElement(Row, { label: text.contextWindow, value: formatBalance(model.contextWindow, localeId()) }),
            React.createElement(Row, { label: text.maxTokens, value: formatBalance(model.maxTokens, localeId()) }),
            React.createElement('p', { className: 'dcm-muted' }, text.contextNote),
            React.createElement(Row, { label: text.effortLabel, value: text.effortMissing }),
          )
        }),
      )
    }

    function CapabilitiesTab(props) {
      var text = props.text
      var payload = props.data.capabilities
      if (!payload || !payload.gateway) return React.createElement('p', { className: 'dcm-muted' }, text.noData)
      return React.createElement(
        'div',
        null,
        React.createElement('p', { className: 'dcm-muted' }, text.capabilitiesIntro.replace('{n}', String(payload.gateway.actions))),
        payload.gateway.lanes.map(function (lane) {
          return React.createElement(
            Section,
            { key: lane.lane, title: lane.lane + ' · ' + lane.actions.length, ui: 'marvis-lane-' + lane.lane },
            React.createElement('p', { className: 'dcm-muted' }, lane.note),
            React.createElement(
              'p',
              { className: 'dcm-chips' },
              lane.actions.map(function (action) {
                return React.createElement('code', { key: action, className: 'dcm-chip' }, action)
              }),
            ),
          )
        }),
        React.createElement(
          Section,
          { title: text.absentTitle, ui: 'marvis-absent' },
          payload.absent.map(function (item) {
            return React.createElement(Row, { key: item.id, label: item.id, value: item.note })
          }),
        ),
      )
    }

    function DiagnosticsTab(props) {
      var text = props.text
      var payload = props.data.diagnostics
      if (!payload || !payload.report) return React.createElement('p', { className: 'dcm-muted' }, text.noData)
      var report = payload.report
      var gateway = report.gateway || {}
      return React.createElement(
        'div',
        null,
        React.createElement(
          Section,
          { title: text.diagConnection, ui: 'marvis-diag-connection' },
          React.createElement(Row, { label: text.connection, value: connectionText(props.data.summary, text) }),
          React.createElement(Row, { label: text.gatewayHost, value: gateway.host + ':' + gateway.port }),
          React.createElement(Row, { label: text.reachable, value: gateway.reachable ? text.yes : text.no }),
          React.createElement(Row, { label: text.agentReady, value: gateway.agentReady ? text.yes : text.no }),
          React.createElement(Row, { label: text.authSource, value: gateway.authSource }),
          React.createElement(Row, { label: text.maskedToken, value: gateway.maskedToken }),
        ),
        React.createElement(
          Section,
          { title: text.diagState, ui: 'marvis-diag-state' },
          React.createElement(Row, { label: text.version, value: report.version }),
          React.createElement(Row, { label: text.stateDir, value: report.stateDir }),
          React.createElement(Row, { label: text.modelCount, value: String((report.models || []).length) }),
        ),
        React.createElement(
          Section,
          { title: text.diagLimiter, ui: 'marvis-diag-limiter' },
          React.createElement(Row, { label: text.limiterEnabled, value: report.limiter && report.limiter.enabled ? text.yes : text.no }),
          React.createElement(Row, { label: text.minInterval, value: report.limiter ? report.limiter.minIntervalMs + ' ms' : '—' }),
          React.createElement(Row, { label: text.maxConcurrent, value: report.limiter ? report.limiter.maxConcurrent : '—' }),
        ),
        React.createElement(
          Section,
          { title: text.diagBudget, ui: 'marvis-diag-budget' },
          React.createElement(Row, { label: text.budgetEnabled, value: report.budget && report.budget.enabled ? text.yes : text.no }),
          React.createElement(Row, { label: text.budgetDaily, value: report.budget ? formatBalance(report.budget.dailyTokens, localeId()) : '—' }),
          React.createElement(Row, { label: text.today, value: report.budget ? formatBalance(report.budget.usedTokens, localeId()) : '—' }),
        ),
        React.createElement(
          Section,
          { title: text.diagErrors, ui: 'marvis-diag-errors' },
          (report.errors || []).length
            ? report.errors.map(function (error, index) {
                return React.createElement(Row, {
                  key: index,
                  label: error.where || error.code,
                  value: error.message || error.code,
                })
              })
            : React.createElement(
                'div',
                null,
                React.createElement('p', { className: 'dcm-muted' }, text.noErrors),
                React.createElement(
                  Row,
                  {
                    label: text.diagChecked || 'Last checked',
                    value: report.checkedAt || payload.generatedAt || new Date().toISOString(),
                    ui: 'marvis-diag-checked',
                  },
                ),
              ),
        ),
      )
    }

    var TABS = [
      { id: 'overview', key: 'tabOverview' },
      { id: 'accounts', key: 'tabAccounts' },
      { id: 'models', key: 'tabModels' },
      { id: 'capabilities', key: 'tabCapabilities' },
      { id: 'diagnostics', key: 'tabDiagnostics' },
    ]

    function SettingsPage(props) {
      var view = useMarvisData()
      var text = copy()
      var tabPair = React.useState('overview')
      var tab = tabPair[0]
      var setTab = tabPair[1]
      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var resultPair = React.useState(null)
      var result = resultPair[0]
      var setResult = resultPair[1]

      var runAction = function (kind, ref, payload) {
        setBusy(true)
        setResult(null)
        var path =
          kind === 'use' ? ACTION_USE
          : kind === 'remove' ? ACTION_REMOVE
          : kind === 'test' ? ACTION_TEST
          : kind === 'batch' ? ACTION_BATCH
          : kind === 'export' ? ACTION_EXPORT
          : kind === 'import' ? ACTION_IMPORT
          : kind === 'redetect' ? ACTION_REDETECT
          : kind === 'pool' ? ACTION_POOL
          : ACTION_REFRESH
        var body = payload && typeof payload === 'object' ? payload : { ref: ref, force: kind === 'remove' }
        postJson(path, body)
          .then(function (payload) {
            var ok = Boolean(payload && payload.ok)
            var line
            if (kind === 'batch' && payload && typeof payload.passed === 'number') {
              line = text.batchResult.replace('{passed}', String(payload.passed)).replace('{tested}', String(payload.tested))
            } else if (kind === 'import' && payload && typeof payload.added === 'number') {
              line = text.importResult
                .replace('{added}', String(payload.added))
                .replace('{skipped}', String(payload.skipped))
                .replace('{failed}', String((payload.failed || []).length))
            } else if (kind === 'export' && payload && payload.payload) {
              line = text.exportDone.replace('{n}', String((payload.payload.accounts || []).length))
            } else if (kind === 'pool') {
              line = ok ? text.poolPolicySaved : text.actionFailed
              if (payload && payload.policy) line += ' · autoSwitch=' + String(payload.policy.autoSwitch)
            } else if (kind === 'redetect') {
              line = text.redetectResult.replace('{reason}', String((payload && payload.reason) || ''))
            } else {
              line = ok ? text.actionOk : text.actionFailed
              if (payload && payload.message) line += ' · ' + payload.message
              if (payload && payload.error && !ok) line += ' (' + payload.error + ')'
              line = line.replace('{action}', kind)
            }
            if (kind === 'export' && payload && payload.payload) {
              try {
                var blob = new Blob([JSON.stringify(payload.payload, null, 2)], { type: 'application/json' })
                var url = URL.createObjectURL(blob)
                var link = document.createElement('a')
                link.href = url
                link.download = 'marvis-accounts-' + new Date().toISOString().slice(0, 10) + '.json'
                document.body.appendChild(link)
                link.click()
                document.body.removeChild(link)
                setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
              } catch (_) {
                /* download is best effort; the result line already said it exported */
              }
            }
            setResult({ ok: ok || kind === 'batch' || kind === 'redetect', text: line })
          })
          .catch(function (error) {
            setResult({ ok: false, text: text.actionFailed.replace('{action}', kind) + ' · ' + String(error.message || error) })
          })
          .then(function () {
            setBusy(false)
            view.refresh()
          })
      }

      var tabs = TABS.map(function (entry) {
        return { id: entry.id, label: text[entry.key] }
      })

      var body = null
      if (tab === 'overview') body = React.createElement(OverviewTab, { text: text, data: view.data || {} })
      else if (tab === 'accounts')
        body = React.createElement(AccountsTab, { text: text, data: view.data || {}, busy: busy, result: result, onAction: runAction })
      else if (tab === 'models') body = React.createElement(ModelsTab, { text: text, data: view.data || {} })
      else if (tab === 'capabilities') body = React.createElement(CapabilitiesTab, { text: text, data: view.data || {} })
      else body = React.createElement(DiagnosticsTab, { text: text, data: view.data || {} })

      return React.createElement(
        'div',
        { className: 'dcm-settings', 'data-dsh-ui': 'marvis-settings', 'data-tab': tab },
        React.createElement(
          'header',
          { className: 'dcm-header' },
          React.createElement('h2', null, text.title),
          React.createElement('p', { className: 'dcm-muted' }, text.subtitle),
        ),
        React.createElement(
          'div',
          { className: 'dcm-statusline' },
          React.createElement('span', { className: 'dcm-connection', 'data-dsh-ui': 'marvis-connection' }, text.connection + ': ' + connectionText((view.data || {}).summary, text)),
          React.createElement(
            'button',
            { type: 'button', className: 'dcm-button dcm-small', onClick: view.refresh, 'data-dsh-ui': 'marvis-refresh' },
            view.loading ? text.refreshing : text.refresh,
          ),
        ),
        React.createElement(TabBar, { tabs: tabs, active: tab, onSelect: setTab }),
        view.loading && !view.data ? React.createElement('p', { className: 'dcm-muted' }, text.refreshing) : null,
        body,
      )
    }

    var CSS = [
      '.dcm-settings{padding:8px 4px 16px;color:var(--dsw-alias-label-primary);font-size:13px}',
      '.dcm-statusline{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:6px 0 8px}',
      '.dcm-tabs{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 12px;padding-bottom:6px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dcm-tab{height:26px;padding:0 10px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
      '.dcm-tab-on{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}',
      '@media (hover:hover){.dcm-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.dcm-section{margin:0 0 14px}',
      '.dcm-section-title{margin:12px 0 6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
      '.dcm-row{display:flex;justify-content:space-between;gap:16px;font-size:12px;line-height:20px;padding:2px 0}',
      '.dcm-row-k{color:var(--dsw-alias-label-tertiary);flex:0 0 auto}',
      '.dcm-row-v{color:var(--dsw-alias-label-primary);text-align:right;word-break:break-all}',
      '.dcm-item{border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-settings-card-fill);padding:10px 12px;margin:0 0 10px}',
      '.dcm-item-head{display:flex;align-items:center;gap:8px;margin-bottom:6px}',
      '.dcm-badge{font-size:11px;padding:1px 6px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}',
      '.dcm-badge-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.dcm-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}',
      '.dcm-button.dcm-small{height:24px;font-size:12px}',
      '.dcm-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}',
      '.dcm-activity{gap:8px;align-items:center;font-size:12px}',
      '.dcm-button:disabled{opacity:.5;cursor:default}',
      '.dcm-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '.dcm-result{margin:0 0 8px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.dcm-result-ok{color:var(--dsw-alias-state-success-primary)}',
      '.dcm-result-bad{color:var(--dsw-alias-state-error-primary)}',
      '.dcm-bar{height:6px;margin:6px 0 4px;border-radius:var(--dsw-radius-xs);overflow:hidden}',
      '.dcm-bar-fill{transition:width .18s ease}',
      '.dcm-axis{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--dsw-alias-label-tertiary);margin:-6px 0 12px}',
      '.dcm-axis-y{color:var(--dsw-alias-label-secondary)}',
      '.dcm-cmd{margin:6px 0 0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px;overflow-x:auto;white-space:pre-wrap;word-break:break-all}',
      '.dcm-chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 0}',
      '.dcm-chip{font-size:11px;padding:1px 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}',
      '.dcm-header h2{margin:0 0 2px;font-size:16px;font-weight:600}',
      '.dcm-muted{margin:2px 0;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.dcm-connection{margin:8px 0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.dcm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:10px 0 14px}',
      '.dcm-card{border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-md);padding:10px 12px;background:var(--dsw-alias-settings-card-fill)}',
      '.dcm-card-title{margin:0 0 6px;font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}',
      '.dcm-card-value{font-size:20px;font-weight:600;line-height:24px}',
      '.dcm-spark{display:block;width:100%;height:56px;color:var(--dsw-alias-state-business-primary);margin:6px 0 12px}',
      '.dcm-button{height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;cursor:pointer}',
      '.dcm-pill-wrap{display:inline-flex;align-items:center}',
      '.dcm-pill{height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}',
      '@media (hover:hover){.dcm-pill:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.dcm-panel{position:fixed;z-index:60;min-width:260px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-2);box-shadow:0 8px 24px rgba(0,0,0,.16)}',
      '.dcm-panel-head{font-size:12px;font-weight:600;margin-bottom:8px}',
      '.dcm-panel-row{display:flex;justify-content:space-between;gap:24px;font-size:12px;line-height:22px}',
      '.dcm-model-label{white-space:nowrap}',
      '@media (hover:hover){.dcm-button:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
    ].join('')

    /** Rewrite our own <style> node so a hot reload cannot stack copies. */

    function Pill(props) {
      // The list slot renders with empty props, so visibility comes from the model-label
      // slot's `selected` row (see recordModelSelection), not from these props.
      var text = copy()
      var shown = React.useState(shouldShowPill())
      var visible = shown[0]
      var setVisible = shown[1]
      React.useEffect(function () {
        setVisible(shouldShowPill())
        return subscribeSelection(function () {
          setVisible(shouldShowPill())
        })
      }, [])
      var view = useMarvisData()
      var openPair = React.useState(false)
      var open = openPair[0]
      var setOpen = openPair[1]
      var anchorPair = React.useState(null)
      var setAnchor = anchorPair[1]
      var summary = view.data && view.data.summary ? view.data.summary : null
      var wallet = summary && summary.wallet ? summary.wallet : null
      if (!visible) return null
      if (!wallet) return null
      var locale = hostLocale || 'en'
      return React.createElement(
        'span',
        { className: 'dcm-pill-wrap' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-pill',
            'data-dsh-ui': 'marvis-pill',
            title: pillTitle(wallet, locale, text),
            onClick: function (event) {
              var rect = event && event.currentTarget && event.currentTarget.getBoundingClientRect ? event.currentTarget.getBoundingClientRect() : null
              setAnchor(rect ? { top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) } : null)
              setOpen(!open)
            },
          },
          pillText(wallet, locale),
        ),
        open ? PillPanel({ summary: summary, text: text, locale: locale, anchor: anchorPair[0], close: function () { setOpen(false) } }) : null,
      )
    }

    function PillPanel(props) {
      var summary = props.summary || {}
      var wallet = summary.wallet || {}
      var budget = summary.budget || {}
      var limit = summary.limiter || {}
      var selection = summary.selection || {}
      // Full grouped numbers here: the panel has room, so no `9.1M` rounding.
      var share = typeof wallet.remainingPct === 'number' && Number.isFinite(wallet.remainingPct)
        ? wallet.remainingPct.toFixed(1) + '%'
        : '—'
      var rows = [
        [props.text.balance, formatFull(wallet.avail, props.locale) + ' / ' + formatFull(wallet.total, props.locale)],
        [props.text.pillPercent, share],
        [props.text.today, formatFull(budget.usedTokens, props.locale) + ' / ' + formatFull(budget.dailyTokens, props.locale)],
        [props.text.daysLeft, formatDays(wallet.estimatedDaysLeft, props.text)],
        [props.text.accounts, String((summary.accounts || []).length)],
        [props.text.limiter, limit.active === true ? props.text.limiterActive : props.text.limiterIdle],
        [props.text.model, selection.model ? String(selection.model) : '—'],
      ]
      var panel = React.createElement(
        'div',
        {
          className: 'dcm-panel',
          'data-dsh-ui': 'marvis-panel',
          style: props.anchor ? { top: props.anchor.top + 'px', right: props.anchor.right + 'px' } : undefined,
        },
        React.createElement('div', { className: 'dcm-panel-head' }, props.text.title),
        rows.map(function (row) {
          return React.createElement(
            'div',
            { className: 'dcm-panel-row', key: row[0] },
            React.createElement('span', { className: 'dcm-muted' }, row[0]),
            React.createElement('span', null, row[1]),
          )
        }),
      )
      if (typeof document === 'undefined' || !document.body) return panel
      var portal = typeof ReactDOM !== 'undefined' && ReactDOM && ReactDOM.createPortal
      return portal ? ReactDOM.createPortal(panel, document.body) : panel
    }

    function modelCardHint(selection, text) {
      if (!selection || !selection.provider) return '—'
      if (selection.provider === 'marvis' && !selection.reasoningEffort) return text.effortMissing
      return selection.reasoningEffort || selection.provider
    }

    function modelLabelTitle(props) {
      return providerIdOf(props) === 'marvis' ? copy().effortUnavailable : null
    }

    function ModelLabel(props) {
      // Render-time side effect on a module variable (no setState here) — this is how the
      // capsule learns which provider the conversation has selected.
      recordModelSelection(props)
      var owner = providerIdOf(props) === 'marvis'
      var text = labelText(props)
      if (!owner) return React.createElement(React.Fragment, null, text)
      return React.createElement(
        'span',
        { className: 'dcm-model-label', 'data-dsh-ui': 'marvis-model-label', title: modelLabelTitle(props) || undefined },
        text,
      )
    }

    function installStyles() {
      if (typeof document === 'undefined' || !document) return null
      try {
        if (typeof document.getElementById === 'function') {
          var existing = document.getElementById(STYLE_ID)
          if (existing && existing.parentNode && typeof existing.parentNode.removeChild === 'function') existing.parentNode.removeChild(existing)
        }
        if (!document.createElement || !document.head || !document.head.appendChild) return null
        var node = document.createElement('style')
        node.id = STYLE_ID
        node.textContent = CSS
        document.head.appendChild(node)
        return node
      } catch (error) {
        return null
      }
    }

    function SectionIcon() {
      return React.createElement(
        'svg',
        { viewBox: '0 0 16 16', width: '16', height: '16', 'aria-hidden': 'true', 'data-dsh-ui': 'marvis-icon' },
        React.createElement('circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', strokeWidth: '1.5' }),
        React.createElement('path', { d: 'M5 8.5l2 2 4-5', fill: 'none', stroke: 'currentColor', strokeWidth: '1.5' }),
      )
    }

    function neighbourOrder(order) {
      return order
    }

    /** @param ctx client cordis context (only `slots` is injected). */
    function apply(ctx) {
      hostLocale = readLocaleService(ctx)
      var disposers = []
      var styleNode = installStyles()

      function disposeAll() {
        while (disposers.length) {
          var dispose = disposers.pop()
          try {
            if (typeof dispose === 'function') dispose()
            else if (dispose && typeof dispose.dispose === 'function') dispose.dispose()
          } catch (error) {
            /* best effort */
          }
        }
        try {
          if (styleNode && styleNode.parentNode && typeof styleNode.parentNode.removeChild === 'function') styleNode.parentNode.removeChild(styleNode)
        } catch (error) {
          /* best effort */
        }
      }

      function registerSlot(slotName, spec, component) {
        try {
          var dispose = ctx.slots.inject(slotName, function () {
            return ctx.slots.register(spec, component)
          })
          if (dispose) disposers.push(dispose)
        } catch (error) {
          try {
            if (typeof console !== 'undefined' && console.warn) console.warn('[' + PACKAGE_ID + '] ' + slotName + ' registration failed:', error)
          } catch (ignored) {
            /* nothing to do */
          }
        }
      }

      registerSlot(
        SECTION_SLOT,
        {
          name: SECTION_SLOT,
          id: PACKAGE_ID,
          order: neighbourOrder(SECTION_ORDER),
          label: function () {
            return copy().nav
          },
          inject: function () {
            return { copy: copy(), surface: 'settings' }
          },
        },
        SettingsPage,
      )
      registerSlot(
        ICON_SLOT,
        { name: ICON_SLOT, id: PACKAGE_ID },
        SectionIcon,
      )

      registerSlot(PILL_SLOT, { name: PILL_SLOT, id: PACKAGE_ID + '-pill', order: PILL_ORDER }, Pill)
      // priority -1 shadows the host's priority-0 cell on this single slot (lowest renders).
      if (!MODEL_LABEL_OFF) registerSlot(LABEL_SLOT, { name: LABEL_SLOT, id: PACKAGE_ID + '-model-label', priority: -1 }, ModelLabel)

      if (typeof ctx.effect === 'function') {
        ctx.effect(function () {
          return disposeAll
        })
      }
    }

    exports.apply = apply
    exports.inject = inject
    exports.__test = {
      formatBalance: formatBalance,
      formatPercent: formatPercent,
      formatDays: formatDays,
      copyKeys: function (locale) {
        return Object.keys(COPY[locale === 'zh' ? 'zh' : 'en']).sort()
      },
      copyValue: function (locale, key) {
        return COPY[locale === 'zh' ? 'zh' : 'en'][key]
      },
      connectionText: connectionText,
      COPY: COPY,
      SUMMARY_PATH: SUMMARY_PATH,
      MODELS_PATH: MODELS_PATH,
      CAPABILITIES_PATH: CAPABILITIES_PATH,
      DIAGNOSTICS_PATH: DIAGNOSTICS_PATH,
      TABS: TABS,
      SECTION_SLOT: SECTION_SLOT,
      ICON_SLOT: ICON_SLOT,
      CSS: CSS,
      STYLE_ID: STYLE_ID,
      modelCardHint: modelCardHint,
      modelLabelTitle: modelLabelTitle,
      refreshMs: REFRESH_MS,
      PILL_SLOT: PILL_SLOT,
      LABEL_SLOT: LABEL_SLOT,
      pillText: pillText,
      pillTitle: pillTitle,
      formatFull: formatFull,
      formatCompact: formatCompact,
      shouldShowPill: shouldShowPill,
      recordModelSelection: recordModelSelection,
      activeSelection: activeSelection,
      liveSelection: liveSelection,
      subscribeSelection: subscribeSelection,
      resetSelection: function () {
        activeProviderId = null
        activeModelName = null
        activeEffort = null
        selectionListeners = []
      },
      labelText: labelText,
      providerIdOf: providerIdOf,
      createPoller: createPoller,
      // v0.4 components/hooks for the C13–C20 render assertions.
      TabBar: TabBar,
      Card: Card,
      Row: Row,
      Section: Section,
      OverviewTab: OverviewTab,
      AccountsTab: AccountsTab,
      ModelsTab: ModelsTab,
      CapabilitiesTab: CapabilitiesTab,
      DiagnosticsTab: DiagnosticsTab,
      SettingsPage: SettingsPage,
      UsageTrend: UsageTrend,
      ProgressBar: ProgressBar,
      Sparkline: Sparkline,
      ActionResult: ActionResult,
      Pill: Pill,
      PillPanel: PillPanel,
      ModelLabel: ModelLabel,
      relativeTime: relativeTime,
      usageDays: usageDays,
      shortDate: shortDate,
    }
    return module.exports
  },
})
