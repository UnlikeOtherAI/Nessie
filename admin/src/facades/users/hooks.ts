import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { UserRecord } from '../../lib/api-client'
import { peopleKeys, userKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useUsers = (enabled = true) => {
  const apiClient = useApiClient()

  return useQuery<UserRecord[]>({
    enabled,
    queryKey: userKeys.all,
    queryFn: () => apiClient.get('/api/users'),
  })
}

/**
 * A local write changes the directory and the People roster read from the same
 * rows (`GET /api/people` on an install with no sign-in provider).
 */
const useLocalMemberMutation = <TInput, TResult = UserRecord>(
  run: (apiClient: ReturnType<typeof useApiClient>, input: TInput) => Promise<TResult>,
) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: TInput) => run(apiClient, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: userKeys.all })
      void queryClient.invalidateQueries({ queryKey: peopleKeys.all })
    },
  })
}

export const useCreateUser = () =>
  useLocalMemberMutation<{
    channelIds?: string[]
    displayName: string
    email: string
    password: string
    role?: string
  }>((apiClient, input) => apiClient.post<UserRecord>('/api/users', input))

export const useUpdateUserRole = () =>
  useLocalMemberMutation<{ userId: string; role: string }>((apiClient, input) =>
    apiClient.patch<UserRecord>(`/api/users/${input.userId}`, { role: input.role }))

export const useSetUserDeactivated = () =>
  useLocalMemberMutation<{ userId: string; deactivated: boolean }>((apiClient, input) =>
    apiClient.post<UserRecord>(
      `/api/users/${input.userId}/${input.deactivated ? 'deactivate' : 'reactivate'}`,
      {},
    ))
