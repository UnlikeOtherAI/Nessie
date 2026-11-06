import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { MarkdownEditor } from '../../../shared/markdown-editor/MarkdownEditor'
import { MessageMarkdown } from '../../../shared/MessageMarkdown'
import { useTaskImageUpload } from '../../../../facades/task-attachments/hooks'
import type { UploadProgress } from '../../../../lib/upload-xhr'
import { markdownToPlainText } from './markdown-excerpt'

type TaskDescriptionFieldProps = {
  /** Readers expand Markdown; editors expand the rich editor. */
  canEdit: boolean
  /** Images picked before creation ride the eventual create request. */
  createMode: boolean
  onChange: (markdown: string) => void
  /** Done: the editor closes, and an open ticket's waiting description is saved now. */
  onDone?: () => void
  /**
   * Create mode only — an image uploaded before the ticket exists rides the
   * create call's `attachmentIds`, so the dialog keeps its id.
   */
  onPendingAttachment?: (attachmentId: string) => void
  /** Edit mode: an image is linked to this ticket the moment its bytes land. */
  taskId?: string
  value: string
}

const readViewClass = [
  'min-h-8 min-w-0 cursor-text rounded-md px-2 py-1.5 -mx-2',
  'hover:bg-[color:var(--overlay-weak)] focus-visible:outline-2',
  'focus-visible:outline-[color:var(--accent)]',
].join(' ')

/**
 * A single-line description excerpt opens the rich editor, or Markdown for readers.
 * An empty description a person may edit shows the editor from the start, since
 * writing it is the only thing to do there; *Done* is offered once they type.
 *
 * The toggle is a view switch: *Done* goes back to the compact excerpt. On an
 * open ticket the text saves when typing rests, and *Done* sends what is still
 * waiting; a new ticket's description goes with Create task. Images upload as
 * they are dropped, because a file is not a keystroke, and in edit mode land
 * on the ticket straight away.
 */
export const TaskDescriptionField = ({
  canEdit,
  createMode,
  onChange,
  onDone,
  onPendingAttachment,
  taskId,
  value,
}: TaskDescriptionFieldProps) => {
  const { t } = useTranslation('projects')
  const [editing, setEditing] = useState(false)
  const uploadToTicket = useTaskImageUpload(createMode ? undefined : taskId)
  const uploadImage = useCallback(
    async (file: File, onProgress?: (progress: UploadProgress) => void) => {
      const uploaded = await uploadToTicket(file, onProgress)
      if (createMode) onPendingAttachment?.(uploaded.id)
      return uploaded
    },
    [createMode, onPendingAttachment, uploadToTicket],
  )

  const resting = canEdit && !editing && !value.trim()
  const open = editing || resting
  const excerpt = markdownToPlainText(value).replace(/\s+/g, ' ').trim()
  const startEditing = () => {
    setEditing(true)
  }

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <SectionLabel as="span" size="sm">{t('taskDescription.title')}</SectionLabel>
        {open && !resting ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => {
              setEditing(false)
              onDone?.()
            }}
            type="button"
          >
            {t('taskDescription.done')}
          </button>
        ) : null}
      </div>

      {open && canEdit ? (
        <MarkdownEditor
          ariaLabel={t('taskDescription.title')}
          autoFocus={editing}
          onChange={(markdown) => {
            // Typing into the resting editor keeps it open once the text is no longer empty.
            setEditing(true)
            onChange(markdown)
          }}
          onUploadImage={uploadImage}
          placeholder={t('taskDescription.placeholder')}
          value={value}
        />
      ) : (
        <div
          aria-label={canEdit ? t('taskDescription.selectToEdit') : t('taskDescription.title')}
          aria-expanded={open}
          className={readViewClass}
          data-testid="task-description-read"
          onClick={(event) => {
            // A link in the text is followed, not turned into an edit.
            if (open || (event.target as HTMLElement).closest('a')) return
            startEditing()
          }}
          onKeyDown={(event) => {
            if (!['Enter', ' '].includes(event.key) || event.target !== event.currentTarget) return
            event.preventDefault()
            startEditing()
          }}
          role={open ? undefined : 'button'}
          tabIndex={open ? undefined : 0}
        >
          {open && value.trim() ? (
            <MessageMarkdown renderInlineText={(text) => text} resolveAttachmentImages>
              {value}
            </MessageMarkdown>
          ) : (
            <p className="truncate text-sm text-[color:var(--tx3)]">{excerpt || t(value.trim() ? 'taskDescription.title' : 'taskDescription.empty')}</p>
          )}
        </div>
      )}
    </div>
  )
}
