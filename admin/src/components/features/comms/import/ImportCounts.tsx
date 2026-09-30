import type { CommsCustomerImportCounts } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

export const ImportCounts = ({ counts, validation = false }: {
  counts: CommsCustomerImportCounts
  validation?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const keys = validation ? ['pending', 'skipped', 'invalid', 'failed'] as const
    : ['imported', 'skipped', 'invalid', 'failed', 'uncertain', 'pending'] as const
  return (
    <div className="grid gap-1 text-sm text-[color:var(--tx2)]" role="status">
      <p>{t('import.totalRows', { count: counts.total })}</p>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
        {keys.map((key) => (
          <div className="flex gap-1" key={key}>
            <dt>{t(validation && key === 'pending' ? 'import.outcomes.valid' : `import.outcomes.${key}`)}:</dt>
            <dd>{counts[key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
