import { useOpenRoute } from '../navigation/useOpenRoute'
import { useCallback } from 'react'

import { useAuthSession } from './AuthSessionProvider'
import { useOpenDm, useStartChannelConversation } from '../facades/channels/hooks'

/**
 * "Open the DM with this person" — the one implementation, shared by the admin
 * shell's people lists and by any other surface that lists users (the project
 * dashboard's Members section).
 *
 * POST /api/dm/:userId resolves the current recipient and existing conversation
 * server-side. Cached display identities never decide who can be addressed.
 */
export const useNavigateToDm = (): ((userId: string) => void) => {
  const navigate = useOpenRoute()
  const { mutate: openDm } = useOpenDm()

  return useCallback(
    (userId: string) => {
      openDm(userId, {
        onSuccess: (channel) => {
          void navigate(`/channels/${channel.id}`)
        },
      })
    },
    [navigate, openDm],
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
 *
 * `replace` puts the conversation in place of the page that opened it: New
 * agent does, so Back from a new agent's conversation returns to where New
 * agent was pressed rather than to the finished form.
 */
export const useAgentDmDoorway = () => {
  const navigate = useOpenRoute()
  const startConversation = useStartChannelConversation()
  const open = useCallback((
    agentId: string,
    onError?: (error: Error) => void,
    options?: { replace?: boolean },
  ) => {
    startConversation.mutate({ agentIds: [agentId] }, {
      onError,
      onSuccess: (channel) => { void navigate(`/channels/${channel.id}`, options) },
    })
  }, [navigate, startConversation])
  return { open, isPending: startConversation.isPending }
}

/** Retains the mentions' callable doorway while sharing its pending/error flow. */
export const useNavigateToAgentDm = (): ((agentId: string) => void) => useAgentDmDoorway().open
