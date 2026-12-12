import { useMemo } from 'react'
import { findTeamMainChat } from '@nessie/schemas'

import { useProjectBoards } from '../../facades/boards/hooks'
import { useChannels } from '../../facades/channels/hooks'
import { orderFamilyLists, type FamilyList } from './list-model'

/**
 * The family's lists, from the reads the work interface already makes: the
 * family chat (`GET /api/v1/messaging/channels`, `findTeamMainChat`) names the family's own
 * project, and that project's boards (`GET /api/v1/tasks/projects/:id/boards`) are the
 * lists. The Calendar uses the same hook to find To do.
 */
export const useFamilyLists = () => {
  const channels = useChannels()
  const projectId = findTeamMainChat(channels.data ?? [])?.projectId ?? undefined
  const boards = useProjectBoards(projectId)
  const lists = useMemo<FamilyList[]>(() => orderFamilyLists(boards.data ?? []), [boards.data])
  const toDo = lists.find((list) => list.kind === 'toDo')?.board ?? null
  return {
    isError: channels.isError || boards.isError,
    // Without a family chat there is no project to read, which is an answer, not a wait.
    isPending: channels.isPending || (Boolean(projectId) && boards.isPending),
    lists,
    projectId,
    refetch: () => {
      void channels.refetch()
      if (projectId) void boards.refetch()
    },
    /** Where a dated item for the family goes: the To do list of the family's project. */
    toDo: projectId && toDo ? { boardId: toDo.id, projectId } : null,
  }
}

export type FamilyLists = ReturnType<typeof useFamilyLists>
