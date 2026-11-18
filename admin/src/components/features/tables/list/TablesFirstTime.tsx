import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { TABLES_DELETED_PATH } from '../paths'

type TablesFirstTimeProps = {
  /** The bin holds a deleted table: the team's tables were all deleted. */
  hasDeleted: boolean
  onImport: () => void
  onNewTable: () => void
  /** Start an empty table is on its way (its dialog has been confirmed). */
  pending: boolean
}

const CAN_DO = ['filter', 'agents', 'export'] as const

/**
 * The team has no tables: what one is, and the two ways to start. Nothing
 * about how it is stored, and the same screen whatever the reason.
 * docs/plans/2026-11-17-team-databases/interface.md → "First time"
 */
export const TablesFirstTime = ({ hasDeleted, onImport, onNewTable, pending }: TablesFirstTimeProps) => {
  const { t } = useTranslation('tables')
  return (
    <div className="mx-auto grid w-full max-w-xl gap-8 py-10 text-center" data-testid="tables-first-time">
      <div className="grid gap-3">
        <h2 className="text-xl font-semibold text-[color:var(--tx)]">{t('firstTime.title')}</h2>
        <p className="text-sm leading-6 text-[color:var(--tx2)]">{t('firstTime.body')}</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <button className="admin-button admin-button-primary" onClick={onImport} type="button">
            {t('firstTime.import')}
          </button>
          <button aria-busy={pending} className="admin-button admin-button-secondary" disabled={pending}
            onClick={onNewTable} type="button">
            {t('firstTime.empty')}
          </button>
        </div>
        {hasDeleted ? (
          <Link className="text-sm font-medium text-[color:var(--accent)]" to={TABLES_DELETED_PATH}>
            {t('list.recentlyDeleted')}
          </Link>
        ) : null}
      </div>
      <div className="grid gap-2 text-left">
        <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('firstTime.canDoTitle')}</h3>
        <ul className="grid gap-1.5 text-sm text-[color:var(--tx2)]">
          {CAN_DO.map((item) => <li key={item}>{t(`firstTime.canDo.${item}`)}</li>)}
        </ul>
      </div>
    </div>
  )
}
