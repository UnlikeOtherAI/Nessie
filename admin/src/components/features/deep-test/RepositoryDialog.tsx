import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { FormDialog } from '../../shared/FormDialog'
import type { RepositoryInput, ReviewProject } from '../../../lib/deep-test-model'
import { useRepositoryForm } from './repository-form'
import { RepositoryFormFields } from './RepositoryFields'

/**
 * Changing the repository a project has reviewed, or giving DeepTest a token that works again: a review
 * that stopped because its access was refused carries on by itself once this is saved.
 */
export const RepositoryDialog = ({ onClose, onSave, project }: {
  onClose: () => void
  onSave: (repository: RepositoryInput) => Promise<void>
  project: ReviewProject
}) => {
  const { t } = useTranslation('deepTest')
  const form = useRepositoryForm(project)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (!form.ready || busy) return
    setBusy(true)
    setError(null)
    try {
      await onSave(form.input)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('repository.saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormDialog cancelLabel={t('cancel')} description={t('repository.editText')} error={error} onClose={onClose}
      onSubmit={(event) => { event.preventDefault(); void save() }} open pending={busy} size="lg"
      submitDisabled={!form.ready} submitLabel={t('repository.save')} title={t('repository.editTitle')}>
      <RepositoryFormFields disabled={busy} form={form} />
    </FormDialog>
  )
}
