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
  costSource?: string
  costUnit?: string
  estimatedUnitCost?: number
  latencyExpectation?: string
  dataHandling?: string
  currentRevisionId?: string
  pricingCurrency?: string
  pricingAsOf?: string
  routeGraph: { stages: Array<{ id: string; provider: string; model: string; role: string }> }
}

export type ProfileDraft = {
  label: string
  enabled: boolean
  guidance: string
  limitations: string
  intendedUses: string
  costSource: string
  costUnit: string
  pricingCurrency: string
  pricingAsOf: string
  estimatedUnitCost?: number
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
  costSource: draft.costSource.trim(),
  costUnit: draft.costUnit.trim(),
  ...(draft.pricingCurrency.trim() ? { pricingCurrency: draft.pricingCurrency.trim().toUpperCase() }
    : profile ? { pricingCurrency: null } : {}),
  ...(draft.pricingAsOf ? { pricingAsOf: draft.pricingAsOf }
    : profile ? { pricingAsOf: null } : {}),
  ...(draft.estimatedUnitCost === undefined ? profile ? { estimatedUnitCost: null } : {}
    : { estimatedUnitCost: draft.estimatedUnitCost }),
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

export const useApproveCuratedProfile = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post<CuratedProfile>(`/api/inference/routing-profiles/${id}/approve`),
    onSuccess: () => cache.invalidateQueries({ queryKey: inferenceProfileKeys.all }),
  })
}
