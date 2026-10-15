import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { CommsContactAssignmentsResponseSchema, CrmDirectorySchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useCrmIdentity } from '../comms-crm/records'
import { commsCrmKeys } from '../comms-crm/keys'
import { customerCommsKeys } from '../comms/keys'
import { commsContactKeys } from './keys'

export type AssignmentTarget = {
  kind: 'person' | 'business'
  provider: 'deepcrm' | 'hubspot'
  recordId: string
}

export type AssignmentResult = {
  contactId: string
  identityId: string
  revision: number
  target: (AssignmentTarget & { objectId: string; label: string }) | null
}

/** The CRM's business directory, scoped to the contact's selected team. */
export const useAssignmentBusinesses = (teamId: string, query: string, enabled: boolean) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery({
    queryKey: [...commsCrmKeys.recordDirectory(identity, 'businesses'), 'assignment', teamId, query],
    enabled: enabled && Boolean(teamId && query.trim()),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ teamId, query: query.trim(), limit: '10' })
      if (pageParam) params.set('cursor', pageParam)
      return CrmDirectorySchema.parse(await api.get(`/api/comms/crm-records/businesses?${params}`))
    },
  })
}

/** Addresses and numbers explicitly assigned to one CRM record. */
export const useRecordAssignments = (key: AssignmentTarget & { teamId: string }, enabled: boolean) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({
    queryKey: [...commsContactKeys.all, 'record-assignments', identity, key],
    enabled: enabled && Boolean(key.teamId && key.recordId),
    queryFn: async () => {
      const params = new URLSearchParams({
        teamId: key.teamId, kind: key.kind, provider: key.provider, recordId: key.recordId,
      })
      return CommsContactAssignmentsResponseSchema.parse(
        await api.get(`/api/comms/contact-assignments?${params}`),
      )
    },
  })
}

/** Assign exactly one channel identity. A fresh read supplies both guards. */
export const useAssignContactIdentity = (contactId: string, identityId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      requestId: string
      expectedRevision: number
      expectedTarget: AssignmentTarget | null
      target: AssignmentTarget | null
    }): Promise<AssignmentResult> => api.put(
      `/api/comms/contacts/${encodeURIComponent(contactId)}/identities/${encodeURIComponent(identityId)}/assignment`,
      input,
    ),
    onError: () => undefined,
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: commsContactKeys.all }),
        client.invalidateQueries({ queryKey: commsCrmKeys.all }),
        client.invalidateQueries({ queryKey: customerCommsKeys.all }),
      ])
    },
  })
}
