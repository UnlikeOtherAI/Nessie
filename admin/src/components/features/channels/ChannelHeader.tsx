import { useTranslation } from 'react-i18next'

import { AgentAvailability } from '../../shared/AgentAvailability'
import type { ExternalAgentIdentity } from '../../../facades/integrations/hooks'
import { isGlobalAgentChannel } from '../../../facades/personal-assistant/channel-kinds'
import type { AgentRecord, CallRecord, ChannelRecord, UserRecord } from '../../../lib/api-client'
import { usePhoneLayout } from '../../../navigation/mobile-shell'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { useTeamSectionAccess } from '../../../providers/useTeamSectionAccess'
import { agentPageHeaderActions } from './agent-page-doorway'
import {
  channelCallHeaderAction,
  resolveChannelRoomTitle,
} from './channel-header-presentation'
import type { ChannelTitleFavorite } from './ChannelFavoriteButton'
import { renameConversationHeaderActions, type ConversationRenameDoorway } from './rename-conversation'
import { moveConversationUpdatesHeaderActions, type ConversationMoveDoorway } from './move-conversation-updates'
import { ConversationMoveStatus } from './ConversationMoveStatus'
import { chatToolHeaderActions, type ChatToolId } from './tool-rail/chat-tools'
import { channelRoomControls } from './channel-room-controls'

interface ChannelHeaderProps {
  activeCall: CallRecord | null | undefined
  activeChannel: ChannelRecord | null
  boundAgents: AgentRecord[]
  callEligible: boolean
  callStarting: boolean
  channelUsers: UserRecord[]
  /**
   * The agents whose tools this room offers (`resolveChatToolAgents`) — the
   * thread's own agent inside a conversation, the subject of a DM, or every
   * agent bound to an ordinary room. They reach the header on a layout with no
   * rail beside the chat to hold them.
   */
  chatToolAgents: readonly AgentRecord[]
  /** The viewer's conversation with themselves carries their own Browser. */
  selfBrowser?: boolean
  hideConversations: boolean
  /**
   * The conversation on screen when it is *not* the room's General thread: its
   * own title becomes the heading and the room drops to the eyebrow, because a
   * header that still said "#design" would name the container rather than the
   * thing being read. Null in a room's General thread, which is the room.
   */
  conversation: { eyebrow: string; title: string } | null
  /**
   * Renaming the conversation whose title this header is showing: the record,
   * who is looking, what pressing Rename does, and — while it is being renamed
   * — the title as a field. Null where there is nothing to rename; the rule
   * that turns it into an action (or into nothing) is `rename-conversation.ts`,
   * never spelt out here.
   */
  conversationRename: ConversationRenameDoorway | null
  /**
   * "Move updates to a new conversation": offered where something reports into
   * this conversation of the person's agent DM, and its notices (under way,
   * failed, refused, what stayed) for as long as they apply; null everywhere
   * else. The rule is `move-conversation-updates.ts`; what a press does is
   * `useConversationMoveDoorway`.
   */
  conversationMove?: ConversationMoveDoorway | null
  /**
   * The one agent this conversation is with (`resolveConversationAgent`), whose
   * page the header opens; null in a room and in a conversation with several.
   */
  conversationAgent: AgentRecord | null
  /** Pending check-backs in the current conversation, behind its Details doorway. */
  hasPendingReminders?: boolean
  externalAgentIdentity: ExternalAgentIdentity | null
  isExternalAgentConversation: boolean
  isPersonalAssistantConversation: boolean
  personalAssistantPresenceCount: number
  joinPending: boolean
  onCallButton: () => void
  /** Opens one of the conversation agent's tools; the caller owns the route. */
  onOpenChatTool: (tool: ChatToolId) => void
  /** The conversation's Details (`/channels/:id/info`). */
  onOpenDetails: () => void
  onJoin: () => void
  /** Details › People (`/channels/:id/info/members`). */
  onOpenMembers: () => void
  /** Opens a route as the person's own navigation; the caller owns it. */
  onOpenRoute: (path: string) => void
  onToggleSearch: () => void
  searchOpen: boolean
  titleFavorite: ChannelTitleFavorite | null
  /** Signed-in viewer identity, used for self-DM detection and live DM title resolution. */
  viewerUser?: Pick<UserRecord, 'displayName' | 'id'> | null
  /** A live voice call is up in this conversation. */
  voiceCallActive: boolean
  /**
   * This agent conversation takes voice calls rather than provider-linked ones.
   * The selected agent and thread determine the target structurally.
   */
  voiceCallSupported: boolean
}

