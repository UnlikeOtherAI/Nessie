import { z } from 'zod'
import {
  getAgentCommunication, listAgentCommunications, type AgentCommunicationReadSource,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { resolveAddressableAgent } from './agent-conversation-directory.js'
import { recordMessageChannelRead } from './message-search-basis.js'
import { requireConsumedSources } from './tool-message-basis.js'

const ListSchema = z.object({
  agent: z.string().trim().min(1).optional(),
  query: z.string().trim().max(200).optional(),
  cursor: z.string().min(1).optional(),
})
const ReadSchema = z.object({
  agent: z.string().trim().min(1).optional(),
  communication: z.string().min(1),
})

/** A tool reading a projection incurs the same disclosure obligations as a transcript read. */
const recordReads = async (
  context: BuiltinToolRuntimeContext,
  sources: AgentCommunicationReadSource[],
): Promise<void> => {
  const sink = requireConsumedSources(context)
  for (const source of sources) {
    sink.addAll(source.basis)
    recordMessageChannelRead(context, source.channels.map((channel) => ({
      id: channel.id,
      visibility: channel.type === 'dm' || channel.systemChannelType ? 'private' : channel.visibility,
    })))
    for (const lineage of source.disclosureSources) sink.addPrivateConversationSource(lineage)
  }
  const ids = [...new Set(sources.flatMap((source) => source.agentIds))]
  if (!ids.length) return
  const privateAgents = await context.prisma.agent.findMany({
    where: { id: { in: ids }, visibility: 'private' }, select: { id: true },
  })
  for (const agent of privateAgents) sink.add({ scopeType: 'agent', scopeId: agent.id })
}

export const runAgentCommunicationsListTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  requireConsumedSources(context)
  const args = ListSchema.parse(input)
  const member = await resolveActingMember(context)
  const target = await resolveAddressableAgent(context, member, args.agent ?? context.agentId)
  const sources: AgentCommunicationReadSource[] = []
  const page = await listAgentCommunications(context.prisma, member.actorContext, target.id, {
    // Tool cursors are deliberately local to this run. All reads still check live authority.
    cursorSecret: context.run.id, cursor: args.cursor, q: args.query, limit: 10,
    onRead: (source) => { sources.push(source) },
  })
  if (!page) throw new Error('Those communications are unavailable.')
  await recordReads(context, sources)
  return {
    toolName: 'agent_communications_list', inputSummary: `agent=${target.id}`,
    outputPreview: JSON.stringify({ items: page.data.items, nextCursor: page.meta.nextCursor }),
  }
}

export const runAgentCommunicationReadTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  requireConsumedSources(context)
  const args = ReadSchema.parse(input)
  const member = await resolveActingMember(context)
  const target = await resolveAddressableAgent(context, member, args.agent ?? context.agentId)
  const sources: AgentCommunicationReadSource[] = []
  const detail = await getAgentCommunication(context.prisma, member.actorContext, target.id, args.communication, {
    onRead: (source) => { sources.push(source) },
  })
  if (!detail) throw new Error('That communication is unavailable.')
  await recordReads(context, sources)
  return { toolName: 'agent_communication_read', inputSummary: `communication=${args.communication}`,
    outputPreview: JSON.stringify(detail) }
}
