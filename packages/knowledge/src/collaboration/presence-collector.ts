import {
  COLLAB_PRESENCE_LIMITS,
  DocumentSseEventSchema,
  spreadsheetFrameToCollab,
  type CollabPresenceEvent,
  type CollabPresenceSnapshot,
} from '@nessie/schemas'

/**
 * "Who is here now", answered without storing anything: a bounded listen.
 *
 * Subscribe first, then ask every pane and run on the page to re-announce,
 * then wait one window and keep the latest frame per client. Every replica
 * LISTENs on the one notification channel, so a collector on any process sees
 * every re-announce whichever replica the panes' sockets sit on — that is the
 * whole correctness argument for doing it this way.
 *
 * Pure: the lane is handed in as `subscribe` and `publishRequest`, so the API
 * (hub collectors) and the worker (its `PgListener`) each supply an adapter.
 *
 * docs/standards/collaboration-presence.md
 */

/** One `document` envelope off the lane, as an adapter received it. Validated here. */
export type DocumentLaneSignal = { event: string; data: unknown }

export type CollectCollabPresenceInput = {
  resourceId: string
  /** The collector's own client id: its request names it, and its own frames are excluded. */
  requestFrom: string
  windowMs?: number
  publishRequest: () => Promise<void>
  /** Starts delivering this page's lane events; returns the unsubscribe. */
  subscribe: (onEvent: (signal: DocumentLaneSignal) => void) => () => void
  now?: () => Date
  /** Injected for tests; resolves after `ms`. */
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => { setTimeout(resolve, ms) })

/** A `collab.presence` event or a `leave`, from the current or the one-release legacy vocabulary. */
const readSignal = (
  signal: DocumentLaneSignal,
): { kind: 'frame'; event: CollabPresenceEvent } | { kind: 'leave'; clientId: string; resourceId: string } | null => {
  const parsed = DocumentSseEventSchema.safeParse(signal)
  if (!parsed.success) return null
  switch (parsed.data.event) {
    case 'collab.presence':
      return { kind: 'frame', event: parsed.data.data }
    case 'collab.presence.leave':
      return { kind: 'leave', clientId: parsed.data.data.clientId, resourceId: parsed.data.data.resourceId }
    // TODO(next release): drop with the `sheet.presence*` reader arms.
    case 'sheet.presence':
      return { kind: 'frame', event: spreadsheetFrameToCollab(parsed.data.data) }
    case 'sheet.presence.leave':
      return { kind: 'leave', clientId: parsed.data.data.clientId, resourceId: parsed.data.data.pageId }
    default:
      return null
  }
}

export const collectCollabPresence = async (
  input: CollectCollabPresenceInput,
): Promise<CollabPresenceSnapshot> => {
  const windowMs = input.windowMs ?? COLLAB_PRESENCE_LIMITS.snapshotWindowMs
  const now = input.now ?? (() => new Date())
  const sleep = input.sleep ?? defaultSleep
  // Insertion order is arrival order; a re-announce from the same client
  // replaces its earlier frame in place of appending a second.
  const latest = new Map<string, CollabPresenceEvent>()

  const unsubscribe = input.subscribe((signal) => {
    const read = readSignal(signal)
    if (!read) return
    if (read.kind === 'leave') {
      if (read.resourceId === input.resourceId) latest.delete(read.clientId)
      return
    }
    const { event } = read
    if (event.location.resourceId !== input.resourceId) return
    if (event.clientId === input.requestFrom) return
    latest.delete(event.clientId)
    latest.set(event.clientId, event)
  })
  try {
    await input.publishRequest()
    await sleep(windowMs)
  } finally {
    unsubscribe()
  }

  // Most recent statement first; ties keep arrival order.
  const participants = [...latest.values()]
    .map((event, index) => ({ event, index }))
    .sort((a, b) => b.event.ts.localeCompare(a.event.ts) || a.index - b.index)
    .map(({ event }) => event)
    .slice(0, COLLAB_PRESENCE_LIMITS.maxParticipantsInSnapshot)

  return {
    resourceId: input.resourceId,
    collectedAt: now().toISOString(),
    windowMs,
    participants,
  }
}
