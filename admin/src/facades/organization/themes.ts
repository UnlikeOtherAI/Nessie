import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { themeSettingsKeys } from './keys'
import { ThemeSettingsSchema, CustomThemeUploadSchema, type ThemeChoice } from '@nessie/schemas'
import { adminQueryClient } from '../../providers/QueryProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useMutation } from '../../providers/useContentMutation'

export const useThemeSettings = (enabled = true) => {
  const api = useApiClient()
  const { me, sessionState, startupSettled } = useAuthSession()
  const context = useTeamContentContext()
  const queryKey = useMemo(() => themeSettingsKeys.scope(me?.user.id, me?.context.organizationId, me?.context.teamId),
    [me?.user.id, me?.context.organizationId, me?.context.teamId])
  useEffect(() => {
    const retire = () => { void adminQueryClient.cancelQueries({ queryKey, exact: true }) }
    context.signal.addEventListener('abort', retire, { once: true })
    return () => context.signal.removeEventListener('abort', retire)
  }, [context, queryKey])
  return useQuery({ queryKey,
    enabled: enabled && sessionState === 'authenticated' && startupSettled !== false && !!me?.context.teamId,
    queryFn: async () => ThemeSettingsSchema.parse(await api.get('/api/v1/identity/themes')) }, adminQueryClient)
}
export const useThemeOperations = () => {
  const api = useApiClient()
  const queries = adminQueryClient
  const invalidate = () => { void queries.invalidateQueries({ queryKey: themeSettingsKeys.all }) }
  const upload = useMutation({ mutationFn: (input: { archive: string; scope: 'team' | 'organization'; makeDefault: boolean }) =>
    api.post('/api/v1/identity/themes', input), onSuccess: invalidate })
  const changeDefault = useMutation({ mutationFn: (input: { scope: 'team' | 'organization'; value: ThemeChoice | null }) =>
    api.put('/api/v1/identity/themes/default', input), onSuccess: invalidate })
  const remove = useMutation({ mutationFn: (input: { scope: 'team' | 'organization'; id: string }) =>
    api.delete(`/api/v1/identity/themes/${input.id}?scope=${input.scope}`), onSuccess: invalidate })
  return { upload, changeDefault, remove,
    preview: async (archive: string) => CustomThemeUploadSchema.parse(await api.post('/api/v1/identity/themes/preview', { archive })),
    example: () => api.get<{ archive: string }>('/api/v1/identity/themes/example') }
}
