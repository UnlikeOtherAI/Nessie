import { ExecutorStatusChangedSchema, type UoaSessionIdentity, type WsScope } from '@nessie/schemas'
import type { WsEventMessage } from '@nessie/runtime'
import type { CallDeliveryIdentity } from '../services/call-delivery-records.js'
import type { CurrentCallDelivery } from '../services/current-call-delivery.js'
import { isCallDeliveryEvent } from '../services/call-delivery-records.js'
import { createEntitlementGate, type RealtimeDeliveryEntitlements } from './delivery-entitlements.js'
import type { ThreadSseConnection, UserSseConnection, WsConnection } from './notification-delivery.js'

export type WsDeliveryAuthorizationOptions = {
  createCallDelivery?: (identity: CallDeliveryIdentity) => CurrentCallDelivery
  canAccessChannelEvent?: (input: {
    channelId: string; organizationId: string; teamId?: string; userId: string
  }) => Promise<boolean>
  canAccessDashboardEvent?: (input: {
    dashboardId: string; organizationId: string; teamId?: string; userId: string
  }) => Promise<boolean>
  entitlements?: Partial<RealtimeDeliveryEntitlements>
  now?: () => number
}
const toScopeKey = (scope: WsScope): string => JSON.stringify(scope)

/** Cheap routing only. The asynchronous authority decision still runs at drain. */
export const isWsNotificationAddressed = (connectionScopes: WsScope[], scopes: WsScope[]): boolean => {
  if (!Array.isArray(scopes)) return false
  const users = scopes.filter((scope) => scope.kind === 'user')
  if (users.length) return connectionScopes.some((scope) => scope.kind === 'user'
    && users.some((target) => target.userId === scope.userId && target.organizationId === scope.organizationId))
  const keys = new Set(scopes.map(toScopeKey))
  return connectionScopes.some((scope) => keys.has(toScopeKey(scope)))
}

export const shouldDeliverWsNotification = async (
  input: {
    canAccessAgent: (agentId: string) => Promise<boolean>
    canAccessChannel: (channelId: string) => Promise<boolean>
    canAccessDashboard?: (dashboardId: string) => Promise<boolean>
    canAccessOrganization: (organizationId: string) => Promise<boolean>
    canAccessTeam?: (organizationId: string, teamId: string) => Promise<boolean>
    connectionScopes: WsScope[]
    notificationScopes: WsScope[]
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
  if (!isWsNotificationAddressed(input.connectionScopes, notificationScopes)) return false
  const notificationChannelScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'channel' }> => scope.kind === 'channel',
  )
  const notificationUserScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'user' }> => scope.kind === 'user',
  )
  const notificationDashboardScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'dashboard' }> => scope.kind === 'dashboard',
  )
  if (notificationChannelScopes.length > 0) {
    for (const scope of notificationChannelScopes) {
      if (!(await input.canAccessChannel(scope.channelId))) {
        return false
      }
    }
  }

  if (notificationDashboardScopes.length > 0) {
    for (const scope of notificationDashboardScopes) {
      if (!input.canAccessDashboard || !(await input.canAccessDashboard(scope.dashboardId))) {
        return false
      }
    }
  }

  // A recipient narrows addressing, not the resource's selected-team boundary.
  // Preserve user-only/org+user hints, but never let an explicit recipient skip
  // its original channel, dashboard or team authority.
  if (notificationUserScopes.length > 0) {
    for (const scope of notificationScopes) {
      if (scope.kind === 'team' && (!input.canAccessTeam
        || !(await input.canAccessTeam(scope.organizationId, scope.teamId)))) return false
    }
    return true
  }
  if (notificationChannelScopes.length > 0 || notificationDashboardScopes.length > 0) return true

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

export const createWsDeliveryAuthorization = (input: WsDeliveryAuthorizationOptions) => {
  const calls = new WeakMap<object, CurrentCallDelivery>()
  const retired = new WeakSet<object>()
  const callDeliveryFor = (connection: UserSseConnection | WsConnection) => {
    if (retired.has(connection)) return undefined
    let delivery = calls.get(connection)
    if (!delivery && input.createCallDelivery) {
      delivery = input.createCallDelivery(connection)
      calls.set(connection, delivery)
    }
    return delivery
  }
  const disposeConnection = (connection: object) => {
    retired.add(connection)
    calls.get(connection)?.dispose()
    calls.delete(connection)
    connectionGates.delete(connection)
  }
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
    if (retired.has(connection)) return false
    const gates = gatesFor(connection, viewer)
    if (!viewer.teamId || !await gates.team(`${viewer.organizationId}:${viewer.teamId}`) || retired.has(connection)) {
      return false
    }
    if (connection.channelId === null) {
      connection.channelId =
        (await input.entitlements?.resolveThreadChannelId?.(connection.threadId)) ?? null
      if (connection.channelId === null) return false
    }
    if (retired.has(connection)) return false
    return await gates.channel(connection.channelId) && !retired.has(connection)
  }

  const shouldDeliverEvent = async (
    connection: UserSseConnection | WsConnection,
    message: WsEventMessage,
    scopes: WsScope[],
  ): Promise<boolean> => {
    if (retired.has(connection)) return false
    if (!isWsNotificationAddressed(connection.scopes, scopes)) return false
    const presence = message.event === 'executor.status.changed'
      ? ExecutorStatusChangedSchema.safeParse(message.data) : null
    if (presence && !presence.success) return false
    const gates = gatesFor(connection, connection, {
      channel: (channelId) => 'channelIds' in connection ? connection.channelIds.has(channelId)
        : connection.scopes.some((scope) => scope.kind === 'channel' && scope.channelId === channelId),
      dashboard: () => false,
    })
    // Recipient addressing is not fresh selected-team authority. Ordinary
    // session streams keep their original admitted identity for this same
    // canonical check; auth-control delivery has its independent lane.
    if (!connection.teamId || !await gates.team(`${connection.organizationId}:${connection.teamId}`)) return false
    if (retired.has(connection)) return false
    const allowed = await shouldDeliverWsNotification({
      connectionScopes: connection.scopes,
      notificationScopes: scopes,
      canAccessAgent: gates.agent,
      canAccessChannel: gates.channel,
      canAccessDashboard: gates.dashboard,
      canAccessOrganization: gates.organization,
      canAccessTeam: (organizationId, teamId) => gates.team(`${organizationId}:${teamId}`),
    })
    if (!allowed || retired.has(connection)) return false
    // Executor resource custody was checked on every status in the existing
    // live path. Reusing delivery must not widen it to the team gate's 5 s TTL.
    if (presence?.success && !await input.entitlements?.canAccessExecutorEvent?.({
      executorId: presence.data.executorId, organizationId: connection.organizationId,
      teamId: connection.teamId, userId: connection.userId,
    })) return false
    if (retired.has(connection)) return false
    return !isCallDeliveryEvent(message.event) || await callDeliveryFor(connection)?.authorize(message) === true
  }

  return { callDeliveryFor, disposeConnection, shouldDeliverEvent, threadConnectionStillEntitled }
}
