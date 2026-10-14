import type { WsScope } from '@nessie/schemas'

const toScopeKey = (scope: WsScope): string => JSON.stringify(scope)

export const shouldDeliverWsNotification = async (
  input: {
    canAccessAgent: (agentId: string) => Promise<boolean>
    canAccessChannel: (channelId: string) => Promise<boolean>
    canAccessDashboard?: (dashboardId: string) => Promise<boolean>
    canAccessOrganization: (organizationId: string) => Promise<boolean>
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
    for (const scope of notificationUserScopes) {
      if (!(await input.canAccessOrganization(scope.organizationId))) return false
    }
    return input.connectionScopes.some((scope) =>
      scope.kind === 'user' && notificationUserScopes.some((target) =>
        target.userId === scope.userId && target.organizationId === scope.organizationId,
      ),
    )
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
  // A team scope is inside an organisation, so it asks the same question.
  for (const scope of notificationScopes) {
    if ((scope.kind === 'organization' || scope.kind === 'executor_inventory' || scope.kind === 'team')
      && !(await input.canAccessOrganization(scope.organizationId))) {
      return false
    }
    if (scope.kind === 'agent' && !(await input.canAccessAgent(scope.agentId))) {
      return false
    }
  }

  return true
}

