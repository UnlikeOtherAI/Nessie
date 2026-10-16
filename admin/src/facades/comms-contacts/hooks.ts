import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useMemo } from 'react'
import { ApiClientError } from '@nessie/client-core'
import {
  CommsContactCountsSchema,
  CommsContactDetailSchema,
  CommsContactListResponseSchema,
  CommsContactMergeCrmSchema,
  CommsContactMergeResultSchema,
  CommsContactRecordLinkSchema,
  CommsContactSearchResponseSchema,
  CommsContactSplitResultSchema,
  CommsContactSuggestionListResponseSchema,
  CommsContactSuggestionSchema,
  CommsContactUnmergeResultSchema,
  type CommsContactCounts,
  type CommsContactDetail,
  type CommsContactListResponse,
  type CommsContactListRow,
  type CommsContactMergeInput,
  type CommsContactMergeResult,
  type CommsContactSuggestionListResponse,
  type CommsCustomerKey,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { commsCrmKeys } from '../comms-crm/keys'
import { useCommsEndpoints } from '../comms/hooks'
import { customerCommsKeys } from '../comms/keys'
import { usePagedList } from '../pagination/usePagedList'
import { commsContactKeys } from './keys'

export type {
  CommsContactDetail,
  CommsContactListRow,
  CommsContactMergeResult,
  CommsContactSuggestionListResponse,
}

/**
 * Contacts (docs/plans/2026-09-28-comms/contact-identities/api.md §5). Lists,
 * counts and suggestions poll every 15 s while mounted and a contact every
 * 10 s, as the Inbox does; every change refreshes contacts, the CRM reads and
 * the Inbox together, because a merge renames Inbox rows too. The selected
 * team is the server boundary; a filter only narrows within that team.
 */

const LIST_POLL_MS = 15_000
const DETAIL_POLL_MS = 10_000

const path = (id: string) => encodeURIComponent(id)
const listRows = (data: CommsContactListResponse): CommsContactListRow[] => data.rows
const listMeta = (data: CommsContactListResponse) => data.meta

export type ContactListFilters = {
  endpointId: string
  /** One of the team's lists; its members are read whole, with no other filter. */
  listId?: string
  q: string
  sort: 'lastSeen' | 'name'
  stage: string
  teamId: string
}

/** The Contacts list, or a lifecycle stage's records when `stage` names one. */
export const useContactList = (filters: ContactListFilters, enabled = true) => usePagedList<
  CommsContactListRow, CommsContactListResponse
>({ preferenceKey: `contacts:${filters.listId ? 'list' : filters.stage || 'all'}`,
  // A provider cursor pages forwards only, so a stage keeps its walk in the URL.
  backward: filters.stage ? 'trail' : 'server',
  enabled,
  items: listRows,
  meta: listMeta,
  params: {
    endpointId: filters.endpointId || undefined,
    listId: filters.listId || undefined,
    q: filters.q || undefined,
    sort: filters.sort === 'lastSeen' ? undefined : filters.sort,
    stage: filters.stage || undefined,
    teamId: filters.teamId || undefined,
  },
  path: '/api/comms/contacts',
  queryKey: commsContactKeys.list(filters.listId ? 'list' : filters.stage ? 'stage' : 'all'),
  refetchInterval: LIST_POLL_MS,
  schema: CommsContactListResponseSchema,
})

/** How many contacts and open merge suggestions the Contacts submenu counts. */
export const useContactCounts = (teamId = '', enabled = true) => {
  const api = useApiClient()
  return useQuery<CommsContactCounts>({
    enabled,
    queryKey: commsContactKeys.counts(teamId),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_POLL_MS,
    queryFn: async () => CommsContactCountsSchema.parse(await api.get(
      `/api/comms/contacts/counts${teamId ? `?teamId=${path(teamId)}` : ''}`,
    )),
  })
}

/**
 * The one read of a contact, shared by its own page and by the person page
 * that shows every contact linked to one CRM record (`useRecordPerson`).
 */
export const contactDetailQuery = (api: ReturnType<typeof useApiClient>, contactId: string | null) => ({
  enabled: Boolean(contactId),
  queryKey: commsContactKeys.detail(contactId ?? ''),
  refetchInterval: DETAIL_POLL_MS,
  queryFn: async (): Promise<CommsContactDetail> => CommsContactDetailSchema.parse(await api.get(
    `/api/comms/contacts/${path(contactId ?? '')}`,
  )),
})

/** One contact; a merged one answers with its survivor. */
export const useContact = (contactId: string | null) => {
  const api = useApiClient()
  return useQuery<CommsContactDetail>(contactDetailQuery(api, contactId))
}

/** Up to ten contacts of one team, for the Merge into… picker. */
export const useContactSearch = (teamId: string, query: string) => {
  const api = useApiClient()
  const q = query.trim()
  return useQuery({
    enabled: Boolean(teamId && q),
    queryKey: commsContactKeys.search(teamId, q),
    placeholderData: keepPreviousData,
    queryFn: async () => CommsContactSearchResponseSchema.parse(await api.get(
      `/api/comms/contacts/search?${new URLSearchParams({ teamId, q }).toString()}`,
    )),
  })
}

export type SuggestionPage = {
  /** Zero-based, as `PaginationFooter` speaks it; the API's pages are one-based. */
  page: number
  limit: number
  status: 'open' | 'dismissed'
  teamId: string
}

export const useContactSuggestions = ({ limit, page, status, teamId }: SuggestionPage) => {
  const api = useApiClient()
  return useQuery<CommsContactSuggestionListResponse>({
    queryKey: commsContactKeys.suggestions(teamId, status, page, limit),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_POLL_MS,
    queryFn: async () => CommsContactSuggestionListResponseSchema.parse(await api.get(
      `/api/comms/contact-suggestions?${new URLSearchParams({
        status, page: String(page + 1), limit: String(limit), ...(teamId ? { teamId } : {}),
      }).toString()}`,
    )),
  })
}

/** Every contact change invalidates the three families it can move. */
const useRefreshContacts = () => {
  const client = useQueryClient()
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: commsContactKeys.all }),
      client.invalidateQueries({ queryKey: commsCrmKeys.all }),
      client.invalidateQueries({ queryKey: customerCommsKeys.all }),
    ])
  }
}

