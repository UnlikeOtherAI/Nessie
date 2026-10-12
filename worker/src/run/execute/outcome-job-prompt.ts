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
    `Suggested effort: ${proposal.budget.maxCostCents === undefined ? '' : `$${(proposal.budget.maxCostCents / 100).toFixed(2)} USD; `}`
      + `${proposal.budget.maxTokens === undefined ? '' : `${proposal.budget.maxTokens} tokens; `}`
      + `${proposal.budget.maxToolCalls === undefined ? '' : `${proposal.budget.maxToolCalls} tool calls`}.`,
    'Judge each action against this agreed scope and the live permission for its resource. '
      + 'Ask for a focused revision before a material scope, audience, destination change. Effort targets are suggestions; continue authorized work needed to finish.',
  ].join('\n') : null
  return {
    hasStart: toolIds.has('outcome_job_start'), hasOpen: toolIds.has('outcome_job_open'),
    hasDiscover: toolIds.has('outcome_job_discover'),
    hasDesign: toolIds.has('outcome_job_design'), hasPropose: toolIds.has('outcome_job_propose'),
    hasPresent: toolIds.has('outcome_job_present'), hasArtifact: toolIds.has('outcome_job_artifact'),
    hasAccessBlock: toolIds.has('outcome_job_access_block'), hasFinish: toolIds.has('outcome_job_finish'),
    hasStop: toolIds.has('outcome_job_stop'),
    hasSaveTeam: toolIds.has('outcome_job_save_team'),
    jobId, agreedScope,
  }
}

export type OutcomeJobPromptFacts = Awaited<ReturnType<typeof loadOutcomeJobPromptFacts>>

export const buildOutcomeJobPromptBlock = (facts: OutcomeJobPromptFacts): string => [
  'Outcome-led work: decide from the request whether durable coordination would help. '
    + 'When it would, outcome_job_start keeps the job in this conversation and lets you choose yourself '
    + 'or Delivery Manager as accountable lead. Do not start a duplicate job for a continuation.',
  facts.jobId ? `Current outcome job: ${facts.jobId}.` : '',
  facts.hasOpen ? 'On a later human request to continue, revise, inspect or save a job in '
    + 'this conversation, use outcome_job_open first. It lists still-readable jobs or attaches the exact '
    + 'job to this run; use the selected id for subsequent job tools. Do not create a duplicate job.' : '',
  facts.agreedScope ?? '',
  facts.hasDiscover ? 'Use outcome_job_discover for the requester’s entitled systems, '
    + 'existing agents and eligible curated model profiles before designing setup. It is a read only.' : '',
  facts.hasDesign ? 'Use outcome_job_design for a bounded Agent Designer proposal when '
    + 'new capabilities or team setup need design; it returns to the lead without user handoff.' : '',
  facts.hasPropose ? 'A new team requires one concrete setup and budget review. '
    + 'outcome_job_propose saves the immutable plan. In the original conversation it presents the '
    + 'review card; a background lead returns the revision for the front door to present.' : '',
  facts.hasPresent ? 'When a background lead returns a revision, use outcome_job_present '
    + 'here to show its exact Accept/Edit/Decline card. On Edit, inspect eligible profile choices and '
    + 'ask the lead/Designer for a revised plan. The prepared Accept action applies the exact revision.' : '',
  facts.hasArtifact ? 'Use outcome_job_artifact for a durable resource only when its '
    + 'identity and intended audience can be verified. A concise answer in this conversation can '
    + 'also complete a job without a separate artifact.' : '',
  facts.hasAccessBlock ? 'When a specific permitted operation lacks live access, '
    + 'record its exact resource kind, id and operation with outcome_job_access_block. Keep any '
    + 'completed effects in its checkpoint; resume only after the normal permission resolver verifies access.' : '',
  facts.hasFinish ? 'Use outcome_job_finish only after reviewing whether the agreed '
    + 'outcome was delivered and naming any unfinished item. Completion ends new execution authority '
    + 'but keeps the verified result readable for its requester.' : '',
  facts.hasStop ? 'When the requester declines setup or explicitly stops unfinished work, '
    + 'use outcome_job_stop for the selected job in this original conversation. Do not infer this from '
    + 'word matching; judge the person’s meaning.' : '',
  facts.hasSaveTeam ? 'Only when the requester asks to keep the approved team for future '
    + 'work, use outcome_job_save_team. A saved team does not inherit job results, '
    + 'private inputs, access grants or a recurring schedule.' : '',
].filter(Boolean).join('\n')
