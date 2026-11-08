import { useQuery } from '@tanstack/react-query'
import type { BillingOrganisationOverviewV1 } from '@unlikeotherai/billing-statement-protocol'
import type { UoaBillingCapability } from '@nessie/schemas'
import type { BillingCustomerLocale } from '@unlikeotherai/billing-statement-protocol'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useUoaBillingCapability } from './hooks'
import { billingKeys } from './keys'
import { billingApiUrl, useBillingLocale } from './presentation'

export const billingOrganisationOverviewKey = (
  scope: UoaBillingCapability['scope'] | undefined, locale: BillingCustomerLocale,
) => [...billingKeys.overview, scope?.organisationId, scope?.teamId,
  scope?.userId, scope?.tokenVersion, locale] as const

export const useUoaOrganisationBilling = () => {
  const api = useApiClient()
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  const scope = capability.data?.scope
  return useQuery<BillingOrganisationOverviewV1>({
    enabled: capability.isSuccess && capability.data.canManageBilling,
    queryKey: billingOrganisationOverviewKey(scope, locale),
    queryFn: () => api.get(billingApiUrl('/api/billing/overview', locale)),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  })
}
