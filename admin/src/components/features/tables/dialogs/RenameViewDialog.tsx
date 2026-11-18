import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../../shared/Dialog'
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
  const inputRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(initialName)
  const [missing, setMissing] = useState(false)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    setMissing(!trimmed)
    if (trimmed) onRename(trimmed)
  }
  return (
    <Dialog initialFocusRef={inputRef} onClose={onClose} open={open} title={t('views.renameTitle')}>
      <form className="grid gap-4" noValidate onSubmit={submit}>
        <FormField error={missing ? common('required') : undefined} id="rename-view-name" label={t('views.name')} required>
          <Input autoComplete="off" onChange={(event) => { setName(event.target.value); setMissing(false) }}
            ref={inputRef} value={name} />
        </FormField>
        {error ? <div className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</div> : null}
        <div className="flex justify-end gap-2 pt-1">
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{common('cancel')}</button>
          <button aria-busy={pending} className="admin-button admin-button-primary" disabled={pending} type="submit">
            {t('views.renameConfirm')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
