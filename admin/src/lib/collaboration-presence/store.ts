import {
  COLLAB_PRESENCE_LIMITS,
  participantKey,
  spreadsheetFrameToCollab,
  type CollabDetail,
  type CollabLocation,
  type CollabParticipantRef,
  type CollabPresenceEvent,
  type CollabPresenceFrame,
  type DocumentSseEvent,
} from '@nessie/schemas'

/**
 * Who else is in this document, kept as **ephemeral facts with an expiry**
 * rather than as a roster (docs/standards/collaboration-presence.md).
 *
 * Nothing here is authoritative and nothing is fetched: a peer exists because
 * a frame said so within the last `peerExpiryMs`, and stops existing when it
 * leaves, when it goes quiet, or when this pane reloads. That is the whole
 * reason the server stores nothing — a replica that never saw a frame is not
 * missing state, it is one heartbeat behind.
 *
 * Pure on purpose: expiry, throttling and the collapse of tabs into one tile
 * are the three things most likely to be subtly wrong and least likely to be
 * caught in a browser, so they are answerable in
 * `admin/test/collab-presence-store.test.ts`.
 */

export const PEER_EXPIRY_MS = COLLAB_PRESENCE_LIMITS.peerExpiryMs
export const PRESENCE_HEARTBEAT_MS = COLLAB_PRESENCE_LIMITS.heartbeatMs
export const PRESENCE_THROTTLE_MS = COLLAB_PRESENCE_LIMITS.throttleMs
export const PRESENCE_REANNOUNCE_MS = COLLAB_PRESENCE_LIMITS.reannounceJitterMs

export type PresencePeer = {
  event: CollabPresenceEvent
  /** Local clock, not the frame's `ts`: a peer whose clock is wrong would
   *  otherwise be expired on arrival or never expire at all. */
  seenAt: number
}

export type PresenceStore = ReturnType<typeof createPresenceStore>

/**
 * Keyed by who *and* which client. Every reader sees every client id on the
 * lane, so a frame or a leave under somebody else's id must never replace or
 * remove them — the server stamps the participant on both.
 */
const peerKey = (event: Pick<CollabPresenceEvent, 'clientId' | 'participant'>): string =>
  `${participantKey(event.participant)}\u0000${event.clientId}`

export const createPresenceStore = (options: { selfClientId: string; now?: () => number }) => {
  const now = options.now ?? Date.now
  const peers = new Map<string, PresencePeer & { seq: number }>()
  // Arrival order breaks a same-millisecond tie, so "newest first" holds
  // for frames that landed in one batch.
  let seq = 0

  const expire = (): boolean => {
    const cutoff = now() - PEER_EXPIRY_MS
    let changed = false
    for (const [key, peer] of peers) {
      if (peer.seenAt <= cutoff) {
        peers.delete(key)
        changed = true
      }
    }
    return changed
  }

  return {
    /** A `collab.presence` event. Returns whether anything a reader sees moved. */
    receive: (event: CollabPresenceEvent): boolean => {
      // This pane's own frames come back off the lane like everybody else's.
      // Drawing them would put a second cursor on the person's own cell.
      if (event.clientId === options.selfClientId) return expire()
      seq += 1
      peers.set(peerKey(event), { event, seenAt: now(), seq })
      expire()
      return true
    },
    /**
     * A `collab.presence.leave`: gone now, not in 30 s — that participant's
     * client only. An old replica's leave names nobody and removes the client.
     */
    leave: (clientId: string, leaver: string | null): boolean => {
      let removed = false
      for (const [key, peer] of peers) {
        if (peer.event.clientId !== clientId) continue
        if (leaver !== null && participantKey(peer.event.participant) !== leaver) continue
        peers.delete(key)
        removed = true
      }
      return expire() || removed
    },
    /** Called on a timer so a peer that stopped sending actually disappears. */
    expire,
    /** Newest first, so the strip's five tiles are the five most recent. */
    list: (): PresencePeer[] =>
      [...peers.values()]
        .sort((left, right) => right.seenAt - left.seenAt || right.seq - left.seq)
        .map(({ event, seenAt }) => ({ event, seenAt })),
    clear: (): boolean => {
      const had = peers.size > 0
      peers.clear()
      return had
    },
  }
}

/**
 * One tile per participant. Two tabs of one person, or two runs of one agent,
 * are several clients and one key; the tile shows the most recent client's
 * location and the popover lists each.
 */
export type CollapsedParticipant = {
  key: string
  ref: CollabParticipantRef
  /** The newest frame's stamped name; the hook prefers the directory's. */
  displayName: string | null
  color: string
  isAgent: boolean
  actingForUserId: string | null
  idle: boolean
  location: CollabLocation
  detail?: CollabDetail
  clients: { clientId: string; location: CollabLocation; seenAt: number }[]
}

