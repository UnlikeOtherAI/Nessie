import { SpecialistTeamRefSchema, UpsertAgentSpecialistBodySchema } from '@nessie/schemas'
import {
  listAgentSpecialistCandidates,
  loadAgentSpecialistGraph,
  removeAgentSpecialist,
  upsertAgentSpecialist,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { requireConsumedSources } from './tool-message-basis.js'

const CoordinatorSchema = z.object({ coordinatorAgentId: z.string().uuid() }).strict()
const RelationshipSchema = CoordinatorSchema.extend({ specialistAgentId: z.string().uuid() })
const ConfigureSchema = RelationshipSchema.merge(UpsertAgentSpecialistBodySchema)

export const runAgentSpecialistsReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = CoordinatorSchema.parse(input)
  const member = await resolveActingMember(context)
  const sink = requireConsumedSources(context)
  const graph = await loadAgentSpecialistGraph(context.prisma, member.actorContext, args.coordinatorAgentId)
  const candidates = graph.canEdit
    ? await listAgentSpecialistCandidates(context.prisma, member.actorContext, args.coordinatorAgentId)
    : { agents: [] }
  for (const node of [...graph.nodes, ...candidates.agents]) {
    sink.add({ scopeId: node.agentId, scopeType: 'agent' })
  }
  return {
    inputSummary: `coordinatorAgentId=${args.coordinatorAgentId}`,
    outputPreview: JSON.stringify({ graph, candidates: candidates.agents }),
    toolName: 'agent_specialists_read',
  }
}

export const runAgentSpecialistsSetTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ConfigureSchema.parse(input)
  const member = await resolveActingMember(context)
  const graph = await upsertAgentSpecialist(
    context.prisma, member.actorContext, args.coordinatorAgentId, args.specialistAgentId,
    { purpose: args.purpose, enabled: args.enabled },
  )
  return {
    inputSummary: `coordinator=${args.coordinatorAgentId} specialist=${args.specialistAgentId}`,
    outputPreview: JSON.stringify({ rootAgentId: graph.rootAgentId, revision: graph.revision, saved: true }),
    toolName: 'agent_specialists_set',
  }
}

export const runAgentSpecialistsRemoveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = RelationshipSchema.parse(input)
  const member = await resolveActingMember(context)
  const graph = await removeAgentSpecialist(
    context.prisma, member.actorContext, args.coordinatorAgentId, args.specialistAgentId,
  )
  return {
    inputSummary: `coordinator=${args.coordinatorAgentId} specialist=${args.specialistAgentId}`,
    outputPreview: JSON.stringify({ rootAgentId: graph.rootAgentId, revision: graph.revision, removed: true }),
    toolName: 'agent_specialists_remove',
  }
}

export const runAgentSpecialistsPresentTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = CoordinatorSchema.parse(input)
  const member = await resolveActingMember(context)
  const runContext = context.runContext
  if (!runContext) throw new Error('Unable to resolve the current conversation.')
  const graph = await loadAgentSpecialistGraph(context.prisma, member.actorContext, args.coordinatorAgentId)
  const reference = SpecialistTeamRefSchema.parse({
    schemaVersion: 1, rootAgentId: graph.rootAgentId, revision: graph.revision,
  })
  // Persist only IDs and fixed copy. The model sees no labels from this read;
  // the same graph service resolves them afresh for each person viewing it.
  const message = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId,
    content: 'Saved specialist team',
    metadata: { specialistTeamRef: reference },
    role: 'assistant',
    threadId: runContext.run.threadId,
    ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
  })
  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, message.createdAt)
    : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: message.content,
    messageId: message.id,
    role: 'assistant',
    ...(message.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })
  return {
    deliveredToConversation: true,
    inputSummary: `coordinatorAgentId=${args.coordinatorAgentId}`,
    outputPreview: `Posted the saved team chart (revision=${graph.revision}).`,
    toolName: 'agent_specialists_present',
  }
}
