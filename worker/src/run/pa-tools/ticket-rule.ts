import {
  CORRECTION_RULE_MAX_CHARS, DEFAULT_SESSION_CORRECTIONS_LIMIT, listActiveCorrections, recordCorrection,
  retireCorrection,
} from '@nessie/memory'
import { MEMORY_SAVE_TOOL_ID } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'

/**
 * A project rule from a person's own comment
 * (docs/standards/ticket-work.md → "Rules a person sets on a ticket").
 *
 * Ticket work has nobody asking and has usually read its machine's output, so
 * the agent may keep nothing it wrote itself. The words of a comment are not
 * its own: the project's readers have them already, and Nessie checked that
 * their author can edit the board when they steered this work. So the rule is
 * cut out of the comment here, in whole sentences, and never taken from the
 * call. It is a project correction: every later run on the project's tickets
 * is told it, and it is added to every coding session's brief.
 */

/** The wake a person's comment caused, as its delivery recorded it. */
const deliveredComment = z.object({
  originKind: z.literal('session'), outcome: z.literal('follow'), wakeReason: z.literal('ticket_commented'),
  workId: z.string(),
})

const commentId = z.string().uuid()
const compact = (text: string): string => text.replace(/\s+/gu, '')

/** The whole sentences of the comment the quote touches, so no half of one is kept. Null when it does not say it. */
export const sentencesHolding = (body: string, quote: string): string | null => {
  const wanted = compact(quote)
  if (!wanted) return null
  let at = 0
  const sentences = [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(body)].map(({ segment }) => {
    const from = at
    at += compact(segment).length
    return { from, text: segment.replace(/\s+/gu, ' ').trim(), to: at }
  })
  const start = compact(body).indexOf(wanted)
  if (start < 0) return null
  return sentences.filter(({ from, to }) => from < start + wanted.length && to > start)
    .map(({ text }) => text).filter(Boolean).join(' ')
}

/** The comment's words, once it is proved that a board editor wrote them to this work and nobody changed them since. */
const steeringComment = async (context: BuiltinToolRuntimeContext, id: string) => {
  const { prisma } = context
  const workId = context.actorContext.actionContext.ticketWorkId
  const work = workId ? await prisma.agentTicketWork.findFirst({
    where: { id: workId, agentId: context.agentId, organizationId: context.channel.organizationId },
    select: { id: true, projectId: true, taskId: true, triggerId: true },
  }) : null
  if (!work) throw new Error('Only ticket work can keep a rule from a comment.')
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
    where: { triggerId: work.triggerId, dedupeKey: `ticket:${work.triggerId}:${event.id}`, status: 'delivered' },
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
  const rule = sentencesHolding(body, input.content)
  if (!rule) throw new Error('The comment does not say that. Copy the sentence word for word, in its own language.')
  if (rule.length > CORRECTION_RULE_MAX_CHARS) {
    throw new Error(`That is ${rule.length} characters and a rule holds ${CORRECTION_RULE_MAX_CHARS}. `
      + 'Copy only the sentence that states the rule.')
  }
  if (redactDetectedSecrets(rule) !== rule) throw new Error('The comment holds a secret, so it cannot be kept as a rule.')

  const scope = { agentId: context.agentId, includeTeamScope: false,
    organizationId: context.channel.organizationId, projectId, teamId: resolveRunTeamId(context) }
  const kept = await listActiveCorrections({ ...scope, limit: DEFAULT_SESSION_CORRECTIONS_LIMIT }, pool)
  if (input.replaces && !kept.some((held) => held.id === input.replaces)) {
    throw new Error('replaces names no rule of this project.')
  }
  if (!input.replaces && kept.length >= DEFAULT_SESSION_CORRECTIONS_LIMIT && !kept.some((held) => held.rule === rule)) {
    throw new Error(`This project already has ${kept.length} rules, and more would not all be read. Ask on the ticket `
      + 'which one to replace, then pass its id as replaces.')
  }
  const { correction, isDuplicate } = await recordCorrection({ actorId: context.agentId, actorType: 'agent',
    agentId: context.agentId, channelId: context.channel.id, organizationId: scope.organizationId, privateSources: [],
    projectId, reason: 'A person who can edit the board asked for it on a ticket.', rule, scope: 'project',
    teamId: scope.teamId, threadId: context.run.threadId, userId: authorUserId }, pool)
  if (input.replaces && input.replaces !== correction.id) {
    await retireCorrection({ ...scope, actorId: context.agentId, actorType: 'agent',
      reason: 'Replaced by what a person asked for on a ticket.', thoughtId: input.replaces }, pool)
  }
  return `${isDuplicate ? 'Already a rule' : 'Saved as a rule'} of this project (memory ${correction.id}): "${rule}" `
    + 'You are told it on every ticket of this project, and every coding session started from now on gets it in its brief. '
    + 'Sessions that already run do not have it: send it to this ticket\'s session now, and to the others when you next '
    + 'work on their tickets. Say on the ticket that it is kept.'
}
