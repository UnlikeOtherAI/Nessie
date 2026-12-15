import { useMemo } from 'react'
import { SavedBoardCardsSchema } from '@nessie/schemas'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { taskKeys } from '../tasks/keys'
import { useBoardTasks } from './hooks'

/** Full board data remains canonical; this narrow projection can survive a reload. */
export const useSavedBoardCards = (projectId?: string, boardId?: string) => {
  const source = useBoardTasks(projectId, boardId)
  const key = useMemo(() => taskKeys.boardCards(projectId, boardId), [projectId, boardId])
  const sourceKey = useMemo(() => taskKeys.forBoard(projectId, boardId), [projectId, boardId])
  return useSavedProductRead(key, SavedBoardCardsSchema, source, sourceKey)
}
