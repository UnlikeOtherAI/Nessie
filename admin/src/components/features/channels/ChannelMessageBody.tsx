import { agentMessageDisplayText } from '../../../i18n/agent-failure-notice'
import { lazy, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isCreditRefusalMessage } from '../../../facades/billing/message-notice'
import { BillingRecoveryNotice } from '../billing/BillingRecoveryNotice'
import {
  chartIntervalLabel, isResearchRunRefMessage, readInvestigation, readOutboxRequestRef, readSpecialistTeamRef, readTaskListPresentation,
} from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { AttachmentRecord } from '../../../lib/uploads'
import { MessageAttachments, useMessageAttachments } from '../../shared/MessageAttachments'
import { SpecialistTeamMessage } from './SpecialistTeamMessage'
import { ChannelMessageActions, type MessageThoughtProcessAction } from './ChannelMessageActions'
import { AgentCardMessage } from './AgentCardMessage'
import { OutcomeJobMessage, readOutcomeJobId } from './OutcomeJobMessage'
import { AgentHandoffDoorway } from './AgentHandoffDoorway'
import { AllowedByRuleCard } from './AllowedByRuleCard'
import { CommsConnectCard } from './CommsConnectCard'
import { ConversationCard } from './ConversationCard'
import { DocumentRefChip } from './DocumentRefChip'
import { EmailAccountConnectCard } from './EmailAccountConnectCard'
import { GmailDraftCard } from './GmailDraftCard'
import { MailSurfaceDoorwayChip, readMailSurfaceDoorway } from './MailSurfaceDoorway'
import { MarkdownEditInput } from './MarkdownEditInput'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { CollapsibleMessageText } from './CollapsibleMessageText'
import { MessageRefChip } from './MessageRefChip'
import { MessageUiCards } from './MessageUiCards'
import type { ResolveReactorName } from './ReactionPills'
import { RestrictedMessageCard, type DisclosureDuration } from './RestrictedMessageCard'
import { ApprovalGate } from './ApprovalGate'
import { RunStopContinue } from './RunStopContinue'
import { RunRestart } from './RunRestart'
import { TodoProgressCard } from './TodoProgressCard'
import { VoiceCallMessage, readVoiceCallRecord } from './VoiceCallMessage'
import { WebSearchResultsCard } from './WebSearchResultsCard'
import { WorkflowPreviewCard } from './WorkflowPreviewCard'
import { WorkflowRunCard } from './WorkflowRunCard'
import { ResearchNoticeActions, ResearchRunCard } from '../deep-water/ResearchRunCard'
import { OutboxRequestCard } from '../comms/outbox/OutboxRequestCard'
import { useCarriesTableCard } from '../tables/card/carries-table-card'
import { DashboardPresentation } from '../dashboards/DashboardPresentation'
import { TaskPresentation } from './TaskPresentation'
import { TaskListPresentation } from './TaskListPresentation'
import { EmbeddedWidget, readMessageEmbedIds } from '../dashboards/EmbeddedWidget'
import { ReplySummaryBar } from './thread-panel/ReplySummaryBar'
import { AnnouncementConfirmationControl } from './AnnouncementConfirmationControl'
import { getReplyBroadcastRootId, type ThreadParticipant } from './thread-panel/thread-replies'

// Ordinary messages do not load app connection UI or start its setup hooks.
const AppSetupCard = lazy(() => import('./AppSetupCard')
  .then(module => ({ default: module.AppSetupCard })))
// Nor do they load the table card and the Tables hooks behind it.
const TableCard = lazy(() => import('../tables/card/TableCard')
  .then(module => ({ default: module.TableCard })))
// Nor the provider permission card, with its product marks and both permission catalogs.
const ScopeRequestCard = lazy(() => import('./ScopeRequestCard')
  .then(module => ({ default: module.ScopeRequestCard })))

