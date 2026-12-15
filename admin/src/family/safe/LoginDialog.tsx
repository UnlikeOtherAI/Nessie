import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { SECRET_FIELD_LIMITS, isHttpUrl, normalizeWebAddress } from '@nessie/schemas'

import { Input, Textarea } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { useCreateSecret, useRotateSecret, useUpdateSecret } from '../../facades/secrets/hooks'
import { claimError } from '../../lib/claimed-errors'
import { FamilyFormDialog } from '../shell'
import { loginSecretName, type SafeLogin } from './safe-model'

const failureKey = (error: unknown): string =>
  error instanceof ApiClientError && error.code === 'SECRETS_NOT_CONFIGURED' ? 'login.notConfigured' : 'login.failed'

type Errors = { for?: string; password?: string; url?: string; form?: string }

export const LoginDialog = ({ login, onClose, projectId }: {
  login: SafeLogin | null; onClose: () => void; projectId: string
}) => {
  const { t } = useTranslation('family-safe')
  const create = useCreateSecret()
  const update = useUpdateSecret()
  const rotate = useRotateSecret()
  const [forWhat, setForWhat] = useState(login?.for ?? '')
  const [userName, setUserName] = useState(login?.userName ?? '')
  const [url, setUrl] = useState(login?.webAddress ?? '')
  const [note, setNote] = useState(login?.note ?? '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const saving = create.isPending || update.isPending || rotate.isPending

  const close = () => {
    setPassword(''); create.reset(); rotate.reset(); onClose()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Errors = {}
    const webAddress = normalizeWebAddress(url)
    if (!forWhat.trim()) next.for = t('login.forRequired')
    if (!login && !password) next.password = t('login.passwordRequired')
    if (webAddress && !isHttpUrl(webAddress)) next.url = t('login.urlInvalid')
    setErrors(next)
    if (Object.keys(next).length > 0) return
    const details = { note: note.trim() || null, userName: userName.trim() || null, webAddress: webAddress || null }
    try {
      if (!login) {
        await create.mutateAsync({
          ...details, description: forWhat.trim(), name: loginSecretName(forWhat),
          scopeId: projectId, scopeType: 'project', value: password,
        })
      } else {
        await update.mutateAsync({ ...details, description: forWhat.trim(), reference: login.reference })
        if (password) await rotate.mutateAsync({ reference: login.reference, value: password })
      }
      close()
    } catch (failure) {
      claimError(failure)
      setPassword('')
      setErrors({ form: t(failureKey(failure)) })
    }
  }

  return (
    <FamilyFormDialog
      autoComplete="off"
      cancelLabel={t('login.cancel')}
      error={errors.form ? <p className="family-error" role="alert">{errors.form}</p> : null}
      formId={login ? 'fsafe-edit-form' : 'fsafe-login-form'}
      onClose={close}
      onSubmit={(event) => void submit(event)}
      open
      pending={saving}
      submitLabel={login ? t('login.saveChanges') : t('login.save')}
      title={login ? t('login.editTitle', { login: login.for }) : t('login.addTitle')}
    >
      <FormField error={errors.for} id="fsafe-login-for" label={t('login.for')} required>
        <Input autoFocus maxLength={120} onChange={(event) => setForWhat(event.target.value)}
          placeholder={t('login.forPlaceholder')} value={forWhat} />
      </FormField>
      <FormField id="fsafe-login-user" label={t('login.userName')}>
        <Input autoComplete="off" maxLength={SECRET_FIELD_LIMITS.userName}
          onChange={(event) => setUserName(event.target.value)} value={userName} />
      </FormField>
      <FormField error={errors.url} id="fsafe-login-url" label={t('login.url')}>
        <Input inputMode="url" maxLength={SECRET_FIELD_LIMITS.webAddress} onChange={(event) => setUrl(event.target.value)}
          placeholder="example.com" value={url} />
      </FormField>
      <FormField error={errors.password} help={login ? t('login.keepPassword') : undefined} id="fsafe-login-password"
        label={login ? t('login.newPassword') : t('login.password')} required={!login}>
        <Input autoComplete="new-password" data-private="true" onChange={(event) => setPassword(event.target.value)}
          spellCheck={false} type="password" value={password} />
      </FormField>
      <FormField id="fsafe-login-note" label={t('login.note')}>
        <Textarea
          maxLength={SECRET_FIELD_LIMITS.note}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          value={note} />
      </FormField>
    </FamilyFormDialog>
  )
}
