import { useCallback, useMemo } from 'react'

import type { AgentRecord, ChannelRecord, FavoriteTargetType } from '../../../../lib/api-client'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useUpdatePreferences } from '../../../../facades/auth/hooks'
import { useFavorites, useSetFavorite } from '../../../../facades/favorites/hooks'
import {
  isDirectAgentDm,
  isPersonalAssistantChannel,
  isUserDmChannel,
} from '../../../../facades/personal-assistant/channel-kinds'

type FavoriteTarget = {
  targetId: string
  targetType: FavoriteTargetType
}

type UseChannelTitleFavoriteInput = {
  activeChannel: ChannelRecord | null
  conversationAgent: AgentRecord | null
  personalAssistantAgent: AgentRecord | null
}

export const useChannelTitleFavorite = ({
  activeChannel,
  conversationAgent,
  personalAssistantAgent,
}: UseChannelTitleFavoriteInput) => {
  const { me } = useAuthSession()
  const preferences = useUpdatePreferences()
  const { data: favorites = [], isPending: loading } = useFavorites()
  const setFavorite = useSetFavorite()
  // Keep the web target first. A mobile star can name the agent instead
  // of the room, and older direct chats can be saved by their room alone.
  const targets = useMemo<FavoriteTarget[]>(() => {
    if (!activeChannel || activeChannel.scope === 'clients') return []
    const room = { targetId: activeChannel.id, targetType: 'channel' } as const

    if (isPersonalAssistantChannel(activeChannel)) {
      return personalAssistantAgent
        ? [{ targetId: personalAssistantAgent.id, targetType: 'agent' }, room]
        : []
    }

    if (!activeChannel.isGroupDm && isUserDmChannel(activeChannel) && activeChannel.dmUserId) {
      return [{ targetId: activeChannel.dmUserId, targetType: 'user' }, room]
    }

    if (isDirectAgentDm(activeChannel) && conversationAgent && !conversationAgent.systemManaged
      && conversationAgent.channelIds.includes(activeChannel.id)
      && (!conversationAgent.homeChannelId || conversationAgent.homeChannelId === activeChannel.id)) {
      return [room, { targetId: conversationAgent.id, targetType: 'agent' }]
    }
    return [room]
  }, [activeChannel, conversationAgent, personalAssistantAgent])
  const [target] = targets
  const [saved, duplicate] = targets.filter(({ targetId, targetType }) =>
    favorites.some(item => item.targetId === targetId && item.targetType === targetType))

  // Starred also includes rooms and people saved in preferences. Older DMs
  // may be listed by the room ID even when the star now targets the person.
  const starred = me?.user.preferences?.starred
  const remaining = useMemo(() => starred?.filter(item =>
    !targets.some(entry => item.type === entry.targetType && item.id === entry.targetId),
  ), [starred, targets])
  const preferenceExists = remaining?.length !== starred?.length
  const isPending = loading || preferences.isPending || setFavorite.isPending
  const onToggle = useCallback(async () => {
    if (!target || isPending) return
    if (preferenceExists && remaining) preferences.mutate({ starred: remaining })
    if (saved) {
      // A per-call success callback is dropped when this header unmounts.
      // Await the receipt so leaving the chat cannot strand its other star.
      try {
        await setFavorite.mutateAsync({ ...saved, favorite: false })
      } catch {
        // The mutation restores the star and QueryProvider reports the refusal.
        return
      }
      if (duplicate) setFavorite.mutate({ ...duplicate, favorite: false })
    } else if (!preferenceExists) {
      setFavorite.mutate({ ...target, favorite: true })
    }
  }, [duplicate, isPending, preferenceExists, preferences, remaining, saved, setFavorite, target])

  return target
    ? {
        isFavorite: Boolean(saved) || preferenceExists,
        isPending,
        onToggle,
        targetType: target.targetType,
      }
    : null
}
