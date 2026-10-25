import { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, GenericWorkerAssignmentSchema, GenericWorkerResultSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'
import { requireConsumedSources } from './pa-tools/tool-message-basis.js'
import { lockDelegationJob } from './delegation/records.js'
import { workerReceiptPlatformDetails } from './worker-receipt-platform.js'
import { workerReportEvidenceInstruction } from './worker-report-contract.js'

/** Platform checks exact scoped receipts; the worker never supplies usage or provenance. */
export const runWorkerReportTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  requireConsumedSources(context)
  const parsed = GenericWorkerResultSchema.safeParse(args)
  if (!parsed.success) {
    const issues = parsed.error.issues.map(issue => `${issue.path.join('.') || 'root'}:${issue.code}`).join(', ')
    throw new Error(`Invalid worker_report structure (${issues}). ${workerReportEvidenceInstruction(context.run.id)}`)
  }
  const result = parsed.data
  const record = await context.prisma.agentDelegation.findFirstOrThrow({
    where: { targetRunId: context.run.id, targetAgentId: context.agentId, kind: 'temporary',
      organizationId: context.channel.organizationId, status: { in: ['working', 'awaiting_input'] } },
  })
  const assignment = GenericWorkerAssignmentSchema.parse(record.workerAssignment)
  await context.prisma.$transaction(async (tx) => {
    await lockDelegationJob(tx, record.rootRunId)
    const current = await tx.agentDelegation.findUniqueOrThrow({ where: { id: record.id } })
    if (current.targetRunId !== context.run.id || current.status === 'cancelled') {
      throw new Error('Worker was cancelled or resumed.')
    }
    for (const evidence of result.evidence) {
      const attachment = evidence.kind === 'artifact' ? await tx.attachment.findFirst({
        where: { id: evidence.id, organizationId: record.organizationId }, select: { messageId: true },
      }) : null
      const valid = evidence.kind === 'tool_call'
        ? await tx.toolCall.count({ where: { id: evidence.id, runId: context.run.id,
          endedAt: { not: null }, success: true } })
        : evidence.kind === 'run'
          ? Number(evidence.id === context.run.id)
          : evidence.kind === 'message'
            ? await tx.message.count({ where: { id: evidence.id, threadId: context.run.threadId } })
            : attachment?.messageId ? await tx.message.count({ where: {
              id: attachment.messageId, threadId: context.run.threadId,
            } }) : 0
      if (!valid) throw new Error(`Worker evidence is unavailable in this assignment: ${evidence.kind} ${evidence.id}. `
        + workerReportEvidenceInstruction(context.run.id))
    }
    if (result.state === 'complete' && !result.evidence.length) {
      throw new Error('Completion needs exact persisted evidence; an answer may cite its own run.')
    }
    const waits = await tx.agentCard.count({ where: { waitRunId: context.run.id, status: 'open' } })
    if (result.state === 'complete' && waits) throw new Error('A required worker question or login remains unresolved.')
    if (result.state === 'waiting' && !waits) throw new Error('Register the exact question/login wait before reporting waiting.')
    if (result.state === 'needs_capability' && !result.missingCapabilityIds.length) {
      throw new Error('needs_capability must name exact catalogue ids required to continue.')
    }
    const platform = await workerReceiptPlatformDetails(tx, context.run.id, record.id,
      AuthorizedActionContextSchema.parse(record.actorContext).tenant.teamId)
    await tx.agentDelegation.update({ where: { id: record.id }, data: {
      workerResult: { ...result, provenance: { assignmentId: record.id, runId: context.run.id,
        rootRunId: record.rootRunId, model: assignment.model },
      ...platform } as Prisma.InputJsonValue,
      resultText: result.summary,
      resultDisclosureBasis: context.consumedSources!.list() as Prisma.InputJsonValue,
      resultPrivateSources: context.consumedSources!.privateConversationSources() as Prisma.InputJsonValue,
    } })
  })
  return { toolName: 'worker_report', inputSummary: result.state,
    outputPreview: `Worker ${record.id} outcome recorded: ${result.state}.`,
    ...(result.state === 'needs_capability' ? { pendingInput: { workerAssignmentId: record.id } } : {}),
  }
}
