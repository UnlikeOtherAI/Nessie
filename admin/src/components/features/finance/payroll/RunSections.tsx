import { PAYROLL_PRECISION, type PayrollDetail, type PayrollLine, type PayrollOverlapReview } from '@nessie/schemas/finance-payroll-records'
import { payrollPath, runPath } from '../../../../facades/finance-payroll/api'
import { runGuidance, type PayrollCommands } from '../../../../facades/finance-payroll/run-guidance'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Button } from '../../../primitives/Button'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { FinanceAccessDoorway } from '../FinanceTeamAccess'
import { CommandForm, control, Field, Money, stringField, useDateLabel, usePayrollCopy, type PayrollSession } from './shared'

export type ParticipationChoice = PayrollDetail['outstandingPeople'][number] & {
  excluded: boolean; version: number; removesAmounts?: boolean; reviewedPay?: PayrollOverlapReview
}

export function ParticipationForm({ session, choice, run, close }: {
  session: PayrollSession; choice: ParticipationChoice; run: PayrollDetail; close: () => void
}) {
  const { t } = usePayrollCopy()
  if (choice.version !== run.version) return <p role="alert">{t('changed')}</p>
  const submit = choice.reviewedPay ? 'coveredBySlips' : choice.excluded ? 'excludePerson' : 'includePerson'
  return <CommandForm session={session} submit={t(submit)}
    make={form => ({ action: 'participation', periodId: run.id, version: choice.version,
      employeeId: choice.employeeId, termId: choice.termId, excluded: choice.excluded,
      ...(choice.excluded && { category: stringField(form, 'category') === 'later' ? 'later' : 'notOwed' }),
      ...(choice.reviewedPay && { reviewedPay: choice.reviewedPay }),
      reason: stringField(form, 'reason') })}
    saved={() => { close(); session.refresh() }}>
    <p>{t('personNumber', { number: choice.employeeNumber })}</p>
    {choice.excluded && <>
      {choice.removesAmounts && <p role="status">{t('removeAmounts')}</p>}
      {choice.reviewedPay ? <ReviewedPayslips review={choice.reviewedPay} /> : <Field label={t('reason')}>
        <select className={control} name="category" defaultValue="" required>
          <option value="">{t('choose')}</option>
          <option value="notOwed">{t('notOwed')}</option><option value="later">{t('payLater')}</option>
        </select>
      </Field>}
    </>}
    <Field label={t('decisionNote')}><input className={control} required name="reason" maxLength={250} /></Field>
    <Button onClick={close}>{t('cancel')}</Button>
  </CommandForm>
}

export function ReviewedPayslips({ review }: { review: PayrollOverlapReview }) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute()
  return <div className="grid justify-items-start gap-2">
    {review.entryIds.map((id, index) => <Button key={id}
      onClick={() => { void open(payrollPath + '/payslips/' + encodeURIComponent(id)) }}>
      {t('reviewedSlip', { number: index + 1 })}
    </Button>)}
  </div>
}

export function ParticipationHistory({ run }: { run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  if (!run.participationHistory.length) return null
  return <DataTable label={t('participationHistory')} expandable={false} stackBelowSm
    rows={[...run.participationHistory].reverse()} rowKey={p => String(p.version)} columns={[
      { key: 'person', header: t('payNumber'), render: p => p.employeeNumber },
      { key: 'status', header: t('status'), render: p => t(p.excluded ? 'excluded' : 'restored') },
      { key: 'reason', header: t('reason'), render: p => <>
        {p.category && <p>{t(p.reviewedPay ? 'payFullyCovered' : p.category === 'later' ? 'payLater' : 'notOwed')}</p>}
        <p>{p.reason}</p>
        {p.reviewedPay && <ReviewedPayslips review={p.reviewedPay} />}
      </> },
      { key: 'version', headerSrOnly: true, header: t('history'), render: p => t('version', { version: p.version }) },
    ]} />
}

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
  const table = (title: string, entries: PayrollDetail['entries']) => <DataTable stackBelowSm viewportClassName="finance-table" label={title}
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

export function RunGuidance({ run, commands, needsPreparation }: {
  run: PayrollDetail; commands: PayrollCommands; needsPreparation: boolean
}) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute()
  const step = runGuidance(run, commands, needsPreparation)
  return <div className="grid max-w-2xl justify-items-start gap-2">
    <p>{t('nextStep.' + step)}</p>
    {step === 'otherApprover' && <FinanceAccessDoorway />}
    {step === 'otherApprover' && run.canManageApprovalSettings && <>
      <p className="text-sm text-[color:var(--tx2)]">{t('nextStep.futureSettings')}</p>
      <Button className="min-h-11" onClick={() => { void open(financeSettingsPath('payroll')) }} wrap>
        {t('nextStep.settings')}
      </Button>
    </>}
  </div>
}

export function RunDifferences({ run }: { run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute(), date = useDateLabel()
  const people = new Map(run.entries.map(e => [e.employeeId, e]))
  return <>
    <p>{t('differenceRule', { percent: run.differencePercent })}</p>
    <DataTable stackBelowSm viewportClassName="finance-table" label={t('changes')} expandable={false} rows={run.differences} rowKey={row => row.employeeId}
      rowActionLabel={row => people.get(row.employeeId)?.employeeNumber ?? t('changes')}
      onRowClick={row => { void open(runPath(run.id) + '/people/' + row.employeeId) }} columns={[
        { key: 'person', header: t('payNumber'), render: row => people.get(row.employeeId)?.employeeNumber },
        { key: 'prior', header: t('previousPay'), render: row => <>{date(row.previousEndOn)} · <Money amount={row.previousNet} currency={run.currency} /></> },
        { key: 'current', header: t('net'), render: row => <Money amount={people.get(row.employeeId)!.net} currency={run.currency} /> },
        { key: 'difference', header: t('difference'), render: row => <Money amount={row.difference} currency={run.currency} /> },
        { key: 'items', header: t('item'), render: row => [...row.added.map(s => '+ ' + s), ...row.removed.map(s => '− ' + s)].join(', ') || '—' },
      ]} empty={<p>{t('noDifferences')}</p>} />
  </>
}
