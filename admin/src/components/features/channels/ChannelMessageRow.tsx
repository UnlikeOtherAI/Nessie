import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type MouseEvent,
  type PointerEvent, type ReactNode, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AgentRecord, ChannelRecord, PersonalAssistantPresenceParticipant, ThreadMessageRecord,
} from '../../../lib/api-client'
import type { AttachmentRecord } from '../../../lib/uploads'
import { readWatchStatusSummary } from '../../../facades/channels/watch-status'
import { useReducedMotion } from '../../../navigation/reduced-motion'
import { useAgentIdentityLookup } from '../../../providers/AgentIdentityProvider'
import type { PresenceView } from '../../../providers/PresenceProvider'
import type { AgentAvatarSource } from '../../shared/AgentAvatar'
import type { AvatarSources } from '../../shared/UserAvatar'
import { Pill } from '../../primitives/Pill'
import { UserStatusEmoji } from '../../primitives/UserStatusEmoji'
import { ChannelMessageBody } from './ChannelMessageBody'
import { MessageAuthorAvatar } from './MessageAuthorAvatar'
import { canDeleteTicketWorkCard, messageDeleteConsequence, type MessageDeleteConsequence } from './message-delete'
import type { ResolveReactorName } from './ReactionPills'
import type { DisclosureDuration } from './RestrictedMessageCard'
import { formatClock, getDisplayName, transcriptTime } from './channel-feed'
import { personalAssistantDisplayName } from './personal-assistant-presence'
import { type ChannelAgentParticipant, type MessageUserIdentity } from './channel-participants'
import { postedRunOf, type PostedRun } from './posted-run'
import type { ThreadParticipant } from './thread-panel/thread-replies'
import { preloadThoughtProcessDialog } from './useThoughtProcessDialog'
import {
  isAgentCardResponseMessage,
  isResearchRunRefMessage,
  readChannelWebhookMessageMetadata,
} from '@nessie/schemas'

const SpeechBubbleIcon = () => (
  <svg fill="none" height="13" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="13">
    <path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5Z" />
  </svg>
)

export const StatusBadge = ({ presence }: { presence: PresenceView | null }) => {
  const emoji = presence?.statusEmoji ?? null
  const label = presence?.statusLabel ?? null
  if (emoji) return <UserStatusEmoji statusEmoji={emoji} statusLabel={label} />
  return <span className="admin-status-badge"><span className="admin-status-badge-icon"><SpeechBubbleIcon /></span></span>
}

interface ChannelMessageRowProps {
  /** A historical reader can inspect this message without acting on its resources. */
  projectedReceipt?: boolean
  readOnly?: boolean
  authorIdentities?: ReadonlyMap<string, AgentAvatarSource>
  /** The room the message is in: a ticket work card is deletable only in the person's own agent DM. */
  channel?: Pick<ChannelRecord, 'type' | 'isGroupDm'> | null
  /** The author is a guest from outside the team, and their line says so. */
  authorIsGuest?: boolean
  message: ThreadMessageRecord
  /** Long text folds behind "Show all". */
  folded?: boolean
  /** The viewer's own message while a working agent will read it: when it will (`steering-reach.ts`). */
  steeringNote?: string
  channelAdminOnlyPosting?: boolean
  agentMap: Map<string, AgentRecord>
  meDisplayName: string
  meUserId: string
  viewerCanConfigureAnnouncements?: boolean
  meAvatar: AvatarSources
  token: string | null
  assistantFallbackName: string
  personalAssistantPresence: PersonalAssistantPresenceParticipant | null
  isDedicatedAgentConversation: boolean
  isExternalAgentConversation: boolean
  renderContent: (text: string) => ReactNode
  editingMessageId: string | null
  editingContent: string
  updatePending: boolean
  onStartEdit: (messageId: string, content: string) => void
  shareRestrictedMessage?: (messageId: string, input: {
    expectedContent: string
    kind: 'message' | 'scope'
    duration: DisclosureDuration
  }) => Promise<void>
  onChangeEditingContent: (value: string) => void
  onSubmitEdit: (messageId: string) => void
  onCancelEdit: () => void
  onAddReaction: (messageId: string, emoji: string) => void
  onConfirmDelete: (messageId: string, consequence?: MessageDeleteConsequence) => void
  onOpenThread?: (rootMessageId: string) => void
  onOpenAttachment?: (attachment: AttachmentRecord) => void
  /** The thought process of the run that posted a message, where the feed owns that dialog. */
  onOpenThoughtProcess?: (run: PostedRun) => void
  onSelectAgent?: (agent: ChannelAgentParticipant) => void
  onSelectUser?: (user: MessageUserIdentity) => void
  resolveReactorName: ResolveReactorName
  resolveThreadParticipant?: (participantId: string) => ThreadParticipant | null
  getPresence: (userId: string | null | undefined) => PresenceView | null
  activeActionMessageId: string | null
  setActiveActionMessageId: Dispatch<SetStateAction<string | null>>
}

