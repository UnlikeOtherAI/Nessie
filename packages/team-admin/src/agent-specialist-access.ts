import type { Agent, Prisma, PrismaClient } from '@prisma/client'
import { agentInSelectedTeamWhere, buildAgentVisibilityWhere, buildVisibleAgentWhere } from '@nessie/db'
import { resolveAgentEditAuthority, resolveLiveEntitlements, liveEntitlementsMatchReader, type LiveEntitlements } from '@nessie/runtime'
import { AuthorizedActionContextSchema, isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'

export class AgentSpecialistError extends Error {
  constructor(public readonly code: string, message: string, public readonly statusCode = 403) {
    super(message)
    this.name = 'AgentSpecialistError'
  }
}

export const resolveSpecialistViewer = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  context: AuthorizedActionContext, liveEntitlements?: LiveEntitlements,
) => {
  if (context.actor.actorType !== 'user') {
    throw new AgentSpecialistError('SPECIALIST_HUMAN_REQUIRED', 'A specialist team requires an authorized person.')
  }
  const actor = {
    organizationId: context.tenant.organizationId,
    userId: context.actor.actorId,
    ...(context.actionContext.uoaIdentity ? { uoaIdentity: context.actionContext.uoaIdentity } : {}),
  }
  const entitlements = liveEntitlements
    ? liveEntitlementsMatchReader(liveEntitlements, actor.organizationId, actor.userId, context.tenant.teamId)
      ? liveEntitlements : { kind: 'denied' as const }
    : await resolveLiveEntitlements(prisma, actor)
  if (entitlements.kind === 'denied') {
    throw new AgentSpecialistError('SPECIALIST_ACCESS_DENIED', 'Your organization access could not be verified.')
  }
  const membership = entitlements.kind === 'local' ? await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: actor.organizationId, userId: actor.userId } },
    select: { deactivatedAt: true, role: true },
  }) : null
  if (entitlements.kind === 'local' && (!membership || membership.deactivatedAt)) {
    throw new AgentSpecialistError('SPECIALIST_ACCESS_DENIED', 'Your organization membership is inactive.')
  }
  const role = entitlements.kind === 'uoa' ? entitlements.organizationRole : membership!.role
  // Inside the selected team only, for an admin too (docs/standards/team-model.md).
  const teamId = context.tenant.teamId ?? null
  const scope = { ...actor, teamId, uoaMembershipVerified: entitlements.kind === 'uoa' }
  const where: Prisma.AgentWhereInput = {
    organizationId: actor.organizationId, deletedAt: null, systemManaged: false, parentAgentId: null,
    AND: isAdminRole(role)
      ? [agentInSelectedTeamWhere(teamId), buildAgentVisibilityWhere(scope)]
      : [buildVisibleAgentWhere(scope)],
  }
  return {
    actor, entitlements, teamId, where, isOrganizationAdmin: isAdminRole(role),
    canEdit: async (agent: Agent) => (await resolveAgentEditAuthority(prisma, actor, agent, entitlements)).canEdit,
  }
}

export const requireSpecialistAgent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: Awaited<ReturnType<typeof resolveSpecialistViewer>>,
  agentId: string,
) => {
  const agent = await prisma.agent.findFirst({ where: { AND: [viewer.where], id: agentId } })
  if (!agent) throw new AgentSpecialistError('AGENT_NOT_FOUND', 'Agent not found.', 404)
  return agent
}

/** Rechecked for dispatch and result delivery; a saved edge is no tool grant. */
export const assertAgentSpecialistInvocation = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; coordinatorAgentId: string; specialistAgentId: string },
) => {
  const viewer = await resolveSpecialistViewer(prisma, input.actorContext)
  await requireSpecialistAgent(prisma, viewer, input.coordinatorAgentId)
  const target = await requireSpecialistAgent(prisma, viewer, input.specialistAgentId)
  const relationship = await prisma.agentSpecialist.findFirst({
    where: {
      organizationId: viewer.actor.organizationId,
      coordinatorAgentId: input.coordinatorAgentId,
      specialistAgentId: input.specialistAgentId,
      enabled: true,
    },
  })
  if (!relationship) {
    throw new AgentSpecialistError('SPECIALIST_UNAVAILABLE', 'This specialist relationship is no longer enabled.')
  }
  const authorizer = AuthorizedActionContextSchema.safeParse(relationship.enlistmentActorContext)
  if (!authorizer.success || authorizer.data.actor.actorType !== 'user'
    || authorizer.data.actor.actorId !== relationship.createdByUserId
    || authorizer.data.tenant.organizationId !== viewer.actor.organizationId
    || relationship.targetOwnerUserId !== target.ownerUserId) {
    throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_REVOKED', 'The specialist must be enlisted again by an authorized editor.')
  }
  const enlistingViewer = await resolveSpecialistViewer(prisma, authorizer.data)
  if (!await enlistingViewer.canEdit(target)) {
    throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_REVOKED', 'The specialist’s enlistment is no longer authorized.')
  }
  if (target.status === 'offline') {
    throw new AgentSpecialistError('SPECIALIST_OFFLINE', 'This specialist is offline. Choose another specialist or try later.', 409)
  }
  return { relationship, target }
}
