import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { LocalUsageBy, LocalUsagePeriod, LocalUsageResponse } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usageKeys } from './keys'
import type {
  BudgetInput,
  BudgetScopeType,
  BudgetStatus,
  PricingInput,
  PricingProfile,
  PricingSyncResult,
  RepriceResult,
} from './types'

// Every read is the owner's (the routes refuse anyone else), so each takes an
// `enabled` flag: a page stands behind `OwnerGate` and must not fire requests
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

export const useBudgets = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<BudgetStatus[]>({
    enabled,
    queryKey: usageKeys.budgets,
    queryFn: () => apiClient.get('/api/v1/billing-platform/ledger/budgets'),
  })
}

// A price or a budget changes every estimate and every budget's standing, so a
// write refreshes the whole usage family rather than guessing which reads.
const useInvalidateUsage = () => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: usageKeys.all })
}

export const useSaveBudget = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: (input: BudgetInput) =>
      apiClient.put<BudgetStatus>('/api/v1/billing-platform/ledger/budget', input),
    onSuccess: () => invalidate(),
  })
}

export const useDeleteBudget = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: (target: { scopeType: BudgetScopeType; scopeId: string }) =>
      apiClient.delete(
        `/api/v1/billing-platform/ledger/budget?scopeType=${target.scopeType}&scopeId=${target.scopeId}`,
      ),
    onSuccess: () => invalidate(),
  })
}

/** Every active price: the owner's own, and the model service's published ones. */
export const usePricingProfiles = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<PricingProfile[]>({
    enabled,
    queryKey: usageKeys.pricing,
    queryFn: () => apiClient.get('/api/v1/billing-platform/ledger/tokens/pricing'),
  })
}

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
    mutationFn: (profileId: string) =>
      apiClient.delete(`/api/v1/billing-platform/ledger/tokens/pricing/${profileId}`),
    onSuccess: () => invalidate(),
  })
}

/** Read the model service's published prices now, and value past usage. */
export const useSyncModelServicePricing = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: () =>
      apiClient.post<PricingSyncResult>('/api/v1/billing-platform/ledger/tokens/pricing/sync', {}),
    onSuccess: () => invalidate(),
  })
}

/** Value past usage that was recorded before its model had a price. */
export const useRepricePastUsage = () => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateUsage()
  return useMutation({
    mutationFn: () =>
      apiClient.post<RepriceResult>('/api/v1/billing-platform/ledger/tokens/recompute-costs', {}),
    onSuccess: () => invalidate(),
  })
}
