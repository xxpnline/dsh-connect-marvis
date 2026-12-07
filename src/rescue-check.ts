/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The "auto-fold" diagnostics verdict (v1.27.3).
 *
 * WHY THIS EXISTS. The v1.25.0 rescue silently did nothing for two versions. The host
 * \`compaction\` service lives inside the Agent preset's isolation scope on \`dsh-web-app\`
 * profiles, so a plugin on the host plane resolves \`undefined\` for it, the rescue returned
 * false at its first gate, and every refusal read "no foldable range" — pointing the reader at
 * the conversation instead of at the composition. Nothing in the product said which folding
 * path would actually run.
 *
 * This verdict answers that in one line, and distinguishes the two situations that look
 * identical from the outside:
 *
 *   - the host transaction is reachable: it is used, because its summary is durable and audited;
 *   - it is not (the normal dsh-web-app case): the plugin's own local fold runs instead, which
 *     costs one summarization request per chunk but needs nothing from the host.
 *
 * A missing service is NOT a fault of the install, so the level stays \`ok\` — the sentence is
 * what matters, not a warning colour.
 *
 * @module dsh-connect-marvis/rescue-check
 */

/** What the automatic fold can reach on this composition. */
export interface RescueServices {
  meter: boolean
  compaction: boolean
  agents: boolean
}

/** The verdict shape the diagnostics tab renders (mirrors the host's Check). */
export interface RescueCheckVerdict {
  id: string
  level: 'ok' | 'warn' | 'fail'
  label: string
  labelEn: string
  detail: string
}

/**
 * Build the auto-fold verdict.
 *
 * @param source - resolves the three services, or undefined when the plugin cannot probe.
 * @returns the verdict, always non-empty and safe to render.
 */
export function rescueServicesVerdict(source: (() => RescueServices | null) | undefined): RescueCheckVerdict {
  const base = { id: 'rescue.services', label: '自动折叠', labelEn: 'Auto-fold' }
  if (source === undefined) {
    return { ...base, level: 'ok', detail: '未接入宿主服务探测；超窗时折叠会自行降级，不影响使用' }
  }
  let services: RescueServices | null
  try {
    services = source()
  } catch {
    services = null
  }
  if (services === null) {
    return { ...base, level: 'warn', detail: '无法读取宿主服务状态；折叠会在需要时自行降级' }
  }
  const available = [services.meter, services.compaction, services.agents].filter(Boolean).length
  if (services.compaction && services.meter && services.agents) {
    return { ...base, level: 'ok', detail: '宿主压缩服务可用：超窗时优先用宿主的 compaction 事务折叠历史' }
  }
  return {
    ...base,
    level: 'ok',
    detail: `宿主压缩服务 ${available}/3 可用（compaction 在 preset 隔离域内，宿主平面读不到）；`
      + '超窗时改用插件自带的本地折叠：自己生成摘要并重发，不影响使用',
  }
}
