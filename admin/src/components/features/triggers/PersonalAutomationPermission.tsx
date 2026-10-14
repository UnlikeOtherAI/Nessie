import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { usePersonalAutomationAuthorization, useSetPersonalAutomationAuthorization }
  from '../../../facades/triggers/personal-inference'
import { Notice } from '../../primitives/Notice'
import { SectionLabel } from '../../primitives/SectionLabel'

/** The private automation's permission home; agent Schedule rows open this same trigger screen. */
export const PersonalAutomationPermission = ({ triggerId }: { triggerId: string }) => {
  const { t } = useTranslation('triggers')
  const permission = usePersonalAutomationAuthorization(triggerId, true)
  const setPermission = useSetPersonalAutomationAuthorization(triggerId)
  const [error, setError] = useState(false)
  const state = permission.data
  if (!state?.eligible || !state.usesChatgpt && !state.canRevoke) return null
  const authorized = state.status === 'authorized' && !permission.isError
  const canAuthorize = state.canAuthorize && !permission.isError
  const change = async (authorize: boolean) => {
    setError(false)
    try { await setPermission.mutateAsync({ authorize, expectedRevision: state.revision }) } catch {
      setError(true)
      await permission.refetch()
    }
  }
  const buttonClass = 'min-h-11 rounded-lg border border-[var(--sep)] px-4 text-sm disabled:opacity-50'
  return (
    <section className="grid gap-3" data-testid="personal-automation-permission" aria-busy={setPermission.isPending}>
      <SectionLabel>{t('personal.title')}</SectionLabel>
      <p className="text-sm leading-6 text-[color:var(--tx2)]">{t('personal.description')}</p>
      <p className="text-sm" role="status">
        {t(`personal.status.${permission.isError ? 'source_unavailable' : state.status}`)}
      </p>
      {error ? <Notice tone="danger" role="alert">{t('personal.error')}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        {!authorized && canAuthorize ? (
          <button type="button" className={buttonClass} disabled={setPermission.isPending}
            onClick={() => { void change(true) }}>{t('personal.allow')}</button>
        ) : null}
        {state.canRevoke ? (
          <button type="button" className={buttonClass} disabled={setPermission.isPending}
            onClick={() => { void change(false) }}>{t('personal.revoke')}</button>
        ) : null}
        {!canAuthorize ? (
          <button type="button" className={buttonClass} disabled={permission.isFetching || setPermission.isPending}
            onClick={() => { void permission.refetch() }}>{t('personal.checkAgain')}</button>
        ) : null}
        <Link className="inline-flex min-h-11 items-center px-2 text-sm underline" to="/admin/personal/computers">
          {t('personal.computers')}
        </Link>
      </div>
    </section>
  )
}
