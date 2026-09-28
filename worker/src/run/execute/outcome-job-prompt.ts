import type { PrismaClient } from '@prisma/client'
import { OutcomeJobSetupProposalSchema } from '@nessie/schemas'

/** The accepted semantic scope follows every job run, including continuations and temporary branches. */
export const loadOutcomeJobPromptFacts = async (
  prisma: PrismaClient, jobId: string | null | undefined, toolIds: ReadonlySet<string>,
) => {
  const job = jobId ? await prisma.outcomeJob.findUnique({
    where: { id: jobId }, select: { title: true, outcome: true, approvedSetupRevisionId: true,
      status: true },
  }) : null
  const revision = job?.approvedSetupRevisionId
    ? await prisma.outcomeJobSetupRevision.findUnique({
        where: { id: job.approvedSetupRevisionId }, select: { proposal: true },
      }) : null
  const proposal = revision ? OutcomeJobSetupProposalSchema.parse(revision.proposal) : null
  const agreedScope = job && proposal ? [
    `Approved outcome: ${job.outcome}`,
    `Status: ${job.status}. Resources: ${proposal.scope.resourceRefs.join('; ') || 'none listed'}.`,
    `Permitted actions: ${proposal.scope.allowedActions.join('; ') || 'none listed'}.`,
    `Audience: ${proposal.scope.audience.kind}${proposal.scope.audience.kind === 'project'
      ? ` (${proposal.scope.audience.projectId})` : ''}.`,
    `Destination: ${proposal.scope.destination
      ? `${proposal.scope.destination.kind} ${proposal.scope.destination.ref}` : 'origin conversation'}.`,
    `Deliverables: ${proposal.deliverables.join('; ') || 'none listed'}.`,
    `Budget: ${proposal.budget.maxCostCents === undefined ? '' : `$${(proposal.budget.maxCostCents / 100).toFixed(2)} USD; `}`
      + `${proposal.budget.maxTokens === undefined ? '' : `${proposal.budget.maxTokens} tokens; `}`
      + `${proposal.budget.maxToolCalls === undefined ? '' : `${proposal.budget.maxToolCalls} tool calls`}.`,
    'Judge each action against this agreed scope and the live permission for its resource. '
      + 'Ask for a focused revision before a material scope, audience, destination or budget change.',
  ].join('\n') : null
  return {
    hasStart: toolIds.has('outcome_job_start'), hasOpen: toolIds.has('outcome_job_open'),
    hasDiscover: toolIds.has('outcome_job_discover'),
    hasDesign: toolIds.has('outcome_job_design'), hasPropose: toolIds.has('outcome_job_propose'),
    hasPresent: toolIds.has('outcome_job_present'), hasArtifact: toolIds.has('outcome_job_artifact'),
    hasAccessBlock: toolIds.has('outcome_job_access_block'), hasFinish: toolIds.has('outcome_job_finish'),
    hasSaveTeam: toolIds.has('outcome_job_save_team'),
    jobId, agreedScope,
  }
}
