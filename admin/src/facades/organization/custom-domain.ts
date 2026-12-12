import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { organizationKeys } from './keys'

type Settings = {
  domain: { hostname: string; challenge: string; activeHostname: string | null } | null
  target: string
  canonical: string
}
const endpoint = '/api/v1/identity/team/custom-domain'

export function useTeamCustomDomain() {
  const api = useApiClient()
  const { me } = useAuthSession()
  const client = useQueryClient()
  const key = organizationKeys.customDomain(me?.context.teamId, me?.session.sessionId)
  const settings = useQuery({ queryKey: key, queryFn: () => api.get<Settings>(endpoint), retry: false })
  const save = useMutation({
    mutationFn: (hostname: string) => api.put<Settings>(endpoint, { hostname }),
    onSuccess: data => client.setQueryData(key, data),
  })
  const remove = useMutation({
    mutationFn: () => api.delete<Settings>(endpoint),
    onSuccess: data => client.setQueryData(key, data),
  })
  const test = useMutation({
    mutationFn: () => api.post<{ hostname: string; ownership: boolean; routing: boolean }>(endpoint + '/test', {}),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  })
  return { settings, save, remove, test }
}
