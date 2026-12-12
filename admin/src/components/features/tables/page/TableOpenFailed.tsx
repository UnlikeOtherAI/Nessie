import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useTablesPaths } from '../paths'

/**
 * A table page that could not be read: the same pattern as the grid's own
 * failure, a heading, what happened, Try again, and the way back to Tables.
 * A table that is gone or not the reader's is the shared not-found page instead.
 * docs/plans/2026-11-17-team-databases/interface.md → "States of the grid"
 */
export const TableOpenFailed = ({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) => {
  const { t } = useTranslation('tables')
  const paths = useTablesPaths()
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-[color:var(--tx2)]"
      data-testid="table-open-failed">
      <h2 className="text-base font-semibold text-[color:var(--tx)]" role="alert">{t('page.openFailed.title')}</h2>
      <p>{t('page.openFailed.body')}</p>
      <button aria-busy={retrying} className="admin-button admin-button-secondary" disabled={retrying}
        onClick={onRetry} type="button">
        {t('page.openFailed.retry')}
      </button>
      <Link className="text-sm font-medium text-[color:var(--accent)]" to={paths.list}>
        {t('page.openFailed.back')}
      </Link>
    </div>
  )
}
