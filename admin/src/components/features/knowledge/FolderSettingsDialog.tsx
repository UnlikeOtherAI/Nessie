import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useRenamePage } from '../../../facades/knowledge/finder-hooks'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { Button } from '../../primitives/Button'
import { Dialog } from '../../shared/Dialog'
import { FormActions } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { isKnowledgeConflict } from './useVersionedAutosave'

type FolderSettingsDialogProps = {
  /** The folder as the Finder holds it now, so a rename elsewhere reaches the field. */
  folder: KnowledgePageRecord
  onClose: () => void
  open: boolean
  spaceId: string
}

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
  const saved = useRef({ revision: folder.revision, title: folder.title })
  const submitted = useRef<string | null>(null)
  const typing = useRef(false)
  const conflicted = useRef(false)

  const autosave = useAutosave<{ title: string }>(async ({ title }) => {
    const result = await rename({ pageId: folder.id, revision: saved.current.revision, spaceId, title })
    saved.current = { revision: result.revision, title: result.title }
    if (submitted.current === title) submitted.current = null
    if (!typing.current && !submitted.current) setName(result.title)
  }, (_patch, failure) => {
    submitted.current = null
    conflicted.current = isKnowledgeConflict(failure, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')
    typing.current = !conflicted.current
    setError(conflicted.current ? common('autosave.conflict')
      : toFormErrors(failure).formError ?? t('renameFolderError'))
  })

  // The Finder optimistically renames its row and rolls that change back
  // on failure. Neither event is a new revision of the folder. A delayed
  // directory refresh must not take back newer words in this field either.
  useEffect(() => {
    if (typing.current || submitted.current) return
    if (folder.revision !== undefined && folder.revision > (saved.current.revision ?? -1)) {
      saved.current = { revision: folder.revision, title: folder.title }
      setName(folder.title)
    } else if (conflicted.current) setName(saved.current.title)
  }, [autosave.state, folder.revision, folder.title])

  if (!open) return null

  const commit = () => {
    const title = name.trim()
    if (!title) return
    typing.current = false
    if (title === (submitted.current ?? saved.current.title)) return
    submitted.current = title
    conflicted.current = false
    setError(null)
    autosave.save({ title })
  }

  return (
    <Dialog onClose={onClose} open={open} title={t('folderSettings')}>
      <div className="grid gap-4">
        <FormField error={name.trim() ? undefined : t('folderNameRequired')} label={t('name')} required>
          <Input
            autoComplete="off"
            autoFocus
            maxLength={240}
            onBlur={() => { if (autosave.state !== 'failed' || !error) commit() }}
            onChange={(event) => {
              typing.current = true
              conflicted.current = false
              setName(event.target.value)
              setError(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit()
            }}
            value={name}
          />
        </FormField>
        <p className="text-sm text-[color:var(--tx3)]">
          {t('folderAccessInherited')}
        </p>
        <FormActions>
          <SaveStatus
            error={error}
            onRetry={conflicted.current || !name.trim() || name.trim() === saved.current.title ? undefined : commit}
            state={autosave.state}
          />
          <Button onClick={onClose} variant="secondary">{t('close')}</Button>
        </FormActions>
      </div>
    </Dialog>
  )
}
