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
 * active, writable projects are offered. A choice is written the moment it is made.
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
  const projectId = projectsQuery.isSuccess ? resolveTicketProjectId(remembered, projects) : null
  const boardsQuery = useProjectBoards(enabled ? projectId ?? undefined : undefined)
  const boards = boardsQuery.isSuccess ? boardsQuery.data.filter(board => !board.managedSourceId) : []
  const boardId = boardsQuery.isSuccess ? resolveTicketBoardId(remembered, projectId, boards) : null
  const failed = projectsQuery.isError ? projectsQuery : boardsQuery.isError ? boardsQuery : null

  const remember = useCallback((next: TicketDestination) => {
    setStored({ key: storageKey, value: next })
    if (storageKey) setStoredJson(storageKey, next)
  }, [storageKey])

  return {
    boardId,
    boards,
    /** Keep the draft and retry only the missing destination read. */
    failure: failed && {
      projects: projectsQuery.isError,
      retry: () => void failed.refetch(),
      retrying: failed.isFetching,
    },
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
