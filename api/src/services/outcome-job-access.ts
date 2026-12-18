import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { agentBrowserScope, browserTeamForChannel } from '@nessie/browser-cloud'
import { resolveExecutorAvailability, executorHumanAssignmentWhere,
  executorHumanOrganizationRole, executorInSelectedTeamWhere } from '@nessie/executor-manage'
import {
  fingerprintMcpToolDescriptor,
  isMcpRegistryRowExposed,
  loadMcpRunScopeContext,
  mcpToolDescriptorAnnotationsFromMetadata,
  type McpRunScopeContext,
} from '@nessie/mcp-manage'
import { ExecutorCapabilityDescriptorSchema, IMPLEMENTED_EXECUTOR_OPERATION_KEYS,
  type AuthorizedActionContext } from '@nessie/schemas'
import { claimOutcomeJobAccessContinuation, isProjectAccessibleToUser,
  OutcomeJobError, requireOutcomeJob } from '@nessie/team-admin'
import { canUserReadRunBasis } from './run-disclosure.js'
import { resumeSuspendedRun, ResumeRollback } from '@nessie/team-admin'
import { prepareCheckpointEvidence } from '@nessie/worker/checkpoint-admission'
import type { HumanAuthorityAdmission } from '@nessie/runtime'

type Db = Prisma.TransactionClient

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}

type Block = {
  agentId: string
  resourceKind: string
  resourceId: string
  toolId: string | null
  grantOperationKey: string | null
  runId: string | null
}

const verifyConnectorTool = async (
  tx: Db, context: AuthorizedActionContext, block: Block,
  run: { agentId: string }, scope: McpRunScopeContext,
): Promise<boolean> => {
  if (!block.toolId) return false
  const [agent, row, instance] = await Promise.all([
    tx.agent.findUnique({ where: { id: block.agentId }, select: { toolPolicy: true, agentKind: true } }),
    tx.toolRegistryEntry.findFirst({ where: { id: block.toolId, mcpInstanceId: block.resourceId,
      organizationId: context.tenant.organizationId, handlerKind: 'mcp', enabled: true, status: 'active' },
    include: { grants: { where: { agentId: block.agentId, roleId: null },
      select: { agentId: true, config: true, state: true } } } }),
    tx.mcpServerInstance.findFirst({ where: { id: block.resourceId,
      organizationId: context.tenant.organizationId, lifecycleState: 'active' },
    select: { scopeType: true, scopeId: true } }),
  ])
  if (!agent || !row || !instance) return false
  const transport = record(row.transportConfig)
  const name = typeof transport.toolName === 'string' ? transport.toolName
    : row.toolId.slice(row.toolId.lastIndexOf(':') + 1)
  if (!name) return false
  const fingerprint = fingerprintMcpToolDescriptor({
    annotations: mcpToolDescriptorAnnotationsFromMetadata(row.metadata),
    description: row.description,
    inputSchema: row.inputSchema,
    name,
    outputSchema: row.outputSchema,
  })
  const toolPolicy = record(agent.toolPolicy) as Record<string, boolean>
  return isMcpRegistryRowExposed(toolPolicy, row.id, instance, scope,
    row.metadata, row.grants, run.agentId, fingerprint)
}

