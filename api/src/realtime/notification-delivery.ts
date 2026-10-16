import {
  parseLastRealtimeEventId,
  type RealtimeNotificationPayload,
  type RealtimeReplayEvent,
  type WsEventMessage,
} from '@nessie/runtime'
import {
  CallIncomingEventSchema,
  CallInviteUpdatedEventSchema,
  ExecutorStatusChangedSchema,
  type UoaSessionIdentity,
  type WsScope,
} from '@nessie/schemas'
import {
  createEntitlementGate,
  type RealtimeDeliveryEntitlements,
} from './delivery-entitlements.js'
import { createDocumentLane } from './document-lane.js'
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

export const canDeliverUserCallMessage = async (
  message: Pick<WsEventMessage, 'data' | 'event'>,
  organizationId: string,
  canAccessChannel: (channelId: string) => Promise<boolean>,
  resolveCallChannelId?: (callId: string, organizationId: string) => Promise<string | null>,
): Promise<boolean> => {
  let channelId: string | null = null
  if (message.event === 'call.incoming') {
    const call = CallIncomingEventSchema.safeParse(message.data)
    if (!call.success) return false
    channelId = call.data.channelId
  } else if (message.event === 'call.invite.updated') {
    const update = CallInviteUpdatedEventSchema.safeParse(message.data)
    if (!update.success || !resolveCallChannelId) return false
    try {
      channelId = await resolveCallChannelId(update.data.callId, organizationId)
    } catch {
      return false
    }
  } else {
    return true
  }

  if (!channelId) return false
  try {
    return await canAccessChannel(channelId)
  } catch {
    return false
  }
}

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

/**
 * The LISTEN-side fan-out, exported so it can be exercised without a live
 * pg LISTEN connection. It never writes to `realtime_events`: the publisher
 * inserted the row and issued the NOTIFY inside one locked transaction
 * (`PgRealtimeTransport.publishWs`), so with N api replicas listening, N
 * appends here would corrupt the shared Last-Event-ID sequence. A notification
 * carrying no `eventId` comes from an older publisher mid rolling deploy and is
 * fanned out live with no replay bookkeeping.
 */
