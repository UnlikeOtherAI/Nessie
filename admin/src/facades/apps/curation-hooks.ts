import { useLayerRead } from '../../providers/LayerReadActivityProvider'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AppCurationRecordSchema, type AppCurationRecord, type AppCurationWrite } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { appKeys } from './keys'

export const useAppCuration = (appId: string, enabled: boolean) => {
  const client = useApiClient()
  const layerEnabled = useLayerRead(appKeys.curation(appId), enabled)
  return useQuery({ queryKey: appKeys.curation(appId), enabled: layerEnabled, gcTime: 0, staleTime: 0,
    queryFn: () => client.get(`/api/apps/${appId}/curation`, AppCurationRecordSchema),
    refetchInterval: (query) => ['pending', 'checking'].includes(query.state.data?.candidate?.review?.state ?? '')
      ? 2_000 : false,
  })
}

export const useSaveAppCuration = (appId: string) => {
  const client = useApiClient(), cache = useQueryClient()
  return useMutation({ mutationFn: (input: { fields: AppCurationWrite; check: boolean }) =>
    client.post<AppCurationRecord>(`/api/apps/${appId}/curation${input.check ? '/check' : ''}`, input.fields),
  onSuccess: (record) => { cache.setQueryData(appKeys.curation(appId), record) },
  })
}

export const useApplyAppCuration = (appId: string) => {
  const client = useApiClient(), cache = useQueryClient()
  return useMutation({ mutationFn: (input: { candidateId: string; revision: number }) =>
    client.post<AppCurationRecord>(`/api/apps/${appId}/curation/${input.candidateId}/apply`, { revision: input.revision }),
  onSuccess: (record) => {
    cache.setQueryData(appKeys.curation(appId), record)
    void cache.invalidateQueries({ queryKey: appKeys.all })
  },
  })
}
