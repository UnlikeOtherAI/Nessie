import { parseLastRealtimeEventId, type RealtimeNotificationPayload, type RealtimeReplayEvent } from '@nessie/runtime'
import { ExecutorStatusChangedSchema, WsScopeSchema, type WsScope } from '@nessie/schemas'
import { requireAdmittedTeamScope } from '@nessie/db'
import { createEntitlementGate, type RealtimeDeliveryEntitlements } from './delivery-entitlements.js'
import { createDocumentLane } from './document-lane.js'
import {
  connectionMatchesCurrentScope, formatLiveUserSseEvent, formatUserSseEvent,
  retireRealtimeConnection, writeThreadSseEvent,
  type ConnectionTeamBinding, type ThreadSseConnection, type UserSseConnection, type WsConnection,
} from './connection-state.js'
import { createWatermarkDuplicateWarning, type RealtimeFanOutLogger } from './watermark.js'

export * from './connection-state.js'
export type { DocumentSseConnection } from './document-lane.js'

export const shouldDeliverWsNotification = async (input: {
  canAccessAgent: (id: string) => Promise<boolean>; canAccessChannel: (id: string) => Promise<boolean>
  canAccessDashboard?: (id: string) => Promise<boolean>; canAccessOrganization: (id: string) => Promise<boolean>
  connectionScopes: WsScope[]; notificationScopes: WsScope[]
}): Promise<boolean> => {
  const parsed = WsScopeSchema.array().safeParse(input.notificationScopes)
  if (!parsed.success || !parsed.data.length) return false
  const scopes = parsed.data
  const users = scopes.filter((s) => s.kind === 'user')
  const keys = new Set(scopes.map((s) => JSON.stringify(s)))
  if (users.length ? !input.connectionScopes.some((s) => s.kind === 'user' && users.some(
    (u) => u.userId === s.userId && u.organizationId === s.organizationId,
  )) : !input.connectionScopes.some((s) => keys.has(JSON.stringify(s)))) return false
  for (const scope of scopes) {
    if (scope.kind === 'channel' && !await input.canAccessChannel(scope.channelId)) return false
    if (scope.kind === 'dashboard' && !await input.canAccessDashboard?.(scope.dashboardId)) return false
    if (scope.kind === 'agent' && !await input.canAccessAgent(scope.agentId)) return false
    if ((scope.kind === 'organization' || scope.kind === 'executor_inventory')
      && !await input.canAccessOrganization(scope.organizationId)) return false
  }
  return true
}

