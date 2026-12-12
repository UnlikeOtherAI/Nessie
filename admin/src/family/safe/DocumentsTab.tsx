import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faFileLines } from '@fortawesome/free-solid-svg-icons'
import type { KnowledgePageSummary } from '@nessie/schemas'

import { canViewAttachment, useAttachmentViewer, type ViewableAttachment } from '../../components/shared/AttachmentViewer'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { QueryState } from '../../components/shared/QueryState'
import { useUploadFileNode, versionDownloadPath } from '../../facades/knowledge/file-hooks'
import { useRenamePage } from '../../facades/knowledge/finder-hooks'
import {
  useArchiveKnowledgePage, useEnsureProjectDocumentsSpace, useKnowledgePages,
} from '../../facades/knowledge/hooks'
import { claimError } from '../../lib/claimed-errors'
import { downloadAuthedPath } from '../../lib/uploads'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyEmptyState, FamilyFormDialog } from '../shell'
import { safeDocuments } from './safe-model'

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

  const open = (page: KnowledgePageSummary) => {
    const version = page.latestVersion
    if (!version) return
    const viewable: ViewableAttachment = {
      downloadPath: versionDownloadPath(page.id, version.id),
      filename: page.title, id: version.attachmentId ?? page.id,
      mime: page.mime ?? 'application/octet-stream',
    }
    if (canViewAttachment(viewable)) openAttachment(viewable)
    else void downloadAuthedPath(versionDownloadPath(page.id, version.id), page.title, token)
  }

  return (
    <QueryState
      errorLabel={t('documents.error')}
      loadingLabel={t('documents.loading')}
      query={{
        isError: space.isError || pages.isError || (!space.isPending && !spaceId),
        isLoading: space.isPending || Boolean(spaceId && pages.isPending),
        refetch: () => void pages.refetch(),
      }}
    >
      {() => (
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
                    onError: (failure) => { claimError(failure); setError(t('documents.uploadFailed', { file: file.name })) },
                  })
                }}
                ref={picker} tabIndex={-1} type="file"
              />
            </div>
          ) : null}
          {error ? <p className="family-error" role="alert">{error}</p> : null}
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

          {renaming && spaceId ? (
            <FamilyFormDialog
              cancelLabel={t('documents.cancel')}
              formId="fsafe-rename-form"
              onClose={() => setRenaming(null)}
              onSubmit={(event) => {
                event.preventDefault()
                const title = name.trim()
                if (!title) return
                rename.mutate({ pageId: renaming.id, revision: renaming.revision, spaceId, title }, {
                  onError: (failure) => { claimError(failure); setError(t('documents.renameFailed')); setRenaming(null) },
                  onSuccess: () => setRenaming(null),
                })
              }}
              open
              pending={rename.isPending}
              submitLabel={t('documents.save')}
              title={t('documents.renameTitle')}
            >
              <FormField id="fsafe-rename" label={t('documents.name')} required>
                <Input autoFocus maxLength={200} onChange={(event) => setName(event.target.value)} value={name} />
              </FormField>
            </FamilyFormDialog>
          ) : null}
          <ConfirmMutationDialog
            body={<p>{t('documents.removeBody')}</p>}
            cancelLabel={t('documents.keep')}
            confirmLabel={t('documents.remove')}
            errorFallback={t('documents.removeFailed', { file: removing?.title ?? '' })}
            mutation={archive}
            onClose={() => setRemoving(null)}
            open={removing !== null}
            stackActionsOnPhone
            title={t('documents.removeTitle', { file: removing?.title ?? '' })}
            variables={removing ? { pageId: removing.id } : null}
          />
        </div>
      )}
    </QueryState>
  )
}
