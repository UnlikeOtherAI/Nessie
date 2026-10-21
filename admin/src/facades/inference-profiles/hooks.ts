import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { inferenceProfileKeys } from './keys'
import type { DeploymentModelRecord } from '../inference-models/hooks'

export type CuratedProfile = {
  id: string
  label: string
  enabled: boolean
  mode: string
  lifecycleStatus: 'draft' | 'approved' | 'deprecated'
  guidance?: string
  limitations?: string
  intendedUses?: string
  latencyExpectation?: string
  dataHandling?: string
  currentRevisionId?: string
  routeGraph: { stages: Array<{ id: string; provider: string; model: string; role: string }> }
}

/** A profile as the model pickers offer it to anyone in the organisation. */
export type OfferedModelProfile = {
  id: string
  label: string
  guidance: string
  provider: string
  model: string
}

export type ProfileDraft = {
  label: string
  enabled: boolean
  guidance: string
  limitations: string
  intendedUses: string
  latencyExpectation: string
  dataHandling: string
  provider: string
  model: string
}

const bodyFor = (draft: ProfileDraft, profile?: CuratedProfile) => ({
  label: draft.label.trim(),
  enabled: draft.enabled,
  guidance: draft.guidance.trim(),
  limitations: draft.limitations.trim(),
  intendedUses: draft.intendedUses.trim(),
  latencyExpectation: draft.latencyExpectation.trim(),
  dataHandling: draft.dataHandling.trim(),
  ...(!profile ? { mode: 'single', streamPolicy: 'primary-only', exposure: 'standard' } : {}),
  ...(!profile || (profile.mode === 'single' && profile.routeGraph.stages.length === 1) ? {
    routeGraph: { stages: [{ ...(profile?.routeGraph.stages[0] ?? { id: 'answer', role: 'executor' }),
      provider: draft.provider, model: draft.model, userVisible: true }] },
  } : {}),
})

export const useCuratedProfiles = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: inferenceProfileKeys.all,
    queryFn: () => api.get<CuratedProfile[]>('/api/inference/routing-profiles'),
  })
}

/** The profiles every member's model pickers offer in their own section. */
export const useOfferedModelProfiles = (enabled = true) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: inferenceProfileKeys.offered,
    queryFn: () => api.get<OfferedModelProfile[]>('/api/inference/routing-profiles/offered'),
    staleTime: 60_000,
  })
}

export const useProfileModelSearch = (search: string) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(search.trim()),
    queryKey: inferenceProfileKeys.modelSearch(search),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const query = new URLSearchParams({ model: search.trim(), limit: '100' })
      const response = await api.getPage<DeploymentModelRecord[]>(`/api/inference/model-catalog?${query}`)
      return response.data.filter((model) => model.enabled)
    },
  })
}

/**
 * The models a profile may run on — switched on at the organisation — in one
 * read of up to a hundred pairs, for an editor that filters as the person
 * types. A catalogue past that is narrowed by the search above it.
 */
export const useEnabledModelOptions = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: inferenceProfileKeys.modelSearch(''),
    queryFn: async () => {
      const response = await api.getPage<DeploymentModelRecord[]>('/api/inference/model-catalog?limit=100')
      return response.data.filter((model) => model.enabled)
    },
  })
}

export const useSaveCuratedProfile = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ profile, draft }: { profile?: CuratedProfile; draft: ProfileDraft }) =>
      profile ? api.patch<CuratedProfile>(`/api/inference/routing-profiles/${profile.id}`, bodyFor(draft, profile))
        : api.post<CuratedProfile>('/api/inference/routing-profiles', bodyFor(draft)),
    onSuccess: () => cache.invalidateQueries({ queryKey: inferenceProfileKeys.all }),
  })
}