const verifyExecutor = async (
  tx: Db, context: AuthorizedActionContext, outcomeJobId: string, block: Block,
  run: { thread: { channel: { projectId: string | null } } },
): Promise<boolean> => {
  const operationKey = block.grantOperationKey
  if (!operationKey || !IMPLEMENTED_EXECUTOR_OPERATION_KEYS.some((key) => key === operationKey)) return false
  const { viewer } = await requireOutcomeJob(tx, context, outcomeJobId)
  if (!await executorHumanOrganizationRole(tx, context.tenant.organizationId, context.actor.actorId, context)) {
    return false
  }
  const [executor, agent, logicalTool, projectEntitled] = await Promise.all([
    tx.executor.findFirst({ where: { id: block.resourceId,
      organizationId: context.tenant.organizationId, removedAt: null,
      AND: [await executorInSelectedTeamWhere(tx, context.tenant)] },
    include: { capabilityRevisions: { orderBy: { revision: 'desc' }, take: 1 },
      operationGrants: { where: { agentId: block.agentId, operationKey }, take: 1 },
      privateAssignments: { where: { OR: [
        executorHumanAssignmentWhere(context.actor.actorId, context),
        { principalKind: 'agent', agentId: block.agentId },
      ] } } } }),
    tx.agent.findUnique({ where: { id: block.agentId }, select: { toolPolicy: true } }),
    tx.toolRegistryEntry.findFirst({ where: { organizationId: context.tenant.organizationId,
      scopeKey: 'executor', toolId: `executor.${operationKey}`, enabled: true }, select: { id: true } }),
    run.thread.channel.projectId
      ? isProjectAccessibleToUser(tx, viewer, run.thread.channel.projectId)
      : Promise.resolve(false),
  ])
  if (!executor || !agent) return false
  const latest = executor.capabilityRevisions[0]
  const descriptor = latest ? ExecutorCapabilityDescriptorSchema.safeParse(latest.descriptor) : null
  const humanPrivateAssignment = executor.privateAssignments.find(
    (assignment) => assignment.principalKind === 'user' && assignment.userId === context.actor.actorId,
  )
  const scope = executor.scopeKind === 'private'
    ? { kind: 'private' as const, agentAssigned: executor.privateAssignments.some(
      (assignment) => assignment.principalKind === 'agent' && assignment.agentId === block.agentId),
    humanAssignment: humanPrivateAssignment?.role ?? 'none' as const }
    : executor.scopeKind === 'project'
      ? { kind: 'project' as const, humanProjectEntitled: projectEntitled,
        runProjectMatches: run.thread.channel.projectId === executor.projectId }
      : { kind: 'organization' as const, humanOrganizationEntitled: true }
  return resolveExecutorAvailability({
    descriptorApproved: Boolean(latest?.reviewStatus === 'active' && descriptor?.success),
    executorStatus: executor.status,
    localPolicyAllows: Boolean(descriptor?.success && descriptor.data.operationKeys.some(
      (key) => key === operationKey)),
    logicalToolAllowed: Boolean(logicalTool && record(agent.toolPolicy)[logicalTool.id] === true),
    operationGrantState: executor.operationGrants[0]?.state ?? null,
    ownerPaused: executor.ownerPausedAt !== null,
    scope,
  }).available
}

/**
 * A browser access wait is met once this person has signed in to the session
 * it names. The wait's `resourceId` is the model's to name, so it counts only
 * for a session the waiting run could open: in the team its conversation
 * resolves to (`browserTeamForChannel`: its project's), the team session or
 * this person's own personal session there.
 */
export const browserAccessWaitMet = async (
  tx: Db,
  input: {
    agentBrowserId: string
    channelId: string
    organizationId: string
    userId: string
  },
): Promise<boolean> => {
  const teamId = await browserTeamForChannel(tx, {
    channelId: input.channelId,
    organizationId: input.organizationId,
  })
  if (!teamId) return false
  return await tx.agentBrowserLogin.count({ where: {
    agentBrowserId: input.agentBrowserId,
    userId: input.userId,
    agentBrowser: {
      organizationId: input.organizationId,
      status: 'active',
      OR: [
        agentBrowserScope({ teamId, principalUserId: null }),
        agentBrowserScope({ teamId, principalUserId: input.userId }),
      ],
    },
  } }) > 0
}

