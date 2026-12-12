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
      return CrmDirectorySchema.parse(await api.get(`/api/v1/comms/crm-records/businesses?${params}`))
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
      return CrmDirectorySchema.parse(await api.get(`/api/v1/comms/crm-records/objects?${params}`))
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
        await api.get(`/api/v1/comms/contact-assignments?${params}`),
      )
    },
  })
}

const assignmentPath = (contactId: string, identityId: string) =>
  `/api/v1/comms/contacts/${encodeURIComponent(contactId)}/identities/${encodeURIComponent(identityId)}/assignment`

/** An assignment moves contacts, CRM reads and Inbox rows together. */
const useRefreshAssigned = () => {
  const client = useQueryClient()
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: commsContactKeys.all }),
      client.invalidateQueries({ queryKey: commsCrmKeys.all }),
      client.invalidateQueries({ queryKey: customerCommsKeys.all }),
    ])
  }
}

/** Assign exactly one channel identity. A fresh read supplies both guards. */
export const useAssignContactIdentity = (contactId: string, identityId: string) => {
  const api = useApiClient()
  const refresh = useRefreshAssigned()
  return useMutation({
    mutationFn: async (input: CommsContactAssignInput) => CommsContactAssignResultSchema.parse(
      await api.put(assignmentPath(contactId, identityId), input),
    ),
    onError: () => undefined,
    onSettled: refresh,
  })
}

/**
 * Every unassigned email and number of one contact assigned to one CRM person:
 * what Create person does with the person it has just made for a contact on
 * People (docs/plans/2026-10-16-clients-people-list.md §1). One write at a
 * time, each guarded by a fresh read of the contact. With several addresses
 * the first moves to a new contact linked to the person, each next one joins
 * it there, and the last leaves the old contact merged into it; an address
 * already given to a business or a place keeps it. Resolves to the contact
 * now linked to the person.
 */
export const useAssignContactToPerson = () => {
  const api = useApiClient()
  const refresh = useRefreshAssigned()
  return useMutation({
    mutationFn: async ({ contactId, target }: { contactId: string; target: AssignmentTarget }) => {
      let linked: string | null = null
      // Each address is one write; the bound is only against a contact that keeps changing under us.
      for (let step = 0; step < 50; step += 1) {
        const detail = CommsContactDetailSchema.parse(await api.get(`/api/v1/comms/contacts/${encodeURIComponent(contactId)}`))
        if (detail.status === 'merged') return linked ?? detail.survivorId
        const next = detail.contact.identities.find((identity) => identity.assignment === null)
        if (!next) return linked ?? detail.contact.id
        const result = CommsContactAssignResultSchema.parse(await api.put(assignmentPath(contactId, next.id), {
          requestId: crypto.randomUUID(), expectedRevision: detail.contact.revision, expectedTarget: null, target,
        } satisfies CommsContactAssignInput))
        linked = result.contactId
      }
      throw new Error('The contact kept changing while its addresses were linked')
    },
    onError: () => undefined,
    onSettled: refresh,
  })
}
