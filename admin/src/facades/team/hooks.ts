import { useQuery, type QueryClient } from '@tanstack/react-query'
import { uploadTeamAvatar } from '../../lib/uploads'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation } from '../shared/api-hooks'
import { teamKeys } from './keys'

export const teamAvatarRevisionQueryOptions = () => ({
  gcTime: Infinity,
  initialData: 0,
  queryFn: () => 0,
  queryKey: teamKeys.avatarRevision,
  staleTime: Infinity,
})

export const useTeamAvatarRevision = (): number => useQuery(teamAvatarRevisionQueryOptions()).data

const bumpAvatarRevision = (queryClient: QueryClient): void => {
  queryClient.setQueryData<number>(teamKeys.avatarRevision, (current) => (current ?? 0) + 1)
}

/** Owners/admins replace the team's UnlikeOtherAI company avatar. */
export const useUploadTeamAvatar = () => {
  const { token } = useAuthSession()
  return useApiMutation<unknown, File>({
    mutationFn: (_api, file) => uploadTeamAvatar(file, token),
    onSuccess: (_data, _file, { queryClient }) => bumpAvatarRevision(queryClient),
  })
}

/** Owners/admins clear it; UOA falls back to the team icon or a generated image. */
export const useRemoveTeamAvatar = () =>
  useApiMutation<{ ok: boolean }>({
    mutationFn: (apiClient) => apiClient.delete<{ ok: boolean }>('/api/v1/identity/team/avatar'),
    onSuccess: (_data, _vars, { queryClient }) => bumpAvatarRevision(queryClient),
  })
