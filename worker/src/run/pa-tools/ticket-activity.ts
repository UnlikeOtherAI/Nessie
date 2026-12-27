import { z } from 'zod'
import { ACTIVITY_MAX_PAGE_SIZE, ACTIVITY_PAGE_SIZE } from '@nessie/schemas'
import { personReadableTaskWhere, readTicketActivity, TicketHistoryError } from '@nessie/team-admin'

import { toolPersonReader } from '../person-displays.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { activityEndText, activityNamesFor, ticketActivityText } from './activity-text.js'
import { resolveRunTeamId } from './access.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import { resolveTicketMember } from './ticket-member.js'
import { canTicketMemberReadRunDerived, IdSchema, admitProgressTicket,
  recordProjectRead, result } from './ticket-context.js'

const Input = z.object({
  ticketId: IdSchema,
  before: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(ACTIVITY_MAX_PAGE_SIZE).optional(),
})

const NOT_FOUND = 'Ticket not found. Resolve it with ticket_list first.'

/**
 * `ticket_activity`: what changed on a ticket and who changed it, newest
 * first (docs/standards/history-reads.md). It is the browser's Activity tab
 * in words: the same `@nessie/team-admin` function reads the journal.
 *
 * The gate is the lookup. The ticket is asked for with the reader's whole
 * visibility in the query — the selected team first, then the project — so a
 * missing, hidden and another team's ticket are one row that is not there and
 * one answer, and no row of a refused ticket is read to tell them apart.
 *
 * The project is stamped before a journal row is read, as every ticket read
 * stamps it. A ticket can have moved between projects, so each other project a
 * returned change names is stamped too — a reply that repeats one of its
 * column names is a read of that project.
 *
 * The last line is part of the answer. A page that stopped because an older
 * change names something the reader can no longer see says so, so the model
 * never turns a withheld history into "nothing happened before".
 */
export const runTicketActivityTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Input.parse(input)
  const member = await resolveTicketMember(context)
  // The journal's names are resolved as a person's reach; a run with nobody
  // behind it has none to resolve them under.
  if (member.userId === null) throw new Error('ticket_activity needs a person behind the run, and this run has none.')
  // A private agent's work is bounded by its run, never by a model's argument.
  const privateWork = await privateTicketAuthorityFor(context)
  const ticket = await context.prisma.task.findFirst({
    where: { id: args.ticketId,
      ...(privateWork ? { id: privateWork.taskId } : await personReadableTaskWhere(context.prisma, member)) },
    select: { id: true, projectId: true, runId: true, title: true },
  })
  if (!ticket?.projectId || !(await canTicketMemberReadRunDerived(context, member, ticket.runId))) {
    throw new Error(NOT_FOUND)
  }
  recordProjectRead(context, member, ticket.projectId)
  const page = await readTicketActivity(context.prisma, member, ticket.id, {
    limit: args.limit ?? ACTIVITY_PAGE_SIZE,
    ...(args.before ? { before: args.before } : {}),
  }, {
    personNames: toolPersonReader(context),
    onProjectRead: (projectId) => recordProjectRead(context, member, projectId),
  }).catch((error: unknown): never => {
    if (error instanceof TicketHistoryError) {
      throw new Error(error.code === 'CURSOR_INVALID'
        ? 'That before cursor is not one ticket_activity returned.' : NOT_FOUND)
    }
    throw error
  })
  const names = await activityNamesFor(context, {
    organizationId: member.organizationId,
    teamId: resolveRunTeamId(context),
    viewerUserId: member.userId,
  }, page.entries.map((entry) => entry.actor))
  admitProgressTicket(context, ticket, true)
  return result('ticket_activity', `ticketId=${ticket.id}`, [
    `Activity on ticket ${ticket.title ?? 'Untitled'} | ticketId=${ticket.id}, newest first (${page.entries.length}).`,
    'It lists changes to the ticket itself: moves, status, priority, type, epic, assignee, labels, description, '
      + 'comments, files, checklist and due date. It holds no comment text and no agent work.',
    ...page.entries.map((entry, index) => `${index + 1}. ${entry.at} | ${ticketActivityText(entry, names)}`),
    activityEndText(page, 'ticket'),
  ].join('\n'))
}
