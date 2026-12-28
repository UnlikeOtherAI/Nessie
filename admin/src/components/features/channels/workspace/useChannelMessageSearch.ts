import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { ChannelRecord } from '../../../../lib/api-client'
import { useLocateThreadMessage } from '../../../../facades/threads/hooks'
import { notifyMutationError } from '../../../../providers/ToastProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { usePhoneNavigation } from '../../../../navigation/PhoneNavigationContext'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import { conversationMessageRoute, useConversationRouteBase } from '../conversation-route-base'
import type { useMessageJump } from '../useMessageJump'
import { useMessageSearch } from '../../../../facades/messages/hooks'

/** Channel search controls share the feed's paginated message jump. */
export const useChannelMessageSearch = (
  channel: ChannelRecord | null,
  visibleThreadId: string | undefined,
  jump: ReturnType<typeof useMessageJump>,
) => {
  const { pathname, search } = useLocation()
  const covered = useOverlayLayerCovered()
  const { t } = useTranslation('channels')
  const locate = useLocateThreadMessage()
  const routeBase = useConversationRouteBase()
  const activeChannelId = channel?.id
  const open = useOpenRoute()
  const navigation = usePhoneNavigation()
  const room = '/channels/' + activeChannelId
  const linked = Boolean(activeChannelId) && pathname === room + '/search'
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setQuery] = useState('')
  const results = useMessageSearch(activeChannelId, searchQuery)
  const selection = useRef<symbol | null>(null)
  const [locating, setLocating] = useState(false)

  const setSearchQuery = useCallback((value: string) => {
    selection.current = null
    setLocating(false)
    setQuery(value)
  }, [])
  // Switching to Files changes the visit without changing the pathname. A
  // phone can also keep this page mounted under another screen. Neither
  // should let an earlier lookup take the reader away from their new choice.
  useLayoutEffect(() => {
    setLocating(false)
    return () => { selection.current = null }
  }, [covered, pathname, search])

  const resetSearch = useCallback(() => {
    setSearchOpen(false)
    setSearchQuery('')
  }, [setSearchQuery])
  const closeSearch = useCallback(() => {
    resetSearch()
    if (linked) {
      if (navigation) navigation.performRouteBack()
      else void open(room, { replace: true })
    }
  }, [linked, navigation, open, resetSearch, room])
  const toggleSearch = useCallback(() => {
    if (linked || searchOpen) closeSearch()
    else setSearchOpen(true)
  }, [closeSearch, linked, searchOpen])

  const selectResult = async (id: string) => {
    const result = results.data?.find(item => item.id === id)
    if (covered || !channel || !result || result.channelId !== channel.id || locating) return
    // Search spans every conversation in the channel. As on mobile, read
    // the hit in its own thread to find the root of a matching reply.
    const request = Symbol()
    selection.current = request
    setLocating(true)
    try {
      const { message } = await locate(result.threadId, id)
      if (request !== selection.current) return
      if (message.deletedAt) {
        notifyMutationError(t('messageFeed.linkUnavailable'))
        return
      }
      resetSearch()
      if (!linked && !message.rootMessageId && message.threadId === visibleThreadId) {
        jump.jumpToMessage(id)
      } else {
        void open(conversationMessageRoute(routeBase, channel.id, channel, message), { replace: linked })
      }
    } catch {
      if (request === selection.current) notifyMutationError(t('messageFeed.error'))
    } finally {
      if (request === selection.current) setLocating(false)
    }
  }

  return {
    closeSearch,
    resetSearch,
    ...jump,
    selectResult,
    searchOpen: searchOpen || linked,
    searchQuery,
    locating,
    results,
    setSearchQuery,
    toggleSearch,
  }
}
