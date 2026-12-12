import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@nessie/client-core'
import type { BillingRegionV1, BillingRegionViewV1 } from '@unlikeotherai/billing-statement-protocol'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { currentBrowserSignals, detectBillingRegion } from './region-detection'
import { billingKeys } from './keys'
import { useUoaBillingCapability } from './hooks'

export type { BillingRegionV1, BillingRegionViewV1 }

/** The three regions in the order they are offered, each with the currency it bills in. */
export const BILLING_REGIONS: readonly { region: BillingRegionV1; currency: 'GBP' | 'USD' | 'EUR' }[] = [
  { region: 'UK', currency: 'GBP' }, { region: 'US', currency: 'USD' }, { region: 'EUROPE', currency: 'EUR' },
]

/** The region read's key: the billing capability scope, as every other UOA billing read is keyed. */
export const billingRegionKey = (scope: { userId: string; organisationId: string; teamId: string | null;
  tokenVersion: number } | undefined) => [...billingKeys.region, scope?.userId ?? 'pending',
  scope?.organisationId ?? 'pending', scope?.teamId ?? 'pending', scope?.tokenVersion ?? -1] as const

/**
 * The organisation's billing region, as UOA states it: chosen or not, what it suggests, and whether this person
 * may choose. Keyed by the billing capability scope, like every other UOA billing read.
 */
export const useBillingRegion = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const api = useApiClient()
  const capability = useUoaBillingCapability()
  const scope = capability.data?.scope
  return useQuery<BillingRegionViewV1>({
    enabled: enabled && scope !== undefined,
    queryKey: billingRegionKey(scope),
    queryFn: () => api.get('/api/v1/billing-platform/billing/region'),
    retry: false, staleTime: 0,
  })
}

/**
 * The one-shot intent (docs/navigation/overview.md §8) a new organisation lands on Credits and billing with when
 * its region could not be set as it was created: the page asks for the region first, and says why.
 */
export const BILLING_REGION_INTENT = 'billing_region'
export const BILLING_REGION_UNSET_PATH = `/admin/billing?${BILLING_REGION_INTENT}=unset`
export const BILLING_ORGANIZATION_CREATED_PATH = `/admin/billing?${BILLING_REGION_INTENT}=created`

/** Choose the session organisation's region through the relay; UOA decides who may. */
export const postBillingRegion = (api: Pick<ApiClient, 'post'>, region: BillingRegionV1) =>
  api.post<BillingRegionViewV1>('/api/v1/billing-platform/billing/region', { region })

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
    mutationFn: (region: BillingRegionV1) => postBillingRegion(api, region),
    onSuccess: async () => {
      await Promise.all([billingKeys.region, billingKeys.overview, billingKeys.recurringAddons]
        .map((queryKey) => cache.invalidateQueries({ queryKey })))
    },
  })
}

/**
 * The region to prefill for this person (`detectBillingRegion`): UOA's billing-country suggestion for an organisation,
 * then the country `/api/auth/me` saw this session's requests come from, then the browser's.
 */
export const useDetectedBillingRegion = (
  suggested?: Pick<BillingRegionViewV1, 'suggested_region' | 'suggested_from'>,
): BillingRegionV1 => {
  const detectedCountry = useAuthSession().me?.detectedCountry
  const browser = useMemo(currentBrowserSignals, [])
  return detectBillingRegion({ suggested, detectedCountry, browser })
}
