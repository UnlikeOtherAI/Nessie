import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useEffect, type ReactNode } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import type { ChannelRecord } from '../../../../lib/api-client'
import { readChannelComposeReturnTo } from '../../../../lib/channel-compose-navigation'
import { channelConversationPath, parseChannelIdFromPath } from '../../../../lib/channel-route'
import { usePhoneLayout } from '../../../../navigation/mobile-shell'
import { useRedirect } from '../../../../navigation/redirect'
import { useChannelById } from '../../../../facades/channels/hooks'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'

export type ChannelWorkspaceScope = {
  channel: ChannelRecord
  threadId: string
  agentId?: string
  wireframeContext?: import('@nessie/schemas').WireframeAuthoringContext
  /** An owning activity surface intentionally has no generic agent conversation record. */
  activityOnly?: boolean
  /**
   * Owning read-only surfaces must not invite a person to send a first
   * message. A surface that does invite one passes a function and is handed
   * the way to send it (a family helper's "things to ask").
   */
  emptyState?: ReactNode | ((send: (text: string) => void) => ReactNode)
  /**
   * The conversation's messages and composer, attachments included, without
   * the room's tabs: a surface that draws its own header and places around it
   * (the family chat, `admin/src/family/chat`).
   */
  messagesOnly?: boolean
  /** The composer's words when the surface names the conversation itself. */
  placeholder?: string
  header: (actions: PageHeaderAction[]) => ReactNode
}

/** Ordinary channel routes and editor-owned conversations share the same workspace. */
export const useChannelWorkspaceScope = (channels: ChannelRecord[], scope?: ChannelWorkspaceScope) => {
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const phoneLayout = usePhoneLayout()
  const params = useParams()
  const channelId = scope?.channel.id ?? params.channelId
  const threadId = scope?.threadId ?? params.threadId
  const isComposeRoute = location.pathname === '/channels/new'
  const backgroundChannelId = isComposeRoute
    ? parseChannelIdFromPath(readChannelComposeReturnTo(location.state)) : channelId
  const listedChannel = backgroundChannelId
    ? channels.find((channel) => channel.id === backgroundChannelId) : channels[0]
  const direct = useChannelById(!scope && backgroundChannelId && !listedChannel ? backgroundChannelId : undefined)
  const lockedChannel = !scope && !listedChannel && direct.data && 'access' in direct.data ? direct.data : null
  const activeChannel = scope?.channel ?? listedChannel ?? (direct.data && !('access' in direct.data) ? direct.data : null)
  const integratedPath = !scope && activeChannel?.dashboardId ? channelConversationPath(activeChannel) : null
  const suffix = params.rootMessageId ? `/replies/${params.rootMessageId}` : params.toolId ? `/tools/${params.toolId}` : ''
  useEffect(() => {
    if (integratedPath) redirect(`${integratedPath}${suffix}${location.search}`, { state: location.state })
  }, [integratedPath, suffix, location.search, location.state, redirect])
  return {
    activeChannel, lockedChannel, direct, channelId, dashboardId: scope ? undefined : params.dashboardId,
    isComposeRoute, location, navigate, phoneLayout, redirect, searchParams, threadId, toolId: params.toolId,
  }
}
