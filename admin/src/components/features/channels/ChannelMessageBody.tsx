import { resolveMessageSurface } from './resolve-message-surface'
import { ChatMessageSurface } from './ChatMessageSurface'
import { agentMessageDisplayText } from '../../../i18n/agent-failure-notice'
import { Suspense, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isCreditRefusalMessage } from '../../../facades/billing/message-notice'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { AttachmentRecord } from '../../../lib/uploads'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { MessageAttachments, useMessageAttachments } from '../../shared/MessageAttachments'
import { ChannelMessageActions, type MessageThoughtProcessAction } from './ChannelMessageActions'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { CollapsibleMessageText } from './CollapsibleMessageText'
import { DesignSubjectNote } from './DesignSubjectNote'
import type { MessageDeleteConsequence } from './message-delete'
import type { ResolveReactorName } from './ReactionPills'
import type { DisclosureDuration } from './RestrictedMessageCard'
import { ReplySummaryBar } from './thread-panel/ReplySummaryBar'
import { getReplyBroadcastRootId, type ThreadParticipant } from './thread-panel/thread-replies'

// The out-of-credits notice, and the billing reads behind it, load with the
// first message an agent could not answer for lack of credits.
const BillingRecoveryNotice = lazyDoorway(() => import('../billing/BillingRecoveryNotice')
  .then((module) => module.BillingRecoveryNotice))
const MarkdownEditInput = lazyDoorway(() => import('./MarkdownEditInput')
  .then((module) => module.MarkdownEditInput))
const RestrictedMessageCard = lazyDoorway(() => import('./RestrictedMessageCard')
  .then((module) => module.RestrictedMessageCard))
const AnnouncementConfirmationControl = lazyDoorway(() => import('./AnnouncementConfirmationControl')
  .then((module) => module.AnnouncementConfirmationControl))
/** The notice's first shape: one sentence in its banner. What it offers appears below once billing has been read. */
const billingNoticeFallback = <SkeletonBlock className="h-10 w-full rounded-md" />

interface ChannelMessageBodyProps {
  /** A historical reader can inspect this message without acting on its resources. */
  projectedReceipt?: boolean
  allowCardText?: boolean
  readOnly?: boolean
  message: ThreadMessageRecord
  /** Long text folds behind "Show all" (see ChannelMessageFeed for when). */
  folded?: boolean
  canDelete: boolean
  /** What the delete confirmation names beyond "This cannot be undone" (`messageDeleteConsequence`). */
  deleteConsequence?: MessageDeleteConsequence
  canEdit: boolean
  meUserId: string
  viewerCanConfigureAnnouncements?: boolean
  /** The row's "View Fin's thought process" action, on a message a run posted. */
  thoughtProcess?: MessageThoughtProcessAction
  token: string | null
  touchActionsOpen?: boolean
  isExternalAgentConversation: boolean
  renderContent: (text: string, message?: ThreadMessageRecord) => ReactNode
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
  onConfirmDelete: (messageId: string, consequence?: MessageDeleteConsequence) => void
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
  projectedReceipt = false,
  allowCardText = false,
  readOnly = false,
  message,
  folded = false,
  canDelete,
  deleteConsequence,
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
  const creditRefusal = message.role === 'assistant' && isCreditRefusalMessage(message.metadata)
  const displayContent = agentMessageDisplayText(message)
  const readableMessage = projectedReceipt || message.restricted || message.deletedAt ? undefined : message
  const { id, threadId, metadata, chatSurface, role } = message
  const surface = useMemo(() => resolveMessageSurface(id, threadId, metadata, chatSurface, role),
    [id, threadId, metadata, chatSurface, role])
  const voiceCall = !isEditingMessage && !message.restricted && !message.deletedAt ? surface.voiceCall : null
  const attachments = useMessageAttachments((message.attachmentCount ?? 1) > 0 ? message.id : null)
  const transcriptAttachment = voiceCall?.transcriptAttachmentId
    ? attachments.find((attachment) => attachment.id === voiceCall.transcriptAttachmentId)
    : undefined
  const threadRootMessageId = message.rootMessageId ?? message.id
  const broadcastRootId = getReplyBroadcastRootId(message.metadata)
  const openThread =
    onOpenThread && !isEditingMessage && !message.requiresConfirmation
      ? () => onOpenThread(threadRootMessageId) : undefined

