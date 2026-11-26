import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { FINANCE_CURRENCY_PRECISION, type FinanceNativeDocument } from '@nessie/schemas'
import { FinanceNativeDisputePrefixSchema, FinanceNativeDisputeRecordCommandSchema,
  FinanceNativeDisputeResolveCommandSchema, type FinanceNativeDisputeComponent, type FinanceNativeDisputePrefix,
  type FinanceNativeDisputeRecordCommand, type FinanceNativeDisputeResolveCommand }
  from '@nessie/schemas/finance-native-disputes'
import { FINANCE_NATIVE_API_BASE, FinanceNativeMutationResultSchema } from '@nessie/schemas/finance-native-transport'
import type { FinanceFactGroup, FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { nativeDocumentDate, nativeDocumentMoney } from './model'

export type IssuedInvoice = Extract<FinanceNativeDocument, { kind: 'invoice' }>
type Translate = (key: string, options?: Record<string, string>) => string
export type InvoiceDisputeCommand = { kind: 'record'; input: FinanceNativeDisputeRecordCommand }
  | { kind: 'resolve'; input: FinanceNativeDisputeResolveCommand }
export type DisputeFormValues = {
  effectiveDate: string; reason: string; reference: string; amounts: Record<string, string>;
}
type DisputedPart = FinanceNativeDisputeComponent & { key: string; description: string; taxRate?: string }

const path = (id: string) => FINANCE_NATIVE_API_BASE + '/invoices/' + encodeURIComponent(id) + '/disputes'
export async function loadInvoiceDisputes(api: Pick<ApiClient, 'get'>, invoice: IssuedInvoice) {
  const ledger = invoice.authority.ledger
  if (ledger.kind !== 'native') throw new Error('Native invoice required for dispute history')
  const prefix = FinanceNativeDisputePrefixSchema.parse(await api.get(path(invoice.id) + '?'
    + new URLSearchParams({ ledgerId: ledger.ledgerId })))
  const { coverage, invoiceIds, invoices, history } = prefix
  if (coverage.organizationId !== ledger.organizationId || coverage.teamId !== ledger.teamId
    || coverage.ledgerId !== ledger.ledgerId || coverage.knownThrough !== coverage.effectiveThrough
    || invoiceIds.length !== 1 || invoiceIds[0] !== invoice.id
    || invoices[0]?.invoiceEvidenceHash !== invoice.evidenceHash
    || invoices[0].disputedGross.currency !== invoice.calculation.currency
    || history.some(entry => entry.dispute.invoiceEvidenceHash !== invoice.evidenceHash)) {
    throw new Error('Native dispute history scope mismatch')
  }
  return prefix
}

export function invoiceDisputeParts(invoice: IssuedInvoice): DisputedPart[] {
  const originalLines = new Map(invoice.content.lines.map(line => [line.lineId, line]))
  return invoice.calculation.lines.flatMap(line => {
    const original = originalLines.get(line.lineId)
    const description = original?.description.value ?? line.lineId
    const tax = original?.tax.value
    const rates = tax && 'components' in tax ? tax.components : []
    const parts = [{ kind: 'net' as const, componentId: '', amount: line.netAmount },
      ...line.taxComponents.map(part => ({ kind: 'tax' as const, componentId: part.componentId,
        amount: part.amount, taxRate: rates.find(item => item.componentId === part.componentId)?.ratePercent }))]
    return parts.filter(part => /[1-9]/.test(part.amount)).map(part => ({ lineId: line.lineId, kind: part.kind,
      componentId: part.componentId, money: { currency: invoice.calculation.currency, amount: part.amount },
      key: JSON.stringify([line.lineId, part.kind, part.componentId]), description,
      taxRate: 'taxRate' in part ? part.taxRate : undefined }))
  })
}

export function invoiceDisputeCommand(invoice: IssuedInvoice, prefix: FinanceNativeDisputePrefix,
  values: DisputeFormValues, key: string, targetId: string, disputeId?: string): InvoiceDisputeCommand {
  const base = { contractVersion: 1 as const, key, ledgerId: prefix.coverage.ledgerId, invoiceId: invoice.id,
    invoiceEvidenceHash: invoice.evidenceHash, expectedThroughSequence: prefix.coverage.throughSequence,
    effectiveDate: values.effectiveDate, reason: values.reason,
    evidence: { kind: 'human_recorded_statement' as const, reference: values.reference } }
  if (disputeId) return { kind: 'resolve',
    input: FinanceNativeDisputeResolveCommandSchema.parse({ ...base, disputeId, resolutionId: targetId }) }
  const components = invoiceDisputeParts(invoice).flatMap(({ key: id, lineId, kind, componentId, money }) => {
    const amount = values.amounts[id]?.trim().replace(',', '.')
    return amount ? [{ lineId, kind, componentId, money: { ...money, amount } }] : []
  })
  return { kind: 'record', input: FinanceNativeDisputeRecordCommandSchema.parse({
    ...base, disputeId: targetId, components,
  }) }
}

export async function submitInvoiceDispute(api: Pick<ApiClient, 'post'>, command: InvoiceDisputeCommand) {
  const { input } = command
  const mutation = await api.post(path(input.invoiceId) + '/' + command.kind, input)
  const { receipt } = FinanceNativeMutationResultSchema.parse(mutation)
  const resultId = command.kind === 'record' ? command.input.disputeId : command.input.resolutionId
  if (receipt.key !== input.key || receipt.ledgerId !== input.ledgerId || receipt.action !== 'dispute.' + command.kind
    || receipt.resultId !== resultId) throw new Error('Native dispute receipt mismatch')
}

export function disputeError(error: unknown) {
  if (!(error instanceof ApiClientError)) return 'unconfirmed'
  if (error.code === 'FINANCE_NATIVE_DISPUTE_STALE_PREFIX' || error.code === 'FINANCE_NATIVE_DISPUTE_ALREADY_RESOLVED')
    return 'changed'
  if (error.code === 'FINANCE_NATIVE_DISPUTE_CAPACITY_EXCEEDED') return 'capacity'
  if (error.code === 'FINANCE_NATIVE_DISPUTE_PARTITION_CONFLICT') return 'allocationConflict'
  if (error.code === 'FINANCE_NATIVE_DISPUTE_INVALID_DATE') return 'invalidDate'
  return 'unconfirmed'
}

/** Serializable facts and rows. The web presenter owns only the controls and action callbacks. */
export function invoiceDisputeModel(prefix: FinanceNativeDisputePrefix, locale: string, t: Translate): {
  summary: FinanceFactGroup; table: FinanceTableModel; activeIds: string[]
} {
  const invoice = prefix.invoices[0]!
  const money = (value: FinanceNativeDisputeComponent['money']) => nativeDocumentMoney(value, locale)
  const date = (value: string) => nativeDocumentDate(value, locale)
  const title = t('title')
  return { summary: { id: invoice.invoiceId, title,
    facts: [{ label: t('recordedAmount'), value: money(invoice.disputedGross) }] },
  table: { title, emptyLabel: t('empty'), columns: [
    { id: 'date', label: t('date'), numeric: false }, { id: 'reason', label: t('reason'), numeric: false },
    { id: 'reference', label: t('reference'), numeric: false }, { id: 'amount', label: t('amount'), numeric: true },
    { id: 'status', label: t('status'), numeric: false },
  ], rows: [...prefix.history].reverse().map(({ dispute, resolution }) => {
    const precision = FINANCE_CURRENCY_PRECISION[dispute.currency]
    const units = dispute.components.reduce((sum, part) => {
      const [whole = '0', fraction = ''] = part.money.amount.split('.')
      return sum + BigInt(whole + fraction.padEnd(precision, '0'))
    }, 0n).toString().padStart(precision + 1, '0')
    const amount = precision ? units.slice(0, -precision) + '.' + units.slice(-precision) : units
    return { id: dispute.id, cells: [date(dispute.effectiveDate), dispute.reason, dispute.evidence.reference,
      money({ currency: dispute.currency, amount }), resolution
        ? [t('resolvedOn', { date: date(resolution.value.effectiveDate) }), resolution.value.reason,
          resolution.value.evidence.reference].join('\n') : t('open')] }
  }) }, activeIds: invoice.activeDisputeIds }
}
