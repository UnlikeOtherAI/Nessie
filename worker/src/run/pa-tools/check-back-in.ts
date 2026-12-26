import { TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import {
  cancelPendingConversationReminder,
  CHECK_BACK_IN_RANGE_REFUSAL,
  isUuid,
  listPendingConversationReminders,
  setAgentReminder,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { result } from './ticket-context.js'

/**
 * `check_back_in { minutes, note }`: a one-off reminder the agent sets for
 * itself (docs/standards/ticket-work.md → "Reminders, the quiet wake and the
 * sweep"). The integer schema lets the dispatcher's argument coercion turn
 * "15" into 15 before this runs; anything still not a whole number in range
 * is refused with the range, so a weak model can correct itself.
 *
 * Whose reminder it is comes from the run, never from the arguments: a
 * `ticket.work` run's reminder belongs to its own work record, and any other
 * run's to its own conversation. Nothing here reads the run's person — the
 * reminder wakes the agent as itself.
 */

const SUMMARY = 'check_back_in'

const clock = (at: Date): string => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

export const runCheckBackInTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { minutes, note } = input
  if (typeof minutes !== 'number') throw new Error(CHECK_BACK_IN_RANGE_REFUSAL(minutes))
  const actionContext = context.actorContext.actionContext
  const ticketWork = actionContext.purpose === TICKET_WORK_PURPOSE
  const workId = ticketWork ? actionContext.ticketWorkId ?? null : null
  if (ticketWork && !workId) {
    throw new Error('This ticket work run names no work record, so a reminder would wake nothing.')
  }
  const set = await setAgentReminder(context.prisma, {
    agentId: context.agentId,
    threadId: context.run.threadId,
    runId: context.run.id,
    minutes,
    note: typeof note === 'string' ? note : '',
    workId,
    principalUserId: context.run.principalUserId ?? actionContext.effectiveUserId
      ?? (context.actorContext.actor.actorType === 'user' ? context.actorContext.actor.actorId : null),
    authorizationOrigin: actionContext.authorizerOrigin
      ? { kind: 'human', origin: actionContext.authorizerOrigin }
      : undefined,
  })
  if (!set.ok) throw new Error(set.refusal)
  const { reminder } = set
  const lines = [
    `Reminder set | reminderId=${reminder.id}`,
    `You will be woken in this conversation at ${clock(reminder.dueAt)} (in ${set.minutes} minutes): ${reminder.note}`,
    ...(set.minutes < minutes
      ? [`Live ticket work is checked at least hourly, so this is ${set.minutes} minutes, not ${minutes}.`]
      : []),
    ...(set.minutes > minutes
      ? [`This ticket's coding session is running and wakes you automatically when its turn ends or after 15 minutes of quiet, so this check-back is ${set.minutes} minutes, not ${minutes}.`]
      : []),
    ...(set.replaced ? ['It replaces this ticket\'s earlier pending reminder.'] : []),
    workId
      ? 'It counts as one of this ticket\'s wakes when it fires. End your turn now.'
      : 'You will wake as yourself in this conversation. End your turn now.',
  ]
  return result(SUMMARY, `minutes=${minutes}`, lines.join('\n'))
}

const humanScope = (context: BuiltinToolRuntimeContext) => {
  const userId = context.actorContext.actionContext.effectiveUserId
    ?? (context.actorContext.actor.actorType === 'user' ? context.actorContext.actor.actorId : null)
  if (!userId) throw new Error('A person must be behind this run to manage conversation reminders.')
  return {
    agentId: context.agentId,
    organizationId: context.actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(context.actorContext.tenant),
    threadId: context.run.threadId,
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
    userId,
  }
}

export const runListCheckBackInsTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const cursor = input['cursor']
  if (cursor !== undefined && (typeof cursor !== 'string' || !isUuid(cursor))) {
    throw new Error('A valid cursor is required to continue the list.')
  }
  const page = await listPendingConversationReminders(context.prisma, {
    ...humanScope(context), ...(cursor ? { cursor } : {}),
  })
  if (!page) throw new Error('This conversation is not available to the current person.')
  const lines = page.reminders.map((reminder) =>
    `- reminderId=${reminder.id} | due=${reminder.dueAt.toISOString()} | note=${reminder.note}`)
  if (page.nextCursor) lines.push(`nextCursor=${page.nextCursor}`)
  return result('list_check_back_ins', 'list', lines.length > 0 ? lines.join('\n') : 'No pending check-backs.')
}

export const runCancelCheckBackInTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const reminderId = input['reminderId']
  if (typeof reminderId !== 'string' || !isUuid(reminderId)) {
    throw new Error('A valid reminderId is required.')
  }
  const outcome = await cancelPendingConversationReminder(context.prisma, {
    ...humanScope(context), reminderId,
  })
  if (outcome !== 'cancelled') throw new Error('No pending check-back with that ID in this conversation.')
  return result('cancel_check_back_in', `reminderId=${reminderId}`, `Cancelled reminder ${reminderId}.`)
}

/** Dispatched by id, beside the other table-dispatched tools. */
export const REMINDER_TOOL_RUNNERS: Readonly<Record<string, typeof runCheckBackInTool>> = {
  check_back_in: runCheckBackInTool,
  list_check_back_ins: runListCheckBackInsTool,
  cancel_check_back_in: runCancelCheckBackInTool,
}
