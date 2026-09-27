import { useLayoutEffect, useState } from 'react'

import { AGENT_CONVERSATIONS_COLUMN_WIDTH } from '../../components/features/agents/conversations/AgentConversationBrowser'
import type { NavigationLayout } from '../../navigation/layout'
import { useNavigationLayout } from '../../navigation/mobile-shell'

/**
 * The narrowest a conversation may become beside the conversations column —
 * about what a large phone gives it. Below it the column would leave a chat
 * nobody wants to read, so the list becomes the DM's first tab instead.
 */
export const CONVERSATION_MIN_WIDTH_BESIDE_COLUMN = 448

/**
 * Whether an agent DM's conversations stand as a column, from the width the
 * column and the conversation share.
 *
 * `null` is "not measured yet", which is a different answer from "no": a
 * `?tab=conversations` link must not be rewritten to Messages in the instant
 * before the first reading, exactly as `useChannelTab` holds a tab while its
 * participants load.
 *
 * `single` is never a column, whatever the width. The navigation layout
 * decides a phone by its form factor so that rotating it never makes it
 * multi-column (docs/navigation/stacks-and-layout.md §5); a phone in landscape
 * is wide enough for this column and must still not get one.
 *
 * Measured on the allocation rather than the viewport (the responsive plan's
 * rule C.2): the sidebar's width and a reply panel open beside the
 * conversation both change what is left, and the viewport sees neither. The
 * column's own width is inside that allocation, so showing or hiding it never
 * moves the measurement it was decided from.
 */
export const decideConversationsColumnFit = (input: {
  layout: NavigationLayout
  /** The shared allocation in CSS pixels; null or zero before a reading. */
  width: number | null
  /** The current answer, kept whenever a reading is not a width. */
  current: boolean | null
}): boolean | null => {
  if (input.layout === 'single') return false
  // A closed panel and a screen mid-transition both measure zero.
  if (input.width === null || input.width <= 0) return input.current
  return input.width >= AGENT_CONVERSATIONS_COLUMN_WIDTH + CONVERSATION_MIN_WIDTH_BESIDE_COLUMN
}

/**
 * The answer above, kept current for the element `ref` is attached to.
 *
 * It stores the answer, not the width, so dragging a window re-renders the page
 * only at the moment the column appears or goes.
 */
export const useConversationsColumnFit = (): {
  fits: boolean | null
  ref: (element: HTMLElement | null) => void
} => {
  const layout = useNavigationLayout()
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [fits, setFits] = useState<boolean | null>(null)

  // A layout effect, so the first reading lands before the first paint and a
  // wide page never flashes the tab it is about to replace.
  useLayoutEffect(() => {
    if (!element || layout === 'single') return undefined
    const read = () => {
      const width = element.getBoundingClientRect().width
      setFits((current) => decideConversationsColumnFit({ current, layout, width }))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, layout])

  return { fits: layout === 'single' ? false : fits, ref: setElement }
}
