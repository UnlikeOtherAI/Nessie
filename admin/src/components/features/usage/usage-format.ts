// How the owner's local usage figures read. A dollar figure here is always an
// estimate at the active prices — never a charge, which is the billing
// service's to state on Credits and billing — so the words around it say so.

const tokenFormat = new Intl.NumberFormat('en-US')
const usdFormat = new Intl.NumberFormat('en-US', { currency: 'USD', style: 'currency' })

export const formatTokens = (count: number): string => tokenFormat.format(count)

export const formatUsd = (amount: number): string => usdFormat.format(amount)

/**
 * A cost cell: the estimate, or "No price" when every token in it is one no
 * price covers — $0.00 there would read as free.
 */
export const formatEstimate = (
  row: { estimatedCost: number; totalTokens: number; unpricedTokens: number },
): string =>
  row.unpricedTokens > 0 && row.unpricedTokens >= row.totalTokens ? 'No price' : formatUsd(row.estimatedCost)

export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${tokenFormat.format(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = new Intl.NumberFormat('en-US', { maximumFractionDigits: value >= 10 ? 1 : 2 })
  return `${digits.format(value)} ${units[unit]}`
}

export const BYTES_PER_GB = 1024 ** 3
