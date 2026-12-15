import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import type { FinanceNativeInvoiceCommit, FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { persistFinanceNativeDocumentEvidence, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { persistFinanceNativeArtifactSources } from '../finance-native-artifacts/original-files.js'
import { persistFinanceNativeLegalPreparation } from '../finance-native-legal/preparation.js'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'

export async function persistNumberedFinanceInvoice(db: PrismaClient, context: FinanceNativeTransaction,
  command: FinanceNativeInvoiceCommit, evidence: FinanceNativeDocumentEvidence, files?: FileService) {
  if (evidence.rules.kind !== 'invoice') return refuse('evidence_mismatch')
  const { input, result } = evidence.rules
  const { draft, calculation } = input
  const rules = result.evidence.ruleset
  const policies = { ruleset: rules.reference, tax: rules.taxPolicy, rounding: rules.roundingPolicy,
    numbering: rules.numberingPolicy, correction: rules.correctionPolicy, retention: rules.retentionPolicy }
  const debtor = draft.billTo.reference
  const { documentId } = evidence
  const { tx, ledgerId, operationId } = context
  if (!draft.issueDate) return refuse('evidence_mismatch')
  await tx.financeNativeDocument.create({ data: { id: documentId, ledgerId, kind: 'invoice',
    issuerId: command.issuer.issuerId, issuerVersion: command.issuer.configurationVersion,
    seriesId: command.seriesId, sourceDraftId: command.draftId, sourceDraftRevision: command.expectedDraftRevision,
    debtorBindingId: debtor.authorityBindingId, economicDebtor: debtor as Prisma.InputJsonValue,
    issueDate: new Date(draft.issueDate.value + 'T00:00:00Z'),
    dueDate: draft.dueDate ? new Date(draft.dueDate.value + 'T00:00:00Z') : null,
    currency: calculation.currency, netAmount: calculation.netAmount, taxAmount: calculation.taxAmount,
    grossAmount: calculation.grossAmount, content: draft as Prisma.InputJsonValue,
    calculation: calculation as Prisma.InputJsonValue, policies: policies as Prisma.InputJsonValue,
    evidenceHash: evidence.evidenceHash, operationId } })
  await tx.financeNativeDocumentComponent.createMany({ data: calculation.lines.flatMap(line => [
    { ledgerId, documentId, lineId: line.lineId, kind: 'net', componentId: '', amount: line.netAmount },
    ...line.taxComponents.map(tax => ({ ledgerId, documentId, lineId: line.lineId, kind: 'tax',
      componentId: tax.componentId, amount: tax.amount }))]) })
  await tx.financeNativeAssociation.create({ data: { id: randomUUID(), ledgerId, documentId, revision: 1,
    bindingId: debtor.authorityBindingId, client: debtor as Prisma.InputJsonValue,
    reason: 'Invoice bill-to', operationId } })
  await persistFinanceNativeDocumentEvidence(context, evidence)
  await persistFinanceNativeArtifactSources(db, context, documentId, files)
  await persistFinanceNativeLegalPreparation(context, documentId)
}
