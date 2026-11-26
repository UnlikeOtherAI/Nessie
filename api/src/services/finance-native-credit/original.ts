import type { Prisma } from '@prisma/client'
import { FinanceClientRefSchema, FinanceDraftContentSchema, FinanceNativeAcceptedPoliciesSchema,
  FinanceNativeCalculationSchema, FinanceIssuerConfigurationSchema } from '@nessie/schemas'
import { type FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { evaluateFinanceNativeIssueRules } from '../finance-native-rules/index.js'
import { financeNativeHash, verifyFinanceNativeDocumentEvidence } from '../finance-native-core/index.js'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'
import { minorAmount } from '../finance-money/exact.js'

export const creditDocumentInclude = { legalEvidence: true, components: true,
  legalFinalization: { include: { operation: { include: { event: true } } } },
  operation: { include: { event: true } } } as const
export type CreditDocumentRow = Prisma.FinanceNativeDocumentGetPayload<{ include: typeof creditDocumentInclude }>
export type CreditScope = { ledgerId: string; organizationId: string; teamId: string }
export const sameCreditFact = (left: unknown, right: unknown): boolean =>
  financeNativeHash(left) === financeNativeHash(right)
export const creditDay = (date: Date): string => date.toISOString().slice(0, 10)
export function retainedCreditEvidence(row: CreditDocumentRow): FinanceNativeDocumentEvidence {
  const legal = row.legalEvidence
  if (!legal || legal.evidenceHash !== row.evidenceHash || legal.operationId !== row.operationId
    || legal.ledgerId !== row.ledgerId || legal.documentId !== row.id)
    return refuse('evidence_mismatch')
  const event = row.operation.event
  if (row.operation.id !== row.operationId || row.operation.resultId !== row.id || row.operation.action !== row.kind + '.prepare'
    || row.operation.ledgerId !== row.ledgerId || !event || event.kind !== row.kind + '.prepare'
    || event.operationId !== row.operationId
    || event.entityId !== row.id || event.ledgerId !== row.ledgerId || event.sequence <= 0n
    || event.effectiveAt.toISOString() !== row.issueDate.toISOString()) return refuse('evidence_mismatch')
  return verifyFinanceNativeDocumentEvidence({ documentId: row.id, operationId: row.operationId,
    rules: legal.rules, evidenceHash: legal.evidenceHash, minimumRetainThrough: creditDay(legal.minimumRetainThrough),
    legalHold: legal.legalHold, preparation: legal.preparation })
}
export function finalizedCreditSequence(row: CreditDocumentRow): bigint {
  const final = row.legalFinalization
  const event = final?.operation.event
  if (!final || !event || final.preparationOperationId !== row.operationId
    || final.ledgerId !== row.ledgerId || final.documentId !== row.id
    || final.operation.action !== row.kind + '.issue' || final.operation.resultId !== row.id
    || event.kind !== final.operation.action || event.entityId !== row.id || event.operationId !== final.operationId
    || event.effectiveAt.getTime() !== final.issueOccurredAt.getTime()
    || event.sequence <= (row.operation.event?.sequence ?? 0n)) return refuse('evidence_mismatch')
  return event.sequence
}
export function checkCreditComponents(row: CreditDocumentRow): void {
  const calculation = FinanceNativeCalculationSchema.parse(row.calculation)
  const expected = calculation.lines.flatMap(line => [{ lineId: line.lineId, kind: 'net', componentId: '',
    amount: minorAmount(calculation.currency, line.netAmount) }, ...line.taxComponents.map(tax => ({
    lineId: line.lineId, kind: 'tax', componentId: tax.componentId,
    amount: minorAmount(calculation.currency, tax.amount) }))])
  const actual = row.components
  if (actual.length !== expected.length
    || expected.some(value => actual.filter(component => component.lineId === value.lineId
    && component.kind === value.kind && component.componentId === value.componentId).length !== 1)
    || actual.some(component => component.ledgerId !== row.ledgerId
    || component.documentId !== row.id || !expected.some(value => value.lineId === component.lineId
      && value.kind === component.kind && value.componentId === component.componentId
      && value.amount === minorAmount(calculation.currency, component.amount.toString()))))
    return refuse('evidence_mismatch')
  if (row.currency !== calculation.currency
    || minorAmount(calculation.currency, row.netAmount.toString()) !==
      minorAmount(calculation.currency, calculation.netAmount)
    || minorAmount(calculation.currency, row.taxAmount.toString()) !==
      minorAmount(calculation.currency, calculation.taxAmount)
    || minorAmount(calculation.currency, row.grossAmount.toString()) !==
      minorAmount(calculation.currency, calculation.grossAmount))
    return refuse('evidence_mismatch')
}
/** Only retained Finance evidence is read. A later CRM name, association or payment cannot change this debtor. */
export async function loadFinanceNativeCreditOriginal(tx: Prisma.TransactionClient, scope: CreditScope, id: string) {
  const document = await tx.financeNativeDocument.findFirst({ where: { ledgerId: scope.ledgerId, id, kind: 'invoice' },
    include: creditDocumentInclude })
  if (!document?.legalFinalization) return refuse('scope_not_found')
  finalizedCreditSequence(document)
  const evidence = retainedCreditEvidence(document)
  if (evidence.rules.kind !== 'invoice') return refuse('evidence_mismatch')
  const input = evidence.rules.input
  const reference = input.issuer.reference
  const debtor = FinanceClientRefSchema.parse(document.economicDebtor)
  const configuration = FinanceIssuerConfigurationSchema.parse(input.issuer)
  const content = FinanceDraftContentSchema.parse(document.content)
  const policies = FinanceNativeAcceptedPoliciesSchema.parse(document.policies)
  const rule = evidence.rules.result.evidence.ruleset
  const expectedPolicies = { ruleset: rule.reference, tax: rule.taxPolicy, rounding: rule.roundingPolicy,
    numbering: rule.numberingPolicy, correction: rule.correctionPolicy, retention: rule.retentionPolicy }
  if (reference.organizationId !== scope.organizationId || reference.teamId !== scope.teamId
    || input.context.organizationId !== scope.organizationId || input.context.teamId !== scope.teamId
    || reference.issuerId !== document.issuerId || reference.configurationVersion !== document.issuerVersion
    || input.context.operationId !== document.operationId || input.numbering.seriesId !== document.seriesId
    || debtor.organizationId !== scope.organizationId || debtor.teamId !== scope.teamId
    || debtor.authorityBindingId !== document.debtorBindingId || !sameCreditFact(debtor, input.draft.billTo.reference)
    || !sameCreditFact(content, input.draft) || !sameCreditFact(document.calculation, input.calculation)
    || !sameCreditFact(policies, expectedPolicies)
    || document.sourceDraftId === null || document.sourceDraftRevision === null
    || creditDay(document.issueDate) !== input.draft.issueDate?.value
    || (document.dueDate ? creditDay(document.dueDate) : null) !== (input.draft.dueDate?.value ?? null)
    || evidence.minimumRetainThrough < evidence.rules.result.evidence.minimumRetainThrough
    || evidence.rules.result.evidence.legalHold && !evidence.legalHold
    || !sameCreditFact(evaluateFinanceNativeIssueRules(input), evidence.rules.result)) return refuse('evidence_mismatch')
  checkCreditComponents(document)
  return { document, evidence, input, debtor, configuration, policies }
}
export type FinanceNativeCreditOriginal = Awaited<ReturnType<typeof loadFinanceNativeCreditOriginal>>
