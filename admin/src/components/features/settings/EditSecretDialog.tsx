import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { SECRET_FIELD_LIMITS, isHttpUrl, normalizeWebAddress } from '@nessie/schemas'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useRotateSecret, useUpdateSecret, type SecretRecord } from '../../../facades/secrets/hooks'
import { claimError } from '../../../lib/claimed-errors'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'

type Errors = Partial<Record<'name' | 'webAddress', string>>

const NAME = /^[A-Z][A-Z0-9_]*$/

/**
 * Edit a key: its name, description and login details
 * (`PATCH /api/v1/workflows/secrets/:reference`), and — only when typed — a new value
 * (`POST …/rotate`). Offered on a row the viewer may manage. The value field
 * lives only in this dialog's state and is cleared on every close.
 */
export const EditSecretDialog = ({ onClose, onSaved, secret }: {
  onClose: () => void
  onSaved: () => void
  secret: SecretRecord
}) => {
  const { t } = useTranslation('settings')
  const update = useUpdateSecret()
  const rotate = useRotateSecret()
  const [name, setName] = useState(secret.name)
  const [description, setDescription] = useState(secret.description ?? '')
  const [userName, setUserName] = useState(secret.userName ?? '')
  const [webAddress, setWebAddress] = useState(secret.webAddress ?? '')
  const [note, setNote] = useState(secret.note ?? '')
  const [value, setValue] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const pending = update.isPending || rotate.isPending

  const close = () => {
    setValue('')
    rotate.reset()
    onClose()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Errors = {}
    const normalizedName = name.trim().toUpperCase()
    const address = normalizeWebAddress(webAddress)
    if (!normalizedName) next.name = t('secrets.keyRequired')
    else if (!NAME.test(normalizedName)) next.name = t('secrets.keyInvalid')
    if (address && !isHttpUrl(address)) next.webAddress = t('secrets.webAddressInvalid')
    setErrors(next)
    if (Object.keys(next).length > 0) return
    setFormError(null)
    try {
      await update.mutateAsync({
        description: description.trim() || null, name: normalizedName, note: note.trim() || null,
        reference: secret.reference, userName: userName.trim() || null, webAddress: address || null,
      })
      if (value) await rotate.mutateAsync({ reference: secret.reference, value })
      setValue('')
      onSaved()
    } catch (caught) {
      claimError(caught)
      setValue('')
      if (caught instanceof ApiClientError && caught.code === 'SECRET_NAME_TAKEN') setErrors({ name: t('secrets.nameTaken') })
      else setFormError(formErrorMessage(caught, t('secrets.updateFailed')))
    }
  }

  return (
    <Dialog
      description={t('secrets.editDescription')}
      dismissDisabled={pending}
      initialFocusRef={nameRef}
      onClose={close}
      open
      title={t('secrets.editTitle', { name: secret.name })}
    >
      <form autoComplete="off" className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <FormField error={errors.name} help={t('secrets.keyHelp')} label={t('secrets.secretKey')} required>
          <Input onChange={(event) => setName(event.target.value.toUpperCase())} ref={nameRef} value={name} />
        </FormField>
        <FormField label={t('secrets.description')}>
          <Input maxLength={1_000} onChange={(event) => setDescription(event.target.value)} value={description} />
        </FormField>
        <FormField label={t('secrets.userName')}>
          <Input maxLength={SECRET_FIELD_LIMITS.userName} onChange={(event) => setUserName(event.target.value)}
            value={userName} />
        </FormField>
        <FormField error={errors.webAddress} label={t('secrets.webAddress')}>
          <Input inputMode="url" maxLength={SECRET_FIELD_LIMITS.webAddress} onChange={(event) => setWebAddress(event.target.value)}
            placeholder="example.com" value={webAddress} />
        </FormField>
        <FormField label={t('secrets.note')}>
          <Textarea maxLength={SECRET_FIELD_LIMITS.note} onChange={(event) => setNote(event.target.value)} rows={3}
            value={note} />
        </FormField>
        <FormField help={t('secrets.newValueHelp')} label={t('secrets.newValue')}>
          <Input autoComplete="new-password" onChange={(event) => setValue(event.target.value)} spellCheck={false}
            type="password" value={value} />
        </FormField>
        <FormError>{formError}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={pending} onClick={close} type="button">
            {t('common.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={pending} type="submit">
            {pending ? t('common.saving') : t('secrets.saveChanges')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
