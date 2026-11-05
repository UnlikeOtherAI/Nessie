import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CrmRecordWatchResponseSchema, type CrmObject, type CrmWatchConfig } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { claimError } from '../../lib/claimed-errors'
import { useCrmIdentity } from './records'
import { crmProfilesBase } from './profiles'
import { commsCrmKeys } from './keys'

type Scope = Pick<CrmObject, 'provider' | 'teamId'>
const path = (scope: Scope, recordId: string) =>
  `${crmProfilesBase(scope)}/records/${encodeURIComponent(recordId)}/watch`
export const useCrmRecordWatch = (scope: Scope | null, recordId: string, schema: CrmObject | null) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  const client = useQueryClient()
  const key = commsCrmKeys.watch(identity, scope, recordId)
  const query = useQuery({ queryKey: key, enabled: Boolean(scope && recordId && scope.provider === 'deepcrm'),
    queryFn: async () => CrmRecordWatchResponseSchema.parse(await api.get(path(scope!, recordId))),
    refetchInterval: 30_000,
  })
  const targets = useQuery({ queryKey: commsCrmKeys.watch(identity, scope, recordId, 'targets'),
    enabled: Boolean(scope && recordId && scope.provider === 'deepcrm'),
    queryFn: async () => z.object({ agentIds: z.array(z.string().uuid()) }).parse(
      await api.get(`${path(scope!, recordId)}/targets`)),
  })
  const update = useMutation({ onError: claimError,
    mutationFn: async (input: CrmWatchConfig & { expectedRevision: number | null }) => {
      const objectId = schema?.objectId ?? query.data?.watch?.objectId
      if (!scope || !objectId || (input.enabled && !schema)) throw new Error('CRM_SCOPE_NOT_FOUND')
      return CrmRecordWatchResponseSchema.parse(await api.put(path(scope, recordId), {
        ...input, objectId, ...(input.enabled && schema
          ? { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion } : {}),
      }))
    },
    onSuccess: value => { client.setQueryData(key, value) },
  })
  // Reload native metadata as well as the independently stored watch preferences.
  const reload = () => client.invalidateQueries({ queryKey: commsCrmKeys.all })
  return { query, update, targets, reload, canEnable: Boolean(schema) }
}
