import type { AccountantSource } from '@nessie/schemas/finance-cash-reports'
import { cashAmount, cashDate, dayString, FinanceCashError } from '../finance-cash/values.js'
import { financeBookKeyWhere } from '../finance-entities/scope.js'
import { cashReportEffectiveThrough } from '../finance-cash-reports/sections.js'
import { readFinanceLedgerStatement } from '../finance-general-ledger-statements/statement.js'
import { loadLegalFacts } from '../finance-native-legal/storage.js'
import { loadSettlement } from '../finance-native-read/settlements.js'
import { loadDocuments } from '../finance-native-read/documents.js'
import { readInvoiceBalance } from '../finance-native-read/balances.js'
import type { PackageEvidence, ReadDb } from './evidence.js'

export async function collectJournal(tx: ReadDb, result: PackageEvidence, included: Set<AccountantSource>) {
  const { scope, period, rows } = result
  const report = await readFinanceLedgerStatement(tx, scope, { from: period.since, until: period.until })
  if (!report) {
    for (const source of ['trialBalance', 'journal'] as const) result.gaps.push({ source, reason: 'no_general_ledger' })
    return
  }
  const { bookId, throughSequence, currency } = report
  Object.assign(result.boundaries, { generalLedger: { bookId, throughSequence, currency, coverage: report.coverage } })
  rows.trialBalance = report.accounts.map(a => ({ ...a, bookId, currency, throughSequence }))
  if (!included.has('journal')) return
  const entries = await tx.financeGeneralLedgerLine.findMany({ where: { bookId, operation: {
    effectiveOn: { gte: cashDate(period.since), lte: cashDate(period.until) },
    sequence: { lte: BigInt(throughSequence) } } },
    select: { accountId: true, side: true, amount: true, position: true,
      operation: { select: { id: true, sequence: true, memo: true, reversesId: true, effectiveOn: true } } },
    orderBy: [{ operation: { sequence: 'asc' } }, { position: 'asc' }], take: 10001 })
  if (entries.length > 10000) throw new FinanceCashError('invalid')
  rows.journal = entries.map(({ operation, position, amount, ...line }) => ({
    ...line, id: operation.id + ':' + position, journalId: operation.id, position, bookId, currency,
    sequence: operation.sequence.toString(), memo: operation.memo, reversesId: operation.reversesId,
    date: dayString(operation.effectiveOn!), amount: cashAmount(currency, amount),
  }))
}

export async function collectNativeDocuments(tx: ReadDb, result: PackageEvidence, admitted: boolean,
  included: Set<AccountantSource>) {
  const { period, scope } = result
  const ledger = admitted && await tx.financeNativeLedger.findUnique({ where: financeBookKeyWhere(scope),
    select: { id: true, lastSequence: true } })
  if (!ledger) {
    for (const source of ['invoices', 'credits'] as const)
      result.gaps.push({ source, reason: admitted ? 'no_native_ledger' : 'not_admitted' })
    return
  }
  const point = { ...scope, ledgerId: ledger.id, throughSequence: ledger.lastSequence.toString(),
    knownThrough: result.capturedAt,
    effectiveThrough: cashReportEffectiveThrough(period.until, result.timezone, new Date(result.capturedAt)) }
  result.boundaries.nativeLedger = { ledgerId: ledger.id, throughSequence: point.throughSequence,
    effectiveThrough: point.effectiveThrough }
  for (const kind of ['invoice', 'credit'] as const) {
    const source = kind === 'invoice' ? 'invoices' : 'credits'
    if (!included.has(source)) continue
    const docs = await loadDocuments(tx, point, { kind, issued: period, limit: 1001 })
    if (docs.length > 1000) { result.gaps.push({ source, reason: 'population_limit' }); continue }
    for (const { value: d, event, dueDate } of docs) {
      const issuer = d.issuerConfiguration
      if (issuer.reference.teamId !== scope.teamId || issuer.reference.organizationId !== scope.organizationId)
        throw new FinanceCashError('invalid')
      const buyer = d.content.billTo.commercial
      const inputs = new Map(d.content.lines.map(line => [line.lineId, line]))
      const row = { id: d.id, ledgerId: ledger.id, issuerId: issuer.reference.issuerId,
        issuerVersion: issuer.reference.configurationVersion, sellerName: issuer.business.legalName ?? null,
        sellerCountry: issuer.issuingCountryCode, sellerRegistrations: issuer.business.registrations,
        sellerTaxRegistrations: issuer.business.taxRegistrations, buyerName: buyer.legalName?.value ?? null,
        buyerCountry: buyer.address?.countryCode.value ?? null, buyerTaxIdentifier: buyer.taxIdentifier?.value ?? null,
        number: d.number, issueDate: d.issueDate, dueDate, currency: d.calculation.currency,
        net: d.calculation.netAmount, tax: d.calculation.taxAmount, gross: d.calculation.grossAmount,
        lines: d.calculation.lines.map(line => {
          const item = inputs.get(line.lineId)!
          return { ...line, description: item.description.value, quantity: item.quantity.value,
            unitPrice: item.unitPrice.value, tax: item.tax.value, discountPercent: item.discountPercent.value }
        }),
        operationId: event.operationId, effectiveAt: event.effectiveAt, evidenceHash: d.evidenceHash }
      const facts = await loadLegalFacts(tx, ledger.id, { kind: 'document', documentKind: d.kind,
        documentId: d.id, version: 1, evidenceHash: d.evidenceHash })
      for (const fact of facts) if (fact.statement.kind === 'availability' && fact.knownAt <= point.knownThrough
        && fact.effectiveAt <= point.effectiveThrough && BigInt(fact.sequence) <= ledger.lastSequence)
        result.documentFacts.push({ source, id: d.id, fact })
      if (d.kind === 'credit') result.rows.credits.push({ ...row, originalInvoiceId: d.originalInvoiceId, reason: d.reason })
      else {
        const { balance, allocations } = await readInvoiceBalance(tx, point, d.id)
        const paymentDetails = []
        for (const { value, reversal } of allocations) {
          const settlement = value.source.kind === 'settlement' ? await loadSettlement(tx, point, value.source.settlementId) : null
          paymentDetails.push({ id: value.id, source: value.source, effectiveDate: value.effectiveDate,
            money: value.money,
            paymentDate: settlement?.value.receivedDate ?? null,
            paymentReference: settlement?.value.evidence.reference ?? null,
            reversedOn: reversal?.value.effectiveDate ?? null })
        }
        result.rows.invoices.push({ ...row, allocations: paymentDetails, payments: balance.activePayments.amount,
          credits: balance.activeCredits.amount,
          outstanding: balance.outstanding.amount })
      }
    }
  }
}
