import { Prisma, type PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, GenericWorkerAssignmentSchema } from '@nessie/schemas'
import { prepareCheckpointEvidence } from '../checkpoint-admission.js'
import { resumeSuspendedRun } from '@nessie/team-admin'
import { assertGenericWorkerParent } from './generic-worker-assignment.js'
import { effectiveUserIdOfActor } from './pa-tools/access.js'
import { revalidateSpecialist } from './delegation/dispatch.js'
import { delegationLineage, assertDelegationLineageReadable, lockDelegationJob, prepareDelegationViewer } from './delegation/records.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

/** Extend the same parked assignment; one checkpoint claim owns its browser and queue continuation. */
export const extendGenericWorkerAssignment = async (
  context: BuiltinToolRuntimeContext, input: { assignmentId: unknown; capabilityIds?: unknown },
): Promise<ToolExecutionResult> => {
  if (typeof input.assignmentId !== 'string') throw new Error('assignmentId must name an existing worker assignment.')
  const source = await context.prisma.agentDelegation.findUniqueOrThrow({ where: { id: input.assignmentId } })
  const prepared = await revalidateSpecialist(context.prisma, source,
    { humanAuthority: context.humanAuthorityAdmission })
  const sourceActor = source.requestingUserId ? await prepareDelegationViewer({
    actorContext: AuthorizedActionContextSchema.parse(source.actorContext),
    humanAuthorityAdmission: context.humanAuthorityAdmission }) : undefined
  await assertDelegationLineageReadable(context.prisma, source, delegationLineage(source),
    { humanAuthority: context.humanAuthorityAdmission })
  const admitNarrative = source.targetRunId
    ? await prepareCheckpointEvidence(context.prisma, context.humanAuthorityAdmission)(source.targetRunId,
      AuthorizedActionContextSchema.parse(source.actorContext)) : undefined
  const resumed = await context.prisma.$transaction(async (tx) => {
    const parent = await assertGenericWorkerParent(tx, context.run.id)
    if (parent.cancelRequestedAt || parent.status === 'cancelled') throw new Error('The coordinator was cancelled.')
    const record = await tx.agentDelegation.findFirstOrThrow({ where: {
      id: input.assignmentId as string, organizationId: context.channel.organizationId,
      coordinatorAgentId: context.agentId, rootRunId: parent.delegationRootRunId ?? parent.id,
    } })
    if (record.requestingUserId && effectiveUserIdOfActor(context.actorContext) !== record.requestingUserId) {
      throw new Error('Only the original assignment principal may extend its discovery scope.')
    }
    const result = record.workerResult as { state?: string; missingCapabilityIds?: string[] } | null
    if (record.status !== 'awaiting_input' || result?.state !== 'needs_capability' || !record.targetRunId) {
      throw new Error('Only an exact parked needs_capability assignment may be extended.')
    }
    const assignment = GenericWorkerAssignmentSchema.parse(record.workerAssignment)
    if (!Array.isArray(input.capabilityIds) || !input.capabilityIds.length
      || input.capabilityIds.some((id) => typeof id !== 'string' || !result.missingCapabilityIds?.includes(id))) {
      throw new Error('Extend only exact capability ids requested by this assignment.')
    }
    const extended = GenericWorkerAssignmentSchema.parse({ ...assignment,
      capabilityIds: [...new Set([...assignment.capabilityIds, ...input.capabilityIds])] })
    const target = await tx.run.findUniqueOrThrow({ where: { id: record.targetRunId } })
    if (!target.triggerMessageId) throw new Error('The original worker input is unavailable.')
    const resumedRun = await resumeSuspendedRun(tx, {
      admitNarrative: target.id === source.targetRunId ? admitNarrative : undefined,
      organizationId: record.organizationId, runId: target.id, suspendedStatus: 'waiting_input',
      triggerMessageId: target.triggerMessageId, interactive: false, resumedByUserId: null,
      resumeActorContext: AuthorizedActionContextSchema.parse(record.actorContext),
      queueKeyPrefix: 'run:worker-capability',
      eventPayload: { workerAssignmentId: record.id, capabilityIds: extended.capabilityIds,
        ...(record.workerResult === null ? {} : { previousWorkerReceipt: record.workerResult }) },
      entitledToClaim: async () => {
        await revalidateSpecialist(tx as unknown as PrismaClient, record, { prepared })
        await assertDelegationLineageReadable(tx as unknown as PrismaClient, record, delegationLineage(record),
          { sourceActor })
        return true
      },
    })
    await lockDelegationJob(tx, record.rootRunId)
    await tx.agentDelegation.update({ where: { id: record.id }, data: {
      workerAssignment: extended as Prisma.InputJsonValue, workerResult: Prisma.DbNull,
      parentRunId: parent.id, returnThreadId: context.run.threadId,
      deliveredAt: null, finishedAt: null, resultText: null,
    } })
    return { ...resumedRun, assignmentId: record.id }
  })
  if (context.runContext) context.runContext.run.delegationAwaitingResults = true
  return { toolName: 'spawn_subtask', inputSummary: resumed.assignmentId,
    outputPreview: JSON.stringify({ ...resumed, status: 'resumed',
      note: 'Discovery extended on the same assignment. Model, principal, task and permissions are unchanged.' }) }
}
