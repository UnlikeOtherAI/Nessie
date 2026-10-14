import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CommsContactListMembersResultSchema,
  CommsContactListSchema,
  CommsContactListsResponseSchema,
  type CommsContactList,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { commsContactKeys } from '../comms-contacts/keys'
import { commsContactListKeys } from './keys'

export type { CommsContactList }

/**
 * Contact lists (docs/standards/comms-contact-lists.md): the selected team's
 * named sets of contacts. The server answers the team the reader is in;
 * nothing here names one.
 */
const ROOT = '/api/comms/contact-lists'
const LIST_POLL_MS = 30_000
const listPath = (id: string) => `${ROOT}/${encodeURIComponent(id)}`

/** The team's lists, oldest first, each with how many people it holds. */
export const useContactLists = (enabled = true) => {
  const api = useApiClient()
  return useQuery<CommsContactList[]>({
    enabled,
    queryKey: commsContactListKeys.lists(),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_POLL_MS,
    queryFn: async () => CommsContactListsResponseSchema.parse(await api.get(ROOT)).lists,
  })
}

/** A list change moves the sidebar's counts and whatever list page is open. */
const useRefreshLists = () => {
  const client = useQueryClient()
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: commsContactListKeys.all }),
      client.invalidateQueries({ queryKey: commsContactKeys.all }),
    ])
  }
}

// Each dialog names a refusal beside the control that caused it, so the
// app-wide "Something went wrong" toast is kept off them.
const quiet = () => undefined

export const useCreateContactList = () => {
  const api = useApiClient()
  const refresh = useRefreshLists()
  return useMutation({
    mutationFn: async (name: string) => CommsContactListSchema.parse(await api.post(ROOT, { name })),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useRenameContactList = () => {
  const api = useApiClient()
  const refresh = useRefreshLists()
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) =>
      CommsContactListSchema.parse(await api.patch(listPath(id), { name })),
    onError: quiet,
    onSettled: refresh,
  })
}

/** Deletes the list and its membership; the contacts themselves are untouched. */
export const useDeleteContactList = () => {
  const api = useApiClient()
  const refresh = useRefreshLists()
  return useMutation({
    mutationFn: (id: string) => api.delete(listPath(id), { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

/** Puts CRM records of the team into a list; one already in it is left as it is. */
export const useAddContactListMembers = () => {
  const api = useApiClient()
  const refresh = useRefreshLists()
  return useMutation({
    mutationFn: async ({ id, recordIds }: { id: string; recordIds: string[] }) =>
      CommsContactListMembersResultSchema.parse(await api.post(`${listPath(id)}/members`, { recordIds })),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useRemoveContactListMembers = () => {
  const api = useApiClient()
  const refresh = useRefreshLists()
  return useMutation({
    mutationFn: async ({ id, recordIds }: { id: string; recordIds: string[] }) =>
      CommsContactListMembersResultSchema.parse(await api.delete(`${listPath(id)}/members`, { recordIds })),
    onError: quiet,
    onSettled: refresh,
  })
}
