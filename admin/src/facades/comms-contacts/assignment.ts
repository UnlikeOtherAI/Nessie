import { useInfiniteQuery, type QueryClient } from '@tanstack/react-query'
import {
  CommsContactAssignResultSchema,
  CommsContactAssignmentsResponseSchema,
  CommsContactDetailSchema,
  CrmDirectorySchema,
  type CommsContactAssignInput,
  type CommsContactAssignmentKey,
  type CommsContactIdentity,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { commsCrmKeys } from '../comms-crm/keys'
import { useCrmIdentity } from '../comms-crm/records'
import { customerCommsKeys } from '../comms/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsContactKeys } from './keys'

export type AssignmentTarget = CommsContactAssignmentKey

export const assignmentGuard = (identity: CommsContactIdentity): AssignmentTarget | null => {
  if (!identity.assignment) return null
  const { kind, provider, objectId, recordId } = identity.assignment
  return { kind, provider, objectId, recordId }
}

const assignmentPath = (contactId: string, identityId: string) =>
  `/api/v1/comms/contacts/${encodeURIComponent(contactId)}/identities/${encodeURIComponent(identityId)}/assignment`

const settleAssigned = async (
  _d: unknown, _e: Error | null,
  _v: unknown, { queryClient }: { queryClient: QueryClient }
) => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: commsContactKeys.all }),
    queryClient.invalidateQueries({ queryKey: commsCrmKeys.all }),
    queryClient.invalidateQueries({ queryKey: customerCommsKeys.all }),
  ])
}

export const useAssignmentBusinesses = (teamId: string, query: string, enabled: boolean) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery<ReturnType<typeof CrmDirectorySchema.parse>>({
    queryKey: commsCrmKeys.assignmentBusinesses(identity, teamId, query),
    enabled: enabled && Boolean(teamId && query.trim()),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    queryFn: async ({ pageParam }) =>
      CrmDirectorySchema.parse(
        await api.get(
          withQueryParams('/api/v1/comms/crm-records/businesses', {
            teamId,
            query: query.trim(),
            limit: 10,
            cursor: typeof pageParam === 'string' ? pageParam : undefined,
          }),
        ),
      ),
  })
}

export const useAssignmentLocations = (teamId: string, objectId: string, query: string, enabled: boolean) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery<ReturnType<typeof CrmDirectorySchema.parse>>({
    queryKey: commsCrmKeys.assignmentLocations(identity, teamId, objectId, query),
    enabled: enabled && Boolean(teamId && objectId && query.trim()),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    queryFn: async ({ pageParam }) =>
      CrmDirectorySchema.parse(
        await api.get(
          withQueryParams('/api/v1/comms/crm-records/objects', {
            teamId,
            objectId,
            query: query.trim(),
            limit: 10,
            cursor: typeof pageParam === 'string' ? pageParam : undefined,
          }),
        ),
      ),
  })
}

export const useRecordAssignments = (key: AssignmentTarget & { teamId: string }, enabled: boolean) => {
  const identity = useCrmIdentity()
  return useApiQuery({
    enabled: enabled && Boolean(key.teamId && key.recordId),
    queryFn: async (api) =>
      CommsContactAssignmentsResponseSchema.parse(
        await api.get(
          withQueryParams('/api/v1/comms/contact-assignments', {
            teamId: key.teamId,
            kind: key.kind,
            provider: key.provider,
            recordId: key.recordId,
            objectId: key.objectId,
          }),
        ),
      ),
    queryKey: commsContactKeys.recordAssignments(identity, key),
  })
}

export const useAssignContactIdentity = (contactId: string, identityId: string) =>
  useApiMutation({
    mutationFn: async (api, input: CommsContactAssignInput) =>
      CommsContactAssignResultSchema.parse(await api.put(assignmentPath(contactId, identityId), input)),
    onError: () => undefined,
    onSettled: settleAssigned,
  })

export const useAssignContactToPerson = () =>
  useApiMutation({
    mutationFn: async (api, { contactId, target }: { contactId: string; target: AssignmentTarget }) => {
      let linked: string | null = null
      for (let step = 0; step < 50; step += 1) {
        const detail = CommsContactDetailSchema.parse(
          await api.get(`/api/v1/comms/contacts/${encodeURIComponent(contactId)}`),
        )
        if (detail.status === 'merged') return linked ?? detail.survivorId
        const next = detail.contact.identities.find((identity) => identity.assignment === null)
        if (!next) return linked ?? detail.contact.id
        const result = CommsContactAssignResultSchema.parse(
          await api.put(assignmentPath(contactId, next.id), {
            requestId: crypto.randomUUID(),
            expectedRevision: detail.contact.revision,
            expectedTarget: null,
            target,
          } satisfies CommsContactAssignInput),
        )
        linked = result.contactId
      }
      throw new Error('The contact kept changing while its addresses were linked')
    },
    onError: () => undefined,
    onSettled: settleAssigned,
  })
