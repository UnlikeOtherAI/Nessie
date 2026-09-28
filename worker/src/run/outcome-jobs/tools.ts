import { Prisma } from '@prisma/client'
import { z } from 'zod'
import {
  AgentCardDiagramSchema, AgentCardSpecSchema, OutcomeJobSetupProposalSchema,
} from '@nessie/schemas'
import {
  AGENT_DESIGNER_BLUEPRINT, DELIVERY_MANAGER_BLUEPRINT,
  addOutcomeJobArtifact, finishOutcomeJob,
  assertOutcomeJobDesignInvocation, assertOutcomeJobLeadInvocation,
  approveOutcomeJobSetup, createOutcomeJob, ensureGlobalAgentBootstrap,
  inspectDesignerWorkSystems, listAgentsForUser, listOutcomeJobProfileOptions,
  proposeOutcomeJobSetup, recordOutcomeJobAccessBlock, requireOutcomeJob, saveOutcomeJobTeam,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import { createDelegation } from '../delegation/dispatch.js'
import { delegationViewerActor } from '../delegation/records.js'
import { postAgentCard } from '../pa-tools/agent-card-post.js'
import { resolveActingMember } from '../pa-tools/access.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'
import { readableOutcomeJob } from './open.js'

const Start = z.object({
  title: z.string().trim().min(1).max(160),
  outcome: z.string().trim().min(1).max(4000),
  lead: z.enum(['current', 'delivery_manager']).default('current'),
}).strict()
const Design = z.object({ jobId: z.string().uuid(), brief: z.string().trim().min(1).max(8000) }).strict()
const Discover = z.object({ jobId: z.string().uuid(), projectId: z.string().uuid().optional() }).strict()
const Propose = OutcomeJobSetupProposalSchema.extend({ jobId: z.string().uuid() })
const Approve = z.object({ jobId: z.string().uuid(), revisionId: z.string().uuid() }).strict()
const Artifact = z.object({
  jobId: z.string().uuid(), kind: z.enum(['document', 'attachment', 'task', 'external']),
  resourceId: z.string().trim().min(1), summary: z.string().trim().max(1000).optional(),
}).strict()
const Finish = z.object({ jobId: z.string().uuid() }).strict()
const SaveTeam = z.object({ jobId: z.string().uuid().optional() }).strict()
const AccessBlock = z.object({
  jobId: z.string().uuid(), operationKey: z.string().trim().min(1).max(200),
  operation: z.string().trim().min(1).max(4000),
  resourceKind: z.enum(['connector_tool', 'executor', 'browser']),
  resourceId: z.string().uuid(), toolId: z.string().uuid().optional(),
  grantOperationKey: z.string().trim().min(1).optional(),
  completedEffects: z.array(z.string().trim().min(1)).max(50).optional(),
}).strict()
const CARD_ALREADY_BOUND = 'Outcome job setup card already bound'

const assertCurrentJob = async (context: BuiltinToolRuntimeContext, jobId: string): Promise<void> => {
  const run = await context.prisma.run.findUniqueOrThrow({
    where: { id: context.run.id }, select: { outcomeJobId: true },
  })
  if (run.outcomeJobId !== jobId) throw new Error('This tool can act only on the current outcome job.')
}

const proposalLines = (proposal: z.infer<typeof OutcomeJobSetupProposalSchema>): string[] => [
  `Audience: ${proposal.scope.audience.kind}${proposal.scope.audience.kind === 'project'
    ? ` (${proposal.scope.audience.projectId})` : ''}`,
  `Destination: ${proposal.scope.destination
    ? `${proposal.scope.destination.kind} ${proposal.scope.destination.ref}` : 'this conversation'}`,
  `Deliverables: ${proposal.deliverables.join('; ') || 'none specified'}`,
  `Resources: ${proposal.scope.resourceRefs.join('; ') || 'none specified'}`,
  `Permitted actions: ${proposal.scope.allowedActions.join('; ') || 'none specified'}`,
  `Budget: ${proposal.budget.maxCostCents === undefined ? '' : `$${(proposal.budget.maxCostCents / 100).toFixed(2)} USD; `}`
    + `${proposal.budget.maxTokens === undefined ? '' : `${proposal.budget.maxTokens} tokens; `}`
    + `${proposal.budget.maxToolCalls === undefined ? '' : `${proposal.budget.maxToolCalls} tool calls`}`,
  `Cost estimate: ${proposal.estimate
    ? `${proposal.estimate.amountCents / 100} ${proposal.estimate.currency} per ${proposal.estimate.unit}; `
      + `${proposal.estimate.source}, as of ${proposal.estimate.asOf}` : 'unavailable; budget still applies'}`,
  ...proposal.proposedAgents.map((agent) => `New agent ${agent.key}: ${agent.name}; role ${agent.role}; `
    + `profile ${agent.routingProfileId ?? 'installation default'}; tools ${agent.toolIds.join(', ') || 'none'}; `
    + `instructions: ${agent.instructions}`),
  ...proposal.members.map((member) => `Assignment: ${member.coordinatorAgentId ?? member.proposedCoordinatorKey}`
    + ` → ${member.specialistAgentId ?? member.proposedAgentKey}; ${member.purpose}; ${member.lifetime}; `
    + `profile ${member.routingProfileId ?? 'agent default'}`),
]

const proposalDiagram = (
  proposal: z.infer<typeof OutcomeJobSetupProposalSchema>,
  names: ReadonlyMap<string, string>, leadAgentId: string,
) => {
  if (proposal.diagram) return AgentCardDiagramSchema.parse(proposal.diagram)
  const nodes = [{ id: 'lead', label: names.get(leadAgentId) ?? 'Job lead', kind: 'agent',
    status: 'ready', detail: 'Accountable for this outcome and final review.' }]
  const idByEndpoint = new Map<string, string>([[leadAgentId, 'lead']])
  for (const agent of proposal.proposedAgents) {
    const id = `proposed_${nodes.length}`
    idByEndpoint.set(agent.key, id)
    nodes.push({ id, label: agent.name, kind: 'agent', status: 'needs_setup',
      detail: `${agent.role}; profile ${agent.routingProfileId ?? 'default'}; tools ${agent.toolIds.join(', ') || 'none'}` })
  }
  for (const member of proposal.members) {
    const agentId = member.specialistAgentId
    if (agentId && !idByEndpoint.has(agentId)) {
      const id = `existing_${nodes.length}`
      idByEndpoint.set(agentId, id)
      nodes.push({ id, label: names.get(agentId) ?? 'Existing specialist', kind: 'agent',
        status: 'unverified', detail: 'Existing agent; live access is checked before assignment.' })
    }
  }
  if (nodes.length > 24) throw new Error('The proposed team is too large for one review diagram.')
  const edges = proposal.members.map((member) => ({
    from: idByEndpoint.get(member.coordinatorAgentId ?? member.proposedCoordinatorKey ?? '') ?? 'lead',
    to: idByEndpoint.get(member.specialistAgentId ?? member.proposedAgentKey ?? '') ?? 'lead',
    kind: 'delegation', label: member.purpose.slice(0, 120), status: 'needs_setup',
    detail: `${member.lifetime} assignment; ${member.purpose.slice(0, 500)}`,
  }))
  return AgentCardDiagramSchema.parse({ type: 'diagram', nodes, edges })
}

const proposalCard = (
  proposal: z.infer<typeof OutcomeJobSetupProposalSchema>, title: string,
  names: ReadonlyMap<string, string>, leadAgentId: string,
) => {
  const text = proposalLines(proposal).join('\n\n')
  const chunks: string[] = []
  for (let at = 0; at < text.length; at += 1900) chunks.push(text.slice(at, at + 1900))
  if (chunks.length > 11) throw new Error('The setup is too long for one review card; shorten its instructions and scope.')
  return AgentCardSpecSchema.parse({
    schemaVersion: 1, title: `Approve setup: ${title}`.slice(0, 120),
    message: 'Review this team, action scope and budget once. Accept starts authorized setup and execution; '
      + 'Edit or decline returns your choice to the lead.',
    blocks: [proposalDiagram(proposal, names, leadAgentId),
      ...chunks.map((markdown) => ({ type: 'text', markdown }))],
    actions: [
      { key: 'accept', label: 'Accept', style: 'primary', submits: true },
      { key: 'edit', label: 'Edit', style: 'secondary', submits: true },
      { key: 'decline', label: 'Decline', style: 'danger', submits: true },
    ],
  })
}

/** A job reference is an opaque pointer; the viewer-scoped API supplies its details. */
const postJobReference = async (context: BuiltinToolRuntimeContext, jobId: string): Promise<void> => {
  const runContext = context.runContext
  if (!runContext) throw new Error('Unable to resolve the originating conversation.')
  const message = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId, content: 'I’m tracking this work here. Open the job for its plan, progress and results.',
    metadata: { outcomeJobId: jobId } as Prisma.InputJsonValue,
    role: 'assistant', threadId: context.run.threadId,
    ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
  })
  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, message.createdAt) : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: message.content, messageId: message.id, role: 'assistant',
    ...(message.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })
}

