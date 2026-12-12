import i18n from '../../../i18n/i18n'

// Resolve locale when called: these helpers are also used outside React and
// must follow the one application i18n instance after a language change.
const locale = (): string => i18n.resolvedLanguage || i18n.language || 'en-GB'

const number = (options?: Intl.NumberFormatOptions): Intl.NumberFormat =>
  new Intl.NumberFormat(locale(), options)

export const formatTokens = (count: number): string => number().format(count)

export const formatUsd = (amount: number): string =>
  number({ currency: 'USD', style: 'currency' }).format(amount)

/** A cost cell: fully unpriced usage must not look like it was free. */
export const formatEstimate = (
  row: { estimatedCost: number; totalTokens: number; unpricedTokens: number },
): string =>
  row.unpricedTokens > 0 && row.unpricedTokens >= row.totalTokens
    ? i18n.t('presentation.noPrice', { ns: 'opsBudget' })
    : formatUsd(row.estimatedCost)

export const cacheReadShare = (
  usage: { cacheReadTokens: number; inputTokens: number },
): number | null => {
  const read = usage.inputTokens + usage.cacheReadTokens
  return read > 0 ? usage.cacheReadTokens / read : null
}

export const formatCacheShare = (
  usage: { cacheReadTokens: number; inputTokens: number },
): string => {
  const share = cacheReadShare(usage)
  return share === null ? '—' : number({ maximumFractionDigits: 0, style: 'percent' }).format(share)
}

export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return `0 ${i18n.t('presentation.units.B', { ns: 'opsBudget' })}`
  }
  if (bytes < 1024) {
    return `${number().format(bytes)} ${i18n.t('presentation.units.B', { ns: 'opsBudget' })}`
  }
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const formattedValue = number({ maximumFractionDigits: value >= 10 ? 1 : 2 }).format(value)
  const localizedUnit = i18n.t(`presentation.units.${units[unit]}`, { ns: 'opsBudget' })
  return `${formattedValue} ${localizedUnit}`
}

export const BYTES_PER_GB = 1024 ** 3
