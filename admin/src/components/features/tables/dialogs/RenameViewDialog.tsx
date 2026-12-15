import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'

type RenameViewDialogProps = {
  error: string | null
  initialName: string
  onClose: () => void
  onRename: (name: string) => void
  open: boolean
  pending: boolean
}

/** A saved view's new name. */
export const RenameViewDialog = ({ error, initialName, onClose, onRename, open, pending }: RenameViewDialogProps) => {
  const { t } = useTranslation('tables')
  const { t: common } = useTranslation('common')
  const [name, setName] = useState(initialName)
  const [missing, setMissing] = useState(false)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    setMissing(!trimmed)
    if (trimmed) onRename(trimmed)
  }
  return (
    <FormDialog
      cancelLabel={common('cancel')}
      error={error}
      largeClose={false}
      onClose={onClose}
      onSubmit={submit}
      open={open}
      pending={pending}
      submitLabel={t('views.renameConfirm')}
      title={t('views.renameTitle')}
    >
      <FormField error={missing ? common('required') : undefined} id="rename-view-name" label={t('views.name')} required>
        <Input autoComplete="off" autoFocus onChange={(event) => { setName(event.target.value); setMissing(false) }}
          value={name} />
      </FormField>
    </FormDialog>
  )
}
