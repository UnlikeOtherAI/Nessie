import { useQueryClient } from '@tanstack/react-query'
import { ConnectedMailMarkReadInputSchema } from '@nessie/schemas'
import type { ConnectedMailThreadSummary } from '@nessie/schemas'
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
      await client.post(`/api/v1/comms/mail/accounts/${source}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(input.threadId)}/read`, ConnectedMailMarkReadInputSchema.parse({ messageIds: input.messageIds, folder: input.address.folder }))
    },
    onMutate: async ({ address, threadId, messageIds }) => {
      const prefix = connectedMailKeys.threadLists(address)
      const unifiedPrefix = connectedMailKeys.unifiedThreadLists()
      // Cancel stale refreshes, but keep an initial list loading beside a direct open.
      await Promise.all([
        cache.cancelQueries({ queryKey: prefix, predicate: (query) => query.state.data !== undefined }),
        cache.cancelQueries({ queryKey: unifiedPrefix, predicate: (query) => query.state.data !== undefined }),
      ])
      const previous = cache.getQueriesData<ConnectedMailPage<ConnectedMailThreadSummary>>({ queryKey: prefix })
      for (const [key, page] of previous) {
        if (!page) continue
        const keyInput = key[5] as { filter?: string; unreadOnly?: boolean } | undefined
        const unreadOnly = Boolean(keyInput?.unreadOnly || keyInput?.filter === 'unread')
        cache.setQueryData(key, { ...page, items: page.items.flatMap((row) => row.id === threadId
          && row.messageCount <= messageIds.length
          ? unreadOnly ? [] : [{ ...row, unread: false }] : [row]) })
      }
      const previousUnified = cache.getQueriesData<
        ConnectedMailPage<ConnectedMailThreadSummary> & { degraded?: unknown[] }
      >({
        queryKey: unifiedPrefix,
      })
      for (const [key, page] of previousUnified) {
        if (!page) continue
        const keyInput = key[2] as { filter?: string } | undefined
        const unreadOnly = keyInput?.filter === 'unread'
        cache.setQueryData(key, { ...page, items: page.items.flatMap((row) => row.id === threadId
          && row.messageCount <= messageIds.length
          ? unreadOnly ? [] : [{ ...row, unread: false }] : [row]) })
      }
      return { prefix, previous, previousUnified, unifiedPrefix }
    },
    onSuccess: async (_result, { threadId, messageIds }, state) => {
      if (!state) return
      // A list read started before Gmail acknowledged the write must not put
      // UNREAD back. Future focus/arrival reads still fetch provider truth.
      await Promise.all([
        cache.cancelQueries({ queryKey: state.prefix }),
        cache.cancelQueries({ queryKey: state.unifiedPrefix }),
      ])
      const pages = cache.getQueriesData<ConnectedMailPage<ConnectedMailThreadSummary>>({ queryKey: state.prefix })
      for (const [key, page] of pages) {
        if (!page) continue
        const keyInput = key[5] as { filter?: string; unreadOnly?: boolean } | undefined
        const unreadOnly = Boolean(keyInput?.unreadOnly || keyInput?.filter === 'unread')
        cache.setQueryData(key, { ...page, items: page.items.flatMap((row) => row.id === threadId
          && row.messageCount <= messageIds.length ? unreadOnly ? [] : [{ ...row, unread: false }] : [row]) })
      }
      const unifiedPages = cache.getQueriesData<
        ConnectedMailPage<ConnectedMailThreadSummary> & { degraded?: unknown[] }
      >({
        queryKey: state.unifiedPrefix,
      })
      for (const [key, page] of unifiedPages) {
        if (!page) continue
        const keyInput = key[2] as { filter?: string } | undefined
        const unreadOnly = keyInput?.filter === 'unread'
        cache.setQueryData(key, { ...page, items: page.items.flatMap((row) => row.id === threadId
          && row.messageCount <= messageIds.length ? unreadOnly ? [] : [{ ...row, unread: false }] : [row]) })
      }
      // A direct open can complete before its first list. Resume that load with
      // provider truth instead of leaving a cancelled query as an empty mailbox.
      void cache.invalidateQueries({ queryKey: state.prefix, predicate: (query) => query.state.data === undefined })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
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
          return { ...page, items: hasRow ? page.items.map((item) => item.id === threadId
            ? { ...item, unread: row.unread } : item)
            : [...page.items, row].sort((a, b) => (b.receivedAt ?? '').localeCompare(a.receivedAt ?? '')) }
        })
      }
      for (const [key, previous] of state.previousUnified) {
        if (previous) cache.setQueryData(key, previous)
      }
      void cache.invalidateQueries({ queryKey: state.prefix })
      void cache.invalidateQueries({ queryKey: state.unifiedPrefix })
    },
  })
}
