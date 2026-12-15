import { useState } from 'react'
import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import { PAYROLL_PRECISION, type PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import { payrollPersonLabel } from '../../../../facades/finance-payroll/person-label'
import { formatExactCurrency } from '../../../../facades/finance-display-money'
import { DataTable } from '../../../shared/DataTable'
import { Pill } from '../../../primitives/Pill'
import { Section } from '../../../shared/PageBody'
import { FinanceInput } from '../FinanceDateInput'
import { payrollTotals } from './RunSections'
import { button, CommandForm, control, Field, Money, primary, stringField, useDateLabel, usePayrollCopy,
  type PayrollSession } from './shared'

type Entry = PayrollDetail['entries'][number]
type Batch = PayrollDetail['payments']['batches'][number]

const payDirection = (entry: Entry) => Number(entry.net) === 0 ? 'paymentNone'
  : entry.net.startsWith('-') ? 'paymentRecovery' : 'paymentDue'
const paidStatus = (entry: Entry) => payDirection(entry) === 'paymentRecovery' ? 'paymentRecovered' : 'paymentMarked'
const activeBatches = (run: PayrollDetail) => new Map(run.payments.batches.filter(batch => !batch.undone)
  .flatMap(batch => batch.entryIds.map(id => [id, batch] as const)))

export function RunPaymentSummary({ run }: { run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  const date = useDateLabel()
  if (run.status !== 'finalized') return null
  const due = run.entries.filter(entry => payDirection(entry) !== 'paymentNone')
  const active = activeBatches(run)
  const completed = due.filter(entry => active.has(entry.id)).length
  const days = new Set(Array.from(active.values(), batch => batch.paidOn))
  if (!due.length) return <Pill tone="muted" size="sm">{t('paymentNone')}</Pill>
  if (completed === due.length && days.size > 1) return <Pill tone="success" size="sm">{t('paymentPaid')}</Pill>
  if (completed === due.length && days.size === 1) return <Pill tone="success" size="sm">
    {t('paymentMarked', { date: date([...days][0]!) })}
  </Pill>
  return <Pill tone={completed === due.length ? 'success' : 'muted'} size="sm">
    {t('paymentProgress', { count: completed, total: due.length })}
  </Pill>
}

function PaymentForm({ session, run, entries, version, close }: {
  session: PayrollSession; run: PayrollDetail; entries: Entry[]; version: number; close: () => void
}) {
  const { t } = usePayrollCopy()
  const today = cashBusinessDate(new Date(), run.payments.reportingTimezone ?? 'UTC')
  const date = useDateLabel()
  const [paidOn, setPaidOn] = useState(today)
  const [account, setAccount] = useState('')
  const { i18n } = usePayrollCopy()
  const totals = (['paymentDue', 'paymentRecovery'] as const).flatMap(direction => {
    const matching = entries.filter(entry => payDirection(entry) === direction)
    const net = payrollTotals(run, matching).find(group => group.kind === 'net')
    return net ? [{ direction, count: matching.length, amount: net.amount.replace(/^-/, '') }] : []
  })
  return <CommandForm session={session} submit={t('paymentSave')} submitDisabled={!entries.length} make={form => {
    const reference = stringField(form, 'paymentReference')
    return { action: 'markPaid', periodId: run.id, version: run.version, paymentVersion: version,
      entryIds: entries.map(entry => entry.id), paidOn: stringField(form, 'paidOn'), paidFrom: stringField(form, 'paidFrom'),
      ...(reference && { reference }) }
  }} saved={() => { close(); session.refresh() }}>
    <p>{t('paymentConfirmCount', { count: entries.length })}</p>
    <dl className="grid gap-1">
      {totals.map(({ direction, amount }) => <div key={direction} className="flex items-center gap-2">
        <dt>{t(direction)}</dt><dd><Money amount={amount} currency={run.currency} /></dd>
      </div>)}
    </dl>
    <Field label={t('paymentDate')}><FinanceInput type="date" name="paidOn" required value={paidOn} max={today}
      onChange={event => setPaidOn(event.target.value)} /></Field>
    <Field label={t('paymentFrom')}><input className={control} name="paidFrom" required
      maxLength={160} autoComplete="off" value={account} onChange={event => setAccount(event.target.value)} /></Field>
    <Field label={t('paymentReference')}><input className={control} name="paymentReference"
      maxLength={160} autoComplete="off" /></Field>
    <p className="text-sm">{t('paymentReferenceHelp')}</p>
    {paidOn && account.trim() && totals.map(({ direction, count, amount }) => <p key={direction}>
      {t(direction === 'paymentRecovery' ? 'paymentConfirmRecovery' : 'paymentConfirmPaid', { count,
        amount: formatExactCurrency(amount, run.currency, PAYROLL_PRECISION[run.currency], i18n.language),
        date: date(paidOn), account: account.trim() })}
    </p>)}
    <div><button type="button" className={button} onClick={close}>{t('cancel')}</button></div>
  </CommandForm>
}

function PaymentHistory({ session, run, canUndo }: {
  session?: PayrollSession; run: PayrollDetail; canUndo?: boolean }) {
  const { t, i18n } = usePayrollCopy()
  const date = useDateLabel()
  const recordedDate = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const [undo, setUndo] = useState<{ batch: Batch; version: number } | null>(null)
  const rows = run.payments.batches
  if (!rows.length || run.payments.version === null) return null
  const audit = (name: string | null, at: string | null, key: 'paymentRecordedBy' | 'paymentUndoneBy') =>
    at ? <p>{t(key, { name: name ?? t('paymentStaff'), date: recordedDate.format(new Date(at)) })}</p> : null
  return <Section title={t('paymentHistory')}>
    <DataTable label={t('paymentHistory')} viewportClassName="finance-table" rows={rows} rowKey={row => row.id}
      expandable={false} stackBelowSm columns={[
        { key: 'date', header: t('paymentDate'), render: row => date(row.paidOn) },
        { key: 'account', header: t('paymentFrom'), render: row => row.paidFrom },
        { key: 'reference', header: t('paymentReference'), render: row => row.reference ?? '—' },
        { key: 'state', header: t('status'), render: row => row.undone
          ? <><span>{t('paymentUndone')} · {row.undoReason}</span>
            {audit(row.undoneBy, row.undoneAt, 'paymentUndoneBy')}
            {audit(row.recordedBy, row.recordedAt, 'paymentRecordedBy')}</>
          : <><span>{t('paymentConfirmCount', { count: row.entryIds.length })}</span>
            {audit(row.recordedBy, row.recordedAt, 'paymentRecordedBy')}</> },
        ...(canUndo ? [{ key: 'undo', header: t('paymentUndo'), render: (row: Batch) => !row.undone
          && <button type="button" className={button} onClick={() => setUndo({ batch: row, version: run.payments.version! })}>
            {t('paymentUndo')}
          </button> }] : []),
      ]} />
    {session && canUndo && undo && (undo.version !== run.payments.version ? <p role="alert">{t('changed')}</p>
      : <CommandForm session={session} submit={t('paymentUndo')} make={form => ({
        action: 'undoPayment', periodId: run.id, version: run.version, paymentVersion: undo.version,
        batchId: undo.batch.id, reason: stringField(form, 'reason'),
      })} saved={() => { setUndo(null); session.refresh() }}>
        <p>{t('paymentUndoHelp', { count: undo.batch.entryIds.length, date: date(undo.batch.paidOn) })}</p>
        <Field label={t('paymentUndoReason')}><input className={control} name="reason" required maxLength={250} /></Field>
        <div><button type="button" className={button} onClick={() => setUndo(null)}>{t('cancel')}</button></div>
      </CommandForm>)}
  </Section>
}

export function RunPaymentHistory({ run }: { run: PayrollDetail }) {
  return <PaymentHistory run={run} />
}

export function RunPayments({ session, run }: { session: PayrollSession; run: PayrollDetail }) {
  const { t, i18n } = usePayrollCopy()
  const date = useDateLabel()
  const recordedDate = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const [selected, setSelected] = useState<string[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [reviewVersion, setReviewVersion] = useState<number | null>(null)
  const finished = run.status === 'finalized'
  const version = run.payments.version
  const canMark = finished && version !== null && session.home.allowedCommands.includes('markPaid')
  const active = activeBatches(run)
  const selectable = run.entries.filter(entry => payDirection(entry) !== 'paymentNone' && !active.has(entry.id))
  const chosen = selectable.filter(entry => selected.includes(entry.id))
  const toggle = (id: string) => setSelected(ids => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id])
  const close = () => { setReviewVersion(null); setSelected([]) }
  const payables = selectable.filter(entry => payDirection(entry) === 'paymentDue')
  const start = () => {
    setSelected((payables.length ? payables : selectable).map(entry => entry.id))
    setReviewVersion(version)
  }
  if (!finished) return <p>{t('paymentsProvisional')}</p>

  return <section className="grid gap-4" aria-label={t('payments')}>
    <p>{t('paymentsHelp')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <RunPaymentSummary run={run} />
      {canMark && reviewVersion === null && selectable.length > 0 && <button type="button" className={primary}
        onClick={start}>{t(payables.length ? 'markPaid' : 'markRecovered')}</button>}
    </div>
    <DataTable label={t('payments')} viewportClassName="finance-table" rows={run.entries} rowKey={entry => entry.id}
      expandable={false} stackBelowSm onRowClick={entry => setOpen(id => id === entry.id ? null : entry.id)}
      isRowExpanded={entry => open === entry.id}
      rowActionLabel={entry => t('paymentDetails', { number: payrollPersonLabel(entry) })}
      renderRowDetails={entry => {
        const batch = active.get(entry.id)
        return <div className="grid gap-1">
          <p>{t('source')} · {entry.sourceReference}</p>
          {batch?.paidFrom && <p>{t('paymentFrom')} · {batch.paidFrom}</p>}
          {batch?.reference && <p>{t('paymentReference')} · {batch.reference}</p>}
          {batch?.recordedAt && <p>{t('paymentRecordedBy', {
            name: batch.recordedBy ?? t('paymentStaff'), date: recordedDate.format(new Date(batch.recordedAt)),
          })}</p>}
        </div>
      }}
      columns={[
        ...(canMark && reviewVersion !== null ? [{
          key: 'select', header: t('paymentSelect'),
          render: (entry: Entry) => payDirection(entry) !== 'paymentNone' && !active.has(entry.id)
            && <input type="checkbox" checked={selected.includes(entry.id)} disabled={reviewVersion !== version}
              aria-label={t('paymentSelectPerson', { number: payrollPersonLabel(entry) })} onChange={() => toggle(entry.id)} />,
        }] : []),
        { key: 'recipient', header: t('paymentPerson'), render: payrollPersonLabel },
        { key: 'net', header: t('net'), align: 'right', render: entry => <Money amount={entry.net} currency={run.currency} /> },
        { key: 'state', header: t('status'), render: entry => {
          const batch = active.get(entry.id)
          return batch ? t(paidStatus(entry), { date: date(batch.paidOn) }) : t(payDirection(entry))
        } },
      ]} empty={<p>{t('noEntries')}</p>} />
    <p>{t('paymentAuthorityHelp')}</p>
    {canMark && reviewVersion !== null && (reviewVersion === version ? <PaymentForm session={session} run={run}
      entries={chosen} version={reviewVersion} close={close} />
      : <div role="alert"><p>{t('changed')}</p><button type="button" className={button} onClick={close}>{t('cancel')}</button></div>)}
    <PaymentHistory session={session} run={run} canUndo={finished && session.home.allowedCommands.includes('undoPayment')} />
  </section>
}
