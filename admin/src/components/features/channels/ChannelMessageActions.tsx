import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { Brain, Check, Copy, Pencil, Reply, Smile, Trash2 } from 'lucide-react'
import type { MessageReaction } from '../../../lib/api-client'
import { EmojiReactionButton } from '../../shared/EmojiReactionButton'
import { SharedActionButton, SharedActionToolbar } from '../../shared/ActionToolbar'
import { ReactionPills, type ResolveReactorName } from './ReactionPills'

/** "View Fin's thought process" on a message a run posted (`postedRunOf`). */
export type MessageThoughtProcessAction = { label: string; onOpen: () => void }

type ChannelMessageActionsProps = {
  /** A projected exchange can be copied, but has no message mutations. */
  readOnly?: boolean
  canDelete: boolean
  canEdit: boolean
  content: string
  currentUserId: string
  messageId: string
  requiresConfirmation?: boolean
  reactions: MessageReaction[]
  resolveReactorName: ResolveReactorName
  /** The thought process of the run that posted this message, reopened after it ended. */
  thoughtProcess?: MessageThoughtProcessAction
  touchActionsOpen?: boolean
  onAddReaction: (messageId: string, emoji: string) => void
  onConfirmDelete: (messageId: string, requiresConfirmation?: boolean) => void
  onReply?: () => void
  onStartEdit: (messageId: string, content: string) => void
}

const stopRowToggle = (
  event:
    | KeyboardEvent<HTMLElement>
    | MouseEvent<HTMLElement>
    | ReactPointerEvent<HTMLElement>,
) => {
  event.stopPropagation()
}

export const ChannelMessageActions = ({
  readOnly = false,
  canDelete,
  canEdit,
  content,
  currentUserId,
  messageId,
  requiresConfirmation,
  reactions,
  resolveReactorName,
  thoughtProcess,
  touchActionsOpen = false,
  onAddReaction,
  onConfirmDelete,
  onReply,
  onStartEdit,
}: ChannelMessageActionsProps) => {
  const { t } = useTranslation('channels')
  const copiedTimer = useRef<number | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(
    () => () => {
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current)
      }
    },
    [],
  )

  const addReaction = (emoji: string) => onAddReaction(messageId, emoji)

  const copyMessage = () => {
    void navigator.clipboard.writeText(content).then(
      () => {
        setCopied(true)
        if (copiedTimer.current !== null) {
          window.clearTimeout(copiedTimer.current)
        }
        copiedTimer.current = window.setTimeout(() => {
          setCopied(false)
        }, 1400)
      },
      () => undefined,
    )
  }

  return (
    <>
      {!readOnly ? <ReactionPills
        currentUserId={currentUserId}
        reactions={reactions}
        resolveReactorName={resolveReactorName}
        onToggle={addReaction}
      /> : null}

      <SharedActionToolbar
        data-testid="message-actions"
        onClick={stopRowToggle}
        onPointerDown={stopRowToggle}
      >
        <SharedActionButton
          aria-label={copied ? t('messageActions.copied') : t('messageActions.copy')}
          onClick={copyMessage}
          title={copied ? t('messageActions.copiedShort') : t('messageActions.copy')}
          type="button"
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </SharedActionButton>
        {!readOnly ? <EmojiReactionButton
          // Reset the touch menu's picker when its owning menu is dismissed.
          key={touchActionsOpen ? 'touch' : 'hover'}
          icon={<Smile aria-hidden="true" />}
          onSelect={addReaction}
          title={t('messageActions.addReaction')}
        /> : null}
        {!readOnly && onReply ? (
          <SharedActionButton
            aria-label={t('messageActions.reply')}
            onClick={onReply}
            title={t('messageActions.reply')}
            type="button"
          >
            <Reply aria-hidden="true" />
          </SharedActionButton>
        ) : null}
        {thoughtProcess ? (
          <SharedActionButton
            aria-label={thoughtProcess.label}
            data-testid="message-thought-process"
            onClick={thoughtProcess.onOpen}
            title={thoughtProcess.label}
            type="button"
          >
            <Brain aria-hidden="true" />
          </SharedActionButton>
        ) : null}
        {!readOnly && canEdit ? (
          <SharedActionButton
            aria-label={t('messageActions.edit')}
            onClick={() => onStartEdit(messageId, content)}
            title={t('messageActions.edit')}
            type="button"
          >
            <Pencil aria-hidden="true" />
          </SharedActionButton>
        ) : null}
        {!readOnly && canDelete ? (
          <SharedActionButton
            aria-label={t('overhaul.deleteMessage')}
            onClick={() => onConfirmDelete(messageId, requiresConfirmation)}
            title={t('overhaul.deleteMessage')}
            type="button"
          >
            <Trash2 aria-hidden="true" />
          </SharedActionButton>
        ) : null}
      </SharedActionToolbar>
    </>
  )
}
