import { FinanceNativeDocumentSchema, type FinanceNativeDocument } from '@nessie/schemas'
import type { FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { financeNativeHash } from './commitment.js'
import { verifyFinanceNativeDocumentEvidence } from './evidence.js'
import { refuseFinanceNativeCore as refuse } from './errors.js'

/** Required typed particulars for the renderer owner. Optional free-text statements cannot replace these. */
export type FinanceNativeLegalRenderSource = {
  document: FinanceNativeDocument
  legalEvidence: FinanceNativeDocumentEvidence
  issuerCommercial: { issuerContact: string; czechRegisterEntry: string | null }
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
  const facts = issue.facts
  if (!facts.issuerContact || issue.issuer.issuingCountryCode === 'CZ' && !facts.czechRegisterEntry)
    return refuse('evidence_mismatch')
  return { document, legalEvidence: evidence,
    issuerCommercial: { issuerContact: facts.issuerContact, czechRegisterEntry: facts.czechRegisterEntry },
    customerAvailability: 'not_asserted' }
}
