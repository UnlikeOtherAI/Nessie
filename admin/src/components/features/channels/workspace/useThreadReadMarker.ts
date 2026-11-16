import { useEffect, useRef } from 'react'
import { useMarkThreadRead } from '../../../../facades/threads/hooks'
import { useDocumentVisible } from '../../../../hooks/useDocumentVisible'
import type { ThreadMessageRecord } from '../../../../lib/api-client'
import { shouldMarkThreadRead } from './thread-read-marker'

// Marks the active thread read once its latest message has rendered in front
// of the person. Guards against duplicate posts per thread: one in-flight
// marker, one acknowledged marker and one the server refused, all reset when
// the thread changes.
//
// A conversation left open in a background tab is not being read: its new
// messages stay unread until the page is looked at again, and are acknowledged
// then. Without that, a tab nobody was looking at cleared every badge the
// moment a message arrived.
export const useThreadReadMarker = (
  threadId: string | undefined,
  threadMessages: ThreadMessageRecord[],
  enabled: boolean,
  rootMessageId?: string,
) => {
  const markThreadRead = useMarkThreadRead()
  const visible = useDocumentVisible()
  const lastReadMarkerRef = useRef<string | null>(null)
  const pendingReadMarkerRef = useRef<string | null>(null)
  const refusedReadMarkerRef = useRef<string | null>(null)
  const conversationKey = threadId
    ? rootMessageId ? `${threadId}:${rootMessageId}` : threadId
    : undefined

  useEffect(() => {
    lastReadMarkerRef.current = null
    pendingReadMarkerRef.current = null
    refusedReadMarkerRef.current = null
  }, [conversationKey])

  useEffect(() => {
    const latestMessageId = threadMessages.at(-1)?.id
    const marker = shouldMarkThreadRead({
      enabled: enabled && visible,
      lastReadMarker: lastReadMarkerRef.current,
      latestMessageId,
      pendingReadMarker: pendingReadMarkerRef.current,
      refusedReadMarker: refusedReadMarkerRef.current,
      threadId: conversationKey,
    })
    if (!marker || !threadId) return

    pendingReadMarkerRef.current = marker
    markThreadRead.mutate({ rootMessageId, lastReadMessageId: latestMessageId, threadId }, {
      onError: () => {
        refusedReadMarkerRef.current = marker
        pendingReadMarkerRef.current = null
      },
      onSuccess: () => {
        lastReadMarkerRef.current = marker
        pendingReadMarkerRef.current = null
      },
    })
  }, [conversationKey, enabled, markThreadRead, rootMessageId, threadId, threadMessages, visible])
}
