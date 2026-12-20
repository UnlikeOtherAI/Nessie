/** Position measured from the top of a zero-inclusive numeric axis. */
export function trendScale(values: readonly number[]) {
  const high = values.reduce((maximum, value) => Math.max(maximum, value), 0)
  const low = values.reduce((minimum, value) => Math.min(minimum, value), 0)
  const magnitude = Math.max(high, -low) || 1
  const top = high / magnitude
  const extent = top - low / magnitude
  return (value: number) => extent === 0 ? 1 : (top - value / magnitude) / extent
}
