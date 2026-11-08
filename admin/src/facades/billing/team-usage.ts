import { useQuery } from '@tanstack/react-query'
import type { BillingTeamOverviewV1 } from '@unlikeotherai/billing-statement-protocol'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useUoaBillingCapability } from './hooks'
import { billingApiUrl, useBillingLocale } from './presentation'

export const useUoaTeamUsage = () => {
  const api = useApiClient()
  const capability = useUoaBillingCapability()
  const locale = useBillingLocale()
  const scope = capability.data?.scope
  const canRead = capability.isSuccess && capability.data.canReadTeamUsage === true
  const query = useQuery<BillingTeamOverviewV1>({
    enabled: canRead,
    queryKey: ['billing-team-usage', scope?.organisationId, scope?.teamId, scope?.userId, scope?.tokenVersion, locale],
    queryFn: () => api.get(billingApiUrl('/api/billing/team-overview', locale)),
    staleTime: 0, retry: false, refetchOnWindowFocus: true,
  })
  return { ...query, data: canRead ? query.data : undefined }
}
