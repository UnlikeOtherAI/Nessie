import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useActorNames } from '../components/shared/ActorName'
import { createPresenceSender, useDocumentLiveLane } from '../facades/knowledge/presence-lane'
import {
  isWriteMode,
  participantKey,
  type CollabDetail,
  type CollabLocation,
  type CollabParticipantRef,
  type CollabPresenceEvent,
  type CollabPresenceFrame,
  type CollabSurface,
  type DocumentSseEvent,
} from '../lib/collaboration-presence/contract'
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_REANNOUNCE_MS,
  adaptLaneEvent,
  collapse,
  createFrameThrottle,
  createPresenceStore,
} from '../lib/collaboration-presence/store'
import { useAuthSession } from '../providers/AuthSessionProvider'

/**
 * Who else is in this document, and where — the one hook every surface mounts
 * (docs/standards/collaboration-presence.md; the admin tree is in
 * docs/plans/2026-11-03-collaboration-presence/ui.md §5).
 *
 * `lane: 'own'` opens the per-page lane here; a document pane needs nothing
 * else. `lane: 'external'` is the spreadsheet, whose `useSpreadsheetLive`
 * already holds the lane for ops: it hands the `collab.*` events to `feed`,
 * calls `rejoin` when its lane reopens and reports its lane's state, and reads
 * `frames` for its grid overlay. Either way the store, the sender, the
 * heartbeat, the re-announce and the collapse of tabs into tiles are this one
 * module, so documents and spreadsheets can never disagree about presence.
 */

export type Participant = {
  key: string
  ref: CollabParticipantRef
  /** Directory-resolved; the stamped name only where no directory answers. */
  name: string
  color: string
  isAgent: boolean
  actingForName: string | null
  idle: boolean
  /** The most recent client's location. */
  location: CollabLocation
  detail?: CollabDetail
  clients: { clientId: string; location: CollabLocation; seenAt: number }[]
}

export type CollaborationPresenceStatus = 'connecting' | 'live' | 'paused'

export type CollaborationPresence = {
  /** Others only, newest first, collapsed by participant key. */
  participants: Participant[]
  /** Raw latest event per remote client, for a surface's own overlay. */
  frames: CollabPresenceEvent[]
  status: CollaborationPresenceStatus
  clientId: string
  /** `lane: 'external'` — the caller's lane hands its events here. */
  feed: (event: DocumentSseEvent) => void
  /** `lane: 'external'` — the caller's lane reopened. */
  rejoin: () => void
  goTo: (participant: Participant) => void
  registerScrollTo: (fn: (location: CollabLocation) => void) => () => void
}

export type CollaborationPresenceInput = {
  resourceId: string | undefined
  surface: CollabSurface
  canWrite: boolean
  /** The pane's current place; sent when it changes and as the heartbeat. */
  location: Pick<CollabLocation, 'mode' | 'anchor'> | null
  detail?: CollabDetail
  lane: 'own' | 'external'
  /** `lane: 'external'` — the caller's lane state, so `paused` is honest. */
  laneStatus?: 'connecting' | 'live' | 'offline'
}

const newClientId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '00000000-0000-4000-8000-000000000000'.replace(/0/g, () =>
        Math.floor(Math.random() * 16).toString(16))

const EXPIRY_SWEEP_MS = 5_000

