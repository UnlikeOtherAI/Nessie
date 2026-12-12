import { usePagedList } from '../pagination/usePagedList'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { LocalUsageBy, LocalUsagePeriod, LocalUsageResponse } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usageKeys } from './keys'
import type {
  PricingInput,
  PricingProfile,
  PricingSyncResult,
  RepriceResult,
} from './types'

// Every read is the owner's (the routes refuse anyone else), so each takes an
// `enabled` flag: a page stands behind `OrganizationAdminGate` and must not fire requests
// the gate is about to refuse on screen.

/** Usage and limits: what each team, agent or person used this period. */
export const useLocalUsage = (by: LocalUsageBy, period: LocalUsagePeriod, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<LocalUsageResponse>({
    enabled,
    // Switching the breakdown or the period keeps the last answer on screen
    // until the next arrives, rather than a skeleton between two tables.
    placeholderData: keepPreviousData,
    queryKey: usageKeys.local(by, period),
    queryFn: () => apiClient.get(`/api/v1/billing-platform/ledger/usage?by=${by}&period=${period}`),
  })
}

// A price changes every estimate, so a write refreshes the whole usage family
// rather than guessing which reads.
const useInvalidateUsage = () => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: usageKeys.all })
}

/** Every active price: the owner's own, and the model service's published ones. */
export const usePricingProfiles = (enabled: boolean) => usePagedList<PricingProfile>({
    preferenceKey: 'pricing-profiles',
  enabled, path: '/api/v1/billing-platform/ledger/tokens/pricing', queryKey: usageKeys.pricing,
})

export const useSavePricingProfile = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: (input: PricingInput) =>
      apiClient.post<PricingProfile>('/api/v1/billing-platform/ledger/tokens/pricing', {
        ...input,
        currency: 'USD',
        source: 'manual',
      }),
    onSuccess: () => invalidate(),
  })
}

export const useDeletePricingProfile = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: (profileId: string) => apiClient.delete(`/api/v1/billing-platform/ledger/tokens/pricing/${profileId}`),
    onSuccess: () => invalidate(),
  })
}

/** Read the model service's published prices now, and value past usage. */
export const useSyncModelServicePricing = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: () => apiClient.post<PricingSyncResult>('/api/v1/billing-platform/ledger/tokens/pricing/sync', {}),
    onSuccess: () => invalidate(),
  })
}

/** Value past usage that was recorded before its model had a price. */
export const useRepricePastUsage = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: () => apiClient.post<RepriceResult>('/api/v1/billing-platform/ledger/tokens/recompute-costs', {}),
    onSuccess: () => invalidate(),
  })
}
