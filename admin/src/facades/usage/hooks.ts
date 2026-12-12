import type { LocalUsageBy, LocalUsagePeriod, LocalUsageResponse } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { usageKeys } from './keys'
import type { PricingInput, PricingProfile, PricingSyncResult, RepriceResult } from './types'

/** Usage and limits: what each team, agent or person used this period. */
export const useLocalUsage = (by: LocalUsageBy, period: LocalUsagePeriod, enabled: boolean) =>
  useApiQuery<LocalUsageResponse>({
    enabled,
    keepPrevious: true,
    path: withQueryParams('/api/ledger/usage', { by, period }),
    queryKey: usageKeys.local(by, period),
  })

/** Every active price: the owner's own, and the model service's published ones. */
export const usePricingProfiles = (enabled: boolean) =>
  usePagedList<PricingProfile>({
    enabled,
    path: '/api/ledger/tokens/pricing',
    preferenceKey: 'pricing-profiles',
    queryKey: usageKeys.pricing,
  })

export const useSavePricingProfile = () =>
  useApiMutation<PricingProfile, PricingInput>({
    waitForInvalidation: true,
    invalidate: [usageKeys.all],
    mutationFn: (apiClient, input) =>
      apiClient.post<PricingProfile>('/api/ledger/tokens/pricing', {
        ...input,
        currency: 'USD',
        source: 'manual',
      }),
  })

export const useDeletePricingProfile = () =>
  useApiMutation<unknown, string>({
    waitForInvalidation: true,
    invalidate: [usageKeys.all],
    mutationFn: (apiClient, profileId) => apiClient.delete(`/api/ledger/tokens/pricing/${profileId}`),
  })

/** Read the model service's published prices now, and value past usage. */
export const useSyncModelServicePricing = () =>
  useApiMutation<PricingSyncResult>({
    waitForInvalidation: true,
    invalidate: [usageKeys.all],
    mutationFn: (apiClient) => apiClient.post<PricingSyncResult>('/api/ledger/tokens/pricing/sync', {}),
  })

/** Value past usage that was recorded before its model had a price. */
export const useRepricePastUsage = () =>
  useApiMutation<RepriceResult>({
    waitForInvalidation: true,
    invalidate: [usageKeys.all],
    mutationFn: (apiClient) => apiClient.post<RepriceResult>('/api/ledger/tokens/recompute-costs', {}),
  })
