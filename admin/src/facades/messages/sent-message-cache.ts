import type { QueryClient } from '@tanstack/react-query'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { threadKeys } from '../threads/keys'
import {
  applyReplyToParentMessage,
  applyReplyToRootMessage,
  hasThreadMessage,
  upsertNewestThreadMessage,
  type ThreadMessagePages,
} from '../threads/queries'
import { rememberSentFromWindow } from './sent-from-window'

/** Hand an acknowledged send to its feed before the composer retires its bubble. */
export const cacheSentThreadMessage = (queryClient: QueryClient, message: ThreadMessageRecord): void => {
  rememberSentFromWindow(message.id)
  const queryKey = message.rootMessageId
    ? threadKeys.repliesOf(message.threadId, message.rootMessageId)
    : threadKeys.messages(message.threadId)
  const alreadyCached = hasThreadMessage(queryClient.getQueryData<ThreadMessagePages>(queryKey), message.id)
  // Cancellation retires the old request synchronously, even when its transport
  // cannot abort. Its pre-send snapshot must not overwrite the accepted row.
  void queryClient.cancelQueries({ queryKey, exact: true })
  queryClient.setQueryData<ThreadMessagePages>(queryKey, (pages) => upsertNewestThreadMessage(pages, message))
  // A newly opened feed still reads its complete history on mount. Active
  // feeds are refreshed by the send mutation's ordinary invalidations.
  void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: 'none' })

  if (!message.rootMessageId || alreadyCached) return
  const messagesKey = threadKeys.messages(message.threadId)
  void queryClient.cancelQueries({ queryKey: messagesKey, exact: true })
  queryClient.setQueryData<ThreadMessagePages>(messagesKey, (pages) =>
    applyReplyToParentMessage(pages, message))
  void queryClient.invalidateQueries({ queryKey: messagesKey, exact: true, refetchType: 'none' })

  const rootKey = threadKeys.message(message.threadId, message.rootMessageId)
  queryClient.setQueryData<{ message: ThreadMessageRecord }>(rootKey, (detail) =>
    detail ? { ...detail, message: applyReplyToRootMessage(detail.message, message) } : detail)
}
