import { useInfiniteQuery } from '@tanstack/react-query'
import { CrmJournalPageSchema, CrmRelationshipContextSchema, type CrmObject } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { commsCrmKeys } from './keys'
import { crmProfilesBase } from './profiles'
import { useCrmIdentity } from './records'

export const crmJournalBase = (schema: CrmObject, recordId: string) =>
  `${crmProfilesBase(schema)}/objects/${encodeURIComponent(schema.objectId)}/records/${encodeURIComponent(recordId)}/journal`

export const useCrmJournal = (schema: CrmObject, recordId: string, enabled = true) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery({
    enabled: enabled && Boolean(recordId),
    queryKey: commsCrmKeys.journal(identity, 'timeline', schema, recordId),
    initialPageParam: '',
    queryFn: async ({ pageParam }) =>
      CrmJournalPageSchema.parse(
        await api.get(withQueryParams(`${crmJournalBase(schema, recordId)}/timeline`, { limit: 20, cursor: pageParam })),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export const useCrmRelationshipContext = (schema: CrmObject, recordId: string, enabled = true) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery({
    enabled: enabled && Boolean(recordId),
    queryKey: commsCrmKeys.journal(identity, 'context', schema, recordId),
    initialPageParam: '',
    queryFn: async ({ pageParam }) =>
      CrmRelationshipContextSchema.parse(
        await api.get(withQueryParams(`${crmJournalBase(schema, recordId)}/context`, { limit: 20, cursor: pageParam })),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}
