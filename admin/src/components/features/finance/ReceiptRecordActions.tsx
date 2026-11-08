import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormActions } from '../../shared/FormActions'
import type { FinanceSession } from './finance-records'
import { receiptForScreen } from './receipt-editor'

export const ReceiptRecordActions = ({ screenId, session, command, blocking = false }: {
  screenId: string; session: FinanceSession; command: (id: string, destination: string) => void; blocking?: boolean
}) => {
  const { t } = useTranslation('finance')
  const [remove, setRemove] = useState<string | null>(null)
  const pending = session.records.receipts.pendingLeave
  const receipt = receiptForScreen(screenId, session)
  const line = session.records.receipts.lineEditors[receipt.id]
  const existing = line && receipt.lines.some(item => item.id === line.line.id)
  return <>
    {screenId === 'receipt_line_new' && existing ? <button type="button"
      className="admin-button admin-button-danger w-fit" onClick={() => setRemove(line.line.id)}>
      {t('receipts.removeLine')}</button> : null}
    <ConfirmDialog open={Boolean(remove && remove === line?.line.id)} destructive blocking={blocking}
      title={t('receipts.removeLineTitle')} body={line?.line.description ?? ''}
      confirmLabel={t('receipts.removeLine')} cancelLabel={t('cancel')} onCancel={() => setRemove(null)}
      onConfirm={() => { setRemove(null); command('receipt-line-remove', 'receipt_lines') }} />
    <Dialog open={Boolean(pending)} title={t('receipts.leaveTitle')} blocking={blocking}
      onClose={() => command('receipt-leave-keep', pending?.screen ?? screenId)}>
      <p>{t('receipts.leaveBody')}</p>
      <FormActions className="[&>div]:min-w-0 [&>div]:flex-wrap [&>div]:justify-end">
        <button type="button" className="admin-button admin-button-secondary"
          onClick={() => command('receipt-leave-keep', screenId)}>{t('receipts.keepEditing')}</button>
        <button type="button" className="admin-button admin-button-danger"
          onClick={() => command('receipt-leave-discard', screenId)}>{t('discardChanges')}</button>
        <button type="button" className="admin-button admin-button-primary"
          onClick={() => command('receipt-leave-save', screenId)}>{t('receipts.saveAndLeave')}</button>
      </FormActions>
    </Dialog>
  </>
}