export const createWsNotificationDelivery = (input: {
  canAccessChannelEvent?: (input: {
    channelId: string
    organizationId: string
    teamId?: string
    userId: string
  }) => Promise<boolean>
  canAccessDashboardEvent?: (input: {
    dashboardId: string
    organizationId: string
    teamId?: string
    userId: string
  }) => Promise<boolean>
  entitlements?: Partial<RealtimeDeliveryEntitlements>
  resolveCallChannelId?: (callId: string, organizationId: string) => Promise<string | null>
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

  // One gate per connection: the cache is keyed inside the closure, so it dies
  // with the connection and can never outlive the entitlement it caches.
  //
  // Every scope question now goes through here. Channel and dashboard did not:
  // they ran a query *per event* on the user-SSE and WS lanes, while the same
  // channel question on the thread lane was already gated. That is per-message
  // work on the path a re-hydration burst hits hardest — a drained replica's
  // clients land on the survivors and each one then paid a membership lookup
  // per event it caught up on.
  //
  // Why caching a scope decision is safe, when the point of asking it at
  // delivery time is that a revoked grant must stop a live stream:
  //
  // - It is the connection's own cache and it is TTL-bounded, not
  //   life-of-connection. Keyed by the connection object in a WeakMap so it
  //   dies with the socket; every entry expires after
  //   `REALTIME_ENTITLEMENT_TTL_MS` (5 s). Caching for a connection's life is
  //   the regression this file exists to prevent — a stream outliving a
  //   revocation for hours — and is not what happens here: the window is what
  //   is bought, never the re-check. Five seconds was already the agreed
  //   exposure for the organization, agent and thread-channel questions, so
  //   these two lanes stop being the odd ones out rather than gaining a risk.
  // - Which scopes a connection *declared* is never cached: the subscription
  //   match reads `connection.scopes` / `connection.channelIds` live on every
  //   event, so an `unsubscribe` or `set_subscriptions` narrowing a WS
  //   connection (`api/src/routes/activity.ts`) bites on the next event. The
  //   gate answers the orthogonal "may this person still read channel X", and
  //   `setWsScopes` cannot widen that — `filterAuthorizedScopes` authorizes a
  //   subscription before it is stored.
  // - A negative is cached too, so a grant *added* mid-connection can take a
  //   window to be seen. That direction fails closed, and is the same bargain
  //   the other gates already strike.
  const connectionGates = new WeakMap<
    object,
    {
      agent: (agentId: string) => Promise<boolean>
      channel: (channelId: string) => Promise<boolean>
      dashboard: (dashboardId: string) => Promise<boolean>
      organization: (organizationId: string) => Promise<boolean>
      team: (key: string) => Promise<boolean>
    }
  >()

  /**
   * `fallback` is what the lane answers when the hub was built without the
   * production predicate — the thread lane has none to fall back to and says
   * yes, the user/ws lanes fall back to the connection's own subscription set.
   * It is read only when the gate is created, which is safe because a
   * connection lives on exactly one lane for its whole life.
   */
  const gatesFor = (
    connection: object,
    identity: { organizationId: string; teamId?: string; userId: string;
      uoaIdentity?: UoaSessionIdentity },
    fallback: {
      channel: (channelId: string) => boolean
      dashboard: (dashboardId: string) => boolean
    } = { channel: () => true, dashboard: () => false },
  ) => {
    const existing = connectionGates.get(connection)
    if (existing) return existing
    const clock = input.now ? { now: input.now } : {}
    const organization = createEntitlementGate(
      async (organizationId: string) =>
        input.entitlements?.canAccessOrganizationEvent
          ? input.entitlements.canAccessOrganizationEvent({
              organizationId,
              userId: identity.userId,
            })
          : true,
      clock,
    )
    const gates = {
      team: createEntitlementGate(async (key: string) => {
        const [organizationId, teamId] = key.split(':')
        if (!organizationId || !teamId || identity.teamId !== teamId) return false
        return input.entitlements?.canAccessTeamEvent
          ? input.entitlements.canAccessTeamEvent({ organizationId, teamId,
              selectedTeamId: identity.teamId, userId: identity.userId,
              uoaIdentity: identity.uoaIdentity })
          : false
      }, clock),
      agent: createEntitlementGate(
        async (agentId: string) =>
          input.entitlements?.canAccessAgentEvent
            ? input.entitlements.canAccessAgentEvent({ agentId, ...identity })
            : true,
        clock,
      ),
      // Deactivation leaves `ChannelMember` rows behind as history and the
      // channel predicate asks only "public, or a member", so the channel lanes
      // (ws, user SSE, and the thread stream, which asks this gate) must also
      // require an active organisation membership. It goes through the same
      // memoized organization gate, so it adds at most one membership query per
      // TTL window per connection — never one per event.
      channel: createEntitlementGate(
        async (channelId: string) => {
          if (!(await organization(identity.organizationId))) return false
          return input.canAccessChannelEvent
            ? input.canAccessChannelEvent({ channelId, ...identity })
            : fallback.channel(channelId)
        },
        clock,
      ),
      dashboard: createEntitlementGate(
        async (dashboardId: string) =>
          input.canAccessDashboardEvent
            ? input.canAccessDashboardEvent({ dashboardId, ...identity })
            : fallback.dashboard(dashboardId),
        clock,
      ),
      organization,
    }
    connectionGates.set(connection, gates)
    return gates
  }

  const canAccessUserCallChannel = async (
    connection: UserSseConnection | WsConnection,
    channelId: string,
  ): Promise<boolean> => {
    const gates = gatesFor(
      connection,
      { organizationId: connection.organizationId, teamId: connection.teamId,
        userId: connection.userId, uoaIdentity: connection.uoaIdentity },
      {
        channel: (candidate) => connection.scopes.some(
          (scope) => scope.kind === 'channel' && scope.channelId === candidate,
        ),
        dashboard: () => false,
      },
    )
    if (!connection.teamId
      || !(await gates.team(`${connection.organizationId}:${connection.teamId}`))) return false
    return gates.channel(channelId)
  }

  const canDeliverUserMessage = (
    connection: UserSseConnection,
    message: Pick<WsEventMessage, 'data' | 'event'>,
  ): Promise<boolean> => canDeliverUserCallMessage(
    message,
    connection.organizationId,
    (channelId) => canAccessUserCallChannel(connection, channelId),
    input.resolveCallChannelId,
  )

  /**
   * A thread stream is bound to one channel, and the person's access to that
   * channel can be revoked mid-stream. This asks the same question the ws and
   * user-sse branches ask, through a short-TTL gate so a token-by-token
   * `stream.delta` burst costs one query rather than one per token.
   */
  const threadConnectionStillEntitled = async (
    connection: ThreadSseConnection,
  ): Promise<boolean> => {
    const viewer = connection.viewer
    if (!viewer) return true
    if (connection.channelId === null) {
      connection.channelId =
        (await input.entitlements?.resolveThreadChannelId?.(connection.threadId)) ?? null
      if (connection.channelId === null) return false
    }
    return gatesFor(connection, viewer).channel(connection.channelId)
  }

  const deliverNotification = async (notification: RealtimeNotificationPayload) => {
    if (notification.kind === 'sse') {
      const ephemeral = notification.ephemeral === true
      for (const connection of threadSseConnections) {
        if (connection.threadId !== notification.threadId) {
          continue
        }
        if (!(await threadConnectionStillEntitled(connection))) {
          continue
        }
        // Sequence filtering and the watermark only apply to durable events;
        // an ephemeral notification's sequence is a placeholder.
        if (!ephemeral && connection.lastSequence >= notification.sequence) {
          warnDuplicate({
            lane: 'thread',
            lastSequence: connection.lastSequence,
            sequence: notification.sequence,
            threadId: connection.threadId,
          })
          continue
        }

        if (connection.hydrating) {
          // The pending buffer is sequence-sorted, so an ephemeral event has no
          // place in it and is dropped — the bootstrap the client runs after
          // connecting covers the gap by construction.
          if (!ephemeral) {
            connection.pending.push(notification)
          }
          continue
        }

        writeThreadSseEvent(connection, notification)
        if (!ephemeral) {
          connection.lastSequence = notification.sequence
        }
      }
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

    const presence = notification.message.event === 'executor.status.changed'
      ? ExecutorStatusChangedSchema.safeParse(notification.message.data) : null
    if (presence && !presence.success) return
    const executorId = presence?.success ? presence.data.executorId : null

    const replayEventId =
      typeof notification.eventId === 'string'
        ? parseLastRealtimeEventId(notification.eventId)
        : null
    const replayEvent: RealtimeReplayEvent | null =
      replayEventId !== null && replayEventId > 0n
        ? {
            id: replayEventId,
            channelId: null,
            createdAt: new Date(notification.message.ts),
            eventType: notification.message.event,
            payload: notification.message,
            recipientUserId: null,
          }
        : null

    for (const connection of userSseConnections) {
      // The watermark is replay bookkeeping, so it only judges an event that
      // has a row id. An id-less one is never a duplicate this side can detect
      // and is never compared against the watermark it must not move.
      if (replayEvent && connection.lastEventId >= replayEvent.id) {
        warnDuplicate({
          eventId: replayEvent.id.toString(),
          lane: 'user',
          lastEventId: connection.lastEventId.toString(),
          userId: connection.userId,
        })
        continue
      }

      const gates = gatesFor(
        connection,
        { organizationId: connection.organizationId, teamId: connection.teamId,
          userId: connection.userId, uoaIdentity: connection.uoaIdentity },
        {
          channel: (channelId) => connection.channelIds.has(channelId),
          dashboard: () => false,
        },
      )
      const shouldDeliver = await shouldDeliverWsNotification({
        canAccessCallChannel: (channelId) => canAccessUserCallChannel(connection, channelId),
        connectionScopes: connection.scopes,
        message: notification.message,
        notificationScopes: notification.scopes,
        resolveCallChannelId: input.resolveCallChannelId,
        canAccessAgent: gates.agent,
        canAccessChannel: gates.channel,
        canAccessDashboard: gates.dashboard,
        canAccessOrganization: gates.organization,
        canAccessTeam: (organizationId, teamId) => gates.team(`${organizationId}:${teamId}`),
      })

      if (!shouldDeliver) continue
      if (executorId && !(await input.entitlements?.canAccessExecutorEvent?.({
          executorId,
          organizationId: connection.organizationId, teamId: connection.teamId, userId: connection.userId,
          uoaIdentity: connection.uoaIdentity,
        }))) continue

      if (!replayEvent) {
        // Live-only, exactly as the mixed-version window is documented to
        // behave: written with no `id:` and no watermark move. A hydrating
        // connection drops it instead of queueing — `pending` is drained in id
        // order and this has no id, and the bootstrap the client just ran
        // covers the gap by construction.
        if (!connection.hydrating) {
          connection.response.write(formatLiveUserSseEvent(notification.message))
        }
        continue
      }

      if (connection.hydrating) {
        connection.pending.push(replayEvent)
        continue
      }

      connection.response.write(formatUserSseEvent(replayEvent))
      connection.lastEventId = replayEvent.id
    }

    for (const connection of wsConnections) {
      const gates = gatesFor(
        connection,
        { organizationId: connection.organizationId, teamId: connection.teamId,
          userId: connection.userId, uoaIdentity: connection.uoaIdentity },
        {
          // The declared-scope match in `shouldDeliverWsNotification` already
          // reads `connection.scopes` live, so this fallback only answers the
          // entitlement question for a hub built without the predicate.
          channel: (channelId) =>
            connection.scopes.some(
              (scope) => scope.kind === 'channel' && scope.channelId === channelId,
            ),
          dashboard: () => false,
        },
      )
      const shouldDeliver = await shouldDeliverWsNotification({
        canAccessCallChannel: (channelId) => canAccessUserCallChannel(connection, channelId),
        connectionScopes: connection.scopes,
        message: notification.message,
        notificationScopes: notification.scopes,
        resolveCallChannelId: input.resolveCallChannelId,
        canAccessAgent: gates.agent,
        canAccessChannel: gates.channel,
        canAccessDashboard: gates.dashboard,
        canAccessOrganization: gates.organization,
        canAccessTeam: (organizationId, teamId) => gates.team(`${organizationId}:${teamId}`),
      })

      if (!shouldDeliver) continue
      if (executorId && !(await input.entitlements?.canAccessExecutorEvent?.({
          executorId,
          organizationId: connection.organizationId, teamId: connection.teamId, userId: connection.userId,
          uoaIdentity: connection.uoaIdentity,
        }))) continue

      connection.send(notification.message)
    }
  }

  return {
    canDeliverUserMessage,
    deliverNotification,
    documentConnections: documentLane.documentConnections,
    threadSseConnections,
    userSseConnections,
    wsConnections,
  }
}
