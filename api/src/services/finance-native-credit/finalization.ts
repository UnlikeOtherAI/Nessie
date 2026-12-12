import { FinanceNativeCreditPrepareSchema } from '@nessie/schemas/finance-native-legal'
import { FinanceNativeCalculationSchema } from '@nessie/schemas'
import type { FinanceNativeTransaction } from '../finance-native-core/index.js'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'
import { evaluateFinanceNativeIssueRules, evaluateFinanceNativeCorrectionRules } from '../finance-native-rules/index.js'
import { creditDocumentInclude, creditDay, retainedCreditEvidence, loadFinanceNativeCreditOriginal,
  checkCreditComponents, sameCreditFact } from './original.js'
import { assertFinanceNativeCreditHistoricalPrefixes, loadFinanceNativeCreditHistory } from './history.js'

export async function recheckFinancialFinalization(context: FinanceNativeTransaction, documentId: string) {
  const row = await context.tx.financeNativeDocument.findFirst({ where: { id: documentId, ledgerId: context.ledgerId },
    include: { ...creditDocumentInclude, legalPreparation: true } })
  if (!row?.legalPreparation || row.legalFinalization || context.action !== row.kind + '.issue') return refuse('evidence_mismatch')
  const evidence = retainedCreditEvidence(row)
  checkCreditComponents(row)
  if (evidence.rules.kind === 'invoice') {
    if (!sameCreditFact(evaluateFinanceNativeIssueRules(evidence.rules.input), evidence.rules.result)) return refuse('rules_refused')
    return
  }
  const command = FinanceNativeCreditPrepareSchema.parse(row.legalPreparation.command)
  const original = await loadFinanceNativeCreditOriginal(context.tx, context, command.originalInvoiceId)
  const history = await loadFinanceNativeCreditHistory(context.tx, original)
  if (history.expectedCorrectionSequence !== command.expectedCorrectionSequence) return refuse('stale_correction')
  if (!sameCreditFact(evidence.rules.input.priorCredits, history.priorCredits)
    || !sameCreditFact(evaluateFinanceNativeCorrectionRules(evidence.rules.input), evidence.rules.result))
    return refuse('evidence_mismatch')
  assertFinanceNativeCreditHistoricalPrefixes(original.input, history.history, { issueDate: creditDay(row.issueDate),
    calculation: FinanceNativeCalculationSchema.parse(row.calculation) })
}
