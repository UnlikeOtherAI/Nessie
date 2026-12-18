import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { MarkdownEditor } from '../../../shared/markdown-editor/MarkdownEditor'
import { MessageMarkdown } from '../../../shared/MessageMarkdown'
import { useTaskImageUpload } from '../../../../facades/task-attachments/hooks'
import type { UploadProgress } from '../../../../lib/upload-xhr'

type TaskDescriptionFieldProps = {
  /** Readers expand Markdown; editors expand the rich editor. */
  canEdit: boolean
  /** Images picked before creation ride the eventual create request. */
  createMode: boolean
  disabled?: boolean
  onChange: (markdown: string) => void
  /** Done: the editor closes, and an open ticket's waiting description is saved now. */
  onDone?: () => void
  /**
   * Create mode only — an image uploaded before the ticket exists rides the
   * create call's `attachmentIds`, so the dialog keeps its id.
   */
  onPendingAttachment?: (attachmentId: string) => void
  onUploadBatchChange?: (delta: 1 | -1) => void
  /** Edit mode: an image is linked to this ticket the moment its bytes land. */
  taskId?: string
  uploadsPending?: boolean
  value: string
}

const readViewClass = [
  'min-w-0 rounded-md px-2 py-1.5 -mx-2',
  'hover:bg-[color:var(--overlay-weak)]',
].join(' ')

/**
 * The description, in full. A person who may edit it opens the rich editor
 * with *Edit* or by clicking the text (a link in it is followed instead); a
 * reader sees the Markdown. An empty description a person may edit shows the
 * editor from the start, since writing it is the only thing to do there;
 * *Done* is offered once they type.
 *
 * Nothing is cut short: a long description makes the ticket scroll, so the
 * whole of it is read on opening. On an open ticket the text saves when typing
 * rests, and *Done* sends what is still waiting; a new ticket's description
 * goes with Create task. Images upload as they are dropped, because a file is
 * not a keystroke, and in edit mode land on the ticket straight away.
 */
export const TaskDescriptionField = ({
  canEdit,
  createMode,
  disabled,
  onChange,
  onDone,
  onPendingAttachment,
  onUploadBatchChange,
  taskId,
  uploadsPending,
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
  const showEditor = canEdit && (editing || resting)

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <SectionLabel as="span" size="sm">{t('taskDescription.title')}</SectionLabel>
        {showEditor && !resting ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={disabled || uploadsPending}
            onClick={() => {
              setEditing(false)
              onDone?.()
            }}
            type="button"
          >
            {t('taskDescription.done')}
          </button>
        ) : canEdit && !showEditor ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            data-testid="task-description-edit"
            onClick={() => setEditing(true)}
            type="button"
          >
            {t('taskDescription.edit')}
          </button>
        ) : null}
      </div>

      {showEditor ? (
        <MarkdownEditor
          ariaLabel={t('taskDescription.title')}
          autoFocus={editing}
          disabled={disabled}
          onChange={(markdown) => {
            // Typing into the resting editor keeps it open once the text is no longer empty.
            setEditing(true)
            onChange(markdown)
          }}
          onUploadBatchChange={onUploadBatchChange}
          onUploadImage={uploadImage}
          placeholder={t('taskDescription.placeholder')}
          value={value}
        />
      ) : (
        // Clicking the text is a mouse shortcut to *Edit*; the button is the
        // keyboard's way in, so the text stays an ordinary region with its links.
        <div
          className={`${readViewClass}${canEdit ? ' cursor-text' : ''}`}
          data-testid="task-description-read"
          onClick={canEdit ? (event) => {
            if ((event.target as HTMLElement).closest('a, button')) return
            setEditing(true)
          } : undefined}
        >
          {value.trim() ? (
            <MessageMarkdown renderInlineText={(text) => text} resolveAttachmentImages>
              {value}
            </MessageMarkdown>
          ) : (
            <p className="text-sm text-[color:var(--tx3)]">{t('taskDescription.empty')}</p>
          )}
        </div>
      )}
    </div>
  )
}
