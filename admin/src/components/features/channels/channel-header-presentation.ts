import type { ExternalAgentIdentity } from '../../../facades/integrations/hooks'
import {
  isGlobalAgentChannel,
  isUserDmChannel,
} from '../../../facades/personal-assistant/channel-kinds'
import type { ChannelRecord, UserRecord } from '../../../lib/api-client'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { isSelfConversation } from './tool-rail/chat-tools'

type HeaderTranslate = (key: string) => string

type UserNameSource = Pick<UserRecord, 'displayName' | 'id'>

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

/**
 * Room heading for `ChannelHeader` and `ScreenHeader` (`<h1>` and `<title>`).
 */
export const resolveChannelRoomTitle = ({
  activeChannel,
  channelUsers,
  externalAgentIdentity,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  t,
  viewerUser,
}: {
  activeChannel: ChannelRecord | null
  channelUsers: readonly UserNameSource[]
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
  return activeChannel?.label ?? t('header.channels')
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
  callMeetingUri,
  callStarting,
  isExternalAgentConversation,
  isPersonalAssistantConversation,
  onCallButton,
  t,
  viewerUserId,
  voiceCallActive,
  voiceCallSupported,
}: {
  activeCall: boolean
  activeChannel: Pick<ChannelRecord, 'dmUserId' | 'isGroupDm' | 'systemChannelType' | 'type'> | null
  callEligible: boolean
  callMeetingUri: string | null | undefined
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

  // A voice call is with the conversation's agent, which is only "your
  // assistant" in the Personal Assistant's own conversation.
  const callLabel = voiceCallSupported
    ? voiceCallActive
      ? t('header.callInProgress')
      : t(isPersonalAssistantConversation ? 'header.callAssistant' : 'header.voiceCall')
    : callStarting
      ? t('header.startingCall')
      : callEligible
        ? activeCall
          ? t('incomingCall.join')
          : t('header.startCall')
        : isAgentOnlyConversation({
            activeChannel,
            isExternalAgentConversation,
            isPersonalAssistantConversation,
          })
          ? t('header.humanCallsOnly')
          : t('header.callNeedsMembers')

  if (activeCall && callMeetingUri && !voiceCallSupported) {
    return {
      compact: true,
      href: callMeetingUri,
      icon: 'phone',
      id: 'call',
      kind: 'link',
      label: callLabel,
      priority: 50,
      rel: 'noopener noreferrer',
      selected: true,
      target: '_blank',
    } satisfies PageHeaderAction
  }

  return {
    compact: true,
    disabled: voiceCallSupported
      ? false
      : !callEligible || activeCall || callStarting,
    icon: 'phone',
    id: 'call',
    label: callLabel,
    onSelect: onCallButton,
    priority: 50,
    selected: voiceCallSupported ? voiceCallActive : activeCall,
  } satisfies PageHeaderAction
}
