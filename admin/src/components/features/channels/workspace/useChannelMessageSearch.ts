import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useConsumedIntent } from '../../../../navigation/intent'
import { useMessageSearch } from '../../../../facades/messages/hooks'

/**
 * Owns the channel message-search dropdown's local state (open/query) and the
 * jump-to-message scroll behaviour, including the alert deep-link highlight
 * (useAlertMessageHighlight). Split out of ChannelsPage so that page
 * stays focused on composing the channel surfaces rather than one feature's
 * state machine.
 */
export const useChannelMessageSearch = (
  activeChannelId: string | undefined,
  releaseFeedPin: () => void,
) => {
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const { data: searchResults = [] } = useMessageSearch(activeChannelId, searchQuery)

  const toggleSearch = useCallback(() => {
    setSearchOpen((open) => {
      if (open) {
        setSearchQuery('')
      }
      return !open
    })
  }, [])

  const closeSearch = useCallback(() => {
    setSearchOpen(false)
    setSearchQuery('')
  }, [])

  // Every way into an earlier message — a search result, an alert, a reply's
  // link back — jumps through here, so the feed's pin to its newest message is
  // released here too; otherwise the pin snaps the feed straight back.
  const jumpToMessage = useCallback((messageId: string) => {
    const element = document.getElementById(`msg-${messageId}`)
    if (!element) {
      return
    }
    releaseFeedPin()
    element.scrollIntoView({ behavior: 'smooth', block: 'center' })
    element.classList.add('admin-msg-highlight')
    // Fire-once DOM animation with no component to unmount against: if the
    // message row is gone by the time this fires, classList.remove on a
    // detached node is a harmless no-op.
    window.setTimeout(() => element.classList.remove('admin-msg-highlight'), 1600)
  }, [releaseFeedPin])

  return {
    closeSearch,
    jumpToMessage,
    searchOpen,
    searchQuery,
    searchResults,
    setSearchQuery,
    toggleSearch,
  }
}

/**
 * Consumes alert deep-links: clicking an alert navigates to the channel with
 * `{ highlightMessageId }` in location state. Once the feed has loaded at
 * least once, scroll + highlight the message via the same jump behaviour the
 * channel search uses (a no-op when the message isn't in the loaded window),
 * then clear the state so a refresh doesn't re-trigger the jump.
 */
export const useAlertMessageHighlight = (
  messagesLoaded: boolean,
  jumpToMessage: (messageId: string) => void,
) => {
  const location = useLocation()
  const alertMessageId = (
    location.state as { highlightMessageId?: unknown } | null
  )?.highlightMessageId
  // A push notification links `?messageId=`; the bell passes the id in
  // location state instead. The param is a consumed intent
  // (docs/navigation/overview.md §8): captured once and stripped, so Back and a
  // refresh do not re-scroll.
  const pushed = useConsumedIntent('messageId')
  const highlightMessageId = typeof alertMessageId === 'string'
    ? alertMessageId
    : pushed.value

  useEffect(() => {
    if (typeof highlightMessageId !== 'string' || !highlightMessageId || !messagesLoaded) {
      return
    }
    jumpToMessage(highlightMessageId)
    // `pushed.serial` makes a second push for the same message jump again.
  }, [highlightMessageId, jumpToMessage, messagesLoaded, pushed.serial])
}
