/** Fractions of the same elapsed-time window for every lane. */
export type NessieCalendarSpan = { start: number; end: number }

export function visibleCalendarSpan({ start, end }: NessieCalendarSpan) {
  return Number.isFinite(start) && Number.isFinite(end) && start < end && start < 1 && end > 0
}

export function calendarTracks<Block extends { span: NessieCalendarSpan }>(blocks: readonly Block[]) {
  const tracks: Block[][] = []
  const visible = blocks.filter(({ span }) => visibleCalendarSpan(span))
  for (const block of visible.sort((a, b) => a.span.start - b.span.start)) {
    const track = tracks.find((items) => items[items.length - 1]!.span.end <= block.span.start)
    if (track) track.push(block)
    else tracks.push([block])
  }
  return tracks
}