export const runOutcomeJobStartTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Start.parse(input)
  if (context.run.interactive !== true || context.actorContext.actor.actorType !== 'user') {
    throw new Error('An outcome job starts from a person’s live request.')
  }
  const existing = await context.prisma.run.findUniqueOrThrow({
    where: { id: context.run.id }, select: { outcomeJobId: true,
      outcomeJob: { select: { rootRunId: true, status: true } } },
  })
  if (existing.outcomeJobId && (existing.outcomeJob?.rootRunId === context.run.id
    || !['completed', 'stopped'].includes(existing.outcomeJob?.status ?? ''))) return {
    toolName: 'outcome_job_start', inputSummary: `jobId=${existing.outcomeJobId}`,
    outputPreview: JSON.stringify({ jobId: existing.outcomeJobId, next: 'Continue this job; do not open another.' }),
  }
  const manager = args.lead === 'delivery_manager'
    ? await ensureGlobalAgentBootstrap(context.prisma, {
        blueprint: DELIVERY_MANAGER_BLUEPRINT, organizationId: context.channel.organizationId,
        userId: context.actorContext.actor.actorId,
      }) : null
  const leadAgentId = manager?.agentId ?? context.agentId
  const job = await createOutcomeJob(context.prisma, context.actorContext, {
    rootRunId: context.run.id, originThreadId: context.run.threadId,
    leadAgentId, title: args.title, outcome: args.outcome,
    ...(context.channel.projectId ? { projectId: context.channel.projectId } : {}),
  })
  await context.prisma.run.update({ where: { id: context.run.id }, data: { outcomeJobId: job.id } })
  if (context.runContext) context.runContext.run.outcomeJobId = job.id
  await postJobReference(context, job.id)
  if (manager) {
    await assertOutcomeJobLeadInvocation(context.prisma, {
      actorContext: delegationViewerActor(context.actorContext), outcomeJobId: job.id,
      coordinatorAgentId: context.agentId, managerAgentId: manager.agentId,
    })
    await createDelegation(context, {
      brief: `Outcome job ${job.id}: ${args.outcome}\nOriginal request is in thread ${context.run.threadId}.`,
      dependencies: [], kind: 'lead', relationshipId: null, targetAgentId: manager.agentId,
    })
  }
  return {
    toolName: 'outcome_job_start', inputSummary: `jobId=${job.id}`,
    outputPreview: JSON.stringify({ jobId: job.id, leadAgentId, status: job.status }),
  }
}

