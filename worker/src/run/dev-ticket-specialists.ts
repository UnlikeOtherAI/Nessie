import type { AgentDelegation, Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, HumanAuthorizationOriginSchema, type AuthorizedActionContext, type HumanAuthorizationOrigin } from '@nessie/schemas'
import { assertAgentSpecialistInvocation, canActorEditProjectBoards } from '@nessie/team-admin'
import { consumeActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { createDelegation, revalidateCompletedDelegationResult } from './delegation/dispatch.js'
import { assertDelegationLineageReadable, DelegationReadDenied, delegationLineage, prepareDelegationViewer } from './delegation/records.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { type CoordinationDb, type CoordinationRow, type SpecialistRole, type validateCoordinator } from './dev-ticket-coordination.js'

type Work = Awaited<ReturnType<typeof validateCoordinator>>
const roleBrief: Record<SpecialistRole, string> = {
  researcher: 'Check the uncertain claims. Return dated sources, findings and gaps for the CTO.',
  architect: 'Return planning questions about reuse, new patterns, complexity and what to remove. The developer investigates and the CTO decides.',
  tester: 'Return observable acceptance cases and the evidence needed for each. Work from the exact ticket criteria.',
  design: 'Return only one self-contained HTML mockup, from <!doctype html> through </html>. Use inline assets. Do not write source.',
}

export async function mayReviewTicketDecision(db: CoordinationDb, actor: AuthorizedActionContext,
  projectId: string, projectDecision: boolean) {
  if (projectDecision) return canActorEditProjectBoards(db, actor, projectId)
  const { teamId, organizationId } = actor.tenant
  if (!teamId) return false
  if (actor.actionContext.uoaIdentity) {
    const current = await consumeActorHumanAuthority(db, actor)
    return current.status === 'allowed' && current.entitlements.kind === 'uoa' && current.entitlements.teamIds.includes(teamId)
  }
  return !!await db.teamMember.count({ where: { teamId, userId: actor.actor.actorId, user: {
    uoaSub: null, organizationMembers: { some: { organizationId, deactivatedAt: null } },
  } } })
}

export async function ticketDecisionActor(prisma: PrismaClient, session: CoordinationRow, work: Work,
  userId: string, humanAuthorityAdmission?: HumanAuthorityAdmission,
  options: { projectDecision?: boolean; pairedOrigin?: HumanAuthorizationOrigin } = {},
): Promise<AuthorizedActionContext> {
  const captured = HumanAuthorizationOriginSchema.safeParse(work.ownerOrigin).data
  const origin = captured?.userId === userId ? captured : options.pairedOrigin
  if (origin && (origin.teamId !== session.teamId || origin.organizationId !== session.organizationId)) {
    throw new DelegationReadDenied('The original team authority changed.')
  }
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: session.organizationId },
    select: { externalOrgId: true } })
  if (organization.externalOrgId && (origin?.userId !== userId || !origin.uoaIdentity)) {
    throw new DelegationReadDenied('The eligible person has no current authority for this team.')
  }
  const actorContext = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: [] },
    tenant: { organizationId: session.organizationId, teamId: session.teamId, projectId: session.projectId,
      channelId: work.thread.channelId },
    actionContext: { requestId: session.id, teamId: session.teamId, threadId: work.threadId,
      ...(origin?.userId === userId && origin.uoaIdentity ? { uoaIdentity: origin.uoaIdentity } : {}) },
  })
  const authority = await prepareDelegationViewer({ actorContext, humanAuthorityAdmission })
  if (!await mayReviewTicketDecision(prisma, authority, session.projectId, options.projectDecision ?? true)) {
    throw new DelegationReadDenied('The original person is no longer eligible for this decision.')
  }
  return authority
}

export async function requestTicketSpecialist(ctx: BuiltinToolRuntimeContext, session: CoordinationRow, work: Work,
  role: SpecialistRole, agentId: string, evidence: string,
  transact: (fn: (tx: Prisma.TransactionClient) => Promise<AgentDelegation>) => Promise<AgentDelegation>) {
  if (role === 'design' && session.verdict !== 'ui') throw new Error('This ticket has no design assignment.')
  const owner = HumanAuthorizationOriginSchema.safeParse(work.ownerOrigin).data?.userId ?? work.startedByUserId
  if (!owner) throw new DelegationReadDenied('The ticket has no original human authorizer for specialist work.')
  const actorContext = await ticketDecisionActor(ctx.prisma, session, work, owner, ctx.humanAuthorityAdmission)
  const { relationship } = await assertAgentSpecialistInvocation(ctx.prisma, {
    actorContext, coordinatorAgentId: ctx.agentId, specialistAgentId: agentId,
  }, { humanAuthority: ctx.humanAuthorityAdmission })
  return transact(async tx => {
    const record = await createDelegation({
      ...ctx, actorContext, channel: { ...ctx.channel, projectId: session.projectId },
      toolCallId: session.id + '/' + role,
    }, {
      targetAgentId: agentId, relationshipId: relationship.id, kind: 'specialist', dependencies: [],
      brief: roleBrief[role] + '\n\n' + evidence,
    }, tx)
    if (record.targetAgentId !== agentId) throw new Error('This role is already assigned.')
    return record
  })
}

export async function ticketSpecialistResult(db: PrismaClient, item: CoordinationRow, work: Work,
  coordinatorId: string, humanAuthority?: HumanAuthorityAdmission, writerOwner?: string) {
  if (!item.delegationId) throw new DelegationReadDenied('There is no specialist assignment for this turn.')
  const record = await db.agentDelegation.findFirst({ where: {
    id: item.delegationId, organizationId: item.organizationId, coordinatorAgentId: coordinatorId,
    kind: 'specialist', returnThreadId: work.threadId,
    parentRun: { ticketWorkId: item.workId, threadId: work.threadId, agentId: coordinatorId },
  } })
  if (!record || AuthorizedActionContextSchema.parse(record.actorContext).tenant.teamId !== item.teamId) {
    throw new DelegationReadDenied('The specialist assignment is outside this ticket.')
  }
  await revalidateCompletedDelegationResult(db, record, { humanAuthority })
  const lineage = delegationLineage(record, true)
  await assertDelegationLineageReadable(db, record, lineage, { humanAuthority })
  if (writerOwner && writerOwner !== record.requestingUserId && (lineage.privateSources.length
    || lineage.basis.some(scope => scope.scopeType !== 'project' || scope.scopeId !== item.projectId))) {
    throw new DelegationReadDenied('The result cannot be shared with the coding session.')
  }
  if (item.verdict === 'design' && record.status === 'completed') {
    const html = record.resultText?.trim().toLowerCase()
    if (!html?.startsWith('<!doctype html>') || !html.endsWith('</html>')) {
      throw new Error('The design assignment did not return a complete HTML document.')
    }
  }
  return { record, lineage }
}
