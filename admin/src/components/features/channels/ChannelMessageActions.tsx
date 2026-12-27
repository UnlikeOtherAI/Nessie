import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { Brain, Check, Copy, Link2, MessageSquareDot, Pencil, Reply, Smile, Trash2 } from 'lucide-react'
import { notifyMutationError } from '../../../providers/ToastProvider'
import { useFeedConversation } from './feed-conversation'
import type { MessageDeleteConsequence } from './message-delete'
import type { MenuMessage } from './useFeedMessageMenu'
import type { MessageReaction } from '../../../lib/api-client'
import { EmojiReactionButton } from '../../shared/EmojiReactionButton'
import { SharedActionButton, SharedActionToolbar } from '../../shared/ActionToolbar'
import { ReactionPills, type ResolveReactorName } from './ReactionPills'

/** "View Fin's thought process" on a message a run posted (`postedRunOf`). */
export type MessageThoughtProcessAction = { label: string; onOpen: () => void }

type ChannelMessageActionsProps = {
  /** A projected exchange can be copied, but has no message mutations. */
  menuMessage?: MenuMessage
  readOnly?: boolean
  canDelete: boolean
  canEdit: boolean
  content: string
  currentUserId: string
  messageId: string
  /** What the delete confirmation names beyond "This cannot be undone". */
  deleteConsequence?: MessageDeleteConsequence
  reactions: MessageReaction[]
  resolveReactorName: ResolveReactorName
  /** The thought process of the run that posted this message, reopened after it ended. */
  thoughtProcess?: MessageThoughtProcessAction
  touchActionsOpen?: boolean
  onAddReaction: (messageId: string, emoji: string) => void
  onConfirmDelete: (messageId: string, consequence?: MessageDeleteConsequence) => void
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
  menuMessage, readOnly = false,
  canDelete,
  canEdit,
  content,
  currentUserId,
  messageId,
  deleteConsequence,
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
  const menu = useFeedConversation()?.menu
  const [done, setDone] = useState<'text' | 'link' | 'unread' | null>(null)
  const copied = done === 'text'
  const toolbarAnchor = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const anchor = toolbarAnchor.current
    const row = anchor?.closest('.admin-msg-row')
    const toolbar = anchor?.querySelector<HTMLElement>('.admin-msg-actions')
    if (!touchActionsOpen || !anchor || !row || !toolbar) return

    const fitToolbar = () => {
      const bounds = row.getBoundingClientRect()
      const left = Math.max(bounds.left, 24)
      const right = Math.min(bounds.right, document.documentElement.clientWidth - 24)
      anchor.style.setProperty('--action-row-width', `${Math.max(0, right - left)}px`)
      const room = right - anchor.getBoundingClientRect().left
      toolbar.style.setProperty('--action-offset', `${Math.min(0, room - toolbar.getBoundingClientRect().width)}px`)
    }

    fitToolbar()
    const observer = new ResizeObserver(fitToolbar)
    observer.observe(row)
    observer.observe(anchor)
    observer.observe(toolbar)
    observer.observe(document.documentElement)
    return () => observer.disconnect()
  }, [touchActionsOpen])

  useEffect(
    () => () => {
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current)
      }
    },
    [],
  )

  const addReaction = (emoji: string) => onAddReaction(messageId, emoji)

  const acknowledge = (action: 'text' | 'link' | 'unread') => {
    setDone(action)
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setDone(null), 1400)
  }

  const copyMessage = async (link: boolean) => {
    if (!navigator.clipboard) return notifyMutationError(t('child.call.copyUnavailable'))
    try {
      const text = link && menu && menuMessage ? menu.linkFor(menuMessage) : content
      await navigator.clipboard.writeText(text)
      acknowledge(link ? 'link' : 'text')
    } catch {
      notifyMutationError(t(link ? 'child.call.copyFailed' : 'child.call.copyUnavailable'))
    }
  }

  return (
    <div ref={toolbarAnchor}>
      <ReactionPills
        currentUserId={currentUserId}
        reactions={reactions}
        resolveReactorName={resolveReactorName}
        onToggle={readOnly ? undefined : addReaction}
      />

      <SharedActionToolbar
        data-testid="message-actions"
        onClick={stopRowToggle}
        onPointerDown={stopRowToggle}
      >
        <SharedActionButton
          aria-label={copied ? t('messageActions.copied') : t('messageActions.copy')}
          onClick={() => void copyMessage(false)}
          title={copied ? t('messageActions.copiedShort') : t('messageActions.copy')}
          type="button"
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </SharedActionButton>
        {menu && menuMessage ? <>
          <SharedActionButton aria-label={t(done === 'link' ? 'child.call.linkCopied' : 'messageActions.copyLink')}
            title={t('messageActions.copyLink')}
            type="button" onClick={() => void copyMessage(true)}>
            {done === 'link' ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          </SharedActionButton>
          {menu.canMarkUnread && <SharedActionButton aria-label={t('messageActions.markUnread')}
            title={t('messageActions.markUnread')}
            type="button"
            onClick={() => void menu.markUnread(menuMessage).then(() => acknowledge('unread'), () => undefined)}>
            {done === 'unread' ? <Check aria-hidden="true" /> : <MessageSquareDot aria-hidden="true" />}
          </SharedActionButton>}
        </> : null}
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
            onClick={() => onConfirmDelete(messageId, deleteConsequence)}
            title={t('overhaul.deleteMessage')}
            type="button"
          >
            <Trash2 aria-hidden="true" />
          </SharedActionButton>
        ) : null}
      </SharedActionToolbar>
    </div>
  )
}
