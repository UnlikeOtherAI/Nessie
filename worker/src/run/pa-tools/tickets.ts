import { ticketLineFor, ticketLinesFor } from './ticket-display.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import { boardColumnDisplayName } from '@nessie/schemas'
import {
  listBoards,
  listTaskFieldDefinitions,
  listProjectTasks,
  getProjectTask,
} from '@nessie/team-admin'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { resolveTicketMember } from './ticket-member.js'
import {
  runTicketAttachmentAddTool,
  runTicketAttachmentListTool,
  runTicketAttachmentRemoveTool,
} from './ticket-attachments.js'
import {
  runTicketCommentAddTool,
  runTicketCommentDeleteTool,
  runTicketCommentListTool,
  runTicketCommentUpdateTool,
} from './ticket-comments.js'
import {
  formatBoardTypeLines,
  parentReadableFor,
  ticketEpicLines,
  ticketTypeLine,
  withBoardTypes,
} from './ticket-hierarchy-lines.js'
import { runTicketLabelCreateTool, runTicketLabelsReadTool } from './ticket-labels.js'
import { postTicketListCard, presentedTicketListNote } from './ticket-list-card.js'
import {
  canTicketMemberReadRunDerived,
  IdSchema,
  TicketStatusSchema,
  projectFor,
  projectTicketFor,
  recordProjectRead,
  result,
  ticketProjectIdFor,
} from './ticket-context.js'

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
      link
        ? `Origin: mirrored from ${link.provider} (${link.externalKey}), `
          + `${link.writeMode === 'read_write' ? 'changes here reach it' : 'read-only here'}`
        : 'Origin: Nessie',
      `Purpose: ${ticket.purpose ?? 'none'}`,
      `Detail (Markdown): ${ticket.detail ?? 'none'}`,
      // A ticket's labels are its board's: say which, so ticket_labels_read can be asked for that board.
      `Labels (${ticket.boardId ? `boardId=${ticket.boardId}` : 'the project\'s default board'}): `
        + `${ticket.labels.length ? ticket.labels.map((label) => `${label.name} (labelId=${label.id})`).join(', ') : 'none'}`,
      `Attachments: ${ticket.attachmentCount}`,
      `Comments: ${ticket.commentCount}`,
      `iterationId=${ticket.iterationId ?? 'none'} storyPoints=${ticket.storyPoints ?? 'none'}`,
    ].join('\n'),
  )
}

const BoardInput = z.object({ projectId: IdSchema.optional() })

// Mirrors `GET /api/projects/:projectId/boards`: a project has many boards,
// and a `columnId` only means something together with the board it is on.
export const runTicketBoardReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const projectId = ticketProjectIdFor(context, BoardInput.parse(input).projectId)
  const member = await resolveTicketMember(context)
  await projectFor(context, member, projectId)
  const privateWork = await privateTicketAuthorityFor(context)
  const availableBoards = await listBoards(context.prisma, { id: projectId, organizationId: member.organizationId })
  const boards = await withBoardTypes(context.prisma,
    privateWork ? availableBoards.filter(board => board.id === privateWork.boardId) : availableBoards)
  recordProjectRead(context, member, projectId)
  const output = boards.length
    ? boards
        .map((board) =>
          [
            `Board "${board.name}" | boardId=${board.id} style=${board.style}${
              board.isDefault ? ' (default)' : ''
            } — owns its own tickets`,
            ...board.columns.map(
              (column) =>
                `  - ${boardColumnDisplayName(column)} (${column.category}) | columnId=${column.id} position=${column.position}`,
            ),
            ...formatBoardTypeLines(board.types),
          ].join('\n'),
        )
        .join('\n')
    : 'This project has no boards.'
  return result('ticket_board_read', `projectId=${projectId}`, output)
}

const FieldsInput = z.object({ projectId: IdSchema })

/**
 * Mirrors `GET /api/projects/:projectId/fields`. A `select` field's value is an
 * option id rather than its label, so the model has to be able to read the ids
 * instead of guessing them from what a card shows.
 */
export const runTicketFieldsReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { projectId } = FieldsInput.parse(input)
  const member = await resolveActingMember(context)
  await projectFor(context, member, projectId)
  const definitions = await listTaskFieldDefinitions(context.prisma, projectId)
  recordProjectRead(context, member, projectId)
  const output = definitions.length
    ? definitions
        .map((definition) => {
          const options = definition.options
            .filter((option) => !option.retiredAt)
            .map((option) => `${option.label}=${option.id}`)
            .join(', ')
          return [
            `- ${definition.name} (${definition.type}) | fieldId=${definition.id}`,
            options ? `  options: ${options}` : null,
          ]
            .filter(Boolean)
            .join('\n')
        })
        .join('\n')
    : 'This project has no custom ticket fields.'
  return result('ticket_fields_read', `projectId=${projectId}`, output)
}

type TicketToolRunner = (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
) => Promise<ToolExecutionResult>

/**
 * A ticket's labels, comments and files, dispatched by id. One table rather
 * than a `case` each in the main dispatcher, which is at its line cap.
 */
export {
  runTicketCreateTool,
  runTicketUpdateTool,
  runTicketAssignTool,
  runTicketMoveTool,
  runTicketTransitionTool,
  runTicketIterationSetTool,
  runTicketArchiveDoneTool,
} from './ticket-write-tools.js'

export const TICKET_ACTIVITY_TOOL_RUNNERS: Readonly<Record<string, TicketToolRunner>> = {
  ticket_labels_read: runTicketLabelsReadTool,
  ticket_label_create: runTicketLabelCreateTool,
  ticket_comment_list: runTicketCommentListTool,
  ticket_comment_add: runTicketCommentAddTool,
  ticket_comment_update: runTicketCommentUpdateTool,
  ticket_comment_delete: runTicketCommentDeleteTool,
  ticket_attachment_list: runTicketAttachmentListTool,
  ticket_attachment_add: runTicketAttachmentAddTool,
  ticket_attachment_remove: runTicketAttachmentRemoveTool,
}
