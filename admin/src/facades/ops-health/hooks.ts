import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { OpsHealthResponseSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useIsSuperAdmin } from '../auth/hooks'
import { opsHealthKeys } from './keys'

export const opsHealthQueryOptions = (api: ApiClient, permitted: boolean) => ({
  queryKey: opsHealthKeys.all,
  queryFn: () => {
    if (!permitted) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
    return api.get('/api/v1/billing-platform/ops/health', OpsHealthResponseSchema)
  },
  enabled: permitted,
  refetchInterval: 10_000,
})
export const useOpsHealth = () => useQuery(opsHealthQueryOptions(useApiClient(), useIsSuperAdmin()))
export const useRefreshOpsHealth = () => {
  const client = useQueryClient()
  return useMutation({ mutationFn: async () => client.invalidateQueries({ queryKey: opsHealthKeys.all }) })
}
