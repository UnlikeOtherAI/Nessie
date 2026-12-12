import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { invoiceDisputeModel, loadInvoiceDisputes, type IssuedInvoice }
  from '../../../../facades/finance-native-documents/disputes'
import { nativeDocumentFailure } from '../../../../facades/finance-native-documents/model'
import type { FinanceTableRow } from '../../../../lib/interface/catalogue.generated'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { DocumentState } from './DocumentSections'
import { DocumentDisputeForm } from './DocumentDisputeForm'

export function DocumentDisputes({ invoice, firstEffectiveDate, canUse, canEditInvoice }: {
  invoice: IssuedInvoice; firstEffectiveDate: string; canUse: () => boolean; canEditInvoice: () => boolean;
}) {
  const { t, i18n } = useTranslation('financeNativeDocuments', { keyPrefix: 'disputes' })
  const api = useApiClient()
  const ledger = invoice.authority.ledger
  const ledgerId = ledger.kind === 'native' ? ledger.ledgerId : null
  const query = useFinancePageRead(['invoice-disputes', ledgerId, invoice.id, invoice.evidenceHash],
    () => loadInvoiceDisputes(api, invoice), ledgerId !== null && canUse())
  const [form, setForm] = useState<{ disputeId?: string } | null>(null)
  const result = query.data
  const current = useRef({ canUse, canEditInvoice, query })
  current.current = { canUse, canEditInvoice, query }
  const canEdit = () => {
    const live = current.current
    return live.canUse() && live.query.canUse() && live.canEditInvoice()
  }
  const model = result ? invoiceDisputeModel(result, i18n.language, t) : null
  const state = query.isError ? nativeDocumentFailure(query.error) : 'pending'
  const resolveTarget = result?.history.find(entry =>
    entry.dispute.id === form?.disputeId && !entry.resolution)?.dispute
  const record = model && canEdit() && !form
    ? <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
      onClick={() => { if (canEdit()) setForm({}) }}>{t('record')}</button> : null
  return <Section title={t('title')} description={t('coverage')} actions={record}>
    {form && result && form.disputeId && !resolveTarget
      ? <div role="status" className="flex flex-wrap items-center gap-3"><p>{t('changed')}</p>
        <button type="button" className="admin-button admin-button-secondary" onClick={() => setForm(null)}>
          {t('close')}</button></div>
      : form ? <DocumentDisputeForm key={form.disputeId ?? 'record'} invoice={invoice} prefix={result}
        firstEffectiveDate={firstEffectiveDate} resolveTarget={resolveTarget} canEdit={canEdit}
        onRefresh={query.refetch}
        onSaved={() => { setForm(null); query.refetch() }} onCancel={() => setForm(null)} /> : null}
    {!result || !model ? <DocumentState state={state} retry={query.isError ? query.refetch : undefined} /> : <>
      <dl>{model.summary.facts.map(fact => <div key={fact.label} className="flex flex-wrap items-baseline gap-2">
        <dt className="text-sm text-[color:var(--tx2)]">{fact.label}</dt><dd><bdi>{fact.value}</bdi></dd>
      </div>)}</dl>
      <DataTable<FinanceTableRow> label={model.table.title} rows={model.table.rows} rowKey={row => row.id} stackBelowSm
        expandable={false} empty={model.table.emptyLabel} columns={model.table.columns.map((column, index) => ({
          key: column.id, header: column.label, align: column.numeric ? 'right' : 'left', render: row =>
            <div className="grid justify-items-start gap-1">
              <bdi className="whitespace-pre-line break-words">{row.cells[index]}</bdi>
              {column.id === 'status' && !form && canEdit() && model.activeIds.includes(row.id)
                ? <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
                  onClick={() => { if (canEdit()) setForm({ disputeId: row.id }) }}>{t('resolve')}</button> : null}
            </div>,
        }))} />
    </>}
  </Section>
}
