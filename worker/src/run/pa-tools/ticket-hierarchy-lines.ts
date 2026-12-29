import { ticketLinesFor } from './ticket-display.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import type { PrismaClient } from '@prisma/client'
import {
  countEpicTickets,
  listEpicSummaries,
  listTaskTypesForBoards,
  loadEpicBoard,
  resolveTaskHomeBoard,
  searchProjectTasks,
  type ProjectTaskRecord,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { canTicketMemberReadRunDerived, projectTicketFor, ticketRunAdmissionSql } from './ticket-context.js'
import type { TicketMember } from './ticket-member.js'

/**
 * What a ticket is, as the ticket tools say it back
 * (docs/standards/ticket-types-and-epics.md): its type on `ticket_read`, and
 * a board's types wherever a board is read, so an agent learns a board's
 * vocabulary — and the typeIds `ticket_create` and `ticket_update` take — in
 * the read it already makes.
 */

type TypeLine = { id: string; name: string; role: string }

/** `Type: Bug (typeId=…)`, or `Type: none`. */
export const ticketTypeLine = (ticket: Pick<ProjectTaskRecord, 'type'>): string =>
  ticket.type ? `Type: ${ticket.type.name} (typeId=${ticket.type.id})` : 'Type: none'

/** One line naming a board's types in order, each with its typeId; an epic-role type says so. */
export const formatBoardTypeLines = (types: readonly TypeLine[]): string[] => [
  types.length
    ? `  Types: ${types.map((type) => `${type.name} (typeId=${type.id}${type.role === 'epic' ? ', epic' : ''})`).join(', ')}`
    : '  Types: none',
]

/** Each board with its types, read in one query. */
export const withBoardTypes = async <T extends { id: string }>(
  prisma: PrismaClient,
  boards: readonly T[],
): Promise<(T & { types: TypeLine[] })[]> => {
  const byBoard = await listTaskTypesForBoards(prisma, boards.map((board) => board.id))
  return boards.map((board) => ({ ...board, types: byBoard.get(board.id) ?? [] }))
}

/** How many of an epic's tickets `ticket_read` lists before pointing at `ticket_search`. */
export const EPIC_TICKETS_READ_LIMIT = 20

/**
 * Where a ticket sits in the tree, as `ticket_read` says it: a ticket's epic
 * by title and id, or an epic's progress and its first tickets. Every name is
 * one the reader may open — an epic or a ticket they may not read is left
 * out, as the board leaves it out.
 */
export const ticketEpicLines = async (
  context: BuiltinToolRuntimeContext,
  member: TicketMember,
  ticket: ProjectTaskRecord,
): Promise<string[]> => {
  if (await privateTicketAuthorityFor(context)) return []
  if (!ticket.projectId) return []
  const home = await resolveTaskHomeBoard(context.prisma, ticket)
  const board = home ? await loadEpicBoard(context.prisma, home.id) : null
  if (!board) return []
  const isReadable = (row: { runId: string | null }) => canTicketMemberReadRunDerived(context, member, row.runId)
  const isEpic = ticket.type?.role === 'epic'
  const [summary] = await listEpicSummaries(context.prisma, board, [isEpic ? ticket.id : ticket.parentTaskId ?? ''], { isReadable })
  if (!isEpic) return [summary ? `Epic: ${summary.title ?? 'Untitled'} (ticketId=${summary.id})` : 'Epic: none']
  const progress = summary?.progress ?? { total: 0, done: 0 }
  const page = await searchProjectTasks(
    context.prisma,
    member.organizationId,
    { parentTaskId: ticket.id, includeArchived: true, limit: EPIC_TICKETS_READ_LIMIT },
    {
      projectIds: [ticket.projectId],
      viewer: member.userId,
      runAdmission: ticketRunAdmissionSql(member),
      isReadable: (task) => isReadable(task),
    },
  )
  const held = await countEpicTickets(context.prisma, { id: ticket.id, projectId: ticket.projectId }, { isReadable })
  const listTool = context.actorContext.actionContext.ticketWorkId ? 'ticket_list' : 'ticket_search'
  return [
    `Tickets in this epic: ${progress.done} of ${progress.total} done`,
    ...(await ticketLinesFor(context, member, page.data)),
    ...(held > page.data.length
      ? [`…and ${held - page.data.length} more: ${listTool} with parentTicketId=${ticket.id} lists them all.`]
      : []),
  ]
}

/**
 * The epic a ticket tool names, asked through the same gate the tool reads
 * tickets through: one the member cannot open is no epic at all to them.
 */
export const parentReadableFor = (
  context: BuiltinToolRuntimeContext,
  member: TicketMember,
) => async (parentTaskId: string): Promise<boolean> =>
  projectTicketFor(context, member, parentTaskId).then(() => true, () => false)
