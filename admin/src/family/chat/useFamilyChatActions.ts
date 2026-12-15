import { useCallback, useState } from 'react'
import { useBindAgent } from '../../facades/agents/mutations'
import {
  useAddChannelMember,
  useCreateChannel,
  useRemoveChannelMember,
  useStartChannelConversation,
  useUpdateChannel,
} from '../../facades/channels/hooks'
import type { ChannelRecord } from '../../lib/api-client'
import { newGroupChatLabel, type NewChatPlan } from './new-chat'

/**
 * What the Chat section does, through the routes the work interface already
 * calls: one-to-one through `POST /api/v1/messaging/channels/conversations`, a group chat
 * as a closed room in the family's own project (`POST /api/v1/messaging/channels`, its
 * name as the room's topic, then `…/members` and the helpers'
 * `POST /api/v1/agents/:id/bindings`), a rename through `PATCH /api/v1/messaging/channels/:id`
 * and leaving through `DELETE /api/v1/messaging/channels/:id/members/:me`.
 */
export const useFamilyChatActions = () => {
  const startConversation = useStartChannelConversation()
  const createChannel = useCreateChannel()
  const updateChannel = useUpdateChannel()
  const addMember = useAddChannelMember()
  const removeMember = useRemoveChannelMember()
  const bindAgent = useBindAgent()
  const [pending, setPending] = useState(false)

  const run = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    setPending(true)
    try {
      return await work()
    } finally {
      setPending(false)
    }
  }, [])

  const addToChat = useCallback(async (channelId: string, chosen: { userIds: string[]; agentIds: string[] }) => {
    for (const userId of chosen.userIds) await addMember.mutateAsync({ channelId, userId })
    for (const agentId of chosen.agentIds) await bindAgent.mutateAsync({ agentId, channelId })
  }, [addMember, bindAgent])

  const startChat = useCallback((plan: NewChatPlan, home: { projectId: string; teamId: string }) =>
    run(async (): Promise<ChannelRecord | null> => {
      if (plan.kind === 'one-to-one') {
        return startConversation.mutateAsync({
          agentIds: plan.agentId ? [plan.agentId] : [], userIds: plan.userId ? [plan.userId] : [],
        })
      }
      if (plan.kind !== 'group') return null
      const channel = await createChannel.mutateAsync({
        label: newGroupChatLabel(), projectId: home.projectId, teamId: home.teamId, visibility: 'protected',
      })
      if (plan.topic) await updateChannel.mutateAsync({ channelId: channel.id, topic: plan.topic })
      await addToChat(channel.id, plan)
      return channel
    }), [addToChat, createChannel, run, startConversation, updateChannel])

  return {
    addToChat: (channelId: string, chosen: { userIds: string[]; agentIds: string[] }) =>
      run(() => addToChat(channelId, chosen)),
    leave: (channelId: string, userId: string) => run(() => removeMember.mutateAsync({ channelId, userId })),
    pending,
    rename: (channelId: string, topic: string) => run(() => updateChannel.mutateAsync({ channelId, topic })),
    startChat,
  }
}
