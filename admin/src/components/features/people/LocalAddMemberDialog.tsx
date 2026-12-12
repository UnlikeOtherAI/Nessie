import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { toFormErrors } from '../../../facades/forms/form-errors'
import { useCreateUser } from '../../../facades/users/hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { LOCAL_ROLE_OPTIONS } from './LocalPersonRow'

/**
 * Add member on an install with no sign-in provider: the install is the
 * authority for its own people, so its owner creates an account with a
 * password here — there is no invitation to send. The new person joins the
 * team the owner is working in, as `POST /api/v1/identity/users` places them.
 */
export const LocalAddMemberDialog = ({ onClose, open }: { onClose: () => void; open: boolean }) => {
  const { t } = useTranslation('settings')
  const createUser = useCreateUser()
  const { pushToast } = useToasts()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('member')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | undefined>(undefined)

  // Reset when the dialog closes, so the next opening starts clean.
  useEffect(() => {
    if (open) return
    setDisplayName('')
    setEmail('')
    setPassword('')
    setRole('member')
    setFieldErrors({})
    setFormError(undefined)
  }, [open])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFieldErrors({})
    setFormError(undefined)
    try {
      await createUser.mutateAsync({ displayName, email, password, role })
      pushToast({ body: t('people.memberAddedBody', { name: displayName.trim() || email.trim() }), title: t('people.memberAddedTitle') })
      onClose()
    } catch (error) {
      const { fieldErrors: nextFieldErrors, formError: nextFormError } = toFormErrors(error)
      setFieldErrors(nextFieldErrors)
      setFormError(
        nextFormError || Object.keys(nextFieldErrors).length === 0
          ? t('people.addMemberFailed')
          : undefined,
      )
    }
  }

  const canSubmit = !createUser.isPending && email.trim().length > 0 && password.length >= 8

  return (
    <Dialog
      description={t('people.localCredentials')}
      dismissDisabled={createUser.isPending}
      onClose={onClose}
      open={open}
      title={t('people.addMember')}
    >
      <form className="grid gap-3 p-4" onSubmit={(event) => void submit(event)}>
        <FormField error={fieldErrors.displayName} label={t('people.displayName')}>
          <Input onChange={(event) => setDisplayName(event.target.value)} placeholder={t('people.displayName')} value={displayName} />
        </FormField>
        <FormField error={fieldErrors.email} label={t('people.email')}>
          <Input
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@example.com"
            type="email"
            value={email}
          />
        </FormField>
        <FormField error={fieldErrors.password} help={t('people.passwordLength')} label={t('people.password')}>
          <Input
            autoComplete="new-password"
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            value={password}
          />
        </FormField>
        <FormField label={t('people.role')}>
          <Select onChange={(event) => setRole(event.target.value)} value={role}>
            {LOCAL_ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{t(`people.${option.value}`)}</option>
            ))}
          </Select>
        </FormField>
        <FormError>{formError}</FormError>
        <FormActions>
          <button
            className="admin-button admin-button-secondary"
            disabled={createUser.isPending}
            onClick={onClose}
            type="button"
          >
            {t('people.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={!canSubmit} type="submit">
            {createUser.isPending ? t('people.adding') : t('people.addMember')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