export const runOutcomeJobDesignTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Design.parse(input)
  await assertCurrentJob(context, args.jobId)
  const requesterUserId = context.actorContext.actor.actorType === 'user'
    ? context.actorContext.actor.actorId : context.actorContext.actionContext.effectiveUserId
  if (!requesterUserId) throw new Error('This design request has no authorized requester.')
  const designer = await ensureGlobalAgentBootstrap(context.prisma, {
    blueprint: AGENT_DESIGNER_BLUEPRINT, organizationId: context.channel.organizationId,
    userId: requesterUserId,
  })
  await assertOutcomeJobDesignInvocation(context.prisma, {
    actorContext: delegationViewerActor(context.actorContext), outcomeJobId: args.jobId,
    coordinatorAgentId: context.agentId, designerAgentId: designer.agentId,
  })
  const record = await createDelegation(context, {
    brief: args.brief, dependencies: [], kind: 'design', relationshipId: null,
    targetAgentId: designer.agentId,
  })
  return {
    toolName: 'outcome_job_design', inputSummary: `jobId=${args.jobId}`,
    outputPreview: `Design request ${record.id} is ${record.status}. Finish this turn; the Designer’s bounded proposal returns here.`,
  }
}

export const runOutcomeJobDiscoverTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Discover.parse(input)
  await assertCurrentJob(context, args.jobId)
  const member = await resolveActingMember(context)
  await requireOutcomeJob(context.prisma, member.actorContext, args.jobId)
  const sink = requireConsumedSources(context)
  sink.add({ scopeType: 'user', scopeId: member.userId })
  const [systems, agents, profiles] = await Promise.all([
    inspectDesignerWorkSystems(context.prisma, {
      isOrganizationAdmin: member.isOrganizationAdmin,
      organizationId: member.organizationId, userId: member.userId,
      uoaIdentity: member.actorContext.actionContext.uoaIdentity,
    }, args.projectId ? { projectId: args.projectId } : {}),
    listAgentsForUser(context.prisma, member.userId, member.organizationId, member.isOwner),
    listOutcomeJobProfileOptions(context.prisma, member.actorContext, args.jobId),
  ])
  for (const agent of agents) sink.add({ scopeType: 'agent', scopeId: agent.id })
  return {
    toolName: 'outcome_job_discover', inputSummary: `jobId=${args.jobId}`,
    outputPreview: JSON.stringify({ jobId: args.jobId, systems,
      agents: agents.map((agent) => ({ id: agent.id, name: agent.name, role: agent.role,
        provider: agent.provider, model: agent.model })), profiles,
      interpretation: 'Entitled configuration inventory, not proof of live external access. '
        + 'Unavailable or unread capabilities remain unknown. No setup or grant was changed.' }),
  }
}