  return (
    <div
      className={
        message.role === 'assistant'
          ? 'admin-msg-body mt-0.5 border-l-2 border-[var(--accent)] pl-3'
          : 'admin-msg-body mt-0.5'
      }
    >
      {isEditingMessage ? (
        <div className="flex flex-col gap-2">
          <Suspense fallback={<SkeletonBlock className="h-24 w-full rounded-md" />}>
            <MarkdownEditInput
              value={editingContent}
              onCancel={onCancelEdit}
              onChange={onChangeEditingContent}
              onSubmit={() => onSubmitEdit(message.id)}
            />
          </Suspense>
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
        <Suspense fallback={<SkeletonBlock className="h-14 w-full rounded-md" />}>
          <RestrictedMessageCard
            allowStanding={false}
            expectedContent={message.content}
            messageId={message.id}
            mode="withheld"
            onShare={async () => undefined}
          />
        </Suspense>
      ) : (
        <>
          {creditRefusal ? <Suspense fallback={billingNoticeFallback}><BillingRecoveryNotice /></Suspense> : null}
          <ChatMessageSurface
            message={message}
            components={surface.components}
            unsupportedCard={allowCardText && surface.unsupported && !creditRefusal}
            voiceCall={voiceCall}
            projectedReceipt={projectedReceipt}
            readOnly={readOnly}
            displayText={displayContent}
            isExternalAgent={isExternalAgentConversation && message.role === 'assistant'}
            transcriptAttachment={transcriptAttachment}
            onOpenThread={onOpenThread}
            content={creditRefusal ? null : <>
              {message.role === 'user' ? <DesignSubjectNote metadata={metadata} /> : null}
              <CollapsibleMessageText folded={folded}>
                <MessageMarkdown
                  allowRemoteImages={message.role === 'user' && Boolean(message.userId)
                    && message.author?.id === message.userId && !message.agentId}
                  renderInlineText={(text) => renderContent(text, message)}
                >
                  {displayContent}
                </MessageMarkdown>
              </CollapsibleMessageText>
            </>}
          />
          {!projectedReceipt && message.restrictedSources && shareRestrictedMessage ? (
            <div className="mt-2">
              <Suspense fallback={<SkeletonBlock className="h-14 w-full rounded-md" />}>
                <RestrictedMessageCard
                  allowStanding={message.canShareStanding ?? false}
                  expectedContent={message.content}
                  messageId={message.id}
                  mode="shareable"
                  onShare={(input) => shareRestrictedMessage(message.id, input)}
                />
              </Suspense>
            </div>
          ) : null}
        </>
      )}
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
          menuMessage={readableMessage}
          readOnly={readOnly || !readableMessage}
          canDelete={canDelete}
          canEdit={canEdit && !message.requiresConfirmation}
          content={displayContent}
          currentUserId={meUserId}
          messageId={message.id}
          deleteConsequence={deleteConsequence}
          reactions={readableMessage?.reactions ?? []}
          resolveReactorName={resolveReactorName}
          thoughtProcess={thoughtProcess}
          touchActionsOpen={touchActionsOpen}
          onAddReaction={onAddReaction}
          onConfirmDelete={onConfirmDelete}
          onReply={openThread}
          onStartEdit={onStartEdit}
        />
      ) : null}
      {!projectedReceipt && message.requiresConfirmation && !message.deletedAt ? (
        <Suspense fallback={null}>
          <AnnouncementConfirmationControl messageId={message.id}
            isAuthor={message.userId === meUserId}
            canViewStatus={message.userId === meUserId || viewerCanConfigureAnnouncements === true} />
        </Suspense>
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
