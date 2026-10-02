import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { faPaperclip } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Notice } from '../../../primitives/Notice'
import { TaskCommentInput } from './TaskCommentInput'
import { ContextMenu } from '../../../overlays/ContextMenu'
import { useContextMenu } from '../../../overlays/useContextMenu'
import { ComposerAttachments } from '../../channels/ComposerAttachments'
import { useComposerAttachments } from '../../channels/useComposerAttachments'
import { useCreateTaskComment } from '../../../../facades/task-comments/hooks'
import { useUploadTaskFile } from '../../../../facades/knowledge/task-docs-hooks'
import {
  composerAttachmentIdsMatch, composerDraftIsEmpty, emptyComposerDraft,
  reviveComposerDraft, storableComposerAttachments, type ComposerDraft,
} from '../../channels/composer-draft'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { formErrorMessage } from '../../../../facades/forms/form-errors'

type TaskCommentComposerProps = {
  /** Called with the new comment's id once it posted, so the list can bring it into view. */
  onPosted?: (commentId: string) => void
  taskId: string
}

/**
 * The plain comment box, always last: files staged through the chat composer's
 * upload path, documents uploaded into the task's Knowledge home, and Post
 * (or Cmd/Ctrl+Enter). A failed post keeps the text and says why.
 */
export const TaskCommentComposer = ({ onPosted, taskId }: TaskCommentComposerProps) => {
  const { t } = useTranslation('projects')
  // Unsent words survive closing the dialog (docs/navigation/overview.md →
  // "Drafts"), keyed by the ticket; a draft holding a credential is never stored.
  const commentDraft = useDraft<ComposerDraft>(draftKey('task-comment', taskId), {
    initial: emptyComposerDraft,
    isEmpty: composerDraftIsEmpty,
    revive: (stored) => typeof stored === 'string'
      ? reviveComposerDraft({ text: stored, attachments: [] }) : reviveComposerDraft(stored),
  })
  const body = commentDraft.draft.text
  const setBody = (text: string) => commentDraft.setDraft((current) => ({ ...current, text }))
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const attachments = useComposerAttachments()
  const createComment = useCreateTaskComment(taskId)
  const uploadDocument = useUploadTaskFile(taskId)
  const documentInputRef = useRef<HTMLInputElement>(null)
  const attachButtonRef = useRef<HTMLButtonElement>(null)
  const menu = useContextMenu()
  const [documentFile, setDocumentFile] = useState<File | null>(null)
  const [documentError, setDocumentError] = useState<string | null>(null)
  const [documentPct, setDocumentPct] = useState(0)
  const restoreStaged = attachments.restoreStaged
  const draftValue = commentDraft.draft
  const draftRevision = commentDraft.revision
  const setDraft = commentDraft.setDraft
  const restoringAttachments = useRef(false)
  useEffect(() => {
    restoringAttachments.current = true
    restoreStaged(draftValue.attachments)
    // Restore only when the draft hook replaces the draft, never after a keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftRevision, restoreStaged])
  useEffect(() => {
    if (restoringAttachments.current) {
      restoringAttachments.current = false
      return
    }
    const storable = storableComposerAttachments(attachments.staged)
    setDraft((current) => composerAttachmentIdsMatch(current.attachments, storable)
      ? current : { ...current, attachments: storable })
  }, [attachments.staged, setDraft])

  const sendDocument = (file: File) => {
    setDocumentFile(file)
    setDocumentError(null)
    setDocumentPct(0)
    uploadDocument.mutate({ file, onProgress: ({ pct }) => setDocumentPct(pct) }, {
      onError: (cause) => setDocumentError(formErrorMessage(cause, t('comments.documentError'))),
      onSuccess: () => setDocumentFile(null),
    })
  }

  const canPost = body.trim().length > 0 && !attachments.isUploading
    && !attachments.staged.some((file) => file.status === 'error') && !createComment.isPending

  const post = () => {
    if (!canPost) return
    setError(null)
    createComment.mutate(
      {
        body: body.trim(),
        ...(attachments.attachmentIds.length > 0 ? { attachmentIds: attachments.attachmentIds } : {}),
      },
      {
        onError: (cause) => setError(formErrorMessage(cause, t('comments.postError'))),
        onSuccess: (comment) => {
          commentDraft.clear()
          attachments.clearStaged()
          onPosted?.(comment.id)
        },
      },
    )
  }

  return (
    <div className="grid gap-2" data-testid="task-comment-composer">
      <TaskCommentInput
        aria-label={t('comments.comment')}
        disabled={createComment.isPending}
        onChange={setBody}
        onSubmitShortcut={post}
        onPaste={(event) => {
          const files = Array.from(event.clipboardData.files)
          if (files.length > 0) {
            event.preventDefault()
            attachments.addFiles(files)
          }
        }}
        placeholder={t('comments.writePlaceholder')}
        value={body}
      />
      <ComposerAttachments attachments={attachments} />
      <div className="flex items-center justify-between gap-2">
        <button
          className="admin-button admin-button-secondary admin-button-compact gap-1.5"
          aria-expanded={menu.anchor !== null}
          aria-haspopup="menu"
          onClick={(event) => menu.openFor(event.currentTarget)}
          ref={attachButtonRef}
          type="button"
        >
          <FontAwesomeIcon icon={faPaperclip} />
          {t('comments.attach')}
        </button>
        <input
          aria-hidden="true"
          className="hidden"
          data-testid="task-comment-attachment-input"
          multiple
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (files.length > 0) attachments.addFiles(files)
          }}
          ref={fileInputRef}
          tabIndex={-1}
          type="file"
        />
        <button
          className="admin-button admin-button-primary admin-button-compact"
          disabled={!canPost}
          onClick={post}
          type="button"
        >
          {t('comments.post')}
        </button>
      </div>
      <ContextMenu
        anchor={menu.anchor}
        items={[
          { id: 'document', kind: 'item', label: t('comments.attachDocument'),
            disabled: uploadDocument.isPending, onSelect: () => documentInputRef.current?.click() },
          { id: 'attachment', kind: 'item', label: t('comments.attachFile'),
            onSelect: () => fileInputRef.current?.click() },
        ]}
        label={t('comments.attach')}
        layer="modal"
        onClose={menu.close}
        returnFocusRef={attachButtonRef}
      />
      <input
        aria-hidden="true"
        className="hidden"
        data-testid="task-comment-document-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) sendDocument(file)
        }}
        ref={documentInputRef}
        tabIndex={-1}
        type="file"
      />
      {uploadDocument.isPending && documentFile ? (
        <p className="text-xs text-[color:var(--tx3)]" role="status">
          {t('comments.documentProgress', { name: documentFile.name, percent: documentPct })}
        </p>
      ) : null}
      {documentError ? (
        <Notice role="alert" size="sm" tone="danger">
          {documentError}{' '}
          <button className="underline" onClick={() => documentFile && sendDocument(documentFile)} type="button">
            {t('taskDocuments.retry')}
          </button>
        </Notice>
      ) : null}
      {error ? (
        <Notice role="alert" size="sm" tone="danger">
          {error}
        </Notice>
      ) : null}
    </div>
  )
}
