import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  CommsContactAssignResultSchema,
  CommsContactAssignmentsResponseSchema,
  CrmDirectorySchema,
  type CommsContactAssignInput,
  type CommsContactAssignmentKey,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useCrmIdentity } from '../comms-crm/records'
import { commsCrmKeys } from '../comms-crm/keys'
import { customerCommsKeys } from '../comms/keys'
import { commsContactKeys } from './keys'

export type AssignmentTarget = CommsContactAssignmentKey

/** The CRM's business directory, scoped to the contact's selected team. */
export const useAssignmentBusinesses = (teamId: string, query: string, enabled: boolean) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery<ReturnType<typeof CrmDirectorySchema.parse>>({
    queryKey: [...commsCrmKeys.recordDirectory(identity, 'businesses'), 'assignment', teamId, query],
    enabled: enabled && Boolean(teamId && query.trim()),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ teamId, query: query.trim(), limit: '10' })
      if (pageParam) params.set('cursor', String(pageParam))
      return CrmDirectorySchema.parse(await api.get(`/api/comms/crm-records/businesses?${params}`))
    },
  })
}

/** Search the CRM's mapped locations without mixing their record IDs with businesses. */
export const useAssignmentLocations = (teamId: string, objectId: string, query: string,
  enabled: boolean) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery<ReturnType<typeof CrmDirectorySchema.parse>>({
    queryKey: [...commsCrmKeys.recordDirectory(identity, 'objects'), 'assignment-location',
      teamId, objectId, query],
    enabled: enabled && Boolean(teamId && objectId && query.trim()),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ teamId, objectId, query: query.trim(), limit: '10' })
      if (pageParam) params.set('cursor', String(pageParam))
      return CrmDirectorySchema.parse(await api.get(`/api/comms/crm-records/objects?${params}`))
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
        objectId: key.objectId,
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
    mutationFn: async (input: CommsContactAssignInput) => CommsContactAssignResultSchema.parse(
      await api.put(
        `/api/comms/contacts/${encodeURIComponent(contactId)}/identities/${encodeURIComponent(identityId)}/assignment`,
        input,
      ),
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
