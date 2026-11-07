import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Pencil, Reply, RotateCcw, Smile, ThumbsUp, Trash2 } from 'lucide-react'
import type { KnowledgeAnnotationReaction } from '../../../../facades/knowledge/comment-hooks'
import { EmojiReactionButton } from '../../../shared/EmojiReactionButton'
import { SharedActionButton, SharedActionToolbar } from '../../../shared/ActionToolbar'

const THUMBS_UP = '\u{1F44D}'

type CommentActionsProps = {
  reactions: KnowledgeAnnotationReaction[]
  currentUserId?: string
  canModify: boolean
  canResolve: boolean
  readOnly?: boolean
  topLevel: boolean
  resolved: boolean
  onToggleReaction: (emoji: string) => void
  onReply: () => void
  onResolveToggle: () => void
  onEdit: () => void
  onDelete: () => void
}

// Hover action bar + reaction pills for a comment/note row, matching the channel
// message chrome (reaction-pill / admin-msg-actions) but adding Reply + Resolve.
export const CommentActions = ({
  reactions,
  currentUserId,
  canModify,
  canResolve,
  readOnly = false,
  topLevel,
  resolved,
  onToggleReaction,
  onReply,
  onResolveToggle,
  onEdit,
  onDelete,
}: CommentActionsProps) => {
  const { t } = useTranslation('knowledgeContent')
  const reactionSummary = useMemo(() => {
    const counts = new Map<string, { count: number; emoji: string; reactedByMe: boolean }>()
    for (const reaction of reactions) {
      const summary = counts.get(reaction.emoji) ?? { count: 0, emoji: reaction.emoji, reactedByMe: false }
      summary.count += 1
      summary.reactedByMe ||= Boolean(currentUserId) && reaction.userId === currentUserId
      counts.set(reaction.emoji, summary)
    }
    return Array.from(counts.values())
  }, [currentUserId, reactions])

  const react = (emoji: string) => onToggleReaction(emoji)

  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation()

  return (
    <>
      {reactionSummary.length > 0 ? (
        <div className="mt-1 flex flex-wrap gap-1" onClick={stop}>
          {reactionSummary.map(({ count, emoji, reactedByMe }) => (
            <button
              key={emoji}
              disabled={readOnly}
              aria-pressed={reactedByMe}
              className={reactedByMe ? 'reaction-pill reaction-pill-active' : 'reaction-pill'}
              onClick={() => react(emoji)}
              type="button"
            >
              {emoji}
              {count > 1 ? ` ${count}` : ''}
            </button>
          ))}
        </div>
      ) : null}

      {!readOnly ? <SharedActionToolbar onClick={stop} onPointerDown={stop}>
        <SharedActionButton
          aria-label={t('addThumbsUpReaction')}
          onClick={() => react(THUMBS_UP)}
          title={t('thumbsUp')}
          type="button"
        >
          <ThumbsUp aria-hidden="true" size={16} strokeWidth={1.8} />
        </SharedActionButton>
        <EmojiReactionButton
          icon={<Smile aria-hidden="true" size={16} strokeWidth={1.8} />}
          onSelect={react}
          title={t('addReaction')}
        />
        {topLevel ? (
          <SharedActionButton
            aria-label={t('reply')}
            onClick={onReply}
            title={t('reply')}
            type="button"
          >
            <Reply aria-hidden="true" size={16} strokeWidth={1.8} />
          </SharedActionButton>
        ) : null}
        {topLevel && canResolve ? (
          <SharedActionButton
            aria-label={resolved ? t('reopen') : t('resolve')}
            onClick={onResolveToggle}
            title={resolved ? t('reopen') : t('resolve')}
            type="button"
          >
            {resolved ? (
              <RotateCcw aria-hidden="true" size={16} strokeWidth={1.8} />
            ) : (
              <Check aria-hidden="true" size={16} strokeWidth={1.8} />
            )}
          </SharedActionButton>
        ) : null}
        {canModify ? (
          <SharedActionButton
            aria-label={t('edit')}
            onClick={onEdit}
            title={t('edit')}
            type="button"
          >
            <Pencil aria-hidden="true" size={16} strokeWidth={1.8} />
          </SharedActionButton>
        ) : null}
        {canModify ? (
          <SharedActionButton
            aria-label={t('delete')}
            onClick={onDelete}
            title={t('delete')}
            type="button"
          >
            <Trash2 aria-hidden="true" size={16} strokeWidth={1.8} />
          </SharedActionButton>
        ) : null}
      </SharedActionToolbar> : null}
    </>
  )
}
