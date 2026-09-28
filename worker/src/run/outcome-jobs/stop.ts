import { z } from 'zod'
import { stopOutcomeJob } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'
import { readableOutcomeJob } from './open.js'

const StopInput = z.object({ jobId: z.string().uuid() }).strict()

export const runOutcomeJobStopTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { jobId } = StopInput.parse(input)
  if (!context.run.interactive || context.actorContext.actor.actorType !== 'user') {
    throw new Error('Only the requester’s live turn can stop this job.')
  }
  const current = await context.prisma.run.findUniqueOrThrow({
    where: { id: context.run.id }, select: { outcomeJobId: true },
  })
  if (current.outcomeJobId && current.outcomeJobId !== jobId) {
    throw new Error('This run is working on another outcome job.')
  }
  const readable = await readableOutcomeJob(context, jobId)
  const sink = requireConsumedSources(context)
  sink.add({ scopeType: 'user', scopeId: readable.viewer.userId })
  sink.addAll(readable.sourceBasis)
  for (const source of readable.privateSources) sink.addPrivateConversationSource(source)
  const job = await stopOutcomeJob(context.prisma, context.actorContext, jobId)
  return { toolName: 'outcome_job_stop', inputSummary: `jobId=${jobId}`,
    outputPreview: JSON.stringify({ jobId, status: job.status,
      next: 'The job and its pending branches are stopped. Report this in the original conversation.' }) }
}
