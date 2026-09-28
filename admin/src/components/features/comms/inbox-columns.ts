/**
 * The Inbox's column widths. The queue and the customer context are each
 * drag-resizable and remember their width; the reader between them keeps at
 * least `MIN_READER_WIDTH`, so a wide chosen column narrows to fit the
 * allocation rather than pushing the reader out. Whether a column appears at
 * all is still decided at the columns' minimum widths — the same thresholds
 * as before they could be resized (docs/navigation/stacks-and-layout.md §5).
 */

export const QUEUE_WIDTH = { min: 260, fallback: 340, max: 560 }
export const CUSTOMER_CONTEXT_WIDTH = { min: 300, fallback: 320, max: 480 }
export const MIN_READER_WIDTH = 448

export const QUEUE_WIDTH_KEY = 'nessie.comms.queueWidth'
export const CUSTOMER_CONTEXT_WIDTH_KEY = 'nessie.comms.customerContextWidth'

/** The allocation that holds the queue beside a reader. */
export const QUEUE_AND_READER_MIN = QUEUE_WIDTH.min + MIN_READER_WIDTH
/** The allocation that also holds the customer context beside them. */
export const THREE_COLUMN_MIN = QUEUE_AND_READER_MIN + CUSTOMER_CONTEXT_WIDTH.min

export const storedColumnWidth = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback

const clamp = (value: number, min: number, max: number): number => Math.round(Math.min(max, Math.max(min, value)))

export type InboxColumnWidths = {
  queue: number
  queueMax: number
  /** Null when the customer context is not beside the reader. */
  context: number | null
  contextMax: number
}

/** Fit the chosen widths into the measured allocation, keeping the reader readable. */
export const inboxColumnWidths = (input: {
  available: number
  queue: number
  /** The chosen context width, or null when the context is not inline. */
  context: number | null
}): InboxColumnWidths => {
  const contextMax = Math.max(
    CUSTOMER_CONTEXT_WIDTH.min,
    Math.min(CUSTOMER_CONTEXT_WIDTH.max, input.available - MIN_READER_WIDTH - QUEUE_WIDTH.min),
  )
  const context = input.context === null ? null : clamp(input.context, CUSTOMER_CONTEXT_WIDTH.min, contextMax)
  const queueMax = Math.max(
    QUEUE_WIDTH.min,
    Math.min(QUEUE_WIDTH.max, input.available - MIN_READER_WIDTH - (context ?? 0)),
  )
  return { queue: clamp(input.queue, QUEUE_WIDTH.min, queueMax), queueMax, context, contextMax }
}
