import { AppCurationRecordSchema, type AppCurationRecord, type AppCurationWrite } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { appKeys } from './keys'

export const useAppCuration = (appId: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    gcTime: 0,
    queryFn: (api) => api.get(`/api/v1/integrations/apps/${appId}/curation`, AppCurationRecordSchema),
    queryKey: appKeys.curation(appId),
    refetchInterval: (query) =>
      ['pending', 'checking'].includes(query.state.data?.candidate?.review?.state ?? '') ? 2_000 : false,
    staleTime: 0,
  })

export const useSaveAppCuration = (appId: string) =>
  useApiMutation({
    mutationFn: (api, input: { fields: AppCurationWrite; check: boolean }) =>
      api.post<AppCurationRecord>(`/api/v1/integrations/apps/${appId}/curation${input.check ? '/check' : ''}`, input.fields),
    onSuccess: (record, _v, { queryClient }) => {
      queryClient.setQueryData(appKeys.curation(appId), record)
    },
  })

export const useApplyAppCuration = (appId: string) =>
  useApiMutation({
    mutationFn: (api, input: { candidateId: string; revision: number }) =>
      api.post<AppCurationRecord>(`/api/v1/integrations/apps/${appId}/curation/${input.candidateId}/apply`, {
        revision: input.revision,
      }),
    onSuccess: (record, _v, { queryClient }) => {
      queryClient.setQueryData(appKeys.curation(appId), record)
      void queryClient.invalidateQueries({ queryKey: appKeys.all })
    },
  })
