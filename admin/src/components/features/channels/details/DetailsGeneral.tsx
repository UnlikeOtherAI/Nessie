import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { ChannelRecord } from '../../../../lib/api-client'
import { channelDisplayTitle } from '../../../../lib/channel-display-title'
import { IdentityTile } from '../../../primitives/IdentityTile'
import { channelRoomControls } from '../channel-room-controls'
import type { ChatTool, ChatToolId } from '../tool-rail/chat-tools'
import { DetailsDoorways } from './DetailsDoorways'
import { ConversationReminders } from './ConversationReminders'
import { DetailsRoomForm } from './DetailsRoomForm'
import { DetailsRoomLifecycle } from './DetailsRoomLifecycle'
import { isRoom } from './details-sections'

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
    return `${kind} · ${t('overhaul.peopleCount', { count: people })}`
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
  onOpenFiles: () => void
  onOpenTool: (tool: ChatToolId) => void
  peopleCount: number
  threadId: string | null
}

/**
 * Details › General. Every conversation opens on what it is and what else it
 * holds (its agent's tools, its files). A room adds its name, topic,
 * description, visibility and announcement settings, then Archive and Delete —
 * the Channel tab of the settings dialog this replaced. A person who may not
 * change the room reads the same fields, disabled, with who can change them
 * (plan R9); the announcement settings have a gate of their own. A direct
 * message has nothing a person here renames or archives.
 */
export const DetailsGeneral = ({
  agentCount,
  agentTools,
  channel,
  onOpenFiles,
  onOpenTool,
  peopleCount,
  threadId,
}: DetailsGeneralProps) => {
  const { t } = useTranslation('channels')
  const displayTitle = channelDisplayTitle(channel, {
    directMessage: t('child.info.directMessage'),
    groupConversation: t('child.info.groupConversation'),
  })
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
          label={displayTitle}
          size={48}
        />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-[color:var(--tx)]">
            {room ? `#${channel.label}` : displayTitle}
          </p>
          <p className="text-xs text-[color:var(--tx3)]">{kindLine(channel, peopleCount, agentCount, t)}</p>
        </div>
      </div>

      <DetailsDoorways onOpenFiles={onOpenFiles} onOpenTool={onOpenTool} threadId={threadId} tools={agentTools} />
      {threadId && !channel.systemChannelType ? <ConversationReminders threadId={threadId} /> : null}

      {room ? (
        <div className="grid gap-5 border-t border-[color:var(--sep)] pt-5">
          {!canManage ? (
            <p className="text-sm text-[color:var(--tx3)]">
              {t('overhaul.channelChangePermission')}
            </p>
          ) : null}
          {/* Keyed by the room: another room is a fresh form, never this one's
              unsaved edits. */}
          <DetailsRoomForm
            canConfigureAnnouncements={channel.viewerCanConfigureAnnouncements === true}
            canManage={canManage}
            channel={channel}
            key={channel.id}
          />
          <DetailsRoomLifecycle canManage={canManage} channel={channel} />
        </div>
      ) : null}
    </div>
  )
}
