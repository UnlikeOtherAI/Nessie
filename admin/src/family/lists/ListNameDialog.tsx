import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { claimError } from '../../lib/claimed-errors'
import { FamilyFormDialog } from '../shell'

/** New list and Rename ask one thing: the list's name. */
export const ListNameDialog = ({ initialName = '', mode, onClose, onSave }: {
  initialName?: string
  mode: 'new' | 'rename'
  onClose: () => void
  onSave: (name: string) => Promise<unknown>
}) => {
  const { t } = useTranslation('family-lists')
  const [name, setName] = useState(initialName)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) { setError(t('name.required')); return }
    setSaving(true)
    setError(null)
    try {
      await onSave(trimmed)
    } catch (failure) {
      claimError(failure)
      setError(t(mode === 'new' ? 'name.createFailed' : 'name.renameFailed'))
      setSaving(false)
    }
  }

  return (
    <FamilyFormDialog
      cancelLabel={t('name.cancel')}
      formId="flist-name-form"
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open
      pending={saving}
      submitLabel={t(mode === 'new' ? 'name.create' : 'name.save')}
      title={t(mode === 'new' ? 'name.newTitle' : 'name.renameTitle')}
    >
      <FormField error={error ?? undefined} id="flist-name" label={t('name.label')} required>
        <Input
          autoComplete="off"
          autoFocus
          maxLength={120}
          onChange={(event) => setName(event.target.value)}
          placeholder={mode === 'new' ? t('name.placeholder') : undefined}
          value={name}
        />
      </FormField>
    </FamilyFormDialog>
  )
}
