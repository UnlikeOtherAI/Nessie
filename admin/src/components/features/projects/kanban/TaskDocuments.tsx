import { useTaskDocumentLinks } from '../../../../facades/knowledge/task-document-links'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  faFileLines,
  faFolder,
  faLink,
  faPlus,
  faSpinner,
  faTable,
  faUpload,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { iconForFilename } from '../../../shared/file-icons'
import { Input } from '../../../shared/FormControls'
import { Pill } from '../../../primitives/Pill'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { taskDocumentStatusTone } from './task-status-presentation'
import {
  useCreateTaskPage,
  useTaskPages,
  useUploadTaskFile,
} from '../../../../facades/knowledge/task-docs-hooks'
import { useCreateSpreadsheet } from '../../../../facades/knowledge/spreadsheet-hooks'
import { TaskDocumentLinkPicker } from './TaskDocumentLinkPicker'
import { TaskDocumentLinks } from './TaskDocumentLinks'

// Compact "Documents" section shown inside the ticket dialog: the pages bound
// to this task (notes + uploaded files), an inline "New note" affordance, and
// an "Upload file" button. Project tasks enter the existing scoped Project
// Docs surface; a task without a project stays in the global Knowledge home.
// Only rendered once a task exists (edit mode).
export const TaskDocuments = ({
  canEdit = true,
  projectId,
  taskId,
}: {
  /** False for a viewer who reads the ticket only: the list, no create buttons. */
  canEdit?: boolean
  projectId?: string | null
  taskId: string
}) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const pagesQuery = useTaskPages(taskId)
  const linksQuery = useTaskDocumentLinks(taskId)
  const createPage = useCreateTaskPage(taskId)
  const uploadFile = useUploadTaskFile(taskId)

  // The ticket's own "New spreadsheet", beside "New note" — the same doorway
  // the space header carries, so a person never has to leave the ticket to make
  // one. The space is whichever one this task's documents already live in.
  const spaceId = pagesQuery.data?.[0]?.spaceId
  const createSpreadsheet = useCreateSpreadsheet(spaceId)

  const [addingNote, setAddingNote] = useState(false)
  const [linking, setLinking] = useState(false)
  const [addingKind, setAddingKind] = useState<'note' | 'spreadsheet'>('note')
  const [noteTitle, setNoteTitle] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const pages = pagesQuery.data ?? []

  const openPage = (spaceId: string, pageId: string) => {
    const intent = new URLSearchParams({ pageId, spaceId })
    navigate(
      projectId
        ? `/projects/${projectId}/docs?${intent}`
        : `/knowledge-base?${intent}`,
    )
  }

  const submitNote = async () => {
    const trimmed = noteTitle.trim()
    if (!trimmed) {
      setAddingNote(false)
      return
    }
    const created = addingKind === 'spreadsheet' && spaceId
      ? await createSpreadsheet.mutateAsync({ taskId, title: trimmed })
      : await createPage.mutateAsync({ title: trimmed })
    setNoteTitle('')
    setAddingNote(false)
    openPage(created.spaceId, created.id)
  }

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    await uploadFile.mutateAsync({ file })
  }

  return (
    // Directly under the description in the dialog's body group; spacing and
    // the label separate it, never a bordered box (no nesting).
    <section aria-label={t('taskDocuments.title')} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2" data-testid="task-documents">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <SectionLabel as="span" size="sm">{t('taskDocuments.title')}</SectionLabel>
        {canEdit ? <div className="flex min-w-0 max-w-full flex-wrap gap-2">
          <button className="admin-button admin-button-secondary admin-button-compact gap-1.5"
            disabled={linking} onClick={() => setLinking(true)} type="button">
            <FontAwesomeIcon icon={faLink} />{t('taskDocuments.linkExisting')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-compact gap-1.5"
            disabled={uploadFile.isPending}
            onClick={() => fileInputRef.current?.click()}
            type="button"
          >
            <FontAwesomeIcon
              icon={uploadFile.isPending ? faSpinner : faUpload}
              spin={uploadFile.isPending}
            />
            {t('taskDocuments.uploadFile')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-compact gap-1.5"
            data-testid="task-new-spreadsheet"
            disabled={!spaceId}
            onClick={() => {
              setAddingKind('spreadsheet')
              setAddingNote(true)
            }}
            title={spaceId ? undefined : t('taskDocuments.createSpreadsheetDisabled')}
            type="button"
          >
            <FontAwesomeIcon icon={faTable} />
            {t('taskDocuments.newSpreadsheet')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-compact gap-1.5"
            onClick={() => {
              setAddingKind('note')
              setAddingNote(true)
            }}
            type="button"
          >
            <FontAwesomeIcon icon={faPlus} />
            {t('taskDocuments.newNote')}
          </button>
        </div> : null}
        <input
          disabled={!canEdit}
          accept="*"
          className="hidden"
          onChange={(event) => void handleFileChange(event)}
          ref={fileInputRef}
          type="file"
        />
      </div>

      {linking && canEdit ? <TaskDocumentLinkPicker onClose={() => setLinking(false)} taskId={taskId} /> : null}
      <TaskDocumentLinks canEdit={canEdit} taskId={taskId} />

      {addingNote && canEdit ? (
        <div className="flex gap-2">
          <Input
            aria-label={addingKind === 'spreadsheet' ? t('taskDocuments.spreadsheetTitle') : t('taskDocuments.noteTitle')}
            autoFocus
            className="flex-1"
            onChange={(event) => setNoteTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void submitNote()
              } else if (event.key === 'Escape') {
                setAddingNote(false)
                setNoteTitle('')
              }
            }}
            placeholder={addingKind === 'spreadsheet' ? t('taskDocuments.spreadsheetTitlePlaceholder') : t('taskDocuments.noteTitlePlaceholder')}
            value={noteTitle}
          />
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={!noteTitle.trim() || createPage.isPending || createSpreadsheet.isPending}
            onClick={() => void submitNote()}
            type="button"
          >
            {t('taskDocuments.create')}
          </button>
        </div>
      ) : null}

      {pagesQuery.isLoading ? (
        <div className="py-2 text-sm text-[color:var(--tx3)]">{t('taskDocuments.loading')}</div>
      ) : pagesQuery.isError ? (
        <div className="py-2 text-sm text-[color:var(--danger-text)]">
          {t('taskDocuments.loadError')}{' '}
          <button className="underline" onClick={() => void pagesQuery.refetch()} type="button">
            {t('taskDocuments.retry')}
          </button>
        </div>
      ) : pages.length === 0 ? (
        linksQuery.isSuccess && !linksQuery.data.length
          ? <div className="py-2 text-sm text-[color:var(--tx3)]">{t('taskDocuments.empty')}</div> : null
      ) : (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5">
          {pages.map((page) => (
            <button
              className="flex min-h-9 min-w-0 max-w-full items-center gap-2 rounded-md px-2 text-left text-sm text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)]"
              key={page.id}
              onClick={() => openPage(page.spaceId, page.id)}
              type="button"
            >
              <FontAwesomeIcon
                className="h-3.5 w-3.5 flex-shrink-0 text-[color:var(--tx3)]"
                fixedWidth
                icon={
                  page.kind === 'file'
                    ? iconForFilename(page.title)
                    : page.kind === 'folder' ? faFolder : page.kind === 'spreadsheet'
                      ? faTable
                      : faFileLines
                }
              />
              <span className="min-w-0 flex-1 truncate">{page.title}</span>
              <Pill className="shrink-0" size="sm" tone={taskDocumentStatusTone(page.status)}>
                {page.status === 'published'
                  ? t('taskDocuments.status.published')
                  : page.status === 'archived'
                    ? t('taskDocuments.status.archived')
                    : t('taskDocuments.status.draft')}
              </Pill>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
