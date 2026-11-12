import { ExecutorSessionChangedSchema, ExecutorStatusChangedSchema, type UoaSessionIdentity, type WsScope } from '@nessie/schemas'
import type { RealtimeReplayEvent } from '@nessie/runtime'
import { createEntitlementGate, type RealtimeDeliveryEntitlements } from './delivery-entitlements.js'
import type { ThreadSseConnection, UserSseConnection, WsConnection } from './connection-types.js'
import { shouldDeliverWsNotification } from './notification-scopes.js'

type Viewer = { organizationId: string; teamId?: string; userId: string; uoaIdentity?: UoaSessionIdentity }
const viewerOf = ({ organizationId, teamId, userId, uoaIdentity }: Viewer): Viewer =>
  ({ organizationId, teamId, userId, uoaIdentity })
export type UserDeliveryEvent = Pick<RealtimeReplayEvent, 'channelId' | 'recipientUserId' | 'teamId' | 'eventType' | 'payload'> & {
  scopes?: WsScope[]
}

/** One connection-owned gate for live events, replay, recovery and pending buffers. */
export const createConnectionAuthorization = (input: {
  canAccessChannelEvent?: (input: Viewer & { channelId: string }) => Promise<boolean>
  canAccessDashboardEvent?: (input: Viewer & { dashboardId: string }) => Promise<boolean>
  entitlements?: Partial<RealtimeDeliveryEntitlements>
  now?: () => number
}) => {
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
    if (!viewer) return false
    if (connection.channelId === null) {
      connection.channelId =
        (await input.entitlements?.resolveThreadChannelId?.(connection.threadId)) ?? null
      if (connection.channelId === null) return false
    }
    return gatesFor(connection, viewer).channel(connection.channelId)
  }

  const userConnectionStillEntitled = async (connection: UserSseConnection | WsConnection): Promise<boolean> => {
    const gates = gatesFor(connection, viewerOf(connection), {
      channel: id => connection.scopes.some(scope => scope.kind === 'channel' && scope.channelId === id),
      dashboard: () => false,
    })
    return await gates.organization(connection.organizationId)
      && (!connection.teamId || await gates.team(connection.organizationId + ':' + connection.teamId))
  }

  const canDeliverUserEvent = async (
    connection: UserSseConnection | WsConnection, event: UserDeliveryEvent,
  ): Promise<boolean> => {
    if (!await userConnectionStillEntitled(connection)) return false
    if (event.teamId && event.teamId !== connection.teamId) return false
    const gates = gatesFor(connection, viewerOf(connection))
    const scopes: WsScope[] = event.scopes ?? [
      ...(event.channelId ? [{ kind: 'channel' as const, channelId: event.channelId }] : []),
      ...(event.recipientUserId ? [{ kind: 'user' as const,
        organizationId: connection.organizationId, userId: event.recipientUserId,
        ...(event.teamId ? { teamId: event.teamId } : {}) }] : []),
      ...(event.teamId ? [{ kind: 'team' as const,
        organizationId: connection.organizationId, teamId: event.teamId }] : []),
    ] as WsScope[]
    // A recipient address must not bypass a conversation audience on the same event.
    if (!Array.isArray(scopes)) return false
    for (const scope of scopes) {
      if (!scope || typeof scope !== 'object') return false
      if (scope.kind === 'channel' && !await gates.channel(scope.channelId)) return false
      if (scope.kind === 'dashboard' && !await gates.dashboard(scope.dashboardId)) return false
    }
    if (!await shouldDeliverWsNotification({ connectionScopes: connection.scopes, notificationScopes: scopes,
      canAccessAgent: gates.agent, canAccessChannel: gates.channel, canAccessDashboard: gates.dashboard,
      canAccessOrganization: gates.organization,
      canAccessTeam: (organizationId, teamId) => gates.team(organizationId + ':' + teamId),
    })) return false
    return canDeliverResourceEvent(viewerOf(connection), event)
  }

  const canDeliverResourceEvent = async (
    identity: Viewer, event: Pick<UserDeliveryEvent, 'eventType' | 'payload'>,
  ): Promise<boolean> => {
    if (typeof event.eventType !== 'string') return false
    if (event.eventType === 'executor.status.changed') {
      const payload = event.payload as { data?: unknown } | null
      const presence = ExecutorStatusChangedSchema.safeParse(payload?.data)
      if (!presence.success || !await input.entitlements?.canAccessExecutorEvent?.({
        ...identity, executorId: presence.data.executorId,
      })) return false
    }
    if (event.eventType.startsWith('executor.session.')) {
      // An unknown version of this resource event cannot fall back to address-only delivery.
      if (event.eventType !== 'executor.session.changed') return false
      const payload = event.payload as { data?: unknown } | null
      const session = ExecutorSessionChangedSchema.safeParse(payload?.data)
      if (!session.success || !await input.entitlements?.canAccessCodingSessionEvent?.({
        ...identity, executorId: session.data.executorId, sessionId: session.data.sessionId,
      })) return false
    }
    return true
  }

  return { threadConnectionStillEntitled, userConnectionStillEntitled, canDeliverUserEvent }
}
