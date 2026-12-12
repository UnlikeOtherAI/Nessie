import { useQuery } from '@tanstack/react-query'
import {
  CrmCatalogSchema,
  CrmMutationResultSchema,
  CrmProfileSetupResultSchema,
  CrmRelationsPageSchema,
  type CrmCatalog,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usePagedList } from '../pagination/usePagedList'
import { useCrmIdentity, type CrmScope } from './records'
import { commsCrmKeys } from './keys'

export const crmProfilesBase = (scope: Pick<CrmScope, 'provider' | 'teamId'>) =>
  `/api/v1/comms/crm-profiles/${scope.provider}/${encodeURIComponent(scope.teamId)}`
export const crmProfilePath = (scope: Pick<CrmScope, 'provider' | 'teamId'>) =>
  `/comms/profile-model/${scope.provider}/${encodeURIComponent(scope.teamId)}`
export const crmObjectsPath = (scope: Pick<CrmScope, 'provider' | 'teamId'>, objectId = '') =>
  `/comms/objects/${scope.provider}/${encodeURIComponent(scope.teamId)}${objectId ? `/${encodeURIComponent(objectId)}` : ''}`
export const useCrmCatalog = (scope: Pick<CrmScope, 'provider' | 'teamId'> | null) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({
    queryKey: commsCrmKeys.catalog(identity, scope?.provider, scope?.teamId),
    enabled: Boolean(scope),
    placeholderData: undefined,
    queryFn: async () => CrmCatalogSchema.parse(await api.get(`${crmProfilesBase(scope!)}/catalog`)),
  })
}
export const useCrmSetupStatus = (scope: Pick<CrmScope, 'provider' | 'teamId'> | null) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({
    queryKey: commsCrmKeys.setup(identity, scope?.provider, scope?.teamId),
    enabled: Boolean(scope),
    placeholderData: undefined,
    queryFn: async () =>
      CrmProfileSetupResultSchema.nullable().parse(await api.get(`${crmProfilesBase(scope!)}/setup`)),
  })
}
export const useCrmRelations = (
  catalog: CrmCatalog,
  objectId: string,
  recordId: string,
  relationId: string,
  direction: 'from' | 'to',
  history = false,
) => {
  const identity = useCrmIdentity()
  return usePagedList({ preferenceKey: 'crm-related-records',
    backward: 'trail',
    enabled: Boolean(relationId),
    scope: `${objectId}:${recordId}:${relationId}:${direction}:${history}`,
    paramPrefix: 'related_',
    path:
      `${crmProfilesBase(catalog)}/objects/${encodeURIComponent(objectId)}` +
      `/records/${encodeURIComponent(recordId)}/relations`,
    params: { relationId, relationDirection: direction, history: String(history) },
    items: (data) => data.records,
    meta: (data) => ({ hasMore: Boolean(data.nextCursor), nextCursor: data.nextCursor, prevCursor: null }),
    schema: CrmRelationsPageSchema,
    queryKey: commsCrmKeys.relations(
      identity,
      catalog.authorityId,
      catalog.authorityVersion,
      objectId,
      recordId,
      relationId,
      direction,
    ),
  })
}

export const useCrmRelationRecovery = (schema: CrmScope, recordId: string) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({
    queryKey: commsCrmKeys.relations(
      identity,
      schema.authorityId ?? '',
      schema.authorityVersion ?? '',
      schema.objectId ?? '',
      recordId,
      'pending',
      'from',
    ),
    placeholderData: undefined,
    queryFn: async () =>
      CrmMutationResultSchema.nullable().parse(
        await api.get(
          `${crmProfilesBase(schema)}` +
            `/objects/${encodeURIComponent(schema.objectId ?? '')}/records/${encodeURIComponent(recordId)}/relations/pending`,
        ),
      ),
  })
}
