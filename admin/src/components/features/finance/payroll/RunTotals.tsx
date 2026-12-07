import { PAYROLL_PRECISION, type PayrollDetail, type PayrollLine } from '@nessie/schemas/finance-payroll-records'
import { DataTable } from '../../../shared/DataTable'
import { Money, usePayrollCopy } from './shared'

/** Sum the server's decimal strings in minor units, including signed correction lines. */
export function payrollTotals(run: PayrollDetail) {
  const precision = PAYROLL_PRECISION[run.currency]
  const scale = 10n ** BigInt(precision)
  const minor = (amount: string) => {
    const [whole = '', fraction = ''] = amount.replace(/^-/, '').split('.')
    const magnitude = BigInt(whole) * scale + BigInt(fraction.padEnd(precision, '0') || '0')
    return amount.startsWith('-') ? -magnitude : magnitude
  }
  const groups = new Map<PayrollLine['kind'] | 'net' | 'employerCost', bigint>()
  for (const entry of run.entries) {
    for (const line of entry.lines) groups.set(line.kind, (groups.get(line.kind) ?? 0n) + minor(line.amount))
    groups.set('net', (groups.get('net') ?? 0n) + minor(entry.net))
    groups.set('employerCost', (groups.get('employerCost') ?? 0n) + minor(entry.gross) + minor(entry.employerLiability))
  }
  return Array.from(groups, ([kind, amount]) => {
    const magnitude = amount < 0n ? -amount : amount
    const fraction = precision ? '.' + (magnitude % scale).toString().padStart(precision, '0') : ''
    return { kind, amount: (amount < 0n ? '-' : '') + (magnitude / scale).toString() + fraction }
  })
}
export function RunTotals({ run }: { run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  return <DataTable label={t('totals')} rows={payrollTotals(run)} rowKey={row => row.kind} expandable={false}
    columns={[{ key: 'kind', header: t('kind'), render: row => t(row.kind) },
      { key: 'amount', header: t('amount'), align: 'right', render: row => <Money amount={row.amount} currency={run.currency} /> }]}
    empty={<p>{t('noEntries')}</p>} />
}
