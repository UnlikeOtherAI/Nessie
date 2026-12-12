import type { StreamCardPreviewEvent } from '@nessie/schemas'
import { compareChunkIds, type PendingStreamMessage } from './thinking'

export type CardPreviewFrame = { id: string; event: StreamCardPreviewEvent }

export const applyCardPreview = (runs: PendingStreamMessage[], event: StreamCardPreviewEvent) =>
  runs.map((run) => {
    if (run.runId !== event.runId) return run
    const current = run.cardPreviews ?? []
    const index = current.findIndex((entry) => entry.cardId === event.cardId)
    if (event.preview.phase === 'closed') {
      return index < 0 ? run : { ...run, cardPreviews: current.filter((entry) => entry.cardId !== event.cardId) }
    }
    return { ...run, cardPreviews: index < 0 ? [...current, event]
      : current.map((entry, i) => i === index ? event : entry) }
  })

// A client can start receiving frames before the authorized REST snapshot
// returns. Only frames newer than that run's snapshot can supersede it.
export const reconcileCardPreviewFrames = (runs: PendingStreamMessage[], frames: Iterable<CardPreviewFrame>,
  watermarks: ReadonlyMap<string, string>) => {
  for (const frame of frames) {
    if (compareChunkIds(frame.id, watermarks.get(frame.event.runId) ?? '0') > 0) {
      runs = applyCardPreview(runs, frame.event)
    }
  }
  return runs
}
