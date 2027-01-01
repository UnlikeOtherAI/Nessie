import { getProjectTask, listProjectTasks, readStalledTickets, TICKET_STALL_SCAN_LIMIT, ticketStallSentence } from '@nessie/team-admin'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { supportTicketEvidence } from '../execute/support-triage-scope.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import {
  canTicketMemberReadRunDerived, IdSchema, TicketStatusSchema, projectFor,
  projectTicketFor, admitProgressTicket, recordProjectRead, result, ticketProjectIdFor,
} from './ticket-context.js'
import { ticketDependencyLines } from './ticket-dependencies.js'
import { ticketLineFor, ticketLinesFor } from './ticket-display.js'
import { linkedDocumentLines } from './ticket-document-link.js'
import { ticketEpicLines, ticketTypeLine } from './ticket-hierarchy-lines.js'
import { postTicketListCard, presentedTicketListNote } from './ticket-list-card.js'
import { resolveTicketMember } from './ticket-member.js'
import { ticketPullRequestLines } from './ticket-pull-requests.js'

// `projectId` is optional wherever a shared agent can be lent the tool: absent
// means this channel's project (`ticketProjectIdFor`).
const ListInput = z.object({
  projectId: IdSchema.optional(),
  status: TicketStatusSchema.optional(),
  needsAttention: z.boolean().optional(),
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
  // Which tickets In progress are not moving, as the platform reads it: the same check Overview shows.
  const stalls = args.needsAttention
    ? new Map((await readStalledTickets(context.prisma, {
        organizationId: member.organizationId, projectId: args.projectId,
        ...(privateWork ? { taskIds: [privateWork.taskId] } : {}),
      })).map((stall) => [stall.taskId, stall]))
    : null
  const listed = privateWork
    ? (ownTicket && (!args.status || ownTicket.status === args.status) ? [ownTicket] : [])
    : await listProjectTasks(context.prisma, member.organizationId, {
        projectId: args.projectId, status: args.status, ...(stalls ? { ids: [...stalls.keys()] } : {}),
      })
  // Longest standing first, the order the check returns.
  const order = stalls ? [...stalls.keys()] : []
  const tickets = stalls
    ? listed.filter((ticket) => stalls.has(ticket.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    : listed
  const readableTickets = await Promise.all(tickets.map(async (ticket) => ({
    readable: await canTicketMemberReadRunDerived(context, member, ticket.runId ?? null),
    ticket,
  })))
  recordProjectRead(context, member, args.projectId)
  const visibleTickets = readableTickets
    .filter(({ readable }) => readable)
    .map(({ ticket }) => ticket)
  const lines = await ticketLinesFor(context, member, visibleTickets)
  const scope = privateWork ? 'assigned ticket' : 'visible project tickets'
  const filter = stalls
    ? `in_progress, needs attention${args.status && args.status !== 'in_progress' ? `, requested status=${args.status}` : ''}`
    : args.status ?? 'all statuses'
  // Always describe the bound. A signal based on the raw row count would reveal hidden work.
  const coverage = privateWork ? '' : stalls
    ? ` Only the ${TICKET_STALL_SCAN_LIMIT} In progress tickets with the oldest updates are checked. More recent updates may be missing.`
    : ' Only the most recent 200 matches are considered. Older matches may be missing.'
  const output = visibleTickets.length
    ? `Tickets (${visibleTickets.length}) — ${scope}, ${filter}.${coverage}\n${lines.map((line, index) => {
        const stall = stalls?.get(visibleTickets[index]!.id)
        return stall ? `${line} — not moving: ${ticketStallSentence(stall)}` : line
      }).join('\n')}`
    : `No matches (${scope}, ${filter}).${coverage}`
  // Presenting is a second, visible act: the model reads the same list either
  // way, and a card appears only because it asked for one.
  const presented = args.present && visibleTickets.length
    ? await postTicketListCard(context, visibleTickets)
    : null
  if (!presented && visibleTickets.length === 1) admitProgressTicket(context, visibleTickets[0]!, true)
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
      ...(await ticketPullRequestLines(context, member, ticketId)),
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
