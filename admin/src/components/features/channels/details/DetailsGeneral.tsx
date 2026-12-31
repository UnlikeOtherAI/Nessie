import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { ChannelRecord } from '../../../../lib/api-client'
import { IdentityTile } from '../../../primitives/IdentityTile'
import { channelRoomControls } from '../channel-room-controls'
import type { ChatTool, ChatToolId } from '../tool-rail/chat-tools'
import { DetailsDoorways } from './DetailsDoorways'
import { shouldPollConversationReminders } from '../../../../facades/threads/reminders'
import { ConversationReminders } from './ConversationReminders'
import { DetailsLeaveChannel } from './DetailsLeaveChannel'
import { DetailsRoomForm } from './DetailsRoomForm'
import { DetailsRoomLifecycle } from './DetailsRoomLifecycle'
import { canLeaveChannel, isRoom } from './details-sections'

const GroupConversationMark = () => (
  <svg aria-hidden="true" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

/** What kind of conversation this is, in words, with who is in it. */
const kindLine = (
  channel: ChannelRecord,
  people: number,
  agents: number,
  t: TFunction<'channels'>,
): string => {
  if (!isRoom(channel)) {
    const kind = channel.isGroupDm || people > 2
      ? t('child.info.groupConversation')
      : t('child.info.directMessage')
    const counts = [kind, t('overhaul.peopleCount', { count: people })]
    if (agents > 0) counts.push(t('overhaul.agentCount', { count: agents }))
    return counts.join(' · ')
  }
  // A shared channel lives in the organisation's hidden container project,
  // whose name is nobody's business; only a real project is named.
  const kind = t(channel.visibility === 'protected' ? 'overhaul.protectedChannel' : 'overhaul.publicChannel')
  const project = channel.scope !== 'standalone' && channel.projectName
    ? t('createChannel.inProject', { name: channel.projectName })
    : null
  const parts = [kind, project, t('overhaul.peopleCount', { count: people })]
  if (agents > 0) parts.push(t('overhaul.agentCount', { count: agents }))
  return parts.filter(Boolean).join(' · ')
}

type DetailsGeneralProps = {
  agentCount: number
  agentTools: readonly ChatTool[]
  channel: ChannelRecord
  currentUserId: string
  label: string
  onOpenFiles: () => void
  onOpenMembers: () => void
  onOpenTool: (tool: ChatToolId) => void
  peopleCount: number
  threadId: string | null
}

/**
 * Details › General. Every conversation opens on what it is and what else it
 * holds (its agent's tools, its files). A room adds its name, topic,
 * description, visibility and announcement settings, then Archive and Delete —
 * the Channel tab of the settings dialog this replaced — and, for somebody in
 * it, Leave channel. A person who may not change the room reads the same
 * fields, disabled, with who can change them (plan R9); the announcement
 * settings have a gate of their own. A direct message has nothing a person
 * here renames, archives or leaves.
 */
export const DetailsGeneral = ({
  agentCount,
  agentTools,
  channel,
  currentUserId,
  label,
  onOpenFiles,
  onOpenMembers,
  onOpenTool,
  peopleCount,
  threadId,
}: DetailsGeneralProps) => {
  const { t } = useTranslation('channels')
  const room = isRoom(channel)
  // The one rule for whether a room can be changed by this reader.
  const canManage = channelRoomControls({
    activeChannel: channel,
    isPersonalAssistantConversation: false,
  }).canManageChannel
  return (
    <div className="grid gap-5">
      <div className="flex items-center gap-3">
        <IdentityTile
          background="var(--accent-soft)"
          color="var(--accent)"
          fallback={{ kind: 'icon', icon: <GroupConversationMark /> }}
          imageUrl={null}
          label={label}
          size={48}
        />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-[color:var(--tx)]">
            {room ? `#${label}` : label}
          </p>
        </div>
      </div>

      <DetailsDoorways onOpenFiles={onOpenFiles} onOpenMembers={onOpenMembers}
        onOpenTool={onOpenTool} threadId={threadId} tools={agentTools}
        memberSummary={kindLine(channel, peopleCount, agentCount, t)} />
      {threadId && shouldPollConversationReminders({ activeChannel: channel, activeThreadId: threadId })
        ? <ConversationReminders threadId={threadId} />
        : null}

      {room ? (
        // Keyed by the room, once for the whole block: another room is a fresh
        // form and a fresh Leave channel, never this one's unsaved edits or its
        // refusal. Two children here must not carry the same key.
        <div className="grid gap-5 border-t border-[color:var(--sep)] pt-5" key={channel.id}>
          {!canManage ? (
            <p className="text-sm text-[color:var(--tx3)]">
              {t('overhaul.channelChangePermission')}
            </p>
          ) : null}
          <DetailsRoomForm
            canConfigureAnnouncements={channel.viewerCanConfigureAnnouncements === true}
            canManage={canManage}
            channel={channel}
          />
          <DetailsRoomLifecycle canManage={canManage} channel={channel} />
          {canLeaveChannel(channel)
            ? <DetailsLeaveChannel channel={channel} currentUserId={currentUserId} />
            : null}
        </div>
      ) : null}
    </div>
  )
}
