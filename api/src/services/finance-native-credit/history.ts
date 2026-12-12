import type { Prisma } from '@prisma/client'
import { FinanceNativeCalculationSchema, type FinanceNativeCalculation } from '@nessie/schemas'
import type { FinanceNativeCorrectionRuleInput } from '@nessie/schemas/finance-native-rules'
import type { FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { evaluateFinanceNativeCorrectionRules } from '../finance-native-rules/index.js'
import { amountString, minorAmount, roundHalfUp } from '../finance-money/exact.js'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'
import { checkCreditComponents, finalizedCreditSequence, creditDay, creditDocumentInclude, retainedCreditEvidence,
  sameCreditFact, type FinanceNativeCreditOriginal } from './original.js'
import { financeNativeCreditContent } from './document.js'

type CreditState = FinanceNativeCorrectionRuleInput['priorCredits']
export type CreditHistoryItem = { issueDate: string; calculation: FinanceNativeCalculation }
/** Complete finite correction history only; exceeding the bound refuses rather than returning partial capacity. */
export const FINANCE_NATIVE_CREDIT_HISTORY_LIMIT = 1000
export const emptyCreditState = (original: FinanceNativeCalculation): CreditState => original.lines
  .map(line => ({ lineId: line.lineId, netAmount: amountString(original.currency, 0n),
    taxComponents: line.taxComponents.map(tax => ({ componentId: tax.componentId,
      amount: amountString(original.currency, 0n) })).sort((a, b) => a.componentId < b.componentId ? -1
      : a.componentId > b.componentId ? 1 : 0) }))
  .sort((a, b) => a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0)
export function addCreditState(original: FinanceNativeCalculation, state: CreditState,
  calculation: FinanceNativeCalculation): CreditState {
  if (calculation.currency !== original.currency) return refuse('evidence_mismatch')
  const next = structuredClone(state)
  for (const line of calculation.lines) {
    const target = next.find(value => value.lineId === line.lineId)
    if (!target || target.taxComponents.length !== line.taxComponents.length
      || new Set(line.taxComponents.map(tax => tax.componentId)).size !== line.taxComponents.length)
      return refuse('evidence_mismatch')
    target.netAmount = amountString(original.currency, minorAmount(original.currency, target.netAmount)
      + minorAmount(original.currency, line.netAmount))
    for (const tax of line.taxComponents) {
      const prior = target.taxComponents.find(value => value.componentId === tax.componentId)
      if (!prior) return refuse('evidence_mismatch')
      prior.amount = amountString(original.currency, minorAmount(original.currency, prior.amount)
        + minorAmount(original.currency, tax.amount))
    }
  }
  return next
}
/** Exact component capacity and concordance at a known/effective prefix; allocations/refunds never enter it. */
export function assertCreditPrefix(original: FinanceNativeCreditOriginal['input'], state: CreditState): void {
  if (state.length !== original.calculation.lines.length
    || new Set(state.map(line => line.lineId)).size !== state.length) return refuse('evidence_mismatch')
  const currency = original.calculation.currency
  const vat = original.facts.taxTreatment === 'domestic_standard'
  const country = original.issuer.issuingCountryCode
  const rate = country === 'GB' ? 20n : 21n
  let usedNet = 0n; let usedTax = 0n
  for (const line of original.calculation.lines) {
    const used = state.find(value => value.lineId === line.lineId)
    if (!used || used.taxComponents.length !== line.taxComponents.length
      || new Set(used.taxComponents.map(tax => tax.componentId)).size !== used.taxComponents.length) return refuse('evidence_mismatch')
    const net = minorAmount(currency, line.netAmount), credited = minorAmount(currency, used.netAmount)
    if (credited > net) return refuse('rules_refused')
    usedNet += credited
    for (const tax of line.taxComponents) {
      const part = used.taxComponents.find(value => value.componentId === tax.componentId)
      if (!part) return refuse('evidence_mismatch')
      const total = minorAmount(currency, tax.amount), taken = minorAmount(currency, part.amount)
      if (taken > total || taken !== (net === 0n ? 0n : roundHalfUp(total * credited, net)))
        return refuse('rules_refused')
      if (vat && credited > 0n && credited < net && (taken !== roundHalfUp(credited * rate, 100n)
        || total - taken !== roundHalfUp((net - credited) * rate, 100n))) return refuse('rules_refused')
      usedTax += taken
    }
  }
  if (vat && country === 'CZ' && minorAmount(currency, original.calculation.taxAmount) - usedTax
    !== roundHalfUp((minorAmount(currency, original.calculation.netAmount) - usedNet) * rate, 100n))
    return refuse('rules_refused')
}
/** The new operation is the latest known prefix. Every effective boundary at/after its date is affected. */
export function assertFinanceNativeCreditHistoricalPrefixes(original: FinanceNativeCreditOriginal['input'],
  history: readonly CreditHistoryItem[], candidate: CreditHistoryItem): void {
  const dates = new Map<string, FinanceNativeCalculation[]>()
  for (const entry of [...history, candidate]) {
    if (entry.issueDate < original.draft.issueDate!.value) return refuse('evidence_mismatch')
    const values = dates.get(entry.issueDate) ?? []
    values.push(entry.calculation); dates.set(entry.issueDate, values)
  }
  let state = emptyCreditState(original.calculation)
  for (const date of [...dates.keys()].sort()) {
    for (const calculation of dates.get(date)!) state = addCreditState(original.calculation, state, calculation)
    if (date >= candidate.issueDate) assertCreditPrefix(original, state)
  }
}
export const creditCalculation = (original: FinanceNativeCalculation, evidence: FinanceNativeDocumentEvidence) => {
  if (evidence.rules.kind !== 'credit') return refuse('evidence_mismatch')
  const result = evidence.rules.result
  return FinanceNativeCalculationSchema.parse({ ...original, lines: result.lines,
    netAmount: result.netAmount, taxAmount: result.taxAmount, grossAmount: result.grossAmount })
}
export async function loadFinanceNativeCreditHistory(tx: Prisma.TransactionClient,
  original: FinanceNativeCreditOriginal) {
  const rows = await tx.financeNativeDocument.findMany({ where: { ledgerId: original.document.ledgerId,
    originalInvoiceId: original.document.id, kind: 'credit', legalFinalization: { isNot: null } }, include: creditDocumentInclude,
    take: FINANCE_NATIVE_CREDIT_HISTORY_LIMIT + 1 })
  if (rows.length > FINANCE_NATIVE_CREDIT_HISTORY_LIMIT) return refuse('rules_refused')
  rows.sort((a, b) => {
    const left = finalizedCreditSequence(a), right = finalizedCreditSequence(b)
    return left < right ? -1 : left > right ? 1 : 0
  })
  let state = emptyCreditState(original.input.calculation)
  let sequence = finalizedCreditSequence(original.document)
  let watermark = '0'
  const history: CreditHistoryItem[] = []
  for (const row of rows) {
    const retained = retainedCreditEvidence(row)
    if (retained.rules.kind !== 'credit') return refuse('evidence_mismatch')
    const input = retained.rules.input
    const currentSequence = finalizedCreditSequence(row)
    if (currentSequence <= sequence || !sameCreditFact(input.original, original.input)
      || input.originalDocument.id !== original.document.id || input.originalDocument.revision !== 1
      || input.originalDocument.number !== original.document.number
      || input.originalDocument.issueDate !== creditDay(original.document.issueDate)
      || input.context.operationId !== row.operationId
      || input.context.organizationId !== original.input.context.organizationId
      || input.context.teamId !== original.input.context.teamId || row.issuerId !== original.document.issuerId
      || row.debtorBindingId !== original.document.debtorBindingId
      || !sameCreditFact(row.economicDebtor, original.debtor)
      || input.issueDate !== creditDay(row.issueDate) || row.reason !== input.reason
      || input.numbering.seriesId !== row.seriesId || !sameCreditFact(input.priorCredits, state)
      || !sameCreditFact(evaluateFinanceNativeCorrectionRules(input), retained.rules.result)
      || !sameCreditFact(row.calculation, creditCalculation(original.input.calculation, retained))
      || row.dueDate?.toISOString() !== original.document.dueDate?.toISOString()
      || !sameCreditFact(row.policies, original.policies)
      || !sameCreditFact(row.content, financeNativeCreditContent(original.input.draft, input.issueDate,
        retained.rules.result.lines.map(line => line.lineId)))
      || retained.minimumRetainThrough < original.evidence.minimumRetainThrough
      || retained.minimumRetainThrough < retained.rules.result.minimumRetainThrough
      || (original.evidence.legalHold || retained.rules.result.legalHold) && !retained.legalHold)
      return refuse('evidence_mismatch')
    checkCreditComponents(row)
    const item = { issueDate: input.issueDate, calculation: FinanceNativeCalculationSchema.parse(row.calculation) }
    assertFinanceNativeCreditHistoricalPrefixes(original.input, history, item)
    history.push(item)
    state = addCreditState(original.input.calculation, state, item.calculation)
    sequence = currentSequence; watermark = currentSequence.toString()
  }
  return { priorCredits: state, expectedCorrectionSequence: watermark, history }
}
