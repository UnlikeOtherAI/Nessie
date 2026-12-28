import { useCallback, useMemo } from 'react'

import type { AgentRecord, ChannelRecord, FavoriteTargetType } from '../../../../lib/api-client'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useUpdatePreferences } from '../../../../facades/auth/hooks'
import { useFavorites, useSetFavorite } from '../../../../facades/favorites/hooks'
import {
  isPersonalAssistantChannel,
  isUserDmChannel,
} from '../../../../facades/personal-assistant/hooks'

type FavoriteTarget = {
  targetId: string
  targetType: FavoriteTargetType
}

type UseChannelTitleFavoriteInput = {
  activeChannel: ChannelRecord | null
  personalAssistantAgent: AgentRecord | null
}

export const useChannelTitleFavorite = ({
  activeChannel,
  personalAssistantAgent,
}: UseChannelTitleFavoriteInput) => {
  const { me } = useAuthSession()
  const preferences = useUpdatePreferences()
  const { data: favorites = [], isPending: loading } = useFavorites()
  const setFavorite = useSetFavorite()
  const target = useMemo<FavoriteTarget | null>(() => {
    if (!activeChannel || activeChannel.scope === 'clients') {
      return null
    }

    if (isPersonalAssistantChannel(activeChannel)) {
      return personalAssistantAgent
        ? { targetId: personalAssistantAgent.id, targetType: 'agent' }
        : null
    }

    if (isUserDmChannel(activeChannel) && activeChannel.dmUserId) {
      return { targetId: activeChannel.dmUserId, targetType: 'user' }
    }

    return { targetId: activeChannel.id, targetType: 'channel' }
  }, [activeChannel, personalAssistantAgent])

  const favoriteExists = target
    ? favorites.some(
        (favorite) =>
          favorite.targetId === target.targetId && favorite.targetType === target.targetType,
      )
    : false

  // Starred also includes rooms and people saved in preferences. Older DMs
  // may be listed by the room ID even when the star now targets the person.
  const starred = me?.user.preferences?.starred
  const remaining = useMemo(() => starred?.filter((item) =>
    !(target && item.type === target.targetType && item.id === target.targetId)
    && !(item.type === 'channel' && item.id === activeChannel?.id),
  ), [activeChannel?.id, starred, target])
  const preferenceExists = remaining?.length !== starred?.length
  const isPending = loading || preferences.isPending || setFavorite.isPending
  const onToggle = useCallback(() => {
    if (!target || isPending) return
    if (preferenceExists && remaining) preferences.mutate({ starred: remaining })
    if (favoriteExists || !preferenceExists) {
      setFavorite.mutate({ ...target, favorite: !favoriteExists })
    }
  }, [favoriteExists, isPending, preferenceExists, preferences, remaining, setFavorite, target])

  return target
    ? {
        isFavorite: favoriteExists || preferenceExists,
        isPending,
        onToggle,
        targetType: target.targetType,
      }
    : null
}
