import { useCallback, useEffect, useState } from 'react'

export const THREADS_UNREAD_ONLY_STORAGE_KEY = 'nessie.threads.unreadOnly'

export const readThreadInboxUnreadOnly = (): boolean => {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(THREADS_UNREAD_ONLY_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export const writeThreadInboxUnreadOnly = (unreadOnly: boolean): void => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(THREADS_UNREAD_ONLY_STORAGE_KEY, String(unreadOnly))
  } catch {
    // Storage can be unavailable in private or constrained browser contexts.
  }
}

// This is deliberately device-local, rather than part of account preferences:
// the filter is a temporary way to work through an inbox on this device.
export const useThreadInboxUnreadOnly = () => {
  const [unreadOnly, setUnreadOnly] = useState(readThreadInboxUnreadOnly)

  useEffect(() => {
    writeThreadInboxUnreadOnly(unreadOnly)
  }, [unreadOnly])

  const toggleUnreadOnly = useCallback(() => {
    setUnreadOnly((current) => !current)
  }, [])

  return { toggleUnreadOnly, unreadOnly }
}

type HeldCard = { latestReply: { createdAt: string }; rootMessageId: string; unread: boolean }

/**
 * The unread-only list with the cards read during this visit kept in place.
 *
 * A card is acknowledged as it is seen, and the server's unread-only page then
 * leaves it out. Dropping it from the screen at that moment would pull the
 * page out from under the person who is still reading it, so a read card
 * stays where it was, without its unread mark, until the filter or the page
 * changes. Newest reply first, the order the server lists them in.
 */
export const holdReadThreadCards = <T extends HeldCard>(items: readonly T[], held: readonly T[]): T[] => {
  const listed = new Set(items.map((item) => item.rootMessageId))
  const kept = held.filter((item) => !listed.has(item.rootMessageId))
  if (kept.length === 0) return [...items]
  return [...items, ...kept].sort((left, right) =>
    right.latestReply.createdAt.localeCompare(left.latestReply.createdAt))
}