/** Exact grant check and existing checkpoint claim share one transaction. */
export const resumeOutcomeJobAccess = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  blockId: string, admission?: HumanAuthorityAdmission,
) => claimOutcomeJobAccessContinuation(prisma, context, outcomeJobId, blockId, {
  prepareEvidence: prepareCheckpointEvidence(prisma, admission),
  verify: async (tx, block) => {
    if (!block.runId) return false
    const selectedTeamId = selectedTeamIdOf(context.tenant)
    const run = await tx.run.findFirst({ where: { id: block.runId,
      outcomeJobId, agentId: block.agentId, status: 'waiting_input',
      thread: { channel: { organizationId: context.tenant.organizationId,
        ...channelInTeamWhere(selectedTeamId, teamViewerOf(context)) } } },
    select: { id: true, agentId: true, threadId: true, thread: { select: {
      channelId: true, channel: { select: { projectId: true, teamId: true } },
    } } } })
    const { viewer } = await requireOutcomeJob(tx, context, outcomeJobId)
    if (!run || !await canUserReadRunBasis(tx, { organizationId: context.tenant.organizationId,
      runId: run.id, userId: context.actor.actorId,
      uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: viewer.entitlements })) return false
    if (block.resourceKind === 'connector_tool') {
      const agent = await tx.agent.findUnique({ where: { id: block.agentId },
        select: { agentKind: true } })
      if (!agent) return false
      const scope = await loadMcpRunScopeContext(prisma, context, {
        agentKind: agent.agentKind === 'personal_assistant' ? 'personal_assistant' : 'shared',
        channelId: run.thread.channelId,
        selectedTeamId,
      })
      return verifyConnectorTool(tx, context, block, run, scope)
    }
    if (block.resourceKind === 'executor') return verifyExecutor(tx, context, outcomeJobId, block, run)
    if (block.resourceKind === 'browser') {
      return browserAccessWaitMet(tx, {
        agentBrowserId: block.resourceId,
        channelId: run.thread.channelId,
        organizationId: context.tenant.organizationId,
        userId: context.actor.actorId,
      })
    }
    return false
  },
  resume: async (tx, block, admitNarrative) => {
    if (!block.runId) throw new OutcomeJobError('OUTCOME_JOB_RUN_INVALID', 'Blocked run is missing.', 409)
    const run = await tx.run.findUnique({ where: { id: block.runId },
      select: { triggerMessageId: true, threadId: true } })
    if (!run?.triggerMessageId) throw new OutcomeJobError('OUTCOME_JOB_RUN_INVALID', 'Blocked input is missing.', 409)
    const checkpoint = await tx.runCheckpoint.findUnique({
      where: { runId: block.runId }, select: { id: true, note: true, reason: true, consumedByRunId: true },
    })
    if (!checkpoint || checkpoint.reason !== 'access_required' || checkpoint.consumedByRunId) {
      throw new OutcomeJobError('OUTCOME_JOB_CHECKPOINT_INVALID', 'The access wait has no resumable checkpoint.', 409)
    }
    const effects = Array.isArray(block.completedEffects)
      ? block.completedEffects.filter((effect): effect is string => typeof effect === 'string') : []
    await tx.runCheckpoint.update({ where: { id: checkpoint.id }, data: {
      note: `${checkpoint.note}\n\nAccess wait ${block.id} is resolved. `
        + `Resume operation ${block.operationKey} (${block.operation}; ${block.resourceRef}). `
        + `Previously completed effects reported for this operation: ${JSON.stringify(effects)}. `
        + 'Check the existing tool effect ledger before any repeated write.',
    } })
    const resumed = await resumeSuspendedRun(tx, {
      admitNarrative, eventPayload: { outcomeAccessBlockId: block.id,
        completedEffects: block.completedEffects as Prisma.InputJsonValue,
        operationKey: block.operationKey },
      interactive: false, organizationId: context.tenant.organizationId,
      queueKeyPrefix: 'outcome-access', resumeActorContext: context,
      resumedByUserId: context.actor.actorId,
      runId: block.runId, suspendedStatus: 'waiting_input', triggerMessageId: run.triggerMessageId,
    })
    return resumed
  },
}).catch(error => {
  if (error instanceof ResumeRollback && error.reason === 'invalid_resume_state') {
    throw new OutcomeJobError('OUTCOME_JOB_CHECKPOINT_INVALID', 'The access wait has no resumable checkpoint.', 409)
  }
  throw error
})
