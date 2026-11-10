/**
 * Value formatting for widget renderers.
 *
 * Everything here is driven by the closed `NumberFormat` enum from the widget
 * contract — there is no format string and no formatter callback anywhere in
 * the schema, so an author picks a shape and the renderer decides how to draw
 * it. That is what keeps the boundary closed while still producing currency,
 * percentages and durations that read correctly in the viewer's locale.
 */

import i18n from '../../../i18n/i18n'
import type { DashboardCell, DashboardTone, NumberFormat } from '@nessie/schemas'

/**
 * Semantic tone → the theme custom properties the renderer paints with.
 *
 * Colour never crosses the authoring boundary: an author picks a role, and the
 * mapping to actual colour lives here, so every theme keeps working and no
 * widget can carry a hex value.
 */
export const toneVars: Record<DashboardTone, { line: string; soft: string; text: string }> = {
  neutral: { line: 'var(--tx3)', soft: 'var(--overlay)', text: 'var(--tx2)' },
  accent: { line: 'var(--accent)', soft: 'var(--accent-soft)', text: 'var(--tx)' },
  info: { line: 'var(--info)', soft: 'var(--info-soft)', text: 'var(--info-text)' },
  success: { line: 'var(--executing)', soft: 'var(--success-soft)', text: 'var(--success-text)' },
  warning: { line: 'var(--warning)', soft: 'var(--warning-soft)', text: 'var(--warning-text)' },
  danger: { line: 'var(--danger)', soft: 'var(--danger-soft)', text: 'var(--danger-text)' },
}

/**
 * The same tones as `toneVars`, spelled as a Tailwind arbitrary-value class
 * instead of a raw custom-property string — for a text node's `className`
 * rather than an SVG `stroke`/`fill` attribute, which still needs the raw
 * value. Kept as a literal `Record` so every class string is discoverable by
 * Tailwind's static scan.
 */
export const toneTextClass: Record<DashboardTone, string> = {
  neutral: 'text-[color:var(--tx2)]',
  accent: 'text-[color:var(--tx)]',
  info: 'text-[color:var(--info-text)]',
  success: 'text-[color:var(--success-text)]',
  warning: 'text-[color:var(--warning-text)]',
  danger: 'text-[color:var(--danger-text)]',
}

/** A fixed rotation for multi-series charts, so series colours are stable. */
export const SERIES_TONES: DashboardTone[] = ['accent', 'info', 'success', 'warning', 'danger']

const activeLocale = (locale?: string): string => locale ?? i18n.language ?? 'en-GB'

const unitValue = (value: number, unit: Intl.NumberFormatOptions['unit'], locale?: string): string =>
  new Intl.NumberFormat(activeLocale(locale), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 1 }).format(value)

const durationFrom = (value: number, unit: string | undefined, locale?: string): string => {
  const seconds = unit === 'h' ? value * 3600 : unit === 'm' ? value * 60 : value
  if (seconds < 1) return unitValue(Math.round(seconds * 1000), 'millisecond', locale)
  if (seconds < 60) return unitValue(Number(seconds.toFixed(1)), 'second', locale)
  if (seconds < 3600) return unitValue(Math.round(seconds / 60), 'minute', locale)
  if (seconds < 86400) return unitValue(Number((seconds / 3600).toFixed(1)), 'hour', locale)
  return unitValue(Number((seconds / 86400).toFixed(1)), 'day', locale)
}

const bytesFrom = (value: number, locale?: string): string => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${new Intl.NumberFormat(activeLocale(locale), { maximumFractionDigits: size < 10 && unit > 0 ? 1 : 0 }).format(size)} ${units[unit]}`
}

export const formatNumber = (value: number, format?: NumberFormat, locale?: string): string => {
  if (!format) {
    return new Intl.NumberFormat(activeLocale(locale), { maximumFractionDigits: 2 }).format(value)
  }

  switch (format.kind) {
    case 'currency':
      return new Intl.NumberFormat(activeLocale(locale), {
        style: 'currency',
        currency: format.currency ?? 'USD',
        maximumFractionDigits: format.precision ?? 0,
      }).format(value)
    case 'percent':
      // The contract documents the fractional convention: 0.0123 → 1.23%.
      return new Intl.NumberFormat(activeLocale(locale), {
        style: 'percent',
        maximumFractionDigits: format.precision ?? 1,
      }).format(value)
    case 'compact_number':
      return new Intl.NumberFormat(activeLocale(locale), {
        notation: 'compact',
        maximumFractionDigits: format.precision ?? 1,
      }).format(value)
    case 'duration':
      return durationFrom(value, format.unit, locale)
    case 'bytes':
      return bytesFrom(value, locale)
    case 'number':
    default: {
      const text = new Intl.NumberFormat(activeLocale(locale), {
        maximumFractionDigits: format.precision ?? 2,
      }).format(value)
      return format.unit ? `${text} ${format.unit}` : text
    }
  }
}

/** Null renders as an em dash and is never coerced to zero. */
export const formatCell = (
  value: DashboardCell,
  format?: NumberFormat,
  locale?: string,
): string => {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number') return formatNumber(value, format, locale)
  if (typeof value === 'boolean') return i18n.t(value ? 'yes' : 'no', { ns: 'dashboards', lng: activeLocale(locale) })
  return value
}

/** A full date+time for a cell, as opposed to the axis's terse form. */
export const formatTemporal = (value: string, locale?: string): string => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(activeLocale(locale), { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

export const formatAxisDate = (value: string | number, locale?: string): string => {
  const date = typeof value === 'number' ? new Date(value) : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat(activeLocale(locale), { month: 'short', day: 'numeric' }).format(date)
}

/** "2m ago" / "yesterday 17:40" — the freshness footer's own vocabulary. */
export const formatRelative = (iso: string | undefined, locale?: string): string => {
  if (!iso) return i18n.t('relative_never', { ns: 'dashboards', lng: activeLocale(locale) })
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return i18n.t('relative_unknown', { ns: 'dashboards', lng: activeLocale(locale) })
  const deltaMs = Date.now() - then.getTime()
  const minutes = Math.round(deltaMs / 60000)
  if (minutes < 1) return i18n.t('relative_justNow', { ns: 'dashboards', lng: activeLocale(locale) })
  if (minutes < 60) return new Intl.RelativeTimeFormat(activeLocale(locale), { numeric: 'auto', style: 'short' }).format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return new Intl.RelativeTimeFormat(activeLocale(locale), { numeric: 'auto', style: 'short' }).format(-hours, 'hour')
  const days = Math.round(hours / 24)
  if (days === 1) {
    return `${new Intl.RelativeTimeFormat(activeLocale(locale), { numeric: 'auto' }).format(-1, 'day')} ${new Intl.DateTimeFormat(activeLocale(locale), {
      hour: '2-digit',
      minute: '2-digit',
    }).format(then)}`
  }
  return new Intl.DateTimeFormat(activeLocale(locale), { month: 'short', day: 'numeric' }).format(then)
}

/** Only explicitly bound, credential-free web destinations can become links. */
export const tableLinkHref = (value: DashboardCell): string | null => {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null
    return url.href
  } catch { return null }
}
