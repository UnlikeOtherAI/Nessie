import { LoadMoreButton } from '../../../shared/LoadMoreButton'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TaskExternalLinkRecord } from '@nessie/schemas'
import { Notice } from '../../../primitives/Notice'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Skeleton } from '../../../primitives/Skeleton'
import { useAttachmentViewer } from '../../../shared/AttachmentViewer'
import { PROVIDER_LABEL, useProjectSource } from '../../../../facades/board-sources/hooks'
import { useTaskComments } from '../../../../facades/task-comments/hooks'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { TaskCommentComposer } from './TaskCommentComposer'
import { TaskCommentInput } from './TaskCommentInput'
import { usePostSharedComment } from '../../../../facades/task-comments/hooks'
import { TASK_COMMENT_MAX_CHARS } from '@nessie/schemas'
import { TaskCommentRow } from './TaskCommentRow'

type TaskCommentsSectionProps = {
  canComment: boolean
  shareId?: string
  readOnly?: boolean
  externalLink: TaskExternalLinkRecord | null
  projectId: string | null
  taskId: string
}

/** Where a comment made here goes, on a ticket that mirrors a source. */
const AudienceLine = ({
  externalLink,
  projectId,
}: {
  externalLink: TaskExternalLinkRecord
  projectId: string | null
}) => {
  const { t } = useTranslation('projects')
  // Only a read & write source sends the comment anywhere, so only then is
  // there an owner to name.
  const source = useProjectSource(
    projectId ?? undefined,
    externalLink.writeMode === 'read_only' ? undefined : externalLink.sourceId,
  )
  const provider = PROVIDER_LABEL[externalLink.provider]
  const owner = source.data?.connectionOwnerDisplayName ?? t('comments.connectionOwner')
  return (
    <p className="text-xs text-[color:var(--tx3)]">
      {externalLink.writeMode === 'read_only'
        ? t('comments.readOnlyAudience', { provider })
        : t('comments.writeAudience', { provider, owner })}
    </p>
  )
}

/**
 * The ticket's discussion, oldest first with the composer last (ui.md §5.6).
 * `task.activity` refreshes the list, so a colleague's comment arrives
 * without a reload.
 */
export const TaskCommentsSection = ({
  canComment, shareId, readOnly = false, externalLink, projectId, taskId,
}: TaskCommentsSectionProps) => {
  const { t } = useTranslation('projects')
  const { token } = useAuthSession()
  const commentsQuery = useTaskComments(taskId, shareId)
  // Rendered inside the ticket dialog (a modal): see TaskAttachmentsSection.
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token, { blocking: true })
  const listRef = useRef<HTMLUListElement>(null)
  const [justPosted, setJustPosted] = useState<string | null>(null)
  const { comments, total } = commentsQuery

  useEffect(() => {
    if (!justPosted) return
    const row = listRef.current?.querySelector(`[data-comment-id="${justPosted}"]`)
    if (!row) return
    row.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    setJustPosted(null)
  }, [comments, justPosted])

  return (
    <section aria-label={t('comments.title')} className="grid gap-1" data-testid="task-comments">
      <SectionLabel as="span" size="sm">
        {t('comments.title')}{total > 0 ? ` · ${total}` : ''}
      </SectionLabel>

      {commentsQuery.isLoading ? (
        <Skeleton count={3} variant="feed" />
      ) : commentsQuery.isError ? (
        <Notice size="sm" tone="danger">
          {t('comments.loadError')}{' '}
          <button className="underline" onClick={() => void commentsQuery.refetch()} type="button">
            {t('comments.retry')}
          </button>
        </Notice>
      ) : comments.length === 0 ? (
        <p className="py-2 text-sm text-[color:var(--tx3)]">{t('comments.empty')}</p>
      ) : (
        <ul className="grid divide-y divide-[color:var(--sep)]" ref={listRef}>
          {comments.map((comment) => (
            <TaskCommentRow
              comment={readOnly ? { ...comment, viewerCanEdit: false, viewerCanDelete: false } : comment}
              key={comment.id}
              mirrored={Boolean(externalLink)}
              onOpenAttachment={openAttachment}
              taskId={taskId}
            />
          ))}
        </ul>
      )}

      <LoadMoreButton className="justify-self-start text-xs text-[color:var(--tx2)] underline hover:text-[color:var(--tx)]" query={commentsQuery}>
        {commentsQuery.isFetchingNextPage ? t('comments.loading') : t('comments.showMore')}
      </LoadMoreButton>

      {canComment ? (
        <div className="grid gap-2 pt-2">
          {shareId
            ? <SharedCommentComposer onPosted={setJustPosted} shareId={shareId} taskId={taskId} />
            : <TaskCommentComposer onPosted={setJustPosted} taskId={taskId} />}
          {externalLink ? <AudienceLine externalLink={externalLink} projectId={projectId} /> : null}
        </div>
      ) : (
        <p className="pt-2 text-xs text-[color:var(--tx3)]">{t('comments.readOnly')}</p>
      )}
      {attachmentViewer}
    </section>
  )
}

const SharedCommentComposer = ({ shareId, taskId, onPosted }: {
  shareId: string; taskId: string; onPosted: (id: string) => void
}) => {
  const { t } = useTranslation('projects')
  const [body, setBody] = useState('')
  const save = usePostSharedComment(shareId, taskId)
  const post = () => {
    if (!save.isPending && body.trim()) save.mutate(body.trim(), {
      onSuccess: ({ id }) => { setBody(''); onPosted(id) },
    })
  }
  return (
    <div className="grid gap-2">
      <TaskCommentInput aria-label={t('comments.comment')} placeholder={t('comments.writePlaceholder')}
        disabled={save.isPending} value={body} maxLength={TASK_COMMENT_MAX_CHARS}
        onChange={setBody} onSubmitShortcut={post} />
      {save.isError && <Notice size="sm" tone="danger">{t('comments.postError')}</Notice>}
      <button type="button" className="admin-button admin-button-primary justify-self-end"
        onClick={post} disabled={save.isPending || !body.trim()}>{t('comments.post')}</button>
    </div>
  )
}
