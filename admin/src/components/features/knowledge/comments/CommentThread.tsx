import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeAnnotationRecord } from '../../../../facades/knowledge/comment-hooks'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Pill } from '../../../primitives/Pill'
import { UserAvatar } from '../../../shared/UserAvatar'
import { CommentActions } from './CommentActions'
import { CommentComposer } from './CommentComposer'
import type { AuthorResolver } from './useAnnotationAuthors'
import type { AnnotationActions } from './useAnnotationActions'

const when = (iso: string, locale: string): string =>
  new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })

const stop = (event: { stopPropagation: () => void }) => event.stopPropagation()

type RowProps = {
  annotation: KnowledgeAnnotationRecord
  currentUserId?: string
  token: string | null
  resolveAuthor: AuthorResolver
  actions: AnnotationActions
  canResolve: boolean
  readOnly?: boolean
  topLevel: boolean
  onReply: () => void
}

// One comment/note/reply rendered like a channel message: avatar, author, time,
// body, and the hover action bar (reactions + reply/resolve/edit/delete).
const CommentRow = ({
  annotation,
  currentUserId,
  token,
  resolveAuthor,
  actions,
  canResolve,
  readOnly = false,
  topLevel,
  onReply,
}: RowProps) => {
  const { t, i18n } = useTranslation('knowledgeContent')
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(false)
  const author = resolveAuthor(annotation.authorType, annotation.authorId)
  const isOwn = annotation.authorType === 'user' && annotation.authorId === currentUserId
  const resolved = annotation.state === 'resolved'

  return (
    <div
      aria-label={t('commentByActions', { name: author.displayName })}
      className="admin-comment-row admin-msg-row relative"
      data-actions-open={open}
      data-nessie-site-agent-context-only={editing ? undefined : ''}
      data-nessie-site-agent-gestures={editing ? undefined : 'context'}
      onContextMenu={(event) => {
        if (editing || readOnly) return
        if ((event.target as Element).closest(
          'button, a, input, textarea, select, [role="button"], [contenteditable="true"]',
        )) return
        event.preventDefault()
        event.stopPropagation()
        setOpen(true)
      }}
      onKeyDown={(event) => {
        if (editing || readOnly) return
        // Keyboard parity with the touch toggle makes the action bar reachable
        // without turning an ordinary fine-pointer click into sticky state.
        // Only respond when the row itself is focused, never a child control.
        const context = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)
        if ((context || event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
          event.preventDefault()
          setOpen((value) => context || !value)
        }
      }}
      onPointerDown={(event) => {
        if (editing || readOnly) return
        if ((event.target as Element).closest(
          'button, a, input, textarea, select, [role="button"], [contenteditable="true"]',
        )) return
        if (event.pointerType !== 'mouse') setOpen((value) => !value)
      }}
      role="group"
      tabIndex={0}
    >
      <UserAvatar
        avatarAttachmentId={author.avatarAttachmentId}
        avatarUrl={author.avatarUrl}
        displayName={author.displayName}
        size={36}
        token={token}
        userId={author.userId}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-sm font-bold text-[var(--tx)]">{author.displayName}</span>
          {author.isAgent ? (
            <Pill radius="chip" size="sm" tone="muted">
              {t('agent')}
            </Pill>
          ) : null}
          <span className="text-xs text-[color:var(--tx3)]">{when(annotation.createdAt, i18n.language)}</span>
          {annotation.editedAt ? (
            <span className="text-xs text-[color:var(--tx3)]">{t('edited')}</span>
          ) : null}
          {topLevel && resolved ? (
            <span className="text-xs text-[var(--success-text)]">{t('resolved')}</span>
          ) : null}
        </div>
        {editing && !readOnly ? (
          <div className="mt-1" onClick={stop}>
            <CommentComposer
              initialValue={annotation.body}
              onCancel={() => setEditing(false)}
              onSubmit={async (body) => {
                await actions.edit(annotation.id, body)
                setEditing(false)
              }}
              pending={actions.pending}
              submitLabel={t('save')}
            />
          </div>
        ) : (
          <p className="whitespace-pre-wrap text-sm text-[color:var(--tx)]">{annotation.body}</p>
        )}
        {!editing ? <CommentActions
          canModify={isOwn}
          canResolve={canResolve}
          readOnly={readOnly}
          currentUserId={currentUserId}
          onDelete={() => actions.remove(annotation.id)}
          onEdit={() => { setOpen(false); setEditing(true) }}
          onReply={onReply}
          onResolveToggle={() => actions.setState(annotation.id, resolved ? 'open' : 'resolved')}
          onToggleReaction={(emoji) => actions.toggleReaction(annotation.id, emoji)}
          reactions={annotation.reactions}
          resolved={resolved}
          topLevel={topLevel}
        /> : null}
      </div>
    </div>
  )
}

type CommentThreadProps = {
  annotation: KnowledgeAnnotationRecord
  currentUserId?: string
  authorLabel: AuthorResolver
  actions: AnnotationActions
  canResolve: boolean
  readOnly?: boolean
  showAnchorQuote?: boolean
}

// A top-level comment or note plus its replies, in channel-chat style.
export const CommentThread = ({
  annotation,
  currentUserId,
  authorLabel,
  actions,
  canResolve,
  readOnly = false,
  showAnchorQuote,
}: CommentThreadProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { token } = useAuthSession()
  const [replying, setReplying] = useState(false)

  return (
    <div className="relative overflow-visible rounded-md border border-[color:var(--sep)]">
      {showAnchorQuote && annotation.anchor ? (
        <blockquote className="mx-5 mb-1 border-l-2 border-[color:var(--accent)] pl-2 text-xs italic text-[color:var(--tx2)]">
          “{annotation.anchor.quote}”
          {annotation.orphaned ? (
            <span className="ml-2 not-italic text-[color:var(--warning-text)]">{t('orphaned')}</span>
          ) : null}
        </blockquote>
      ) : null}
      <CommentRow
        actions={actions}
        annotation={annotation}
        canResolve={canResolve}
        readOnly={readOnly}
        currentUserId={currentUserId}
        onReply={() => setReplying((value) => !value)}
        resolveAuthor={authorLabel}
        token={token}
        topLevel
      />
      {annotation.replies.length ? (
        <div className="admin-comment-replies ml-7 border-l border-[color:var(--sep)]">
          {annotation.replies.map((reply) => (
            <CommentRow
              actions={actions}
              annotation={reply}
              canResolve={canResolve}
              readOnly={readOnly}
              currentUserId={currentUserId}
              key={reply.id}
              onReply={() => setReplying(true)}
              resolveAuthor={authorLabel}
              token={token}
              topLevel={false}
            />
          ))}
        </div>
      ) : null}
      {replying && !readOnly ? (
        <div className="px-5 py-2" onClick={stop}>
          <CommentComposer
            autoFocus
            onCancel={() => setReplying(false)}
            onSubmit={async (body) => {
              await actions.reply(annotation.id, body)
              setReplying(false)
            }}
            pending={actions.pending}
            placeholder={t('writeReply')}
            submitLabel={t('reply')}
          />
        </div>
      ) : null}
    </div>
  )
}
