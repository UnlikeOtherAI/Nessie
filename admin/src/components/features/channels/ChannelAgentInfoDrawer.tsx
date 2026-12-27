import { useCallback, useMemo, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
  ThreadMessageRecord,
} from '../../../lib/api-client'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'
import { Sheet } from '../../overlays/Sheet'
import { Button } from '../../primitives/Button'
import type { AgentMention, MentionEntity } from '../../shared/MentionInput'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { AgentAvailability } from '../../shared/AgentAvailability'
import { AgentModelChip } from '../model-tiers/AgentModelChip'
import { ChannelComposer } from './ChannelComposer'
import {
  ChannelMessageFeed,
  type MessageHistoryStatus,
} from './ChannelMessageFeed'
import { buildFeedItems } from './channel-feed'
import { type ChannelAgentParticipant } from './channel-participants'
import {
  useStickToBottom,
  type OlderContentLoader,
} from '../../../hooks/useStickToBottom'
import { agentPanelDraftKey } from './composer-draft'
import {
  channelLabel,
  composerCoreProps,
  ComposerOversizePasteDialog,
  ConversationScrollPane,
  feedActionProps,
  InfoDrawerFrame,
} from './ConversationPane'
import { useChannelComposer } from './useChannelComposer'
import { useChannelMessageActions } from './useChannelMessageActions'
import type { AvatarSources } from '../../shared/UserAvatar'
import { useResearchComposerButton } from '../deep-water/useResearchComposerButton'

type ChannelAgentInfoDrawerProps = {
  canPostToThread: boolean
  activeChannel: ChannelRecord | null
  activeThreadId: string | null
  agent: ChannelAgentParticipant | null
  agents: AgentRecord[]
  meAvatar: AvatarSources
  meDisplayName: string
  meUserId: string
  mentionEntities: MentionEntity[]
  onClose: () => void
  onOpenActivity?: (agentId: string) => void
  pendingMessages: PendingStreamMessage[]
  renderContent: (text: string) => ReactNode
  threadMessages: ThreadMessageRecord[]
  threadMessageHistory: MessageHistoryStatus
  threadMessageLoader: OlderContentLoader
  token: string | null
}

const mentionBoundaryAfter = /[\s.,!?;:()[\]{}\u00A0]/

const includesAgentMention = (text: string, agentName: string): boolean => {
  const marker = `@${agentName}`.toLowerCase()
  const lowerText = text.toLowerCase()
  let index = lowerText.indexOf(marker)
  while (index !== -1) {
    const next = text[index + marker.length]
    if (next === undefined || mentionBoundaryAfter.test(next)) return true
    index = lowerText.indexOf(marker, index + marker.length)
  }
  return false
}

const mentionsAgent = (message: ThreadMessageRecord, agent: AgentRecord): boolean => {
  const mentions =
    message.metadata && typeof message.metadata === 'object' && !Array.isArray(message.metadata) && 'mentions' in message.metadata
      ? message.metadata.mentions
      : null
  const agentIds =
    mentions && typeof mentions === 'object' && !Array.isArray(mentions) && 'agentIds' in mentions && Array.isArray(mentions.agentIds)
      ? mentions.agentIds
      : []
  return agentIds.includes(agent.id) || includesAgentMention(message.content, agent.name)
}

const buildAddressedMessage = (rawText: string, agent: AgentRecord): string => {
  const text = rawText.trim()
  return !text || includesAgentMention(text, agent.name) ? text : `@${agent.name} ${text}`
}

const isPersonalAssistantPresence = (
  participant: ChannelAgentParticipant,
): participant is PersonalAssistantPresenceParticipant =>
  'isPersonalAssistant' in participant

export const ChannelAgentInfoDrawer = (props: ChannelAgentInfoDrawerProps) => {
  const { activeChannel, activeThreadId, agent } = props
  if (!agent || !activeChannel) return null
  const recipient = isPersonalAssistantPresence(agent) ? agent.agentId : agent.id
  return <AgentInfoContent key={`${activeThreadId}:${recipient}`} {...props} />
}

