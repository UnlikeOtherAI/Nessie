import type { Prisma } from '@prisma/client'
import { agentInTeamWhere, isSelectedTeam, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { isAgentCoreDocumentPage, type KnowledgePageRecord, type KnowledgeSpaceRecord, type SpaceViewer } from '@nessie/knowledge'
import { AgentEditAuthorityError, assertAgentFieldAuthority } from '@nessie/runtime'
import { parseAgentId, parseProjectId, type AuthorizedActionContext, type PolicyDecision } from '@nessie/schemas'
import { readMemberSupervision } from '@nessie/team-admin'
import { checkPolicy } from './policy.js'

// Project membership/binding is the entitlement for creating or provisioning
// project-scoped document resources. A caller's session project is incidental;
// this check uses the viewer assembled for the active organization instead.
export const canViewerReachProject = (viewer: SpaceViewer, projectId: string): boolean =>
  viewer.bypass
  || (
    // A project of another team is never reachable, whatever the membership.
    viewer.team?.projectIds.has(projectId) === true
    && (viewer.agent ? viewer.agent.projectIds.has(projectId) : viewer.projectIds.has(projectId))
  )

/** Publication policy follows the reviewed page and its notebook, including agent-scoped denies. */
export const documentPublicationPolicy = async (
  prisma: Prisma.TransactionClient, actor: AuthorizedActionContext,
  page: Pick<KnowledgePageRecord, 'id' | 'projectId'>, space: Pick<KnowledgeSpaceRecord, 'ownerAgentId' | 'userId'>,
): Promise<PolicyDecision> => {
  const target = { ...actor, tenant: { ...actor.tenant, projectId: parseProjectId(page.projectId) },
    actionContext: { ...actor.actionContext,
      agentId: space.ownerAgentId ? parseAgentId(space.ownerAgentId) : undefined } }
  const decision = await checkPolicy(prisma, target, 'knowledge_page', 'approve')
  if (decision.reasonCode !== 'NO_MATCHING_ALLOW' || actor.actor.actorType !== 'user') return decision
  if (!space.ownerAgentId) {
    if (space.userId && space.userId === actor.actor.actorId) {
      return { allowed: true, policySource: 'personal_document_owner', reasonCode: 'ALLOWED' }
    }
    return decision
  }
  const owner = await prisma.agent.findFirst({
    where: {
      id: space.ownerAgentId, organizationId: actor.tenant.organizationId,
      ...agentInTeamWhere(selectedTeamIdOf(actor.tenant), teamViewerOf(actor)),
      ownerUserId: actor.actor.actorId, parentAgentId: null, systemManaged: false, deletedAt: null,
    },
    select: { id: true },
  })
  if (!owner || await isAgentCoreDocumentPage(prisma, page.id)) return decision
  return { allowed: true, policySource: 'agent_document_owner', reasonCode: 'ALLOWED' }
}

export const AGENT_CORE_HUMAN_EDIT_REQUIRED = {
  code: 'AGENT_CORE_HUMAN_EDIT_REQUIRED', error: 'Only an authorized person may edit active agent instructions',
} as const

export const agentCoreDocumentEditRefusal = async (
  prisma: Prisma.TransactionClient,
  actorContext: AuthorizedActionContext,
  core: NonNullable<Awaited<ReturnType<typeof isAgentCoreDocumentPage>>>,
) => {
  if (actorContext.actor.actorType !== 'user') {
    return { status: 403, ...AGENT_CORE_HUMAN_EDIT_REQUIRED }
  }
  if (isSelectedTeam(actorContext.tenant.teamId) && await readMemberSupervision(prisma, {
    organizationId: actorContext.tenant.organizationId,
    teamId: actorContext.tenant.teamId,
    userId: actorContext.actor.actorId,
  })) {
    return { status: 403, code: 'SUPERVISED_MEMBER', error: "This is for the team's admins. Ask one of them to do it." }
  }
  const agent = await prisma.agent.findFirst({
    where: { id: core.agentId, organizationId: actorContext.tenant.organizationId },
    select: {
      id: true,
      organizationId: true,
      ownerUserId: true,
      systemManaged: true,
      todosEnabled: true,
      visibility: true,
    },
  })
  if (!agent) {
    return { status: 404, code: 'AGENT_NOT_FOUND', error: 'Agent not found' }
  }
  try {
    // The request's own admitted authority, as the agent's other edits use:
    // asked cold, a UOA-bound owner was refused as "access not active".
    await assertAgentFieldAuthority(prisma, {
      sourceActor: actorContext,
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, agent, {})
    return null
  } catch (error) {
    if (error instanceof AgentEditAuthorityError) {
      return { status: 403, code: error.code, error: error.message }
    }
    throw error
  }
}
