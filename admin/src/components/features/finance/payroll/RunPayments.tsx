import { useState } from 'react'
import type { PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import { downloadPayrollPaymentList } from '../../../../facades/finance-payroll/api'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { DataTable } from '../../../shared/DataTable'
import { Pill } from '../../../primitives/Pill'
import { FinanceInput } from '../FinanceDateInput'
import { button, CommandForm, control, Field, Money, primary, stringField, useDateLabel, usePayrollCopy,
  type PayrollSession } from './shared'

export function RunPayments({ session, run }: { session: PayrollSession; run: PayrollDetail }) {
  const { t } = usePayrollCopy()
  const date = useDateLabel()
  const auth = useOptionalAuthSession()
  const [recording, setRecording] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const finished = run.status === 'finalized'
  const { paymentRecord } = run
  const canMark = finished && !paymentRecord && session.home.allowedCommands.includes('markPaid')
  const canDownload = finished && session.home.actions.includes('export') && run.entries.length > 0
  const download = async () => {
    setDownloadFailed(false)
    setDownloading(true)
    try { await downloadPayrollPaymentList(run.id, run.version, auth?.readCurrentToken() ?? null, session.canUse) }
    catch { if (session.canUse()) setDownloadFailed(true) }
    finally { setDownloading(false) }
  }
  return <section className="grid gap-4" aria-label={t('payments')}>
    <p>{t('paymentsHelp')}</p>
    {!finished && <p>{t('paymentsProvisional')}</p>}
    {paymentRecord ? <div className="flex flex-wrap items-center gap-2">
      <Pill tone="success" size="sm">{t('paymentMarked', { date: date(paymentRecord.paidOn) })}</Pill>
      <span>{t('paymentReference')}{' · '}{paymentRecord.reference}</span>
    </div> : canMark && <p><Pill tone="warning" size="sm">{t('paymentDue')}</Pill></p>}
    {(canDownload || canMark) && <div className="flex flex-wrap gap-2">
      {canDownload && <button type="button" className={button} disabled={downloading}
        onClick={() => { void download() }}>{t('paymentDownload')}</button>}
      {canMark && !recording && <button type="button" className={primary}
        onClick={() => setRecording(true)}>{t('markPaid')}</button>}
    </div>}
    {downloadFailed && <p role="alert">{t('paymentDownloadFailed')}</p>}
    {canMark && recording && <CommandForm session={session} submit={t('paymentSave')} make={form => ({
      action: 'markPaid', periodId: run.id, version: run.version, paidOn: stringField(form, 'paidOn'),
      reference: stringField(form, 'paymentReference'),
    })} saved={() => { setRecording(false); session.refresh() }}>
      <Field label={t('paymentDate')}><FinanceInput type="date" name="paidOn" required
        max={new Date().toISOString().slice(0, 10)} /></Field>
      <Field label={t('paymentReference')}><input className={control} name="paymentReference" required
        maxLength={120} autoComplete="off" /></Field>
      <p className="text-sm">{t('paymentReferenceHelp')}</p>
      <div><button type="button" className={button} onClick={() => setRecording(false)}>{t('cancel')}</button></div>
    </CommandForm>}
    <DataTable label={t('payments')} viewportClassName="finance-table" rows={run.entries} rowKey={entry => entry.id}
      expandable={false} stackBelowSm columns={[
        { key: 'recipient', header: t('payNumber'), render: entry => entry.employeeNumber },
        { key: 'net', header: t('net'), align: 'right', render: entry => <Money amount={entry.net} currency={run.currency} /> },
      ]} empty={<p>{t('noEntries')}</p>} />
  </section>
}
