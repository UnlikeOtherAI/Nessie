import { useQuery } from '@tanstack/react-query'
import { BillingAccessSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { billingKeys } from './keys'

export const useBillingAccess = () => {
  const api = useApiClient()
  const { me } = useAuthSession()
  const enabled = me?.auth.providerType === 'uoa'
  const query = useQuery({
    queryKey: billingKeys.access(me?.user.id, me?.context.organizationId, me?.context.teamId, me?.session.sessionId),
    queryFn: async () => BillingAccessSchema.parse(await api.get('/api/billing/access')),
    enabled, staleTime: 0, retry: false, refetchOnWindowFocus: 'always',
    refetchInterval: 30_000, refetchIntervalInBackground: false,
  })
  // A previous successful snapshot cannot allow work while the authority is unavailable.
  return { ...query, required: enabled, blocked: enabled && (query.isError || !query.data?.access.allowed) }
}
export type BillingAccessQuery = ReturnType<typeof useBillingAccess>