export const runOutcomeJobProposeTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { jobId, ...proposal } = Propose.parse(input)
  await assertCurrentJob(context, jobId)
  const revision = await proposeOutcomeJobSetup(context.prisma, context.actorContext, jobId, proposal)
  const job = await context.prisma.outcomeJob.findUniqueOrThrow({
    where: { id: jobId }, select: { originThreadId: true },
  })
  if (job.originThreadId !== context.run.threadId) {
    // A background lead returns this prepared revision to the front-door run;
    // its card must be posted there, for the actual requester to review.
    return { toolName: 'outcome_job_propose', inputSummary: `jobId=${jobId}`,
      outputPreview: JSON.stringify({ jobId, revisionId: revision.id, revision: revision.revision,
        next: 'Return this revision to the originating conversation for its setup card.' }),
    }
  }
  return presentOutcomeJobRevision(context, jobId, revision.id, proposal)
}

const presentOutcomeJobRevision = async (
  context: BuiltinToolRuntimeContext, jobId: string, revisionId: string,
  knownProposal?: z.infer<typeof OutcomeJobSetupProposalSchema>,
): Promise<ToolExecutionResult> => {
  const runContext = context.runContext
  if (!runContext) throw new Error('Unable to resolve the original conversation.')
  const readable = await readableOutcomeJob(context, jobId)
  const job = await context.prisma.outcomeJob.findUniqueOrThrow({
    where: { id: jobId }, select: { title: true, requesterUserId: true, originThreadId: true,
      currentSetupRevisionId: true, leadAgentId: true },
  })
  if (job.originThreadId !== context.run.threadId || job.currentSetupRevisionId !== revisionId) {
    throw new Error('This revision is not the current proposal in the originating conversation.')
  }
  const revision = await context.prisma.outcomeJobSetupRevision.findUniqueOrThrow({
    where: { id: revisionId }, select: { approvalCardId: true, outcomeJobId: true, proposal: true,
      revision: true },
  })
  if (revision.outcomeJobId !== jobId) throw new Error('This setup revision belongs to another job.')
  if (revision.approvalCardId) return {
    toolName: 'outcome_job_present', inputSummary: `jobId=${jobId}`,
    outputPreview: JSON.stringify({ jobId, revisionId, cardId: revision.approvalCardId }),
  }
  const proposal = knownProposal ?? OutcomeJobSetupProposalSchema.parse(revision.proposal)
  const member = await resolveActingMember(context)
  const visibleAgents = await listAgentsForUser(context.prisma, member.userId,
    member.organizationId, member.isOwner)
  const ids = [...new Set([job.leadAgentId, ...proposal.members.flatMap((member) => [
    member.coordinatorAgentId, member.specialistAgentId,
  ]).filter((value): value is string => Boolean(value))])]
  const names = new Map<string, string>(visibleAgents.map((agent) => [agent.id, agent.name]))
  if (!names.has(job.leadAgentId) && job.leadAgentId === context.agentId) {
    names.set(job.leadAgentId, 'Job lead')
  }
  if (!names.has(job.leadAgentId)) {
    const lead = await context.prisma.agent.findUnique({
      where: { id: job.leadAgentId }, select: { systemSlug: true },
    })
    if (lead?.systemSlug !== DELIVERY_MANAGER_BLUEPRINT.slug) {
      throw new Error('The job lead is no longer visible to the requester.')
    }
    names.set(job.leadAgentId, DELIVERY_MANAGER_BLUEPRINT.name)
  }
  if (ids.some((id) => !names.has(id))) {
    throw new Error('An existing agent in this proposal is no longer visible to the requester.')
  }
  const sink = requireConsumedSources(context)
  sink.add({ scopeType: 'user', scopeId: member.userId })
  sink.addAll(readable.sourceBasis)
  for (const source of readable.privateSources) sink.addPrivateConversationSource(source)
  for (const id of ids) if (id !== job.leadAgentId) sink.add({ scopeType: 'agent', scopeId: id })
  let card: { cardId: string; messageId: string }
  try {
    card = await postAgentCard(context, runContext, {
      card: proposalCard(proposal, job.title, names, job.leadAgentId), expiresAt: null,
      respondentUserIds: [job.requesterUserId],
      preparedActions: { accept: { tool: 'outcome_job_approve', arguments: {
        jobId, revisionId,
      } } },
      afterCardCreated: async (tx, cardId) => {
        const current = await tx.outcomeJob.updateMany({
          where: { id: jobId, currentSetupRevisionId: revisionId },
          data: { updatedAt: new Date() },
        })
        if (current.count !== 1) {
          throw new Error('This setup revision has been replaced.')
        }
        const claimed = await tx.outcomeJobSetupRevision.updateMany({
          where: { id: revisionId, outcomeJobId: jobId, approvalCardId: null },
          data: { approvalCardId: cardId },
        })
        if (claimed.count !== 1) throw new Error(CARD_ALREADY_BOUND)
      },
    })
  } catch (error) {
    if (!(error instanceof Error) || error.message !== CARD_ALREADY_BOUND) throw error
    const existing = await context.prisma.outcomeJobSetupRevision.findUniqueOrThrow({
      where: { id: revisionId }, select: { approvalCardId: true },
    })
    if (!existing.approvalCardId) throw error
    return { toolName: 'outcome_job_present', inputSummary: `jobId=${jobId}`,
      outputPreview: JSON.stringify({ jobId, revisionId, cardId: existing.approvalCardId }),
    }
  }
  return {
    toolName: 'outcome_job_present', inputSummary: `jobId=${jobId}`,
    deliveredToConversation: true,
    outputPreview: JSON.stringify({ jobId, revisionId, revision: revision.revision, cardId: card.cardId }),
  }
}