export const collapse = (peers: PresencePeer[], selfKey: string | null): CollapsedParticipant[] => {
  const byKey = new Map<string, CollapsedParticipant>()
  // `peers` is newest first, so the first client seen per key is the newest.
  for (const peer of peers) {
    const key = participantKey(peer.event.participant)
    if (key === selfKey) continue
    const client = { clientId: peer.event.clientId, location: peer.event.location, seenAt: peer.seenAt }
    const existing = byKey.get(key)
    if (existing) {
      existing.clients.push(client)
      continue
    }
    const { participant } = peer.event
    byKey.set(key, {
      key,
      ref: {
        type: participant.type,
        id: participant.id,
        ...(participant.runId ? { runId: participant.runId } : {}),
        ...(participant.actingForUserId ? { actingForUserId: participant.actingForUserId } : {}),
      },
      displayName: participant.displayName,
      color: participant.color,
      isAgent: participant.type === 'agent',
      actingForUserId: participant.actingForUserId ?? null,
      idle: peer.event.location.mode === 'idle',
      location: peer.event.location,
      ...(peer.event.detail ? { detail: peer.event.detail } : {}),
      clients: [client],
    })
  }
  return [...byKey.values()]
}

/** What the lane carried, read through both the new and the one-release-old names. */
export type LanePresenceSignal =
  | { kind: 'presence'; event: CollabPresenceEvent }
  | { kind: 'leave'; clientId: string; participantKey: string | null }
  | { kind: 'request'; fromClientId: string | null }

export const adaptLaneEvent = (event: DocumentSseEvent): LanePresenceSignal | null => {
  switch (event.event) {
    case 'collab.presence':
      return { kind: 'presence', event: event.data }
    case 'collab.presence.leave':
      return { kind: 'leave', clientId: event.data.clientId, participantKey: event.data.participantKey }
    case 'collab.presence.request':
      return { kind: 'request', fromClientId: event.data.fromClientId }
    // An old replica's spelling, accepted for one release (contract §10).
    case 'sheet.presence':
      return { kind: 'presence', event: spreadsheetFrameToCollab(event.data) }
    case 'sheet.presence.leave':
      return { kind: 'leave', clientId: event.data.clientId, participantKey: null }
    case 'sheet.presence.request':
      return { kind: 'request', fromClientId: null }
    default:
      return null
  }
}

/**
 * The sender's throttle: at most one frame per `throttleMs`, and the
 * **latest** frame wins rather than the first.
 *
 * Selection frames arrive per intercepted model call, which for a drag is one
 * per pointer move. Sending the first of each window and dropping the rest
 * would leave a peer's rectangle wherever the finger happened to be 100 ms
 * ago; sending the last is what makes the overlay track a drag.
 */
export type FrameThrottle = ReturnType<typeof createFrameThrottle>

export const createFrameThrottle = (options: {
  send: (frame: CollabPresenceFrame) => void
  now?: () => number
  schedule?: (fn: () => void, ms: number) => () => void
  intervalMs?: number
}) => {
  const now = options.now ?? Date.now
  const schedule = options.schedule
    ?? ((fn: () => void, ms: number) => {
      const handle = setTimeout(fn, ms)
      return () => clearTimeout(handle)
    })
  const interval = options.intervalMs ?? PRESENCE_THROTTLE_MS
  let pending: CollabPresenceFrame | null = null
  let cancel: (() => void) | null = null
  // Negative infinity, not 0: "never sent" has to be distinguishable from
  // "sent at time 0", and an injected clock that starts at 0 is exactly the
  // case a real one hides — the first frame would sit out a window for no
  // reason, which is the frame a peer most needs.
  let lastSentAt = Number.NEGATIVE_INFINITY

  const flush = (): void => {
    cancel = null
    if (!pending) return
    const frame = pending
    pending = null
    lastSentAt = now()
    options.send(frame)
  }

  return {
    push: (frame: CollabPresenceFrame): void => {
      pending = frame
      const since = now() - lastSentAt
      if (since >= interval) { flush(); return }
      if (!cancel) cancel = schedule(flush, interval - since)
    },
    /** A join, a heartbeat or a re-announce must not wait behind the throttle. */
    sendNow: (frame: CollabPresenceFrame): void => {
      pending = frame
      cancel?.()
      flush()
    },
    dispose: (): void => { cancel?.(); cancel = null; pending = null },
  }
}

/**
 * Coordinates remain ephemeral; displayed names follow the current identity
 * directory. The directory's answer is the name even when it is only the short
 * id — a person removed since the frame was stamped must not keep a stale name
 * (docs/testing/identity-readers-delivery.md).
 */
export const resolveFrameNames = (
  frames: CollabPresenceEvent[],
  resolve: (kind: 'user' | 'agent', id: string) => { name: string },
): CollabPresenceEvent[] => frames.map((frame) => ({
  ...frame,
  participant: { ...frame.participant, displayName: resolve(frame.participant.type, frame.participant.id).name },
}))

/** Clip a draft to what the contract carries, so an over-long one is truncated
 *  rather than refused by the server and silently never shown. */
export const clipDraft = (text: string): string =>
  text.length <= COLLAB_PRESENCE_LIMITS.maxDraftChars
    ? text
    : text.slice(0, COLLAB_PRESENCE_LIMITS.maxDraftChars)
