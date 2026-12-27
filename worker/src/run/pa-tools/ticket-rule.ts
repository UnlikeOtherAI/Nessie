import { isSelectedTeam, projectOwningTeamId } from '@nessie/db'
import {
  CORRECTION_RULE_MAX_CHARS, CorrectionLimitError, DEFAULT_SESSION_CORRECTIONS_LIMIT,
  DEFAULT_SESSION_CORRECTIONS_MAX_CHARS, recordCorrection,
} from '@nessie/memory'
import { MEMORY_SAVE_TOOL_ID } from '@nessie/runtime'
import { redactDetectedSecrets, TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'
import { z } from 'zod'

import { isTicketWorkRun } from '../execute/ticket-work-setup.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { passageHolding } from './comment-passage.js'

/**
 * A project rule from a person's own comment
 * (docs/standards/ticket-work.md → "Rules a person sets on a ticket").
 *
 * Ticket work has nobody asking and has usually read its machine's output, so
 * the agent may keep nothing it wrote itself. The words of a comment are not
 * its own: the project's readers have them already, and Nessie checked that
 * their author can edit the board when they steered this work. So the rule is
 * taken from the comment here, and never from the call. It is a project
 * correction: every later run on the project's tickets is told it, and it is
 * added to every coding session's brief.
 */

/** The wake a person's comment caused, as its delivery recorded it. */
const deliveredComment = z.object({
  originKind: z.literal('session'), outcome: z.literal('follow'), wakeReason: z.literal('ticket_commented'),
  workId: z.string(),
})

const commentId = z.string().uuid()
const ASK_AGAIN = 'ask them on the ticket to write the rule as a short comment of its own'

/** The comment's words, once it is proved that a board editor wrote them to this work and nobody changed them since. */
const steeringComment = async (context: BuiltinToolRuntimeContext, id: string) => {
  const { prisma } = context
  const workId = isTicketWorkRun(context.actorContext) ? context.actorContext.actionContext.ticketWorkId : null
  // Ended work changes nothing any more, this included.
  const work = workId ? await prisma.agentTicketWork.findFirst({
    where: { id: workId, agentId: context.agentId, organizationId: context.channel.organizationId,
      threadId: context.run.threadId, status: { in: [...TICKET_WORK_LIVE_STATUSES] }, endedAt: null },
    select: { id: true, projectId: true, taskId: true, triggerId: true },
  }) : null
  if (!work?.triggerId) throw new Error('Only ticket work that is still going can keep a rule from a comment.')
  const [comment, event] = await Promise.all([
    prisma.taskComment.findFirst({
      where: { id, taskId: work.taskId, authorAgentId: null, authorUserId: { not: null }, sourceId: null,
        deletedAt: null, editedAt: null },
      select: { authorUserId: true, body: true },
    }),
    prisma.taskEvent.findFirst({
      where: { taskId: work.taskId, eventType: 'comment_added', payload: { path: ['commentId'], equals: id } },
      select: { id: true },
    }),
  ])
  const delivery = comment && event ? await prisma.agentTriggerDelivery.findFirst({
    where: { triggerId: work.triggerId, dedupeKey: `ticket:${work.triggerId}:${event.id}`,
      OR: [{ status: 'delivered' }, { status: 'skipped', errorMessage: 'trigger_paused' }] },
    select: { payload: true },
  }) : null
  const delivered = deliveredComment.safeParse(delivery?.payload)
  if (!comment?.authorUserId || !delivered.success || delivered.data.workId !== work.id) {
    throw new Error('A rule can only come from an unedited comment that a person who can edit the board wrote on this '
      + 'ticket while you worked on it. Ask them to write it as a new comment.')
  }
  return { authorUserId: comment.authorUserId, body: comment.body, projectId: work.projectId }
}

export const saveTicketRule = async (
  context: BuiltinToolRuntimeContext,
  input: { content: string; fromComment: unknown; replaces: string | null },
): Promise<string> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) throw new Error(`${MEMORY_SAVE_TOOL_ID} is not available here.`)
  const id = commentId.safeParse(input.fromComment)
  if (!id.success) throw new Error('fromComment must be the id of one comment, as ticket_comment_list gives it.')
  const { authorUserId, body, projectId } = await steeringComment(context, id.data)
  const rule = passageHolding(body, input.content, CORRECTION_RULE_MAX_CHARS)
  if (!rule) {
    throw new Error('Nothing is kept: the comment does not say that word for word, says it in more than one paragraph, or '
      + `holds a quote or code, which may be someone else's words. Copy it exactly, in its own language, or ${ASK_AGAIN}.`)
  }
  if (rule.length > CORRECTION_RULE_MAX_CHARS || /[:：]$/u.test(rule)) {
    throw new Error(`A rule is kept with everything that belongs to it, up to ${CORRECTION_RULE_MAX_CHARS} characters. `
      + `This is ${rule.length}${/[:：]$/u.test(rule) ? ' and goes on below' : ''}. Copy all of it, or ${ASK_AGAIN}.`)
  }
  if (redactDetectedSecrets(rule) !== rule) throw new Error('The comment holds a secret, so it cannot be kept as a rule.')

  const teamId = await projectOwningTeamId(context.prisma, projectId)
  if (!isSelectedTeam(teamId)) throw new Error('This project has no team to keep a rule for.')

  const { correction, isDuplicate, replaced } = await recordCorrection({ actorId: context.agentId, actorType: 'agent',
    agentId: context.agentId, atMost: DEFAULT_SESSION_CORRECTIONS_LIMIT, channelId: context.channel.id,
    maxBlockChars: DEFAULT_SESSION_CORRECTIONS_MAX_CHARS, organizationId: context.channel.organizationId,
    privateSources: [], projectId, reason: 'A person who can edit the board asked for it on a ticket.',
    replaces: input.replaces, rule, scope: 'project', teamId, threadId: context.run.threadId,
    userId: authorUserId }, pool).catch((error: unknown) => {
    if (!(error instanceof CorrectionLimitError)) throw error
    const guidance = input.replaces
      ? 'even replacing that one leaves too much text for every rule to be read. Ask on the ticket to replace a '
        + 'longer rule, shorten this rule, or retire older rules first:'
      : 'more would not all be read. Ask on the ticket which one this replaces, then pass its id as replaces:'
    throw new Error(`This project already has ${error.held.length} rules, and ${guidance}\n`
      + error.held.map((held) => `- ${held.id}: ${held.rule}`).join('\n'))
  })
  return `${isDuplicate ? 'Already a rule' : 'Saved as a rule'} of this project (memory ${correction.id}): "${rule}" `
    + (replaced ? `It replaces "${replaced.rule}". ` : '')
    + 'You are told it on every ticket of this project, and every coding session started from now on gets it in its brief. '
    + 'Sessions that already run do not have it: send it to this ticket\'s session now, and to the others when you next '
    + `work on their tickets. Say on the ticket that it is kept${replaced ? ', and which one it replaces' : ''}.`
}