// The screens that call these name each refusal in place, so the app-wide
// "Something went wrong" toast is kept off them by declaring a handler here.
const quiet = () => undefined

export const useLinkContactRecord = (contactId: string) => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: async (input: { key: CommsCustomerKey; suggestionId?: string }) =>
      CommsContactRecordLinkSchema.parse(await api.put(`/api/comms/contacts/${path(contactId)}/record-link`, input)),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useUnlinkContactRecord = (contactId: string) => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: () => api.delete(`/api/comms/contacts/${path(contactId)}/record-link`, { unlink: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

/**
 * Merge `mergedContactId` into `survivorId`. DeepCRM asking for an approval
 * answers 409, but the local merge stands (merge.md §4 As built): that is a
 * merge done, whose CRM step the survivor's page offers to retry.
 */
export const useMergeContacts = () => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: async ({ input, survivorId }: { input: CommsContactMergeInput; survivorId: string }) => {
      try {
        return CommsContactMergeResultSchema.parse(await api.post(`/api/comms/contacts/${path(survivorId)}/merge`, input))
      } catch (error) {
        if (error instanceof ApiClientError && error.code === 'CRM_APPROVAL_REQUIRED') {
          const result = CommsContactMergeResultSchema.safeParse(error.details)
          if (result.success) return result.data
        }
        throw error
      }
    },
    onError: quiet,
    onSettled: refresh,
  })
}

export const useSplitIdentity = (contactId: string) => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: async (identityId: string) => CommsContactSplitResultSchema.parse(await api.post(
      `/api/comms/contacts/${path(contactId)}/identities/${path(identityId)}/split`, { split: true },
    )),
    onError: quiet,
    onSettled: refresh,
  })
}

/** Dismiss or reopen a suggestion; a dismissal is durable until reopened. */
export const useAnswerSuggestion = () => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: async ({ id, to }: { id: string; to: 'dismissed' | 'open' }) =>
      CommsContactSuggestionSchema.parse(await api.post(
        `/api/comms/contact-suggestions/${path(id)}/${to === 'dismissed' ? 'dismiss' : 'reopen'}`,
        to === 'dismissed' ? { dismiss: true } : { reopen: true },
      )),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useUnmergeContact = () => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: async (mergeId: string) => CommsContactUnmergeResultSchema.parse(await api.post(
      `/api/comms/contact-merges/${path(mergeId)}/unmerge`, { unmerge: true },
    )),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useRetryCrmMerge = () => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: async (mergeId: string) => CommsContactMergeCrmSchema.parse((await api.post<{ crm: unknown }>(
      `/api/comms/contact-merges/${path(mergeId)}/retry-crm`, { retry: true },
    )).crm),
    onError: quiet,
    onSettled: refresh,
  })
}

/**
 * Whether the reader manages an account: acting on a contact needs `manager`
 * on every account its identities came through (api.md §4), and a disabled
 * control names the first one they do not.
 */
export const useManagesEndpoint = (): ((endpointId: string) => boolean) => {
  const endpoints = useCommsEndpoints()
  return useMemo(() => {
    const managed = new Set((endpoints.data?.endpoints ?? [])
      .filter((endpoint) => endpoint.canManage).map((endpoint) => endpoint.id))
    return (endpointId: string) => managed.has(endpointId)
  }, [endpoints.data])
}
