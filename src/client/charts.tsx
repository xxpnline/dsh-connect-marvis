/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { formatCompact, shortDate, usageDays } from './format.js'
import { localeId } from './locale.js'

type Text = Record<string, string>

interface UsageDay {
  date?: unknown
  total?: unknown
  avail?: unknown
}

interface ResolvedDay {
  date: unknown
  total: number
}

interface UsageTrendProps {
  text: Text
  usage: unknown
  emptyText?: string
}

/**
 * Daily usage bar chart (pure SVG). Needs at least two *days*; a single column is a
 * block, not a trend, so it falls through to the "not enough data" line instead of
 * pretending. Values are drawn as `rect`s over a baseline plus a `polyline` through
 * the bar tops so the shape reads even when one day dominates.
 */
export function UsageTrend(props: UsageTrendProps): React.ReactElement {
  const text = props.text
  const days: ResolvedDay[] = usageDays(props.usage)
  if (days.length < 2) {
    return React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-trend-empty' }, props.emptyText || text.usageEmpty || text.snapshotEmpty)
  }
  const width = 320
  const height = 72
  const padTop = 6
  const padBottom = 14
  const plotHeight = height - padTop - padBottom
  let max = 0
  for (let index = 0; index < days.length; index += 1) if (days[index]!.total > max) max = days[index]!.total
  if (max <= 0) max = 1
  const slot = width / days.length
  // A bar is a column, not a slab: it keeps a share of its slot and never grows past 26 units of
  // the 320-wide viewBox, so two days do not become two blocks and thirty do not become a wall.
  const barWidth = Math.max(2, Math.min(26, Math.floor(slot * 0.42)))
  const tops = days.map(function (day) {
    return padTop + plotHeight - (day.total / max) * plotHeight
  })
  const centres = days.map(function (_day, i) {
    return i * slot + slot / 2
  })
  const baseline = height - padBottom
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
            return cx.toFixed(1) + ',' + tops[i]!.toFixed(1)
          })
          .join(' '),
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: '1',
        strokeLinejoin: 'round',
        strokeLinecap: 'round',
        opacity: '0.55',
      }),
      days.map(function (day, i) {
        return React.createElement('rect', {
          key: String(day.date || i),
          x: (centres[i]! - barWidth / 2).toFixed(1),
          y: tops[i]!.toFixed(1),
          width: String(barWidth),
          height: Math.max(1, baseline - tops[i]!).toFixed(1),
          rx: String(Math.min(3, barWidth / 2)),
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
      // Ticks live inside the SVG so they sit exactly under their own bar; the flex row below
      // keeps the max value and the range, which are not positional.
      trendTicks(days.length).map(function (index) {
        return React.createElement(
          'text',
          {
            key: 'tick-' + String(days[index]!.date),
            x: centres[index]!.toFixed(1),
            y: String(height - 3),
            textAnchor: 'middle',
            className: 'dcm-axis-tick',
            'data-tick': String(days[index]!.date),
          },
          shortDate(days[index]!.date),
        )
      }),
    ),
    React.createElement(
      'div',
      { className: 'dcm-axis', 'data-dsh-ui': 'marvis-trend-axis' },
      React.createElement('span', { className: 'dcm-axis-y', 'data-dsh-ui': 'marvis-trend-range' }, formatCompact(max, localeId())),
    ),
  )
}

/**
 * Which days get a label under the chart.
 *
 * Every day is a tick when the slots are wide enough for "11-23" (~34px); below that the axis
 * thins out by taking the first, the last and every other one, which is the densest set that
 * still fits without colliding. Two days always both get a label.
 */
export function trendTicks(count: number): number[] {
  if (!Number.isFinite(count) || count <= 0) return []
  const total = Math.floor(count)
  if (total <= 2) return total === 2 ? [0, 1] : [0]
  const stride = Math.max(1, Math.ceil(total / 6))
  const ticks: number[] = []
  for (let index = 0; index < total; index += stride) ticks.push(index)
  const last = total - 1
  // The final day is the one a reader checks first ("is today flat?"), so it must not be
  // dropped by the stride; swap the neighbour out rather than adding a colliding pair.
  if (ticks[ticks.length - 1] !== last) {
    if (last - ticks[ticks.length - 1]! === 1) ticks.pop()
    ticks.push(last)
  }
  return ticks
}

interface ProgressBarProps {
  value: unknown
  forceError?: boolean
  ui?: string
  label?: string
}

/**
 * Relative-value bar (a div, not SVG: it must stretch to the card width).
 * `data-dsh-ui` and the inline width/colour are what the acceptance script asserts.
 */
export function ProgressBar(props: ProgressBarProps): React.ReactElement | null {
  const value = Number(props.value)
  if (props.value === null || props.value === undefined || !Number.isFinite(value)) return null
  const clamped = Math.max(0, Math.min(100, value))
  let colour = 'var(--dsw-alias-state-success-primary)'
  let tone = 'ok'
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

interface SparklineProps {
  points?: UsageDay[]
  text: Text
}

export function Sparkline(props: SparklineProps): React.ReactElement {
  const points = props.points || []
  // One point is a dot, not a trend: never draw a flat line that fakes movement.
  if (points.length < 2) {
    return React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-spark-empty' }, props.text.usageEmpty || props.text.snapshotEmpty)
  }
  const width = 260
  const height = 56
  const values = points.map(function (point) {
    return Number(point.avail) || 0
  })
  const max = Math.max.apply(null, values as [number, ...number[]])
  const min = Math.min.apply(null, values)
  const span = max - min || 1
  const step = width / (points.length - 1)
  const coords = values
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
        key: String(point.date || index),
        cx: (index * step).toFixed(1),
        cy: (height - ((values[index]! - min) / span) * (height - 8) - 4).toFixed(1),
        r: '2',
        fill: 'currentColor',
      })
    }),
  )
}
