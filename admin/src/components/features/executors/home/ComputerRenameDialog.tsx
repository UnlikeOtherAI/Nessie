import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

type ComputerRenameDialogProps = {
  error: string | null
  name: string
  onClose: () => void
  onSave: (name: string) => void
  open: boolean
  pending: boolean
}

/** The computer's name as Nessie shows it; the computer itself keeps its own. */
export const ComputerRenameDialog = ({ error, name, onClose, onSave, open, pending }: ComputerRenameDialogProps) => {
  const { t } = useTranslation('computerPage')
  const [value, setValue] = useState(name)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) setValue(name) }, [name, open])
  const next = value.trim()
  return (
    <Dialog description={t('rename.description')} dismissDisabled={pending} initialFocusRef={field} onClose={onClose}
      open={open} title={t('rename.title')}>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault()
        if (next && next !== name) onSave(next)
      }}>
        <FormField label={t('rename.label')}>
          <Input maxLength={120} onChange={(event) => setValue(event.target.value)} ref={field} value={value} />
        </FormField>
        <FormError>{error}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">
            {t('rename.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={pending || !next || next === name} type="submit">
            {t('rename.save')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
