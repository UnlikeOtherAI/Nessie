/**
 * Where a day's entries stand in a grid of hours. The same arithmetic is in
 * `Hours.swift` and `Hours.kt`; `tests/hours.json` holds the cases all three
 * are checked with.
 */

/** An entry in minutes from the day's midnight. */
export type FamHourSpan = { key: string; start: number; end: number }

/** `lane` of `lanes` side by side. */
export type FamHourPlace<Span extends FamHourSpan> = {
  span: Span; start: number; end: number; lane: number; lanes: number
}

export const DAY_MINUTES = 24 * 60
/** Anything shorter is drawn this long, so its words fit on one line. */
export const SHORTEST_SPAN = 30

/**
 * Entries that overlap stand side by side: each takes the first lane that is
 * free, and a run of overlapping entries shares one number of lanes.
 */
export const placeHours = <Span extends FamHourSpan>(spans: readonly Span[]): FamHourPlace<Span>[] => {
  const drawn = spans.map((span) => {
    const start = Math.min(Math.max(span.start, 0), DAY_MINUTES - SHORTEST_SPAN)
    return { span, start, end: Math.max(Math.min(span.end, DAY_MINUTES), start + SHORTEST_SPAN), lane: 0, lanes: 1 }
  }).sort((left, right) => left.start - right.start || right.end - left.end)
  let run: FamHourPlace<Span>[] = []
  let lanes: number[] = []
  const settle = () => { for (const place of run) place.lanes = lanes.length }
  for (const place of drawn) {
    if (lanes.every((end) => end <= place.start)) { settle(); run = []; lanes = [] }
    const free = lanes.findIndex((end) => end <= place.start)
    place.lane = free === -1 ? lanes.length : free
    lanes[place.lane] = place.end
    run.push(place)
  }
  settle()
  return drawn
}

/**
 * The whole hours to draw: 8 to 20, and wider when something starts earlier or
 * ends later. `now`, in minutes, is given when today is drawn alone: the hours
 * then open at the present one, and `earlier` entries that ended before it are
 * left out unless the `whole` day is asked for.
 */
export const hoursShown = (
  spans: readonly FamHourSpan[], now?: number, whole = false,
): { earlier: number; from: number; to: number } => {
  const present = Math.floor((now ?? 0) / 60)
  let to = Math.max(20, present + 1)
  let from = Math.min(Math.max(8, present), to - 3)
  // The last to end first, so an entry that is drawn brings in the ones it reaches.
  const places = placeHours(spans).sort((left, right) => right.end - left.end)
  for (const { end, start } of places) {
    if (whole || end > Math.min(present, from) * 60) from = Math.min(from, Math.floor(start / 60))
    to = Math.max(to, Math.ceil(end / 60))
  }
  return { earlier: places.filter(({ end }) => end <= from * 60).length, from, to }
}
