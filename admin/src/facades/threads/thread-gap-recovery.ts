import { REALTIME_GAP_EVENT } from '@nessie/schemas'
import { matchQuery, type QueryClient } from '@tanstack/react-query'
import type { SseFrame } from '../../lib/sse'
import { threadKeys } from './keys'
import { requireThreadReads } from './message-read-reconciliation'

/** Mark concrete body reads before either stream's existing entitled refetch. */
export const markThreadGapReads = (client: QueryClient, threadId?: string): void => {
  const queries = client.getQueryCache().findAll({ predicate: (query) => {
    // The rich inbox embeds bodies too. A global gap covers both filters and
    // every cached cursor, while each reader projects only its exact receipt.
    if (threadId === undefined && [false, true].some((unreadOnly) =>
      matchQuery({ queryKey: threadKeys.activity(unreadOnly) }, query))) return true
    const id = query.queryKey[1]
    if (typeof id !== 'string' || !id || threadId !== undefined && id !== threadId) return false
    if (matchQuery({ queryKey: threadKeys.messages(id) }, query)) return true
    const root = query.queryKey[3]
    return typeof root === 'string' && root.length > 0
      && [threadKeys.replies(id), threadKeys.messageDetails(id)]
        .some((queryKey) => matchQuery({ queryKey }, query))
  } })
  requireThreadReads(client, queries, 'withhold')
}

/** One current thread stream's recovery; siblings and drafts keep their owners. */
export const createThreadGapRecovery = (input: {
  isCurrent: () => boolean
  queryClient: QueryClient
  refreshDocuments: () => void
  refreshThinking: () => Promise<void>
  threadId: string
}): ((frame: SseFrame) => boolean) => {
  let pending: Promise<unknown> | undefined
  return (frame) => {
    if (frame.event !== REALTIME_GAP_EVENT) return false
    if (!input.isCurrent() || pending) return true
    input.refreshDocuments()
    // Declare full coverage before the refetch, including covered observers.
    // Reveal withholds stale bodies until that exact authoritative read wins.
    const keys = [threadKeys.messages(input.threadId), threadKeys.replies(input.threadId),
      threadKeys.messageDetails(input.threadId)]
    markThreadGapReads(input.queryClient, input.threadId)
    pending = Promise.all([
      input.refreshThinking(),
      ...keys.map((queryKey) => input.queryClient.invalidateQueries({ queryKey })),
    ]).catch(() => undefined).finally(() => { pending = undefined })
    return true
  }
}
