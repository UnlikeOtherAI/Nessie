import {
  applyUoaRealtimeInvalidation,
  parseLastRealtimeEventId,
  type RealtimeNotificationPayload,
  type RealtimeReplayEvent,
} from '@nessie/runtime'
import { DirectoryUpdatedEventSchema, ExecutorStatusChangedSchema, type UoaSessionIdentity, type WsScope } from '@nessie/schemas'
import {
  createEntitlementGate,
  type RealtimeDeliveryEntitlements,
} from './delivery-entitlements.js'
import { createSseSessionLifetime } from './sse-session-lifetime.js'
import { createDocumentLane } from './document-lane.js'
import {
  createWatermarkDuplicateWarning,
  defaultFanOutLogger,
  type RealtimeFanOutLogger,
} from './watermark.js'

import type { ThreadSseConnection, UserSseConnection, WsConnection } from './connection-types.js'
import { writeThreadSseEvent, formatLiveUserSseEvent, formatUserSseEvent } from './sse-frames.js'
import { shouldDeliverWsNotification } from './notification-scopes.js'
import { canDeliverExecutorSessionEvent } from './executor-session-delivery.js'
export type { ThreadSseConnection, AddThreadSseConnectionInput, UserSseConnection, SseConnection,
  WsConnection, AddUserSseConnectionInput } from './connection-types.js'
export type { DocumentSseConnection } from './document-lane.js'
export { formatSseEvent, formatUserSseEvent, formatLiveUserSseEvent, REALTIME_GAP_EVENT,
  formatRealtimeGapEvent, endSseConnectionForShutdown } from './sse-frames.js'
