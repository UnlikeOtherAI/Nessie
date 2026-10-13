import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { newListNameTaken } from '../add-contacts/add-contacts-model'

/**
 * New list: a name, and what a list is for — the one sentence a person needs
 * before making their first. A name they already use is refused here, where
 * they can still change it. Creating opens the list, so the next thing to do
 * (put people in it) is on screen.
 */
export const NewListDialog = ({ existingNames, onClose, onCreate, open }: {
  /** The names of the lists the person already has. */
  existingNames: readonly string[]
  onClose: () => void
  /** Resolves with the new list's id; rejects when it could not be made. */
  onCreate: (name: string) => Promise<string>
  open: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const taken = newListNameTaken(existingNames.map((existing) => ({ name: existing })), name)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending || !name.trim() || taken) return
    setPending(true)
    setFailed(false)
    try {
      await onCreate(name.trim())
      setName('')
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog description={t('lists.new.lead')} dismissDisabled={pending} onClose={onClose} open={open} title={t('lists.new.title')}>
      <form className="grid gap-4 pt-4" onSubmit={(event) => void submit(event)}>
        <FormField error={taken ? t('lists.new.taken', { name: name.trim() }) : undefined} label={t('lists.new.name')} required>
          <Input
            autoFocus
            disabled={pending}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('lists.new.placeholder')}
            value={name}
          />
        </FormField>
        <FormError>{failed ? t('lists.new.failed') : undefined}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">
            {t('lists.new.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={pending || !name.trim() || taken} type="submit">
            {t(pending ? 'lists.new.creating' : 'lists.new.create')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
