/**
 * How far a run has read its conversation (docs/standards/tech-and-run-budgets.md
 * → "A message reaches a working run"). The window a run opens with sets it,
 * every boundary that appends what arrived since moves it, and the crash
 * checkpoint carries it, so a resumed run appends each message once.
 *
 * Message ids are random, so the mark is a time: the newest `createdAt` read,
 * and the ids read within `WATERMARK_OVERLAP_MS` of it. The next read starts
 * that long before the mark and skips those ids. A message's `createdAt` is
 * when it was written, not when its transaction made it visible, so a message
 * that committed after a newer one — or was written in the same millisecond as
 * the mark — is still read, once.
 */
export type ConversationWatermark = {
  /** Recent top-level ids already present in the transcript, including older reply roots. */
  roots?: string[]
  /** The newest `createdAt` read, ISO. */
  at: string
  /** Every message read whose `createdAt` is within the overlap of `at`. */
  read: Array<{ at: string; id: string }>
}

/** How far before the mark a read starts: longer than any message's own write. */
export const WATERMARK_OVERLAP_MS = 30_000

type ReadRow = { createdAt: Date; id: string; rootMessageId?: string | null }

/** The mark after these rows were read; the previous one when nothing was. */
export const watermarkAfter = (
  previous: ConversationWatermark | null,
  rows: readonly ReadRow[],
): ConversationWatermark | null => {
  if (rows.length === 0) return previous
  const read = new Map((previous?.read ?? []).map((entry) => [entry.id, Date.parse(entry.at)] as const))
  for (const row of rows) read.set(row.id, row.createdAt.getTime())
  const newest = Math.max(previous ? Date.parse(previous.at) : 0, ...[...read.values()])
  const roots = new Set(previous?.roots)
  for (const row of rows) if (row.rootMessageId === null) roots.add(row.id)
  return {
    ...(roots.size ? { roots: [...roots].slice(-80) } : {}),
    at: new Date(newest).toISOString(),
    read: [...read.entries()]
      .filter(([, at]) => at >= newest - WATERMARK_OVERLAP_MS)
      .map(([id, at]) => ({ at: new Date(at).toISOString(), id })),
  }
}

/**
 * The part of a read's `where` that keeps only what arrived after the mark;
 * nothing for a conversation that held no message when the run began.
 */
export const arrivedAfter = (watermark: ConversationWatermark | null): {
  createdAt?: { gte: Date }
  id?: { notIn: string[] }
} => watermark
  ? {
    createdAt: { gte: new Date(Date.parse(watermark.at) - WATERMARK_OVERLAP_MS) },
    ...(watermark.read.length > 0 ? { id: { notIn: watermark.read.map((entry) => entry.id) } } : {}),
  }
  : {}
