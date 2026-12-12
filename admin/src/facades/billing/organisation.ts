import { useQuery } from '@tanstack/react-query'
import type { BillingOrganisationOverviewV1 } from '@unlikeotherai/billing-statement-protocol'
import type { UoaBillingCapability } from '@nessie/schemas'
import type { BillingCustomerLocale } from '@unlikeotherai/billing-statement-protocol'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useUoaBillingCapability } from './hooks'
import { billingKeys } from './keys'
import { billingApiUrl, useBillingLocale } from './presentation'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'

export const billingOrganisationOverviewKey = (
  scope: UoaBillingCapability['scope'] | undefined, locale: BillingCustomerLocale,
) => [...billingKeys.overview, scope?.organisationId, scope?.teamId,
  scope?.userId, scope?.tokenVersion, locale] as const

export const useUoaOrganisationBilling = (options: { pollForAttention?: boolean } = {}) => {
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const polling = options.pollForAttention === true
  const capability = useUoaBillingCapability({ uoaSessionOnly: polling, pollForAttention: polling })
  const locale = useBillingLocale()
  const scope = capability.data?.scope
  const canRead = capability.isSuccess && capability.data.canManageBilling
  const query = useQuery<BillingOrganisationOverviewV1>({
    enabled: canRead && (!polling || session?.me?.auth.providerType === 'uoa'),
    queryKey: billingOrganisationOverviewKey(scope, locale),
    queryFn: () => api.get(billingApiUrl('/api/v1/billing-platform/billing/overview', locale)),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: polling ? 60_000 : false,
    refetchIntervalInBackground: false,
  })
  return { ...query, data: canRead ? query.data : undefined }
}
