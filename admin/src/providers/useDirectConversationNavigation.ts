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
 * `POST /api/v1/messaging/dm/:userId` already resolves an existing DM server-side, so the
 * client-side lookup below is purely an optimisation that avoids a round trip
 * and a channel-list invalidation. It reads the people directory
 * (`GET /api/v1/identity/users`), which every member may read; a member's view narrows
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
 * with themselves — where team sign-ins are made. `POST /api/v1/messaging/dm/:userId` with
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
 *
 * `replace` puts the conversation in place of the page that opened it: New
 * agent does, so Back from a new agent's conversation returns to where New
 * agent was pressed rather than to the finished form. `path` is where the
 * conversation is drawn: the work shell's channel page unless the caller's
 * interface draws it elsewhere (a family's helpers open it in Chat).
 */
export const useAgentDmDoorway = () => {
  const navigate = useOpenRoute()
  const startConversation = useStartChannelConversation()
  const open = useCallback((
    agentId: string,
    onError?: (error: Error) => void,
    options?: { path?: (channelId: string) => string; replace?: boolean },
  ) => {
    startConversation.mutate({ agentIds: [agentId] }, {
      onError,
      onSuccess: (channel) => {
        const path = options?.path ?? ((channelId: string) => `/channels/${channelId}`)
        void navigate(path(channel.id), options?.replace === undefined ? undefined : { replace: options.replace })
      },
    })
  }, [navigate, startConversation])
  return { open, isPending: startConversation.isPending }
}

/** Retains the mentions' callable doorway while sharing its pending/error flow. */
export const useNavigateToAgentDm = (): ((agentId: string) => void) => useAgentDmDoorway().open
