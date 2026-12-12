import { canUseTeamSection } from '@nessie/db'
import type { SpaceViewer } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { admittedTicketCards, readDocumentLinkedTicketRows, TaskDocumentLinkError } from '@nessie/team-admin'

import { taskActorFromContext } from '../../services/task-labels.js'
import { taskReadableBy, taskViewerOf } from '../../services/tasks.js'
import type { McpToolContext } from '../tool-context.js'

/** A linked ticket as `nessie_doc_get` names it: enough to open it with `nessie_task_get`. */
export type DocumentTicketCard = {
  id: string
  title: string
  status: string | null
  context: string | null
}

const MAX_DOCUMENT_TICKETS = 50

/**
 * The tickets linked to a document that this person may read, for `nessie_doc_get`
 * (docs/plans/2026-12-10-mcp-sections-and-skills/phases.md, P8a).
 *
 * Calls Step 1's reverse read (`readDocumentLinkedTicketRows`) inside the
 * ticket–document owner, so task access, selected team, board-audience and
 * current-folder rules apply before the limit. Every ticket the person cannot
 * read is left out and never counted. When tickets cannot be read at all
 * (missing scope or disabled Projects section) the answer says so rather than
 * reading as a document with no linked tickets.
 */
export const readDocumentTickets = async (
  context: McpToolContext,
  admitted: { actor: AuthorizedActionContext; viewer: SpaceViewer },
  pageId: string,
): Promise<{ tickets: DocumentTicketCard[]; ticketsMore?: true } | { ticketsNotRead: string }> => {
  if (!context.scopes.includes('boards_read')) {
    return { ticketsNotRead: 'Linked tickets need the boards_read scope.' }
  }
  const access = context.knowledge
  if (!access) return { ticketsNotRead: 'The knowledge base is not available on this deployment.' }
  if (!await canUseTeamSection(context.prisma, admitted.actor, 'projects')) {
    return { ticketsNotRead: 'Linked tickets need the Projects section.' }
  }
  const actor = taskActorFromContext(admitted.actor, context.taskEventOrigin)
  if (actor.userId === null) return { ticketsNotRead: 'Linked tickets are read for a person.' }
  try {
    const rows = await readDocumentLinkedTicketRows(
      { prisma: context.prisma, provider: access.provider, viewer: admitted.viewer, actor,
        actorContext: admitted.actor,
        isTicketReadable: taskReadableBy(context.prisma, taskViewerOf(admitted.actor)) },
      pageId,
      { take: MAX_DOCUMENT_TICKETS + 1, after: null },
    )
    const more = rows.length > MAX_DOCUMENT_TICKETS
    const pageRows = more ? rows.slice(0, MAX_DOCUMENT_TICKETS) : rows
    const cards = await admittedTicketCards(context.prisma, pageRows.map((row) => row.taskId))
    return {
      tickets: cards.map((card) => ({
        id: card.ref.id,
        title: card.title,
        status: card.state,
        context: card.context,
      })),
      ...(more ? { ticketsMore: true as const } : {}),
    }
  } catch (error) {
    if (!(error instanceof TaskDocumentLinkError)) throw error
    return { ticketsNotRead: 'Linked tickets could not be read for this document.' }
  }
}
