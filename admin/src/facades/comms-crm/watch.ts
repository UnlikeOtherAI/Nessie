import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { CrmRecordWatchResponseSchema, type CrmObject, type CrmWatchConfig } from '@nessie/schemas'
import { claimError } from '../../lib/claimed-errors'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsCrmKeys, isValidWatchTarget } from './keys'
import { crmProfilesBase } from './profiles'
import { useCrmIdentity } from './records'

export { isValidWatchTarget }

type Scope = Pick<CrmObject, 'provider' | 'teamId'>
const path = (scope: Scope, recordId: string) =>
  `${crmProfilesBase(scope)}/records/${encodeURIComponent(recordId)}/watch`

export const useCrmRecordWatch = (scope: Scope | null, recordId: string, schema: CrmObject | null) => {
  const identity = useCrmIdentity()
  const client = useQueryClient()
  const key = commsCrmKeys.watch(identity, scope, recordId)
  const enabled = isValidWatchTarget(scope, recordId)
  const query = useApiQuery({
    enabled,
    queryFn: async (api) => CrmRecordWatchResponseSchema.parse(await api.get(path(scope!, recordId))),
    queryKey: key,
    refetchInterval: 30_000,
  })
  const targets = useApiQuery({
    enabled,
    queryFn: async (api) =>
      z.object({ agentIds: z.array(z.string().uuid()) }).parse(await api.get(`${path(scope!, recordId)}/targets`)),
    queryKey: commsCrmKeys.watch(identity, scope, recordId, 'targets'),
  })
  const update = useApiMutation({
    mutationFn: async (api, input: CrmWatchConfig & { expectedRevision: number | null }) => {
      const objectId = schema?.objectId ?? query.data?.watch?.objectId
      if (!scope || !objectId || (input.enabled && !schema)) throw new Error('CRM_SCOPE_NOT_FOUND')
      return CrmRecordWatchResponseSchema.parse(
        await api.put(path(scope, recordId), {
          ...input,
          objectId,
          ...(input.enabled && schema
            ? { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion }
            : {}),
        }),
      )
    },
    onError: claimError,
    onSuccess: (value, _v, { queryClient }) => {
      queryClient.setQueryData(key, value)
    },
  })
  const reload = () => client.invalidateQueries({ queryKey: commsCrmKeys.all })
  return { query, update, targets, reload, canEnable: Boolean(schema) }
}
