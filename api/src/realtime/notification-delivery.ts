import { endSseResponse, formatLiveUserSseEvent, formatUserSseEvent, writeThreadSseEvent } from './sse-frames.js'
export { endSseConnectionForShutdown, formatSseEvent, formatUserSseEvent, formatRealtimeGapEvent, REALTIME_GAP_EVENT } from './sse-frames.js'
import { shouldDeliverWsNotification } from './notification-scope-entitlements.js'
export { shouldDeliverWsNotification } from './notification-scope-entitlements.js'
import {
  parseLastRealtimeEventId,
  type RealtimeNotificationPayload,
  type RealtimeReplayEvent,
} from '@nessie/runtime'
import { ExecutorStatusChangedSchema, type UoaSessionIdentity, type WsScope } from '@nessie/schemas'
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
import type { ThreadSseConnection, UserSseConnection, WsConnection } from './connections.js'
export type { AddThreadSseConnectionInput, AddUserSseConnectionInput, SseConnection, ThreadSseConnection, UserSseConnection, WsConnection, DocumentSseConnection } from './connections.js'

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
    uoaIdentity?: UoaSessionIdentity
    channelId: string
    organizationId: string
    teamId?: string
    userId: string
  }) => Promise<boolean>
  canAccessDashboardEvent?: (input: {
    uoaIdentity?: UoaSessionIdentity
    dashboardId: string
    organizationId: string
    teamId?: string
    userId: string
  }) => Promise<boolean>
  entitlements?: Partial<RealtimeDeliveryEntitlements>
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
    ...(input.entitlements?.canAccessOrganizationEvent
      ? { canAccessOrganizationEvent: input.entitlements.canAccessOrganizationEvent } : {}),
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
    identity: { organizationId: string; teamId?: string; userId: string; uoaIdentity?: UoaSessionIdentity },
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
              teamId: identity.teamId,
              uoaIdentity: identity.uoaIdentity,
            })
          : true,
      clock,
    )
    const gates = {
      agent: createEntitlementGate(
        async (agentId: string) => (await organization(identity.organizationId)) && (
          input.entitlements?.canAccessAgentEvent
            ? input.entitlements.canAccessAgentEvent({ agentId, ...identity })
            : true),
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
        async (dashboardId: string) => (await organization(identity.organizationId)) && (
          input.canAccessDashboardEvent
            ? input.canAccessDashboardEvent({ dashboardId, ...identity })
            : fallback.dashboard(dashboardId)),
        clock,
      ),
      organization,
    }
    connectionGates.set(connection, gates)
    return gates
  }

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
      if (connection.channelId === null) {
        connection.authorityInterrupted = true
        endSseResponse(connection.response)
        return false
      }
    }
    const allowed = await gatesFor(connection, viewer).channel(connection.channelId)
    connection.authorityInterrupted = !allowed
    if (!allowed) endSseResponse(connection.response)
    return allowed
  }

  const matchesSubscription = (connection: { scopes: WsScope[] }, scopes: WsScope[]): boolean => {
    const declared = new Set(connection.scopes.map((scope) => JSON.stringify(scope)))
    return scopes.some((scope) => declared.has(JSON.stringify(scope)))
  }

  const userConnectionStillAdmitted = async (connection: UserSseConnection): Promise<boolean> => {
    const allowed = await gatesFor(connection, connection).organization(connection.organizationId)
    connection.authorityInterrupted = !allowed
    if (!allowed) endSseResponse(connection.response)
    return allowed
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
            channelId: notification.scopes.find((scope) => scope.kind === 'channel')?.channelId ?? null,
            createdAt: new Date(notification.message.ts),
            eventType: notification.message.event,
            payload: notification.message,
            recipientUserId: notification.scopes.find((scope) => scope.kind === 'user')?.userId ?? null,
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
        connection,
        {
          channel: (channelId) => connection.channelIds.has(channelId),
          dashboard: () => false,
        },
      )
      if (!await userConnectionStillAdmitted(connection)) continue
      const shouldDeliver = await shouldDeliverWsNotification({
        connectionScopes: connection.scopes,
        notificationScopes: notification.scopes,
        canAccessAgent: gates.agent,
        canAccessChannel: gates.channel,
        canAccessDashboard: gates.dashboard,
        canAccessOrganization: gates.organization,
      })

      if (!shouldDeliver) {
        if (matchesSubscription(connection, notification.scopes)) {
          connection.authorityInterrupted = true
          endSseResponse(connection.response)
        }
        continue
      }
      if (executorId && !(await input.entitlements?.canAccessExecutorEvent?.({
          executorId,
          organizationId: connection.organizationId, teamId: connection.teamId, userId: connection.userId,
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
        connection,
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
      if (!await gates.organization(connection.organizationId)) {
        connection.close?.(1013, 'Access must be rechecked before reconnecting.')
        continue
      }
      const shouldDeliver = await shouldDeliverWsNotification({
        connectionScopes: connection.scopes,
        notificationScopes: notification.scopes,
        canAccessAgent: gates.agent,
        canAccessChannel: gates.channel,
        canAccessDashboard: gates.dashboard,
        canAccessOrganization: gates.organization,
      })

      if (!shouldDeliver) {
        if (matchesSubscription(connection, notification.scopes)) {
          connection.close?.(1013, 'Access must be rechecked before reconnecting.')
        }
        continue
      }
      if (executorId && !(await input.entitlements?.canAccessExecutorEvent?.({
          executorId,
          organizationId: connection.organizationId, teamId: connection.teamId, userId: connection.userId,
        }))) continue

      connection.send(notification.message)
    }
  }

  return {
    canAdmitUser: userConnectionStillAdmitted,
    canDeliverThread: threadConnectionStillEntitled,
    canDeliverUser: async (connection: UserSseConnection, scopes: WsScope[]): Promise<boolean> => {
      const gates = gatesFor(connection, connection)
      if (!await userConnectionStillAdmitted(connection)) return false
      const deliver = await shouldDeliverWsNotification({
        connectionScopes: connection.scopes, notificationScopes: scopes,
        canAccessAgent: gates.agent, canAccessChannel: gates.channel,
        canAccessDashboard: gates.dashboard, canAccessOrganization: gates.organization,
      })
      if (!deliver && matchesSubscription(connection, scopes)) {
        connection.authorityInterrupted = true
        endSseResponse(connection.response)
      }
      return deliver
    },
    deliverNotification,
    documentConnections: documentLane.documentConnections,
    threadSseConnections,
    userSseConnections,
    wsConnections,
  }
}
