import { prepareCheckpointEvidence } from '../../checkpoint-admission.js'
import { z } from 'zod'
import { createConversationGoal, getGoal, updateGoal, publishConversationUpdated } from '@nessie/team-admin'
import { GoalSpecSchema, UpdateGoalSchema, GoalOwnerSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { createAgentMessage } from '../execute/agent-message.js'
import { publishMessageCreated } from '../execute/realtime.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'
import { loadGoalAssignment } from '@nessie/team-admin'

const Create = z.object({ spec: GoalSpecSchema }).strict()
const Get = z.object({ owner: GoalOwnerSchema.optional() }).strict()
const Update = UpdateGoalSchema.extend({ owner: GoalOwnerSchema.optional(),
  answer: z.string().min(1).max(16000).optional() })
const boundOwner = async (context: BuiltinToolRuntimeContext) => {
  const run = await context.prisma.run.findUniqueOrThrow({ where: { id: context.run.id } })
  return run.goalOwnerId && run.goalOwnerKind ? GoalOwnerSchema.parse({ kind: run.goalOwnerKind,
    id: run.goalOwnerId }) : null
}
const result = (name: string, value: unknown): ToolExecutionResult => ({
  toolName: name, inputSummary: 'explicit goal', outputPreview: JSON.stringify(value),
})
export const runCreateGoalTool = async (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => {
  const args = Create.parse(input)
  if (!context.run.interactive || context.actorContext.actor.actorType !== 'user') {
    throw new Error('Create a goal only from a person’s explicit live request. Ambiguous requests need clarification.')
  }
  const view = await createConversationGoal(context.prisma, context.actorContext, {
    spec: args.spec, sourceRunId: context.run.id,
  })
  if (context.runContext) {
    const binding = await context.prisma.run.findUniqueOrThrow({ where: { id: context.run.id },
      select: { outcomeJobId: true, goalBudgetRootRunId: true } })
    Object.assign(context.runContext.run, binding, { goalOwnerKind: view.owner.kind,
      goalOwnerId: view.owner.id, goalRevision: view.revision })
  }
  if (!context.runContext) throw new Error('The originating conversation is unavailable')
  const clientMessageId = `goal-owner:${view.owner.kind}:${view.owner.id}`
  if (await context.prisma.message.findUnique({ where: { threadId_clientMessageId: {
    threadId: context.run.threadId, clientMessageId,
  } }, select: { id: true } })) return result('create_goal', view)
  const message = await createAgentMessage(context.prisma, context.runContext, {
    clientMessageId, agentId: context.agentId, content: view.objective, role: 'assistant',
      threadId: context.run.threadId,
    metadata: { outcomeJobId: view.owner.id, goalOwnerId: view.owner.id },
  })
  await publishMessageCreated(context.realtimeTransport, context.runContext, {
    content: message.content, messageId: message.id, role: 'assistant',
    ...(message.basis.length ? { restricted: true } : {}),
  })
  return result('create_goal', view)
}
export const runGetGoalTool = async (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => {
  const args = Get.parse(input)
  const owner = args.owner ?? await boundOwner(context)
  if (!owner) return result('get_goal', { goal: null })
  const assignment = await loadGoalAssignment(context.prisma, context.actorContext, owner)
  for (const block of assignment.admittedBlocks) {
    requireConsumedSources(context).addAll(block.sourceLineage.basis)
    for (const source of block.sourceLineage.privateSources) {
      requireConsumedSources(context).addPrivateConversationSource(source)
    }
  }
  return result('get_goal', await getGoal(context.prisma, context.actorContext, owner))
}
export const runUpdateGoalTool = async (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => {
  const args = Update.parse(input)
  const owner = args.owner ?? await boundOwner(context)
  const userAmendment = args.action === 'amend' && context.run.interactive
    && context.actorContext.actor.actorType === 'user'
  if (!owner || !userAmendment && JSON.stringify(owner) !== JSON.stringify(await boundOwner(context))) {
    throw new Error('Only the goal explicitly bound to this run can be updated')
  }
  if (args.answer && args.action === 'complete' && context.runContext) {
    const message = await createAgentMessage(context.prisma, context.runContext, {
      agentId: context.agentId, content: args.answer, role: 'assistant', threadId: context.run.threadId,
      metadata: { goalOwnerKind: owner.kind, goalOwnerId: owner.id, goalRevision: args.revision,
        runId: context.run.id },
    })
    await publishMessageCreated(context.realtimeTransport, context.runContext, {
      content: message.content, messageId: message.id, role: 'assistant',
      ...(message.basis.length ? { restricted: true } : {}),
    })
    return { ...result('update_goal', { answerMessageId: message.id,
      next: 'Name each satisfied criterion with evidence kind answer and this persisted messageId, then complete.' }),
    deliveredToConversation: true }
  }
  const update = { ...args }
  delete update.owner
  delete update.answer
  if (userAmendment) update.sourceRunId = context.run.id
  const view = await updateGoal(context.prisma, context.actorContext, owner, update,
    userAmendment ? 'user' : 'model', context.run.id, prepareCheckpointEvidence(context.prisma, context.humanAuthorityAdmission))
  if (context.runContext) context.runContext.run.delegationAwaitingResults =
    await context.prisma.agentDelegation.count({ where: { parentRunId: context.run.id, deliveredAt: null } }) > 0
  if (context.runContext) await publishConversationUpdated(context.realtimeTransport, {
    agentId: context.agentId, threadId: context.run.threadId, channelId: context.runContext.channel.id,
  }).catch(() => { console.warn('[worker] goal state committed; conversation announcement failed') })
  return result('update_goal', view)
}