interface ChannelMessageBodyProps {
  /** A projected exchange can be copied, but has no message mutations. */
  readOnly?: boolean
  message: ThreadMessageRecord
  /** Long text folds behind "Show all" (see ChannelMessageFeed for when). */
  folded?: boolean
  canDelete: boolean
  canEdit: boolean
  meUserId: string
  viewerCanConfigureAnnouncements?: boolean
  /** The row's "View Fin's thought process" action, on a message a run posted. */
  thoughtProcess?: MessageThoughtProcessAction
  token: string | null
  touchActionsOpen?: boolean
  isExternalAgentConversation: boolean
  renderContent: (text: string) => ReactNode
  isEditingMessage: boolean
  editingContent: string
  updatePending: boolean
  onStartEdit: (messageId: string, content: string) => void
  shareRestrictedMessage?: (
    messageId: string,
    input: { expectedContent: string; kind: 'message' | 'scope'; duration: DisclosureDuration },
  ) => Promise<void>
  onChangeEditingContent: (value: string) => void
  onSubmitEdit: (messageId: string) => void
  onCancelEdit: () => void
  onAddReaction: (messageId: string, emoji: string) => void
  onConfirmDelete: (messageId: string, requiresConfirmation?: boolean) => void
  onOpenThread?: (rootMessageId: string) => void
  onOpenAttachment?: (attachment: AttachmentRecord) => void
  resolveReactorName: ResolveReactorName
  resolveThreadParticipant?: (participantId: string) => ThreadParticipant | null
}

