// The arithmetic of the charts, the same in the three halves and tested on its own.

/** Round steps from the lowest value to the highest, always with zero in the range. */
export function chartTicks(values: readonly number[], count = 4): number[] {
  const finite = values.filter(Number.isFinite)
  const low = Math.min(0, ...finite)
  let high = Math.max(0, ...finite)
  if (high === low) high = low + 1
  const raw = high / count - low / count
  if (!Number.isFinite(raw) || raw <= 0) return [low, high]
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((each) => each * magnitude >= raw * 0.999) ?? 10) * magnitude
  const first = Math.floor(low / step + 1e-9)
  const last = Math.ceil(high / step - 1e-9)
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step)
}

/** Position measured from the top of an axis running from the first tick to the last. */
export function chartPosition(value: number, low: number, high: number): number {
  const scale = Math.max(Math.abs(low), Math.abs(high), 1)
  const extent = high / scale - low / scale
  return extent === 0 ? 1 : (high / scale - value / scale) / extent
}

/** Where one series starts and ends at each place. */
export type ChartLayer = { base: number[]; top: (number | null)[] }

/** Stacked series sit on the ones before them; a missing value adds nothing. */
export function chartLayers(
  series: readonly (readonly (number | null)[])[],
  count: number,
  stacked: boolean,
): ChartLayer[] {
  const totals = new Array<number>(count).fill(0)
  return series.map((values) => {
    const base = stacked ? [...totals] : new Array<number>(count).fill(0)
    const top = base.map((from, place) => {
      const value = values[place]
      return value == null || !Number.isFinite(value) ? null : from + value
    })
    if (stacked) {
      top.forEach((value, place) => {
        if (value != null) totals[place] = value
      })
    }
    return { base, top }
  })
}

/** The unbroken runs of a series: points either side of a gap are not joined. */
export function chartRuns(values: readonly (number | null)[]): number[][] {
  const runs: number[][] = [[]]
  values.forEach((value, place) => {
    if (value == null) runs.push([])
    else runs[runs.length - 1]?.push(place)
  })
  return runs.filter((run) => run.length > 0)
}

/** Which places of an axis are named: all of them when there is room, else the ends and evenly between. */
export function chartLabelSlots(count: number, limit: number): number[] {
  if (count <= limit || limit <= 1) return Array.from({ length: count }, (_, index) => index)
  return Array.from({ length: limit }, (_, index) => Math.floor((index * (count - 1)) / (limit - 1)))
}

/**
 * Where each name starts under the place it is centred on, kept inside the axis. The ends come first; one that
 * would touch a name already there has none.
 */
export function chartNameStarts(
  centres: readonly number[], widths: readonly number[], across: number, gap: number,
): (number | null)[] {
  const starts = centres.map((centre, index) =>
    Math.min(Math.max(centre - (widths[index] ?? 0) / 2, 0), Math.max(across - (widths[index] ?? 0), 0)))
  const last = starts.length - 1
  const end = starts[last] ?? 0
  let edge = -Infinity
  return starts.map((start, index) => {
    const width = widths[index] ?? 0
    if (start < edge || (index !== last && index !== 0 && start + width + gap > end)) return null
    edge = start + width + gap
    return start
  })
}

/** The place closest to a fraction across the plot. */
export function chartNearest(fraction: number, positions: readonly number[]): number | null {
  let nearest: number | null = null
  positions.forEach((position, index) => {
    const best = nearest == null ? Infinity : Math.abs((positions[nearest] ?? 0) - fraction)
    if (Math.abs(position - fraction) < best) nearest = index
  })
  return nearest
}

/** One horizontal bar as fractions of the track: where it starts and how long it is. */
export function chartBar(base: number, value: number, low: number, high: number) {
  const extent = high - low
  if (extent <= 0) return { start: 0, length: 0 }
  const from = (base - low) / extent
  const to = (value - low) / extent
  return { start: Math.min(from, to), length: Math.abs(to - from) }
}

/** Each slice's start and sweep in degrees, clockwise from the top. Nothing below zero is a slice. */
export function chartSectors(values: readonly number[]) {
  const sizes = values.map((value) => (Number.isFinite(value) && value > 0 ? value : 0))
  const total = sizes.reduce((sum, size) => sum + size, 0)
  let start = 0
  return sizes.map((size) => {
    const sweep = total > 0 ? (size / total) * 360 : 0
    const sector = { start, sweep }
    start += sweep
    return sector
  })
}
