import { z } from 'zod'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import { requireOutcomeJob } from '@nessie/team-admin'
import { OutcomeJobSetupProposalSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'
import { resolveRunTeamId } from '../pa-tools/access.js'

const OpenInput = z.object({ jobId: z.string().uuid().optional() }).strict()

export const readableOutcomeRun = async (
  context: BuiltinToolRuntimeContext, runId: string | null,
  viewer: { organizationId: string; userId: string },
) => {
  if (!await canUserReadRunDerivedRecord(context.prisma, {
    organizationId: viewer.organizationId, userId: viewer.userId, runId,
    readerTeamId: await resolveRunTeamId(context),
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
  })) {
    throw new Error('A source run for this job is no longer readable.')
  }
  const source = runId ? await context.prisma.run.findUnique({
    where: { id: runId }, select: {
      basisScopes: { select: { scopeType: true, scopeId: true } },
      triggerMessage: { select: {
        basisScopes: { select: { scopeType: true, scopeId: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
      } },
    },
  }) : null
  return { sourceBasis: [...(source?.basisScopes ?? []),
    ...(source?.triggerMessage?.basisScopes ?? [])],
  privateSources: source?.triggerMessage?.disclosureSources ?? [] }
}

export const readableOutcomeJob = async (context: BuiltinToolRuntimeContext, jobId: string) => {
  const { job, viewer } = await requireOutcomeJob(context.prisma, context.actorContext, jobId)
  if (job.originThreadId !== context.run.threadId) {
    throw new Error('This job belongs to another conversation.')
  }
  const source = await readableOutcomeRun(context, job.rootRunId, viewer)
  return { job, viewer, ...source }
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
        const { job, sourceBasis, privateSources, viewer } = await readableOutcomeJob(context, candidate.id)
        sink.add({ scopeType: 'user', scopeId: viewer.userId })
        sink.addAll(sourceBasis)
        for (const source of privateSources) sink.addPrivateConversationSource(source)
        choices.push({ jobId: job.id, title: job.title, status: job.status })
      } catch { /* Revoked or inaccessible jobs are absent from discovery. */ }
    }
    if (choices.length !== 1) return { toolName: 'outcome_job_open',
      inputSummary: 'jobs in this conversation',
      outputPreview: JSON.stringify({ choices, next: 'Choose the intended jobId from this list.' }) }
    jobId = choices[0]!.jobId
  }
  const { job, sourceBasis, privateSources, viewer } = await readableOutcomeJob(context, jobId)
  const revision = job.currentSetupRevisionId ? await context.prisma.outcomeJobSetupRevision.findFirst({
    where: { id: job.currentSetupRevisionId, outcomeJobId: job.id },
    select: { id: true, proposedByRunId: true, proposal: true },
  }) : null
  if (job.currentSetupRevisionId && !revision) throw new Error('The current setup revision is unavailable.')
  const revisionSource = revision ? await readableOutcomeRun(context, revision.proposedByRunId, viewer) : null
  const sink = requireConsumedSources(context)
  sink.add({ scopeType: 'user', scopeId: viewer.userId })
  sink.addAll(sourceBasis)
  for (const source of privateSources) sink.addPrivateConversationSource(source)
  if (revisionSource) {
    sink.addAll(revisionSource.sourceBasis)
    for (const source of revisionSource.privateSources) sink.addPrivateConversationSource(source)
  }
  await context.prisma.run.update({ where: { id: context.run.id }, data: { outcomeJobId: job.id } })
  if (context.runContext) context.runContext.run.outcomeJobId = job.id
  return { toolName: 'outcome_job_open', inputSummary: `jobId=${job.id}`,
    outputPreview: JSON.stringify({ jobId: job.id, title: job.title, outcome: job.outcome,
      status: job.status, leadAgentId: job.leadAgentId,
      currentSetupRevisionId: job.currentSetupRevisionId,
      approvedSetupRevisionId: job.approvedSetupRevisionId,
      ...(revision ? { currentSetup: {
        revisionId: revision.id, proposal: OutcomeJobSetupProposalSchema.parse(revision.proposal),
      } } : {}),
      next: 'Continue this job. A material setup change needs a new proposal and exact approval card.' }) }
}
