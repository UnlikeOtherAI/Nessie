import { z } from 'zod'
import { assertAgentSpecialistInvocation, loadAgentSpecialistGraph } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'
import { createDelegation, revalidateSpecialist } from './dispatch.js'
import { assertDelegationLineageReadable, delegationLineage, delegationViewerActor } from './records.js'

const Assign = z.object({
  agentId: z.string().uuid(), brief: z.string().trim().min(1).max(8_000),
  dependsOn: z.array(z.string().uuid()).max(8).default([]),
}).strict()
const Status = z.object({ invocationId: z.string().uuid().optional() }).strict()

export const runAgentSpecialistDelegateTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Assign.parse(input)
  const { relationship } = await assertAgentSpecialistInvocation(context.prisma, {
    actorContext: await delegationViewerActor(context.prisma, context.actorContext),
    coordinatorAgentId: context.agentId, specialistAgentId: args.agentId,
  })
  const record = await createDelegation(context, {
    brief: args.brief, dependencies: [...new Set(args.dependsOn)],
    kind: 'specialist', relationshipId: relationship.id, targetAgentId: args.agentId,
  })
  return {
    toolName: 'agent_specialist_delegate', inputSummary: `agentId=${args.agentId}`,
    outputPreview: `Assignment ${record.id} is ${record.status}. Independent assignments run in parallel. `
      + 'Finish this turn when you need the results; the platform wakes you once all assignments from this turn settle. '
      + 'Use dependsOn to queue work after these results. Do not delegate back to yourself.',
  }
}

export const runAgentSpecialistStatusTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Status.parse(input)
  const sink = requireConsumedSources(context)
  const run = await context.prisma.run.findUniqueOrThrow({ where: { id: context.run.id } })
  const records = await context.prisma.agentDelegation.findMany({
    where: {
      rootRunId: run.delegationRootRunId ?? run.id, coordinatorAgentId: context.agentId,
      ...(args.invocationId ? { id: args.invocationId } : {}),
    }, orderBy: { createdAt: 'asc' }, take: 32,
  })
  const lines: string[] = []
  const actingAgent = await context.prisma.agent.findUniqueOrThrow({ where: { id: context.agentId }, select: { parentAgentId: true } })
  if (!args.invocationId && !actingAgent.parentAgentId) {
    const viewerActor = await delegationViewerActor(context.prisma, context.actorContext)
    const graph = await loadAgentSpecialistGraph(context.prisma, viewerActor, context.agentId)
    lines.push('Configured specialists:')
    for (const edge of graph.edges.filter((edge) => edge.coordinatorAgentId === context.agentId)) {
      const target = graph.nodes.find((node) => node.agentId === edge.specialistAgentId)
      if (!target) continue
      sink.add({ scopeType: 'agent', scopeId: target.agentId })
      let availability = 'disabled'
      if (edge.enabled) {
        try {
          await assertAgentSpecialistInvocation(context.prisma, {
            actorContext: viewerActor, coordinatorAgentId: context.agentId, specialistAgentId: target.agentId,
          })
          availability = 'available'
        } catch {
          availability = 'unavailable; check access or enlistment consent'
        }
      }
      lines.push(`${target.name} (${target.agentId}): ${edge.purpose}; model=${target.provider ?? ''}/${target.model ?? ''}; ${availability}`)
    }
    lines.push('Assignments in this job:')
  }
  for (const record of records) {
    lines.push(`${record.id}: ${record.status}`)
    if (record.status === 'completed') {
      await revalidateSpecialist(context.prisma, record)
      const lineage = delegationLineage(record, true)
      await assertDelegationLineageReadable(context.prisma, record, lineage)
      sink.addAll(lineage.basis)
      for (const source of lineage.privateSources) sink.addPrivateConversationSource(source)
      lines.push(record.resultText ?? '(No result text.)')
    } else if (record.error) lines.push(record.error)
  }
  return { toolName: 'agent_specialist_status', inputSummary: args.invocationId ?? 'roster and current job', outputPreview: lines.join('\n') }
}
