import { useEffect, useState } from 'react'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { OptimisticMessage } from './channel-feed'

/** One conversation's pending bubbles, reconciled by its persisted messages. */
export const useComposerOptimisticMessages = (
  channelId: string | undefined,
  threadId: string | undefined,
  threadMessages: ThreadMessageRecord[],
  currentUserId: string | undefined,
) => {
  const [optimisticMessages, setOptimisticMessages] = useState<OptimisticMessage[]>([])
  useEffect(() => {
    if (optimisticMessages.length === 0) return
    const persistedContents = new Set(threadMessages
      .filter((message) => message.role === 'user' && message.userId === currentUserId)
      .map((message) => message.content))
    if (optimisticMessages.some((message) => persistedContents.has(message.content))) {
      setOptimisticMessages((current) => current.filter((message) =>
        !persistedContents.has(message.content) || message.status === 'failed'))
    }
  }, [threadMessages, optimisticMessages, currentUserId])
  useEffect(() => { setOptimisticMessages([]) }, [channelId, threadId])
  return { optimisticMessages, setOptimisticMessages }
}
