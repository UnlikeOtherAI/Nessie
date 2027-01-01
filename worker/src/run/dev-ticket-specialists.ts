import { z } from 'zod'
import { isTicketAudienceLineage } from '@nessie/mcp-manage'
import { isFableModel } from './dev-ticket-model-role.js'
import type { AgentDelegation, Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, HumanAuthorizationOriginSchema, type AuthorizedActionContext, type HumanAuthorizationOrigin } from '@nessie/schemas'
import { assertAgentSpecialistInvocation, mayReviewTicketDecision } from '@nessie/team-admin'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { createDelegation, revalidateCompletedDelegationResult } from './delegation/dispatch.js'
import { assertDelegationLineageReadable, DelegationReadDenied, delegationLineage, prepareDelegationViewer } from './delegation/records.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { stripShareableTicketAgentScopes } from './dev-ticket-audience.js'
import { readTicketSpecialistSources, type CoordinationRow, type SpecialistRole,
  type validateCoordinator } from './dev-ticket-coordination.js'

const briefSources = z.object({ sourceDelegationIds: z.array(z.string().uuid()).optional() })
export const specialistBriefSourceIds = (item: CoordinationRow) =>
  item.lineage === null ? [] : briefSources.parse(item.lineage).sourceDelegationIds ?? []

type Work = Awaited<ReturnType<typeof validateCoordinator>>
const roleBrief: Record<SpecialistRole, string> = {
  researcher: 'Check the uncertain claims. Return dated sources, findings and gaps for the CTO.',
  architect: 'Return planning questions about reuse, new patterns, complexity and what to remove. The developer investigates and the CTO decides.',
  tester: 'Return observable acceptance cases and the evidence needed for each. Work from the exact ticket criteria.',
  design: 'Return only one self-contained HTML mockup, from <!doctype html> through </html>. Use inline assets. Do not write source.',
}

export async function ticketDecisionActor(prisma: PrismaClient, session: CoordinationRow, work: Work,
  userId: string, humanAuthorityAdmission?: HumanAuthorityAdmission,
  options: { projectDecision?: boolean; recipientOrigin?: HumanAuthorizationOrigin } = {},
): Promise<AuthorizedActionContext> {
  const captured = HumanAuthorizationOriginSchema.safeParse(work.ownerOrigin).data
  const origin = captured?.userId === userId ? captured : options.recipientOrigin
  if (origin && (origin.teamId !== session.teamId || origin.organizationId !== session.organizationId)) {
    throw new DelegationReadDenied('The original team authority changed.')
  }
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: session.organizationId },
    select: { externalOrgId: true } })
  if (organization.externalOrgId && (origin?.userId !== userId || !origin.uoaIdentity)) {
    throw new DelegationReadDenied('The eligible person has no current authority for this team.')
  }
  // A saved notice recipient may have renewed their own sign-in. The runtime
  // restricts a replacement to that person, team and token epoch.
  const uoaIdentity = origin?.uoaIdentity && options.recipientOrigin && humanAuthorityAdmission?.personStandIn
    ? await humanAuthorityAdmission.personStandIn({ organizationId: session.organizationId,
      teamId: session.teamId, userId, uoaIdentity: origin.uoaIdentity })
    : origin?.uoaIdentity
  const actorContext = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: [] },
    tenant: { organizationId: session.organizationId, teamId: session.teamId, projectId: session.projectId,
      channelId: work.thread.channelId },
    actionContext: { requestId: session.id, teamId: session.teamId, threadId: work.threadId,
      ...(origin?.userId === userId && uoaIdentity ? { uoaIdentity } : {}) },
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
    if (role === 'design') {
      const target = await tx.agent.findUniqueOrThrow({ where: { id: agentId },
        select: { model: true, provider: true, executionMode: true } })
      if (!target.provider || target.executionMode !== 'inference' || !isFableModel(target.model)) {
        throw new Error('The design specialist must have a pinned Fable model.')
      }
    }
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

async function ownSpecialistResult(db: PrismaClient, item: CoordinationRow, work: Work,
  coordinatorId: string, humanAuthority?: HumanAuthorityAdmission, forWriter = false) {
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
  const rawLineage = delegationLineage(record, true)
  await assertDelegationLineageReadable(db, record, rawLineage, { humanAuthority })
  let lineage = rawLineage
  if (forWriter) {
    const basis = await stripShareableTicketAgentScopes({
      prisma: db, organizationId: item.organizationId, teamId: item.teamId,
      projectId: item.projectId, selfAgentId: record.targetAgentId,
    }, rawLineage.basis)
    lineage = { ...rawLineage, basis }
    if (!isTicketAudienceLineage({ ...lineage, delegationIds: [record.id] }, item.projectId)) {
      throw new DelegationReadDenied('The result cannot be shared with the coding session.')
    }
  }
  if (item.verdict === 'design' && record.status === 'completed') {
    const html = record.resultText?.trim().toLowerCase()
    if (!html?.startsWith('<!doctype html>') || !html.endsWith('</html>')) {
      throw new Error('The design assignment did not return a complete HTML document.')
    }
  }
  return { record, lineage }
}

/** The immutable assignment manifest carries the transitive closure of its cited results. */
export async function ticketSpecialistResult(db: PrismaClient, item: CoordinationRow, work: Work,
  coordinatorId: string, humanAuthority?: HumanAuthorityAdmission, forWriter = false) {
  const result = await ownSpecialistResult(db, item, work, coordinatorId, humanAuthority, forWriter)
  const sourceDelegationIds = specialistBriefSourceIds(item)
  const sources = await readTicketSpecialistSources(db, item, sourceDelegationIds, true)
  for (const source of sources) {
    const upstream = await ownSpecialistResult(db, source, work, coordinatorId, humanAuthority, forWriter)
    if (upstream.record.status !== 'completed') throw new DelegationReadDenied('A specialist brief source is no longer complete.')
    result.lineage.basis.push(...upstream.lineage.basis)
    result.lineage.privateSources.push(...upstream.lineage.privateSources)
  }
  return { ...result, sourceDelegationIds }
}
