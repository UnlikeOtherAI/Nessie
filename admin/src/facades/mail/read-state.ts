import { useQueryClient } from '@tanstack/react-query'
import { ConnectedMailMarkReadInputSchema } from '@nessie/schemas'
import type { ConnectedMailConversation, ConnectedMailThreadSummary } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { connectedMailKeys } from './keys'
import type { ConnectedMailPage, MailAddress } from './hooks'
import { mailReadRetryDelay, retryMailRead } from './mail-retry'

/** Human opens mark only displayed messages. Cached/background readers never call this. */
export const useMarkConnectedMailRead = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    retry: retryMailRead, retryDelay: mailReadRetryDelay,
    mutationFn: async (input: { address: MailAddress; threadId: string; messageIds: string[] }) => {
      const { accountId, source } = input.address
      await client.post(`/api/mail/accounts/${source}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(input.threadId)}/read`, ConnectedMailMarkReadInputSchema.parse({ messageIds: input.messageIds, folder: input.address.folder }))
    },
    onMutate: async ({ address, threadId, messageIds }) => {
      const prefix = connectedMailKeys.threadLists(address)
      await cache.cancelQueries({ queryKey: prefix })
      const previous = cache.getQueriesData<ConnectedMailPage<ConnectedMailThreadSummary>>({ queryKey: prefix })
      for (const [key, page] of previous) {
        if (!page) continue
        const unreadOnly = Boolean((key[5] as { unreadOnly?: boolean } | undefined)?.unreadOnly)
        cache.setQueryData(key, { ...page, items: page.items.flatMap((row) => row.id === threadId && row.messageCount <= messageIds.length
          ? unreadOnly ? [] : [{ ...row, unread: false }] : [row]) })
      }
      return { prefix, previous }
    },
    onSuccess: async (_result, { address, threadId, messageIds }, state) => {
      if (!state) return
      // A list read started before Gmail acknowledged the write must not put
      // UNREAD back. Future focus/arrival reads still fetch provider truth.
      await cache.cancelQueries({ queryKey: state.prefix })
      cache.setQueryData<ConnectedMailConversation>(connectedMailKeys.conversation(address, threadId), (conversation) =>
        conversation ? { ...conversation, messages: conversation.messages.map((message) =>
          messageIds.includes(message.id) ? { ...message, unread: false } : message) } : conversation)
      for (const [key, page] of cache.getQueriesData<ConnectedMailPage<ConnectedMailThreadSummary>>({ queryKey: state.prefix })) {
        if (!page) continue
        const unreadOnly = Boolean((key[5] as { unreadOnly?: boolean } | undefined)?.unreadOnly)
        cache.setQueryData(key, { ...page, items: page.items.flatMap((row) => row.id === threadId
          && row.messageCount <= messageIds.length ? unreadOnly ? [] : [{ ...row, unread: false }] : [row]) })
      }
    },
    onError: (_error, { threadId }, state) => {
      if (!state) return
      // Roll back only this thread, preserving other reads made concurrently.
      for (const [key, previous] of state.previous) {
        const row = previous?.items.find((item) => item.id === threadId)
        if (!row) continue
        cache.setQueryData<ConnectedMailPage<ConnectedMailThreadSummary>>(key, (page) => {
          if (!page) return page
          const hasRow = page.items.some((item) => item.id === threadId)
          return { ...page, items: hasRow ? page.items.map((item) => item.id === threadId ? { ...item, unread: row.unread } : item)
            : [...page.items, row].sort((a, b) => (b.receivedAt ?? '').localeCompare(a.receivedAt ?? '')) }
        })
      }
      void cache.invalidateQueries({ queryKey: state.prefix })
    },
  })
}
