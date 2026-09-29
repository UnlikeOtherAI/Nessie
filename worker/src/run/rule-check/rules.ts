import { excerpt } from '@deep/agent'
import {
  OutcomeJobSetupProposalSchema,
  RULE_CHECK_MAX_RULES,
  RULE_CHECK_RULE_MAX_CHARS,
  splitRuleText,
  type RuleSource,
} from '@nessie/schemas'

import { getTaskChecklist } from '@nessie/team-admin'

import { readableOutcomeJob } from '../outcome-jobs/open.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from '../pa-tools/knowledge-basis.js'
import { loadReadableVersion, openReadablePage, versionPlainText } from '../pa-tools/knowledge-page-gate.js'
import { projectTicketFor, recordProjectRead } from '../pa-tools/ticket-context.js'
import { resolveTicketMember } from '../pa-tools/ticket-member.js'
import { requireConsumedSources } from '../pa-tools/tool-message-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { RuleToCheck } from './judge.js'

/**
 * The seven rule sources of `rule_check` (docs/standards/rule-checks.md →
 * "Rules"), each read through the gate its own read takes, split
 * structurally — list items, numbered items, blank-line paragraphs — never by
 * meaning, cut to 600 characters with the marker, numbered `r1..rN`.
 */

export class RuleSourceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuleSourceError'
  }
}

type Gathered = { source: string; text: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const fromPage = async (context: BuiltinToolRuntimeContext, pageId: string): Promise<Gathered[]> => {
  const readable = await openReadablePage(context, pageId)
  if ('refused' in readable) throw new RuleSourceError(`The rules page could not be read: ${readable.refused}`)
  const versionId = readable.page.publishedVersionId || readable.page.latestVersion?.id
  if (!versionId) throw new RuleSourceError('The rules page has no readable version yet.')
  const version = await loadReadableVersion(context, readable, versionId)
  if ('refused' in version) throw new RuleSourceError(`The rules page could not be read: ${version.refused}`)
  recordKnowledgeSpaceRead(context, [readable.space])
  recordKnowledgeVersionRead(context, version)
  const text = await versionPlainText(context, version)
  return splitRuleText(text).map((rule) => ({ source: `page “${readable.page.title}”`, text: rule }))
}

const fromTicket = async (context: BuiltinToolRuntimeContext, taskId: string): Promise<Gathered[]> => {
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, taskId)
  recordProjectRead(context, member, ticket.projectId!)
  const checklist = await getTaskChecklist(context.prisma, { organizationId: member.organizationId, taskId: ticket.id })
  return [
    ...splitRuleText(ticket.detail ?? '').map((text) => ({ source: 'the ticket’s detail', text })),
    ...(checklist?.steps ?? []).map((step) => ({
      source: 'the ticket’s checklist', text: `${step.title}: ${step.instructions}`.trim(),
    })),
  ]
}

const fromRoom = async (context: BuiltinToolRuntimeContext): Promise<Gathered[]> => {
  const channel = await context.prisma.channel.findUnique({
    where: { id: context.channel.id },
    select: { decisionPolicy: true, description: true, topic: true },
  })
  if (!channel) return []
  const policy = isRecord(channel.decisionPolicy) && typeof channel.decisionPolicy.instructions === 'string'
    ? channel.decisionPolicy.instructions
    : ''
  return [
    ...splitRuleText(policy).map((text) => ({ source: 'the room’s rules', text })),
    ...splitRuleText(channel.topic ?? '').map((text) => ({ source: 'the room’s topic', text })),
    ...splitRuleText(channel.description ?? '').map((text) => ({ source: 'the room’s description', text })),
  ]
}

/** The run's pinned AGENTS.md (the identity core document), else the agent's stored prompt. */
const fromAgent = (context: BuiltinToolRuntimeContext): Gathered[] => {
  const identity = context.runContext?.coreDocuments?.find((document) => document.role === 'identity')?.markdown
  const text = identity ?? context.runContext?.agent.systemPrompt ?? ''
  return splitRuleText(text).map((rule) => ({ source: 'your instructions', text: rule }))
}

const fromSkill = async (context: BuiltinToolRuntimeContext, skillId: string): Promise<Gathered[]> => {
  const skill = await context.prisma.skill.findFirst({
    where: { id: skillId, organizationId: context.channel.organizationId, archivedAt: null },
    select: { name: true, rules: true },
  })
  if (!skill) throw new RuleSourceError('That skill is not in this organisation’s directory.')
  return skill.rules.map((text) => ({ source: `skill “${skill.name}”`, text }))
}

/** The job's own gate (this conversation's job, its requester's reach); the sink entered as `outcome_job_open` does. */
const fromOutcomeJob = async (context: BuiltinToolRuntimeContext, outcomeJobId: string): Promise<Gathered[]> => {
  let opened
  try {
    opened = await readableOutcomeJob(context, outcomeJobId)
  } catch (error) {
    throw new RuleSourceError(`The outcome job could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  const { job, sourceBasis, privateSources, viewer } = opened
  const sink = requireConsumedSources(context)
  sink.add({ scopeId: viewer.userId, scopeType: 'user' })
  sink.addAll(sourceBasis)
  for (const source of privateSources) sink.addPrivateConversationSource(source)
  const revision = job.approvedSetupRevisionId ? await context.prisma.outcomeJobSetupRevision.findFirst({
    where: { id: job.approvedSetupRevisionId, outcomeJobId: job.id }, select: { proposal: true },
  }) : null
  const proposal = OutcomeJobSetupProposalSchema.safeParse(revision?.proposal)
  if (!proposal.success) throw new RuleSourceError('That outcome job has no accepted proposal to check against.')
  return [
    ...proposal.data.deliverables.map((text) => ({ source: `outcome job “${job.title}”: deliverable`, text })),
    ...proposal.data.scope.allowedActions.map((text) => ({ source: `outcome job “${job.title}”: allowed action`, text })),
  ]
}

export type ResolvedRules = { rules: RuleToCheck[]; sources: string[] }

/** Every rule the sources give, in source order, bounded and numbered. */
export const resolveRules = async (context: BuiltinToolRuntimeContext, source: RuleSource): Promise<ResolvedRules> => {
  const gathered: Gathered[] = []
  const sources: string[] = []
  if (source.text?.trim()) {
    sources.push('text')
    gathered.push(...splitRuleText(source.text).map((text) => ({ source: 'given', text })))
  }
  if (source.pageId) { sources.push('page'); gathered.push(...await fromPage(context, source.pageId)) }
  if (source.ticketId) { sources.push('ticket'); gathered.push(...await fromTicket(context, source.ticketId)) }
  if (source.room) { sources.push('room'); gathered.push(...await fromRoom(context)) }
  if (source.agent) { sources.push('agent'); gathered.push(...fromAgent(context)) }
  if (source.skillId) { sources.push('skill'); gathered.push(...await fromSkill(context, source.skillId)) }
  if (source.outcomeJobId) { sources.push('outcomeJob'); gathered.push(...await fromOutcomeJob(context, source.outcomeJobId)) }
  if (gathered.length > RULE_CHECK_MAX_RULES) {
    throw new RuleSourceError(
      `The sources give ${gathered.length} rules; a check takes at most ${RULE_CHECK_MAX_RULES}. `
      + 'Check the rules that matter for this work and say which you left out.',
    )
  }
  return {
    rules: gathered.map((entry, index) => ({
      id: `r${index + 1}`,
      source: entry.source,
      text: excerpt(entry.text, RULE_CHECK_RULE_MAX_CHARS),
    })),
    sources,
  }
}
