import { useEffect, useRef } from 'react'
import { useMarkThreadRead } from '../../../../facades/threads/hooks'
import type { ThreadMessageRecord } from '../../../../lib/api-client'
import { shouldMarkThreadRead } from './thread-read-marker'

// Marks the active thread read once its latest message has rendered. Guards
// against duplicate posts per thread: one in-flight marker and one
// acknowledged marker, both reset when the thread changes.
export const useThreadReadMarker = (
  threadId: string | undefined,
  threadMessages: ThreadMessageRecord[],
  enabled: boolean,
  rootMessageId?: string,
) => {
  const markThreadRead = useMarkThreadRead(threadId)
  const lastReadMarkerRef = useRef<string | null>(null)
  const pendingReadMarkerRef = useRef<string | null>(null)
  const conversationKey = threadId
    ? rootMessageId ? `${threadId}:${rootMessageId}` : threadId
    : undefined

  useEffect(() => {
    lastReadMarkerRef.current = null
    pendingReadMarkerRef.current = null
  }, [conversationKey])

  useEffect(() => {
    const latestMessageId = threadMessages.at(-1)?.id
    const marker = shouldMarkThreadRead({
      enabled,
      lastReadMarker: lastReadMarkerRef.current,
      latestMessageId,
      pendingReadMarker: pendingReadMarkerRef.current,
      threadId: conversationKey,
    })
    if (!marker || !threadId) return

    const continuing = Boolean(lastReadMarkerRef.current || pendingReadMarkerRef.current)
    pendingReadMarkerRef.current = marker
    markThreadRead.mutate({ rootMessageId, lastReadMessageId: latestMessageId, threadId,
      ...(continuing && { preserveUnreadMarks: true }),
    }, {
      onError: () => {
        pendingReadMarkerRef.current = null
      },
      onSuccess: () => {
        lastReadMarkerRef.current = marker
        pendingReadMarkerRef.current = null
      },
    })
  }, [conversationKey, enabled, markThreadRead, rootMessageId, threadId, threadMessages])
}
