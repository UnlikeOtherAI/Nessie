import { useQueryClient } from '@tanstack/react-query'
import { ConnectedMailMarkReadInputSchema } from '@nessie/schemas'
import type { ConnectedMailThreadSummary } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { connectedMailKeys } from './keys'
import type { ConnectedMailPage, MailAddress } from './hooks'

/** Human opens mark only displayed messages. Cached/background readers never call this. */
export const useMarkConnectedMailRead = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: async (input: { address: MailAddress; threadId: string; messageIds: string[] }) => {
      const { accountId, source } = input.address
      await client.post(`/api/mail/accounts/${source}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(input.threadId)}/read`, ConnectedMailMarkReadInputSchema.parse({ messageIds: input.messageIds }))
    },
    onMutate: async ({ address, threadId }) => {
      const prefix = ['connected-mail', 'threads', address.source, address.accountId] as const
      await cache.cancelQueries({ queryKey: prefix })
      const previous = cache.getQueriesData<ConnectedMailPage<ConnectedMailThreadSummary>>({ queryKey: prefix })
      for (const [key, page] of previous) {
        if (!page) continue
        const unreadOnly = Boolean((key[4] as { unreadOnly?: boolean } | undefined)?.unreadOnly)
        cache.setQueryData(key, { ...page, items: page.items.flatMap((row) => row.id === threadId
          ? unreadOnly ? [] : [{ ...row, unread: false }] : [row]) })
      }
      return { prefix, previous }
    },
    onError: (_error, _input, state) => {
      for (const [key, page] of state?.previous ?? []) cache.setQueryData(key, page)
    },
    onSettled: (_result, _error, _input, state) => {
      if (state) void cache.invalidateQueries({ queryKey: state.prefix })
    },
  })
}
