import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { ConnectedMailMarkReadInputSchema, type ConnectedMailThreadSummary } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import type { ConnectedMailPage, MailAddress } from './hooks'
import { connectedMailKeys } from './keys'
import { mailReadRetryDelay, retryMailRead } from './mail-retry'

const patchReadPages = <TPage extends ConnectedMailPage<ConnectedMailThreadSummary>>(
  cache: QueryClient,
  queryKey: QueryKey,
  filterIndex: number,
  threadId: string,
  messageCount: number,
) => {
  const pages = cache.getQueriesData<TPage>({ queryKey })
  for (const [key, page] of pages) {
    if (!page) continue
    const keyInput = key[filterIndex] as { filter?: string; unreadOnly?: boolean } | undefined
    const unreadOnly = Boolean(keyInput?.unreadOnly || keyInput?.filter === 'unread')
    cache.setQueryData(key, {
      ...page,
      items: page.items.flatMap((row) =>
        row.id === threadId && row.messageCount <= messageCount
          ? unreadOnly
            ? []
            : [{ ...row, unread: false }]
          : [row],
      ),
    })
  }
  return pages
}

/** Human opens mark only displayed messages. Cached/background readers never call this. */
export const useMarkConnectedMailRead = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    retry: retryMailRead,
    retryDelay: mailReadRetryDelay,
    mutationFn: async (
      { address, threadId, messageIds }: { address: MailAddress; threadId: string; messageIds: string[] }
    ) => {
      await client.post(
        `/api/v1/comms/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/threads/${encodeURIComponent(threadId)}/read`,
        ConnectedMailMarkReadInputSchema.parse({ messageIds, folder: address.folder }),
      )
    },
    onMutate: async ({ address, threadId, messageIds }) => {
      const prefix = connectedMailKeys.threadLists(address)
      const unifiedPrefix = connectedMailKeys.unifiedThreadLists()
      await Promise.all([
        cache.cancelQueries({ queryKey: prefix, predicate: (query) => query.state.data !== undefined }),
        cache.cancelQueries({ queryKey: unifiedPrefix, predicate: (query) => query.state.data !== undefined }),
      ])
      const previous = patchReadPages<ConnectedMailPage<ConnectedMailThreadSummary>>(
        cache, prefix, 5, threadId, messageIds.length,
      )
      const previousUnified = patchReadPages<ConnectedMailPage<ConnectedMailThreadSummary> & { degraded?: unknown[] }>(
        cache,
        unifiedPrefix,
        2,
        threadId,
        messageIds.length,
      )
      return { prefix, previous, previousUnified, unifiedPrefix }
    },
    onSuccess: async (_result, { threadId, messageIds }, state) => {
      if (!state) return
      await Promise.all([
        cache.cancelQueries({ queryKey: state.prefix }),
        cache.cancelQueries({ queryKey: state.unifiedPrefix }),
      ])
      patchReadPages(cache, state.prefix, 5, threadId, messageIds.length)
      patchReadPages(cache, state.unifiedPrefix, 2, threadId, messageIds.length)
      void cache.invalidateQueries({ queryKey: state.prefix, predicate: (query) => query.state.data === undefined })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
    },
    onError: (_error, { threadId }, state) => {
      if (!state) return
      for (const [key, previous] of state.previous) {
        const row = previous?.items.find((item) => item.id === threadId)
        if (!row) continue
        cache.setQueryData<ConnectedMailPage<ConnectedMailThreadSummary>>(key, (page) => {
          if (!page) return page
          const hasRow = page.items.some((item) => item.id === threadId)
          return {
            ...page,
            items: hasRow
              ? page.items.map((item) => (item.id === threadId ? { ...item, unread: row.unread } : item))
              : [...page.items, row].sort((a, b) => (b.receivedAt ?? '').localeCompare(a.receivedAt ?? '')),
          }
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