export const runOutcomeJobPresentTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Approve.parse(input)
  await assertCurrentJob(context, args.jobId)
  return presentOutcomeJobRevision(context, args.jobId, args.revisionId)
}

export const runOutcomeJobApproveTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Approve.parse(input)
  await approveOutcomeJobSetup(context.prisma, context.actorContext, args.jobId, {
    revisionId: args.revisionId, responseMessageId: context.run.messageId,
  })
  const job = await context.prisma.outcomeJob.findUniqueOrThrow({
    where: { id: args.jobId }, select: { leadAgentId: true, outcome: true },
  })
  await context.prisma.run.update({ where: { id: context.run.id }, data: { outcomeJobId: args.jobId } })
  if (context.runContext) context.runContext.run.outcomeJobId = args.jobId
  const lead = await context.prisma.agent.findUniqueOrThrow({
    where: { id: job.leadAgentId }, select: { systemSlug: true },
  })
  let assignmentId: string | undefined
  if (lead.systemSlug === DELIVERY_MANAGER_BLUEPRINT.slug && job.leadAgentId !== context.agentId) {
    await assertOutcomeJobLeadInvocation(context.prisma, {
      actorContext: delegationViewerActor(context.actorContext), outcomeJobId: args.jobId,
      coordinatorAgentId: context.agentId, managerAgentId: job.leadAgentId,
    })
    const assignment = await createDelegation(context, {
      brief: `Approved setup ${args.revisionId} for outcome job ${args.jobId}. Execute the agreed scope: ${job.outcome}`,
      dependencies: [], kind: 'lead', relationshipId: null, targetAgentId: job.leadAgentId,
    })
    assignmentId = assignment.id
  }
  return { toolName: 'outcome_job_approve', inputSummary: `jobId=${args.jobId}`,
    outputPreview: JSON.stringify({ jobId: args.jobId, revisionId: args.revisionId, status: 'approved',
      ...(assignmentId ? { assignmentId } : {}) }) }
}

export const runOutcomeJobArtifactTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Artifact.parse(input)
  await assertCurrentJob(context, args.jobId)
  const artifact = await addOutcomeJobArtifact(context.prisma, context.actorContext, args.jobId, {
    kind: args.kind, resourceId: args.resourceId, summary: args.summary,
    producedByAgentId: context.agentId, producedByRunId: context.run.id,
    disclosureBasis: requireConsumedSources(context).list(),
  })
  return { toolName: 'outcome_job_artifact', inputSummary: `jobId=${args.jobId}; kind=${args.kind}`,
    outputPreview: JSON.stringify({ jobId: args.jobId, artifactId: artifact.id, kind: artifact.kind,
      resourceId: artifact.resourceId }) }
}

export const runOutcomeJobAccessBlockTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AccessBlock.parse(input)
  await assertCurrentJob(context, args.jobId)
  const run = await context.prisma.run.findUniqueOrThrow({
    where: { id: context.run.id }, select: { delegationInvocationId: true },
  })
  const block = await recordOutcomeJobAccessBlock(context.prisma, context.actorContext, args.jobId, {
    agentId: context.agentId, runId: context.run.id,
    ...(run.delegationInvocationId ? { delegationId: run.delegationInvocationId } : {}),
    operationKey: args.operationKey, operation: args.operation, resourceKind: args.resourceKind,
    resourceId: args.resourceId, ...(args.toolId ? { toolId: args.toolId } : {}),
    ...(args.grantOperationKey ? { grantOperationKey: args.grantOperationKey } : {}),
    ...(args.completedEffects ? { completedEffects: args.completedEffects } : {}),
  })
  return { toolName: 'outcome_job_access_block', inputSummary: `jobId=${args.jobId}`,
    pendingInput: { accessBlockId: block.id },
    outputPreview: JSON.stringify({ jobId: args.jobId, blockId: block.id, status: block.status,
      next: 'Stop this operation. It remains pending until the exact live grant is verified. '
        + 'Continue independent authorized work only; do not repeat completed effects.' }) }
}

export const runOutcomeJobFinishTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Finish.parse(input)
  await assertCurrentJob(context, args.jobId)
  const job = await finishOutcomeJob(context.prisma, context.actorContext, args.jobId)
  return { toolName: 'outcome_job_finish', inputSummary: `jobId=${args.jobId}`,
    outputPreview: JSON.stringify({ jobId: args.jobId, status: job.status,
      note: 'Report verified deliverables and any unfinished item in the originating conversation.' }) }
}

export const runOutcomeJobSaveTeamTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = SaveTeam.parse(input)
  if (context.actorContext.actor.actorType !== 'user') {
    throw new Error('A reusable team is saved only on the requester’s explicit instruction.')
  }
  let jobId = args.jobId
  if (!jobId) {
    const candidates = await context.prisma.outcomeJob.findMany({ where: {
      originThreadId: context.run.threadId,
      requesterUserId: context.actorContext.actor.actorId,
      organizationId: context.channel.organizationId,
      approvedSetupRevisionId: { not: null },
    }, select: { id: true, title: true, status: true }, orderBy: { createdAt: 'desc' }, take: 20 })
    const choices: Array<{ id: string; title: string; status: string }> = []
    for (const candidate of candidates) {
      try {
        const readable = await readableOutcomeJob(context, candidate.id)
        requireConsumedSources(context).addAll(readable.sourceBasis)
        for (const source of readable.privateSources) {
          requireConsumedSources(context).addPrivateConversationSource(source)
        }
        choices.push(candidate)
      } catch { /* Revoked job or origin visibility is not revealed. */ }
    }
    requireConsumedSources(context).add({ scopeType: 'user', scopeId: context.actorContext.actor.actorId })
    if (choices.length !== 1) return { toolName: 'outcome_job_save_team',
      inputSummary: 'eligible teams in this conversation',
      outputPreview: JSON.stringify({ choices,
        next: 'Choose the intended job by its title and call this tool with its jobId.' }),
    }
    jobId = choices[0]!.id
  }
  const readable = await readableOutcomeJob(context, jobId)
  requireConsumedSources(context).add({ scopeType: 'user', scopeId: readable.viewer.userId })
  requireConsumedSources(context).addAll(readable.sourceBasis)
  for (const source of readable.privateSources) requireConsumedSources(context).addPrivateConversationSource(source)
  const saved = await saveOutcomeJobTeam(context.prisma, context.actorContext, jobId)
  return { toolName: 'outcome_job_save_team', inputSummary: `jobId=${jobId}`,
    outputPreview: JSON.stringify({ jobId, savedLeadAgentId: saved.savedLeadAgentId,
      status: saved.status, next: 'The saved team is available for future work; no recurring trigger was started.' }) }
}
