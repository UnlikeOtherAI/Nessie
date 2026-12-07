import type { WsScope } from '@nessie/schemas'

// PostgreSQL jsonb may reorder object keys. Scope identity is structural.
const toScopeKey = (scope: WsScope): string | null => {
  switch (scope.kind) {
    case 'organization': case 'executor_inventory': return JSON.stringify([scope.kind, scope.organizationId])
    case 'team': return JSON.stringify([scope.kind, scope.organizationId, scope.teamId])
    case 'user': return JSON.stringify([scope.kind, scope.organizationId, scope.userId, scope.teamId ?? null])
    case 'agent': return JSON.stringify([scope.kind, scope.agentId])
    case 'channel': return JSON.stringify([scope.kind, scope.channelId])
    case 'dashboard': return JSON.stringify([scope.kind, scope.dashboardId])
    default: return null
  }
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
    message?: { event: string; data: unknown }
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
    ? input.notificationScopes.filter(scope => scope !== null && typeof scope === 'object')
    : []
  // Appearance preferences live on User. Their invalidation contains no team data and follows
  // the authenticated person's private subscription across organisations and devices.
  if (input.message?.event === 'appearance.updated' && input.message.data
    && typeof input.message.data === 'object' && 'source' in input.message.data
    && input.message.data.source === 'preferences') {
    const [recipient] = notificationScopes
    return Object.keys(input.message.data).length === 1 && notificationScopes.length === 1
      && recipient?.kind === 'user' && !recipient.teamId
      && input.connectionScopes.some(scope => scope.kind === 'user' && scope.userId === recipient.userId)
  }
  const notificationChannelScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'channel' }> => scope.kind === 'channel',
  )
  const notificationUserScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'user' | 'executor_session' }> =>
      scope.kind === 'user' || scope.kind === 'executor_session',
  )
  const notificationDashboardScopes = notificationScopes.filter(
    (scope): scope is Extract<WsScope, { kind: 'dashboard' }> => scope.kind === 'dashboard',
  )
  if (notificationUserScopes.length > 0) {
    for (const target of notificationUserScopes) {
      const owns = input.connectionScopes.some((scope) => scope.kind === 'user'
        && target.userId === scope.userId && target.organizationId === scope.organizationId)
      if (!owns) continue
      if (!target.teamId) {
        if (await input.canAccessOrganization(target.organizationId)) return true
        continue
      }
      const selected = input.connectionScopes.some((scope) => scope.kind === 'team'
        && scope.organizationId === target.organizationId && scope.teamId === target.teamId)
      if (selected && input.canAccessTeam
        && await input.canAccessTeam(target.organizationId, target.teamId)) return true
    }
    return false
  }
  const notificationScopeKeys = new Set(notificationScopes.map(toScopeKey).filter(key => key !== null))
  const matchesScope = (scope: WsScope) => {
    const key = toScopeKey(scope)
    return key !== null && notificationScopeKeys.has(key)
  }

  if (notificationChannelScopes.length > 0) {
    if (!input.connectionScopes.some(matchesScope)) {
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
    if (!input.connectionScopes.some(matchesScope)) {
      return false
    }
    for (const scope of notificationDashboardScopes) {
      if (!input.canAccessDashboard || !(await input.canAccessDashboard(scope.dashboardId))) {
        return false
      }
    }
    return true
  }

  if (!input.connectionScopes.some(matchesScope)) {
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

