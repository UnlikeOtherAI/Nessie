import { createAuthSessionApi } from '@nessie/client-core'
import { isAdminRole, type MeResponse, type SessionSummary, type UserPreferences } from '@nessie/schemas'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import { getBaseUrl, type AuthProviderDescriptor } from '../../lib/api-client'
import { resolveNavigationStyle, type NavigationStyle } from '../../lib/navigation-style'
import { uploadMyUoaAvatar } from '../../lib/uploads'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { authKeys } from './keys'

const bumpMyAvatarRevision = (queryClient: QueryClient): void => {
  queryClient.setQueryData<number>(authKeys.myAvatarRevision, (current) => (current ?? 0) + 1)
}

export type { SessionSummary } from '@nessie/schemas'

export const isOrganizationAdminSession = (me: MeResponse | null): boolean =>
  me?.user.roleIds.some(isAdminRole) ?? false

export const useIsOrganizationAdmin = (): boolean => isOrganizationAdminSession(useAuthSession().me)

export const useAuthProviders = ({ enabled = true }: { enabled?: boolean } = {}) =>
  useQuery<AuthProviderDescriptor[]>({
    enabled,
    queryFn: () => createAuthSessionApi(getBaseUrl()).fetchProviders(),
    queryKey: authKeys.providers,
    staleTime: 60_000,
  })

export const useSessionMe = () => {
  const { applyMeResponse, me } = useAuthSession()
  const query = useApiQuery<MeResponse>({
    enabled: Boolean(me),
    initialData: me ?? undefined,
    path: '/api/auth/me',
    queryKey: authKeys.me,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  })
  const { data } = query
  useEffect(() => {
    if (data) void applyMeResponse(data)
  }, [applyMeResponse, data])
  return query
}

export const useUpdatePreferences = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const { applyMeResponse } = useAuthSession()
  return useMutation<MeResponse, Error, UserPreferences>({
    mutationFn: (preferences) => apiClient.patch<MeResponse>('/api/auth/me/preferences', preferences),
    onMutate: () => queryClient.cancelQueries({ queryKey: authKeys.me }),
    onSuccess: async (me) => {
      queryClient.setQueryData(authKeys.me, me)
      await applyMeResponse(me)
    },
    scope: { id: 'user-preferences' },
  })
}

export const useNavigationStyle = (): NavigationStyle =>
  resolveNavigationStyle(useAuthSession().me?.user.preferences)

export const useNavigationStyleSetting = () => {
  const { me } = useAuthSession()
  const { isError, isPending, isSuccess, mutate, variables } = useUpdatePreferences()
  const saved = me?.user.preferences?.navigationStyle
  const chosen: NavigationStyle | undefined = isPending ? variables?.navigationStyle ?? saved : saved
  const setStyle = useCallback((next: NavigationStyle) => {
    if (next !== chosen) mutate({ navigationStyle: next })
  }, [chosen, mutate])
  return {
    chosen,
    saveFailed: isError,
    saved: isSuccess,
    saving: isPending,
    setStyle,
    style: resolveNavigationStyle({ navigationStyle: chosen }),
  }
}

export type AgentSetupMode = NonNullable<UserPreferences['agentSetupMode']>

export const useAgentSetupModeSetting = () => {
  const { me } = useAuthSession()
  const { isPending, mutate, variables } = useUpdatePreferences()
  const saved = me?.user.preferences?.agentSetupMode
  const chosen: AgentSetupMode | undefined = isPending ? variables?.agentSetupMode ?? saved : saved
  const setMode = useCallback((next: AgentSetupMode) => {
    if (next !== (chosen ?? 'simple')) mutate({ agentSetupMode: next })
  }, [chosen, mutate])
  return { mode: chosen ?? 'simple', setMode }
}

export const useSessions = () =>
  useApiQuery<SessionSummary[]>({
    path: '/api/auth/sessions',
    queryKey: authKeys.sessions,
  })

export const useRevokeSession = () =>
  useApiMutation<{ revoked: number }, string>({
    invalidate: [authKeys.sessions],
    mutationFn: (apiClient, sessionId) => apiClient.delete<{ revoked: number }>(`/api/auth/sessions/${sessionId}`),
  })

export const useChangePassword = () =>
  useApiMutation<{ ok: boolean }, { currentPassword: string; newPassword: string }>({
    gcTime: 0,
    mutationFn: (apiClient, input) => apiClient.post('/api/auth/password', input),
  })

export const useUpdateMyAvatar = () => {
  const { applyMeResponse } = useAuthSession()
  return useApiMutation<MeResponse, string | null>({
    mutationFn: (apiClient, avatarAttachmentId) => apiClient.patch<MeResponse>('/api/auth/me/avatar', { avatarAttachmentId }),
    onSuccess: (me) => applyMeResponse(me),
  })
}

export const useMyAvatarRevision = (): number =>
  useQuery({
    gcTime: Infinity,
    initialData: 0,
    queryFn: () => 0,
    queryKey: authKeys.myAvatarRevision,
    staleTime: Infinity,
  }).data

export const useUploadMyUoaAvatar = () => {
  const { token } = useAuthSession()
  return useApiMutation<void, File>({
    mutationFn: (_api, file) => uploadMyUoaAvatar(file, token),
    onSuccess: (_data, _file, { queryClient }) => bumpMyAvatarRevision(queryClient),
  })
}

export const useRemoveMyUoaAvatar = () =>
  useApiMutation<{ ok: boolean }>({
    mutationFn: (apiClient) => apiClient.delete<{ ok: boolean }>('/api/auth/me/avatar/uoa'),
    onSuccess: (_data, _vars, { queryClient }) => bumpMyAvatarRevision(queryClient),
  })

export const isSuperAdminSession = (me: MeResponse | null): boolean => me?.user.superAdmin ?? false
export const useIsSuperAdmin = (): boolean => isSuperAdminSession(useAuthSession().me)
