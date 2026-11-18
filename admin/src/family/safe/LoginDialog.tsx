import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'

import { Dialog } from '../../components/shared/Dialog'
import { FormField } from '../../components/shared/FormField'
import { Input, Textarea } from '../../components/shared/FormControls'
import { useCreateSecret, useRotateSecret } from '../../facades/secrets/hooks'
import { claimError } from '../../lib/claimed-errors'
import { FamilyButton } from '../shell'
import { LOGIN_DESCRIPTION_LIMIT, loginDescription, loginSecretName } from './login-record'
import type { SafeLogin } from './useFamilySafe'

const failureKey = (error: unknown): string =>
  error instanceof ApiClientError && error.code === 'SECRETS_NOT_CONFIGURED' ? 'login.notConfigured' : 'login.failed'

/**
 * Add a login, or change the password of one. The password lives only in this
 * form's own state while it is typed, goes once to `POST /api/secrets` (or
 * `…/rotate`), and is gone when the dialog closes: the mutations are collected
 * as soon as nothing observes them, and nothing here logs, links or stores it.
 *
 * Changing a login changes its password only. The secret store has no route
 * that rewrites a secret's description, so the other details are fixed once
 * saved; the dialog says so.
 */
export const LoginDialog = ({ login, onClose, projectId }: {
  login: SafeLogin | null
  onClose: () => void
  projectId: string
}) => {
  const { t } = useTranslation('family-safe')
  const create = useCreateSecret()
  const rotate = useRotateSecret()
  const [forWhat, setForWhat] = useState('')
  const [userName, setUserName] = useState('')
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ for?: string; password?: string; form?: string }>({})
  const saving = create.isPending || rotate.isPending
  const formId = login ? 'fsafe-password-form' : 'fsafe-login-form'

  const close = () => {
    setPassword('')
    create.reset()
    rotate.reset()
    onClose()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: typeof errors = {}
    if (!login && !forWhat.trim()) next.for = t('login.forRequired')
    if (!password) next.password = t('login.passwordRequired')
    const description = loginDescription({ for: forWhat, note, url, userName })
    if (!login && description.length > LOGIN_DESCRIPTION_LIMIT) next.form = t('login.tooLong')
    setErrors(next)
    if (Object.keys(next).length > 0) return
    try {
      if (login) await rotate.mutateAsync({ reference: login.reference, value: password })
      else await create.mutateAsync({
        description, name: loginSecretName(forWhat), scopeId: projectId, scopeType: 'project', value: password,
      })
      close()
    } catch (failure) {
      claimError(failure)
      setPassword('')
      setErrors({ form: t(failureKey(failure)) })
    }
  }

  return (
    <Dialog
      dismissDisabled={saving}
      footer={(
        <div className="fsafe-dialog-actions">
          <FamilyButton disabled={saving} onClick={close} tone="quiet">{t('login.cancel')}</FamilyButton>
          <FamilyButton disabled={saving} form={formId} type="submit">
            {login ? t('login.savePassword') : t('login.save')}
          </FamilyButton>
        </div>
      )}
      onClose={close}
      open
      title={login ? t('login.changeTitle', { login: login.for }) : t('login.addTitle')}
    >
      <form autoComplete="off" className="fsafe-form" id={formId} noValidate onSubmit={(event) => void submit(event)}>
        {login ? <p className="fsafe-form-hint">{t('login.changeHint')}</p> : (
          <>
            <FormField error={errors.for} id="fsafe-login-for" label={t('login.for')} required>
              <Input autoFocus maxLength={120} onChange={(event) => setForWhat(event.target.value)}
                placeholder={t('login.forPlaceholder')} value={forWhat} />
            </FormField>
            <FormField id="fsafe-login-user" label={t('login.userName')}>
              <Input autoComplete="off" maxLength={200} onChange={(event) => setUserName(event.target.value)} value={userName} />
            </FormField>
            <FormField id="fsafe-login-url" label={t('login.url')}>
              <Input inputMode="url" maxLength={300} onChange={(event) => setUrl(event.target.value)}
                placeholder="example.com" value={url} />
            </FormField>
          </>
        )}
        <FormField error={errors.password} id="fsafe-login-password" label={login ? t('login.newPassword') : t('login.password')} required>
          <Input
            autoComplete="new-password"
            autoFocus={Boolean(login)}
            data-private="true"
            onChange={(event) => setPassword(event.target.value)}
            spellCheck={false}
            type="password"
            value={password}
          />
        </FormField>
        {login ? null : (
          <FormField id="fsafe-login-note" label={t('login.note')}>
            <Textarea maxLength={600} onChange={(event) => setNote(event.target.value)} rows={3} value={note} />
          </FormField>
        )}
        {errors.form ? <p className="fsafe-error" role="alert">{errors.form}</p> : null}
      </form>
    </Dialog>
  )
}
