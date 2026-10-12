import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BillingRegionV1, BillingRegionViewV1 } from '@unlikeotherai/billing-statement-protocol'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { billingKeys } from './keys'
import { useUoaBillingCapability } from './hooks'

export type { BillingRegionV1, BillingRegionViewV1 }

/** The three regions in the order they are offered, each with the currency it bills in. */
export const BILLING_REGIONS: readonly { region: BillingRegionV1; currency: 'GBP' | 'USD' | 'EUR' }[] = [
  { region: 'UK', currency: 'GBP' }, { region: 'US', currency: 'USD' }, { region: 'EUROPE', currency: 'EUR' },
]

/** The region read's key: the billing capability scope, as every other UOA billing read is keyed. */
export const billingRegionKey = (scope: { userId: string; organisationId: string; teamId: string;
  tokenVersion: number } | undefined) => [...billingKeys.region, scope?.userId ?? 'pending',
  scope?.organisationId ?? 'pending', scope?.teamId ?? 'pending', scope?.tokenVersion ?? -1] as const

/**
 * The organisation's billing region, as UOA states it: chosen or not, what it suggests, and whether this person
 * may choose. Keyed by the billing capability scope, like every other UOA billing read.
 */
export const useBillingRegion = () => {
  const api = useApiClient()
  const capability = useUoaBillingCapability()
  const scope = capability.data?.scope
  return useQuery<BillingRegionViewV1>({
    enabled: scope !== undefined,
    queryKey: billingRegionKey(scope),
    queryFn: () => api.get('/api/billing/region'),
    retry: false, staleTime: 0,
  })
}

type QueryFacts = { isPending: boolean; isError: boolean; fetchStatus: 'fetching' | 'paused' | 'idle' }

/** What the region section can show, read from the billing capability and the region read together. */
export type BillingRegionState =
  | { kind: 'loading' }
  | { kind: 'error'; failed: 'capability' | 'region' }
  | { kind: 'none' }
  | { kind: 'view'; view: BillingRegionViewV1 }

/**
 * The region read waits for the capability's scope, and a query that waits is neither loading nor failed, so its
 * own flags alone would let the section render with no answer. Loading lasts until both have answered; a
 * capability nobody is asking for (no session) or one with no scope shows nothing; only an answer is a view.
 */
export const billingRegionState = (
  capability: QueryFacts & { data?: { scope?: unknown } },
  region: Omit<QueryFacts, 'fetchStatus'> & { data?: BillingRegionViewV1 },
): BillingRegionState => {
  if (capability.isError) return { kind: 'error', failed: 'capability' }
  if (capability.isPending) return capability.fetchStatus === 'idle' ? { kind: 'none' } : { kind: 'loading' }
  if (!capability.data?.scope) return { kind: 'none' }
  if (region.isError) return { kind: 'error', failed: 'region' }
  return region.data ? { kind: 'view', view: region.data } : { kind: 'loading' }
}

/** Choose the region, once. UOA keeps it; afterwards every UOA billing read is read again. */
export const useSetBillingRegion = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    // The region choice renders its own refusal beside the choice.
    onError: () => undefined,
    mutationFn: (region: BillingRegionV1) => api.post<BillingRegionViewV1>('/api/billing/region', { region }),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: billingKeys.region })
    },
  })
}
