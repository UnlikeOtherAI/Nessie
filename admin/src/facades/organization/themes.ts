import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ThemeSettingsSchema, CustomThemeManifestSchema, type ThemeChoice } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'

const key = (userId?: string, organizationId?: string, teamId?: string) =>
  ['theme-settings', userId, organizationId, teamId] as const
export const useThemeSettings = () => {
  const api = useApiClient()
  const { me, sessionState } = useAuthSession()
  return useQuery({ queryKey: key(me?.user.id, me?.context.organizationId, me?.context.teamId),
    enabled: sessionState === 'authenticated' && !!me?.context.teamId,
    queryFn: async () => ThemeSettingsSchema.parse(await api.get('/api/themes')) })
}
export const useThemeOperations = () => {
  const api = useApiClient()
  const queries = useQueryClient()
  const invalidate = () => { void queries.invalidateQueries({ queryKey: ['theme-settings'] }) }
  const upload = useMutation({ mutationFn: (input: { archive: string; scope: 'team' | 'organization'; makeDefault: boolean }) =>
    api.post('/api/themes', input), onSuccess: invalidate })
  const changeDefault = useMutation({ mutationFn: (input: { scope: 'team' | 'organization'; value: ThemeChoice | null }) =>
    api.put('/api/themes/default', input), onSuccess: invalidate })
  const remove = useMutation({ mutationFn: (input: { scope: 'team' | 'organization'; id: string }) =>
    api.delete(`/api/themes/${input.id}?scope=${input.scope}`), onSuccess: invalidate })
  return { upload, changeDefault, remove,
    preview: async (archive: string) => CustomThemeManifestSchema.parse(await api.post('/api/themes/preview', { archive })),
    example: () => api.get<{ archive: string }>('/api/themes/example') }
}
