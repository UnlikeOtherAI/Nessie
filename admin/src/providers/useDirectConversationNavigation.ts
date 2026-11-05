import { useOpenRoute } from '../navigation/useOpenRoute'
import { useCallback } from 'react'

import { isUserDmChannel } from '../facades/personal-assistant/hooks'
import { useUsers } from '../facades/users/hooks'
import { useAuthSession } from './AuthSessionProvider'
import { useChannels, useOpenDm, useStartChannelConversation } from '../facades/channels/hooks'

/**
 * "Open the DM with this person" — the one implementation, shared by the admin
 * shell's people lists and by any other surface that lists users (the project
 * dashboard's Members section).
 *
 * `POST /api/dm/:userId` already resolves an existing DM server-side, so the
 * client-side lookup below is purely an optimisation that avoids a round trip
 * and a channel-list invalidation. It reads the people directory
 * (`GET /api/users`), which every member may read; a member's view narrows
 * each person's `channelIds` to channels the viewer shares, which still
 * contains their mutual DM. While the list is loading, or when no DM exists
 * yet, it falls through to the mutation.
 */
export const useNavigateToDm = (): ((userId: string) => void) => {
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const { data: channels = [] } = useChannels()
  const { data: users = [] } = useUsers()
  const openDm = useOpenDm()

  return useCallback(
    (userId: string) => {
      const targetUser = userId === me?.user.id ? undefined : users.find((u) => u.id === userId)
      const existing = targetUser
        ? channels.find((c) => isUserDmChannel(c) && targetUser.channelIds.includes(c.id))
        : undefined

      if (existing) {
        void navigate(`/channels/${existing.id}`)
        return
      }

      openDm.mutate(userId, {
        onSuccess: (channel) => {
          void navigate(`/channels/${channel.id}`)
        },
      })
    },
    [channels, me?.user.id, navigate, openDm, users],
  )
}

/**
 * Opens the person's own Browser on the team session, in their conversation
 * with themselves — where team sign-ins are made. `POST /api/dm/:userId` with
 * their own id finds or makes that conversation.
 */
export const useTeamBrowserSignInDoorway = () => {
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const openDm = useOpenDm()
  const open = useCallback((onError?: (error: Error) => void) => {
    if (!me) return
    openDm.mutate(me.user.id, {
      onError,
      onSuccess: (channel) => { void navigate(`/channels/${channel.id}/tools/browser?session=team`) },
    })
  }, [me, navigate, openDm])
  return { open, isPending: openDm.isPending }
}

/**
 * Opens the one-to-one conversation with an agent. Agent channel bindings are
 * also used by ordinary channels, so the server's stable DM key is the only
 * authority for resolving this destination.
 */
export const useAgentDmDoorway = () => {
  const navigate = useOpenRoute()
  const startConversation = useStartChannelConversation()
  const open = useCallback((agentId: string, onError?: (error: Error) => void) => {
    startConversation.mutate({ agentIds: [agentId] }, {
      onError,
      onSuccess: (channel) => { void navigate(`/channels/${channel.id}`) },
    })
  }, [navigate, startConversation])
  return { open, isPending: startConversation.isPending }
}

/** Retains the mentions' callable doorway while sharing its pending/error flow. */
export const useNavigateToAgentDm = (): ((agentId: string) => void) => useAgentDmDoorway().open

/** Router state a conversation carries while it is a new agent's try-out. */
export type AgentPreviewState = { agentPreview: { id: string; name: string } }

export const readAgentPreview = (state: unknown): AgentPreviewState['agentPreview'] | null => {
  const preview = (state as Partial<AgentPreviewState> | null)?.agentPreview
  return preview && typeof preview.id === 'string' && typeof preview.name === 'string' ? preview : null
}

/**
 * A just-created agent's first conversation, opened as its preview: the same
 * one-to-one conversation as everywhere else, marked on this visit only.
 */
export const useAgentPreviewDoorway = () => {
  const navigate = useOpenRoute()
  const startConversation = useStartChannelConversation()
  return useCallback((agent: { id: string; name: string }, onError: () => void) => {
    const state: AgentPreviewState = { agentPreview: { id: agent.id, name: agent.name } }
    startConversation.mutate({ agentIds: [agent.id] }, {
      onError,
      onSuccess: (channel) => { void navigate(`/channels/${channel.id}`, { replace: true, state }) },
    })
  }, [navigate, startConversation])
}
