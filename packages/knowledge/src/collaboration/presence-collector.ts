import {
  COLLAB_PRESENCE_LIMITS,
  DocumentSseEventSchema,
  participantKey,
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

/**
 * A `collab.presence` event or a `leave`, from the current or the one-release legacy vocabulary.
 * A legacy leave names no participant, so it removes the client whoever it was.
 */
const readSignal = (
  signal: DocumentLaneSignal,
): { kind: 'frame'; event: CollabPresenceEvent }
  | { kind: 'leave'; clientId: string; resourceId: string; participantKey: string | null } | null => {
  const parsed = DocumentSseEventSchema.safeParse(signal)
  if (!parsed.success) return null
  switch (parsed.data.event) {
    case 'collab.presence':
      return { kind: 'frame', event: parsed.data.data }
    case 'collab.presence.leave':
      return {
        kind: 'leave', clientId: parsed.data.data.clientId, resourceId: parsed.data.data.resourceId,
        participantKey: parsed.data.data.participantKey,
      }
    // TODO(next release): drop with the `sheet.presence*` reader arms.
    case 'sheet.presence':
      return { kind: 'frame', event: spreadsheetFrameToCollab(parsed.data.data) }
    case 'sheet.presence.leave':
      return { kind: 'leave', clientId: parsed.data.data.clientId, resourceId: parsed.data.data.pageId, participantKey: null }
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
  // replaces its earlier frame in place of appending a second. Keyed by who
  // *and* which client: every reader sees every client id, so a frame or a
  // leave under somebody else's id must never replace or remove them.
  const latest = new Map<string, CollabPresenceEvent>()
  const keyOf = (participant: string, clientId: string): string => `${participant}\u0000${clientId}`

  const unsubscribe = input.subscribe((signal) => {
    const read = readSignal(signal)
    if (!read) return
    if (read.kind === 'leave') {
      if (read.resourceId !== input.resourceId) return
      for (const [key, event] of latest) {
        if (event.clientId !== read.clientId) continue
        const theirs = read.participantKey === null || participantKey(event.participant) === read.participantKey
        if (theirs) latest.delete(key)
      }
      return
    }
    const { event } = read
    if (event.location.resourceId !== input.resourceId) return
    if (event.clientId === input.requestFrom) return
    const key = keyOf(participantKey(event.participant), event.clientId)
    latest.delete(key)
    latest.set(key, event)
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
