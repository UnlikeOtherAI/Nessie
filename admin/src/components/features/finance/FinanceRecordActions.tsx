import { invoiceEditorId } from './business-model'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import type { FinanceSession } from './finance-records'
import { invoiceFieldErrors } from './invoice-editor'
import { paymentAllocationId } from './cash-allocation-policy'
import { paymentTaskFieldErrors } from './payment-task-presentation'

export const FinanceRecordActions = ({ screenId, session, field, command }: {
  screenId: string; session: FinanceSession
  field: (id: string, value: string) => void
  command: (id: string, destination: string) => void
}) => {
  const { t } = useTranslation('finance')
  const [confirmation, setConfirmation] = useState<'draft' | 'allocation' | 'reallocate' | null>(null)
  const draft = ['invoice_draft', 'invoice_multiline_draft', 'invoice_design_draft', 'invoice_remainder_draft'].includes(screenId)
    && session.records.business.invoices[invoiceEditorId(session)]?.status === 'draft'
  const payment = ['invoice_payment', 'calendar_invoice_payment', 'supplier_payment', 'power_payment',
    'calendar_power_payment', 'tag_studio_power_payment', 'refund', 'calendar_refund'].includes(screenId)
  const supplier = !['invoice_payment', 'calendar_invoice_payment'].includes(screenId)
  const allocation = session.records.business.allocations[paymentAllocationId(session, screenId)]
  const unlinked = !allocation?.linked
  const allocationLabel = allocation?.kind === 'refund'
    ? t(unlinked ? 'cashJoins.relinkAllocation' : 'cashJoins.unlinkAllocation')
    : t(unlinked ? 'relinkPayment' : 'unlinkPayment')
  const allocationCommand = `finance-${unlinked ? 'relink' : 'unlink'}-${supplier ? 'supplier' : 'invoice'}-payment`
  return <>
    {session.records.business.error && !(screenId === 'supplier_new' && session.records.business.error === 'supplier')
      && !Object.keys(invoiceFieldErrors(screenId, session)).length
      && !Object.keys(paymentTaskFieldErrors(screenId, session)).length
      ? <p role="alert">{t(`validation.${session.records.business.error}`)}</p> : null}
    {screenId === 'invoices' ? Object.values(session.records.business.invoices)
      .filter(record => record.deleted && record.status === 'draft').map(record => <button key={record.id}
        className="admin-button admin-button-secondary w-fit" type="button"
        onClick={() => command('finance-restore-draft', `invoice_draft?invoice=${record.id}`)}>
        {t('restoreDraft')} · {record.reference}</button>) : null}

    {draft ? <button className="admin-button admin-button-danger w-fit" type="button"
      onClick={() => setConfirmation('draft')}>{t('deleteDraft')}</button> : null}
    {payment && allocation && !(unlinked && allocation.recordId === 'cn1082')
      ? <button className="admin-button admin-button-secondary w-fit" type="button"
        onClick={() => setConfirmation('allocation')}>{allocationLabel}</button> : null}
    {payment && !supplier && allocation?.kind === 'payment' ? <>
      <FormField label={t('allocateToInvoice')} id="business-allocation-target">
        <Select value={session.fields[`${screenId}:business-allocation-target`] ?? allocation.recordId}
          onChange={event => field('business-allocation-target', event.target.value)}>
          {Object.values(session.records.business.invoices).filter(record => record.status === 'issued' && !record.deleted)
            .map(record => <option key={record.id} value={record.id}>{record.reference}</option>)}
        </Select>
      </FormField>
      <FormField label={t('allocationAmount')} id="business-allocation-amount">
        <Input value={session.fields[`${screenId}:business-allocation-amount`] ?? (allocation.amount / 100).toFixed(2)}
          onChange={event => field('business-allocation-amount', event.target.value)} />
      </FormField>
      <button className="admin-button admin-button-secondary w-fit" type="button"
        onClick={() => setConfirmation('reallocate')}>{t('reallocatePayment')}</button>
    </> : null}
    <ConfirmDialog open={confirmation === 'draft'} destructive title={t('deleteDraftTitle')}
      body={t('deleteDraftBody')} confirmLabel={t('deleteDraft')} cancelLabel={t('keepDraft')}
      onCancel={() => setConfirmation(null)} onConfirm={() => {
        setConfirmation(null); command('finance-delete-draft-confirm', 'invoices')
      }} />
    <ConfirmDialog open={confirmation === 'allocation'} title={allocationLabel}
      body={t('allocationBody')} confirmLabel={allocationLabel}
      cancelLabel={t('cancel')} onCancel={() => setConfirmation(null)} onConfirm={() => {
        setConfirmation(null); command(allocationCommand, screenId)
      }} />
    <ConfirmDialog open={confirmation === 'reallocate'} title={t('reallocatePayment')}
      body={t('allocationBody')} confirmLabel={t('reallocatePayment')} cancelLabel={t('cancel')}
      onCancel={() => setConfirmation(null)} onConfirm={() => {
        setConfirmation(null); command('finance-reallocate-payment', screenId)
      }} />
  </>
}
