import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { isHttpUrl, normalizeWebAddress } from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useRotateSecret, useUpdateSecret, type SecretRecord } from '../../../facades/secrets/hooks'
import { claimError } from '../../../lib/claimed-errors'
import { Input } from '../../shared/FormControls'
import { FormDialog } from '../../shared/FormDialog'
import { FormField } from '../../shared/FormField'
import { SecretLoginDetailFields, secretNameIsValid } from './CreateSecretDialog'

type Errors = Partial<Record<'name' | 'webAddress', string>>

export const useEditKey = ({ onClose, onSaved, secret }: {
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

  const submit = async ({ name, description, userName, webAddress, note, value }: {
    name: string; description: string; userName: string; webAddress: string; note: string; value: string
  }) => {
    const next: Errors = {}
    const normalizedName = name.trim().toUpperCase()
    const address = normalizeWebAddress(webAddress)
    if (!normalizedName) next.name = t('secrets.keyRequired')
    else if (!secretNameIsValid(normalizedName)) next.name = t('secrets.keyInvalid')
    if (address && !isHttpUrl(address)) next.webAddress = t('secrets.webAddressInvalid')
    setErrors(next)
    if (Object.keys(next).length > 0) return
    setFormError(null)
    try {
      await update.mutateAsync({
        description: description.trim() || null,
        name: normalizedName,
        note: note.trim() || null,
        reference: secret.reference,
        userName: userName.trim() || null,
        webAddress: address || null,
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

  return { t, name, setName, description, setDescription, userName, setUserName, webAddress, setWebAddress,
    note, setNote, value, setValue, errors, formError, nameRef, pending, close, submit }
}

export const EditSecretDialog = (props: Parameters<typeof useEditKey>[0]) => {
  const { secret } = props
  const { t, name, setName, description, setDescription, userName, setUserName, webAddress, setWebAddress,
    note, setNote, value, setValue, errors, formError, nameRef, pending, close, submit } = useEditKey(props)
  return (
    <FormDialog
      autoComplete="off"
      cancelLabel={t('common.cancel')}
      description={t('secrets.editDescription')}
      error={formError}
      initialFocusRef={nameRef}
      noValidate
      onClose={close}
      onSubmit={(event) => {
          event.preventDefault()
          void submit({ name, description, userName, webAddress, note, value })
        }}
      open
      pending={pending}
      pendingLabel={t('common.saving')}
      submitLabel={t('secrets.saveChanges')}
      title={t('secrets.editTitle', { name: secret.name })}
    >
      <FormField error={errors.name} help={t('secrets.keyHelp')} label={t('secrets.secretKey')} required>
        <Input onChange={(e) => setName(e.target.value.toUpperCase())} ref={nameRef} value={name} />
      </FormField>
      <FormField label={t('secrets.description')}>
        <Input maxLength={1_000} onChange={(e) => setDescription(e.target.value)} value={description} />
      </FormField>
      <SecretLoginDetailFields
        note={note}
        noteRows={3}
        onNoteChange={setNote}
        onUserNameChange={setUserName}
        onWebAddressChange={setWebAddress}
        userName={userName}
        webAddress={webAddress}
        webAddressError={errors.webAddress}
      />
      <FormField help={t('secrets.newValueHelp')} label={t('secrets.newValue')}>
        <Input autoComplete="new-password" onChange={(e) => setValue(e.target.value)} spellCheck={false} type="password" value={value} />
      </FormField>
    </FormDialog>
  )
}
