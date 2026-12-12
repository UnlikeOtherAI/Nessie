import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CommsContactListMembersResultSchema,
  CommsContactListSchema,
  CommsContactListsResponseSchema,
  type CommsContactList,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { refreshClientsDirectory } from '../comms/directory'
import { commsContactKeys } from '../comms-contacts/keys'
import { commsContactListKeys } from './keys'

export type { CommsContactList }

/**
 * Contact lists (docs/standards/comms-contact-lists.md): the selected team's
 * named sets of contacts. The server answers the team the reader is in;
 * nothing here names one.
 */
const ROOT = '/api/v1/comms/contact-lists'
const listPath = (id: string) => `${ROOT}/${encodeURIComponent(id)}`

/** The team's lists, oldest first, each with how many people it holds. */
export const useContactLists = (enabled = true) => {
  const api = useApiClient()
  return useQuery<CommsContactList[]>({
    enabled,
    queryKey: commsContactListKeys.lists(),
    placeholderData: keepPreviousData,
    queryFn: async () => CommsContactListsResponseSchema.parse(await api.get(ROOT)).lists,
  })
}

/** Re-read one committed row so a delayed mutation response cannot restore older metadata. */
const useCacheList = () => {
  const client = useQueryClient()
  const api = useApiClient()
  return (list: CommsContactList) => refreshClientsDirectory(client, api, { kind: 'contact-list', id: list.id })
}

// Each dialog names a refusal beside the control that caused it, so the
// app-wide "Something went wrong" toast is kept off them.
const quiet = () => undefined

export const useCreateContactList = () => {
  const api = useApiClient()
  const cacheList = useCacheList()
  return useMutation({
    mutationFn: async (name: string) => CommsContactListSchema.parse(await api.post(ROOT, { name })),
    onError: quiet,
    onSuccess: cacheList,
  })
}

export const useRenameContactList = () => {
  const api = useApiClient()
  const cacheList = useCacheList()
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) =>
      CommsContactListSchema.parse(await api.patch(listPath(id), { name })),
    onError: quiet,
    onSuccess: cacheList,
  })
}

/** Deletes the list and its membership; the contacts themselves are untouched. */
export const useDeleteContactList = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(listPath(id), { delete: true }),
    onError: quiet,
    onSuccess: (_result, id) => client.setQueryData<CommsContactList[]>(commsContactListKeys.lists(),
      (rows) => rows?.filter((row) => row.id !== id)),
  })
}

/** Puts CRM records of the team into a list; one already in it is left as it is. */
export const useAddContactListMembers = () => {
  const api = useApiClient()
  const cacheList = useCacheList()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, recordIds }: { id: string; recordIds: string[] }) =>
      CommsContactListMembersResultSchema.parse(await api.post(`${listPath(id)}/members`, { recordIds })),
    onError: quiet,
    onSuccess: async (result) => {
      await cacheList(result.list)
      void client.invalidateQueries({ queryKey: commsContactKeys.all })
    },
  })
}

export const useRemoveContactListMembers = () => {
  const api = useApiClient()
  const cacheList = useCacheList()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, recordIds }: { id: string; recordIds: string[] }) =>
      CommsContactListMembersResultSchema.parse(await api.delete(`${listPath(id)}/members`, { recordIds })),
    onError: quiet,
    onSuccess: async (result) => {
      await cacheList(result.list)
      void client.invalidateQueries({ queryKey: commsContactKeys.all })
    },
  })
}
