import {
  parseLastRealtimeEventId,
  parseRealtimeDeliveryRouting,
  type RealtimeNotificationPayload,
  type RealtimeReplayEvent,
  type RealtimeResumeCursor,
  type WsEventMessage,
} from '@nessie/runtime'
import { REALTIME_GAP_EVENT,
  type RealtimeGapData, type UoaSessionIdentity, type WsScope } from '@nessie/schemas'
import { createDocumentLane } from './document-lane.js'
import { createWsDeliveryAuthorization, type WsDeliveryAuthorizationOptions } from './ws-delivery-authorization.js'
import { createUserReplayDelivery } from './user-replay-delivery.js'
export { shouldDeliverWsNotification } from './ws-delivery-authorization.js'
export { formatLiveUserSseEvent, formatUserSseEvent } from './user-replay-delivery.js'
import {
  createWatermarkDuplicateWarning,
  defaultFanOutLogger,
  type RealtimeFanOutLogger,
} from './watermark.js'

/**
 * The subset of a Node `ServerResponse` an SSE connection writes through. Named
 * structurally rather than imported: nothing here hosts or dials HTTP, and the
 * api tree bans `node:http` so a request client cannot slip past the egress
 * boundary under cover of a response type.
 */
type SseResponseSink = {
  once: (event: 'drain', listener: () => void) => unknown
  write: (chunk: string) => boolean
  /**
   * A drain ends the stream itself (see `endSseConnectionForShutdown`). Both
   * members are optional because only a real `ServerResponse` — which every
   * production connection is — carries them; a test double that registers a
   * connection to observe delivery is never drained.
   */
  end?: () => unknown
  writableEnded?: boolean
}

/**
 * Connection bookkeeping and the LISTEN-side fan-out, split out of `hub.ts` so
 * neither file breaches the 500-line cap (AGENTS.md). `hub.ts` owns the
 * transport, the pool and the connect/hydrate lifecycle; this file owns who a
 * given notification is allowed to reach.
 */

export type ThreadSseConnection = {
  kind: 'thread'
  lastSequence: number
  pending: Extract<RealtimeNotificationPayload, { kind: 'sse' }>[]
  response: SseResponseSink
  hydrating: boolean
  // True while the socket's write buffer is backed up. Ephemeral events are
  // dropped for the duration instead of queued: they carry no sequence, so
  // memory spent holding them buys nothing a re-bootstrap does not.
  saturated: boolean
  threadId: string
  /**
   * The person the stream belongs to, so the channel behind the thread can be
   * re-authorized on every event the way the ws/user-sse branches already
   * re-authorize theirs. Null when the route registered the connection by
   * thread id alone, in which case no recheck is possible for it.
   */
  viewer: { organizationId: string; teamId?: string; userId: string; uoaIdentity?: UoaSessionIdentity } | null
  /** Resolved once — a thread does not change channels. */
  channelId: string | null
}

export type AddThreadSseConnectionInput = {
  kind: 'thread'
  organizationId: string
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  threadId: string
  userId: string
}

