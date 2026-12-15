import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINANCE_RECEIPT_LINE_LIMIT, type FinanceCashReceiptDetail,
  type FinanceCashReceiptLineInput } from '@nessie/schemas/finance-cash'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { cashReceiptLineModel } from '../../../../facades/finance-cash/receipts'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../../navigation/LocalBackContext'
import { cashReceiptLineForm, changeCashReceiptLine, type ReceiptLineField } from '../../../../facades/finance-cash/receipt-line-model'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { Section } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { useBankMutation } from '../bank/useBankMutation'

type Draft = { key: string; value: FinanceCashReceiptLineInput }
const blankLine: FinanceCashReceiptLineInput = {
  description: '', quantity: '1', unitPrice: '', treatment: 'unknown', rate: null,
}
const newLine = (): Draft => ({ key: crypto.randomUUID(), value: blankLine })

export function CashReceiptLines({ id, receipt, canUse, onSaved, onEditingChange }: {
  id: string; receipt?: FinanceCashReceiptDetail; canUse: () => boolean; onSaved: () => void
  onEditingChange: (editing: boolean) => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [editing, setEditing] = useState<{ revision: number; rows: Draft[] }>()
  const editable = Boolean(receipt?.write && receipt.status === 'unposted' && !receipt.payableBill)
  const mutation = useBankMutation(() => canUse() && editable)
  const supportsInclusive = receipt?.contractVersion === 2
  const form = cashReceiptLineForm(blankLine, t, common('save'), supportsInclusive)
  const heading = form.title
  const start = () => {
    if (!canUse() || !receipt || !editable) return
    const rows = receipt.lines?.rows.map(({ description, quantity, unitPrice, treatment, rate, priceBasis }) => ({
      key: crypto.randomUUID(), value: { description, quantity, unitPrice, treatment, rate, priceBasis },
    })) ?? [newLine()]
    mutation.clear()
    setEditing({ revision: receipt.revision, rows })
    onEditingChange(true)
  }
  const close = () => {
    setEditing(undefined)
    onEditingChange(false)
  }
  const stale = Boolean(editing && (!editable || receipt?.revision !== editing.revision))
  const update = (key: string, field: ReceiptLineField, input: string) => {
    setEditing(value => value && ({ ...value, rows: value.rows.map(row => row.key === key
      ? { ...row, value: changeCashReceiptLine(row.value, field, input) } : row) }))
  }
  useLocalBack({ id: 'cash-receipt-lines-' + id, active: Boolean(editing && receipt), label: heading,
    priority: LOCAL_BACK_PRIORITY.columnBase, onBack: close })
  if (!receipt) return null
  if (!receipt.lines?.rows.length && !editable && !editing) return null
  const amount = receipt.lines?.total
    ? formatNativeSummaryAmount(receipt.lines.total, i18n.language) + ' ' + receipt.money.currency : null
  const add = () => {
    setEditing(current => current && ({ ...current, rows: [...current.rows, newLine()] }))
  }
  const remove = (key: string) => {
    setEditing(current => current && ({ ...current, rows: current.rows.filter(row => row.key !== key) }))
  }
  return <Section title={heading}>
    {!editing ? <>
      {receipt.lines ? <FinanceDataTable model={cashReceiptLineModel(receipt, i18n.language, t)} /> : null}
      {amount ? <p>{t('cash.receiptLines.total', { amount })}</p> : null}
      {receipt.lines?.total && receipt.lines.total !== receipt.money.amount ? <p role="status">{t('cash.receiptLineTotal')}</p> : null}
      {editable ? <button type="button" className="admin-button admin-button-secondary self-start"
        onClick={start}>{t(receipt.lines ? 'cash.receiptLines.edit' : 'cash.receiptLines.add')}</button> : null}
    </> : <form className="grid gap-4" onSubmit={event => {
      event.preventDefault()
      if (stale) return
      void mutation.run({ action: 'setReceiptLines', receiptId: receipt.id, expectedRevision: editing.revision,
        lines: editing.rows.map(row => row.value) }, () => { close(); onSaved() })
    }}>
      {editing.rows.map(({ key, value }) => {
        const model = cashReceiptLineForm(value, t, common('save'), supportsInclusive)
        return <fieldset key={key} disabled={mutation.busy} className="grid gap-3 border-b border-[color:var(--sep)] pb-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {model.fields.map(field => <FinanceFieldControl key={field.id} field={field}
              className={field.id === 'description' ? 'sm:col-span-2' : undefined}
              change={(id, next) => update(key, id, next)} />)}
          </div>
          <button type="button" className="admin-button admin-button-secondary justify-self-start"
            onClick={() => remove(key)}>
            {t('cash.receiptLines.remove')}
          </button>
        </fieldset>
      })}
      {stale || mutation.error ? <p role="alert">{t('cash.' + (stale ? 'conflict' : cashErrorKey(mutation.error)))}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="admin-button admin-button-secondary"
          disabled={mutation.busy || editing.rows.length >= FINANCE_RECEIPT_LINE_LIMIT}
          onClick={add}>{t('cash.receiptLines.add')}</button>
        <button type="submit" className="admin-button admin-button-primary" disabled={stale || mutation.busy}>{form.submitLabel}</button>
        <button type="button" className="admin-button admin-button-secondary" onClick={close} disabled={mutation.busy}>{common('cancel')}</button>
      </div>
    </form>}
  </Section>
}