// One feed row owns focus and author identity. Cards, attachments and reply
// actions are message payload, so they live in ChannelMessageBody.
export const ChannelMessageRow = ({
  projectedReceipt = false,
  readOnly = false,
  authorIdentities,
  channel,
  authorIsGuest = false,
  message, folded, steeringNote, agentMap, meDisplayName, meUserId, meAvatar, token,
  channelAdminOnlyPosting,
  viewerCanConfigureAnnouncements,
  assistantFallbackName, personalAssistantPresence, isDedicatedAgentConversation,
  isExternalAgentConversation, renderContent, editingMessageId, editingContent,
  updatePending, onStartEdit, shareRestrictedMessage, onChangeEditingContent,
  onSubmitEdit, onCancelEdit, onAddReaction, onConfirmDelete, onOpenThread,
  onOpenAttachment, onOpenThoughtProcess, onSelectAgent, onSelectUser, resolveReactorName,
  resolveThreadParticipant, getPresence, activeActionMessageId,
  setActiveActionMessageId,
}: ChannelMessageRowProps) => {
  const { t } = useTranslation('channels')
  const reducedMotion = useReducedMotion()
  const touchPress = useRef(false)
  const touchActionsOpen = activeActionMessageId === message.id
  const [actionsFading, setActionsFading] = useState(false)
  const [actionInteraction, setActionInteraction] = useState(0)

  useEffect(() => {
    if (!touchActionsOpen) return
    let fadeTimer: number | undefined
    const idleTimer = window.setTimeout(() => {
      setActionsFading(true)
      const fadeDuration = reducedMotion ? 0 : 200
      fadeTimer = window.setTimeout(() => {
        setActiveActionMessageId((current) => current === message.id ? null : current)
      }, fadeDuration)
    }, 5000)
    return () => {
      window.clearTimeout(idleTimer)
      window.clearTimeout(fadeTimer)
    }
  }, [actionInteraction, message.id, reducedMotion, setActiveActionMessageId, touchActionsOpen])

  // Capture presses before the toolbar stops row events, including clicks
  // from the emoji picker's portal and keyboard activation.
  const recordActionInteraction = (event: MouseEvent<HTMLElement> | PointerEvent<HTMLElement>) => {
    if (!touchActionsOpen || !(event.target as Element).closest('button')) return
    setActionsFading(false)
    setActionInteraction((current) => current + 1)
  }

  const watchStatus = readWatchStatusSummary(message.metadata)
  // A tool posting through one of the room's webhooks: named, and badged so a
  // webhook called after a person never reads as that person.
  const webhookSender = !message.userId && !message.agentId
    ? readChannelWebhookMessageMetadata(message.metadata) : null
  const lookupAgentIdentity = useAgentIdentityLookup()
  const authoringAgent = message.role === 'assistant'
    ? authorIdentities?.get(message.agentId ?? '')
      ?? agentMap.get(message.agentId ?? '') ?? lookupAgentIdentity(message.agentId)
    : null
  const assistantPresenceName = personalAssistantPresence
    ? personalAssistantDisplayName(personalAssistantPresence, meUserId, t('child.personalAssistantName'))
    : undefined
  const displayName = getDisplayName(
    message,
    meDisplayName,
    authoringAgent,
    assistantFallbackName,
    assistantPresenceName,
  )
  // The run's thought process stays reachable from what it posted once the
  // run has ended: the person's rows in it say who directed the agent.
  const postedRun = onOpenThoughtProcess ? postedRunOf(message, readOnly) : null
  const thoughtProcess = postedRun && onOpenThoughtProcess
    ? { label: t('thinking.viewProcess', { name: displayName }), onOpen: () => onOpenThoughtProcess(postedRun) }
    : undefined
  // The action that opens it is drawn once the row is hovered, focused or
  // tapped, so the dialog's code starts loading with the first of those.
  const preloadThoughtProcess = thoughtProcess ? preloadThoughtProcessDialog : undefined
  const canManageOwnMessage = !readOnly && !message.restricted && !message.deletedAt
    && message.role === 'user' && message.userId === meUserId
    && (!channelAdminOnlyPosting || viewerCanConfigureAnnouncements === true)
  // A research card is the server's pointer, not the person's words: editing
  // it is refused (`MESSAGE_IMMUTABLE_RESEARCH_CARD`), so it is never offered.
  const canEditOwnMessage = canManageOwnMessage
    && !message.requiresConfirmation
    && !isAgentCardResponseMessage(message.metadata)
    && !isResearchRunRefMessage(message.metadata)
  // The one agent message a person deletes: a ticket work card in their own
  // agent DM, which mutes that work's news there. No edit, as for any agent message.
  const canDeleteCard = canDeleteTicketWorkCard({ message, readOnly, room: channel })
  const deleteConsequence = messageDeleteConsequence({
    requiresConfirmation: message.requiresConfirmation,
    ticketWorkCard: canDeleteCard,
  })
  const isEditingMessage = canEditOwnMessage && editingMessageId === message.id
  const threadRootMessageId = message.rootMessageId ?? message.id
  // The entitled map controls actions; the identity directory only resolves a
  // system-managed author's appearance.
  const messageAgent = message.role === 'assistant' && onSelectAgent && !personalAssistantPresence
    ? agentMap.get(message.agentId ?? '') ?? null
    : null
  const assistantAvatar = personalAssistantPresence
    ? {
        id: personalAssistantPresence.agentId,
        name: assistantPresenceName ?? personalAssistantPresence.displayName,
        personalAssistantPrincipalId: personalAssistantPresence.principalUserId,
        role: 'Personal Assistant',
      }
    : authoringAgent && message.onBehalfOfUserId
      ? { ...authoringAgent, personalAssistantPrincipalId: message.onBehalfOfUserId }
      : authoringAgent ?? undefined
  const authorIdentity = message.role === 'user' && message.userId && onSelectUser
    ? {
        avatarAttachmentId: message.author?.avatarAttachmentId
          ?? (message.userId === meUserId ? meAvatar.avatarAttachmentId : undefined),
        avatarUrl: message.author?.avatarUrl ?? (message.userId === meUserId ? meAvatar.avatarUrl : undefined),
        displayName,
        id: message.userId,
      }
    : null
  const selectAuthor = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (authorIdentity) onSelectUser?.(authorIdentity)
  }
  const selectAgent = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (messageAgent) onSelectAgent?.(messageAgent)
  }
  const selectPersonalAssistant = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (personalAssistantPresence) onSelectAgent?.(personalAssistantPresence)
  }
  const openThreadOnKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) {
      const context = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)
      if (context || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        setActionsFading(false)
        setActionInteraction((current) => current + 1)
        setActiveActionMessageId((current) => context || current !== message.id ? message.id : null)
        return
      }
    }
    if ((event.key !== 't' && event.key !== 'T') || readOnly || !onOpenThread || message.requiresConfirmation) return
    if ((event.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
    event.preventDefault()
    onOpenThread(threadRootMessageId)
  }

  return (
    <article
      key={message.id}
      id={`msg-${message.id}`}
      aria-label={t('messageFeed.messageFrom', { name: displayName })}
      className="admin-msg-row relative py-1"
      data-actions-fading={touchActionsOpen && actionsFading}
      data-actions-open={touchActionsOpen}
      data-author={message.role === 'assistant' ? 'agent' : message.userId === meUserId && !webhookSender ? 'me' : 'person'}
      data-message-id={message.id}
      data-nessie-site-agent-context-only=""
      data-nessie-site-agent-gestures="context"
      onClickCapture={recordActionInteraction}
      onContextMenu={(event) => {
        if ((event.target as Element).closest(
          'button, a, input, textarea, select, [role="button"], [contenteditable="true"]',
        )) return
        event.preventDefault()
        event.stopPropagation()
        setActionsFading(false)
        setActionInteraction((current) => current + 1)
        setActiveActionMessageId(message.id)
      }}
      onFocus={preloadThoughtProcess}
      onKeyDown={openThreadOnKey}
      onPointerDownCapture={recordActionInteraction}
      onPointerEnter={preloadThoughtProcess}
      onPointerDown={(event) => { touchPress.current = event.pointerType !== 'mouse' }}
      onClick={(event) => {
        // Reveal the toolbar after the tap lands. Moving a button under the
        // finger on pointerdown can activate it with the same tap.
        if (!touchPress.current || !event.detail) return
        touchPress.current = false
        if ((event.target as Element).closest(
          'button, a, input, textarea, select, [role="button"], [contenteditable="true"]',
        )) return
        setActionsFading(false)
        setActiveActionMessageId((current) => current === message.id ? null : message.id)
      }}
      tabIndex={0}
    >
      <MessageAuthorAvatar
        agent={personalAssistantPresence ? assistantAvatar : messageAgent ?? assistantAvatar}
        agentId={personalAssistantPresence?.agentId ?? message.agentId ?? null}
        displayName={displayName}
        isAgent={message.role === 'assistant' || Boolean(personalAssistantPresence)}
        onOpen={
          personalAssistantPresence
            ? selectPersonalAssistant
            : messageAgent
              ? selectAgent
              : authorIdentity
                ? selectAuthor
                : undefined
        }
        user={{
          avatarAttachmentId: message.author?.avatarAttachmentId ?? undefined,
          avatarUrl: message.author?.avatarUrl ?? undefined,
          userId: message.author?.id,
        }}
        token={token}
      />
      <div className="admin-msg-main min-w-0 flex-1">
        <div className="admin-msg-head flex items-baseline gap-2">
          {personalAssistantPresence || messageAgent || authorIdentity ? (
            <button
              className="min-w-0 text-left text-sm font-bold text-[var(--tx)] hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              onClick={personalAssistantPresence ? selectPersonalAssistant : messageAgent ? selectAgent : selectAuthor}
              type="button"
            >
              <strong className="text-sm font-bold">{displayName}</strong>
            </button>
          ) : <span className="text-sm font-bold text-[var(--tx)]">{displayName}</span>}
          {message.role === 'user' && !webhookSender ? <StatusBadge presence={getPresence(message.userId)} /> : null}
          {authorIsGuest ? <Pill radius="chip" size="sm">{t('members.guest')}</Pill> : null}
          {webhookSender ? (
            <span className="inline-flex items-center rounded border border-[var(--sep)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--tx2)]">
              {t('messageFeed.webhookRole')}
            </span>
          ) : null}
          {message.role === 'assistant' && !isDedicatedAgentConversation && !readOnly ? (
            <span className="admin-msg-agent-tag inline-flex items-center gap-1 rounded border border-[var(--accent)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--thinking)]">
              {personalAssistantPresence ? 'PA' : t('messageFeed.agentRole')}
            </span>
          ) : null}
          <time className="text-xs text-[color:var(--tx3)]" dateTime={transcriptTime(message)}>
            {formatClock(transcriptTime(message))}
          </time>
          {watchStatus ? (
            <span className="text-xs text-[color:var(--tx3)]">{t('messageFeed.checkedLast', {
              runs: watchStatus.runCount,
              time: formatClock(watchStatus.lastRunAt),
            })}</span>
          ) : message.editedAt ? <span className="text-xs italic text-[color:var(--tx3)]">{t('messageFeed.edited')}</span> : null}
        </div>
        <ChannelMessageBody
          allowCardText
          projectedReceipt={projectedReceipt}
          readOnly={readOnly}
          viewerCanConfigureAnnouncements={viewerCanConfigureAnnouncements}
          canDelete={canManageOwnMessage || canDeleteCard}
          deleteConsequence={deleteConsequence}
          canEdit={canEditOwnMessage}
          editingContent={editingContent}
          isEditingMessage={isEditingMessage}
          isExternalAgentConversation={isExternalAgentConversation}
          meUserId={meUserId}
          message={message}
          folded={folded}
          resolveReactorName={resolveReactorName}
          resolveThreadParticipant={resolveThreadParticipant}
          renderContent={renderContent}
          shareRestrictedMessage={shareRestrictedMessage}
          thoughtProcess={thoughtProcess}
          token={token}
          touchActionsOpen={touchActionsOpen}
          updatePending={updatePending}
          onAddReaction={onAddReaction}
          onCancelEdit={onCancelEdit}
          onChangeEditingContent={onChangeEditingContent}
          onConfirmDelete={onConfirmDelete}
          onOpenAttachment={onOpenAttachment ? (attachment) => {
            setActiveActionMessageId(null)
            onOpenAttachment(attachment)
          } : undefined}
          onOpenThread={onOpenThread}
          onStartEdit={onStartEdit}
          onSubmitEdit={onSubmitEdit}
        />
        {steeringNote ? (
          <p className="mt-0.5 text-xs text-[color:var(--tx3)]" data-testid="steering-sub-line">{steeringNote}</p>
        ) : null}
      </div>
    </article>
  )
}
