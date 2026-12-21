import { devSnapshot } from '../../lib/dev-snapshots'
import { BuilderellaComputersSchema, BuilderellaReplySchema, type BuilderellaDispatch } from '@nessie/schemas'
import { useAdmittedQuery, useApiMutation } from '../shared/api-hooks'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { devKeys } from './keys'

const path = '/api/v1/executors/dev/builderella'
export const useBuilderellaComputers = (enabled: boolean) => {
  const { generation } = useTeamContentContext()
  return useAdmittedQuery({
    ...devSnapshot(devKeys.builderella(generation), BuilderellaComputersSchema),
    enabled, queryKey: devKeys.builderella, queryFn: api => api.get(path, BuilderellaComputersSchema),
    refetchInterval: 5000, retry: false, staleTime: 0,
  })
}
export const useBuilderellaExchange = () => useApiMutation({
  gcTime: 0, retry: false,
  mutationFn: (api, input: BuilderellaDispatch) => api.post(path + '/exchange', input, undefined, BuilderellaReplySchema),
})
