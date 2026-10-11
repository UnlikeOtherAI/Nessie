import { useEffect, useMemo, useState } from 'react'
import type { FeedItem } from './channel-feed'

// The date-collapse bookkeeping for the message feed: which date separators
// are collapsed, and the filtered item list that skips whatever falls under a
// collapsed one. Pure state + derivation, no JSX — the feed itself owns the
// date-pill rendering and the toggle button.
export const useCollapsedFeedDates = (feedItems: FeedItem[], revealMessageId?: string | null) => {
  const [collapsedDateKeys, setCollapsedDateKeys] = useState<Set<string>>(
    () => new Set(),
  )
  useEffect(() => {
    if (!revealMessageId) return
    let dateKey: string | null = null
    for (const item of feedItems) {
      if (item.kind === 'date') dateKey = item.key
      else if (item.message.id === revealMessageId && dateKey) {
        const key = dateKey
        setCollapsedDateKeys((current) => {
          if (!current.has(key)) return current
          const next = new Set(current)
          next.delete(key)
          return next
        })
        return
      }
    }
  }, [feedItems, revealMessageId])
  const visibleFeedItems = useMemo(() => {
    const visible: FeedItem[] = []
    let activeDateKey: string | null = null

    for (const item of feedItems) {
      if (item.kind === 'date') {
        activeDateKey = item.key
        visible.push(item)
        continue
      }

      if (!activeDateKey || !collapsedDateKeys.has(activeDateKey)) {
        visible.push(item)
      }
    }

    return visible
  }, [collapsedDateKeys, feedItems])
  const toggleDateKey = (dateKey: string) => {
    setCollapsedDateKeys((current) => {
      const next = new Set(current)
      if (next.has(dateKey)) {
        next.delete(dateKey)
      } else {
        next.add(dateKey)
      }
      return next
    })
  }

  return { collapsedDateKeys, toggleDateKey, visibleFeedItems }
}
