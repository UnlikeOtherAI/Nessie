import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'

import { Dialog } from '../../components/shared/Dialog'
import { FormError } from '../../components/shared/FormActions'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { useRenameCommsEndpoint } from '../../facades/comms/meta'

/**
 * **Edit** on an email channel that has no mailbox sign-in to edit: one on a
 * shared Google account, where the name is what there is to change. A channel
 * on an IMAP/SMTP mailbox is renamed in that mailbox's Edit, which holds the
 * rest of its settings too. The button reads the same on both, so every email
 * channel has one doorway. The address is the channel's identity and is shown,
 * not edited.
 */
export const RenameChannel = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const { t: mailT } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const rename = useRenameCommsEndpoint(endpoint.id)
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState(endpoint.label)
  const [error, setError] = useState<string | null>(null)
  const start = () => {
    setLabel(endpoint.label)
    setError(null)
    setOpen(true)
  }
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = label.trim()
    if (!name) {
      setError(commonT('required'))
      return
    }
    if (name === endpoint.label) {
      setOpen(false)
      return
    }
    rename.mutate(name, { onError: () => setError(t('accounts.rename.failed')), onSuccess: () => setOpen(false) })
  }
  return (
    <>
      <button className="admin-button admin-button-secondary admin-button-compact" data-testid="channel-rename"
        onClick={start} type="button">
        {/* The same word every email channel uses: here it edits the one thing there is to edit. */}
        {mailT('edit.button')}
      </button>
      {open ? (
        <Dialog onClose={() => setOpen(false)} open size="md" title={t('accounts.rename.title')}>
          <form className="grid gap-4" noValidate onSubmit={save}>
            <p className="text-sm text-[color:var(--tx2)]">{t('accounts.rename.help', { address: endpoint.address })}</p>
            <FormField label={t('accounts.rename.name')} required>
              <Input maxLength={120} onChange={(event) => { setError(null); setLabel(event.target.value) }}
                required value={label} />
            </FormField>
            <FormError>{error}</FormError>
            <div className="flex flex-wrap gap-2">
              <button className="admin-button admin-button-primary" disabled={rename.isPending} type="submit">
                {commonT(rename.isPending ? 'saving' : 'save')}
              </button>
              <button className="admin-button admin-button-secondary" onClick={() => setOpen(false)} type="button">
                {commonT('cancel')}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </>
  )
}
