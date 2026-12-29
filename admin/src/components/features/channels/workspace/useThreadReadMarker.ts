import { useEffect, useRef } from 'react'
import { useMarkThreadRead } from '../../../../facades/threads/hooks'
import type { ThreadMessageRecord } from '../../../../lib/api-client'
import { latestReadableMessageId, shouldMarkThreadRead } from './thread-read-marker'

const visit = (key: string | undefined) => ({
  key,
  lastReadMarker: null as string | null,
  pendingReadMarker: null as string | null,
  continuing: false,
})

// The main feed stays open behind a reply panel. Back resumes the same
// visit, so it must not clear an unrelated message marked unread there.
export const useThreadReadMarker = (
  threadId: string | undefined,
  threadMessages: ThreadMessageRecord[],
  enabled: boolean,
  rootMessageId?: string,
) => {
  const { mutateAsync } = useMarkThreadRead(threadId)
  const latestMessageId = latestReadableMessageId(threadMessages, rootMessageId)
  const conversationKey = threadId
    ? rootMessageId ? `${threadId}:${rootMessageId}` : threadId
    : undefined

  const feed = useRef(visit(threadId))
  const replies = useRef(visit(conversationKey))

  useEffect(() => {
    if (feed.current.key !== threadId) feed.current = visit(threadId)
    if (replies.current.key !== conversationKey) replies.current = visit(conversationKey)
    const current = rootMessageId ? replies.current : feed.current
    const marker = shouldMarkThreadRead({
      enabled,
      lastReadMarker: current.lastReadMarker,
      latestMessageId,
      pendingReadMarker: current.pendingReadMarker,
      threadId: conversationKey,
    })
    if (!marker || !threadId) return

    const { continuing } = current
    current.continuing = true
    current.pendingReadMarker = marker
    // A panel read can start before the feed write settles. Each promise
    // owns its own visit even if the mutation observer has since moved on.
    void mutateAsync({ rootMessageId, lastReadMessageId: latestMessageId, threadId,
      ...(continuing && { preserveUnreadMarks: true }),
    }).then(() => {
      if (current.pendingReadMarker !== marker) return
      current.lastReadMarker = marker
      current.pendingReadMarker = null
    }, () => {
      if (current.pendingReadMarker === marker) current.pendingReadMarker = null
    })
  }, [conversationKey, enabled, latestMessageId, mutateAsync, rootMessageId, threadId])
}
