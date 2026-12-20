import { FinanceNativeDocumentSchema, type FinanceNativeDocument } from '@nessie/schemas'
import type { FinanceIssuerStatutoryDisclosures } from '@nessie/schemas/finance-invoice-appearance'
import type { FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { decimalUnits } from '../finance-money/exact.js'
import { financeNativeHash } from './commitment.js'
import { verifyFinanceNativeDocumentEvidence } from './evidence.js'
import { refuseFinanceNativeCore as refuse } from './errors.js'

/** Required typed particulars for the renderer owner. Optional free-text statements cannot replace these. */
export type FinanceNativeLegalRenderSource = {
  document: FinanceNativeDocument
  legalEvidence: FinanceNativeDocumentEvidence
  issuerCommercial: {
    issuerContact: string
    czechRegisterEntry: string | null
    statutoryDisclosures?: FinanceIssuerStatutoryDisclosures | null
  }
  customerAvailability: 'not_asserted'
}
/** Uses only the original full snapshot. Call behind current canonical document/source delivery authority. */
export const financeNativeLegalRenderSource = (rawDocument: FinanceNativeDocument,
  rawEvidence: FinanceNativeDocumentEvidence): FinanceNativeLegalRenderSource => {
  const document = FinanceNativeDocumentSchema.parse(rawDocument)
  const evidence = verifyFinanceNativeDocumentEvidence(rawEvidence)
  const issue = evidence.rules.kind === 'invoice' ? evidence.rules.input : evidence.rules.input.original
  if (document.id !== evidence.documentId || document.operationId !== evidence.operationId
    || document.evidenceHash !== evidence.evidenceHash || document.kind !== evidence.rules.kind
    || document.authority.ledger.kind !== 'native'
    || document.authority.ledger.organizationId !== issue.context.organizationId
    || document.authority.ledger.teamId !== issue.context.teamId) return refuse('evidence_mismatch')
  if (document.kind === 'invoice' && (financeNativeHash(document.content) !== financeNativeHash(issue.draft)
    || financeNativeHash(document.calculation) !== financeNativeHash(issue.calculation)
    || financeNativeHash(document.issuerConfiguration) !== financeNativeHash(issue.issuer))) return refuse('evidence_mismatch')
  if (document.kind === 'credit' && evidence.rules.kind === 'credit') {
    const correction = evidence.rules
    const originalLines = new Map(issue.draft.lines.map(line => [line.lineId, line]))
    const particulars = new Map(correction.result.lineParticulars.map(line => [line.lineId, line]))
    const requested = new Map(correction.input.lines.map(line => [line.lineId, line]))
    const calculation = { ...issue.calculation, lines: correction.result.lines,
      netAmount: correction.result.netAmount, taxAmount: correction.result.taxAmount,
      grossAmount: correction.result.grossAmount }
    if (document.originalInvoiceId !== correction.input.originalDocument.id
      || document.reason !== correction.input.reason || document.issueDate !== correction.input.issueDate
      || document.authority.issuer.issuerId !== issue.issuer.reference.issuerId
      || financeNativeHash(document.economicDebtor) !== financeNativeHash(issue.draft.billTo.reference)
      || financeNativeHash(document.calculation) !== financeNativeHash(calculation)
      || particulars.size !== correction.result.lineParticulars.length
      || requested.size !== correction.input.lines.length || requested.size !== particulars.size
      || document.content.lines.length !== particulars.size) return refuse('evidence_mismatch')
    for (const line of document.content.lines) {
      const original = originalLines.get(line.lineId), accepted = particulars.get(line.lineId)
      const request = requested.get(line.lineId)
      if (!original || !accepted || !request || accepted.description !== original.description.value
        || line.description.value !== accepted.description
        || decimalUnits(line.quantity.value, 6) !== decimalUnits(accepted.quantity, 6)
        || decimalUnits(accepted.quantity, 6) !== decimalUnits(original.quantity.value, 6)
        || decimalUnits(accepted.quantity, 6) !== decimalUnits(request.quantity, 6)
        || financeNativeHash(line.tax.value) !== financeNativeHash(original.tax.value))
        return refuse('evidence_mismatch')
    }
  }
  const facts = issue.facts
  const czRegister = facts.statutoryDisclosures?.registerEntry ?? facts.czechRegisterEntry
  if (!facts.issuerContact || issue.issuer.issuingCountryCode === 'CZ' && !czRegister)
    return refuse('evidence_mismatch')
  return { document, legalEvidence: evidence,
    issuerCommercial: {
      issuerContact: facts.issuerContact,
      czechRegisterEntry: facts.czechRegisterEntry,
      ...(facts.statutoryDisclosures !== undefined ? { statutoryDisclosures: facts.statutoryDisclosures } : {}),
    },
    customerAvailability: 'not_asserted' }
}
