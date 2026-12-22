import type {
  BoardColumnRecord,
  BoardRecord,
  BoardTaskRecord,
  BoardShareAccess,
  ProjectSharedTeam,
  TaskPriority,
} from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { boardSharingKeys, sharedBoardKeys } from './keys'

export type TeamChoice = {
  organizationId: string
  teamId: string
  orgName?: string
  label: string
  access: BoardShareAccess | null
  canGrant: boolean
}
type BoardLabel = Pick<BoardRecord, 'name' | 'systemNameKey'>
export type ReceivedBoard = BoardLabel & {
  id: string
  columns: BoardColumnRecord[]
  tasks: BoardTaskRecord[]
  truncated: boolean
  access: BoardShareAccess
  canCreate: boolean
}
export type SharedTicketInput = {
  ticket?: { id: string; updatedAt: string }
  title: string
  detail: string
  priority: TaskPriority
  columnId: string
}

export const useBoardSharing = (projectId: string, boardId: string) => {
  const path = `/api/v1/tasks/projects/${projectId}/boards/${boardId}/sharing`
  const { me } = useAuthSession()
  const queryKey = boardSharingKeys.board(me?.context.teamId, me?.user.id, projectId, boardId)
  const query = useApiQuery<{ teams: TeamChoice[]; canEdit: boolean }>({
    path,
    placeholderData: undefined,
    queryKey,
  })
  const save = useApiMutation({
    waitForInvalidation: true,
    invalidate: [queryKey],
    mutationFn: (
      client,
      input: Pick<TeamChoice, 'organizationId' | 'teamId' | 'access'> & {
        previousAccess: BoardShareAccess | null
      },
    ) => client.put(path, input),
  })
  return { query, save }
}

export const useReceivedBoards = () => {
  const { me } = useAuthSession()
  return useApiQuery<(BoardLabel & {
    id: string
    access: BoardShareAccess
    /** The team it belongs to; absent from an older API build. */
    sourceTeam?: ProjectSharedTeam
  })[]>({
    enabled: me?.context.standing !== 'guest',
    path: '/api/v1/tasks/shared-boards',
    placeholderData: undefined,
    queryKey: sharedBoardKeys.list(me?.context.teamId, me?.user.id),
  })
}

export const useReceivedBoard = (id: string) => {
  const { me } = useAuthSession()
  const queryKey = sharedBoardKeys.detail(me?.context.teamId, me?.user.id, id)
  const path = `/api/v1/tasks/shared-boards/${id}`
  const query = useApiQuery<ReceivedBoard>({
    enabled: Boolean(id),
    path,
    placeholderData: undefined,
    queryKey,
    refetchInterval: 15_000,
    retry: false,
  })
  const save = useApiMutation({
    mutationFn: (client, input: SharedTicketInput) => client.post(path, input),
    onSettled: (_data, _error, _vars, { queryClient }) => queryClient.invalidateQueries({ queryKey }),
  })
  return { query, save }
}
