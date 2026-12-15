import { refreshPersonDirectory } from './directory-realtime'
import type { UserRecord } from '../../lib/api-client'
import { userKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export const useUsers = (enabled = true) =>
  useApiQuery<UserRecord[]>({
    enabled,
    path: '/api/v1/identity/users',
    queryKey: userKeys.all,
  })

/**
 * A local write changes the directory and the People roster read from the same
 * rows (`GET /api/v1/identity/people` on an install with no sign-in provider).
 */
const useLocalMemberMutation = <TInput,>(
  run: (apiClient: ReturnType<typeof useApiClient>, input: TInput) => Promise<UserRecord>,
) => {
  const apiClient = useApiClient()
  return useApiMutation<UserRecord, TInput>({
    mutationFn: run,
    onSuccess: (user, _input, { queryClient }) =>
      refreshPersonDirectory(queryClient, apiClient, { kind: 'person', id: user.id, source: 'local' })
        .catch(() => undefined),
  })
}

export const useCreateUser = () =>
  useLocalMemberMutation<{
    channelIds?: string[]
    displayName: string
    email: string
    password: string
    role?: string
  }>((apiClient, input) => apiClient.post<UserRecord>('/api/v1/identity/users', input))

export const useUpdateUserRole = () =>
  useLocalMemberMutation<{ userId: string; role: string }>((apiClient, input) =>
    apiClient.patch<UserRecord>(`/api/v1/identity/users/${input.userId}`, { role: input.role }))

export const useSetUserDeactivated = () =>
  useLocalMemberMutation<{ userId: string; deactivated: boolean }>((apiClient, input) =>
    apiClient.post<UserRecord>(
      `/api/v1/identity/users/${input.userId}/${input.deactivated ? 'deactivate' : 'reactivate'}`,
      {},
    ))