export const createWsNotificationDelivery = (input: {
  canAccessChannelEvent?: (identity: { channelId: string; organizationId: string; userId: string }) => Promise<boolean>
  canAccessDashboardEvent?: (identity: {
    dashboardId: string; organizationId: string; userId: string
  }) => Promise<boolean>
  entitlements?: Partial<RealtimeDeliveryEntitlements>; logger?: RealtimeFanOutLogger; now?: () => number
  onSessionRevoked?: (id: string) => void
}) => {
  const warnDuplicate = createWatermarkDuplicateWarning(input.logger)
  const threadSseConnections = new Set<ThreadSseConnection>()
  const userSseConnections = new Set<UserSseConnection>()
  const wsConnections = new Set<WsConnection>()
  const documentLane = createDocumentLane({
    canAccessKnowledgePage: input.entitlements?.canAccessKnowledgePage, now: input.now,
  })
  type Gates = {
    agent: (id: string) => Promise<boolean>; channel: (id: string) => Promise<boolean>
    dashboard: (id: string) => Promise<boolean>; organization: (id: string) => Promise<boolean>
  }
  const gatesByConnection = new WeakMap<ConnectionTeamBinding, Gates>()
  const gatesFor = (connection: ConnectionTeamBinding): Gates => {
    const cached = gatesByConnection.get(connection)
    if (cached) return cached
    const identity = { organizationId: connection.teamScope.organizationId, userId: connection.teamScope.principalId }
    const gates = {
      agent: createEntitlementGate(async (agentId) =>
        await input.entitlements?.canAccessAgentEvent?.({ ...identity, agentId }) ?? false, { now: input.now }),
      channel: createEntitlementGate(async (channelId) =>
        await input.canAccessChannelEvent?.({ ...identity, channelId }) ?? false, { now: input.now }),
      dashboard: createEntitlementGate(async (dashboardId) =>
        await input.canAccessDashboardEvent?.({ ...identity, dashboardId }) ?? false, { now: input.now }),
      organization: createEntitlementGate(async (organizationId) => organizationId === identity.organizationId
        && (await input.entitlements?.canAccessOrganizationEvent?.(identity) ?? false), { now: input.now }),
    }
    gatesByConnection.set(connection, gates)
    return gates
  }
  const matches = (
    connection: ConnectionTeamBinding, event: RealtimeNotificationPayload, target?: ConnectionTeamBinding,
  ) =>
    (!target || target === connection) && connection.teamScope.organizationId === event.organizationId
    && connection.teamScope.teamId === event.teamId && connectionMatchesCurrentScope(connection)

  const canReplayThread = async (connection: ThreadSseConnection): Promise<boolean> => {
    if (!connectionMatchesCurrentScope(connection) || !connection.viewer) return false
    if (!connection.channelId) connection.channelId =
      await input.entitlements?.resolveThreadChannelId?.(connection.threadId) ?? null
    return connection.channelId !== null && await gatesFor(connection).channel(connection.channelId)
  }
  const canReplayUserEvent = async (connection: UserSseConnection, event: RealtimeReplayEvent): Promise<boolean> => {
    if (!connectionMatchesCurrentScope(connection) || event.organizationId !== connection.teamScope.organizationId
      || event.teamId !== connection.teamScope.teamId) return false
    const gates = gatesFor(connection)
    if (!await shouldDeliverWsNotification({
      connectionScopes: connection.scopes, notificationScopes: event.scopes,
      canAccessAgent: gates.agent, canAccessChannel: gates.channel,
      canAccessDashboard: gates.dashboard, canAccessOrganization: gates.organization })) return false
    if (event.eventType === 'executor.status.changed') {
      const payload = event.payload as { data?: unknown }
      const presence = ExecutorStatusChangedSchema.safeParse(payload?.data)
      if (!presence.success || !await input.entitlements?.canAccessExecutorEvent?.({
        executorId: presence.data.executorId, organizationId: connection.teamScope.organizationId,
        userId: connection.teamScope.principalId,
      })) return false
    }
    return connectionMatchesCurrentScope(connection)
  }

  const deliverNotification = async (
    event: RealtimeNotificationPayload, target?: ConnectionTeamBinding,
  ): Promise<void> => {
    requireAdmittedTeamScope()
    if (event.kind === 'document') { await documentLane.deliverDocumentNotification(event, target); return }
    if (event.kind === 'sse') {
      for (const connection of threadSseConnections) {
        if (!matches(connection, event, target) || connection.threadId !== event.threadId
          || !connection.viewer) continue
        if (!await canReplayThread(connection)) continue
        if (!event.ephemeral && connection.lastSequence >= event.sequence) {
          warnDuplicate({ lane: 'thread', lastSequence: connection.lastSequence,
            sequence: event.sequence, threadId: connection.threadId }); continue
        }
        if (connection.hydrating) {
          if (!event.ephemeral) {
            if (connection.pending.length >= 5000) {
              retireRealtimeConnection(connection, 'replay_gap'); threadSseConnections.delete(connection)
            } else connection.pending.push(event)
          }
          continue
        }
        writeThreadSseEvent(connection, event)
        if (!event.ephemeral) connection.lastSequence = event.sequence
      }
      return
    }
    const presence = event.message.event === 'executor.status.changed'
      ? ExecutorStatusChangedSchema.safeParse(event.message.data) : null
    if (presence && !presence.success) return
    const executorId = presence?.success ? presence.data.executorId : null
    const eventId = !event.ephemeral ? parseLastRealtimeEventId(event.eventId) : 0n
    const replay: RealtimeReplayEvent | null = eventId > 0n ? {
      id: eventId, organizationId: event.organizationId, teamId: event.teamId, channelId: null,
      createdAt: new Date(event.message.ts), eventType: event.message.event, payload: event.message,
      recipientUserId: null, scopes: event.scopes,
    } : null
    for (const connection of [...userSseConnections, ...wsConnections]) {
      if (!matches(connection, event, target)) continue
      const gates = gatesFor(connection)
      if (!await shouldDeliverWsNotification({ connectionScopes: connection.scopes, notificationScopes: event.scopes,
        canAccessAgent: gates.agent, canAccessChannel: gates.channel,
        canAccessDashboard: gates.dashboard, canAccessOrganization: gates.organization })) continue
      if (executorId && !await input.entitlements?.canAccessExecutorEvent?.({ executorId,
        organizationId: connection.teamScope.organizationId, userId: connection.teamScope.principalId })) continue
      if (!connectionMatchesCurrentScope(connection)) continue
      if ('send' in connection) { connection.send(event.message); continue }
      if (replay && connection.lastEventId >= replay.id) {
        warnDuplicate({ eventId: replay.id.toString(), lane: 'user',
          lastEventId: connection.lastEventId.toString(), userId: connection.userId }); continue
      }
      if (connection.hydrating) {
        if (replay) {
          if (connection.pending.length >= 5000) {
            retireRealtimeConnection(connection, 'replay_gap'); userSseConnections.delete(connection)
          } else connection.pending.push(replay)
        }
      } else if (replay) {
        connection.response.write(formatUserSseEvent(replay)); connection.lastEventId = replay.id
      } else connection.response.write(formatLiveUserSseEvent(event.message))
    }
  }
  return { deliverNotification, canReplayThread, canReplayUserEvent,
    documentConnections: documentLane.documentConnections,
    threadSseConnections, userSseConnections, wsConnections }
}
