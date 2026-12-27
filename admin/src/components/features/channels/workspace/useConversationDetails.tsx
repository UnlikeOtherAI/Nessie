import type { useUsers } from '../../../../facades/users/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { channelRoomControls } from '../channel-room-controls'
import { detailsPath } from '../details/details-sections'
import { availableChatTools, type ChatToolId } from '../tool-rail/chat-tools'
import { lazyDoorway, preloadWhenIdle } from '../../../../hooks/lazy-doorway'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../../lib/api-client'
import { getConversationRoute, isConversationDetailsRoute } from '../../../../lib/conversation-navigation'
import { usePhoneLayout } from '../../../../navigation/mobile-shell'
import { RouteLoading } from '../../../shared/RouteLoading'

// The panel and its seven sections load when Details opens, so a conversation
// appears without them. The page keeps what decides whether Details is open
// and where it stands (docs/standards/admin/first-load.md).
const ConversationDetails = lazyDoorway(() =>
  import('../details/ConversationDetails').then((module) => module.ConversationDetails))

// The pushed screen while its code loads: the panel's own frame around the
// shared placeholder, so the slide lands on a loading screen, never a blank.
const detailsLoading = (
  <section className="flex h-full min-h-0 w-full flex-col bg-[color:var(--main)] px-[var(--page-gutter)] py-5">
    <RouteLoading variant="list" />
  </section>
)

type ConversationDetailsInput = {
  onClose: () => void
  activeChannel: ChannelRecord | null
  /** Every agent that may be placed in a channel. */
  agents: AgentRecord[]
  usersQuery: ReturnType<typeof useUsers>
  boundAgents: AgentRecord[]
  channelUsers: UserRecord[]
  chatToolAgents: readonly AgentRecord[]
  currentUserId: string
  isPersonalAssistantConversation: boolean
  onOpenTool: (tool: ChatToolId) => void
  /** The viewer's conversation with themselves: its tools are their own Browser. */
  selfBrowser?: boolean
  threadId: string | null
}

type ConversationDetailsHost = {
  /** The header's gear: Details at General. */
  openDetails: () => void
  /** The header's Members count: Details at People. */
  openMembers: () => void
  /** On `split`, the sheet the page mounts beside the conversation. */
  sheet: ReactNode
  /** On `single`, on a Details route, the screen drawn in place of the conversation. */
  screen: ReactNode
}

/**
 * The Channels page's half of a conversation's Details: the doorways the
 * header calls and where the panel stands on each layout. Details' doorways
 * are its routes, so opening it is a navigation (the conversation's own
 * `?tab=` rides along); closing it is the route's own Back, which only the
 * page can reach — the navigation controller lives in the shell.
 */
export const useConversationDetails = ({
  onClose,
  activeChannel,
  agents,
  usersQuery,
  boundAgents,
  channelUsers,
  chatToolAgents,
  currentUserId,
  isPersonalAssistantConversation,
  onOpenTool,
  selfBrowser = false,
  threadId,
}: ConversationDetailsInput): ConversationDetailsHost => {
  const location = useLocation()
  const navigate = useOpenRoute()
  const phoneLayout = usePhoneLayout()
  const canOpen = channelRoomControls({ activeChannel, isPersonalAssistantConversation }).canOpenDetails
  const route = getConversationRoute(location.pathname)
  const onDetailsRoute = isConversationDetailsRoute(route)
  // The panel's own rule: open on a Details route of the conversation it shows.
  const open = Boolean(activeChannel) && canOpen && onDetailsRoute && route?.channelId === activeChannel?.id

  // Details is the surface a conversation's header opens most, so its code is
  // fetched once the screen is up, and a press finds it there.
  useEffect(() => {
    if (canOpen) preloadWhenIdle(ConversationDetails)
  }, [canOpen])

  // On `split` the sheet is mounted from its first opening and then stays, as
  // it always stood beside the conversation: closing it plays out, and
  // opening it again finds it as it was left.
  const [sheetOpened, setSheetOpened] = useState(false)
  const sheetShown = !phoneLayout && open
  useEffect(() => {
    if (sheetShown) setSheetOpened(true)
  }, [sheetShown])

  const details = activeChannel && canOpen ? (
    <ConversationDetails
      agentTools={availableChatTools(chatToolAgents, activeChannel.type === 'dm', selfBrowser)}
      agents={agents}
      usersQuery={usersQuery}
      boundAgents={boundAgents}
      channel={activeChannel}
      channelUsers={channelUsers}
      currentUserId={currentUserId}
      onClose={onClose}
      onOpenTool={onOpenTool}
      personalAssistantPresences={activeChannel.personalAssistantPresences ?? []}
      threadId={threadId}
    />
  ) : null
  const openAt = (section: 'general' | 'people') => {
    if (!activeChannel) return
    ConversationDetails.preload()
    void navigate(detailsPath(activeChannel.id, section, location.search, route?.threadId))
  }

  return {
    openDetails: () => openAt('general'),
    openMembers: () => openAt('people'),
    screen: phoneLayout && onDetailsRoute && details
      ? <Suspense fallback={open ? detailsLoading : null}>{details}</Suspense>
      : null,
    sheet: !phoneLayout && details && (sheetShown || sheetOpened)
      ? <Suspense fallback={null}>{details}</Suspense>
      : null,
  }
}
