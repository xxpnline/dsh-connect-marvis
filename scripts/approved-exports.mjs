// The approved export surface — the second anchor that a writable file cannot move.
//
// ATTACK W (review round 3) emptied a module body in place: same path, same count, same status.
// The name list in `approved-modules.mjs` cannot see that, because the module is still there and
// still called `cloud-refresh`. This table pins WHAT each approved module must export, so
// hollowing one out is a mismatch rather than a silent success.
//
// ATTACK M2 (swap a module for an equal-count filler) and ATTACK Y (delete the feature and lower
// the high-water mark) both change this table's answer too: a filler exports different names, and
// a deleted module exports nothing at all.
//
// Regenerating this table is a source change and therefore a reviewable diff. That friction is
// deliberate: it is the only thing standing between "the gates are green" and "the gates mean
// something". Use `node scripts/print-export-surface.mjs` to print the current surface when a
// legitimate change needs it.
//
// `Object.freeze` is applied per array so a gate cannot mutate it in place.

/**
 * Exported binding names per approved runtime module, sorted. Generated from the built `lib/`
 * output at v0.7.0 and verified against it by `scripts/verify-export-surface.mjs`.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const APPROVED_EXPORT_SURFACE = Object.freeze({
  "account-actions": Object.freeze(["ACTION_HANDLERS", "CONTEXT_WARN_MAX", "CONTEXT_WARN_MIN", "accountRefreshAction", "accountRemoveAction", "accountTestAction", "accountUseAction", "accountsExportAction", "accountsImportAction", "accountsRedetectAction", "accountsTestBatchAction", "contextRescueAction", "contextWarnAction", "failure", "maskAccount", "poolPolicyAction"]),
  "account-detect": Object.freeze(["detectMachineAccount"]),
  "accounts": Object.freeze(["ACCOUNTS_FILE", "AUTH_BENCH_MS", "AccountStore", "default"]),
  "activity": Object.freeze(["ACTIVITY_FILE", "ACTIVITY_KINDS", "DENIED_KEYS", "MAX_BYTES", "activityPath", "appendActivity", "readActivity", "scrubText"]),
  "adapter": Object.freeze(["MarvisAdapter", "resetConversationCache"]),
  "bin": Object.freeze(["VERSION", "doctorReport", "exitCodeFor", "loadConfig", "main", "parseArgs", "runAccounts"]),
  "budget": Object.freeze(["checkBudget", "readBudget", "todayKey", "usagePath"]),
  "capabilities": Object.freeze(["ACTION_COUNT", "ACTION_META", "LANE_ACTIONS", "OBSERVED_ACTIONS", "RISK_LEVELS", "VERIFIED_ACTIONS", "assertCoverage", "lanes", "riskBreakdown"]),
  "cdp": Object.freeze(["discoverServicePorts", "evaluate", "listTargets", "pickPageTarget"]),
  "check-hints": Object.freeze(["CHECK_HINTS", "checkHintFor"]),
  "cloud-accounts": Object.freeze(["CLOUD_ACCOUNTS_FILE", "CLOUD_LOGIN_AUTHORIZE_QQ", "CLOUD_LOGIN_AUTHORIZE_WX", "CLOUD_LOGIN_CALLBACK", "activeAccount", "authorizeUrl", "cloudAccountsPath", "credentialsFromAccount", "discardStaging", "exchangeCallback", "headerSafe", "importLiveAccount", "listAccounts", "loginTypeId", "maskAccount", "parseCallback", "readCloudAccounts", "removeAccount", "renameAccount", "selectAccount", "tailOf", "updateAccountTokens", "upsertAccount", "vaultExposure", "writeCloudAccounts"]),
  "cloud-adapter": Object.freeze(["CLOUD_PROVIDER_ID", "CloudAdapter", "REFRESH_COOLDOWN_MS", "cloudModelIds", "firstSkippablePrefix", "newCallContext", "refreshCoolingDown"]),
  "cloud-beacon": Object.freeze(["BEACON_APP_KEY", "beaconLoginType", "buildBusInfo", "loadBeaconAddon", "mintTicket", "newTicketContext", "resetBeaconState"]),
  "cloud-checks": Object.freeze(["STRANDED_WINDOW_MS", "cloudFacts", "cloudVerdicts"]),
  "cloud-client": Object.freeze(["CLOUD_BASE_URL", "CLOUD_CHAT_PATH", "CLOUD_MAX_OUTPUT_TOKENS", "CLOUD_MIN_OUTPUT_TOKENS", "CLOUD_USER_AGENT", "CloudClient", "TOKENS_PER_IMAGE", "buildBusInfo", "buildHeaders", "classifyCloudError", "clientVersionOf", "estimateCloudTokens", "foldSystemIntoUser", "parseSseLine", "platformOsVersion", "readSse", "toCloudUsage"]),
  "cloud-config": Object.freeze(["CLOUD_PROVIDER", "CLOUD_SETTINGS_NAMESPACE", "cloudEnabled", "cloudOnly"]),
  "cloud-credentials": Object.freeze(["ADDON_RESCAN_MS", "BEACON_FILE", "COOKIE_NAMES", "addonCacheFresh", "beaconAddonOverride", "copyCookieDbToTemp", "defaultAddonRoots", "defaultCookieDb", "findBeaconAddon", "maskSecret", "readCredentials", "resetBeaconAddonCache", "summarizeCredentials"]),
  "cloud-guard": Object.freeze(["RISK_COOLDOWN_MAX_MS", "RISK_COOLDOWN_MS", "RISK_COOLDOWN_STEPS", "clearRiskGuard", "noteRiskBlock", "resetRiskGuard", "riskBlockedUntil", "riskCooldownFor", "riskRemainingMs", "riskStrikes"]),
  "cloud-images": Object.freeze(["DEFAULT_MAX_REQUEST_BYTES", "DEFAULT_MAX_REQUEST_PIXELS", "attachmentStoreOf", "createImageResolver", "encodeImageBytes", "imageTargetFor", "requestImageDimensions"]),
  "cloud-models": Object.freeze(["CLOUD_DEFAULT_MODEL_ID", "CLOUD_MODELS", "CLOUD_MODEL_MAX_TOKENS", "REJECTED_UPSTREAM_IDS", "findCloudModel", "resolveCloudModel"]),
  "cloud-pace": Object.freeze(["CLOUD_JITTER_MS", "CLOUD_MAX_PER_MINUTE", "CLOUD_MIN_INTERVAL_MS", "CLOUD_PACE_DEFAULTS", "CLOUD_PACE_LOCK_TIMEOUT_MS", "CLOUD_PACE_RECOVER_MS", "CloudPacer", "PaceAborted", "createCloudPaceStore", "emptyPaceState", "normalizePaceConfig", "normalizePaceState", "paceCommit", "paceDecision", "pacePath", "readPaceState"]),
  "cloud-pool": Object.freeze(["CLOUD_POOL_FILE", "assertCloudPoolReadable", "benchCloudAccount", "benchOf", "clearCloudBench", "cloudBenchMsFor", "cloudPoolPath", "cloudSwitchableOn", "pickCloudAccount", "pickStartingAccount", "readCloudPool", "writeCloudPool"]),
  "cloud-refresh": Object.freeze(["CHECK_LOGIN_PATH", "REFRESH_ACCESS_KEY", "REFRESH_BUSINESS_ID", "REFRESH_PATH", "REFRESH_TIMEOUT_MS", "checkLogin", "parseRefreshResponse", "refreshAccessKey", "refreshBody", "refreshHeaders", "refreshNonce", "refreshSignature", "refreshToken", "renewedExpiry", "shouldRefresh"]),
  "cloud-renewer": Object.freeze(["RENEW_FIRST_DELAY_MS", "RENEW_SPACING_MS", "RENEW_TICK_MS", "createSweepRunner", "forgetRenewalCooldown", "renewDueAccounts", "renewalCooldownMs", "startRenewalLoop"]),
  "cloud-rotate": Object.freeze(["planRotation"]),
  "cloud-wallet": Object.freeze(["CLOUD_WALLET_BASE", "CLOUD_WALLET_BUSINESS_ID", "CLOUD_WALLET_PATH", "WALLET_CONCURRENCY", "WALLET_TIMEOUT_MS", "WALLET_TTL_MS", "cloudWalletReport", "fetchAccountWallet", "mapWithLimit", "parseWalletResponse", "resetWalletCache", "walletBody", "walletHeaders", "walletSignature"]),
  "config": Object.freeze(["Config", "DEFAULTS", "VOLATILE_FIELDS", "envDefaults", "normalizeConfig"]),
  "context-rescue": Object.freeze(["RESCUE_CHUNK_FRACTION", "RESCUE_FOLD_TIMEOUT_MS", "RESCUE_MAX_ROUNDS", "RESCUE_MAX_SHRINK", "RESCUE_TARGET_FRACTION", "createContextRescue", "rescueTargetOf"]),
  "daily": Object.freeze(["CHECKIN_EVIDENCE", "CHECKIN_REASON", "buildDailySnapshot", "dailyDir", "writeDailySnapshot"]),
  "errors": Object.freeze(["CODES", "DSH_CODES", "MarvisError", "RETRYABLE_CODES", "cloudMessageFor", "codeForStatus", "contextFoldSkippedNote", "contextFoldedNote", "contextOverflowDetail", "contextRescueFailedNote", "contextWarningDetail", "dshCodeFor", "fromGatewayError", "messageFor", "toFailure"]),
  "flatten": Object.freeze(["blocksToText", "flatten", "truncate"]),
  "fs-probe": Object.freeze(["canWrite", "newestSnapshotAt"]),
  "gateway": Object.freeze(["Gateway", "checkHealth"]),
  "i18n": Object.freeze(["LOCALES", "localeFromIntl", "localeFromSettings", "resolveLocale", "t"]),
  "identity": Object.freeze(["decodeNickname", "loginTypeName", "maskValue", "parseCookie", "readIdentity", "requireIdentity", "summarizeIdentity", "tokenTtlSec"]),
  "index": Object.freeze(["CLOUD_PROVIDER_ID", "CLOUD_SETTINGS_NAMESPACE", "Config", "PROVIDER_ID", "SETTINGS_NAMESPACE", "apply", "describe", "inject", "name"]),
  "limiter": Object.freeze(["Limiter", "accountEntry", "admit", "backoffFor", "commitAdmission", "createLimiterStore", "recordFailure", "recordSuccess"]),
  "local-fold": Object.freeze(["FOLD_CHUNK_FRACTION", "FOLD_MAX_ROUNDS", "FOLD_TAIL_FRACTION", "FOLD_TARGET_FRACTION", "SUMMARY_MARK", "applyFold", "isSafeCut", "isSummaryMessage", "isToolBalanced", "oversizedIndexes", "pinnedIndexes", "planFold", "summarizeInstruction", "summaryMessage", "takeFoldChunk"]),
  "models": Object.freeze(["CONTEXT_WINDOW", "DEFAULT_MAX_TOKENS", "DEFAULT_MODEL_ID", "catalogPath", "clearCachedCatalog", "defaultModel", "describeProvider", "listModels", "readCachedCatalog", "refreshModelCatalog", "resolveModel"]),
  "pool": Object.freeze(["DEFAULT_BENCH_AUTH_MS", "DEFAULT_BENCH_QUOTA_MS", "DEFAULT_BENCH_RATE_LIMIT_MS", "DEFAULT_POLICY", "POLICY_SCHEMA", "POOL_POLICY_FILE", "benchMsFor", "describeCandidates", "normalizePolicy", "policyPath", "readPolicy", "switchableOn", "writePolicy"]),
  "protocol": Object.freeze(["ackError", "ackOk", "ackPayload", "belongsToTurn", "gatewayUrl", "healthUrl", "isAck", "isEvent", "makeRequest", "sameTurn", "textDelta", "toTokenUsage"]),
  "qr-login": Object.freeze(["QR_LIFETIME_MS", "QR_MAX_SESSIONS", "QR_POLL_MS", "authorizeUrlFor", "callbackFromUrl", "closeAllQrSessions", "closeQrSession", "findBrowser", "listQrSessions", "markQrSessionDone", "openQrSessions", "overCapVictims", "qrSessionGuid", "readQrSession", "startQrSession", "sweepProfileForTest", "sweepQrProfiles"]),
  "reminder-store": Object.freeze(["REMINDER_MARKS_MAX", "createReminderStore", "reminderMarkOf", "reminderMarksPath"]),
  "rescue-check": Object.freeze(["rescueServicesVerdict"]),
  "risk-log": Object.freeze(["RISK_HISTORY_WINDOW_MS", "closeRiskWindow", "emptyRiskLog", "freshRiskWindow", "normalizeRiskLog", "noteRiskInLog", "noteRiskRecovered", "openRiskWindow", "readRiskLog", "riskLogPath", "riskWindowFresh", "riskWindowView"]),
  "settings-ns": Object.freeze(["FALLBACK_SETTINGS_NAMESPACE", "settingsNamespaceOf"]),
  "snapshots": Object.freeze(["SNAPSHOTS_FILE", "emptySnapshots", "readSnapshotPoints", "readSnapshots", "recordSnapshot", "snapshotsPath"]),
  "state-store": Object.freeze(["STATE_DEFAULTS", "readState", "reclaimLock", "resetConfiguredStateDir", "setConfiguredStateDir", "stateDir", "updateState", "withStateLock", "withStateLockSync", "writeState"]),
  "stream-map": Object.freeze(["createStreamMapper"]),
  "tokens": Object.freeze(["accountFingerprint", "cachePath", "identityPath", "login", "maskToken", "readCache", "readRememberedIdentity", "rememberIdentity", "resolveToken", "writeCache"]),
  "usage": Object.freeze(["BUDGET_BASIS", "BUDGET_RULE", "STATE_DEFAULTS", "USAGE_FILE", "checkBudget", "checkBudgetFile", "dayKey", "emptyUsageState", "fetchUsageLogs", "localDayKey", "mergeUsageLogs", "migrateBudget", "normalizeUsageLogs", "readUsage", "recordTurnUsage", "rememberWallet", "summarizeUsage", "usagePath", "writeUsageFile"]),
  "util": Object.freeze(["isRecord"]),
  "volatile": Object.freeze(["VOLATILE_WRITE", "createVolatile", "isVolatile", "liveConfig", "unwrapConfig", "unwrapVolatile"]),
  "wallet": Object.freeze(["assertQuota", "getWallet", "normalizeWallet", "peekWalletCache", "resetWalletCache", "summarizeWallet"]),
  "web-routes": Object.freeze(["ROUTE_PATHS", "WEB_ROUTE_PREFIX", "createWebRoutes", "registerWebRoutes", "resetSummaryInflight"]),
  "web-routes-actions": Object.freeze(["ACTION_IDS", "ACTION_PATHS", "ROUTE_PATHS", "WEB_ROUTE_PREFIX", "detectMachineAccount", "maskAccount", "policyPath", "readBody", "readPolicy", "runAction"]),
  "web-routes-cloud": Object.freeze(["CLOUD_CHECK_SPACING_MS", "cloudAccountsPayload", "cloudAuthorizePayload", "cloudCheckPayload", "cloudPoolPayload", "cloudQrPollPayload", "cloudQrStartPayload", "cloudWalletOnce", "resetCloudCheckInflight", "resetCloudWalletInflight", "runCloudAction"]),
  "web-routes-console": Object.freeze(["ABSENT_CAPABILITIES", "SNAPSHOT_STALE_MS", "WALLET_STALE_MS", "buildChecks", "canWrite", "capabilitiesPayload", "diagnosticsPayload", "modelsPayload", "newestSnapshotAt", "poolPayload", "summarizeChecks"]),
  "web-routes-summary": Object.freeze(["handleSummary", "resetSummaryInflight"]),
  "web-routes-util": Object.freeze(["CLOUD_BODY_MAX_BYTES", "DAYS_MAX", "DAYS_MIN", "TRANSPORT_CODES", "cacheStamp", "errorObject", "failure", "isLoopback", "parseDays", "readJsonBody", "requireString", "safeMessage", "sanitizeParam", "sendJson", "warning"]),
  "web-routes-views": Object.freeze(["accountsView", "budgetView", "limiterView", "walletView"]),
})
