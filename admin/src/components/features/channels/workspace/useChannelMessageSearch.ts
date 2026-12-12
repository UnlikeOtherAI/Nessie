import { useCallback, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { usePhoneNavigation } from '../../../../navigation/PhoneNavigationContext'
import type { useMessageJump } from '../useMessageJump'
import { useMessageSearch } from '../../../../facades/messages/hooks'

/** Channel search controls share the feed's paginated message jump. */
export const useChannelMessageSearch = (
  activeChannelId: string | undefined,
  jump: ReturnType<typeof useMessageJump>,
) => {
  const { pathname } = useLocation()
  const open = useOpenRoute()
  const navigation = usePhoneNavigation()
  const room = '/channels/' + activeChannelId
  const linked = Boolean(activeChannelId) && pathname === room + '/search'
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const { data: searchResults = [] } = useMessageSearch(activeChannelId, searchQuery)

  const resetSearch = useCallback(() => {
    setSearchOpen(false)
    setSearchQuery('')
  }, [])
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

  const selectResult = (id: string) => {
    const result = searchResults.find(item => item.id === id)
    if (linked && result) {
      void open(room + '/threads/' + result.threadId + '?message=' + encodeURIComponent(id), { replace: true })
    } else {
      jump.jumpToMessage(id)
      closeSearch()
    }
  }

  return {
    closeSearch,
    resetSearch,
    ...jump,
    selectResult,
    searchOpen: searchOpen || linked,
    searchQuery,
    searchResults,
    setSearchQuery,
    toggleSearch,
  }
}
