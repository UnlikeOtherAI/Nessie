import { extendGenericWorkerAssignment } from './generic-worker-continuation.js'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { stripProtectedExplicitToolPolicy } from '@nessie/runtime'
import { isSelectedTeam } from '@nessie/db'
import { GenericWorkerAssignmentSchema, WorkerModelSnapshotSchema, TOOL_CATEGORIES } from '@nessie/schemas'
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
  input: { role?: unknown; task?: unknown; capabilityIds?: unknown; expectedOutput?: unknown; assignmentId?: unknown },
): Promise<ToolExecutionResult> => {
  requireConsumedSources(context)
  if (input.assignmentId !== undefined) return extendGenericWorkerAssignment(context, {
    assignmentId: input.assignmentId, capabilityIds: input.capabilityIds,
  })
  const task = typeof input.task === 'string' ? input.task.trim() : ''
  if (!task || task.length > 8_000) throw new Error('task must contain between 1 and 8000 characters.')
  const role = normalizeSubtaskRole(input.role)
  const parent = await context.prisma.agent.findUniqueOrThrow({ where: { id: context.agentId } })
  const snapshot = WorkerModelSnapshotSchema.safeParse(
    (context.runContext as { workerModelSnapshot?: unknown } | undefined)?.workerModelSnapshot,
  )
  if (!snapshot.success) throw new Error('Worker admission requires the resolved parent model snapshot.')
  if ((parent.localInferenceBindingId || parent.provider === 'local/ollama') && snapshot.data.lane !== 'local') {
    throw new Error('Local consent requires the actual admitted local model snapshot; no cloud substitution is allowed.')
  }
  if ((parent.modelSubscriptionId || parent.provider?.startsWith('subscription/')) && snapshot.data.lane !== 'subscription') {
    throw new Error('A personal AI connection requires its actual admitted subscription snapshot.')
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
    if (run.delegationInvocationId) {
      throw new Error('Nested generic workers are disabled. Return needs_capability or the remaining work to your parent.')
    }
    if (run.modelSubscriptionId && snapshot.data.lane !== 'subscription') {
      throw new Error('A personal model grant requires its actual admitted subscription snapshot.')
    }
    await lockDelegationJob(tx, run.delegationRootRunId ?? run.id)
    const correlationKey = `delegation:${context.run.id}:${context.toolCallId ?? ''}`
    if (context.toolCallId) {
      const existing = await tx.agentDelegation.findUnique({ where: { correlationKey } })
      if (existing) return existing
    }
    const samePrincipal = snapshot.data.lane !== 'cloud'
    const model = snapshot.success ? snapshot.data : null
    const capabilityIds = input.capabilityIds ?? [...TOOL_CATEGORIES.map((category) => category.id),
      'connected-apps', 'local-computers', 'deep-crm']
    const assignment = model ? GenericWorkerAssignmentSchema.parse({
      version: 1, task, capabilityIds,
      expectedOutput: input.expectedOutput ?? 'Return the outcome, exact evidence references and unresolved requirements.',
      model, authorityAgentId: parent.id,
      executionIdentity: samePrincipal ? 'same_principal' : 'temporary_agent',
    }) : undefined
    const child = samePrincipal ? parent : await tx.agent.create({ data: {
      agentKind: 'shared', delegationMode: 'none', effort: model?.effort ?? parent.effort,
      model: model?.model ?? parent.model, modelSubscriptionId: null,
      name: `${parent.name} ${role} ${randomUUID().slice(0, 8)}`,
      organizationId: context.channel.organizationId, ownerUserId: parent.ownerUserId,
      // Core/document lineage stays at the original ordinary agent. The
      // invocation records the real supervisor, including nested workers.
      parentAgentId: parent.parentAgentId ?? parent.id,
      provider: model?.provider ?? parent.provider, role, runLimits: parent.runLimits ?? Prisma.JsonNull,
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
      workerAssignment: assignment,
    }, tx)
  })
  if (context.runContext) context.runContext.run.delegationAwaitingResults = true
  return {
    toolName: 'spawn_subtask', inputSummary: `temporary ${role}`,
    outputPreview: `Temporary worker queued. agentId=${record.targetAgentId} invocationId=${record.id}. `
      + 'Finish this turn when you need its result; your coordinator turn resumes automatically when all assignments settle. '
      + `Inspect this exact worker job: /admin/agents/${context.agentId}?tab=sub-agents&job=${record.rootRunId}. `
      + 'This worker is job history and does not change your configured specialist team.',
  }
}