const AgentInfoContent = ({
  canPostToThread,
  activeChannel,
  activeThreadId,
  agent,
  agents,
  meAvatar,
  meDisplayName,
  meUserId,
  mentionEntities,
  onClose,
  onOpenActivity,
  pendingMessages,
  renderContent,
  threadMessages,
  threadMessageHistory,
  threadMessageLoader,
  token,
}: ChannelAgentInfoDrawerProps) => {
  const { t, i18n } = useTranslation('channels')
  const selectedAgentRecord = agent && !isPersonalAssistantPresence(agent) ? agent : null
  const canPost = canPostToThread && selectedAgentRecord !== null && Boolean(activeThreadId)
  const composer = useChannelComposer({
    activeChannel: canPost ? activeChannel : null,
    addressedAgentId: selectedAgentRecord?.id,
    activeThreadId: canPost ? activeThreadId ?? undefined : undefined,
    currentUserId: meUserId,
    draftKey: agentPanelDraftKey(activeThreadId, selectedAgentRecord?.id),
    loadedMessages: threadMessages,
  })
  const { message, mentionRef, sendText } = composer

  const agentMap = useMemo(() => new Map(agents.map((entry) => [entry.id, entry])), [agents])
  const messageActions = useChannelMessageActions(
    canPost ? activeThreadId ?? undefined : undefined,
    selectedAgentRecord?.id,
  )
  const agentMessages = useMemo(
    () =>
      selectedAgentRecord
        ? threadMessages.filter(
            (entry) =>
              entry.agentId === selectedAgentRecord.id ||
              (entry.role === 'user' && mentionsAgent(entry, selectedAgentRecord)),
          )
        : [],
    [selectedAgentRecord, threadMessages],
  )
  const agentPendingMessages = useMemo(
    () => (selectedAgentRecord ? pendingMessages.filter((entry) => entry.agentId === selectedAgentRecord.id) : []),
    [selectedAgentRecord, pendingMessages],
  )
  const feedItems = useMemo(() => buildFeedItems(agentMessages, i18n.language), [agentMessages, i18n.language])

  const sendAddressedText = useCallback(
    async (rawText: string, mentions: AgentMention[]) => {
      if (!canPost || !selectedAgentRecord) return
      await sendText(buildAddressedMessage(rawText, selectedAgentRecord), mentions)
    },
    [canPost, selectedAgentRecord, sendText],
  )

  const sendAddressedForm = useCallback(
    async (event?: FormEvent<HTMLFormElement>) => {
      event?.preventDefault()
      if (!canPost) return
      const text = mentionRef.current?.getText() ?? message
      await sendAddressedText(text, mentionRef.current?.getAgentMentions() ?? [])
    },
    [canPost, mentionRef, message, sendAddressedText],
  )

  const drawerScroll = useStickToBottom(agent?.id, true, threadMessageLoader)
  const researchButton = useResearchComposerButton(message, {
    origin: activeChannel && activeThreadId
      ? { channelId: activeChannel.id, kind: 'thread', threadId: activeThreadId }
      : null,
  })

  if (!agent || !activeChannel) return null

  if (isPersonalAssistantPresence(agent)) {
    const assistantAvatar = {
      avatarAttachmentId: agent.avatarAttachmentId,
      id: agent.agentId,
      name: agent.displayName,
      role: t('members.personalAssistant'),
    }
    return (
      <Sheet
        onClose={onClose}
        open
        side="right"
        size="md"
        title={t('agentInfo.participantTitle', { name: agent.displayName })}
      >
        <InfoDrawerFrame
          closeLabel={t('agentInfo.close')}
          headerContent={(
            <div className="flex min-w-0 items-center gap-3">
              <AgentAvatar agent={assistantAvatar} size="lg" token={token} />
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold text-[var(--tx)]">{agent.displayName}</h2>
                <div className="text-xs text-[color:var(--tx3)]">{t('members.personalAssistant')}</div>
              </div>
            </div>
          )}
          onClose={onClose}
        >
          <div className="p-5 text-sm leading-6 text-[color:var(--tx2)]">
            {t('agentInfo.assistantPrivate')}
          </div>
        </InfoDrawerFrame>
      </Sheet>
    )
  }

  const isPrivateDm = activeChannel?.type === 'dm' && activeChannel.dmUserId === meUserId && !activeChannel.isGroupDm

  return (
    <>
      <Sheet onClose={onClose} open side="right" size="md" title={t('agentInfo.infoTitle', { name: agent.name })}>
        <InfoDrawerFrame
          closeLabel={t('agentInfo.close')}
          headerContent={(
            <div className="flex min-w-0 items-center gap-3">
              <AgentAvatar agent={agent} size="lg" token={token} />
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold text-[var(--tx)]">{agent.name}</h2>
                <div className="truncate text-xs text-[color:var(--tx3)]">{agent.role}</div>
                <div className="mt-1">
                  <AgentAvailability
                    agentId={agent.id}
                    canRepair={agent.ownerUserId === meUserId && agent.systemManaged !== true}
                    localBindingId={agent.localInferenceBindingId}
                    provider={agent.provider}
                    builtin={isPrivateDm ? agent : undefined}
                  />
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  <span className="rounded bg-[var(--overlay-weak)] px-1.5 py-0.5 uppercase tracking-[0.16em] text-[color:var(--tx3)]">
                    {agent.status}
                  </span>
                  <AgentModelChip
                    agentId={agent.id}
                    model={agent.model}
                    modelTier={agent.modelTier}
                    privateConversation={isPrivateDm}
                    provider={agent.provider}
                    systemManaged={agent.systemManaged}
                    thinking={agent.thinking}
                  />
                </div>
              </div>
            </div>
          )}
          headerExtra={(
            <>
              {agent.systemPrompt ? (
                <p className="mt-4 line-clamp-3 text-xs leading-5 text-[color:var(--tx2)]">
                  {agent.systemPrompt}
                </p>
              ) : null}
              {onOpenActivity ? (
                <Button
                  className="mt-4 h-8"
                  compact
                  onClick={() => onOpenActivity(agent.id)}
                  variant="secondary"
                >
                  {t('agentInfo.openActivity')}
                </Button>
              ) : null}
            </>
          )}
          onClose={onClose}
        >
          <ConversationScrollPane scroll={drawerScroll} testId="agent-info-drawer-messages">
            <ChannelMessageFeed
              {...feedActionProps(messageActions)}
              readOnly={!canPost}
              agentById={agentMap}
              agentMap={agentMap}
              channelId={activeChannel.id}
              feedItems={feedItems}
              historyStatus={{ ...threadMessageHistory, retryOlder: drawerScroll.loadOlder }}
              isPersonalAssistantConversation={false}
              meAvatar={meAvatar}
              meDisplayName={meDisplayName}
              meUserId={meUserId}
              optimisticMessages={composer.optimisticMessages}
              pendingMessages={agentPendingMessages}
              renderContent={renderContent}
              scopeKey={agent.id}
              threadId={activeThreadId ?? undefined}
              token={token}
            />
          </ConversationScrollPane>

          {canPost ? <ChannelComposer
            {...composerCoreProps(composer)}
            mentionEntities={mentionEntities}
            onConfirmSecretCapture={composer.confirmSecretCapture}
            onDismissSecretCapture={composer.dismissSecretCapture}
            onSubmitForm={(event) => {
              drawerScroll.pinToBottom()
              void sendAddressedForm(event)
            }}
            onSubmitText={(text, mentions) => {
              drawerScroll.pinToBottom()
              void sendAddressedText(text, mentions)
            }}
            placeholder={t('channels.messageAgentInChannel', {
              agent: agent.name,
              channel: channelLabel(activeChannel),
            })}
            researchButton={researchButton}
            secretCapture={composer.secretCapture}
          /> : null}
        </InfoDrawerFrame>
      </Sheet>

      {messageActions.deleteConfirm}
      {canPost ? <ComposerOversizePasteDialog composer={composer} /> : null}
    </>
  )
}
