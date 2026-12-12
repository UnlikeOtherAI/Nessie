import type { ReactNode } from 'react'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import type { ChannelRecord } from '../../../lib/api-client'
import type { useStickToBottom } from '../../../hooks/useStickToBottom'
import { Button } from '../../primitives/Button'
import { OversizePasteDialog } from '../../shared/OversizePasteDialog'
import type { useChannelComposer } from './useChannelComposer'
import type { useChannelMessageActions } from './useChannelMessageActions'

export type ChannelComposerBinding = Pick<
  ReturnType<typeof useChannelComposer>,
  | 'attachments'
  | 'dismissPendingAgent'
  | 'hasUnresolvedAttempt'
  | 'insertEmoji'
  | 'inviteErrors'
  | 'invitePendingAgent'
  | 'invitingAgentId'
  | 'isSendPending'
  | 'mentionInvite'
  | 'mentionRef'
  | 'message'
  | 'pendingAgentInvites'
  | 'sendError'
  | 'setMessage'
  | 'setOversizePaste'
>

export type ChannelMessageActionBinding = Pick<
  ReturnType<typeof useChannelMessageActions>,
  | 'addReaction'
  | 'cancelEdit'
  | 'changeEditingContent'
  | 'confirmDelete'
  | 'editingContent'
  | 'editingMessageId'
  | 'startEdit'
  | 'submitEdit'
  | 'updatePending'
>

export const channelLabel = (channel: ChannelRecord): string =>
  channel.type === 'dm' ? channel.label : `#${channel.label}`

/** Shared `ChannelMessageFeed` edit/delete/reaction wiring across feed hosts. */
export const feedActionProps = (actions: ChannelMessageActionBinding) => ({
  editingContent: actions.editingContent,
  editingMessageId: actions.editingMessageId,
  onAddReaction: actions.addReaction,
  onCancelEdit: actions.cancelEdit,
  onChangeEditingContent: actions.changeEditingContent,
  onConfirmDelete: actions.confirmDelete,
  onStartEdit: actions.startEdit,
  onSubmitEdit: (messageId: string) => void actions.submitEdit(messageId),
  updatePending: actions.updatePending,
})

/** Shared `ChannelComposer` state and invite wiring across composer hosts. */
export const composerCoreProps = (
  composer: ChannelComposerBinding,
  overrides?: { isSendPending?: boolean },
) => ({
  attachments: composer.attachments,
  hasUnresolvedAttempt: composer.hasUnresolvedAttempt,
  inviteErrors: composer.inviteErrors,
  invitingAgentId: composer.invitingAgentId,
  isSendPending: overrides?.isSendPending ?? composer.isSendPending,
  mentionInvite: composer.mentionInvite,
  mentionRef: composer.mentionRef,
  message: composer.message,
  onChangeMessage: composer.setMessage,
  onDismissPendingAgent: composer.dismissPendingAgent,
  onInsertAtSign: () => composer.mentionRef.current?.insertAtSign(),
  onInsertEmoji: composer.insertEmoji,
  onInsertHashSign: () => composer.mentionRef.current?.insertHashSign(),
  onInvitePendingAgent: (agentId: string) => void composer.invitePendingAgent(agentId),
  onOversizePaste: composer.setOversizePaste,
  pendingAgentInvites: composer.pendingAgentInvites,
  sendError: composer.sendError,
})

/** Shared oversize-paste confirmation wired to a `useChannelComposer` instance. */
export const ComposerOversizePasteDialog = ({
  composer,
}: {
  composer: Pick<
    ReturnType<typeof useChannelComposer>,
    'mentionRef' | 'oversizePaste' | 'sendAsFile' | 'setOversizePaste'
  >
}) => (
  <OversizePasteDialog
    limit={CHAT_MESSAGE_MAX_CHARS}
    onCancel={() => composer.setOversizePaste(null)}
    onInsertTrimmed={(trimmed) => {
      composer.setOversizePaste(null)
      composer.mentionRef.current?.insertText(trimmed)
    }}
    onSendAsFile={(text) => composer.sendAsFile(text)}
    open={composer.oversizePaste !== null}
    pastedText={composer.oversizePaste ?? ''}
  />
)

/** Shared stick-to-bottom message scroller used by feed, drawers, and reply panel. */
export const ConversationScrollPane = ({
  children,
  className = 'min-h-0 flex-1 overflow-y-auto py-2',
  contentClassName,
  scroll,
  testId,
}: {
  children: ReactNode
  className?: string
  contentClassName?: string
  scroll: Pick<ReturnType<typeof useStickToBottom>, 'containerRef' | 'contentRef'>
  testId?: string
}) => (
  <div className={className} data-testid={testId} ref={scroll.containerRef}>
    <div className={contentClassName} ref={scroll.contentRef}>
      {children}
    </div>
  </div>
)

/** Shared surface frame and header chrome for right-hand participant info drawers. */
export const InfoDrawerFrame = ({
  children,
  closeLabel,
  headerContent,
  headerExtra,
  onClose,
}: {
  children: ReactNode
  closeLabel: string
  headerContent: ReactNode
  headerExtra?: ReactNode
  onClose: () => void
}) => (
  <div
    className={[
      'admin-chat-surface flex h-full w-full min-h-0 flex-col',
      'border-l border-[color:var(--sep)] bg-[color:var(--main)]',
      'shadow-[0_32px_80px_var(--scrim-strong)]',
    ].join(' ')}
  >
    <header className="flex-shrink-0 border-b border-[color:var(--sep)] px-5 pb-4 pt-5">
      <div className="flex items-start justify-between gap-3">
        {headerContent}
        <Button className="h-9" onClick={onClose} variant="secondary">
          {closeLabel}
        </Button>
      </div>
      {headerExtra}
    </header>
    {children}
  </div>
)
