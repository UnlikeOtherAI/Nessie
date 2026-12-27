import { useCallback, useState } from 'react'
import { getStoredJson, setStoredJson } from '../../lib/storage'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useProjects } from '../projects/hooks'
import { useProjectBoards } from './hooks'
import {
  parseStoredTicketDestination,
  resolveTicketBoardId,
  resolveTicketProjectId,
  ticketDestinationStorageKey,
  writableTicketProjects,
  type TicketDestination,
} from './ticket-destination'

const readStored = (storageKey: string | null): TicketDestination | null =>
  storageKey ? parseStoredTicketDestination(getStoredJson(storageKey)) : null

/**
 * The project and board a ticket from the Create menu goes to, remembered per
 * person and selected team on this device (see ticket-destination.ts). Only the
 * projects `GET /api/v1/tasks/projects` returns are offered — exactly the ones the
 * create route admits — and a choice is written the moment it is made.
 */
export const useTicketDestination = (enabled: boolean) => {
  const { me } = useAuthSession()
  const storageKey = me?.context.teamId
    ? ticketDestinationStorageKey(me.context.organizationId, me.context.teamId, me.user.id)
    : null
  // Account and team changes must resolve their own preference on the first render.
  const [stored, setStored] = useState(() => ({ key: storageKey, value: readStored(storageKey) }))
  const remembered = stored.key === storageKey ? stored.value : readStored(storageKey)

  const projectsQuery = useProjects(enabled)
  const projects = writableTicketProjects(projectsQuery.data ?? [])
  const projectId = resolveTicketProjectId(remembered, projects)
  const boardsQuery = useProjectBoards(enabled ? projectId ?? undefined : undefined)
  const boards = (boardsQuery.data ?? []).filter(board => !board.managedSourceId)
  const boardId = boardsQuery.isSuccess ? resolveTicketBoardId(remembered, projectId, boards) : null

  const remember = useCallback((next: TicketDestination) => {
    setStored({ key: storageKey, value: next })
    if (storageKey) setStoredJson(storageKey, next)
  }, [storageKey])

  return {
    boardId,
    boards,
    /** The chosen project's boards could not be read, so nothing can be created there yet. */
    boardsFailed: boardsQuery.isError,
    projectId,
    projects,
    projectsLoaded: projectsQuery.isSuccess,
    /** Both the project and its board are known, so a create lands where it says. */
    ready: projectId !== null && boardId !== null && boardsQuery.isSuccess,
    selectBoard: (nextBoardId: string) => {
      if (projectId) remember({ boardId: nextBoardId, projectId })
    },
    // A different project starts on its own default board: another project's
    // board id means nothing here.
    selectProject: (nextProjectId: string) => remember({ boardId: null, projectId: nextProjectId }),
  }
}
