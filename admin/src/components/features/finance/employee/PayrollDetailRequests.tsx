import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { z } from 'zod'
import type { OwnPayrollDetailsSchema } from '@nessie/schemas/finance-payroll-records'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { useDateLabel } from '../payroll/shared'

type Request = z.infer<typeof OwnPayrollDetailsSchema>['employments'][number]['requests'][number]
type DetailRequest = Omit<Request, 'correction'> & { correction: string | null }

export function DetailRequestTable<Row extends DetailRequest>({ rows, person, review, onRowClick }: {
  rows: Row[]; person?: (row: Row) => ReactNode; review?: (row: Row) => ReactNode; onRowClick?: (row: Row) => void
}) {
  const { t } = useTranslation('financePayroll')
  const date = useDateLabel()
  return <DataTable label={t('details.requests')} rows={rows} rowKey={row => row.id} expandable={false}
    stackBelowSm onRowClick={onRowClick} columns={[
      ...(person ? [{ key: 'person', header: t('payNumber'), render: person }] : []),
      { key: 'category', header: t('details.whatChanged'), render: row => <div className="grid gap-1">
        <span>{t('details.category.' + row.category)}</span>
        {row.correction && <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.correction}</span>}
        {row.effectiveOn && <span>{t('from')} {date(row.effectiveOn)}</span>}
      </div> },
      { key: 'sent', header: t('details.sentOn'), render: row => date(row.requestedAt.slice(0, 10)) },
      { key: 'decision', header: t('details.status'), render: row => <div className="grid justify-items-start gap-1">
        <Pill uppercase={false} tone={row.decision === 'resolved' ? 'success' : row.decision ? 'warning' : 'info'}>
          {t('details.decision.' + (row.decision ?? 'pending'))}
        </Pill>
        {row.declineReason && <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.declineReason}</span>}
        {row.resolvedAt && <span>{date(row.resolvedAt.slice(0, 10))}</span>}
      </div> },
      ...(review ? [{ key: 'review', header: t('details.review'), render: review }] : []),
    ]} />
}
