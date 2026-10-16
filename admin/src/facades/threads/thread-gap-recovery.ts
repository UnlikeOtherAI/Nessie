import { REALTIME_GAP_EVENT } from '@nessie/schemas'
import type { QueryClient } from '@tanstack/react-query'
import type { SseFrame } from '../../lib/sse'
import { threadKeys } from './keys'
import { requireThreadReads } from './message-read-reconciliation'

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
    requireThreadReads(input.queryClient,
      keys.flatMap((queryKey) => input.queryClient.getQueryCache().findAll({ queryKey })), 'withhold')
    pending = Promise.all([
      input.refreshThinking(),
      ...keys.map((queryKey) => input.queryClient.invalidateQueries({ queryKey })),
    ]).catch(() => undefined).finally(() => { pending = undefined })
    return true
  }
}
