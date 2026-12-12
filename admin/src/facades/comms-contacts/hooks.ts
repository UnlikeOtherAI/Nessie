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
  type CommsContactSummary,
  type CommsCustomerKey,
  type CommsCustomerSummary,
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
  /**
   * `people`: the CRM's people, each joined to the contact linked to it, read
   * in the CRM's order by its cursor and searched by the CRM; `unlinked`: the
   * contacts with no person record yet, searched and sorted here
   * (docs/plans/2026-10-16-clients-people-list.md §1, §5).
   */
  view: 'people' | 'unlinked'
}

/** People, a lifecycle stage of them, one of the team's lists, or the contacts not in the CRM yet. */
export const useContactList = (filters: ContactListFilters, enabled = true) => usePagedList<
  CommsContactListRow, CommsContactListResponse
>({ preferenceKey: `contacts:${filters.listId ? 'list' : filters.view === 'unlinked' ? 'unlinked' : filters.stage || 'all'}`,
  // A CRM's cursor pages forwards only, so People keeps its walk in the URL.
  backward: !filters.listId && filters.view === 'people' ? 'trail' : 'server',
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
    view: filters.listId ? undefined : filters.view,
  },
  path: '/api/v1/comms/contacts',
  queryKey: commsContactKeys.list(filters.listId ? 'list' : filters.view),
  refetchInterval: LIST_POLL_MS,
  schema: CommsContactListResponseSchema,
})

/** How many People's "Not in your CRM yet" shows before it offers the whole list. */
export const UNLINKED_PREVIEW_LIMIT = 5

export type UnlinkedPreviewFilters = { endpointId: string; q: string; teamId: string }

/**
 * The newest contacts with no person record yet, for the top of People,
 * narrowed by the same search and account as the people below them.
 */
export const useUnlinkedContactsPreview = ({ endpointId, q, teamId }: UnlinkedPreviewFilters, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<CommsContactListResponse>({
    enabled,
    queryKey: commsContactKeys.unlinkedPreview(teamId, q, endpointId),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_POLL_MS,
    queryFn: async () => CommsContactListResponseSchema.parse(await api.get(
      `/api/v1/comms/contacts?${new URLSearchParams({
        view: 'unlinked', limit: String(UNLINKED_PREVIEW_LIMIT), ...(teamId ? { teamId } : {}),
        ...(q ? { q } : {}), ...(endpointId ? { endpointId } : {}),
      }).toString()}`,
    )),
  })
}

/** How many contacts, contacts not in the CRM yet and open merge suggestions the Contacts submenu counts. */
export const useContactCounts = (teamId = '', enabled = true) => {
  const api = useApiClient()
  return useQuery<CommsContactCounts>({
    enabled,
    queryKey: commsContactKeys.counts(teamId),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_POLL_MS,
    queryFn: async () => CommsContactCountsSchema.parse(await api.get(
      `/api/v1/comms/contacts/counts${teamId ? `?teamId=${path(teamId)}` : ''}`,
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
    `/api/v1/comms/contacts/${path(contactId ?? '')}`,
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
      `/api/v1/comms/contacts/search?${new URLSearchParams({ teamId, q }).toString()}`,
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

export const useContactSuggestions = ({ limit, page, status, teamId }: SuggestionPage, enabled = true) => {
  const api = useApiClient()
  return useQuery<CommsContactSuggestionListResponse>({
    enabled,
    queryKey: commsContactKeys.suggestions(teamId, status, page, limit),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_POLL_MS,
    queryFn: async () => CommsContactSuggestionListResponseSchema.parse(await api.get(
      `/api/v1/comms/contact-suggestions?${new URLSearchParams({
        status, page: String(page + 1), limit: String(limit), ...(teamId ? { teamId } : {}),
      }).toString()}`,
    )),
  })
}

/** As many open suggestions as one read returns: the shared page-size ceiling. */
const LINK_SUGGESTION_READ = 100

/**
 * The CRM person each of these contacts may be, from its open link
 * suggestion — what People draws under a contact not in the CRM yet
 * (docs/plans/2026-10-16-clients-people-list.md §1). Read only when one of
 * them says it has an open suggestion, from the newest open suggestions in
 * one bounded page; a contact whose suggestion is older is drawn without it.
 */
export const useOpenLinkSuggestions = (
  contacts: ReadonlyArray<Pick<CommsContactSummary, 'hasOpenSuggestion' | 'id'>>,
  teamId: string,
): ReadonlyMap<string, CommsCustomerSummary> => {
  const wanted = contacts.some((contact) => contact.hasOpenSuggestion)
  const suggestions = useContactSuggestions(
    { limit: LINK_SUGGESTION_READ, page: 0, status: 'open', teamId }, wanted,
  )
  return useMemo(() => {
    const records = new Map<string, CommsCustomerSummary>()
    for (const suggestion of suggestions.data?.rows ?? []) {
      if (suggestion.kind === 'link' && suggestion.record && !records.has(suggestion.contact.id)) {
        records.set(suggestion.contact.id, suggestion.record)
      }
    }
    return records
  }, [suggestions.data])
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
      CommsContactRecordLinkSchema.parse(await api.put(`/api/v1/comms/contacts/${path(contactId)}/record-link`, input)),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useUnlinkContactRecord = (contactId: string) => {
  const api = useApiClient()
  const refresh = useRefreshContacts()
  return useMutation({
    mutationFn: () => api.delete(`/api/v1/comms/contacts/${path(contactId)}/record-link`, { unlink: true }),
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
        return CommsContactMergeResultSchema.parse(await api.post(`/api/v1/comms/contacts/${path(survivorId)}/merge`, input))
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
      `/api/v1/comms/contacts/${path(contactId)}/identities/${path(identityId)}/split`, { split: true },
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
        `/api/v1/comms/contact-suggestions/${path(id)}/${to === 'dismissed' ? 'dismiss' : 'reopen'}`,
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
      `/api/v1/comms/contact-merges/${path(mergeId)}/unmerge`, { unmerge: true },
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
      `/api/v1/comms/contact-merges/${path(mergeId)}/retry-crm`, { retry: true },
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
