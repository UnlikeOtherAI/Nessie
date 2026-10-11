import { useCallback, useState } from 'react'
import type { useMessageJump } from '../useMessageJump'
import { useMessageSearch } from '../../../../facades/messages/hooks'

/** Channel search controls share the feed's paginated message jump. */
export const useChannelMessageSearch = (
  activeChannelId: string | undefined,
  jump: ReturnType<typeof useMessageJump>,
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

  return {
    closeSearch,
    ...jump,
    searchOpen,
    searchQuery,
    searchResults,
    setSearchQuery,
    toggleSearch,
  }
}