export type UserSseConnection = {
  kind: 'user'
  channelIds: Set<string>
  hydrating: boolean
  lastEventId: bigint
  /** Server scan progress only, never sent as a delivered event or client acknowledgement. */
  scannedEventId?: bigint
  /** Untrusted only until first hydration validates it; never the live watermark. */
  resumeCursor?: RealtimeResumeCursor
  organizationId: string
  pending: RealtimeReplayEvent[]
  pendingLive?: { message: WsEventMessage; scopes: WsScope[] }[]
  response: SseResponseSink
  scopes: WsScope[]
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

export type SseConnection = ThreadSseConnection | UserSseConnection

export type { DocumentSseConnection } from './document-lane.js'

export type WsConnection = {
  // Closing the socket is the route's business — the hub only tracks the
  // connection — but a drain has to reach the socket itself, so the registrant
  // hands over a closer alongside the sender.
  close: (code: number, reason: string) => void
  organizationId: string
  scopes: WsScope[]
  send: (message: WsEventMessage) => void
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

export type AddUserSseConnectionInput = {
  kind: 'user'
  channelIds: string[]
  organizationId: string
  scopes: WsScope[]
  /**
   * The team the session had selected when the connection opened. A channel
   * event is delivered only for a channel of that team, even when it was
   * broadcast on the organisation scope. Every route registers it; absent, no
   * channel event reaches the connection.
   */
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

export const formatSseEvent = (notification: Extract<RealtimeNotificationPayload, { kind: 'sse' }>) => {
  // An ephemeral notification has no `thread_stream_events` row, so its
  // `sequence` is a placeholder: writing it as `id:` would rewind the client's
  // Last-Event-ID and make the next reconnect replay from the wrong point.
  const idLine = notification.ephemeral ? '' : `id: ${notification.sequence}\n`
  return `${idLine}event: ${notification.event}\ndata: ${JSON.stringify(notification.data)}\n\n`
}

// Per-connection backpressure. A slow reader must never grow an unbounded
// in-process buffer, so once the socket reports a full write buffer every
// ephemeral event is dropped for that connection until it drains; the client
// sees a `seq` gap and re-bootstraps over REST. Durable events keep Node's
// own buffering, which the replay watermark already makes recoverable.
const writeThreadSseEvent = (
  connection: ThreadSseConnection,
  notification: Extract<RealtimeNotificationPayload, { kind: 'sse' }>,
): void => {
  if (notification.ephemeral && connection.saturated) {
    return
  }

  if (!connection.response.write(formatSseEvent(notification)) && !connection.saturated) {
    connection.saturated = true
    connection.response.once('drain', () => {
      connection.saturated = false
    })
  }
}

/**
 * The event name a truncated replay is announced under, and the frame itself.
 *
 * `MAX_REPLAY_EVENTS` used to cut a long replay off in silence (horizontal-
 * scaling audit 2.9), which is the worst version of a cap: the client's
 * `Last-Event-ID` advances to the last row it was sent and it believes it is
 * caught up, while the events the cap withheld are carried past by every live
 * event that follows and can never be replayed again (`id > watermark`). The
 * only recovery is for the client to re-read its state over REST, and it can
 * only decide to do that if it is told.
 *
 * No `id:`, deliberately: this is a signal about the stream, not an event in
 * it, and writing one would move the very watermark the signal is about. The
 * name is shared with the admin's handler through
 * `admin/src/facades/realtime/realtime-gap.ts`, which turns it into that
 * re-read; an older client that has never heard of it ignores an unknown event
 * name and is no worse off than it is today.
 */
export { REALTIME_GAP_EVENT }

export const formatRealtimeGapEvent = (reason: RealtimeGapData['reason'] = 'replay_truncated') =>
  `event: ${REALTIME_GAP_EVENT}\ndata: ${JSON.stringify({ reason })}\n\n`

// The last frame a draining replica writes to an SSE stream. `retry:` resets
// the EventSource reconnection time to 2 s for any native-EventSource client;
// the admin runs its own fetch-based loop (`admin/src/lib/sse.ts` drops the
// field) and reconnects on its own base backoff, so the line costs nothing
// there and is the whole signal for a client that does use EventSource. No
// `id:` — this frame is not a replayable event and must not move the
// client's Last-Event-ID watermark.
const SHUTDOWN_SSE_FRAME = 'retry: 2000\nevent: shutdown\ndata: {}\n\n'

// Fastify 5.8.4 leaves `forceCloseConnections` at `'idle'` — verified in
// `node_modules/fastify/lib/server.js:131-137`, where a non-boolean option
// becomes `'idle'` on any Node that exposes `server.closeIdleConnections()`.
// `'idle'` closes only *idle* sockets, and an open SSE stream is an in-flight
// request, so `app.close()` on its own waits for every live stream and the
// drain never finishes. The hub therefore ends its own streams before the
// server closes — it owns the registries, so the terminator lives here with
// them and `hub.ts` calls it from `closeLiveConnections`.
export const endSseConnectionForShutdown = (response: SseResponseSink): void => {
  try {
    if (response.writableEnded) {
      return
    }

    response.write(SHUTDOWN_SSE_FRAME)
    response.end?.()
  } catch {
    // The peer already went away; nothing left to drain on this socket.
  }
}

/**
 * The LISTEN-side fan-out, exported so it can be exercised without a live
 * pg LISTEN connection. It never writes to `realtime_events`: the publisher
 * inserted the row and issued the NOTIFY inside one locked transaction
 * (`PgRealtimeTransport.publishWs`), so with N api replicas listening, N
 * appends here would corrupt the shared Last-Event-ID sequence. A notification
 * carrying no `eventId` comes from an older publisher mid rolling deploy and is
 * fanned out live with no replay bookkeeping.
 */
export const createWsNotificationDelivery = (input: WsDeliveryAuthorizationOptions & {
  logger?: RealtimeFanOutLogger
  /** Clock behind the per-connection entitlement cache's TTL. */
  now?: () => number
  /**
   * Drop one `sid` from this process's session-revocation cache. Called for
   * the cross-replica control notification, so a logout on any replica is
   * honoured everywhere at once rather than after each cache's own TTL.
   */
  onSessionRevoked?: (sessionId: string) => void
}) => {
  const warnDuplicate = createWatermarkDuplicateWarning(input.logger)
  const logger = input.logger ?? defaultFanOutLogger
  // One line per process, not one per logout. A hub built without the handler
  // gets the same control notification on every sign-out, and a line each would
  // bury the fact that this replica is serving revoked sessions to its TTL.
  let warnedMissingRevocationHandler = false
  const threadSseConnections = new Set<ThreadSseConnection>()
  const userSseConnections = new Set<UserSseConnection>()
  const wsConnections = new Set<WsConnection>()
  const threadQueues = new WeakMap<ThreadSseConnection, Promise<void>>()
  const { callDeliveryFor, disposeConnection, shouldDeliverEvent, threadConnectionStillEntitled }
    = createWsDeliveryAuthorization(input)
  const userDelivery = createUserReplayDelivery({ connections: userSseConnections, logger, shouldDeliverEvent,
    callDeliveryFor, disposeConnection })
  // The per-document lane owns its own registry and its own entitlement memo;
  // this file is already at its size budget, and the lane shares nothing with
  // the scope-addressed lanes but the notification that arrives.
  const documentLane = createDocumentLane({
    ...(input.entitlements?.canAccessDocumentOrganization
      ? { canAccessOrganizationEvent: input.entitlements.canAccessDocumentOrganization }
      : {}),
    ...(input.entitlements?.canAccessKnowledgePage
      ? { canAccessKnowledgePage: input.entitlements.canAccessKnowledgePage }
      : {}),
    ...(input.now ? { now: input.now } : {}),
  })

  const deliverNotification = async (notification: RealtimeNotificationPayload) => {
    if (notification.kind === 'sse') {
      const ephemeral = notification.ephemeral === true
      const deliveries: Promise<void>[] = []
      for (const connection of threadSseConnections) {
        if (connection.threadId !== notification.threadId) continue
        if (connection.hydrating) {
          if (!ephemeral) connection.pending.push(notification)
          continue
        }
        const queued = (threadQueues.get(connection) ?? Promise.resolve()).then(async () => {
          if (!(await threadConnectionStillEntitled(connection))
            || !threadSseConnections.has(connection) || connection.response.writableEnded) return
          if (!ephemeral && connection.lastSequence >= notification.sequence) {
            warnDuplicate({ lane: 'thread', lastSequence: connection.lastSequence,
              sequence: notification.sequence, threadId: connection.threadId })
            return
          }
          if (connection.hydrating) {
            if (!ephemeral) connection.pending.push(notification)
            return
          }
          writeThreadSseEvent(connection, notification)
          if (!ephemeral) connection.lastSequence = notification.sequence
        }).catch((error: unknown) => {
          threadSseConnections.delete(connection)
          connection.pending = []
          connection.response.end?.()
          logger.warn({ err: String(error), lane: 'thread', threadId: connection.threadId },
            'realtime delivery failed; retired the connection for reconnect recovery')
        })
        threadQueues.set(connection, queued)
        deliveries.push(queued)
      }
      await Promise.all(deliveries)
      return
    }

    // A control message between replicas: no connection receives it. It has to
    // be answered ahead of the `message` guard below, which would otherwise
    // drop the payload — it deliberately carries no `message` — before the
    // revocation had been applied to this process's cache.
    if (notification.kind === 'auth') {
      // The envelope is `JSON.parse`d and cast, never validated, so the id is
      // only a `string` by declaration. Invalidating `undefined` would evict
      // nothing, leave the real sid cached, and look exactly like success.
      const sessionId: unknown = notification.sessionId
      if (typeof sessionId !== 'string' || sessionId.length === 0) {
        logger.warn(
          { sessionIdType: typeof sessionId },
          'auth revocation notification carried no session id; dropped',
        )
        return
      }
      // The handler is optional on this type, so a hub wired without it would
      // otherwise swallow every revocation in silence and keep serving the
      // session for the rest of its cache TTL on this replica.
      if (!input.onSessionRevoked) {
        if (!warnedMissingRevocationHandler) {
          warnedMissingRevocationHandler = true
          logger.warn(
            {},
            'auth revocation notification arrived with no handler; '
              + 'this replica honours revocations only at its cache TTL',
          )
        }
        return
      }
      input.onSessionRevoked(sessionId)
      return
    }

    // The per-document lane. Answered ahead of the `message` guard below,
    // which would otherwise drop the payload — a document envelope
    // deliberately carries no `message`. The branch body and the connection
    // bookkeeping live in `document-lane.ts` because this file is at the
    // 500-line cap.
    if (notification.kind === 'document') {
      await documentLane.deliverDocumentNotification(notification)
      return
    }

    // The publisher persisted the row and notified in one transaction and
    // carried the row id in the payload; a listener must never append — with N
    // api replicas that wrote N copies of the same event and duplicated every
    // replay.
    // During a rolling deploy an old publisher still sends payloads without
    // an id: those are fanned out live only, with no replay bookkeeping, so
    // the mixed-version window can miss a row from replay but never writes a
    // duplicate.

    // The other half of the same guard as `shouldDeliverWsNotification`'s: an
    // envelope from a publisher ahead of this build may carry no `message` at
    // all — the compact ref form deliberately does not — and every branch below
    // dereferences it. There is nothing to deliver without one, and the row it
    // refers to reaches the client on its next reconnect replay, so drop it
    // rather than throw inside an unawaited promise.
    if (!notification.message) {
      return
    }
    if (!parseRealtimeDeliveryRouting({ version: 1, scopes: notification.scopes })) return

    const replayEventId = typeof notification.eventId === 'string'
      ? parseLastRealtimeEventId(notification.eventId) : 0n
    const live = { message: notification.message, scopes: notification.scopes }
    const replayEvent = replayEventId > 0n ? userDelivery.eventFromLive(live, replayEventId) : null
    const deliveries = [...userSseConnections].map((connection) =>
      userDelivery.queueLiveEvent(connection, live, replayEvent))
    for (const connection of wsConnections) {
      if (await shouldDeliverEvent(connection, notification.message, notification.scopes)
        && wsConnections.has(connection)) connection.send(notification.message)
    }
    await Promise.all(deliveries)
  }
  return {
    disposeConnection,
    deliverNotification,
    deliverUserReplayEvent: userDelivery.deliverReplayEvent,
    createUserReplaySession: userDelivery.createUserReplaySession,
    finishUserHydration: userDelivery.finishUserHydration,
    threadConnectionStillEntitled,
    documentConnections: documentLane.documentConnections,
    threadSseConnections,
    userSseConnections,
    wsConnections,
  }
}
