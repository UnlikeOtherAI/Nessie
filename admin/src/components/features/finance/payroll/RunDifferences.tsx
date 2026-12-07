import type { PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { runPath } from '../../../../facades/finance-payroll/api'
import { DataTable } from '../../../shared/DataTable'
import { Money, useDateLabel, usePayrollCopy } from './shared'

export function RunDifferences({ run }: { run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute(), date = useDateLabel()
  const people = new Map(run.entries.map(e => [e.employeeId, e]))
  return <>
    <p>{t('differenceRule', { percent: run.differencePercent })}</p>
    <DataTable label={t('changes')} expandable={false} rows={run.differences} rowKey={row => row.employeeId}
      onRowClick={row => { void open(runPath(run.id) + '/people/' + row.employeeId) }} columns={[
        { key: 'person', header: t('payNumber'), render: row => people.get(row.employeeId)?.employeeNumber },
        { key: 'prior', header: t('previousPay'), render: row => <>{date(row.previousEndOn)} · <Money amount={row.previousNet} currency={run.currency} /></> },
        { key: 'current', header: t('net'), render: row => <Money amount={people.get(row.employeeId)!.net} currency={run.currency} /> },
        { key: 'difference', header: t('difference'), render: row => <Money amount={row.difference} currency={run.currency} /> },
        { key: 'items', header: t('item'), render: row => [...row.added.map(s => '+ ' + s), ...row.removed.map(s => '− ' + s)].join(', ') || '—' },
      ]} empty={<p>{t('noDifferences')}</p>} />
  </>
}
