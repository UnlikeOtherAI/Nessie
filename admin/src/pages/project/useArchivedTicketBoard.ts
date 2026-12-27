import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useProjectBoards } from '../../facades/boards/hooks'
import { useRedirect } from '../../navigation/redirect'

/** A search result, message or bookmark identifies the ticket, not the kind
 * of board. Consult the archive only for a placement missing from the active
 * directory. An absent board never means the project's default board. */
export const useArchivedTicketBoard = (
  projectId: string | undefined,
  boardId: string | undefined,
  ticketId: string | undefined,
) => {
  const { state } = useLocation()
  const redirect = useRedirect()
  const lookup = Boolean(projectId && boardId && ticketId)
  const archive = useProjectBoards(lookup ? projectId : undefined, true)
  const found = lookup && archive.isSuccess && !archive.isFetching && archive.data.some((board) =>
    board.projectId === projectId && board.id === boardId && board.archivedAt)
  useEffect(() => {
    if (!found || !ticketId) return
    redirect(`/projects/${projectId}/boards/${boardId}/settings?task=${encodeURIComponent(ticketId)}`, { state })
  }, [boardId, found, projectId, redirect, state, ticketId])
  return {
    opening: lookup && (archive.isFetching || found),
    retry: () => { if (lookup) void archive.refetch() },
  }
}
