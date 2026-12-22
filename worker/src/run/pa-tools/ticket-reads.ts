import { getProjectTask, listProjectTasks } from '@nessie/team-admin'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { supportTicketEvidence } from '../execute/support-triage-scope.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import {
  canTicketMemberReadRunDerived, IdSchema, TicketStatusSchema, projectFor,
  projectTicketFor, recordProjectRead, result, ticketProjectIdFor,
} from './ticket-context.js'
import { ticketDependencyLines } from './ticket-dependencies.js'
import { ticketLineFor, ticketLinesFor } from './ticket-display.js'
import { linkedDocumentLines } from './ticket-document-link.js'
import { ticketEpicLines, ticketTypeLine } from './ticket-hierarchy-lines.js'
import { postTicketListCard, presentedTicketListNote } from './ticket-list-card.js'
import { resolveTicketMember } from './ticket-member.js'

// `projectId` is optional wherever a shared agent can be lent the tool: absent
// means this channel's project (`ticketProjectIdFor`).
const ListInput = z.object({
  projectId: IdSchema.optional(),
  status: TicketStatusSchema.optional(),
  present: z.boolean().optional(),
})

export const runTicketListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const parsed = ListInput.parse(input)
  const args = { ...parsed, projectId: ticketProjectIdFor(context, parsed.projectId) }
  const member = await resolveTicketMember(context)
  await projectFor(context, member, args.projectId)
  const privateWork = await privateTicketAuthorityFor(context)
  const ownTicket = privateWork
    ? await getProjectTask(context.prisma, privateWork.taskId, member.organizationId) : null
  const tickets = privateWork
    ? (ownTicket && (!args.status || ownTicket.status === args.status) ? [ownTicket] : [])
    : await listProjectTasks(context.prisma, member.organizationId, { projectId: args.projectId, status: args.status })
  const readableTickets = await Promise.all(tickets.map(async (ticket) => ({
    readable: await canTicketMemberReadRunDerived(context, member, ticket.runId ?? null),
    ticket,
  })))
  recordProjectRead(context, member, args.projectId)
  const visibleTickets = readableTickets
    .filter(({ readable }) => readable)
    .map(({ ticket }) => ticket)
  const output = visibleTickets.length
    ? `Tickets (${visibleTickets.length})\n${(await ticketLinesFor(context, member, visibleTickets)).join('\n')}`
    : 'No tickets in this project.'
  // Presenting is a second, visible act: the model reads the same list either
  // way, and a card appears only because it asked for one.
  const presented = args.present && visibleTickets.length
    ? await postTicketListCard(context, visibleTickets)
    : null
  return result(
    'ticket_list',
    `projectId=${args.projectId}${presented ? ' (presented)' : ''}`,
    presented ? `${output}${presentedTicketListNote(presented.shown)}` : output,
  )
}

const ReadInput = z.object({ ticketId: IdSchema })

export const runTicketReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId } = ReadInput.parse(input)
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  recordProjectRead(context, member, ticket.projectId!)
  const link = ticket.externalLink
  return result(
    'ticket_read',
    `ticketId=${ticketId}`,
    [
      await ticketLineFor(context, member, ticket),
      // A type is its board's, like a label: ticket_board_read lists that board's.
      ticketTypeLine(ticket),
      ...(await ticketEpicLines(context, member, ticket)),
      ...(await ticketDependencyLines(context, member, ticket)),
      link
        ? `Origin: mirrored from ${link.provider} (${link.externalKey}), `
          + `${link.writeMode === 'read_write' ? 'changes here reach it' : 'read-only here'}`
        : 'Origin: Nessie',
      `Purpose: ${ticket.purpose ?? 'none'}`,
      `Detail (Markdown): ${ticket.detail ?? 'none'}`,
      ...await supportTicketEvidence(context, ticketId),
      // A ticket's labels are its board's: say which, so ticket_labels_read can be asked for that board.
      `Labels (${ticket.boardId ? `boardId=${ticket.boardId}` : 'the project\'s default board'}): `
        + `${ticket.labels.length ? ticket.labels.map((label) => `${label.name} (labelId=${label.id})`).join(', ') : 'none'}`,
      ...(member.userId === null ? [] : await linkedDocumentLines(context, member, ticketId, ticket.projectId!)),
      `Attachments: ${ticket.attachmentCount}`,
      `Comments: ${ticket.commentCount}`,
      // How the ticket is judged done; their wording and links are one ticket_evals_read away.
      `Evals: ${ticket.evalProgress
        ? `${ticket.evalProgress.checked} of ${ticket.evalProgress.total} ticked (read them with ticket_evals_read)`
        : 'none'}`,
      `iterationId=${ticket.iterationId ?? 'none'} storyPoints=${ticket.storyPoints ?? 'none'}`,
    ].join('\n'),
  )
}
