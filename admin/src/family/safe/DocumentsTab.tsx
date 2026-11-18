import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faFileLines } from '@fortawesome/free-solid-svg-icons'

import { canViewAttachment, useAttachmentViewer, type ViewableAttachment } from '../../components/shared/AttachmentViewer'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { Dialog } from '../../components/shared/Dialog'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { useRenamePage } from '../../facades/knowledge/finder-hooks'
import { useUploadFileNode, versionDownloadPath } from '../../facades/knowledge/file-hooks'
import {
  useArchiveKnowledgePage,
  useEnsureProjectDocumentsSpace,
  useKnowledgePages,
} from '../../facades/knowledge/hooks'
import { claimError } from '../../lib/claimed-errors'
import { downloadAuthedPath } from '../../lib/uploads'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { KnowledgePageSummary } from '@nessie/schemas'
import { FamilyButton, FamilyEmptyState } from '../shell'
import { safeDocuments } from './safe-model'

/**
 * Documents: the documents space of the parents' project
 * (`POST /api/knowledge-base/projects/:id/documents`), whose members alone
 * read it. Upload makes a file in it, as Docs does; a file opens in the
 * shared viewer, a document or anything it cannot show downloads. Rename and
 * Remove are the documents' own.
 */
export const DocumentsTab = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('family-safe')
  const { token } = useAuthSession()
  const space = useEnsureProjectDocumentsSpace(projectId)
  const spaceId = space.data?.id
  const pages = useKnowledgePages(spaceId)
  const documents = useMemo(() => safeDocuments(pages.data ?? []), [pages.data])
  const upload = useUploadFileNode(spaceId, null)
  const rename = useRenamePage()
  const archive = useArchiveKnowledgePage()
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  const picker = useRef<HTMLInputElement>(null)
  const [renaming, setRenaming] = useState<KnowledgePageSummary | null>(null)
  const [name, setName] = useState('')
  const [removing, setRemoving] = useState<KnowledgePageSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const canWrite = space.data?.canWrite !== false

  if (space.isPending || (spaceId && pages.isPending)) return <p className="fsafe-status" role="status">{t('documents.loading')}</p>
  if (space.isError || pages.isError || !spaceId) {
    return (
      <div className="fsafe-status">
        <p role="alert">{t('documents.error')}</p>
        <FamilyButton onClick={() => void pages.refetch()} tone="quiet">{t('retry')}</FamilyButton>
      </div>
    )
  }

  const open = (page: KnowledgePageSummary) => {
    const version = page.latestVersion
    if (!version) return
    const viewable: ViewableAttachment = {
      downloadPath: versionDownloadPath(page.id, version.id),
      filename: page.title,
      id: version.attachmentId ?? page.id,
      mime: page.mime ?? 'application/octet-stream',
    }
    if (canViewAttachment(viewable)) openAttachment(viewable)
    else void downloadAuthedPath(versionDownloadPath(page.id, version.id), page.title, token)
  }

  return (
    <div className="fsafe-tab">
      {canWrite ? (
        <div className="fsafe-tab-actions">
          <FamilyButton disabled={upload.isPending} onClick={() => picker.current?.click()}>
            {upload.isPending ? t('documents.uploading') : t('documents.upload')}
          </FamilyButton>
          <input
            className="sr-only"
            data-testid="family-safe-upload"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              setError(null)
              upload.mutate({ file }, {
                onError: (failure) => {
                  claimError(failure)
                  setError(t('documents.uploadFailed', { file: file.name }))
                },
              })
            }}
            ref={picker}
            tabIndex={-1}
            type="file"
          />
        </div>
      ) : null}
      {error ? <p className="fsafe-error" role="alert">{error}</p> : null}
      {documents.length === 0 ? (
        <FamilyEmptyState body={t('documents.empty')} helper="clip" />
      ) : (
        <ul aria-label={t('documents.label')} className="fsafe-rows">
          {documents.map((page) => (
            <li className="fsafe-row" key={page.id}>
              <span aria-hidden="true" className="fsafe-row-icon"><FontAwesomeIcon icon={faFileLines} /></span>
              <button className="fsafe-row-main fsafe-row-open" onClick={() => open(page)} type="button">
                <span className="fsafe-row-title">{page.title}</span>
                <span className="fsafe-row-note">{t('documents.open')}</span>
              </button>
              {canWrite ? (
                <div className="fsafe-row-actions">
                  <FamilyButton onClick={() => { setRenaming(page); setName(page.title) }} tone="quiet">{t('documents.rename')}</FamilyButton>
                  <FamilyButton aria-label={t('documents.removeOne', { file: page.title })} onClick={() => setRemoving(page)} tone="quiet">
                    {t('documents.remove')}
                  </FamilyButton>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {attachmentViewer}

      {renaming ? (
        <Dialog
          dismissDisabled={rename.isPending}
          footer={(
            <div className="fsafe-dialog-actions">
              <FamilyButton disabled={rename.isPending} onClick={() => setRenaming(null)} tone="quiet">{t('documents.cancel')}</FamilyButton>
              <FamilyButton disabled={rename.isPending} form="fsafe-rename-form" type="submit">{t('documents.save')}</FamilyButton>
            </div>
          )}
          onClose={() => setRenaming(null)}
          open
          title={t('documents.renameTitle')}
        >
          <form
            id="fsafe-rename-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              const title = name.trim()
              if (!title) return
              rename.mutate({ pageId: renaming.id, revision: renaming.revision, spaceId, title }, {
                onError: (failure) => {
                  claimError(failure)
                  setError(t('documents.renameFailed'))
                  setRenaming(null)
                },
                onSuccess: () => setRenaming(null),
              })
            }}
          >
            <FormField id="fsafe-rename" label={t('documents.name')} required>
              <Input autoFocus maxLength={200} onChange={(event) => setName(event.target.value)} value={name} />
            </FormField>
          </form>
        </Dialog>
      ) : null}
      <ConfirmDialog
        body={<p>{t('documents.removeBody')}</p>}
        cancelLabel={t('documents.keep')}
        confirmLabel={t('documents.remove')}
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (!removing) return
          archive.mutate({ pageId: removing.id }, {
            onError: (failure) => {
              claimError(failure)
              setError(t('documents.removeFailed', { file: removing.title }))
              setRemoving(null)
            },
            onSuccess: () => setRemoving(null),
          })
        }}
        open={removing !== null}
        pending={archive.isPending}
        stackActionsOnPhone
        title={t('documents.removeTitle', { file: removing?.title ?? '' })}
      />
    </div>
  )
}
