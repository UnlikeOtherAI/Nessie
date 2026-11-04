import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CrmRecordWatchResponseSchema, type CrmObject, type CrmWatchConfig } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { claimError } from '../../lib/claimed-errors'
import { useCrmIdentity } from './records'
import { crmProfilesBase } from './profiles'

const path = (schema: CrmObject, recordId: string) =>
  `${crmProfilesBase(schema)}/objects/${encodeURIComponent(schema.objectId)}/records/${encodeURIComponent(recordId)}/watch`
export const useCrmRecordWatch = (schema: CrmObject | null, recordId: string) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  const client = useQueryClient()
  const key = ['comms-crm', 'watch', identity, schema?.authorityId, schema?.authorityVersion,
    schema?.objectId, recordId] as const
  const query = useQuery({ queryKey: key, enabled: Boolean(schema && recordId && schema.provider === 'deepcrm'),
    queryFn: async () => CrmRecordWatchResponseSchema.parse(await api.get(path(schema!, recordId))),
    refetchInterval: 30_000,
  })
  const targets = useQuery({ queryKey: [...key, 'targets'],
    enabled: Boolean(schema && recordId && schema.provider === 'deepcrm'),
    queryFn: async () => z.object({ agentIds: z.array(z.string().uuid()) }).parse(
      await api.get(`${path(schema!, recordId)}/targets`)),
  })
  const update = useMutation({ onError: claimError,
    mutationFn: async (input: CrmWatchConfig & { expectedRevision: number | null }) => {
      if (!schema) throw new Error('CRM_SCOPE_NOT_FOUND')
      return CrmRecordWatchResponseSchema.parse(await api.put(path(schema, recordId), {
        ...input, authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
      }))
    },
    onSuccess: value => { client.setQueryData(key, value) },
  })
  return { query, update, targets }
}
