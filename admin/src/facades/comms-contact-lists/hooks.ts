import {
  CommsContactListMembersResultSchema,
  CommsContactListSchema,
  CommsContactListsResponseSchema,
  type CommsContactList,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { commsContactKeys } from '../comms-contacts/keys'
import { refreshClientsDirectory } from '../comms/directory'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsContactListKeys } from './keys'

export type { CommsContactList }

/** Keep a linked list unnamed until the directory can say whether it still exists. */
export const contactListName = <T>(lists: readonly CommsContactList[] | undefined, id: string | null, missing: T) =>
  id && !lists ? null : lists?.find(list => list.id === id)?.name ?? missing

const ROOT = '/api/v1/comms/contact-lists'
const listPath = (id: string) => `${ROOT}/${encodeURIComponent(id)}`
const quiet = () => undefined

export const useContactLists = (enabled = true) =>
  useApiQuery<CommsContactList[]>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) => CommsContactListsResponseSchema.parse(await api.get(ROOT)).lists,
    queryKey: commsContactListKeys.lists(),
  })

const useListMutation = <TInput>(
  mutationFn: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<CommsContactList>,
) => {
  const api = useApiClient()
  return useApiMutation({
    mutationFn,
    onError: quiet,
    onSuccess: (list, _v, { queryClient }) =>
      refreshClientsDirectory(queryClient, api, { kind: 'contact-list', id: list.id }),
  })
}

const useListMembersMutation = (method: 'post' | 'delete') => {
  const api = useApiClient()
  return useApiMutation({
    mutationFn: async (client, { id, recordIds }: { id: string; recordIds: string[] }) =>
      CommsContactListMembersResultSchema.parse(await client[method](`${listPath(id)}/members`, { recordIds })),
    onError: quiet,
    onSuccess: async (result, _v, { queryClient }) => {
      await refreshClientsDirectory(queryClient, api, { kind: 'contact-list', id: result.list.id })
      void queryClient.invalidateQueries({ queryKey: commsContactKeys.all })
    },
  })
}

export const useCreateContactList = () =>
  useListMutation<string>(async (api, name) => CommsContactListSchema.parse(await api.post(ROOT, { name })))

export const useRenameContactList = () =>
  useListMutation<{ id: string; name: string }>(async (api, { id, name }) =>
    CommsContactListSchema.parse(await api.patch(listPath(id), { name })))

export const useDeleteContactList = () =>
  useApiMutation({
    mutationFn: (api, id: string) => api.delete(listPath(id), { delete: true }),
    onError: quiet,
    onSuccess: (_result, id, { queryClient }) =>
      queryClient.setQueryData<CommsContactList[]>(commsContactListKeys.lists(), (rows) =>
        rows?.filter((row) => row.id !== id)),
  })

export const useAddContactListMembers = () => useListMembersMutation('post')
export const useRemoveContactListMembers = () => useListMembersMutation('delete')
