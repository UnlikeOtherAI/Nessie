import { useTranslation } from 'react-i18next'

type TablesProjectEmptyProps = {
  onImport: () => void
  onNewTable: () => void
  /** New table is on its way (its dialog has been confirmed). */
  pending: boolean
}

/**
 * A project's Tables with none in it: one line, and the way to make the
 * first. The team's own list explains what a table is; a project's does not
 * repeat it.
 */
export const TablesProjectEmpty = ({ onImport, onNewTable, pending }: TablesProjectEmptyProps) => {
  const { t } = useTranslation('tables')
  return (
    <div className="mx-auto grid w-full max-w-md justify-items-center gap-4 py-12 text-center"
      data-testid="tables-project-empty">
      <p className="text-sm text-[color:var(--tx2)]">{t('projectEmpty.body')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <button aria-busy={pending} className="admin-button admin-button-primary" disabled={pending}
          onClick={onNewTable} type="button">
          {t('projectEmpty.create')}
        </button>
        <button className="admin-button admin-button-secondary" onClick={onImport} type="button">
          {t('firstTime.import')}
        </button>
      </div>
    </div>
  )
}
