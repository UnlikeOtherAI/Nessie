import { buildTeamReadableAgentWhere } from '@nessie/db'
import { prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot,
  TeamMembershipSnapshotError, isAgentAccessibleToActor } from '@nessie/team-admin'
import { parseOrganizationId, parseTeamId } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { HumanAuthorityDeferredError } from '../human-authority.js'

export type PublicationReader = { userId: string; role: string; uoaMembershipVerified: boolean }

/** The canonical public-binding arm proves reach for the whole team without anyone's roster credentials. */
export const publicationTeamCanReadAgent = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma'>,
  input: { organizationId: string; teamId: string; agentId: string },
): Promise<boolean> => (await context.prisma.agent.count({ where: {
  id: input.agentId, ...buildTeamReadableAgentWhere(input),
} })) > 0

/** Every actual destination reader must have canonical reach to an agent source. */
export const publicationAudienceCanReadAgent = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma'>,
  input: { organizationId: string; teamId: string; agentId: string; readers: readonly PublicationReader[] },
): Promise<boolean> => {
  const visible = await Promise.all(input.readers.map(async ({ role, userId, uoaMembershipVerified }) => (
    isAgentAccessibleToActor(context.prisma, {
      actor: { actorType: 'user', actorId: userId, roles: [role] },
      tenant: { organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(input.teamId) },
      actionContext: { requestId: 'publication-audience-read' },
    }, input.agentId, uoaMembershipVerified ? { kind: 'uoa', organizationId: input.organizationId,
      userId, organizationRole: role, teamIds: [input.teamId], teamRoles: {} }
      : { kind: 'local', organizationId: input.organizationId, userId })
  )))
  return !visible.includes(false)
}

/** Read audience facts as the actual author; never sign as a prospective reader. */
export const readPublicationTeamAudience = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma' | 'actorContext' | 'uoaAssuranceResolver'>,
  organizationId: string, teamId: string,
): Promise<PublicationReader[]> => {
  const organization = await context.prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HumanAuthorityDeferredError('denied')
  if (!organization.externalOrgId) {
    const members = await context.prisma.organizationMember.findMany({ where: { organizationId,
      deactivatedAt: null, user: { uoaSub: null, teamMembers: { some: { teamId } } } },
    select: { role: true, userId: true } })
    if (members.some(member => !member.role)) throw new HumanAuthorityDeferredError('denied')
    return members.map(member => ({ userId: member.userId, role: member.role!, uoaMembershipVerified: false }))
  }
  const actor = context.actorContext
  if (actor.tenant.organizationId !== organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== teamId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  try {
    const receipt = await prepareTeamMembershipSnapshot(context.prisma, actor, context.uoaAssuranceResolver)
    return await context.prisma.$transaction(tx => consumeTeamMembershipSnapshot(tx, receipt,
      { organizationId, teamId }))
  } catch (error) {
    throw new HumanAuthorityDeferredError(error instanceof TeamMembershipSnapshotError ? error.status : 'unavailable')
  }
}
