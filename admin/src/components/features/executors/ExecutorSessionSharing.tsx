import { useTranslation } from 'react-i18next'
import { useState } from 'react'

import { useExecutorSessionSharing } from '../../../facades/executors/session-sharing'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { FormError } from '../../shared/FormActions'

export const ExecutorSessionSharing = ({ executorId, sessionId, open, onClose }: {
  executorId: string; sessionId: string; open: boolean; onClose: () => void
}) => {
  const { t } = useTranslation('executors')
  const [email, setEmail] = useState('')
  const { query, change } = useExecutorSessionSharing(executorId, sessionId, open)
  return <Dialog open={open} onClose={onClose} title={t('session.share')} dismissDisabled={change.isPending}
    description={t('sharing.description')}>
    <div className="grid gap-4 p-4">
      <form className="grid gap-2" onSubmit={(event) => {
        event.preventDefault()
        change.mutate({ email }, { onSuccess: () => setEmail('') })
      }}>
        <label className="grid gap-1 text-sm">{t('sharing.email')}
          <input className="admin-input" type="email" required value={email}
            placeholder={t('sharing.placeholder')} onChange={(event) => setEmail(event.target.value)} />
        </label>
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
