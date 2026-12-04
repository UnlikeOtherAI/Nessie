import { useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  BoardColumnRecord,
  BoardRecord,
  BoardTaskRecord,
  ResourceShareAccess,
  TaskPriority,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { boardSharingKeys, sharedBoardKeys } from './keys'

export type TeamChoice = {
  organizationId: string
  teamId: string
  orgName?: string
  label: string
  access: ResourceShareAccess | null
  canGrant: boolean
}
type BoardLabel = Pick<BoardRecord, 'name' | 'systemNameKey'>
export type ReceivedBoard = BoardLabel & {
  id: string
  columns: BoardColumnRecord[]
  tasks: BoardTaskRecord[]
  truncated: boolean
  access: ResourceShareAccess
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
  const client = useApiClient()
  const cache = useQueryClient()
  const path = `/api/projects/${projectId}/boards/${boardId}/sharing`
  const { me } = useAuthSession()
  const queryKey = boardSharingKeys.board(me?.context.teamId, me?.user.id, projectId, boardId)
  const query = useQuery({
    queryKey,
    queryFn: () => client.get<{ teams: TeamChoice[]; canEdit: boolean }>(path),
    placeholderData: undefined,
  })
  const save = useMutation({
    mutationFn: (
      input: Pick<TeamChoice, 'organizationId' | 'teamId' | 'access'> & {
        previousAccess: ResourceShareAccess | null
      },
    ) => client.put(path, input),
    onSuccess: () => cache.invalidateQueries({ queryKey }),
  })
  return { query, save }
}
export const useReceivedBoards = () => {
  const client = useApiClient()
  const { me } = useAuthSession()
  return useQuery({
    queryKey: sharedBoardKeys.list(me?.context.teamId, me?.user.id),
    placeholderData: undefined,
    queryFn: () =>
      client.get<(BoardLabel & { id: string; access: ResourceShareAccess })[]>('/api/shared-boards'),
  })
}
export const useReceivedBoard = (id: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  const { me } = useAuthSession()
  const queryKey = sharedBoardKeys.detail(me?.context.teamId, me?.user.id, id)
  const path = `/api/shared-boards/${id}`
  const query = useQuery({
    queryKey,
    queryFn: () => client.get<ReceivedBoard>(path),
    enabled: Boolean(id),
    placeholderData: undefined,
    refetchInterval: 15_000,
    retry: false,
  })
  const save = useMutation({
    mutationFn: (input: SharedTicketInput) => client.post(path, input),
    onSettled: () => cache.invalidateQueries({ queryKey }),
  })
  return { query, save }
}
