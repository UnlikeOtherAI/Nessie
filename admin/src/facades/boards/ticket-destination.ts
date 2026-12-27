import { resolveHomeBoardId } from './resolve-home-board'

/**
 * Where a ticket made from the Create menu lands: a project, and one of its
 * boards. The menu opens the ticket dialog away from any board, so the dialog
 * asks — and remembers the answer on this device, so the next ticket starts on
 * the board the last one went to, with that board's labels already offered.
 *
 * It is a device-local convenience, like the thread inbox filter, not account
 * data: the server never reads it, and a stored id the person can no longer
 * reach is simply not offered again.
 */
export type TicketDestination = {
  projectId: string
  /** `null` is the project's default board, as on the server. */
  boardId: string | null
}

// A board shared with two teams may be selected independently in each one.
// An older, organisation-wide preference cannot tell us which team chose it.
export const ticketDestinationStorageKey = (organizationId: string, teamId: string, userId: string): string =>
  `nessie.ticketDestination.${organizationId}.${teamId}.${userId}`

export const parseStoredTicketDestination = (value: unknown): TicketDestination | null => {
  if (!value || typeof value !== 'object') return null
  const { boardId, projectId } = value as { boardId?: unknown; projectId?: unknown }
  if (typeof projectId !== 'string' || !projectId) return null
  return { boardId: typeof boardId === 'string' && boardId ? boardId : null, projectId }
}

/**
 * Projects the viewer can create tickets in: active projects where
 * `viewerCanWrite` is not explicitly false (an older API build that omits the
 * field falls back to active projects).
 */
type TicketProject = { archivedAt?: string | null; viewerCanWrite?: boolean }
export const canCreateTicketIn = (project: TicketProject): boolean =>
  project.viewerCanWrite !== false && !project.archivedAt

export const writableTicketProjects = <T extends TicketProject>(projects: readonly T[]): T[] =>
  projects.filter(canCreateTicketIn)

/**
 * The project the dialog starts on: the remembered one while the person can
 * still create tickets in it, otherwise the first project they can. Null only
 * when they have none — and then the Create menu offers no Ticket row at all.
 */
export const resolveTicketProjectId = (
  stored: TicketDestination | null,
  projects: readonly { id: string }[],
): string | null => {
  if (stored && projects.some((project) => project.id === stored.projectId)) return stored.projectId
  return projects[0]?.id ?? null
}

/**
 * The board the ticket goes to: the remembered one while it is still a live
 * board of the chosen project, otherwise the project's default board. Null
 * until the project's boards have loaded.
 */
export const resolveTicketBoardId = (
  stored: TicketDestination | null,
  projectId: string | null,
  boards: readonly { id: string; isDefault: boolean; managedSourceId?: string | null }[] | null | undefined,
): string | null =>
  resolveHomeBoardId(boards?.filter(board => !board.managedSourceId),
    stored && stored.projectId === projectId ? stored.boardId : null)