// Conversation controls share the same priority policy as route headers. This
// prevents member, call and search controls from squeezing the channel title on
// a phone or a narrow tablet pane while preserving every action in More.
export const ChannelHeader = ({
  activeCall,
  activeChannel,
  boundAgents,
  callEligible,
  callStarting,
  channelUsers,
  chatToolAgents,
  selfBrowser = false,
  hideConversations,
  conversation,
  conversationAgent,
  conversationRename,
  conversationMove = null,
  hasPendingReminders = false,
  externalAgentIdentity,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  personalAssistantPresenceCount,
  joinPending,
  onCallButton,
  onJoin,
  onOpenChatTool,
  onOpenDetails,
  onOpenMembers,
  onOpenRoute,
  onToggleSearch,
  searchOpen,
  voiceCallActive,
  voiceCallSupported,
  titleFavorite,
  viewerUser = null,
}: ChannelHeaderProps) => {
  const { t } = useTranslation('channels')
  const single = usePhoneLayout()
  const canOpenAgent = useTeamSectionAccess('admin')
  const roomTitle = resolveChannelRoomTitle({
    activeChannel,
    channelUsers,
    conversationAgent,
    externalAgentIdentity,
    isExternalAgentConversation,
    isPersonalAssistantConversation,
    t,
    viewerUser,
  })
  const title = conversation?.title ?? roomTitle
  // The agent whose availability stands beside the title: the thread's own
  // inside a conversation, else the one agent this room offers.
  const titleAgent = chatToolAgents.length === 1 ? chatToolAgents[0] : null
  const { canOpenDetails, shouldJoin } = channelRoomControls({
    activeChannel,
    isPersonalAssistantConversation,
  })
  // One call button for every conversation where calling applies; what it
  // starts is decided by the kind of conversation, not by a second control.
  const callAction = channelCallHeaderAction({
    activeCall,
    activeChannel,
    callEligible,
    callStarting,
    isExternalAgentConversation,
    isPersonalAssistantConversation,
    onCallButton,
    t,
    viewerUserId: viewerUser?.id ?? null,
    voiceCallActive,
    voiceCallSupported,
  })
  const participantCount = channelUsers.length + boundAgents.length + personalAssistantPresenceCount
  const actions: PageHeaderAction[] = [
    ...(titleFavorite ? [{
      compact: true,
      disabled: titleFavorite.isPending,
      icon: 'star',
      id: 'favorite',
      label: titleFavorite.isFavorite ? t('header.removeFavorite') : t('header.addFavorite'),
      onSelect: titleFavorite.onToggle,
      pressed: titleFavorite.isFavorite,
      priority: 90,
      selected: titleFavorite.isFavorite,
    } satisfies PageHeaderAction] : []),
    // Directly under the star, and above the room's own controls: it acts on
    // the thing the title names, which is what this header is showing.
    ...renameConversationHeaderActions(conversationRename, t),
    ...(hasPendingReminders && canOpenDetails ? [{
      compact: true,
      icon: 'notifications',
      id: 'reminders',
      label: t('reminders.title'),
      onSelect: onOpenDetails,
      priority: 80,
    } satisfies PageHeaderAction] : []),
    // A room's Members count opens Details at People; a direct message has no
    // count to show, and its gear below is its one doorway.
    ...(activeChannel?.type !== 'dm' && !isPersonalAssistantConversation ? [{
      icon: 'users',
      id: 'members',
      label: t('header.members', { count: participantCount }),
      onSelect: onOpenMembers,
      priority: 80,
    } satisfies PageHeaderAction] : []),
    ...(shouldJoin ? [{
      disabled: joinPending,
      id: 'join',
      label: t('header.join'),
      onSelect: onJoin,
      primary: true,
      priority: 100,
    } satisfies PageHeaderAction] : []),
    // The agent's tools, on the layout that has no rail beside the chat to
    // stand them in. Listed after Join so that, in the impossible case of both
    // (Join is a public channel, which has no single conversation agent), the
    // iOS bar's one inline slot still goes to Join.
    ...chatToolHeaderActions({
      agents: chatToolAgents,
      hideConversations,
      onOpenTool: onOpenChatTool,
      primary: !shouldJoin,
      selfBrowser,
      single,
      t,
    }),
    // The agent's own page, where a conversation is with one agent: who it is,
    // what it may use and how it is set up are read and changed there.
    ...agentPageHeaderActions({ agent: canOpenAgent ? conversationAgent : null, onOpen: onOpenRoute, t }),
    // Details, for everyone who can open the conversation: somebody who may
    // not change it reads it there, with who can (plan R9).
    ...(canOpenDetails ? [{
      compact: true,
      icon: 'settings',
      id: 'details',
      label: t('header.details'),
      onSelect: onOpenDetails,
      priority: 60,
    } satisfies PageHeaderAction] : []),
    ...(callAction ? [callAction] : []),
    {
      compact: true,
      icon: 'search',
      id: 'search',
      label: t('header.searchMessages'),
      onSelect: onToggleSearch,
      pressed: searchOpen,
      priority: 40,
      selected: searchOpen,
    },
    // Last of all, so it waits in More: a rare change to the conversation itself.
    ...moveConversationUpdatesHeaderActions(conversationMove, t),
  ]

  return (
    <ScreenHeader
      actions={actions}
      eyebrow={
        conversation
          ? conversation.eyebrow
          // The Personal Assistant and a global agent (the Agent Designer,
          // the Dashboard Designer) are both Nessie's own, and their home
          // conversation says so in the one place it is said.
          : isPersonalAssistantConversation || isGlobalAgentChannel(activeChannel)
            ? t('header.systemManaged')
            : isExternalAgentConversation
              ? externalAgentIdentity?.description ?? undefined
              : undefined
      }
      below={conversationRename?.editing?.error ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{conversationRename.editing.error}</p>
      ) : conversationMove && (conversationMove.notice || conversationMove.kept)
        ? <ConversationMoveStatus doorway={conversationMove} /> : undefined}
      title={title}
      titleInput={conversationRename?.editing ?? undefined}
      titleAside={titleAgent ? <AgentAvailability
        agentId={titleAgent.id} canRepair={false} compact
        localBindingId={titleAgent.localInferenceBindingId} provider={titleAgent.provider} repairInCompact
        builtin={activeChannel?.type === 'dm' && !activeChannel.isGroupDm ? titleAgent : undefined}
      /> : undefined}
    />
  )
}