// The row owns focus, identity and row-level keyboard actions. This component
// owns the message payload: content, cards, attachments, reply affordances and
// edit state. Keeping the payload together means a new card does not change
// author identity or navigation behavior.
export const ChannelMessageBody = ({
  readOnly = false,
  message,
  folded = false,
  canDelete,
  canEdit,
  meUserId,
  viewerCanConfigureAnnouncements,
  thoughtProcess,
  token,
  touchActionsOpen,
  isExternalAgentConversation,
  renderContent,
  isEditingMessage,
  editingContent,
  updatePending,
  onStartEdit,
  shareRestrictedMessage,
  onChangeEditingContent,
  onSubmitEdit,
  onCancelEdit,
  onAddReaction,
  onConfirmDelete,
  onOpenThread,
  onOpenAttachment,
  resolveReactorName,
  resolveThreadParticipant,
}: ChannelMessageBodyProps) => {
  const { t } = useTranslation('channels')
  const selectedEvidence = message.role === 'user' ? readInvestigation(message.metadata)?.selection : undefined
  const creditRefusal = message.role === 'assistant' && isCreditRefusalMessage(message.metadata)
  const displayContent = agentMessageDisplayText(message)
  const voiceCall = readVoiceCallRecord(message.metadata)
  const attachments = useMessageAttachments((message.attachmentCount ?? 1) > 0 ? message.id : null)
  const transcriptAttachment = voiceCall?.transcriptAttachmentId
    ? attachments.find((attachment) => attachment.id === voiceCall.transcriptAttachmentId)
    : undefined
  const carriesAgentCard = Boolean(
    (message.metadata as { agentCard?: unknown } | undefined)?.agentCard,
  )
  const carriesWebSearchCard = Boolean(
    (message.metadata as { webSearch?: unknown } | undefined)?.webSearch,
  )
  // A research card's text is its plain-text twin for search and models; the
  // feed renders the card, which reads the run live for this viewer.
  const carriesResearchCard = isResearchRunRefMessage(message.metadata)
  const carriesOutboxCard = readOutboxRequestRef(message.metadata) !== null
  const carriesTableCard = useCarriesTableCard(message.metadata)
  // A ticket list's text is the same list in words, for search and the model.
  const carriesTaskList = readTaskListPresentation(message.metadata) !== null
  const specialistTeam = readSpecialistTeamRef(message.metadata)
  const outcomeJobId = readOutcomeJobId(message.metadata)
  const threadRootMessageId = message.rootMessageId ?? message.id
  const broadcastRootId = getReplyBroadcastRootId(message.metadata)
  const investigationPlace = !readOnly && !message.restricted && !message.deletedAt && !message.requiresConfirmation ? {
    messageId: message.id, threadId: message.threadId, rootMessageId: threadRootMessageId,
    agentId: message.agentId ?? undefined, principalUserId: message.onBehalfOfUserId ?? undefined,
    openReplies: onOpenThread,
  } : undefined
  const openThread =
    onOpenThread && !isEditingMessage && !message.requiresConfirmation
      ? () => onOpenThread(threadRootMessageId) : undefined

  return (
    <div
      className={
        message.role === 'assistant'
          ? 'mt-0.5 border-l-2 border-[var(--accent)] pl-3'
          : 'mt-0.5'
      }
    >
      {isEditingMessage ? (
        <div className="flex flex-col gap-2">
          <MarkdownEditInput
            value={editingContent}
            onCancel={onCancelEdit}
            onChange={onChangeEditingContent}
            onSubmit={() => onSubmitEdit(message.id)}
          />
          <div className="flex items-center gap-2">
            <button
              className="admin-button admin-button-primary"
              disabled={updatePending}
              onClick={() => onSubmitEdit(message.id)}
              type="button"
            >
              {t('messageActions.save')}
            </button>
            <button
              className="admin-button admin-button-secondary"
              onClick={onCancelEdit}
              type="button"
            >
              {t('messageActions.cancel')}
            </button>
          </div>
        </div>
      ) : message.restricted ? (
        <RestrictedMessageCard
          allowStanding={false}
          expectedContent={message.content}
          messageId={message.id}
          mode="withheld"
          onShare={async () => undefined}
        />
      ) : (
        <>
          {selectedEvidence?.kind === 'search' && (
            <a href={selectedEvidence.url} target="_blank" rel="noreferrer noopener"
              className="block truncate text-xs underline">{selectedEvidence.url}</a>
          )}
          {selectedEvidence?.kind === 'chart' && (
            <p className="text-xs">{t('child.investigate.selectedPeriod', { period: chartIntervalLabel(selectedEvidence) })}</p>
          )}
          <MessageRefChip metadata={message.metadata} onOpenThread={onOpenThread} />
          {/* A card message's `content` is the same card rendered as plain text.
              Other clients and the model use it; the feed renders the card once. */}
          {creditRefusal ? <BillingRecoveryNotice /> : null}
          <ApprovalGate metadata={message.metadata}
            messageContent={creditRefusal || carriesAgentCard || carriesWebSearchCard || carriesResearchCard
            || carriesOutboxCard || carriesTableCard || carriesTaskList || specialistTeam || outcomeJobId || voiceCall
            || readMailSurfaceDoorway(message.metadata) ? null : (
            <CollapsibleMessageText folded={folded}>
              <MessageMarkdown
                allowRemoteImages={message.role === 'user' && Boolean(message.userId)
                  && message.author?.id === message.userId && !message.agentId}
                renderInlineText={renderContent}
              >
                {displayContent}
              </MessageMarkdown>
            </CollapsibleMessageText>
          )} />
          {voiceCall ? (
            <VoiceCallMessage
              compacted={voiceCall.compacted}
              content={displayContent}
              transcriptAttachmentId={voiceCall.transcriptAttachmentId}
              transcriptAttachment={transcriptAttachment}
            />
          ) : null}
          {message.restrictedSources && shareRestrictedMessage ? (
            <div className="mt-2">
              <RestrictedMessageCard
                allowStanding={message.canShareStanding ?? false}
                expectedContent={message.content}
                messageId={message.id}
                mode="shareable"
                onShare={(input) => shareRestrictedMessage(message.id, input)}
              />
            </div>
          ) : null}
        </>
      )}
      {!isEditingMessage ? (
        <MessageUiCards
          isExternalAgent={isExternalAgentConversation && message.role === 'assistant'}
          metadata={message.metadata}
          place={{ rootMessageId: message.rootMessageId ?? null, threadId: message.threadId }}
        />
      ) : null}
      {!isEditingMessage
        ? readMessageEmbedIds(message.metadata).map((embedId) => (
          <div className="mt-2" key={embedId}>
            <EmbeddedWidget embedId={embedId} surface="message" place={investigationPlace} />
          </div>
        ))
        : null}
      {!isEditingMessage ? <DashboardPresentation metadata={message.metadata} threadId={message.threadId} /> : null}
      {!isEditingMessage ? <TaskPresentation metadata={message.metadata} /> : null}
      {!isEditingMessage ? <TaskListPresentation metadata={message.metadata} /> : null}
      {!isEditingMessage ? <CommsConnectCard metadata={message.metadata} /> : null}
      {!isEditingMessage ? <EmailAccountConnectCard metadata={message.metadata} /> : null}
      {!isEditingMessage ? <GmailDraftCard metadata={message.metadata} /> : null}
      {!isEditingMessage ? (
        <MailSurfaceDoorwayChip messageId={message.id} metadata={message.metadata} />
      ) : null}
      {!isEditingMessage && Boolean(message.metadata?.card) ? (
        <Suspense fallback={null}><ScopeRequestCard metadata={message.metadata} /></Suspense>
      ) : null}
      {!isEditingMessage ? <AllowedByRuleCard metadata={message.metadata} /> : null}
      {!isEditingMessage && Boolean(message.metadata?.appSetupCard) ? (
        <Suspense fallback={null}><AppSetupCard metadata={message.metadata} /></Suspense>
      ) : null}
      {!isEditingMessage ? <RunStopContinue metadata={message.metadata} /> : null}
      {!isEditingMessage ? <RunRestart metadata={message.metadata} /> : null}
      {!isEditingMessage ? <AgentCardMessage metadata={message.metadata} /> : null}
      {!isEditingMessage ? <OutcomeJobMessage metadata={message.metadata} /> : null}
      {!isEditingMessage ? <SpecialistTeamMessage metadata={message.metadata} /> : null}
      {!isEditingMessage ? <WebSearchResultsCard metadata={message.metadata} place={investigationPlace} /> : null}
      {!isEditingMessage ? <TodoProgressCard metadata={message.metadata} /> : null}
      {!isEditingMessage ? <DocumentRefChip metadata={message.metadata} /> : null}
      {!isEditingMessage ? <AgentHandoffDoorway metadata={message.metadata} /> : null}
      {!isEditingMessage ? <ConversationCard metadata={message.metadata} /> : null}
      {!isEditingMessage ? <ResearchRunCard metadata={message.metadata} /> : null}
      {!isEditingMessage ? <ResearchNoticeActions metadata={message.metadata} /> : null}
      {!isEditingMessage ? <OutboxRequestCard metadata={message.metadata} /> : null}
      {!isEditingMessage && carriesTableCard ? (
        <Suspense fallback={null}><TableCard metadata={message.metadata} /></Suspense>
      ) : null}
      {!isEditingMessage ? <WorkflowRunCard metadata={message.metadata} /> : null}
      {!isEditingMessage ? <WorkflowPreviewCard metadata={message.metadata} /> : null}
      {(message.attachmentCount ?? 1) > 0 ? (
        <MessageAttachments
          attachments={attachments}
          omitAttachmentId={voiceCall?.transcriptAttachmentId}
          onOpenAttachment={onOpenAttachment}
        />
      ) : null}
      {broadcastRootId && onOpenThread ? (
        <button
          className={[
            'mt-1 inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5',
            'bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--thinking)]',
            'transition-colors hover:bg-[color:var(--main-hover)]',
          ].join(' ')}
          onClick={(event) => {
            event.stopPropagation()
            onOpenThread(broadcastRootId)
          }}
          type="button"
        >
          {t('messageActions.fromThread')}
        </button>
      ) : null}
      {!isEditingMessage ? (
        <ChannelMessageActions
          readOnly={readOnly}
          canDelete={canDelete}
          canEdit={canEdit && !message.requiresConfirmation}
          content={displayContent}
          currentUserId={meUserId}
          messageId={message.id}
          requiresConfirmation={message.requiresConfirmation}
          reactions={message.reactions ?? []}
          resolveReactorName={resolveReactorName}
          thoughtProcess={thoughtProcess}
          touchActionsOpen={touchActionsOpen}
          onAddReaction={onAddReaction}
          onConfirmDelete={onConfirmDelete}
          onReply={openThread}
          onStartEdit={onStartEdit}
        />
      ) : null}
      {message.requiresConfirmation && !message.deletedAt ? (
        <AnnouncementConfirmationControl messageId={message.id}
          isAuthor={message.userId === meUserId}
          canViewStatus={message.userId === meUserId || viewerCanConfigureAnnouncements === true} />
      ) : null}
      {!message.requiresConfirmation && !message.rootMessageId && (message.replyCount ?? 0) > 0 && onOpenThread ? (
        <ReplySummaryBar
          lastReplyAt={message.lastReplyAt ?? null}
          participantIds={message.replyParticipantIds ?? []}
          replyCount={message.replyCount ?? 0}
          unreadReplyCount={message.unreadReplyCount ?? 0}
          resolveParticipant={resolveThreadParticipant ?? (() => null)}
          token={token}
          onOpen={() => onOpenThread(message.id)}
        />
      ) : null}
    </div>
  )
}
