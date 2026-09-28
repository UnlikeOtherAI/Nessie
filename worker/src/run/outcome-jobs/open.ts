import { z } from 'zod'
import { resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { requireOutcomeJob } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'

const OpenInput = z.object({ jobId: z.string().uuid().optional() }).strict()

export const readableOutcomeJob = async (context: BuiltinToolRuntimeContext, jobId: string) => {
  const { job, viewer } = await requireOutcomeJob(context.prisma, context.actorContext, jobId)
  if (job.originThreadId !== context.run.threadId) {
    throw new Error('This job belongs to another conversation.')
  }
  const source = job.rootRunId ? await context.prisma.run.findUnique({
    where: { id: job.rootRunId }, select: { basisScopes: { select: { scopeType: true, scopeId: true } } },
  }) : null
  if (job.rootRunId && !source) throw new Error('The job source is unavailable.')
  const disclosureViewer = await resolveDisclosureViewer(context.prisma, viewer.organizationId,
    viewer.userId, { uoaIdentity: context.actorContext.actionContext.uoaIdentity })
  if (!viewerSatisfiesBasis(source?.basisScopes ?? [], disclosureViewer)) {
    throw new Error('The job source is no longer readable.')
  }
  return { job, sourceBasis: source?.basisScopes ?? [], viewer }
}

/** A later human turn can explicitly reopen its own job without creating another one. */
export const runOutcomeJobOpenTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = OpenInput.parse(input)
  if (!context.run.interactive || context.actorContext.actor.actorType !== 'user') {
    throw new Error('Reopen a job from the requester’s live conversation.')
  }
  const current = await context.prisma.run.findUniqueOrThrow({
    where: { id: context.run.id }, select: { outcomeJobId: true },
  })
  if (current.outcomeJobId && args.jobId && current.outcomeJobId !== args.jobId) {
    throw new Error('This run is already working on another job.')
  }
  let jobId = args.jobId ?? current.outcomeJobId
  if (!jobId) {
    const candidates = await context.prisma.outcomeJob.findMany({
      where: { originThreadId: context.run.threadId,
        requesterUserId: context.actorContext.actor.actorId,
        organizationId: context.channel.organizationId },
      select: { id: true }, orderBy: { createdAt: 'desc' }, take: 20,
    })
    const choices: Array<{ jobId: string; title: string; status: string }> = []
    const sink = requireConsumedSources(context)
    for (const candidate of candidates) {
      try {
        const { job, sourceBasis, viewer } = await readableOutcomeJob(context, candidate.id)
        sink.add({ scopeType: 'user', scopeId: viewer.userId })
        sink.addAll(sourceBasis)
        choices.push({ jobId: job.id, title: job.title, status: job.status })
      } catch { /* Revoked or inaccessible jobs are absent from discovery. */ }
    }
    if (choices.length !== 1) return { toolName: 'outcome_job_open',
      inputSummary: 'jobs in this conversation',
      outputPreview: JSON.stringify({ choices, next: 'Choose the intended jobId from this list.' }) }
    jobId = choices[0]!.jobId
  }
  const { job, sourceBasis, viewer } = await readableOutcomeJob(context, jobId)
  const sink = requireConsumedSources(context)
  sink.add({ scopeType: 'user', scopeId: viewer.userId })
  sink.addAll(sourceBasis)
  await context.prisma.run.update({ where: { id: context.run.id }, data: { outcomeJobId: job.id } })
  if (context.runContext) context.runContext.run.outcomeJobId = job.id
  return { toolName: 'outcome_job_open', inputSummary: `jobId=${job.id}`,
    outputPreview: JSON.stringify({ jobId: job.id, title: job.title, outcome: job.outcome,
      status: job.status, leadAgentId: job.leadAgentId,
      currentSetupRevisionId: job.currentSetupRevisionId,
      approvedSetupRevisionId: job.approvedSetupRevisionId,
      next: 'Continue this job. A material setup change needs a new proposal and exact approval card.' }) }
}
