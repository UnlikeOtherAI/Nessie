import type { PrismaClient } from '@prisma/client'
import { projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canActorEditProjectBoards } from '@nessie/team-admin'

/** Who set a ticket trigger up (`config.authorUserId`, server-owned and never answered), and its board. */
export const ticketTriggerAuthorOf = (
  trigger: { config: unknown; type: string },
): { boardId: string; userId: string } | null => {
  if (trigger.type !== 'ticket_changed' || !trigger.config || typeof trigger.config !== 'object') return null
  const { authorUserId, boardId } = trigger.config as { authorUserId?: unknown; boardId?: unknown }
  return typeof authorUserId === 'string' && typeof boardId === 'string' ? { boardId, userId: authorUserId } : null
}

/**
 * Whether this person can edit a ticket trigger's board now, in their
 * selected team: what a ticket trigger's own page and the DM person's
 * Triggers tab both ask before they show one. Someone who has lost the board
 * since they set the trigger up reads it nowhere.
 */
export const canEditTicketTriggerBoard = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  boardId: string,
): Promise<boolean> => {
  const board = await prisma.board.findFirst({
    where: { id: boardId, organizationId: actor.tenant.organizationId,
      project: { is: projectInTeamWhere(selectedTeamIdOf(actor.tenant), teamViewerOf(actor)) } },
    select: { projectId: true },
  })
  return board ? canActorEditProjectBoards(prisma, actor, board.projectId) : false
}
