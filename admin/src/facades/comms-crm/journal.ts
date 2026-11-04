import { useInfiniteQuery } from '@tanstack/react-query'
import { CrmJournalPageSchema, CrmRelationshipContextSchema, type CrmObject } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useCrmIdentity } from './records'
import { crmProfilesBase } from './profiles'

export const crmJournalBase = (schema: CrmObject, recordId: string) =>
  `${crmProfilesBase(schema)}/objects/${encodeURIComponent(schema.objectId)}/records/${encodeURIComponent(recordId)}/journal`

export const useCrmJournal = (schema: CrmObject, recordId: string) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery({
    queryKey: ['comms-crm', 'journal', identity, schema.authorityId, schema.authorityVersion,
      schema.objectId, recordId],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => CrmJournalPageSchema.parse(await api.get(
      `${crmJournalBase(schema, recordId)}/timeline?${new URLSearchParams({ limit: '20', ...(pageParam ? { cursor: pageParam } : {}) })}`,
    )),
    getNextPageParam: page => page.nextCursor ?? undefined,
  })
}
export const useCrmRelationshipContext = (schema: CrmObject, recordId: string) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery({
    queryKey: ['comms-crm', 'relationship-context', identity, schema.authorityId, schema.authorityVersion,
      schema.objectId, recordId],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => CrmRelationshipContextSchema.parse(await api.get(
      `${crmJournalBase(schema, recordId)}/context?${new URLSearchParams({ limit: '20', ...(pageParam ? { cursor: pageParam } : {}) })}`,
    )),
    getNextPageParam: page => page.nextCursor ?? undefined,
  })
}
