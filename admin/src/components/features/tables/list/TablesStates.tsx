import { Trans, useTranslation } from 'react-i18next'
import type { TeamDatabaseFailureCode } from '@nessie/schemas'
import { Button } from '../../../primitives/Button'
import { Notice } from '../../../primitives/Notice'
import { tableRefusalMessage } from '../api'

/** A failed read must never retry the last create or restore operation. */
export const TablesReadFailed = ({ query, label, onRetry }: {
  query: { error: unknown; isFetching: boolean; refetch: () => unknown }
  label?: string
  onRetry?: () => void
}) => {
  const { t: common } = useTranslation('common')
  return (
    <Notice className="flex flex-wrap items-center justify-between gap-2" role="alert" tone="danger">
      <span>{label ? <strong>{label} </strong> : null}{tableRefusalMessage(query.error)}</span>
      <Button aria-busy={query.isFetching} disabled={query.isFetching}
        onClick={onRetry ?? (() => void query.refetch())}>{common('retry')}</Button>
    </Notice>
  )
}

/**
 * The first table is being made, and the team's database with it. It tries
 * again by itself; nobody presses anything.
 * docs/plans/2026-11-17-team-databases/interface.md → "Getting ready"
 */
export const TablesGettingReady = () => {
  const { t } = useTranslation('tables')
  return (
    <div aria-live="polite" className="mx-auto grid w-full max-w-md gap-2 py-16 text-center" role="status">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]">{t('preparing.title')}</h2>
      <p className="text-sm text-[color:var(--tx2)]">{t('preparing.body')}</p>
    </div>
  )
}

type TablesCreateFailedProps = {
  /** Present for organisation owners and admins only: the server sends it to nobody else. */
  failureCode?: TeamDatabaseFailureCode
  onRetry: () => void
  retrying: boolean
}

/** The database could not be made. Nothing was lost; the code is for whoever runs this Nessie. */
export const TablesCreateFailed = ({ failureCode, onRetry, retrying }: TablesCreateFailedProps) => {
  const { t } = useTranslation('tables')
  return (
    <div className="mx-auto grid w-full max-w-md justify-items-center gap-3 py-16 text-center" role="alert">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]">{t('failed.title')}</h2>
      <p className="text-sm text-[color:var(--tx2)]">{t('failed.body')}</p>
      <button aria-busy={retrying} className="admin-button admin-button-primary" disabled={retrying} onClick={onRetry}
        type="button">
        {t('failed.retry')}
      </button>
      {failureCode ? (
        <p className="text-xs text-[color:var(--tx3)]" data-testid="tables-failure-code">
          <Trans components={{ code: <code /> }} i18nKey="failed.operator" ns="tables" values={{ code: failureCode }} />
        </p>
      ) : null}
    </div>
  )
}
