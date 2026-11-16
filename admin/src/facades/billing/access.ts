import { useShellAttentionCarrier } from '../realtime/shell-attention-carrier'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BillingAccessSchema, type BillingAccess } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { billingKeys } from './keys'
import { useSessionQueryClient } from '../../providers/session-query-client'
import { copyShellBootQuery, useShellBootRefusalSubscription } from '../auth/shell-boot'

export const useBillingAccess = () => {
  const carrier = useShellAttentionCarrier()
  const api = useApiClient()
  const { me } = useAuthSession()
  const sessionClient = useSessionQueryClient()
  const client = useQueryClient()
  const queryKey = billingKeys.access(me?.user.id, me?.context.organizationId,
    me?.context.teamId, me?.session.sessionId)
  copyShellBootQuery(sessionClient, client, queryKey)
  const enabled = me?.auth.providerType === 'uoa'
  const subscribed = useShellBootRefusalSubscription(client, queryKey, Boolean(enabled))
  const query = useQuery<BillingAccess | null>({
    queryKey,
    queryFn: async () => BillingAccessSchema.parse(await api.get('/api/billing/access')),
    enabled, subscribed, staleTime: 60_000, retry: false, retryOnMount: false, refetchOnWindowFocus: !carrier,
    refetchInterval: carrier ? false : 60_000, refetchIntervalInBackground: false,
  })
  // Only UOA's own answer holds access. A check that fails pauses nothing: the last
  // answer stands, and every paid action still asks UOA before it is dispatched.
  // Nor does a check still on its way: the page's own reads start beside it, the API
  // refuses them while access is held, and the hold page replaces the work once UOA says so.
  const held = enabled && query.data?.access.allowed === false
  return { ...query, required: enabled, held }
}
export type BillingAccessQuery = ReturnType<typeof useBillingAccess>
