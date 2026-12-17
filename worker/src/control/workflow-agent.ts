import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import { isThreadRunSlotBusy } from '@nessie/db'
import { consumeActorHumanAuthority, insertMessageBasis, isAgentAccessibleToActor } from '@nessie/runtime'
import { workflowModelContext, resolveAgentConversation, workflowPredicate, workflowViewer } from '@nessie/team-admin'
import { resolveWorkflowModels, type WorkflowCursor, type AuthorizedActionContext, type WorkflowNodeResult, type WorkflowNodeV2 } from '@nessie/schemas'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'

type Input = {
  db: PrismaClient
  actor: AuthorizedActionContext
  node: Extract<WorkflowNodeV2, { type: 'agent' }>
  messageId: string
  workflow: { runId: string; version: number; path: string }
  prompt: string
  document: Record<string, unknown>
  projectIds: string[]
}

/** A role runs through the ordinary agent admission, budget and conversation
 * pipeline. Never modify its funding source, tool set or model assignment. */
export async function dispatchWorkflowAgent(input: Input): Promise<WorkflowNodeResult> {
  const { db, actor, node, messageId } = input
  const { userId, organizationId, teamId } = workflowViewer(actor)
  const agentId = node.agentId
  if (!agentId || !z.string().uuid().safeParse(agentId).success) return { state: 'failed', outcome: 'agent_required' }
  const authority = await consumeActorHumanAuthority(db, actor)
  if (authority.status !== 'allowed' || !await isAgentAccessibleToActor(db, actor, agentId, authority.entitlements))
    return { state: 'failed', outcome: 'agent_permission_required' }
  const agent = await db.agent.findFirst({ where: { id: agentId, teamId, organizationId, systemManaged: false,
    deletedAt: null, agentKind: 'shared', OR: [{ visibility: 'team' }, { ownerUserId: userId }] },
    select: { id: true, model: true, effort: true, provider: true, projectId: true } })
  if (!agent || agent.projectId && input.projectIds.some(p => p !== agent.projectId))
    return { state: 'failed', outcome: 'agent_permission_required' }
  if (node.modelPlan) {
    const plan = await resolveWorkflowModels(node.modelPlan, {
      ...await workflowModelContext(db, { teamId, organizationId },
        input.document.steps as WorkflowCursor['results'], undefined, agentId),
      test: workflowPredicate(input.document), effort: () => agent.effort,
    })
    const participant = plan.participants[0]
    if (!participant || plan.participants.length !== 1 ||
      participant.model !== 'inherit' && participant.model !== agent.model || participant.effort !== agent.effort)
      return { state: 'failed', outcome: 'agent_model_unavailable' }
  }
  return db.$transaction(async (tx): Promise<WorkflowNodeResult> => {
    const home = await resolveAgentConversation(tx, { organizationId, teamId, onBehalfOfUserId: userId, agentId })
    if (!home) return { state: 'failed', outcome: 'agent_unavailable' }
    const { channelId, threadId } = home
    const channel = await tx.channel.findFirst({
      where: { id: channelId, organizationId, archivedAt: null, deletedAt: null, type: 'dm',
        agentBindings: { some: { agentId }, every: { agentId } }, members: { some: { userId }, every: { userId } } },
      select: { projectId: true },
    })
    if (!channel) return { state: 'failed', outcome: 'private_destination_required' }
    const busy = await isThreadRunSlotBusy(tx, { threadId, agentId })
    const prior = await tx.run.findFirst({
      where: { agentId, threadId, triggerMessageId: messageId },
      select: { id: true, status: true, outcomeModel: true },
    })
    if (prior) {
      const output = { runId: prior.id, model: prior.outcomeModel, family: agent.provider }
      if (prior.status === 'completed') return { state: 'completed', outcome: 'completed', output }
      if (prior.status === 'failed' || prior.status === 'cancelled') return { state: 'failed', outcome: prior.status, output }
      return { state: 'waiting', outcome: 'agent_running', output }
    }
    if (busy) return { state: 'waiting', outcome: 'agent_busy' }
    await tx.message.create({ data: { id: messageId, threadId, role: 'system', content: input.prompt } })
    await insertMessageBasis(tx, { messageId, organizationId, basis: [{ scopeType: 'user', scopeId: userId },
      ...input.projectIds.map(scopeId => ({ scopeId, scopeType: 'project' as const }))] })
    const actorContext = buildAgentActorContext({
      agentId, channelId, threadId, organizationId, teamId, projectId: channel.projectId,
      effectiveUserId: userId, source: 'workflow.agent', uoaIdentity: actor.actionContext.uoaIdentity,
      authorizerOrigin: actor.actionContext.authorizerOrigin,
    })
    const { runId } = await startAgentRun(tx, {
      actorContext, agentId, channelId, messageId, organizationId, threadId, purpose: node.title, workflow: input.workflow,
    })
    return { state: 'waiting', outcome: 'agent_running', output: { runId } }
  })
}
