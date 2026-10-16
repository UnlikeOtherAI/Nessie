import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  CommsContactAssignResultSchema,
  CommsContactAssignmentsResponseSchema,
  CommsContactDetailSchema,
  CrmDirectorySchema,
  type CommsContactAssignInput,
  type CommsContactAssignmentKey,
  type CommsContactIdentity,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useCrmIdentity } from '../comms-crm/records'
import { commsCrmKeys } from '../comms-crm/keys'
import { customerCommsKeys } from '../comms/keys'
import { commsContactKeys } from './keys'

export type AssignmentTarget = CommsContactAssignmentKey

/** The link an address holds now: what a write names as `expectedTarget`. */
export const assignmentGuard = (identity: CommsContactIdentity): AssignmentTarget | null => {
  if (!identity.assignment) return null
  const { kind, provider, objectId, recordId } = identity.assignment
  return { kind, provider, objectId, recordId }
}

/** The CRM's business directory, scoped to the contact's selected team. */
export const useAssignmentBusinesses = (teamId: string, query: string, enabled: boolean) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery<ReturnType<typeof CrmDirectorySchema.parse>>({
    queryKey: commsCrmKeys.assignmentBusinesses(identity, teamId, query),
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
    queryKey: commsCrmKeys.assignmentLocations(identity, teamId, objectId, query),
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
    queryKey: commsContactKeys.recordAssignments(identity, key),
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

const useAssignmentRefresh = () => {
  const client = useQueryClient()
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: commsContactKeys.all }),
      client.invalidateQueries({ queryKey: commsCrmKeys.all }),
      client.invalidateQueries({ queryKey: customerCommsKeys.all }),
    ])
  }
}

const assignmentPath = (contactId: string, identityId: string) =>
  `/api/comms/contacts/${encodeURIComponent(contactId)}/identities/${encodeURIComponent(identityId)}/assignment`

/** Assign exactly one channel identity. A fresh read supplies both guards. */
export const useAssignContactIdentity = (contactId: string, identityId: string) => {
  const api = useApiClient()
  const refresh = useAssignmentRefresh()
  return useMutation({
    mutationFn: async (input: CommsContactAssignInput) => CommsContactAssignResultSchema.parse(
      await api.put(assignmentPath(contactId, identityId), input),
    ),
    onError: () => undefined,
    onSettled: refresh,
  })
}

/**
 * Link a contact's addresses to one record, one write each, through the same
 * assignment path a person's press takes. Each write is judged against a
 * fresh read of the contact, because the previous one moved it on: the first
 * person link of a contact with several addresses starts the person's own
 * contact, and the later ones join it.
 */
export const useLinkContactIdentities = (contactId: string) => {
  const api = useApiClient()
  const refresh = useAssignmentRefresh()
  return useMutation({
    mutationFn: async ({ identityIds, target }: { identityIds: string[]; target: AssignmentTarget }) => {
      for (const identityId of identityIds) {
        const detail = CommsContactDetailSchema.parse(
          await api.get(`/api/comms/contacts/${encodeURIComponent(contactId)}`))
        const contact = detail.status === 'ready' ? detail.contact : null
        const identity = contact?.identities.find((row) => row.id === identityId)
        // Moved meanwhile: it is no longer this contact's to link.
        if (!contact || !identity) continue
        CommsContactAssignResultSchema.parse(await api.put(assignmentPath(contactId, identityId), {
          requestId: crypto.randomUUID(), expectedRevision: contact.revision,
          expectedTarget: assignmentGuard(identity), target,
        } satisfies CommsContactAssignInput))
      }
    },
    onError: () => undefined,
    onSettled: refresh,
  })
}
