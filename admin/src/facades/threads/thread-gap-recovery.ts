import { REALTIME_GAP_EVENT } from '@nessie/schemas'
import type { QueryClient } from '@tanstack/react-query'
import type { SseFrame } from '../../lib/sse'
import { threadKeys } from './keys'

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
    pending = Promise.all([
      input.refreshThinking(),
      input.queryClient.invalidateQueries({ queryKey: threadKeys.messages(input.threadId) }),
      input.queryClient.invalidateQueries({ queryKey: threadKeys.replies(input.threadId) }),
    ]).catch(() => undefined).finally(() => { pending = undefined })
    return true
  }
}
