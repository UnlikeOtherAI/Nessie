import { PAYROLL_PRECISION, type PayrollDetail, type PayrollLine } from '@nessie/schemas/finance-payroll-records'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { Money, usePayrollCopy } from './shared'

type Kind = PayrollLine['kind'] | 'net' | 'employerCost'
/** Aggregate only visible entries in the run currency, retaining the provider's deduction and liability names. */
export function payrollTotals(run: PayrollDetail, entries = run.entries) {
  const precision = PAYROLL_PRECISION[run.currency]
  const scale = 10n ** BigInt(precision)
  const minor = (amount: string) => {
    const [whole = '', fraction = ''] = amount.replace(/^-/, '').split('.')
    const magnitude = BigInt(whole) * scale + BigInt(fraction.padEnd(precision, '0') || '0')
    return amount.startsWith('-') ? -magnitude : magnitude
  }
  const groups = new Map<string, { kind: Kind; name: string; amount: bigint }>()
  const add = (kind: Kind, name: string, value: bigint) => {
    const key = JSON.stringify([kind, name])
    groups.set(key, { kind, name, amount: (groups.get(key)?.amount ?? 0n) + value })
  }
  for (const entry of entries) {
    add('earning', '', minor(entry.gross))
    for (const line of entry.lines) {
      if (line.kind !== 'earning') add(line.kind, line.label, minor(line.amount))
    }
    add('net', '', minor(entry.net))
    add('employerCost', '', minor(entry.gross) + minor(entry.employerLiability))
  }
  return Array.from(groups, ([key, { kind, name, amount }]) => {
    const magnitude = amount < 0n ? -amount : amount
    const fraction = precision ? '.' + (magnitude % scale).toString().padStart(precision, '0') : ''
    return { key, kind, name, amount: (amount < 0n ? '-' : '') + (magnitude / scale).toString() + fraction }
  })
}

export function RunTotals({ run }: { run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  const departments = new Map<string | null, { name: string; entries: PayrollDetail['entries'] }>()
  for (const entry of run.entries) {
    const group = departments.get(entry.departmentId) ?? { name: entry.departmentName ?? t('unassigned'), entries: [] }
    group.entries.push(entry)
    departments.set(entry.departmentId, group)
  }
  const table = (title: string, entries: PayrollDetail['entries']) => <DataTable label={title}
    rows={payrollTotals(run, entries)} rowKey={row => row.key} expandable={false}
    columns={[{ key: 'kind', header: t('kind'), render: row => [t(row.kind === 'earning' ? 'gross' : row.kind), row.name].filter(Boolean).join(' · ') },
      { key: 'amount', header: t('amount'), align: 'right', render: row => <Money amount={row.amount} currency={run.currency} /> }]}
    empty={<p>{t('noEntries')}</p>} />
  return <>
    {table(t('totals'), run.entries)}
    {Array.from(departments, ([id, group]) => <Section key={id ?? 'unassigned'} title={group.name}>
      {table(group.name, group.entries)}
    </Section>)}
  </>
}
