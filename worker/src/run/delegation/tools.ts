import { runSpawnSubtaskTool } from '../subtask-tools.js'
import { runWorkerReportTool } from '../generic-worker-result.js'
import { z } from 'zod'
import {
  assertAgentSpecialistInvocation, assertOutcomeJobSpecialistInvocation,
  listAgentSpecialistCandidates, listSubAgentTemplates, loadAgentSpecialistGraph,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import { createDelegation, revalidateCompletedDelegationResult } from './dispatch.js'
import {
  ACTIVE_DELEGATION_STATES, assertDelegationLineageReadable, prepareDelegationViewer, delegationLineage,
} from './records.js'

const Assign = z.object({
  agentId: z.string().uuid(), brief: z.string().trim().min(1).max(8_000),
  dependsOn: z.array(z.string().uuid()).max(8).default([]),
}).strict()
const Status = z.object({ invocationId: z.string().uuid().optional(), candidates: z.boolean().optional() }).strict()

export const runAgentSpecialistDelegateTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Assign.parse(input)
  const run = await context.prisma.run.findUniqueOrThrow({
    where: { id: context.run.id }, select: { outcomeJobId: true },
  })
  const actorContext = await prepareDelegationViewer(context)
  const relationshipId = run.outcomeJobId
    ? (await assertOutcomeJobSpecialistInvocation(context.prisma, {
        actorContext, outcomeJobId: run.outcomeJobId,
        coordinatorAgentId: context.agentId, specialistAgentId: args.agentId,
      }, { humanAuthority: context.humanAuthorityAdmission }), null)
    : (await assertAgentSpecialistInvocation(context.prisma, {
        actorContext, coordinatorAgentId: context.agentId, specialistAgentId: args.agentId,
      }, { humanAuthority: context.humanAuthorityAdmission })).relationship.id
  const record = await createDelegation(context, {
    brief: args.brief, dependencies: [...new Set(args.dependsOn)],
    kind: 'specialist', relationshipId, targetAgentId: args.agentId,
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
      coordinatorAgentId: context.agentId,
      ...(run.outcomeJobId ? { outcomeJobId: run.outcomeJobId } : run.delegationRootRunId
        ? { rootRunId: run.delegationRootRunId } : {
        returnThreadId: context.run.threadId, requestingUserId: effectiveUserIdOfActor(context.actorContext),
        OR: [{ status: { in: ACTIVE_DELEGATION_STATES } }, { deliveredAt: null }],
      }),
      ...(args.invocationId ? { id: args.invocationId } : {}),
    }, orderBy: { createdAt: 'asc' }, take: 32,
  })
  const lines: string[] = []
  const actingAgent = await context.prisma.agent.findUniqueOrThrow({
    where: { id: context.agentId }, select: { parentAgentId: true },
  })
  if (!args.invocationId && !actingAgent.parentAgentId) {
    const viewerActor = await prepareDelegationViewer(context)
    const graph = run.outcomeJobId ? null
      : await loadAgentSpecialistGraph(context.prisma, viewerActor, context.agentId)
    lines.push('Configured specialists:')
    for (const edge of graph?.edges.filter((edge) => edge.coordinatorAgentId === context.agentId) ?? []) {
      const target = graph?.nodes.find((node) => node.agentId === edge.specialistAgentId)
      if (!target) continue
      sink.add({ scopeType: 'agent', scopeId: target.agentId })
      let availability = 'disabled'
      if (edge.enabled) {
        try {
          await assertAgentSpecialistInvocation(context.prisma, {
            actorContext: viewerActor, coordinatorAgentId: context.agentId, specialistAgentId: target.agentId,
          }, { humanAuthority: context.humanAuthorityAdmission })
          availability = 'available'
        } catch {
          availability = 'unavailable; check access or enlistment consent'
        }
      }
      // An agent on the organisation's models has a level, never a named model.
      const model = target.modelTier ? `level=${target.modelTier}` : `model=${target.provider ?? ''}/${target.model ?? ''}`
      lines.push(`${target.name} (${target.agentId}): ${edge.purpose}; ${model}; ${availability}`)
    }
    if (run.outcomeJobId) {
      const members = await context.prisma.outcomeJobSpecialist.findMany({
        where: { outcomeJobId: run.outcomeJobId, coordinatorAgentId: context.agentId, enabled: true },
      })
      for (const member of members) {
        try {
          await assertOutcomeJobSpecialistInvocation(context.prisma, {
            actorContext: viewerActor, outcomeJobId: run.outcomeJobId,
            coordinatorAgentId: context.agentId, specialistAgentId: member.specialistAgentId,
          }, { humanAuthority: context.humanAuthorityAdmission })
          const target = await context.prisma.agent.findUniqueOrThrow({
            where: { id: member.specialistAgentId }, select: { name: true, provider: true, model: true },
          })
          sink.add({ scopeType: 'agent', scopeId: member.specialistAgentId })
          lines.push(`${target.name} (${member.specialistAgentId}): ${member.purpose}; `
            + `model=${target.provider ?? ''}/${target.model ?? ''}; available`)
        } catch { /* A revoked member is not visible in this roster. */ }
      }
    }
    if (args.candidates && graph) {
      // What the person's own Add sub-agent dialog offers: agents they may edit. Asked for, never volunteered.
      const taken = new Set(graph.edges.filter((edge) => edge.coordinatorAgentId === context.agentId)
        .map((edge) => edge.specialistAgentId))
      const offered = await listAgentSpecialistCandidates(context.prisma, viewerActor, context.agentId)
        .then((result) => result.agents.filter((agent) => !taken.has(agent.agentId)), () => null)
      lines.push(offered === null
        ? 'Existing agents: the person asking may not change your team.'
        : 'Existing agents the person could add to your roster (agent_specialist_hire with agentId):')
      for (const agent of offered ?? []) {
        sink.add({ scopeType: 'agent', scopeId: agent.agentId })
        lines.push(`${agent.name} (${agent.agentId}): ${agent.role}`)
      }
      // The ready-made ones the person's Sub-agents tab offers and this agent does not have yet.
      const readyMade = await listSubAgentTemplates(context.prisma, viewerActor, context.agentId)
        .then((result) => (result.canAdd ? result.templates.filter((entry) => !entry.addedAgentId) : []), () => [])
      if (readyMade.length > 0) lines.push('Ready-made specialists (agent_specialist_hire with template):')
      for (const entry of readyMade) {
        lines.push(`${entry.key}: ${entry.name}. ${entry.summary}`
          + (entry.agentCount > 1 ? ` Comes with ${entry.agentCount - 1} of its own.` : ''))
      }
    }
    lines.push(run.outcomeJobId || run.delegationRootRunId
      ? 'Assignments in this job:' : 'Your ongoing assignments in this conversation:')
  }
  for (const record of records) {
    lines.push(`${record.id}: ${record.status}`)
    if (record.status === 'completed') {
      await revalidateCompletedDelegationResult(context.prisma, record,
        { humanAuthority: context.humanAuthorityAdmission })
      const lineage = delegationLineage(record, true)
      await assertDelegationLineageReadable(context.prisma, record, lineage,
        { humanAuthority: context.humanAuthorityAdmission })
      sink.addAll(lineage.basis)
      for (const source of lineage.privateSources) sink.addPrivateConversationSource(source)
      lines.push(record.resultText ?? '(No result text.)')
    } else if (record.error) lines.push(record.error)
  }
  return {
    toolName: 'agent_specialist_status', inputSummary: args.invocationId ?? 'roster and ongoing assignments',
    outputPreview: lines.join('\n'),
  }
}

/** All durable delegation tools share one dispatch seam; identities remain distinct in admission. */
export const dispatchDelegationTool = (
  toolName: string, context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): (() => Promise<ToolExecutionResult>) | null => {
  if (toolName === 'spawn_subtask') return () => runSpawnSubtaskTool(context, args)
  if (toolName === 'worker_report') return () => runWorkerReportTool(context, args)
  if (toolName === 'agent_specialist_delegate') return () => runAgentSpecialistDelegateTool(context, args)
  if (toolName === 'agent_specialist_status') return () => runAgentSpecialistStatusTool(context, args)
  return null
}
