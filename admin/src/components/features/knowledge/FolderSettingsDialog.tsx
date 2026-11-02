import { ApiClientError } from '@nessie/client-core'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useRenamePage } from '../../../facades/knowledge/finder-hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { Dialog } from '../../shared/Dialog'
import { FormActions } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'

type FolderSettingsDialogProps = {
  /** The folder as the Finder holds it now, so a rename elsewhere reaches the field. */
  folder: KnowledgePageRecord
  onClose: () => void
  open: boolean
  spaceId: string
}

const isRevisionConflict = (error: unknown) =>
  error instanceof ApiClientError && error.code === 'KNOWLEDGE_PAGE_REVISION_CONFLICT'

/**
 * Settings for the folder the Finder is standing in, not its containing space:
 * its name, which saves when it is left or Enter is pressed, and where its
 * access comes from. A rename carries the revision it was read at; when
 * somebody else renamed the folder meanwhile, the field takes their name and
 * the line says so. Close is the only button.
 */
export const FolderSettingsDialog = ({
  folder,
  onClose,
  open,
  spaceId,
}: FolderSettingsDialogProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const { mutateAsync: rename } = useRenamePage()
  const [name, setName] = useState(folder.title)
  const [error, setError] = useState<string | null>(null)
  // The revision the next rename is made against: the folder as read, then each rename that landed.
  const revision = useRef(folder.revision)
  const conflicted = useRef(false)

  useEffect(() => {
    if (open) setError(null)
  }, [folder.id, open])
  // The folder as stored — at opening, after a rename lands, or renamed by
  // somebody else — is what the field shows and what the next rename builds on.
  useEffect(() => {
    setName(folder.title)
    revision.current = folder.revision
  }, [folder.revision, folder.title])

  const autosave = useAutosave<{ title: string }>(async ({ title }) => {
    const saved = await rename({ pageId: folder.id, revision: revision.current, spaceId, title })
    revision.current = saved.revision
  }, (_patch, failure) => {
    conflicted.current = isRevisionConflict(failure)
    setError(conflicted.current ? common('autosave.conflict')
      : toFormErrors(failure).formError ?? t('renameFolderError'))
  })

  if (!open) return null

  const commit = () => {
    const title = name.trim()
    // An empty name is held: the folder keeps the one it has.
    if (title && title !== folder.title) autosave.save({ title })
  }

  return (
    <Dialog onClose={onClose} open={open} title={t('folderSettings')}>
      <div className="grid gap-4">
        <FormField error={name.trim() ? undefined : t('folderNameRequired')} label={t('name')} required>
          <Input
            autoComplete="off"
            autoFocus
            onBlur={commit}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
            onKeyDown={(event) => { if (event.key === 'Enter') commit() }}
            value={name}
          />
        </FormField>
        <p className="text-sm text-[color:var(--tx3)]">
          {t('folderAccessInherited')}
        </p>
        <FormActions>
          <SaveStatus
            error={error}
            onRetry={conflicted.current ? undefined : autosave.retry}
            state={autosave.state}
          />
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('close')}
          </button>
        </FormActions>
      </div>
    </Dialog>
  )
}
