import { useEffect, useMemo } from 'react'
import { sessionOutsideApp } from '../team/interface'
import { useQuery } from '@tanstack/react-query'
import { themeSettingsKeys } from './keys'
import { ThemeSettingsSchema, CustomThemeUploadSchema, type ThemeChoice } from '@nessie/schemas'
import { adminQueryClient } from '../../providers/QueryProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useMutation } from '../../providers/useContentMutation'

export const useThemeSettings = () => {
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
    // A session with no team in its app has no team catalogue to read (docs/standards/two-apps.md).
    enabled: sessionState === 'authenticated' && startupSettled !== false && !!me?.context.teamId
      && !sessionOutsideApp(me),
    queryFn: async () => ThemeSettingsSchema.parse(await api.get('/api/themes')) }, adminQueryClient)
}
export const useThemeOperations = () => {
  const api = useApiClient()
  const queries = adminQueryClient
  const invalidate = () => { void queries.invalidateQueries({ queryKey: themeSettingsKeys.all }) }
  const upload = useMutation({ mutationFn: (input: { archive: string; scope: 'team' | 'organization'; makeDefault: boolean }) =>
    api.post('/api/themes', input), onSuccess: invalidate })
  const changeDefault = useMutation({ mutationFn: (input: { scope: 'team' | 'organization'; value: ThemeChoice | null }) =>
    api.put('/api/themes/default', input), onSuccess: invalidate })
  const remove = useMutation({ mutationFn: (input: { scope: 'team' | 'organization'; id: string }) =>
    api.delete(`/api/themes/${input.id}?scope=${input.scope}`), onSuccess: invalidate })
  return { upload, changeDefault, remove,
    preview: async (archive: string) => CustomThemeUploadSchema.parse(await api.post('/api/themes/preview', { archive })),
    example: () => api.get<{ archive: string }>('/api/themes/example') }
}
