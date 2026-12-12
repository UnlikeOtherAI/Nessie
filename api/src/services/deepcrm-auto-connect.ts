import { createMcpSecretResolver } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../routes/types.js'
import { loadVisibleCustomerAuthority } from './comms/customer-authority-access.js'
import { customerViewer, deepCrmConnectionFor, resolveCustomerProvider } from './comms/customer-provider-resolution.js'
import { createCrmProfileProvisioning } from './comms/crm-records/profile-provisioning.js'
import type { resolveCrmAuthorityProvider } from './comms/crm-records/resolution.js'
import { canConfigureTeamCrm, deepCrmSessionPerson } from './deepcrm-readiness.js'
import { loadDeepCrmProjectionState, type DeepCrmProbeFn } from './deepcrm-sync.js'
import { syncDeepCrmTeam } from './deepcrm-activation.js'

export type DeepCrmConnectCalls = {
  resolveProvider?: typeof resolveCustomerProvider
  readTools?: DeepCrmProbeFn
  resolveAuthorityProvider?: typeof resolveCrmAuthorityProvider
}

/**
 * Standard CRM provisioning follows the signed-in team's existing UOA scope.
 * No token, provider selection or onboarding is needed. Administrative writes
 * still require that person's live authority; members never borrow an owner.
 * A failed attempt is retried on the next read, with no partial tool projection.
 * With `profile`, the standard Clients record types are added as well; Clients
 * reads ask for it, the products list does not, so its shell read stays quick.
 */
export const automaticallyConnectDeepCrm = async (
  deps: RouteDeps,
  actor: AuthorizedActionContext,
  requestId: string,
  calls: DeepCrmConnectCalls = {},
  options: { profile?: boolean } = {},
): Promise<void> => {
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!teamId || !deps.deepCrmMcpIdentity || !actor.actionContext.uoaIdentity) return
  const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, teamId)
  if (!authority || authority.provider !== 'deepcrm' || !canConfigureTeamCrm(actor, authority.externalTeamId)
    || !deepCrmSessionPerson(actor, authority)) return
  const scope = { organizationId: actor.tenant.organizationId, teamId }
  const connection = { mcpUrl: deps.config.integrations.deepCrmMcpUrl, identity: deps.deepCrmMcpIdentity }
  const secretResolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  if (!(await loadDeepCrmProjectionState(deps.prisma, scope)).projected) {
    const provider = await (calls.resolveProvider ?? resolveCustomerProvider)({
      authority, viewer: customerViewer(actor, requestId), deepCrm: connection, secretResolver,
    })
    await provider.prepare?.()
    await syncDeepCrmTeam(deps.prisma, { actorContext: actor, teamId, adoptIdentity: true,
      connection, requestId, realtime: deps.realtimeHub, ...(calls.readTools ? { probe: calls.readTools } : {}) })
  }
  if (!options.profile) return
  // New and existing teams alike gain the standard Clients record types (Locations and the rest).
  await createCrmProfileProvisioning({
    prisma: deps.prisma, secretResolver, deepCrm: deepCrmConnectionFor(deps),
    encryptionKeyRing: deps.encryptionKeyRing,
    ...(calls.resolveAuthorityProvider ? { resolveAuthorityProvider: calls.resolveAuthorityProvider } : {}),
  }).ensure(actor, authority).catch(() => undefined) // Retried on the next administrator read.
}
