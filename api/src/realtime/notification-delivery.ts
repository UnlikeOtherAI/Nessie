import {
  type RealtimeNotificationPayload,
  type RealtimeReplayEvent,
  type WsEventMessage,
} from '@nessie/runtime'
import { type UoaSessionIdentity, type WsScope } from '@nessie/schemas'
import { canDeliverUserCallMessage } from './call-delivery-policy.js'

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
  viewer: { organizationId: string; teamId?: string; userId: string } | null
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
  threadId: string
  userId: string
}

export type UserSseConnection = {
  kind: 'user'
  channelIds: Set<string>
  hydrating: boolean
  lastEventId: bigint
  organizationId: string
  pending: RealtimeReplayEvent[]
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
export const writeThreadSseEvent = (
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

export const formatUserSseEvent = (event: RealtimeReplayEvent) =>
  `id: ${event.id.toString()}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event.payload)}\n\n`

/**
 * The same frame with no `id:`, for a notification that carries no `eventId`.
 * Those come from an older publisher mid rolling deploy, and they still have to
 * reach the user lane: a client parked on a new replica would otherwise see
 * nothing at all from an old one for the whole length of the deploy. But the
 * `realtime_events` id such an event would replay from is unknown here, so
 * writing any `id:` would move the client's Last-Event-ID onto a value its next
 * reconnect cannot resume from. Delivered live, never bookkept — the same
 * bargain an ephemeral thread event strikes.
 */
export const formatLiveUserSseEvent = (message: WsEventMessage) =>
  `event: ${message.event}\ndata: ${JSON.stringify(message)}\n\n`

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
export const REALTIME_GAP_EVENT = 'realtime.gap'

export const formatRealtimeGapEvent = () =>
  `event: ${REALTIME_GAP_EVENT}\ndata: {"reason":"replay_truncated"}\n\n`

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

const toScopeKey = (scope: WsScope): string => JSON.stringify(scope)

export const shouldDeliverWsNotification = async (
  input: {
    canAccessAgent: (agentId: string) => Promise<boolean>
    canAccessCallChannel?: (channelId: string) => Promise<boolean>
    canAccessChannel: (channelId: string) => Promise<boolean>
    canAccessDashboard?: (dashboardId: string) => Promise<boolean>
    canAccessOrganization: (organizationId: string) => Promise<boolean>
    canAccessTeam?: (organizationId: string, teamId: string) => Promise<boolean>
    connectionScopes: WsScope[]
    message: Pick<WsEventMessage, 'data' | 'event'>
    notificationScopes: WsScope[]
    resolveCallChannelId?: (callId: string, organizationId: string) => Promise<string | null>
  },
): Promise<boolean> => {
  // A notification is whatever a *publisher on another replica* put on the
  // wire, so its shape is not guaranteed by this build's types. A publisher
  // ahead of this one can send an envelope whose `scopes` this build has never
  // heard of, and dereferencing it unchecked is not a caught error: the fan-out
  // runs in a promise, so a TypeError here is an unhandled rejection and Node
  // 22 ends the process. Missing or malformed means "addressed to nobody this
  // build can identify" — deliver to no connection and stay up.
  const notificationScopes: WsScope[] = Array.isArray(input.notificationScopes)
    ? input.notificationScopes
    : []
  const notificationChannelScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'channel' }> => scope.kind === 'channel',
  )
  const notificationUserScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'user' }> => scope.kind === 'user',
  )
  const notificationDashboardScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'dashboard' }> => scope.kind === 'dashboard',
  )
  if (notificationUserScopes.length > 0) {
    const matchingUserScope = input.connectionScopes.find((scope) =>
      scope.kind === 'user' && notificationUserScopes.some((target) =>
        target.userId === scope.userId && target.organizationId === scope.organizationId,
      ),
    )
    if (!matchingUserScope || matchingUserScope.kind !== 'user') return false

    // User scopes preserve private delivery and replay priority, but cannot
    // widen a team-specific call event into every team of that organization.
    if (!await canDeliverUserCallMessage(
      input.message,
      matchingUserScope.organizationId,
      input.canAccessCallChannel ?? (async () => false),
      input.resolveCallChannelId,
    )) return false
    return true
  }
  const notificationScopeKeys = new Set(notificationScopes.map(toScopeKey))

  if (notificationChannelScopes.length > 0) {
    if (!input.connectionScopes.some((scope) => notificationScopeKeys.has(toScopeKey(scope)))) {
      return false
    }

    for (const scope of notificationChannelScopes) {
      if (!(await input.canAccessChannel(scope.channelId))) {
        return false
      }
    }
    return true
  }

  if (notificationDashboardScopes.length > 0) {
    if (!input.connectionScopes.some((scope) => notificationScopeKeys.has(toScopeKey(scope)))) {
      return false
    }
    for (const scope of notificationDashboardScopes) {
      if (!input.canAccessDashboard || !(await input.canAccessDashboard(scope.dashboardId))) {
        return false
      }
    }
    return true
  }

  if (!input.connectionScopes.some((scope) => notificationScopeKeys.has(toScopeKey(scope)))) {
    return false
  }

  // Organization and agent scopes were authorized at subscribe time and never
  // again, so a deactivated member kept the org feed and a person who lost
  // sight of an agent kept its updates for as long as the socket stayed open.
  // Both are now re-asked here, the same shape the channel branch above pays.
  // Team content needs the selected team's live entitlement, not just
  // organisation membership. A revoked UOA team must stop receiving events.
  for (const scope of notificationScopes) {
    if ((scope.kind === 'organization' || scope.kind === 'executor_inventory')
      && !(await input.canAccessOrganization(scope.organizationId))) {
      return false
    }
    if (scope.kind === 'team' && (!input.canAccessTeam
      || !(await input.canAccessTeam(scope.organizationId, scope.teamId)))) return false
    if (scope.kind === 'agent' && !(await input.canAccessAgent(scope.agentId))) {
      return false
    }
  }

  return true
}
