import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Textarea } from '../../shared/FormControls'
import { FormActions } from '../../shared/FormActions'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import type { FinanceSession } from './finance-records'

export const FinanceRecordActions = ({ screenId, session, field, command }: {
  screenId: string; session: FinanceSession
  field: (id: string, value: string) => void
  command: (id: string, destination: string) => void
}) => {
  const { t } = useTranslation('finance')
  const [confirmation, setConfirmation] = useState<'draft' | 'allocation' | null>(null)
  const editor = ['invoice_new', 'invoice_design_edit', 'invoice_remainder_edit'].includes(screenId)
  const draft = ['invoice_draft', 'invoice_design_draft', 'invoice_remainder_draft'].includes(screenId)
  const payment = ['invoice_payment', 'supplier_payment'].includes(screenId)
  const supplier = screenId === 'supplier_payment'
  const unlinked = supplier ? session.state.supplier_original_unlinked : session.state.invoice_original_unlinked
  const allocationCommand = `finance-${unlinked ? 'relink' : 'unlink'}-${supplier ? 'supplier' : 'invoice'}-payment`
  return <>
    {editor ? <>
      <FormField label={t('notes')} id="finance-invoice-notes">
        <Textarea rows={3} value={session.fields[`${screenId}:finance-invoice-notes`] ?? session.records.invoiceNotes}
          onChange={event => field('finance-invoice-notes', event.target.value)} />
      </FormField>
      <FormActions><button className="admin-button admin-button-secondary" type="button"
        onClick={() => command('finance-discard-invoice', screenId)}>{t('discardChanges')}</button></FormActions>
    </> : null}
    {draft ? <button className="admin-button admin-button-danger w-fit" type="button"
      onClick={() => setConfirmation('draft')}>{t('deleteDraft')}</button> : null}
    {payment ? <button className="admin-button admin-button-secondary w-fit" type="button"
      onClick={() => setConfirmation('allocation')}>{t(unlinked ? 'relinkPayment' : 'unlinkPayment')}</button> : null}
    <ConfirmDialog open={confirmation === 'draft'} destructive title={t('deleteDraftTitle')}
      body={t('deleteDraftBody')} confirmLabel={t('deleteDraft')} cancelLabel={t('keepDraft')}
      onCancel={() => setConfirmation(null)} onConfirm={() => {
        setConfirmation(null); command('finance-delete-draft-confirm', 'invoices')
      }} />
    <ConfirmDialog open={confirmation === 'allocation'} title={t(unlinked ? 'relinkPayment' : 'unlinkPayment')}
      body={t('allocationBody')} confirmLabel={t(unlinked ? 'relinkPayment' : 'unlinkPayment')}
      cancelLabel={t('cancel')} onCancel={() => setConfirmation(null)} onConfirm={() => {
        setConfirmation(null); command(allocationCommand, screenId)
      }} />
  </>
}
