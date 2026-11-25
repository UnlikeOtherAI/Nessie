import { useMemo } from 'react'
import { chatMessageEntryPath } from '../../../lib/chat-message-link'
import { channelConversationPath } from '../../../lib/channel-route'
import { FAMILY_CHAT_ROOT } from '../../../navigation/family-paths'
import { currentAppFolder, sharedBrowserOrigin } from '../../../lib/team-path'
import type { ChannelRecord } from '../../../lib/api-client'
import { useMarkThreadRead } from '../../../facades/threads/hooks'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { useConversationRouteBase } from './conversation-route-base'

export type MenuMessage = { threadId: string; id: string; rootMessageId?: string | null }

export const useFeedMessageMenu = (channelId: string | null, channel?: ChannelRecord | null, threadId?: string) => {
  const me = useOptionalAuthSession()?.me
  const team = me?.auth.providerType === 'uoa' ? me.uoaTeams?.find((entry) => entry.active) : me?.context
  const organizationId = team?.organizationId
  const teamId = team?.teamId
  const routeBase = useConversationRouteBase()
  const { mutateAsync } = useMarkThreadRead(threadId)
  return useMemo(() => {
    if (!channelId || !teamId || !organizationId) return undefined
    return {
      linkFor: (message: MenuMessage) => {
        const owner = channel?.dashboardId || channel?.scope === 'clients'
          ? channelConversationPath(channel) : `${routeBase}/${channelId}`
        const thread = channel?.dashboardId || (routeBase === FAMILY_CHAT_ROOT && !message.rootMessageId)
          ? owner : `${owner}/threads/${message.threadId}`
        const pane = message.rootMessageId ? `${thread}/replies/${message.rootMessageId}` : thread
        const entry = chatMessageEntryPath({ organizationId, teamId, route: `${pane}?message=${message.id}` })
        return new URL(currentAppFolder() + entry, sharedBrowserOrigin() ?? window.location.origin).href
      },
      canMarkUnread: channel?.viewerIsMember !== false,
      markUnread: (message: MenuMessage) => mutateAsync({ threadId: message.threadId,
        rootMessageId: message.rootMessageId ?? message.id, lastReadMessageId: message.id, unread: true }),
    }
  }, [channel, channelId, mutateAsync, organizationId, routeBase, teamId])
}
