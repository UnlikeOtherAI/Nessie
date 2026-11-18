import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../components/shared/Dialog'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { claimError } from '../../lib/claimed-errors'
import { FamilyButton } from '../shell'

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
    if (!trimmed) {
      setError(t('name.required'))
      return
    }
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
    <Dialog
      dismissDisabled={saving}
      footer={(
        <div className="flist-sheet-actions">
          <FamilyButton disabled={saving} onClick={onClose} tone="quiet">{t('name.cancel')}</FamilyButton>
          <FamilyButton disabled={saving} form="flist-name-form" type="submit">
            {t(mode === 'new' ? 'name.create' : 'name.save')}
          </FamilyButton>
        </div>
      )}
      onClose={onClose}
      open
      title={t(mode === 'new' ? 'name.newTitle' : 'name.renameTitle')}
    >
      <form id="flist-name-form" noValidate onSubmit={(event) => void submit(event)}>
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
      </form>
    </Dialog>
  )
}
