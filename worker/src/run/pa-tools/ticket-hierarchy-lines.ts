import type { PrismaClient } from '@prisma/client'
import { listTaskTypesForBoards, type ProjectTaskRecord } from '@nessie/team-admin'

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
