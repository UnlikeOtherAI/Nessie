import { assertGenericWorkerParent } from './generic-worker-assignment.js'
import { extendGenericWorkerAssignment } from './generic-worker-continuation.js'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { stripProtectedExplicitToolPolicy } from '@nessie/runtime'
import { isSelectedTeam } from '@nessie/db'
import {
  AgentEffortSchema,
  GenericWorkerAssignmentSchema,
  WorkerModelSnapshotSchema,
  TOOL_CATEGORIES,
  isHostAllowedForResidency,
  type WorkerModelSnapshot,
} from '@nessie/schemas'
import type { AdversarialModelTier } from '@nessie/schemas/finance-cfo-sandbox'
import {
  CFO_ADVERSARIAL_REVIEWER_PROMPT,
  effectiveModelResidency,
  readInferenceScopeRows,
  readModelTierPlan,
  selectAdversarialReviewModel,
  type AdversarialModelSelection,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { requireConsumedSources } from './pa-tools/tool-message-basis.js'
import { resolveRunTeamId } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'
import { createDelegation } from './delegation/dispatch.js'
import { lockDelegationJob } from './delegation/records.js'

const normalizeSubtaskRole = (value: unknown): string => {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return ['researcher', 'builder', 'reviewer'].includes(normalized) ? normalized : 'assistant'
}

export type CfoReviewerModelResolution = {
  model: WorkerModelSnapshot
  selection: AdversarialModelSelection | null
}

const toAdversarialTier = (tier: string | null | undefined): AdversarialModelTier => {
  if (tier === 'low' || tier === 'medium' || tier === 'high' || tier === 'max') return tier
  if (tier === 'ultra') return 'max'
  return 'high'
}

/**
 * For a cloud CFO adversarial reviewer subtask, select a residency-compliant
 * peer-weight model from a different provider/model family when configured on
 * the installation's model plan. Falls back cleanly to the parent snapshot.
 */
export const resolveCfoReviewerModelSnapshot = async (
  prisma: Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>,
  input: {
    organizationId: string
    teamId: string | null
    parentModelTier: string | null | undefined
    parentSnapshot: WorkerModelSnapshot
  },
): Promise<CfoReviewerModelResolution> => {
  if (input.parentSnapshot.lane !== 'cloud') {
    return { model: input.parentSnapshot, selection: null }
  }
  try {
    const [rows, plan] = await Promise.all([
      readInferenceScopeRows(prisma, { organizationId: input.organizationId, teamId: input.teamId }),
      readModelTierPlan(prisma),
    ])
    const { residency } = effectiveModelResidency(rows)
    const ladder = plan.value.ladders[residency] ?? []
    const configured = ladder
      .filter((entry) => isHostAllowedForResidency(residency, entry.provider))
      .map((entry) => ({
        provider: entry.provider,
        model: entry.model,
        tier: toAdversarialTier(entry.tier),
        effort: entry.effort,
      }))
    if (configured.length === 0) {
      return { model: input.parentSnapshot, selection: null }
    }
    const tier = toAdversarialTier(input.parentModelTier)
    const selection = selectAdversarialReviewModel(
      {
        provider: input.parentSnapshot.provider,
        model: input.parentSnapshot.model,
        tier,
        effort: input.parentSnapshot.effort,
      },
      configured,
    )
    const parsedEffort = AgentEffortSchema.safeParse(selection.reviewerModel.effort)
    return {
      model: {
        ...input.parentSnapshot,
        provider: selection.reviewerModel.provider,
        model: selection.reviewerModel.model,
        effort: parsedEffort.success ? parsedEffort.data : input.parentSnapshot.effort,
      },
      selection,
    }
  } catch {
    return { model: input.parentSnapshot, selection: null }
  }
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
  const task = typeof input.task === 'string' ? input.task : ''
  if (!task.trim() || task.length > 8_000) throw new Error('task must contain between 1 and 8000 characters.')
  const role = normalizeSubtaskRole(input.role)
  const parent = await context.prisma.agent.findUniqueOrThrow({ where: { id: context.agentId } })
  const snapshot = WorkerModelSnapshotSchema.safeParse(
    (context.runContext as { workerModelSnapshot?: unknown } | undefined)?.workerModelSnapshot,
  )
  if (!snapshot.success) throw new Error('Worker admission requires the resolved parent model snapshot.')
  if ((parent.localInferenceBindingId || parent.provider === 'local/ollama') && snapshot.data.lane !== 'local') {
    throw new Error(
      'Local consent requires the actual admitted local model snapshot; no cloud substitution is allowed.',
    )
  }
  if (
    (parent.modelSubscriptionId || parent.provider?.startsWith('subscription/'))
    && snapshot.data.lane !== 'subscription'
  ) {
    throw new Error('A personal AI connection requires its actual admitted subscription snapshot.')
  }
  const policy = parent.toolPolicy
    ? await stripProtectedExplicitToolPolicy(context.prisma, parent.toolPolicy)
    : undefined
  const runTeamId = parent.systemManaged ? resolveRunTeamId(context) : null
  if (parent.systemManaged && !isSelectedTeam(runTeamId)) {
    throw new Error('A stored worker needs a team, and this conversation is not in one.')
  }
  const isCfoAdversarialReviewer = role === 'reviewer' && parent.systemSlug === 'cfo'
  const cfoReviewResolution = isCfoAdversarialReviewer && snapshot.data.lane === 'cloud'
    ? await resolveCfoReviewerModelSnapshot(context.prisma, {
        organizationId: context.channel.organizationId,
        teamId: parent.systemManaged ? runTeamId : parent.teamId,
        parentModelTier: parent.modelTier,
        parentSnapshot: snapshot.data,
      })
    : { model: snapshot.data, selection: null }
  const record = await context.prisma.$transaction(async (tx) => {
    const run = await assertGenericWorkerParent(tx, context.run.id)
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
    const model = cfoReviewResolution.model
    const capabilityIds = input.capabilityIds ?? [...TOOL_CATEGORIES.map((category) => category.id),
      'connected-apps', 'local-computers', 'deep-crm']
    const assignment = GenericWorkerAssignmentSchema.parse({
      version: 1, task, capabilityIds,
      expectedOutput: input.expectedOutput
        ?? 'Return the outcome, exact evidence references and unresolved requirements.',
      model, authorityAgentId: parent.id,
      executionIdentity: samePrincipal ? 'same_principal' : 'temporary_agent',
    })
    const child = samePrincipal ? parent : await tx.agent.create({ data: {
      agentKind: 'shared', delegationMode: 'none', effort: model.effort,
      model: model.model, modelSubscriptionId: null,
      name: `${parent.name} ${role} ${randomUUID().slice(0, 8)}`,
      organizationId: context.channel.organizationId, ownerUserId: parent.ownerUserId,
      // Core/document lineage stays at the original ordinary agent. The
      // invocation records the real supervisor, including nested workers.
      parentAgentId: parent.parentAgentId ?? parent.id,
      provider: model.provider, role, runLimits: parent.runLimits ?? Prisma.JsonNull,
      defaultRunCreditCap: parent.defaultRunCreditCap,
      surfacePolicy: 'shared', speakingStyle: parent.speakingStyle,
      systemManaged: false, visibility: parent.visibility,
      // A worker belongs with its agent; a system agent has no team of its
      // own, so its worker is the run's team's.
      teamId: parent.systemManaged ? runTeamId : parent.teamId, projectId: parent.projectId,
      systemPrompt: [
        `You are a temporary ${role} working for ${parent.name}.`,
        'Complete the assigned work and return evidence and source references. Your result returns automatically.',
        ...(isCfoAdversarialReviewer ? [
          CFO_ADVERSARIAL_REVIEWER_PROMPT,
          ...(!cfoReviewResolution.selection || !cfoReviewResolution.selection.crossFamily ? [
            'WARNING: No cross-family peer-weight model was configured in this team\'s residency; '
              + 'independent cross-family verification is NOT active.',
          ] : []),
          ...(cfoReviewResolution.selection ? [`Model diversity note: ${cfoReviewResolution.selection.reason}`] : []),
        ] : []),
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
      + 'Finish this turn when you need its result; '
      + 'your coordinator turn resumes automatically when all assignments settle. '
      + `Inspect this exact worker job: /admin/agents/${context.agentId}?tab=sub-agents&job=${record.rootRunId}. `
      + 'This worker is job history and does not change your configured specialist team.',
  }
}
