import { useMemo } from 'react'
import { useAgents } from '../../facades/agents/hooks'
import { useChannels } from '../../facades/channels/hooks'
import { usePersonalAssistant } from '../../facades/personal-assistant/hooks'
import { useUsers } from '../../facades/users/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { familyViewer } from '../../navigation/family-sections'
import { buildFamilyChats, familyChatOf } from './chat-list'

/**
 * Everything the Chat section reads, from the reads the work interface already
 * makes: the person's rooms and conversations (`GET /api/channels`), the
 * family's people (`GET /api/users`), its helpers (`GET /api/agents?scope=all`,
 * which carries each one's own Nessie) and the person's assistant.
 */
export const useFamilyChats = () => {
  const { me, token } = useAuthSession()
  const channels = useChannels()
  const users = useUsers()
  const agents = useAgents({ scope: 'all' })
  const assistant = usePersonalAssistant()
  const meUserId = me?.user.id ?? ''
  const chats = useMemo(() => buildFamilyChats({
    agents: agents.data ?? [],
    channels: channels.data ?? [],
    meUserId,
    personalAssistantChannelId: assistant.data?.channel?.id ?? null,
    users: users.data ?? [],
  }), [agents.data, assistant.data?.channel?.id, channels.data, meUserId, users.data])
  return {
    agents: agents.data ?? [],
    assistant: assistant.data?.agent ?? null,
    chats,
    familyChat: familyChatOf(chats),
    isError: channels.isError,
    isPending: channels.isPending,
    me,
    meUserId,
    parent: familyViewer(me).parent,
    refetch: channels.refetch,
    token,
    users: users.data ?? [],
  }
}

export type FamilyChats = ReturnType<typeof useFamilyChats>
