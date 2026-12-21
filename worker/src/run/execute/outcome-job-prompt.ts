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
  const effort = proposal ? [
    proposal.budget.maxCostCents === undefined ? '' : `$${(proposal.budget.maxCostCents / 100).toFixed(2)} USD`,
    proposal.budget.maxTokens === undefined ? '' : `${proposal.budget.maxTokens} tokens`,
    proposal.budget.maxToolCalls === undefined ? '' : `${proposal.budget.maxToolCalls} tool calls`,
  ].filter(Boolean).join('; ') : ''
  const agreedScope = job && proposal ? [
    `Approved outcome: ${job.outcome}`,
    `Status: ${job.status}. Resources: ${proposal.scope.resourceRefs.join('; ') || 'none listed'}.`,
    `Permitted actions: ${proposal.scope.allowedActions.join('; ') || 'none listed'}.`,
    `Job audience: ${proposal.scope.audience.kind}${proposal.scope.audience.kind === 'project'
      ? ` (${proposal.scope.audience.projectId})` : ''}.`,
    `Destination: ${proposal.scope.destination
      ? `${proposal.scope.destination.kind} ${proposal.scope.destination.ref}` : 'origin conversation'}.`,
    ...(proposal.scope.destination?.audience === 'team'
      ? ['Everyone on this team can read the Outbox drafts. Each send needs separate approval.'] : []),
    ...(proposal.scope.destination?.ref === 'clients_outbox' && proposal.scope.destination.audience !== 'team'
      ? ['Present a new setup for approval before using private sources in team-visible Outbox drafts.'] : []),
    `Deliverables: ${proposal.deliverables.join('; ') || 'none listed'}.`,
    ...(effort ? [`Suggested effort (advice, not a limit): ${effort}.`] : []),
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
  facts.hasStart ? 'For durable work use outcome_job_start here. Lead it or choose Delivery Manager.' : '',
  facts.jobId ? `Current outcome job: ${facts.jobId}.` : '',
  facts.hasOpen ? 'To continue, revise, inspect or save earlier work, outcome_job_open first. Reuse its id.' : '',
  facts.agreedScope ? 'Respect approved scope, audience, destination and live permissions. Revise before changing scope. Effort is advisory.' : '',
  // Once a job exists, the lead may need the full lifecycle. On a fresh request
  // start/open are the entry points; each subsequent tool also describes its step.
  ...(facts.jobId ? [
    facts.hasDiscover ? 'outcome_job_discover inspects entitled systems, agents and model profiles.' : '',
    facts.hasDesign ? 'outcome_job_design requests a bounded setup design from Agent Designer for the lead.' : '',
    facts.hasPropose ? 'outcome_job_propose submits a versioned team setup for one review.' : '',
    facts.hasPresent ? 'Present the exact revision here using outcome_job_present. On Edit, inspect eligible profiles and revise before acceptance.' : '',
    facts.hasArtifact ? 'Register verified deliverables and audience with outcome_job_artifact. A chat answer can suffice.' : '',
    facts.hasAccessBlock ? 'outcome_job_access_block checkpoints effects and the missing resource, id and operation. Resume only with verified access.' : '',
    facts.hasFinish ? 'Review delivery and outstanding items before outcome_job_finish. The result stays readable; execution ends.' : '',
    facts.hasStop ? 'On explicit stop or declined setup, outcome_job_stop in the original chat.' : '',
    facts.hasSaveTeam ? 'Use outcome_job_save_team only on request. Grants, inputs, results and schedules do not transfer.' : '',
  ] : [(facts.hasStart || facts.hasOpen) && facts.hasPropose ? 'Discover and design within entitlement; present one setup revision here for approval before work. Reuse approved scope and review delivery.' : '']),
].filter(Boolean).join('\n')
