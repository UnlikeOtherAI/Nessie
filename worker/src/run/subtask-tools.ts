import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { stripProtectedExplicitToolPolicy } from '@nessie/runtime'
import { isSelectedTeam } from '@nessie/db'
import { requireConsumedSources } from './pa-tools/tool-message-basis.js'
import { resolveRunTeamId } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'
import { createDelegation } from './delegation/dispatch.js'
import { lockDelegationJob } from './delegation/records.js'

const normalizeSubtaskRole = (value: unknown): string => {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return ['researcher', 'builder', 'reviewer'].includes(normalized) ? normalized : 'assistant'
}

/** Temporary identities share the same durable job as reusable specialists. */
export const runSpawnSubtaskTool = async (
  context: BuiltinToolRuntimeContext,
  input: { role?: unknown; task?: unknown },
): Promise<ToolExecutionResult> => {
  requireConsumedSources(context)
  const task = typeof input.task === 'string' ? input.task.trim() : ''
  if (!task || task.length > 8_000) throw new Error('task must contain between 1 and 8000 characters.')
  const role = normalizeSubtaskRole(input.role)
  const parent = await context.prisma.agent.findUniqueOrThrow({ where: { id: context.agentId } })
  // Local consent names one saved agent. Inline helpers keep that identity;
  // minting another identity must never clone its machine consent.
  if (parent.localInferenceBindingId || parent.provider === 'local/ollama') {
    throw new Error('Stored temporary workers cannot inherit a local-model connection. Use delegate or history_lookup on this agent, or configure a specialist with its own local-model consent.')
  }
  if (parent.modelSubscriptionId || parent.provider?.startsWith('subscription/')) {
    throw new Error('Stored workers cannot inherit a personal AI connection. Assign a connection to a saved specialist explicitly, or use an inline helper on this agent.')
  }
  const policy = parent.toolPolicy
    ? await stripProtectedExplicitToolPolicy(context.prisma, parent.toolPolicy)
    : undefined
  const runTeamId = parent.systemManaged ? resolveRunTeamId(context) : null
  if (parent.systemManaged && !isSelectedTeam(runTeamId)) {
    throw new Error('A stored worker needs a team, and this conversation is not in one.')
  }
  const record = await context.prisma.$transaction(async (tx) => {
    const run = await tx.run.findUniqueOrThrow({ where: { id: context.run.id } })
    if (run.modelSubscriptionId) {
      throw new Error('A personal model grant cannot be copied to a stored worker. Assign its model separately.')
    }
    await lockDelegationJob(tx, run.delegationRootRunId ?? run.id)
    const correlationKey = `delegation:${context.run.id}:${context.toolCallId ?? ''}`
    if (context.toolCallId) {
      const existing = await tx.agentDelegation.findUnique({ where: { correlationKey } })
      if (existing) return existing
    }
    const child = await tx.agent.create({ data: {
      agentKind: 'shared', delegationMode: 'none', effort: parent.effort,
      model: parent.model, modelSubscriptionId: parent.modelSubscriptionId,
      name: `${parent.name} ${role} ${randomUUID().slice(0, 8)}`,
      organizationId: context.channel.organizationId, ownerUserId: parent.ownerUserId,
      // Core/document lineage stays at the original ordinary agent. The
      // invocation records the real supervisor, including nested workers.
      parentAgentId: parent.parentAgentId ?? parent.id,
      provider: parent.provider, role, runLimits: parent.runLimits ?? Prisma.JsonNull,
      defaultRunCreditCap: parent.defaultRunCreditCap,
      surfacePolicy: 'shared', speakingStyle: parent.speakingStyle,
      systemManaged: false, visibility: parent.visibility,
      // A worker belongs with its agent; a system agent has no team of its
      // own, so its worker is the run's team's.
      teamId: parent.systemManaged ? runTeamId : parent.teamId, projectId: parent.projectId,
      systemPrompt: [
        `You are a temporary ${role} working for ${parent.name}.`,
        'Complete the assigned work and return evidence and source references. Your result returns automatically.',
        'You may use the offered temporary-worker tools within this job’s shared bounds.',
        'Protected grants and machine leases are not inherited. Use only tools actually offered.',
        parent.systemPrompt ?? '',
      ].join('\n\n'),
      toolPolicy: policy as Prisma.InputJsonValue | undefined,
    } })
    return createDelegation(context, {
      targetAgentId: child.id, brief: task, dependencies: [], kind: 'temporary', relationshipId: null,
    }, tx)
  })
  if (context.runContext) context.runContext.run.delegationAwaitingResults = true
  return {
    toolName: 'spawn_subtask', inputSummary: `temporary ${role}`,
    outputPreview: `Temporary worker queued. agentId=${record.targetAgentId} invocationId=${record.id}. `
      + 'Finish this turn when you need its result; your coordinator turn resumes automatically when all assignments settle. '
      + 'This worker is job history and does not change your configured specialist team.',
  }
}