export const useCollaborationPresence = (input: CollaborationPresenceInput): CollaborationPresence => {
  const { resourceId, lane } = input
  const { me, token } = useAuthSession()
  const resolveActor = useActorNames()

  // One per open pane, for the pane's lifetime: the server names exactly this
  // pane when its socket closes, and two panes on one page are two peers.
  const clientIdRef = useRef<string | undefined>(undefined)
  clientIdRef.current ??= newClientId()
  const clientId = clientIdRef.current

  const latest = useRef(input)
  latest.current = input

  const storeRef = useRef(createPresenceStore({ selfClientId: clientId }))
  const [peers, setPeers] = useState(() => storeRef.current.list())
  const publish = useCallback(() => { setPeers(storeRef.current.list()) }, [])

  const [ownStatus, setOwnStatus] = useState<CollaborationPresenceStatus>('connecting')
  const status: CollaborationPresenceStatus = lane === 'own'
    ? ownStatus
    : input.laneStatus === 'live' ? 'live' : input.laneStatus === 'offline' ? 'paused' : 'connecting'
  // Frames go out only on an open lane: a join is the first, and a move before
  // it would announce a pane nobody can yet hear.
  const openRef = useRef(false)

  // ── Presence out ──────────────────────────────────────────────────────────
  const senderRef = useRef<ReturnType<typeof createPresenceSender> | null>(null)
  const throttleRef = useRef<ReturnType<typeof createFrameThrottle> | null>(null)
  useEffect(() => {
    if (!resourceId) return undefined
    const sender = createPresenceSender({ clientId, pageId: resourceId, token })
    const throttle = createFrameThrottle({ send: (frame) => sender.send(frame) })
    senderRef.current = sender
    throttleRef.current = throttle
    return () => {
      throttle.dispose()
      sender.leave()
      senderRef.current = null
      throttleRef.current = null
    }
  }, [clientId, resourceId, token])

  const frameNow = useCallback((reason: CollabPresenceFrame['reason']): CollabPresenceFrame | null => {
    const current = latest.current
    if (!current.resourceId || !current.location) return null
    // The door refuses a reader's `editing`; a pane that cannot write says
    // `viewing` instead of being silently dropped.
    const mode = !current.canWrite && isWriteMode(current.location.mode) ? 'viewing' : current.location.mode
    return {
      clientId,
      reason,
      location: {
        surface: current.surface,
        resourceId: current.resourceId,
        mode,
        anchor: current.location.anchor,
      },
      ...(current.detail && current.canWrite ? { detail: current.detail } : {}),
      ts: new Date().toISOString(),
    }
  }, [clientId])

  const announce = useCallback((reason: CollabPresenceFrame['reason']): void => {
    if (!openRef.current) return
    const frame = frameNow(reason)
    if (!frame) return
    if (reason === 'move') throttleRef.current?.push(frame)
    else throttleRef.current?.sendNow(frame)
  }, [frameNow])

  // A move, through the latest-wins throttle, whenever the place changes.
  const locationKey = JSON.stringify([input.location, input.detail, input.canWrite])
  const firstLocation = useRef(true)
  useEffect(() => {
    if (firstLocation.current) { firstLocation.current = false; return }
    announce('move')
  }, [announce, locationKey])

  // The heartbeat, so a peer sitting still does not expire out of everybody
  // else's strip. Paused while the tab is hidden: a background tab is not
  // somebody who is here. Becoming visible again announces at once.
  useEffect(() => {
    if (!resourceId || typeof document === 'undefined') return undefined
    const beat = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      announce('heartbeat')
    }, PRESENCE_HEARTBEAT_MS)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') announce('heartbeat')
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(beat)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [announce, resourceId])

  // A socket close is the only reliable signal that a pane went away, but it
  // arrives when the server notices — `pagehide` is what makes a deliberate
  // close instant. Both paths publish the same `leave`.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onHide = (): void => senderRef.current?.leave()
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [])

  // ── Presence in ───────────────────────────────────────────────────────────
  const reannounce = useRef<ReturnType<typeof setTimeout> | null>(null)
  const feed = useCallback((event: DocumentSseEvent): void => {
    const signal = adaptLaneEvent(event)
    if (!signal) return
    switch (signal.kind) {
      case 'presence':
        // A frame cannot name another page than the lane it came on; one that
        // does is an old replica's bug, not a peer.
        if (signal.event.location.resourceId !== latest.current.resourceId) return
        if (storeRef.current.receive(signal.event)) publish()
        break
      case 'leave':
        if (storeRef.current.leave(signal.clientId)) publish()
        break
      case 'request':
        if (signal.fromClientId === clientId) return
        // Spread over half a second so N panes on one page do not answer a
        // join in lockstep — the same reason the retry ladder is jittered.
        if (reannounce.current) clearTimeout(reannounce.current)
        reannounce.current = setTimeout(
          () => announce('reannounce'),
          Math.random() * PRESENCE_REANNOUNCE_MS,
        )
        break
    }
  }, [announce, clientId, publish])

  // On every open the roster is cleared and this pane joins afresh: peers
  // re-announce on the request the server sends, so a stale roster never
  // survives a replica change.
  const rejoin = useCallback((): void => {
    openRef.current = true
    if (storeRef.current.clear()) publish()
    announce('join')
  }, [announce, publish])
  const suspend = useCallback((): void => { openRef.current = false }, [])

  useDocumentLiveLane({
    clientId,
    enabled: lane === 'own' && Boolean(resourceId),
    onClose: () => { suspend(); setOwnStatus('paused') },
    onEvent: feed,
    onOpen: () => { setOwnStatus('live'); rejoin() },
    ...(resourceId ? { pageId: resourceId } : {}),
  })
  useEffect(() => {
    if (lane !== 'external') return
    if (input.laneStatus === 'offline') suspend()
  }, [input.laneStatus, lane, suspend])

  // Expiry has to be driven by a clock, not by arrivals: a peer who closed a
  // laptop lid sends nothing at all, and "nothing" is exactly the signal.
  useEffect(() => {
    const timer = setInterval(() => {
      if (storeRef.current.expire()) publish()
    }, EXPIRY_SWEEP_MS)
    return () => clearInterval(timer)
  }, [publish])

  useEffect(() => () => {
    if (reannounce.current) clearTimeout(reannounce.current)
  }, [])

  // ── What the surfaces read ────────────────────────────────────────────────
  const selfKey = me ? participantKey({ type: 'user', id: me.user.id }) : null
  const nameFor = useCallback((ref: CollabParticipantRef, stamped: string | null): string => {
    const resolved = resolveActor(ref.type, ref.id)
    return resolved.named || !stamped ? resolved.name : stamped
  }, [resolveActor])

  const participants = useMemo<Participant[]>(
    () => collapse(peers, selfKey).map((entry) => {
      const actingFor = entry.actingForUserId ? resolveActor('user', entry.actingForUserId) : null
      return {
        key: entry.key,
        ref: entry.ref,
        name: nameFor(entry.ref, entry.displayName),
        color: entry.color,
        isAgent: entry.isAgent,
        actingForName: actingFor?.named ? actingFor.name : null,
        idle: entry.idle,
        location: entry.location,
        ...(entry.detail ? { detail: entry.detail } : {}),
        clients: entry.clients,
      }
    }),
    [nameFor, peers, resolveActor, selfKey],
  )

  // Coordinates remain ephemeral; displayed names follow the current directory.
  const frames = useMemo<CollabPresenceEvent[]>(
    () => peers
      .filter((peer) => participantKey(peer.event.participant) !== selfKey)
      .map((peer) => ({
        ...peer.event,
        participant: {
          ...peer.event.participant,
          displayName: nameFor(peer.event.participant, peer.event.participant.displayName),
        },
      })),
    [nameFor, peers, selfKey],
  )

  const scrollToRef = useRef<((location: CollabLocation) => void) | null>(null)
  const registerScrollTo = useCallback((fn: (location: CollabLocation) => void) => {
    scrollToRef.current = fn
    return () => {
      if (scrollToRef.current === fn) scrollToRef.current = null
    }
  }, [])
  const goTo = useCallback((participant: Participant): void => {
    scrollToRef.current?.(participant.location)
  }, [])

  return { participants, frames, status, clientId, feed, rejoin, goTo, registerScrollTo }
}
