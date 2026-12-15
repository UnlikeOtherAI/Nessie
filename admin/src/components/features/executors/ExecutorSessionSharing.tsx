import { useTranslation } from 'react-i18next'
import { useRef, useState } from 'react'

import { useExecutorSessionSharing } from '../../../facades/executors/session-sharing'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'

export const ExecutorSessionSharing = ({ executorId, sessionId, open, onClose }: {
  executorId: string; sessionId: string; open: boolean; onClose: () => void
}) => {
  const { t } = useTranslation('executors')
  const { t: commonText } = useTranslation('common')
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | undefined>()
  const emailRef = useRef<HTMLInputElement>(null)
  const { query, change } = useExecutorSessionSharing(executorId, sessionId, open)
  return <Dialog open={open} onClose={onClose} title={t('session.share')} dismissDisabled={change.isPending}
    description={t('sharing.description')}>
    <div className="grid gap-4 p-4">
      <form className="grid gap-2" onSubmit={(event) => {
        event.preventDefault()
        const invalid = !email.trim() || Boolean(emailRef.current?.validity.typeMismatch)
        setEmailError(!email.trim() ? commonText('required') : invalid ? t('sharing.emailInvalid') : undefined)
        if (invalid) return
        change.mutate({ email }, { onSuccess: () => setEmail('') })
      }} noValidate>
        <FormField error={emailError} label={t('sharing.email')} required>
          <Input ref={emailRef} name="email" type="email" value={email}
            placeholder={t('sharing.placeholder')} onChange={(event) => { setEmail(event.target.value); setEmailError(undefined) }} />
        </FormField>
        <button className="admin-button admin-button-primary" type="submit" disabled={change.isPending}>{t('sharing.add')}</button>
      </form>
      <FormError>{change.isError
        ? formErrorMessage(change.error, t('sharing.error'))
        : null}</FormError>
      <QueryState query={query} loadingLabel={t('sharing.loading')} errorLabel={t('sharing.loadError')}>
        {() => query.data?.length ? <ul className="grid gap-3" aria-label={t('sharing.viewers')}>
          {query.data.map((person) => <li key={person.userId} className="flex items-center justify-between gap-3">
            <span className="min-w-0 break-words text-sm">{person.displayName || person.email}
              {person.displayName ? <span className="block text-xs text-[color:var(--tx3)]">{person.email}</span> : null}
            </span>
            <button className="admin-button admin-button-secondary admin-button-compact" type="button"
              disabled={change.isPending} onClick={() => change.mutate({ userId: person.userId })}>{t('sharing.remove')}</button>
          </li>)}
        </ul> : <p className="text-sm text-[color:var(--tx2)]">{t('sharing.private')}</p>}
      </QueryState>
      <p className="text-xs text-[color:var(--tx3)]">{t('sharing.doorway')}</p>
    </div>
  </Dialog>
}
