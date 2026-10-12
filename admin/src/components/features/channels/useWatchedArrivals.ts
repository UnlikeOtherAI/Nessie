import { useEffect, useState } from 'react'
import type { FeedItem } from './channel-feed'

interface ArrivalSnapshot {
  scope: string | undefined
  ids: ReadonlySet<string>
}

const messageIds = (feedItems: FeedItem[]) =>
  new Set(feedItems.flatMap((item) => (item.kind === 'message' ? [item.message.id] : [])))

/**
 * Which messages the viewer watched arrive. Once the conversation's history
 * has loaded, every message already in it is remembered as "was here"; a
 * message that appears after that — a reply streaming in, a new post — was
 * watched. Older pages loaded by scrolling up also count as new, which is
 * harmless for the fold because they are never the last message. Switching
 * conversation (`scope`) starts over.
 */
export const useWatchedArrivals = (
  feedItems: FeedItem[],
  historyLoaded: boolean,
  scope: string | undefined,
): ((messageId: string) => boolean) => {
  const [snapshot, setSnapshot] = useState<ArrivalSnapshot | null>(null)
  const current = snapshot?.scope === scope ? snapshot : null

  useEffect(() => {
    if (current || !historyLoaded) return
    setSnapshot({ scope, ids: messageIds(feedItems) })
  }, [current, feedItems, historyLoaded, scope])

  return (messageId) => current !== null && !current.ids.has(messageId)
}
