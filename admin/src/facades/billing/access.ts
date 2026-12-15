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
    queryFn: async () => BillingAccessSchema.parse(await api.get('/api/v1/billing-platform/billing/access')),
    enabled, staleTime: 0, retry: false, refetchOnWindowFocus: 'always',
    refetchInterval: 30_000, refetchIntervalInBackground: false,
  })
  // Only UOA's own answer holds access. A check that fails pauses nothing: the last
  // answer stands, and every paid action still asks UOA before it is dispatched.
  // Nor does a check still on its way: the page's own reads start beside it, the API
  // refuses them while access is held, and the hold page replaces the work once UOA says so.
  const held = enabled && query.data?.access.allowed === false
  return { ...query, required: enabled, held }
}
export type BillingAccessQuery = ReturnType<typeof useBillingAccess>
