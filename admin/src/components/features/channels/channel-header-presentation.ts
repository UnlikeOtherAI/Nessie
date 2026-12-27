import type { TFunction } from 'i18next'
import type { ExternalAgentIdentity } from '../../../facades/integrations/hooks'
import {
  isGlobalAgentChannel,
  isUserDmChannel,
} from '../../../facades/personal-assistant/channel-kinds'
import type { AgentRecord, CallRecord, ChannelRecord, UserRecord } from '../../../lib/api-client'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { isSelfConversation } from './tool-rail/chat-tools'

type HeaderTranslate = (key: string) => string

type UserNameSource = Pick<UserRecord, 'displayName' | 'id'>
type AgentNameSource = Pick<AgentRecord, 'name'>

/**
 * Live display name for a 1:1 or self DM channel, derived from the loaded
 * directory and viewer session. Keeps the header, document title, and composer
 * aligned with live UOA identity even if a cached channel record still carries
 * the generic `"Direct Message"` placeholder.
 */
export const resolveUserDmLabel = (
  channel: Pick<ChannelRecord, 'dmUserId' | 'label' | 'systemChannelType' | 'type'> | null | undefined,
  users: readonly UserNameSource[],
  viewer?: UserNameSource | null,
): string | null => {
  if (!channel || !isUserDmChannel(channel) || !channel.dmUserId) return null
  const matched = users.find((user) => user.id === channel.dmUserId)
  const liveName = matched?.displayName?.trim()
    || (viewer && viewer.id === channel.dmUserId ? viewer.displayName?.trim() : null)
  return liveName || null
}

// A group can also have just one bound agent. Its name never stands for the group.
const directAgentName = (
  channel: ChannelRecord | null,
  agent?: AgentNameSource | null,
): string | null => {
  if (channel?.type !== 'dm' || channel.isGroupDm || channel.dmUserId || channel.systemChannelType
    || channel.dashboardId || channel.viewerIsMember === false) return null
  return agent?.name.trim() || null
}

/** A room rename writes a slug. An automatically named DM still carries its creation-time label. */
export const channelRoomLabel = (channel: ChannelRecord, agent?: AgentNameSource | null): string =>
  channel.slug ? channel.label : directAgentName(channel, agent) ?? channel.label

export const channelComposerPlaceholder = ({
  channel, conversationAgent, threadAgent, personalAssistant, users, viewer, t,
}: {
  channel: ChannelRecord | null
  conversationAgent: AgentNameSource | null
  threadAgent: AgentNameSource | null
  personalAssistant: boolean
  users: readonly UserNameSource[]
  viewer?: UserNameSource | null
  t: TFunction<'channels'>
}): string => {
  if (threadAgent) return t('channels.messageRecipient', { recipient: threadAgent.name })
  if (personalAssistant) return t('channels.messagePersonalAssistant')
  if (channel?.type !== 'dm') {
    return t('channels.messageRoom', { channel: channel?.label ?? t('channels.channelFallback') })
  }
  const recipient = resolveUserDmLabel(channel, users, viewer) ?? directAgentName(channel, conversationAgent)
  return t('channels.messageRecipient', { recipient: recipient ?? channel.label })
}

/**
 * Room heading for `ChannelHeader` and `ScreenHeader` (`<h1>` and `<title>`).
 */
export const resolveChannelRoomTitle = ({
  activeChannel,
  channelUsers,
  conversationAgent,
  externalAgentIdentity,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  t,
  viewerUser,
}: {
  activeChannel: ChannelRecord | null
  channelUsers: readonly UserNameSource[]
  conversationAgent?: AgentNameSource | null
  externalAgentIdentity: ExternalAgentIdentity | null
  isExternalAgentConversation: boolean
  isPersonalAssistantConversation: boolean
  t: HeaderTranslate
  viewerUser?: UserNameSource | null
}): string => {
  if (isPersonalAssistantConversation) return t('header.personalAssistant')
  if (isExternalAgentConversation) {
    return externalAgentIdentity?.name ?? activeChannel?.label ?? t('header.channels')
  }
  const liveDmLabel = resolveUserDmLabel(activeChannel, channelUsers, viewerUser)
  if (liveDmLabel) return liveDmLabel
  return activeChannel ? channelRoomLabel(activeChannel, conversationAgent) : t('header.channels')
}

const isAgentOnlyConversation = ({
  activeChannel,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
}: {
  activeChannel: Pick<ChannelRecord, 'dmUserId' | 'isGroupDm' | 'systemChannelType' | 'type'> | null
  isExternalAgentConversation: boolean
  isPersonalAssistantConversation: boolean
}): boolean =>
  isPersonalAssistantConversation
  || isExternalAgentConversation
  || isGlobalAgentChannel(activeChannel)
  || Boolean(activeChannel?.type === 'dm' && !activeChannel.isGroupDm && !activeChannel.dmUserId)

/**
 * The header's single call action, or `null` when calling makes no sense in
 * this conversation (a person's self-DM).
 */
export const channelCallHeaderAction = ({
  activeCall,
  activeChannel,
  callEligible,
  callStarting,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  onCallButton,
  t,
  viewerUserId,
  voiceCallActive,
  voiceCallSupported,
}: {
  activeCall: CallRecord | null | undefined
  activeChannel: Pick<ChannelRecord, 'dmUserId' | 'isGroupDm' | 'systemChannelType' | 'type'> | null
  callEligible: boolean
  callStarting: boolean
  isExternalAgentConversation: boolean
  isPersonalAssistantConversation: boolean
  onCallButton: () => void
  t: HeaderTranslate
  viewerUserId?: string | null
  voiceCallActive: boolean
  voiceCallSupported: boolean
}): PageHeaderAction | null => {
  // You cannot start a call with yourself, and a self-DM has no agent to call.
  if (isSelfConversation(activeChannel, viewerUserId ?? null)) {
    return null
  }

  // A meeting link alone gives the caller no way to return to Cancel or End
  // after closing the dialog. The banner always keeps the direct Join link.
  if (activeCall && !voiceCallSupported) {
    const base = {
      compact: true, icon: 'phone', id: 'call', label: t('incomingCall.join'), priority: 50, selected: true,
    } as const
    const caller = activeCall.startedById === viewerUserId
    const accepted = activeCall.status === 'active' && activeCall.invites.some(
      invite => invite.userId === viewerUserId && invite.state === 'accepted',
    )
    if (caller || accepted) return { ...base, onSelect: onCallButton }
    if (!activeCall.meetingUri) return { ...base, disabled: true, onSelect: onCallButton }
    return { ...base, kind: 'link', href: activeCall.meetingUri, rel: 'noopener noreferrer', target: '_blank' }
  }

  // A voice call is with the conversation's agent, which is only "your
  // assistant" in the Personal Assistant's own conversation.
  const callLabel = voiceCallSupported
    ? voiceCallActive
      ? t('header.callInProgress')
      : t(isPersonalAssistantConversation ? 'header.callAssistant' : 'header.voiceCall')
    : callStarting
      ? t('header.startingCall')
      : callEligible
        ? t('header.startCall')
        : isAgentOnlyConversation({
            activeChannel,
            isExternalAgentConversation,
            isPersonalAssistantConversation,
          })
          ? t('header.humanCallsOnly')
          : t('header.callNeedsMembers')

  return {
    compact: true,
    disabled: !voiceCallSupported && (!callEligible || callStarting),
    icon: 'phone',
    id: 'call',
    label: callLabel,
    onSelect: onCallButton,
    priority: 50,
    selected: voiceCallSupported && voiceCallActive,
  } satisfies PageHeaderAction
}
