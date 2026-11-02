import { userDisplayLabel } from '../../../lib/user-display-label'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useAgentIdentityLookup } from '../../../providers/AgentIdentityProvider'
import type {
  AgentRecord,
  MessageReaction,
  PersonalAssistantPresenceParticipant,
  UserRecord,
} from '../../../lib/api-client'
import type { FeedItem } from './channel-feed'
import { personalAssistantDisplayName, personalAssistantPresenceKey } from './personal-assistant-presence'
import type { ResolveReactorName } from './ReactionPills'

type Args = {
  agentById: Map<string, AgentRecord>
  agentMap: Map<string, AgentRecord>
  assistantFallbackName: string
  channelUsers: UserRecord[] | undefined
  feedItems: FeedItem[]
  meUserId: string
  personalAssistantPresenceByIdentity: Map<string, PersonalAssistantPresenceParticipant>
}

export const useResolveReactorName = ({
  agentById,
  agentMap,
  assistantFallbackName,
  channelUsers,
  feedItems,
  meUserId,
  personalAssistantPresenceByIdentity,
}: Args): ResolveReactorName => {
  // Same directory the author chrome reads, for the same reason: a
  // system-managed agent reacts but never appears in either agent map.
  const lookupAgentIdentity = useAgentIdentityLookup()
  const { t } = useTranslation('channels')
  return useMemo(() => {
    const userNames = new Map<string, string>()
    for (const user of channelUsers ?? []) {
      userNames.set(user.id, userDisplayLabel(user.displayName))
    }
    for (const item of feedItems) {
      if (item.kind === 'message' && item.message.userId && item.message.author?.displayName
        && !userNames.has(item.message.userId)) {
        userNames.set(item.message.userId, item.message.author.displayName)
      }
    }
    return (reaction: MessageReaction): string => {
      if (reaction.userId) {
        return reaction.userId === meUserId
          ? t('reactions.you') : userNames.get(reaction.userId) ?? t('reactions.someone')
      }
      if (reaction.agentId) {
        const presence = reaction.onBehalfOfUserId
          ? personalAssistantPresenceByIdentity.get(personalAssistantPresenceKey(
              reaction.agentId,
              reaction.onBehalfOfUserId,
            ))
          : undefined
        if (presence) return personalAssistantDisplayName(
          presence, meUserId, t('child.personalAssistantName'),
        )
        return agentMap.get(reaction.agentId)?.name
          ?? agentById.get(reaction.agentId)?.name
          ?? lookupAgentIdentity(reaction.agentId)?.name
          ?? assistantFallbackName
      }
      return t('reactions.someone')
    }
  }, [
    agentById,
    agentMap,
    assistantFallbackName,
    channelUsers,
    feedItems,
    lookupAgentIdentity,
    meUserId,
    personalAssistantPresenceByIdentity,
    t,
  ])
}