export { shouldDeliverWsNotification } from './notification-scopes.js'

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
  isSessionActive?: (userId: string, sessionId: string) => Promise<boolean>
  onSessionRevoked?: (sessionId: string) => void
  invalidatePersonDisplays?: (scopes: WsScope[]) => Promise<void>
}) => {
  const warnDuplicate = createWatermarkDuplicateWarning(input.logger)
  const logger = input.logger ?? defaultFanOutLogger
  // One line per process, not one per logout. A hub built without the handler
  // gets the same control notification on every sign-out, and a line each would
  // bury the fact that this replica is serving revoked sessions to its TTL.
  let warnedMissingRevocationHandler = false
  const threadSseConnections = new Set<ThreadSseConnection>()
  const userSseConnections = new Set<UserSseConnection>()
  const sessions = createSseSessionLifetime(threadSseConnections, userSseConnections, input.isSessionActive)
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
    // UOA's factory owns the absolute deadline; an outer positive TTL must not extend it.
    const clock = { ...(input.now ? { now: input.now } : {}), ...(identity.uoaIdentity ? { ttlMs: 0 } : {}) }
    const organization = createEntitlementGate(
      async (organizationId: string) =>
        input.entitlements?.canAccessOrganizationEvent
          ? input.entitlements.canAccessOrganizationEvent({
              ...identity,
              organizationId,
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
            ? await organization(identity.organizationId)
              && input.entitlements.canAccessAgentEvent({ agentId, ...identity })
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
            ? await organization(identity.organizationId) && input.canAccessDashboardEvent({ dashboardId, ...identity })
            : fallback.dashboard(dashboardId),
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
      if (connection.channelId === null) return false
    }
    return gatesFor(connection, viewer).channel(connection.channelId)
  }

  const canReadUserEvent = async (connection: UserSseConnection, message: { event: string; data: unknown },
    sessionScoped = false): Promise<boolean> => {
    if (!await canDeliverExecutorSessionEvent(message, connection, input.entitlements,
      sessionScoped)) return false
    const presence = message.event === 'executor.status.changed' ? ExecutorStatusChangedSchema.safeParse(message.data) : null
    if (presence && !presence.success) return false
    const executorId = presence?.success ? presence.data.executorId : null
    if (executorId && !(await input.entitlements?.canAccessExecutorEvent?.({
        executorId,
        organizationId: connection.organizationId, teamId: connection.teamId, userId: connection.userId,
        uoaIdentity: connection.uoaIdentity,
      }))) return false
    return true
  }

  const canReadUserMessage = async (connection: UserSseConnection, scopes: WsScope[],
    message: { event: string; data: unknown }): Promise<boolean> => {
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
      connectionScopes: connection.scopes,
      notificationScopes: scopes,
      message,
      canAccessAgent: gates.agent,
      canAccessChannel: gates.channel,
      canAccessDashboard: gates.dashboard,
      canAccessOrganization: gates.organization,
      canAccessTeam: (organizationId, teamId) => gates.team(`${organizationId}:${teamId}`),
    })

    if (!shouldDeliver) return false
    return canReadUserEvent(connection, message, scopes.some(scope => scope?.kind === 'executor_session'))
  }

  const canReadUserReplay = async (connection: UserSseConnection, event: UserSseConnection['pending'][number]) => {
    const payload = event.payload
    if (!payload || typeof payload !== 'object' || !('data' in payload)
      || !('event' in payload) || payload.event !== event.eventType) return false
    const message = { event: event.eventType, data: payload.data }
    if (event.scopes) return canReadUserMessage(connection, event.scopes, message)
    // The replay ledger retains a recipient, a channel, or a team. A narrower
    // recipient takes precedence just as it does in live scope delivery.
    if (event.recipientUserId) {
      if (connection.userId !== event.recipientUserId) return false
    } else if (event.channelId) {
      const scope = connection.scopes.find(s => s.kind === 'channel' && s.channelId === event.channelId)
      return scope ? canReadUserMessage(connection, [scope], message) : false
    } else if (!event.teamId || event.teamId !== connection.teamId) return false
    return canReadUserEvent(connection, message)
  }

  const deliverNotification = async (notification: RealtimeNotificationPayload) => {
    const directory = notification.kind === 'ws' && notification.message.event === 'directory.updated'
      ? DirectoryUpdatedEventSchema.safeParse(notification.message.data) : null
    if (directory?.success && directory.data.kind === 'person' && notification.kind === 'ws') {
      await input.invalidatePersonDisplays?.(notification.scopes)
    }
    if (notification.kind === 'sse') {
      const ephemeral = notification.ephemeral === true
      for (const connection of threadSseConnections) {
        if (connection.threadId !== notification.threadId) {
          continue
        }
        if (!(await threadConnectionStillEntitled(connection)) || !await sessions.admits(connection)
          || !threadSseConnections.has(connection)) {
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
      sessions.revoke(sessionId)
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

    // A control message between processes, like `auth`: UOA changed something
    // in this organisation, so held UOA decisions here are dropped now rather
    // than reused until their deadline (up to thirty minutes).
    if (notification.kind === 'uoa') {
      applyUoaRealtimeInvalidation(notification.uoa?.organizationId)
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

      if (!await canReadUserMessage(connection, notification.scopes, notification.message)
        || !await sessions.admits(connection) || !userSseConnections.has(connection)) continue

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
        connection.pending.push({ ...replayEvent, scopes: notification.scopes })
        continue
      }

      connection.response.write(formatUserSseEvent(replayEvent))
      connection.lastEventId = replayEvent.id
    }

    for (const connection of wsConnections) {
      const directoryScope = notification.scopes[0]
      if (connection.directoryInitializing && directory?.success && notification.scopes.length === 1
        && directoryScope?.kind === 'team' && directoryScope.organizationId === connection.organizationId
        && directoryScope.teamId === connection.teamId && replayEventId !== null && replayEventId > 0n) {
        // Hold reference-only changes until subscription authority and the baseline are ready.
        connection.directoryPending?.push({ eventId: replayEventId, message: notification.message })
        continue
      }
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
        connectionScopes: connection.scopes,
        notificationScopes: notification.scopes,
        message: notification.message,
        canAccessAgent: gates.agent,
        canAccessChannel: gates.channel,
        canAccessDashboard: gates.dashboard,
        canAccessOrganization: gates.organization,
        canAccessTeam: (organizationId, teamId) => gates.team(`${organizationId}:${teamId}`),
      })

      if (!shouldDeliver) continue
      if (!await canDeliverExecutorSessionEvent(notification.message, connection, input.entitlements,
        notification.scopes.some(scope => scope?.kind === 'executor_session'))) continue
      if (executorId && !(await input.entitlements?.canAccessExecutorEvent?.({
          executorId,
          organizationId: connection.organizationId, teamId: connection.teamId, userId: connection.userId,
          uoaIdentity: connection.uoaIdentity,
        }))) continue

      if (directory?.success && notification.scopes.length === 1 && notification.scopes[0]?.kind === 'team'
        && replayEventId !== null && replayEventId > 0n) {
        if (connection.directoryRecovering) {
          connection.directoryPending?.push({ eventId: replayEventId, message: notification.message })
          continue
        }
        if (replayEventId > (connection.directoryEventId ?? 0n)) connection.directoryEventId = replayEventId
      }
      connection.send(notification.message)
    }
  }

  return {
    sessions,
    threadConnectionStillEntitled,
    canReadUserReplay,
    resetConnectionGates: (connection: object) => connectionGates.delete(connection),
    deliverNotification,
    documentConnections: documentLane.documentConnections,
    subscribeDocumentEvents: documentLane.subscribeDocumentEvents,
    threadSseConnections,
    userSseConnections,
    wsConnections,
  }
}
