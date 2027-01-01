import type { PrismaClient } from '@prisma/client'
import {
  isProjectAccessibleToUser, readProjectDriveFollowUp,
  isProjectLeadAgent, PROJECT_KICKOFF_SKILL_SLUG, projectLeadAgentSelect, projectOwesKickoff, readStalledTickets,
} from '@nessie/team-admin'

import type { RunContext } from './types.js'

const KICKOFF_FACT = 'This project is new and has no project-brief.md. When the person is starting or planning it, '
  + 'offer the grill-me interview once: a few cards of questions that end in a project brief, a decision log and, if '
  + 'they want it, an architecture in Project Docs. Read the grill-me skill first. Never offer it again after they '
  + 'declined, never interrupt other work with it, and carry on when it is already under way.'

const stalledFact = (count: number) => `Nessie checked this project’s tickets In progress: ${count === 1
  ? '1 is not moving' : `${count} are not moving`}. When this turn is about the project’s work or its state, call `
  + 'ticket_list with needsAttention: true, read those tickets, decide which are really stuck, and resolve what you '
  + 'can or name who has to act. Otherwise leave it out of your reply.'

const followUpFact = (counts: Awaited<ReturnType<typeof readProjectDriveFollowUp>> | null) => {
  if (!counts) return null
  const { inProgressWithoutWork, doneWithUncheckedEvals, uncheckedEvalsOnDone } = counts
  const questions = counts.reviewQuestionTaskIds
  if (!inProgressWithoutWork && !doneWithUncheckedEvals && !questions.length) return null
  return [
    'When discussing project progress or capacity, check your assignments outside backlog pickup.',
    ...(questions.length ? [
      'Review tickets waiting for an answer (oldest first, up to 5 ticketIds): ' + questions.join(', ') + '.',
      'Check ticket_read and ticket_comment_list (order="newest") for the current question and any answer.',
      'For a separate fix, look for existing work first. Create or link work only when the person has authorized it '
        + 'and your tools permit it. Otherwise identify the decision and who can make it. Do not repeat open requests.',
    ] : []),
    ...(inProgressWithoutWork ? [
      `In progress without live ticket work: ${inProgressWithoutWork}.`,
      'Check ticket_list (status=in_progress) and why work has not started.',
    ] : []),
    ...(doneWithUncheckedEvals ? [
      `Done tickets with unchecked Evals: ${doneWithUncheckedEvals}. Unchecked Evals: ${uncheckedEvalsOnDone}.`,
      'Use ticket_list (status=done) and ticket_evals_read. Reconcile existing evidence first.',
      'Only ordinary Evals count here. Live criteria use separate proof. An unchecked Eval does not prove failure.',
      'Parallelize independent checks where authorized. Respect holds, human assignments and closed sessions.',
    ] : []),
    'These counts grant no permission to reopen work or start sessions. Leave them out of unrelated replies.',
  ].join(' ')
}

/**
 * What an agent that leads projects is told on a person's own turn in one of
 * the project's rooms: that the project still owes its interview, and that work
 * under way has stalled or still needs evidence. Whether this turn is the
 * moment to act on either is the agent's judgement
 * (docs/standards/project-kickoff.md, docs/standards/ticket-stalls.md).
 */
export const projectLeadFacts = async (
  prisma: PrismaClient,
  context: RunContext,
  turn: {
    requesterId?: string
    confined: boolean
    holds: (toolId: string) => boolean
    liveRequester: boolean
    uoaMembershipVerified?: boolean
  },
): Promise<string | null> => {
  const { organizationId, owningTeamId, projectId, systemChannelType, teamId } = context.channel
  if (!turn.liveRequester || turn.confined || !projectId || systemChannelType) return null
  const agent = await prisma.agent.findUnique({ where: { id: context.agent.id }, select: projectLeadAgentSelect })
  if (!agent || !isProjectLeadAgent(agent)) return null

  const mayRead = turn.requesterId && turn.holds('ticket_list') && turn.holds('ticket_read')
    && turn.holds('ticket_evals_read') && await isProjectAccessibleToUser(prisma, {
      organizationId, teamId: owningTeamId ?? teamId, userId: turn.requesterId, isOrganizationAdmin: false,
    }, projectId, { activeOnly: true })
  const [skill, stalls, followUp] = await Promise.all([
    turn.holds('card_post')
      ? prisma.platformSkill.findUnique({ where: { slug: PROJECT_KICKOFF_SKILL_SLUG }, select: { id: true } }) : null,
    turn.holds('ticket_list') ? readStalledTickets(prisma, { organizationId, projectId }) : [],
    mayRead ? readProjectDriveFollowUp(prisma, {
      organizationId, projectId, agentId: context.agent.id,
      viewer: turn.requesterId && turn.holds('ticket_comment_list')
        ? { userId: turn.requesterId, teamId: owningTeamId ?? teamId,
          uoaMembershipVerified: turn.uoaMembershipVerified }
        : null,
    }) : null,
  ])
  const owesKickoff = Boolean(skill && context.admittedSkillIds?.includes(skill.id))
    && await projectOwesKickoff(prisma, { organizationId, projectId, teamId: owningTeamId ?? teamId })
  // A ticket a run opened is read under that run's own rule, so it is counted only by the tool.
  const stalled = stalls.filter((stall) => stall.runId === null).length
  return [owesKickoff ? KICKOFF_FACT : null, stalled > 0 ? stalledFact(stalled) : null, followUpFact(followUp)]
    .filter(Boolean).join('\n') || null
}
