import type { PrismaClient, Prisma } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'
import { uoaRoleHoldsCapability } from './uoa-role-capabilities.js'
import { NESSIE_UOA_ROLE_GRANTS, NESSIE_ORGANIZATION_MANAGE_CAPABILITY } from './organization-administration-authority.js'

/** Standing role recheck uses existing stored-subject admission, never local membership for a bound org. */
export const smsAgentGrantAuthorized = async (client: PrismaClient | Prisma.TransactionClient, input: {
  endpointId: string; grantedByUserId: string; organizationId: string
}, resolveEntitlements: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision) => {
  const endpoint = await client.commsEndpoint.findFirst({ where: {
    id: input.endpointId, organizationId: input.organizationId, provider: 'sms',
  }, select: { teamId: true } })
  if (!endpoint) return false
  const grant = await client.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
    endpointId: input.endpointId, userId: input.grantedByUserId,
  } }, select: { role: true } })
  if (grant?.role !== 'manager') return false
  const decision = await resolveEntitlements(client, { organizationId: input.organizationId,
    userId: input.grantedByUserId, allowStoredIdentity: true })
  if (decision.status !== 'allowed') return false
  const live = decision.entitlements
  if (live.kind === 'uoa') {
    const team = await client.team.findUnique({ where: { id: endpoint.teamId }, select: { externalTeamId: true } })
    return live.teamIds.includes(endpoint.teamId)
    && (uoaRoleHoldsCapability(NESSIE_UOA_ROLE_GRANTS, 'org', live.organizationRole,
      NESSIE_ORGANIZATION_MANAGE_CAPABILITY) || uoaRoleHoldsCapability(NESSIE_UOA_ROLE_GRANTS, 'team',
      team?.externalTeamId ? live.teamRoles[team.externalTeamId] : undefined, 'teams.manage'))
  }
  const [member, organization] = await Promise.all([
    client.teamMember.findFirst({ where: { teamId: endpoint.teamId, userId: input.grantedByUserId },
      select: { role: true } }),
    client.organizationMember.findFirst({ where: { organizationId: input.organizationId,
      userId: input.grantedByUserId, deactivatedAt: null }, select: { role: true } }),
  ])
  return member !== null && (isAdminRole(member.role) || isAdminRole(organization?.role))
}
